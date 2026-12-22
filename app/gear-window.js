// A small settings button at the pet's feet. It opens the same menu as the cat in the tray.

import { Menu } from 'electron';
import { openFloatingPage } from './page.js';

/** @import { BrowserWindow } from 'electron' */
/** @import { Rect } from '../core/placement.js' */
/** @import { MenuEntry } from './pet-talk.js' */

const SIDE = 30;

export class GearWindow {
  #label;
  #language;
  #menu;
  /** Made when the pointer first comes to the pet. @type {BrowserWindow|null} */
  #window = null;
  #isMenuOpen = false;

  /** @param {{ label: string, language: string, menu: () => MenuEntry[] }} options */
  constructor({ label, language, menu }) {
    this.#label = label;
    this.#language = language;
    this.#menu = menu;
  }

  get isVisible() {
    return this.#window?.isVisible() ?? false;
  }

  /** The lower left corner of the sprite's box, empty for most pets. @param {Rect} pet */
  show(pet) {
    const window = (this.#window ??= this.#open());
    if (this.#isMenuOpen) return;
    window.setBounds({
      x: Math.round(pet.x + pet.width * 0.03),
      y: Math.round(pet.y + pet.height * 0.92) - SIDE,
      width: SIDE,
      height: SIDE,
    });
    if (!window.isVisible()) window.showInactive();
  }

  hide() {
    // The menu belongs to this window and would go with it.
    if (this.isVisible && !this.#isMenuOpen) this.#window?.hide();
  }

  destroy() {
    this.#window?.destroy();
  }

  #open() {
    const window = openFloatingPage('gear', { width: SIDE, height: SIDE, title: this.#label });
    window.webContents.on('did-finish-load', () => window.webContents.send('state', { label: this.#label, language: this.#language }));
    window.webContents.ipc.on('open', () => {
      this.#isMenuOpen = true;
      Menu.buildFromTemplate(this.#menu()).popup({ window, x: 0, y: SIDE + 4, callback: () => (this.#isMenuOpen = false) });
    });
    return window;
  }
}
