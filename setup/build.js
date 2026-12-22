// Makes the app that is installed: Electron, this project and one character in one folder.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { copyCharacter } from './characters.js';
import { SetupError } from './files.js';
import { resourcesOf } from './places.js';

const { platform, arch } = process;
const root = path.join(import.meta.dirname, '..');
/** koffi's compiled part is a package of its own for each system. */
const native = `@koromix/koffi-${platform}-${arch}`;
/** What `dependencies` in package.json needs at run time. */
const packages = ['koffi', native];

/**
 * @param {{ persona: import('../core/persona.js').Persona, character: string, work: string }} what `character` is its folder,
 *    `work` an empty folder to build in
 * @returns {Promise<string>} the app's folder, ready to be moved into place
 */
export async function buildApp({ persona, character, work }) {
  if (!fs.existsSync(path.join(root, 'node_modules', '@electron', 'packager'))) {
    throw new SetupError('Something is missing. Run "npm install" in this folder first.');
  }
  if (!fs.existsSync(path.join(root, 'node_modules', native))) {
    throw new SetupError(`${native} is missing. Run "npm install" again, with the Node you use now (${platform} ${arch}).`);
  }
  const { packager } = await import('@electron/packager');
  const electron = createRequire(import.meta.url);

  copyCharacter(character, path.join(work, 'character'));
  const name = `${persona.name} Pet Talk`;
  /** @type {import('@electron/packager').Options} */
  const options = {
    dir: root,
    out: work,
    tmpdir: false,
    platform: /** @type {import('@electron/packager').OfficialPlatform} */ (platform),
    arch: /** @type {import('@electron/packager').OfficialArch} */ (arch),
    name,
    executableName: 'PetTalk',
    electronVersion: electron('electron/package.json').version,
    // The checksums npm brought along: with Electron in the cache nothing has to be downloaded.
    download: { checksums: electron('electron/checksums.json'), cacheRoot: process.env.electron_config_cache },
    asar: false,
    prune: false,
    ignore: (file) => !isNeeded(file),
    extraResource: path.join(work, 'character'),
    appBundleId: `local.${persona.id}.pet-talk`,
    extendInfo: { LSUIElement: true }, // no icon in the Dock
    quiet: true,
  };
  const [folder] = await packager(options);
  const app = platform === 'darwin' ? path.join(folder, `${name}.app`) : folder;
  check(app);
  if (platform === 'darwin') sign(app, name);
  return app;
}

/** @param {string} file from the project's folder, with / */
function isNeeded(file) {
  const needed = ['app', 'core', 'system', 'package.json', ...packages.map((name) => `node_modules/${name}`)];
  if (platform === 'win32') needed.push('bin/pet-say.js');
  // The folders on the way to something that is needed, and everything in it.
  return needed.some((each) => `/${each}/`.startsWith(`${file}/`) || file.startsWith(`/${each}/`));
}

/** @param {string} app */
function check(app) {
  const missing = ['character/character.json', 'character/persona.md', ...packages.map((name) => `app/node_modules/${name}`)]
    .filter((each) => !fs.existsSync(path.join(resourcesOf(app), each)));
  if (missing.length) throw new Error(`The app was built without ${missing.join(' and ')}`);
}

/** Apple's processors only run signed programs. "-" signs without a certificate, enough for the machine it was built on. @param {string} app @param {string} name */
function sign(app, name) {
  const tool = (/** @type {string} */ file, /** @type {string[]} */ ...args) => execFileSync(file, args, { stdio: 'pipe' });
  tool('/usr/bin/plutil', '-replace', 'CFBundleDisplayName', '-string', name, path.join(app, 'Contents', 'Info.plist'));
  tool('/usr/bin/xattr', '-cr', app); // Finder's notes on a file make signing fail
  tool('/usr/bin/codesign', '--force', '--deep', '--sign', '-', app);
  tool('/usr/bin/codesign', '--verify', '--deep', '--strict', app);
}
