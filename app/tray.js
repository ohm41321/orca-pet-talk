// The cat in the menu bar or the taskbar, with the menu.

import { Menu, Tray } from 'electron';
import { join } from 'node:path';

/** @import { MenuEntry } from './pet-talk.js' */

export class PetTray {
  #tray;
  #menu;

  /** @param {{ name: string, menu: () => MenuEntry[] }} options */
  constructor({ name, menu }) {
    this.#menu = menu;
    // macOS colours a "Template" picture itself.
    this.#tray = new Tray(join(import.meta.dirname, 'icons', process.platform === 'darwin' ? 'catTemplate.png' : 'cat.png'));
    this.#tray.setToolTip(name);
    // Opening at login can also be changed in the system's settings.
    this.#tray.on('mouse-enter', () => this.refresh());
    if (process.platform === 'win32') this.#tray.on('click', () => this.#tray.popUpContextMenu());
  }

  refresh() {
    this.#tray.setContextMenu(Menu.buildFromTemplate(this.#menu()));
  }

  destroy() {
    this.#tray.destroy();
  }
}
