// Where Orca is drawing its pet right now. Everything here only reads.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { latestInLog, latestInTable } from '../core/leveldb.js';
import { POSITION_KEY, positionIn } from '../core/pet-position.js';
import { petRect } from '../core/placement.js';
import { Changed, findingOf, mustExist } from './orca-changes.js';
import { orcaData } from './paths.js';

/** @import { Change } from '../core/leveldb.js' */
/** @import { PetState, Rect } from '../core/placement.js' */
/** @import { Finding } from './orca-changes.js' */
/** @import { OrcaWindows } from './orca-window.js' */

/** @typedef {{ x: number, y: number }} Position */

/** What Orca's settings last said, by key. Each profile has its own.
 * @typedef {{ profile: string, values: Record<string, number|boolean> }} Known */

/** The keys and what they hold. Orca writes some of them only once the owner has changed them, so a key is missed only after it was there. */
const KEYS = {
  petSize: { from: 'ui', type: 'number' },
  petVisible: { from: 'ui', type: 'boolean' },
  uiZoomLevel: { from: 'ui', type: 'number' },
  experimentalPet: { from: 'settings', type: 'boolean' },
};

/** What failed is tried again this much later, also when the files look the same: it may have been a lock. */
const RETRY_MS = 1_000;

/** The sprite does not fill its box, so a window that only touches the edge covers nothing. */
const INSET = 20;

/** Chromium takes some seconds to write down where Orca's pet was put. If nothing came by then, it was not moved after all. */
const WRITTEN_WITHIN_MS = 15_000;

export class OrcaPet {
  #windows;
  #workArea;
  #remembered;
  #known;
  /** Orca's own defaults, until its settings have been read. */
  #settings = { size: 180, visible: true, zoom: 1 };
  /** @type {Position|null} */
  #position = null;
  /** How the last look at the files went. @type {Record<'settings'|'position', { stamp: string, problem: unknown, at: number }>} */
  #looks = neverLooked();
  /** Which Orca the files were read for. */
  #pid = 0;
  /** Where the owner put the pet, until Orca's files say so. `from` is the place it was taken from, and `earlier` what the
   * files may still say: where it was before, and where it was put on the way.
   * @type {{ position: Position, from: object, earlier: Position[], until: number }|null} */
  #putDown = null;
  /** What each table says. A table is never changed, only replaced by one with another name. @type {Map<string, Change|null>} */
  #tables = new Map();

  /**
   * @param {object} options
   * @param {OrcaWindows} options.windows
   * @param {() => Rect} options.workArea where Orca is taken to be when nobody may look at windows
   * @param {{ get(): Position|null, set(position: Position): void }} options.remembered the pet's last known position, for
   *    when Orca's files cannot be read
   * @param {{ get(): Known|null, set(known: Known): void }} [options.known] the same for its settings
   */
  constructor({ windows, workArea, remembered, known = inMemory() }) {
    this.#windows = windows;
    this.#workArea = workArea;
    this.#remembered = remembered;
    this.#known = known;
    const last = known.get();
    if (last) this.#settings = shownBy(last.values);
  }

  /**
   * The window and the pet inside it, or null while the pet is off, hidden or covered.
   * @returns {{ window: Rect, pet: Rect, exact: boolean }|null} `exact` is false when Orca's window is only a guess
   */
  onScreen() {
    const seen = this.#windows.find();
    const exact = this.#windows.canSee;
    const orca = exact ? seen : this.#windows.running();
    if (!orca) return null;
    this.#meet(orca.pid);
    const window = seen?.window ?? this.#workArea();
    const state = this.#state(window);
    if (!state.visible) return null;
    const pet = petRect(window, state);
    if (seen?.above.some((other) => covers(other, pet))) return null;
    return { window, pet, exact };
  }

