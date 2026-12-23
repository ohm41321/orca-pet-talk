// Asks the owner before the pet's own chats use Claude. A window of the system and the app's own words, so that no character can
// make it look or sound like something else.

import { fill, labelsOf } from '../core/persona.js';

/** @import { App, BrowserWindow, Dialog, MessageBoxOptions } from 'electron' */
/** @import { Persona } from '../core/persona.js' */

const NO = 0;
const YES = 1;

export class Consent {
  #persona;
  #app;
  #dialog;
  #settingsFile;
  #openHolder;

  /** `openHolder` opens a window for a message box to hang on, where it needs one.
   * @param {{ persona: Persona, app: Pick<App, 'focus'>, dialog: Pick<Dialog, 'showMessageBox'>, settingsFile: string,
   *   openHolder?: () => BrowserWindow }} options */
  constructor({ persona, app, dialog, settingsFile, openHolder }) {
    this.#persona = persona;
    this.#app = app;
    this.#dialog = dialog;
    this.#settingsFile = settingsFile;
    this.#openHolder = openHolder;
  }

  /** @param {number} times how often a day the pet would start a chat by itself @returns {Promise<boolean>} */
  async ask(times) {
    const { name } = this.#persona;
    const labels = labelsOf(this.#persona);
    const say = (/** @type {string} */ text) => fill(text, { name, times: String(times) });
    const detail = [labels.consentDetail, ...(times ? [labels.consentChats] : []), labels.consentMenu].map(say).join('\n\n');
    const response = await this.#open({
      type: 'question',
      message: say(labels.consent),
      detail,
      buttons: [labels.consentNo, labels.consentYes],
      // Neither Enter nor Escape says yes: the owner may have been typing.
      defaultId: NO,
      cancelId: NO,
    });
    return response === YES;
  }

  /** An earlier yes is still on the disk, and the owner has chosen otherwise: no Claude at all, or another number of chats a day.
   * @param {'off'|'chats'} choice */
  async tellUnsaved(choice) {
    const { name } = this.#persona;
    const labels = labelsOf(this.#persona);
    const say = (/** @type {string} */ text) => fill(text, { name, file: this.#settingsFile });
    const [message, detail] = choice === 'off' ? [labels.unsavedOff, labels.unsavedOffDetail] : [labels.unsavedChats, labels.unsavedChatsDetail];
    await this.#open({ type: 'warning', message: say(message), detail: [detail, labels.unsavedFile].map(say).join('\n\n'), buttons: [labels.close] });
  }

  /** @param {MessageBoxOptions} options @returns {Promise<number>} the button that was pressed */
  async #open(options) {
    const box = { title: `${this.#persona.name} Pet Talk`, noLink: true, ...options };
    // The app has no window of its own that is active, and this one would open behind Orca.
    this.#app.focus({ steal: true });
    const holder = this.#openHolder?.();
    try {
      return (await (holder ? this.#dialog.showMessageBox(holder, box) : this.#dialog.showMessageBox(box))).response;
    } finally {
      holder?.destroy();
    }
  }
}
