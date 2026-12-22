// A home folder of its own for each test: nothing here may reach the real one.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NAMES = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CONFIG_HOME', 'TEMP', 'TMP'];

/**
 * Moves the home folder until the test ends.
 * @param {import('node:test').TestContext} t @param {string[]} folders to make in it
 * @returns {{ home: string, at: (...parts: string[]) => string }}
 */
export function newHome(t, ...folders) {
  const before = NAMES.map((name) => /** @type {const} */ ([name, process.env[name]]));
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pet home ')));
  const at = (/** @type {string[]} */ ...parts) => path.join(home, ...parts);
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  Object.assign(process.env, { HOME: home, USERPROFILE: home, LOCALAPPDATA: at('AppData', 'Local'), APPDATA: at('AppData', 'Roaming'), XDG_CONFIG_HOME: at('.config') });
  if (process.platform === 'win32') Object.assign(process.env, { TEMP: at('Temp'), TMP: at('Temp') });
  if (os.homedir() !== home) throw new Error(`The home folder is still ${os.homedir()}`);
  for (const folder of ['Temp', ...folders]) fs.mkdirSync(at(folder), { recursive: true });
  return { home, at };
}

/** An id no real pet has: the mailbox is outside the home folder. */
let count = 0;
export const newId = () => `t${process.pid}-${(count += 1)}`;
