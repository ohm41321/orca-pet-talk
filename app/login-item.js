// Whether the pet opens when the owner logs in.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** @import { App } from 'electron' */
/** @import { Persona } from '../core/persona.js' */

export class LoginItem {
  #persona;
  #app;
  #platform;
  #showError;

  /** @param {{ persona: Persona, app: Pick<App, 'isPackaged'|'getLoginItemSettings'|'setLoginItemSettings'>,
   *    platform?: NodeJS.Platform, showError?: (message: string) => void }} options */
  constructor({ persona, app, platform = process.platform, showError = console.error }) {
    this.#persona = persona;
    this.#app = app;
    this.#platform = platform;
    this.#showError = showError;
  }

  /** Started from its source folder, it is Electron itself that would open at login. */
  get isAvailable() {
    return this.#app.isPackaged;
  }

  get isOn() {
    if (this.#platform === 'linux') return this.#isInAutostart();
    const { openAtLogin, executableWillLaunchAtLogin } = this.#app.getLoginItemSettings();
    // Windows keeps an entry that was switched off in the Task Manager.
    return this.#platform === 'win32' ? executableWillLaunchAtLogin : openAtLogin;
  }

  set isOn(isOn) {
    try {
      if (this.#platform !== 'linux') this.#app.setLoginItemSettings({ openAtLogin: isOn, name: `${this.#persona.id}-pet-talk` });
      else if (isOn) this.#writeFile();
      else rmSync(this.#file, { force: true });
    } catch (error) {
      this.#showError(error instanceof Error ? error.message : String(error));
    }
  }

  get #file() {
    const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
    return join(config, 'autostart', `${this.#persona.id}-pet-talk.desktop`);
  }

  /** A desktop's own list of login programs switches one off with a line in its file. */
  #isInAutostart() {
    try {
      const [entry] = readFileSync(this.#file, 'utf8').split(/^\[(?!Desktop Entry\])/m);
      return !/^(Hidden[ \t]*=[ \t]*true|X-GNOME-Autostart-enabled[ \t]*=[ \t]*false)\s*$/m.test(entry);
    } catch {
      return false;
    }
  }

  #writeFile() {
    // The same switches as now: without the one for X11 the bubble could not be placed.
    const command = [process.execPath, ...process.argv.slice(1)].map(quoted).join(' ');
    const lines = ['[Desktop Entry]', 'Type=Application', `Name=${this.#persona.name} Pet Talk`, `Exec=${command}`];
    mkdirSync(dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, `${lines.join('\n')}\n`);
  }
}

/** An argument in a desktop file's `Exec`: quoted once for the command, and its backslashes once more for the file.
 * @param {string} argument */
function quoted(argument) {
  return `"${argument.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;
}
