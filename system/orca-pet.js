// Where Orca is drawing its pet right now. Everything here only reads.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { latestInLog, latestInTable } from '../core/leveldb.js';
import { POSITION_KEY, positionIn } from '../core/pet-position.js';
import { petRect } from '../core/placement.js';
import { orcaData } from './paths.js';

/** @import { Change } from '../core/leveldb.js' */
/** @import { PetState, Rect } from '../core/placement.js' */
/** @import { OrcaWindows } from './orca-window.js' */

/** @typedef {{ x: number, y: number }} Position */

/** The sprite does not fill its box, so a window that only touches the edge covers nothing. */
const INSET = 20;

/** Chromium takes some seconds to write down where Orca's pet was put. If nothing came by then, it was not moved after all. */
const WRITTEN_WITHIN_MS = 15_000;

export class OrcaPet {
  #windows;
  #workArea;
  #remembered;
  /** Orca's own defaults, until its settings have been read. */
  #settings = { size: 180, visible: true, zoom: 1 };
  #settingsStamp = '';
  /** @type {Position|null} */
  #position = null;
  #positionStamp = '';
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
   */
  constructor({ windows, workArea, remembered }) {
    this.#windows = windows;
    this.#workArea = workArea;
    this.#remembered = remembered;
  }

  /**
   * The window and the pet inside it, or null while the pet is off, hidden or covered.
   * @returns {{ window: Rect, pet: Rect, exact: boolean }|null} `exact` is false when Orca's window is only a guess
   */
  onScreen() {
    const seen = this.#windows.find();
    const exact = this.#windows.canSee;
    if (exact ? !seen : !this.#windows.running()) return null;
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
    try {
      const files = fs.readdirSync(folder).filter((name) => /\.(log|ldb)$/.test(name));
      const stamp = files.map((name) => stampOf(path.join(folder, name))).join();
      if (stamp === this.#positionStamp) return;
      const value = this.#latestPosition(folder, files)?.value;
      const found = value ? positionIn(value) : null;
      this.#positionStamp = stamp;
      if (!found) return;
      this.#position = found;
      this.#remembered.set(found);
    } catch {
      // Orca is tidying up, or Windows keeps a file locked. The last position holds until the next look.
    }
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
    try {
      const file = path.join(orcaData(), 'profiles', activeProfile(), 'profile-state.db');
      const stamp = [file, stampOf(file), commitsOf(file)].join();
      if (stamp === this.#settingsStamp) return;
      const { ui, settings } = documentsIn(file);
      if (!ui) return;
      const isOn = settings ? settings.experimentalPet === true : true;
      this.#settings = {
        size: numberOr(ui.petSize, 180),
        visible: isOn && ui.petVisible !== false,
        zoom: 1.2 ** numberOr(ui.uiZoomLevel, 0),
      };
      this.#settingsStamp = stamp;
    } catch {
      // Busy or half written. The last settings hold until the next look.
    }
  }
}

/** @param {(Change|null)[]} changes */
function newest(changes) {
  return changes.reduce((latest, change) => (latest && change && latest.sequence > change.sequence ? latest : change ?? latest), null);
}

function activeProfile() {
  const index = path.join(orcaData(), 'orca-profile-index.json');
  if (!fs.existsSync(index)) return 'local-default';
  const { activeProfileId } = JSON.parse(fs.readFileSync(index, 'utf8'));
  return typeof activeProfileId === 'string' ? activeProfileId : 'local-default';
}

/** @param {string} file @returns {{ ui?: any, settings?: any }} */
function documentsIn(file) {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 200 });
  try {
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

/** @param {unknown} value @param {number} otherwise */
function numberOr(value, otherwise) {
  return typeof value === 'number' && Number.isFinite(value) ? value : otherwise;
}

/** @param {Rect} other @param {Rect} pet */
function covers(other, pet) {
  return other.x < pet.x + pet.width - INSET && other.x + other.width > pet.x + INSET
    && other.y < pet.y + pet.height - INSET && other.y + other.height > pet.y + INSET;
}
