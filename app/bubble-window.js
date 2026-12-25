// The speech bubble's window. The page draws and measures the bubble, this side decides where it goes and who has the keyboard.

import { labelsOf } from '../core/persona.js';
import { layout } from '../core/placement.js';
import { canIgnore } from '../core/stop.js';
import { openFloatingPage } from './page.js';

/** @import { BrowserWindow } from 'electron' */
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
 *   project: string, hint: 'answer'|'answerInChat'|null, canIgnore: boolean, canClose: boolean, answer: Answer, why: string,
 *   tailX: number, tailUp: boolean, isShown: boolean,
 * }} BubbleState
 */

/** A window with the bubble's page in it. `bounds` is what was asked for last.
 * @typedef {{ window: BrowserWindow, isLoaded: boolean, bounds: Rect|null }} Page */

const isLinux = process.platform === 'linux';

/** Room in the window around the bubble: for the badge on its corner, and for half of the outline on the other sides. */
const PAD = { left: 14, top: 14, right: 2, bottom: 2 };

export class BubbleWindow {
  #persona;
  #focusOrca;
  #on;
  /** For reading. It never gets the keyboard, except on macOS and Windows while an answer is written.
   * @type {Page} */
  #reader;
  /** Electron cannot let a window have the keyboard later on Linux, so there an answer is written in a window of its own. The
   * window manager takes care of that one, and may put it elsewhere or behind a full-screen window: no place for a line that
   * comes by itself. Made with the first line that can be answered, so that it is ready for the click. @type {Page|null} */
  #writer = null;
  /** The one of them that shows the bubble now. */
  #page;
  /** The other one, still on the screen until this one is drawn. @type {Page|null} */
  #leaving = null;
  /** @type {BubbleState} */
  #state;
  /** Null until the page has measured what it shows now. @type {{ width: number, height: number }|null} */
  #size = null;
  /** @type {Place|null} */
  #place = null;
  #isWanted = false;
  /** Once it is on the screen. */
  #isKeyboardWanted = false;
  #hasDraft = false;

