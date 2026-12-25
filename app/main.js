// Starts the pet: `--character <folder>` for one that is not inside the app, `--quit` to end the one that runs.

import { app, Menu } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { readPersona } from '../core/persona.js';
import { PetTalk } from './pet-talk.js';

/** @import { Persona } from '../core/persona.js' */

const QUIT_PATIENCE_MS = 10_000;

// Nobody looks at this app's output, and Electron's error window would take the keyboard from the owner.
process.on('uncaughtException', (error) => console.error(error));
// No Dock icon, also when it is started from the source folder.
if (process.platform === 'darwin') app.setActivationPolicy('accessory');

const { values: options } = parseArgs({
  args: process.argv.slice(1),
  options: { character: { type: 'string' }, quit: { type: 'boolean' } },
  strict: false,
});
const folder = typeof options.character === 'string' ? options.character : join(process.resourcesPath, 'character');
const persona = load(join(folder, 'character.json'));
/** The character's system prompt, for when the pet thinks for itself. */
const manner = readIfThere(join(folder, 'persona.md'));
if (persona) run(persona);
else app.exit(1);

/** @param {string} file */
function load(file) {
  try {
    return readPersona(readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`${file}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/** @param {string} file */
function readIfThere(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** @param {Persona} persona */
function run(persona) {
  app.setName(`${persona.name} Pet Talk`);
  // The lock for one app per pet belongs to this folder too.
  app.setPath('userData', join(app.getPath('appData'), `${persona.id}-pet-talk`));
  if (options.quit) endRunning();
  else if (app.requestSingleInstanceLock()) start(persona);
  else app.exit();
}

/** Returns when the running one has closed its pet and let go of the lock. Its process ends within a moment after that. */
async function endRunning() {
  const giveUpAt = Date.now() + QUIT_PATIENCE_MS;
  while (!app.requestSingleInstanceLock({ quit: true })) {
    if (Date.now() > giveUpAt) {
      console.error('The running pet does not close.');
      return app.exit(1);
    }
    await wait(100);
  }
  app.exit();
}

/** @param {Persona} persona */
function start(persona) {
  const petTalk = new PetTalk({ persona, manner, voiceFolder: join(folder, 'voice') });
  app.on('second-instance', (_event, _argv, _folder, data) => {
    if (/** @type {{ quit?: boolean }|null} */ (data)?.quit) app.quit();
    else petTalk.openMenu();
  });
  app.on('before-quit', () => petTalk.stop());
  // The pet lives in the tray; its windows come and go.
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => {
    // macOS finds the keys for copy and paste in the app's menu. Elsewhere the page has them itself. Not before the app is
    // ready: an app menu without entries ends Electron there.
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu', submenu: [] }, { role: 'editMenu' }]) : null);
    return petTalk.start();
  }).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
