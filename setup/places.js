// Where everything goes. All of it is under the home folder and read at call time, so that tests can move it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';

/** @param {string[]} parts */
const inHome = (...parts) => path.join(os.homedir(), ...parts);

export const claude = () => inHome('.claude');
export const codex = () => inHome('.codex');
export const commands = () => inHome('.local', 'bin');

/** The folder the apps are in. */
export function apps() {
  if (isMac) return inHome('Applications');
  if (isWindows) return path.join(process.env.LOCALAPPDATA || inHome('AppData', 'Local'), 'Programs');
  return inHome('.local', 'share');
}

/** Where the installer builds. On the same disk as the apps, so that moving a new one into place is one step. */
export const workshop = () => path.join(apps(), '.pet-talk-installing');

/** Electron's `appData`, where each app keeps its settings. */
export function settings() {
  if (isMac) return inHome('Library', 'Application Support');
  if (isWindows) return process.env.APPDATA || inHome('AppData', 'Roaming');
  return process.env.XDG_CONFIG_HOME || inHome('.config');
}

/** Where the Start menu (Windows) or the desktop (Linux) looks for programs. macOS needs no entry. */
export function menu() {
  if (isWindows) return path.join(settings(), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  return inHome('.local', 'share', 'applications');
}

/** An app folder is named after the pet on macOS, where people see it, and after the id elsewhere. @param {{ id: string, name: string }} pet */
export function appOf({ id, name }) {
  return path.join(apps(), isMac ? `${name} Pet Talk.app` : `${id}-pet-talk`);
}

/** @param {string} app */
export function programOf(app) {
  if (isMac) return path.join(app, 'Contents', 'MacOS', 'PetTalk');
  return path.join(app, isWindows ? 'PetTalk.exe' : 'PetTalk');
}

/** @param {string} app */
export function resourcesOf(app) {
  return isMac ? path.join(app, 'Contents', 'Resources') : path.join(app, 'resources');
}

/** @param {string} folder @returns {string[]} */
export function namesIn(folder) {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
}

/** @param {string} file as latin1, so that every byte is one character @returns {string|null} */
export function bytesOf(file) {
  try {
    return fs.readFileSync(file, 'latin1');
  } catch {
    return null;
  }
}
