// The cat in the menu bar or the taskbar, with the menu.

import { Menu, Notification, Tray } from 'electron';
import { join } from 'node:path';
import { openMenu } from './page.js';

/** @import { MenuEntry } from './pet-talk.js' */

export class PetTray {
  #tray;
  #menu;
  #name;
  #isOpen = false;

  /** @param {{ name: string, menu: () => MenuEntry[] }} options */
  constructor({ name, menu }) {
    this.#menu = menu;
    this.#name = name;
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

  /** The same menu without the cat: GNOME shows none unless it has an extension for it. */
  open() {
    if (this.#isOpen) return;
    this.#isOpen = true;
    openMenu(this.#menu(), { closed: () => (this.#isOpen = false) });
  }

  /** A message of the system, for when the pet itself cannot be seen. @param {string} text */
  tell(text) {
    // Windows shows the other kind only for apps that its Start menu knows by an id.
    if (process.platform === 'win32') this.#tray.displayBalloon({ title: this.#name, content: text, iconType: 'warning' });
    else new Notification({ title: this.#name, body: text }).show();
  }

  destroy() {
    this.#tray.destroy();
  }
}
