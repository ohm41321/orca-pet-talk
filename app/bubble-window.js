// The speech bubble's window. The page draws and measures the bubble, this side decides where it goes and who has the keyboard.

import { labelsOf } from '../core/persona.js';
import { layout } from '../core/placement.js';
import { openFloatingPage } from './page.js';

/** @import { Labels } from '../core/labels.js' */
/** @import { Persona } from '../core/persona.js' */
/** @import { Rect } from '../core/placement.js' */
/** @import { Mood, Speech } from '../core/speech.js' */
/** @import { Answer, Place } from './pet-talk.js' */

/**
 * Everything the page shows. It gets all of it on every change, so a page that had to start again is complete at once.
 * - `line` is a new number for every line, `size` for everything that may change the bubble's size: the page answers
 *   with that size.
 * - `speaker` is for screen readers.
 * - `isTyped`: the line appears letter by letter.
 * @typedef {{
 *   line: number, size: number, language: string, labels: Labels, speaker: string, text: string, isTyped: boolean, mood: Mood|null,
 *   project: string, hint: 'answer'|'answerInChat'|null, canClose: boolean, answer: Answer, why: string,
 *   tailX: number, tailUp: boolean, isShown: boolean,
 * }} BubbleState
 */

/** Room in the window around the bubble: for the badge on its corner, and for half of the outline on the other sides. */
const PAD = { left: 14, top: 14, right: 2, bottom: 2 };

export class BubbleWindow {
  #persona;
  #focusOrca;
  #window;
  /** @type {BubbleState} */
  #state;
  /** Null until the page has measured what it shows now. @type {{ width: number, height: number }|null} */
  #size = null;
  /** @type {Place|null} */
  #place = null;
  /** @type {Rect|null} */
  #bounds = null;
  #isLoaded = false;
  #isWanted = false;
  #hasDraft = false;

