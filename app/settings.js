// What the owner chose, and what has to outlive a restart, in one small JSON file.

import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { MOST_CHATS } from '../core/chat-times.js';

/** @import { ChatDay } from '../core/chat-times.js' */
/** @import { Known } from '../system/orca-pet.js' */

/** @typedef {{ x: number, y: number }} Point */

/** Which version of Orca the owner was told about, and what no longer works with it.
 * @typedef {{ version: string, lost: string[] }} Told */

/** A virus scanner or a backup holds a file on Windows for a moment. The app stands still for as long, so not for a lasting trouble. */
const HELD = ['EPERM', 'EACCES', 'EBUSY'];
const PAUSES_MS = [20, 40, 80, 160];

/** Ends with the four letters that `null` takes the place of. */
const YES = /"mayAskClaude"\s*:\s*true/g;

export class Settings {
  #file;
  #platform;
  /** @type {ReturnType<typeof read>} */
  #values;

  /** @param {string} file @param {NodeJS.Platform} [platform] */
  constructor(file, platform = process.platform) {
    this.#file = file;
    this.#platform = platform;
    this.#values = read(file);
    // A yes counts only where a no could be saved as well. Otherwise the owner is asked again.
    if (this.#values.mayAskClaude && !this.#save()) this.#values = { ...this.#values, mayAskClaude: null };
  }

  get quiet() {
    return this.#values.quiet;
  }

  set quiet(quiet) {
    this.#change({ quiet });
  }

  get aloud() {
    return this.#values.aloud;
  }

  set aloud(aloud) {
    this.#change({ aloud });
  }

  /** Null until the owner chooses in the menu. */
  get chatsPerDay() {
    return this.#values.chatsPerDay;
  }

  /** @param {number} chatsPerDay @returns {boolean} false when a yes to another number is still in the file */
  chooseChats(chatsPerDay) {
    return this.#agree({ chatsPerDay });
  }

  /** Whether the pet may ask Claude in its own chats. Null until the owner was asked. */
  get mayAskClaude() {
    return this.#values.mayAskClaude;
  }

  /**
   * Saved together with the number of chats a day the pet may start then, so that a yes to one never meets the five of an earlier
   * choice after a restart. An answer that cannot be saved holds until the app is closed.
   * @param {boolean} mayAskClaude @param {number|null} [chatsPerDay]
   * @returns {boolean} false when a yes the owner has just taken back, or one to another number, is still in the file
   */
  answerAboutClaude(mayAskClaude, chatsPerDay = this.chatsPerDay) {
    return this.#agree({ mayAskClaude, chatsPerDay });
  }

  get chatDay() {
    return this.#values.chatDay;
  }

  set chatDay(chatDay) {
    this.#change({ chatDay });
  }

  get petPosition() {
    return this.#values.petPosition;
  }

  set petPosition(petPosition) {
    const last = this.#values.petPosition;
    // Told on every look at the pet, and it hardly ever moves.
    if (petPosition?.x !== last?.x || petPosition?.y !== last?.y) this.#change({ petPosition });
  }

  /** What Orca's own settings said last. */
  get orcaKnown() {
    return this.#values.orcaKnown;
  }

  set orcaKnown(orcaKnown) {
    this.#change({ orcaKnown });
  }

  get orcaTold() {
    return this.#values.orcaTold;
  }

  set orcaTold(orcaTold) {
    this.#change({ orcaTold });
  }

  /**
   * What the owner has agreed to. Where it cannot be saved, a yes in the file to anything else is struck out.
   * @param {{ mayAskClaude?: boolean, chatsPerDay: number|null }} change
   * @returns {boolean} whether nothing else can come back after a restart
   */
  #agree(change) {
    if (this.#change(change)) return true;
    const saved = read(this.#file);
    const isTheSame = saved.mayAskClaude === this.mayAskClaude && saved.chatsPerDay === this.chatsPerDay;
    return isTheSame || this.#strikeYes();
  }

  /** The choice holds until the app is closed, saved or not. @param {Partial<ReturnType<typeof read>>} change */
  #change(change) {
    this.#values = { ...this.#values, ...change };
    return this.#save();
  }

  #save() {
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      // Renamed into place, so a crash never leaves half a file.
      const draft = `${this.#file}.new`;
      writeFileSync(draft, `${JSON.stringify(this.#values, null, 2)}\n`);
      this.#putInPlace(draft);
      return true;
    } catch (error) {
      console.error('settings are not saved:', error);
      return false;
    }
  }

  /** @param {string} draft */
  #putInPlace(draft) {
    for (const pause of [...PAUSES_MS, 0]) {
      try {
        return renameSync(draft, this.#file);
      } catch (error) {
        const { code = '' } = /** @type {NodeJS.ErrnoException} */ (error);
        if (!pause || this.#platform !== 'win32' || !HELD.includes(code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
      }
    }
  }

  /**
   * Takes an old yes out of a file that cannot be replaced: the owner is asked again after a restart. Four letters over four others need
   * no new file and no room on the disk, and every other choice stays.
   * @returns {boolean} whether no yes is left
   */
  #strikeYes() {
    try {
      // One character for each byte, so that places in the text are places in the file.
      const found = [...readFileSync(this.#file, 'latin1').matchAll(YES)];
      if (!found.length) return true;
      const file = openSync(this.#file, 'r+');
      try {
        for (const { 0: { length }, index } of found) writeSync(file, 'null', index + length - 'null'.length);
      } finally {
        closeSync(file);
      }
      return true;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return true;
      console.error('an old yes stays:', error);
      return false;
    }
  }
}

/** Anything missing or damaged is as it was on the first day. @param {string} file */
function read(file) {
  /** @type {any} */
  let saved = null;
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  const { petPosition: position, chatsPerDay, chatDay, mayAskClaude, orcaKnown, orcaTold } = saved ?? {};
  const isPoint = Number.isFinite(position?.x) && Number.isFinite(position?.y);
  const isDay = typeof chatDay?.day === 'string' && [chatDay.count, chatDay.failures, chatDay.nextAt].every(Number.isFinite);
  const values = Object.entries(orcaKnown?.values ?? {}).filter(([, value]) => ['number', 'boolean'].includes(typeof value));
  const isTold = typeof orcaTold?.version === 'string' && Array.isArray(orcaTold.lost);
  return {
    quiet: saved?.quiet === true,
    aloud: saved?.aloud === true,
    chatsPerDay: Number.isInteger(chatsPerDay) && chatsPerDay >= 0 && chatsPerDay <= MOST_CHATS ? /** @type {number} */ (chatsPerDay) : null,
    mayAskClaude: typeof mayAskClaude === 'boolean' ? mayAskClaude : null,
    chatDay: isDay ? /** @type {ChatDay} */ ({ day: chatDay.day, count: chatDay.count, failures: chatDay.failures, nextAt: chatDay.nextAt }) : null,
    petPosition: isPoint ? /** @type {Point} */ ({ x: position.x, y: position.y }) : null,
    orcaKnown: typeof orcaKnown?.profile === 'string' ? /** @type {Known} */ ({ profile: orcaKnown.profile, values: Object.fromEntries(values) }) : null,
    orcaTold: isTold ? /** @type {Told} */ ({ version: orcaTold.version, lost: orcaTold.lost.map(String) }) : null,
  };
}
