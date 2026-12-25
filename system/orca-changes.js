// What has changed in Orca for good, and what is only busy. Orca has no interface for its pet, so an update can move anything
// this app reads.

import fs from 'node:fs';
import path from 'node:path';
import { orcaData } from './paths.js';

/** @import { Need } from '../core/labels.js' */
/** @import { OrcaProcess, OrcaWindows } from './orca-window.js' */

/** `why` is for people who repair this, null when all is well.
 * @typedef {{ need: Need, state: 'ok'|'busy'|'changed', why: string|null }} Finding */

/** Something is not where it was or not what it was. */
export class Changed extends Error {}

/** SQLite: an error in the question (no such table or column), a damaged file, not a database. */
const NOT_AS_IT_WAS = [1, 11, 26];
const NOT_NOW = ['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE'];

/** @param {Need} need @param {unknown} problem what a read ended with, null when it went well @returns {Finding} */
export function findingOf(need, problem) {
  if (!problem) return { need, state: 'ok', why: null };
  const { code = '', errcode, message } = /** @type {{ code?: string, errcode?: number, message?: string }} */ (problem);
  const isBusy = errcode === undefined ? NOT_NOW.includes(code) : !NOT_AS_IT_WAS.includes(errcode & 0xff);
  return { need, state: isBusy ? 'busy' : 'changed', why: message || String(problem) };
}

/** SQLite says the same about a file that is gone and one it may not open now. @param {string} file */
export function mustExist(file) {
  if (!fs.existsSync(file)) throw new Changed(`${path.basename(file)} is gone`);
}

/**
 * Orca runs, but as a program this app does not know. Orca writes its process number down; after it has ended, that number may
 * belong to anything.
 * @param {Pick<OrcaWindows, 'strangerAt'>} windows
 * @returns {OrcaProcess|null}
 */
export function strangerIn(windows) {
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(orcaData(), 'orca-runtime.json'), 'utf8'));
    const exe = Number.isInteger(pid) ? windows.strangerAt(pid) : '';
    return exe ? { pid, exe } : null;
  } catch {
    return null;
  }
}

/** Looks in a row, half a minute apart. After an update Orca may first rebuild its files, and holds them for a while. */
const CHANGED_AFTER = 4;
const BUSY_AFTER = 20;

/** Tells a lock, a restart and a half-written file from what will not come back. */
export class OrcaWatch {
  #windows;
  #parts;
  /** Which Orca was looked at last. */
  #pid = 0;
  /** Failed looks in a row, and how many of the last ones found a change. @type {Map<Need, { failed: number, changed: number }>} */
  #counts = new Map();

  /**
   * @param {{ windows: Pick<OrcaWindows, 'running'|'strangerAt'>, parts: { check(): Finding[] }[] }} options
   */
  constructor({ windows, parts }) {
    this.#windows = windows;
    this.#parts = parts;
  }

  /**
   * To be asked every half minute. Nothing counts while Orca is closed, and a new process starts from nothing.
   * @returns {{ version: string, lost: Need[] }|null} null while Orca is closed. `version` changes with every update of Orca
   */
  look() {
    const known = this.#windows.running();
    const orca = known ?? strangerIn(this.#windows);
    if (orca?.pid !== this.#pid) this.#counts.clear();
    this.#pid = orca?.pid ?? 0;
    if (!orca) return null;
    const findings = known ? this.#parts.flatMap((part) => part.check()) : [findingOf('window', new Changed(`${orca.exe} is not known`))];
    return { version: versionOf(orca.exe), lost: findings.filter((finding) => this.#isForGood(finding)).map(({ need }) => need) };
  }

  /** @param {Finding} finding */
  #isForGood({ need, state }) {
    const last = this.#counts.get(need) ?? { failed: 0, changed: 0 };
    const failed = state === 'ok' ? 0 : last.failed + 1;
    const changed = state === 'changed' ? last.changed + 1 : 0;
    this.#counts.set(need, { failed, changed });
    return changed >= CHANGED_AFTER || failed >= BUSY_AFTER;
  }
}

/** Every update brings a program of its own. Its number would have to be asked for, and would tell no more. @param {string} exe */
function versionOf(exe) {
  try {
    const { mtimeMs, size } = fs.statSync(exe);
    return `${mtimeMs}:${size}`;
  } catch {
    return ''; // it is being replaced
  }
}
