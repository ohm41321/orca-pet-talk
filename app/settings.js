// What the owner chose, and the last known place of the pet, in one small JSON file.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** @typedef {{ x: number, y: number }} Point */

export class Settings {
  #file;
  #values;

  /** @param {string} file */
  constructor(file) {
    this.#file = file;
    this.#values = read(file);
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

  get petPosition() {
    return this.#values.petPosition;
  }

  set petPosition(petPosition) {
    const last = this.#values.petPosition;
    // Told on every look at the pet, and it hardly ever moves.
    if (petPosition?.x !== last?.x || petPosition?.y !== last?.y) this.#change({ petPosition });
  }

  /** @param {Partial<ReturnType<typeof read>>} change */
  #change(change) {
    this.#values = { ...this.#values, ...change };
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      // Renamed into place, so a crash never leaves half a file.
      const draft = `${this.#file}.new`;
      writeFileSync(draft, `${JSON.stringify(this.#values, null, 2)}\n`);
      renameSync(draft, this.#file);
    } catch (error) {
      // The choice still holds until the app is closed.
      console.error('settings are not saved:', error);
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
  const position = saved?.petPosition;
  const isPoint = Number.isFinite(position?.x) && Number.isFinite(position?.y);
  return {
    quiet: saved?.quiet === true,
    aloud: saved?.aloud === true,
    petPosition: isPoint ? /** @type {Point} */ ({ x: position.x, y: position.y }) : null,
  };
}