  /** @param {{ persona: Persona, focusOrca: () => void, on: { click(): void, close(): void, send(draft: string): void } }} options */
  constructor({ persona, focusOrca, on }) {
    this.#persona = persona;
    this.#focusOrca = focusOrca;
    this.#state = {
      line: 0, size: 0, language: persona.language, labels: labelsOf(persona), speaker: persona.name,
      // Never shown. The page lays it out while nobody waits, so that its fonts are there for the first real line.
      text: persona.lines.test, isTyped: false, mood: null,
      project: '', hint: null, canClose: false, answer: 'closed', why: '', tailX: 60, tailUp: false, isShown: false,
    };
    // Electron cannot switch this on Linux. There a click on the bubble takes the keyboard, and hiding it gives it back.
    this.#window = openFloatingPage('bubble', { width: 1, height: 1, title: persona.name, focusable: process.platform === 'linux' });
    this.#window.on('close', (event) => {
      // Alt+F4 while an answer is written.
      event.preventDefault();
      on.close();
    });
    const { webContents } = this.#window;
    webContents.on('did-finish-load', () => {
      this.#isLoaded = true;
      this.#update();
    });
    webContents.on('render-process-gone', () => (this.#isLoaded = false));

    /** What the page says about a line that is gone by now does not count.
     * @param {string} channel @param {(value: any) => void} run */
    const hear = (channel, run) => {
      webContents.ipc.on(channel, (_event, line, value) => {
        if (line === this.#state.line) run(value);
      });
    };
    hear('click', on.click);
    hear('close', on.close);
    hear('send', on.send);
    hear('draft', (hasDraft) => (this.#hasDraft = hasDraft));
    hear('write', () => this.#takeKeyboard());
    hear('size', ({ size, width, height }) => {
      if (size !== this.#state.size) return;
      this.#size = { width, height };
      this.#arrange();
    });
  }

  /** On the screen, null while it is hidden. */
  get bounds() {
    return this.#window.isVisible() ? this.#bounds : null;
  }

  get isBusy() {
    return this.#window.isFocused() || this.#hasDraft;
  }

  /** @param {Speech} speech @param {boolean} canAnswer @param {boolean} [isTyped] */
  say(speech, canAnswer, isTyped = !speech.isBack) {
    const { moods } = this.#state.labels;
    const { name } = this.#persona;
    this.#hasDraft = false;
    this.#resize({
      line: this.#state.line + 1,
      speaker: speech.mood ? `${name} (${moods[speech.mood]})` : name,
      text: speech.text,
      isTyped,
      mood: speech.mood,
      project: speech.project.label,
      hint: canAnswer ? 'answer' : speech.isBox ? 'answerInChat' : null,
      canClose: canAnswer || speech.stays,
      answer: 'closed',
      why: '',
    });
  }

  /** @param {Answer} answer */
  answer(answer, why = '') {
    this.#resize({ answer, why });
    if (answer === 'writing') this.#takeKeyboard();
    // After a failure the keyboard is not taken again: the owner may be writing in Orca by then.
    if (answer === 'sending' && this.#window.isFocused()) {
      this.#dropKeyboard();
      this.#window.showInactive();
      this.#focusOrcaAgain();
    }
  }

  /** @param {Place} place */
  place(place) {
    this.#place = place;
    this.#arrange();
  }

  /** Comes up as soon as the size of the line is known. */
  show() {
    this.#isWanted = true;
    this.#arrange();
  }

  hide() {
    this.#isWanted = false;
    if (!this.#window.isVisible()) return;
    const hadKeyboard = this.#window.isFocused();
    this.#update({ isShown: false });
    this.#dropKeyboard();
    if (hadKeyboard) this.#focusOrcaAgain();
  }

  destroy() {
    this.#window.destroy();
  }

  /** @param {Partial<BubbleState>} change */
  #resize(change) {
    // One that is on screen keeps its old size until the page has answered, a moment later.
    if (!this.#window.isVisible()) this.#size = null;
    this.#update({ ...change, size: this.#state.size + 1 });
  }

  /** @param {Partial<BubbleState>} [change] */
  #update(change) {
    this.#state = { ...this.#state, ...change };
    if (this.#isLoaded) this.#window.webContents.send('state', this.#state);
  }

  /** An old size would cut a new line, so nothing is placed or shown without the right one. */
  #arrange() {
    if (!this.#size || !this.#place) return;
    const { x, y, tailX: tail, tailUp } = layout(this.#place.window, this.#place.pet, this.#size);
    // In whole pixels: otherwise the page would draw the same bubble again for every step of a pet that moves.
    const tailX = Math.round(tail);
    if (tailX !== this.#state.tailX || tailUp !== this.#state.tailUp) this.#update({ tailX, tailUp });
    const bounds = {
      x: Math.round(x) - PAD.left,
      y: Math.round(y) - PAD.top,
      width: this.#size.width + PAD.left + PAD.right,
      height: this.#size.height + PAD.top + PAD.bottom,
    };
    // Compared with what was asked for: with a scaled display Windows may answer with a pixel more or less.
    if (!isSame(bounds, this.#bounds)) this.#window.setBounds((this.#bounds = bounds));
    if (!this.#isWanted || this.#window.isVisible()) return;
    this.#update({ isShown: true });
    this.#window.showInactive();
  }

  /** The bubble can have the keyboard only while an answer is written. Orca stays the active app on macOS. */
  #takeKeyboard() {
    if (process.platform !== 'linux') this.#window.setFocusable(true);
    // On Windows a window that can have the keyboard is put in the taskbar as well.
    this.#window.setSkipTaskbar(true);
    this.#window.focus();
    this.#window.webContents.focus();
  }

  /** Only leaving the screen gives the keyboard back. On Windows a visible window that may no longer have it would also
   * bring some other window to the front, so that is changed while it is hidden. */
  #dropKeyboard() {
    this.#window.hide();
    if (process.platform !== 'linux' && this.#window.isFocusable()) this.#window.setFocusable(false);
  }

  /** macOS returns to the active app by itself. */
  #focusOrcaAgain() {
    if (process.platform !== 'darwin') this.#focusOrca();
  }
}

/** @param {Rect} a @param {Rect|null} b */
function isSame(a, b) {
  return b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
