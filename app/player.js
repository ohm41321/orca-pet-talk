// Plays a recording in a page nobody sees. The page is only there once the pet has spoken.

import { pathToFileURL } from 'node:url';
import { openPage } from './page.js';

/** @import { BrowserWindow } from 'electron' */

export class PagePlayer {
  /** @type {BrowserWindow|null} */
  #window = null;
  isPlaying = false;

  /** @param {string} file */
  play(file) {
    this.isPlaying = true;
    const url = pathToFileURL(file).href;
    if (this.#window) return this.#window.webContents.send('play', url);
    const window = (this.#window = openPage('player'));
    window.webContents.once('did-finish-load', () => window.webContents.send('play', url));
    window.webContents.ipc.on('ended', () => (this.isPlaying = false));
    window.webContents.on('render-process-gone', () => this.stop());
  }

  stop() {
    this.#window?.destroy();
    this.#window = null;
    this.isPlaying = false;
  }
}