  /**
   * The owner drags the pet away from `place`, or has put it down. Many times a second, so nothing is looked up.
   * @template {{ window: Rect, pet: Rect }} P @param {P} place @param {Position} by @returns {P} where it is now
   */
  moved(place, by) {
    const { window, pet } = place;
    const { zoom } = this.#settings;
    const wanted = { x: (pet.x - window.x + by.x) / zoom, y: (pet.y - window.y + by.y) / zoom };
    // Orca keeps it inside its window, and writes that place down.
    const kept = petRect(window, { ...wanted, ...this.#settings });
    const position = { x: (kept.x - window.x) / zoom, y: (kept.y - window.y) / zoom };
    const last = this.#putDown;
    const earlier = !last ? [this.#position].filter((known) => known !== null) : last.from === place ? last.earlier : [...last.earlier, last.position];
    this.#putDown = { position, from: place, earlier, until: Date.now() + WRITTEN_WITHIN_MS };
    return { ...place, pet: kept };
  }

  /** Whether Orca's files can still be read, looked at anew. @returns {Finding[]} */
  check() {
    this.#looks = neverLooked();
    this.#readSettings();
    this.#readPosition();
    return [findingOf('settings', this.#looks.settings.problem), findingOf('position', this.#looks.position.problem)];
  }

  /** Orca was started again, perhaps after an update. What was read last holds until its files are read anew. @param {number} pid */
  #meet(pid) {
    if (pid === this.#pid) return;
    this.#pid = pid;
    this.#looks = neverLooked();
    this.#tables.clear();
    // Whatever the last Orca wrote down is where the new one draws the pet.
    this.#putDown = null;
  }

  /** @param {Rect} window @returns {PetState} */
  #state(window) {
    this.#readSettings();
    this.#readPosition();
    const { size, visible, zoom } = this.#settings;
    // Orca's own starting corner, for a pet that has never been moved.
    const { x, y } = this.#justPutDown() ?? this.#position ?? this.#remembered.get()
      ?? { x: window.width / zoom - size - 64, y: window.height / zoom - size - 16 };
    return { x, y, size, visible, zoom };
  }

  #justPutDown() {
    if (!this.#putDown) return null;
    const { position, earlier, until } = this.#putDown;
    // Orca knows the place better, by a pixel or so. Hence the nearest one and not the same one.
    const written = this.#position;
    const isWritten = written !== null && earlier.every((other) => distance(written, position) < distance(written, other));
    if (isWritten || Date.now() > until) this.#putDown = null;
    return this.#putDown && position;
  }

  #readPosition() {
    const folder = path.join(orcaData(), 'Local Storage', 'leveldb');
    const files = namesIn(folder).filter((name) => /\.(log|ldb)$/.test(name));
    this.#look('position', () => files.map((name) => stampOf(path.join(folder, name))).join(), () => {
      fs.readdirSync(folder); // says why there are no names
      const value = this.#latestPosition(folder, files)?.value;
      if (!value) {
        // A pet that was never moved has none.
        if (this.#position ?? this.#remembered.get()) throw new Changed('pet-overlay-position is gone');
        return;
      }
      const found = positionIn(value);
      if (!found) throw new Changed('pet-overlay-position is not { x, y }');
      this.#position = found;
      this.#remembered.set(found);
    });
  }

  /**
   * Reads files that have changed. When that fails, Orca may be tidying up or keep a file locked, or it has changed for good: the
   * last values hold, and `check` tells.
   * @param {'settings'|'position'} what @param {() => string} stampNow of the files @param {() => void} read
   */
  #look(what, stampNow, read) {
    const stamp = attempt(stampNow);
    const last = this.#looks[what];
    const now = performance.now();
    if (stamp === last.stamp && (!last.problem || now - last.at < RETRY_MS)) return;
    /** @type {unknown} */
    let problem = null;
    try {
      read();
    } catch (error) {
      problem = error;
    }
    this.#looks[what] = { stamp, problem, at: now };
  }

  /**
   * The logs are ahead of the tables, which are written from them. A table that cannot be read throws: it may be the one
   * with the newest position, and an older one would be wrong.
   * @param {string} folder @param {string[]} files
   */
  #latestPosition(folder, files) {
    const logs = files.filter((name) => name.endsWith('.log'));
    const inLogs = newest(logs.map((name) => latestInLog(fs.readFileSync(path.join(folder, name)), POSITION_KEY)));
    if (inLogs) return inLogs;
    const tables = new Map();
    for (const name of files.filter((name) => name.endsWith('.ldb'))) {
      const file = path.join(folder, name);
      const id = `${file}:${stampOf(file)}`;
      tables.set(id, this.#tables.has(id) ? this.#tables.get(id) : latestInTable(fs.readFileSync(file), POSITION_KEY));
    }
    this.#tables = tables;
    return newest([...tables.values()]);
  }

  #readSettings() {
    const index = path.join(orcaData(), 'orca-profile-index.json');
    const stamp = () => {
      const file = settingsFile(activeProfile(index));
      return [file, stampOf(file), commitsOf(file)].join();
    };
    this.#look('settings', () => [stampOf(index), attempt(stamp)].join(), () => {
      const profile = activeProfile(index);
      const documents = documentsIn(settingsFile(profile));
      const { values, gone } = this.#valuesIn(documents, profile);
      this.#settings = shownBy({ experimentalPet: !documents.settings, ...values });
      if (gone.length) throw new Changed(`${gone.join(', ')}: gone, or not what it was`);
    });
  }

  /** What each key says. One that is gone keeps its last value. @param {Record<string, any>} documents @param {string} profile */
  #valuesIn(documents, profile) {
    const known = this.#known.get();
    const last = known?.profile === profile ? known.values : {};
    const values = { ...last };
    const gone = [];
    for (const [key, { from, type }] of Object.entries(KEYS)) {
      const value = documents[from]?.[key];
      if (typeof value === type) values[key] = value;
      else if (key in last || (value ?? null) !== null) gone.push(key);
    }
    if (known?.profile !== profile || Object.keys(values).some((key) => values[key] !== last[key])) this.#known.set({ profile, values });
    return { values, gone };
  }
}

