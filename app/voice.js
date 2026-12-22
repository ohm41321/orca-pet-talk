// Recorded lines, if the character has any. No voice service is called while the app runs.

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** @import { VoiceLine } from './pet-talk.js' */

/** @typedef {{ readonly isPlaying: boolean, play(file: string): void, stop(): void }} Player */

export class Voice {
  #folder;
  #files;
  #player;
  #isMicrophoneOn;
  #random;
  #last = '';
  /** The line that waits to hear about the microphone. @type {symbol|null} */
  #asking = null;

  /** @param {{ folder: string|null, player: Player, isMicrophoneOn: () => Promise<boolean>, random?: () => number }} options */
  constructor({ folder, player, isMicrophoneOn, random = Math.random }) {
    this.#folder = folder ?? '';
    this.#files = folder ? recordingsIn(folder) : [];
    this.#player = player;
    this.#isMicrophoneOn = isMicrophoneOn;
    this.#random = random;
  }

  get hasLines() {
    return this.#files.length > 0;
  }

  async isFree() {
    return this.hasLines && !this.#isBusy && !(await this.#isInCall());
  }

  /** `level` picks a reminder; the other lines take turns. @param {VoiceLine} line @param {number} [level] */
  async say(line, level) {
    const start = level === undefined ? `${line}-` : `${line}-${level}.`;
    const files = this.#files.filter((file) => file.startsWith(start));
    if (!files.length || this.#isBusy) return;
    const asking = (this.#asking = Symbol(line));
    const isInCall = await this.#isInCall();
    // Stopped in the meantime.
    if (this.#asking !== asking) return;
    this.#asking = null;
    if (isInCall) return;
    const others = files.filter((file) => file !== this.#last);
    this.#last = others[Math.floor(this.#random() * others.length)] ?? files[0];
    this.#player.play(join(this.#folder, this.#last));
  }

  stop() {
    this.#asking = null;
    this.#player.stop();
  }

  get #isBusy() {
    return this.#asking !== null || this.#player.isPlaying;
  }

  /** Some app is recording or in a call. The pet's voice would end up in it, so silence is the safe answer to a failure. */
  #isInCall() {
    return this.#isMicrophoneOn().catch(() => true);
  }
}

/** @param {string} folder */
function recordingsIn(folder) {
  try {
    return readdirSync(folder).filter((file) => /^[a-z]+-\d+\.(m4a|mp3|wav)$/i.test(file)).sort();
  } catch {
    return [];
  }
}