  /** @param {{ persona: Persona, focusOrca: () => void, on: { click(): void, close(): void, ignore(): void, send(draft: string): void } }} options */
  constructor({ persona, focusOrca, on }) {
    this.#persona = persona;
    this.#focusOrca = focusOrca;
    this.#state = {
      line: 0, size: 0, language: persona.language, labels: labelsOf(persona), speaker: persona.name,
      // Never shown. The page lays it out while nobody waits, so that its fonts are there for the first real line.
      text: persona.lines.test, isTyped: false, mood: null,
      project: '', hint: null, canIgnore: false, canClose: false, answer: 'closed', why: '', tailX: 60, tailUp: false, isShown: false,
    };
    this.#on = on;
    this.#page = this.#reader = this.#open(false);
  }

  /** @param {boolean} isForWriting on Linux */
  #open(isForWriting) {
    const window = openFloatingPage('bubble', { width: 1, height: 1, title: this.#persona.name, focusable: isForWriting });
    /** @type {Page} */
    const page = { window, isLoaded: false, bounds: null };
    window.on('close', (event) => {
      // Alt+F4 while an answer is written.
      event.preventDefault();
      this.#on.close();
    });
    const { webContents } = window;
    webContents.on('did-finish-load', () => {
      page.isLoaded = true;
      // Also the one that is not in use yet, so that its fonts are there.
      webContents.send('state', this.#state);
    });
    webContents.on('render-process-gone', () => (page.isLoaded = false));

    /** What the page says about a line that is gone by now does not count.
     * @param {string} channel @param {(value: any) => void} run */
    const hear = (channel, run) => {
      webContents.ipc.on(channel, (_event, line, value) => {
        if (page === this.#page && line === this.#state.line) run(value);
      });
    };
    hear('click', this.#on.click);
    hear('close', this.#on.close);
    hear('ignore', this.#on.ignore);
    hear('send', this.#on.send);
    hear('draft', (hasDraft) => (this.#hasDraft = hasDraft));
    hear('write', () => this.#takeKeyboard());
    hear('size', ({ size, width, height }) => {
      if (size !== this.#state.size) return;
      this.#size = { width, height };
      this.#arrange();
    });
    return page;
  }

  /** On the screen, null while it is hidden. */
  get bounds() {
    const { window, bounds } = this.#leaving ?? this.#page;
    return window.isVisible() ? bounds : null;
  }

  get isBusy() {
    return this.#isKeyboardWanted || this.#page.window.isFocused() || this.#hasDraft;
  }

  /** @param {Speech} speech @param {boolean} canAnswer @param {boolean} [isTyped] */
  say(speech, canAnswer, isTyped = !speech.isBack) {
    const { moods } = this.#state.labels;
    const { name } = this.#persona;
    this.#hasDraft = false;
    this.#isKeyboardWanted = false;
    if (isLinux && canAnswer) this.#writer ??= this.#open(true);
    this.#use(this.#reader);
    this.#resize({
      line: this.#state.line + 1,
      speaker: speech.mood ? `${name} (${moods[speech.mood]})` : name,
      text: speech.text,
      isTyped,
      mood: speech.mood,
      project: speech.project.label,
      hint: canAnswer ? 'answer' : speech.isBox ? 'answerInChat' : null,
      canIgnore: canIgnore(speech),
      canClose: canAnswer || speech.stays,
      answer: 'closed',
      why: '',
    });
  }

  /** @param {Answer} answer */
  answer(answer, why = '') {
    // What was written stays in its field, also while it is sent and after a failure.
    this.#use(answer === 'closed' ? this.#reader : this.#writer ?? this.#reader);
    this.#resize({ answer, why });
    const { window } = this.#page;
    if (answer === 'writing') this.#takeKeyboard();
    // After a failure the keyboard is not taken again: the owner may be writing in Orca by then.
    if (answer === 'sending' && window.isFocused()) {
      this.#dropKeyboard();
      window.showInactive();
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
    this.#isKeyboardWanted = false;
    if (!this.#page.window.isVisible() && !this.#leaving) return;
    const hadKeyboard = this.#page.window.isFocused();
    this.#update({ isShown: false });
    this.#dropKeyboard();
    if (hadKeyboard) this.#focusOrcaAgain();
  }

  destroy() {
    for (const page of [this.#reader, this.#writer]) page?.window.destroy();
  }

  /** @param {Page} page */
  #use(page) {
    if (page === this.#page) return;
    if (this.#leaving === page) this.#leaving = null;
    else if (this.#page.window.isVisible()) this.#leaving = this.#page;
    this.#page = page;
  }

  /** @param {Partial<BubbleState>} change */
  #resize(change) {
    // One that is on screen keeps its old size until the page has answered, a moment later.
    if (!this.#page.window.isVisible()) this.#size = null;
    this.#update({ ...change, size: this.#state.size + 1 });
  }

  /** @param {Partial<BubbleState>} [change] */
  #update(change) {
    this.#state = { ...this.#state, ...change };
    if (this.#page.isLoaded) this.#page.window.webContents.send('state', this.#state);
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
    const { window } = this.#page;
    // Compared with what was asked for: with a scaled display Windows may answer with a pixel more or less.
    if (!isSame(bounds, this.#page.bounds)) {
      window.setBounds((this.#page.bounds = bounds));
      // On the way to a monitor with another scale Windows counts the size with the scale of the one it comes from.
      if (process.platform === 'win32' && !isAboutAsBig(window.getBounds(), bounds)) window.setBounds(bounds);
    }
    if (!this.#isWanted || window.isVisible()) return;
    this.#update({ isShown: true });
    window.showInactive();
    const hadKeyboard = this.#leaving?.window.isFocused();
    this.#leaving?.window.hide();
    this.#leaving = null;
    if (this.#isKeyboardWanted) this.#takeKeyboard();
    else if (hadKeyboard) this.#focusOrcaAgain();
  }

  /** The bubble can have the keyboard only while an answer is written. Orca stays the active app on macOS. */
  #takeKeyboard() {
    const { window } = this.#page;
    // The window for writing is still on its way.
    this.#isKeyboardWanted = isLinux && !window.isVisible();
    if (this.#isKeyboardWanted) return;
    if (!isLinux) window.setFocusable(true);
    // On Windows a window that can have the keyboard is put in the taskbar as well.
    window.setSkipTaskbar(true);
    window.focus();
    window.webContents.focus();
  }

  /** Only leaving the screen gives the keyboard back. On Windows a visible window that may no longer have it would also
   * bring some other window to the front, so that is changed while it is hidden. */
  #dropKeyboard() {
    const { window } = this.#page;
    window.hide();
    this.#leaving?.window.hide();
    this.#leaving = null;
    if (!isLinux && window.isFocusable()) window.setFocusable(false);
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

/** @param {Rect} a @param {Rect} b */
function isAboutAsBig(a, b) {
  return Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
}