/** With Orca's own defaults for what it does not write down. @param {Known['values']} values */
function shownBy({ petSize = 180, petVisible = true, uiZoomLevel = 0, experimentalPet = true }) {
  return { size: Number(petSize), visible: petVisible === true && experimentalPet === true, zoom: 1.2 ** Number(uiZoomLevel) };
}

/** @param {(Change|null)[]} changes */
function newest(changes) {
  return changes.reduce((latest, change) => (latest && change && latest.sequence > change.sequence ? latest : change ?? latest), null);
}

/** @param {string} profile */
const settingsFile = (profile) => path.join(orcaData(), 'profiles', profile, 'profile-state.db');

/** @param {string} index the file that names it */
function activeProfile(index) {
  if (!fs.existsSync(index)) return 'local-default';
  const { activeProfileId } = JSON.parse(fs.readFileSync(index, 'utf8'));
  if (typeof activeProfileId !== 'string') throw new Changed('activeProfileId is gone');
  return activeProfileId;
}

/** @param {string} file @returns {{ ui?: any, settings?: any }} */
function documentsIn(file) {
  mustExist(file);
  const db = new DatabaseSync(file, { readOnly: true, timeout: 200 });
  try {
    // Orca keeps its largest documents in pieces elsewhere. What it would leave here of these two is out of date.
    if (db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'profile_state_document_parts_meta'`).get()) {
      const moved = db.prepare(`SELECT domain FROM profile_state_document_parts_meta WHERE domain IN ('ui', 'settings')`).get();
      if (moved) throw new Changed(`${moved.domain} is kept in profile_state_document_parts`);
    }
    const rows = db.prepare(`SELECT domain, payload FROM profile_state_documents WHERE domain IN ('ui', 'settings')`).all();
    return Object.fromEntries(rows.map(({ domain, payload }) => [domain, JSON.parse(String(payload))]));
  } finally {
    db.close();
  }
}

/** Changes with every write to the file. @param {string} file */
function stampOf(file) {
  const info = fs.statSync(file, { throwIfNoEntry: false });
  return info ? `${info.mtimeMs}:${info.size}` : '';
}

/**
 * The start of SQLite's index of its -wal file, where changes go first. It counts every commit. The time of the -wal file
 * itself does not have to change on Windows while Orca keeps that file open.
 * @param {string} database
 */
function commitsOf(database) {
  if (!fs.existsSync(`${database}-shm`)) return '';
  const file = fs.openSync(`${database}-shm`, 'r');
  try {
    const header = Buffer.alloc(48);
    fs.readSync(file, header, 0, header.length, 0);
    return header.toString('latin1');
  } finally {
    fs.closeSync(file);
  }
}

/** @param {Position} a @param {Position} b */
function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const neverLooked = () => ({ settings: { stamp: '-', problem: null, at: 0 }, position: { stamp: '-', problem: null, at: 0 } });

/** @returns {{ get(): Known|null, set(known: Known): void }} */
function inMemory() {
  /** @type {Known|null} */
  let last = null;
  return { get: () => last, set: (known) => void (last = known) };
}

/** Windows does not let every file be looked at while it is deleted. The read that follows says what is wrong. @param {() => string} stamp */
function attempt(stamp) {
  try {
    return stamp();
  } catch {
    return '';
  }
}

/** @param {string} folder @returns {string[]} */
function namesIn(folder) {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
}

/** @param {Rect} other @param {Rect} pet */
function covers(other, pet) {
  return other.x < pet.x + pet.width - INSET && other.x + other.width > pet.x + INSET
    && other.y < pet.y + pet.height - INSET && other.y + other.height > pet.y + INSET;
}
