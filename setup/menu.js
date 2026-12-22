// The entry in the Start menu or on the Linux desktop, and what starts the app at login.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bytesOf, menu, namesIn, programOf, settings } from './places.js';
import { powershell, startArguments } from './processes.js';
import { rename, replace } from './files.js';

const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';

/**
 * The text of the .desktop file. A copy of it in the autostart folder starts the app at login in the same way.
 * @param {string} name @param {string} program @param {string[]} args
 */
export function desktopEntry(name, program, args) {
  // Quoted once for the command line and once more for the file, as the Desktop Entry Specification asks.
  const quoted = `"${program.replace(/["`$\\]/g, '\\$&').replaceAll('%', '%%')}"`.replaceAll('\\', '\\\\');
  return `[Desktop Entry]
Type=Application
Name=${name} Pet Talk
Comment=Speech bubbles for the pet in Orca
Exec=${[quoted, ...args].join(' ')}
Terminal=false
Categories=Utility;
`;
}

/** @param {string} id */
const desktopFile = (id) => path.join(menu(), `${id}-pet-talk.desktop`);
/** @param {string} id */
const autostartFile = (id) => path.join(settings(), 'autostart', `${id}-pet-talk.desktop`);

/** Start menu entries that lead to this pet's app, whatever name it had. @param {string} id */
function shortcuts(id) {
  const target = `\\${id}-pet-talk\\PetTalk.exe`.toLowerCase();
  return namesIn(menu()).filter((name) => name.endsWith('.lnk')).map((name) => path.join(menu(), name)).filter((file) => {
    const bytes = bytesOf(file)?.toLowerCase() ?? '';
    return bytes.includes(target) || bytes.includes(target.replace(/./g, '$&\0')); // a shortcut has UTF-16 in it too
  });
}

/** @param {{ id: string, name: string }} pet @param {string} app */
export async function addToMenu({ id, name }, app) {
  if (isLinux) {
    const entry = desktopEntry(name, programOf(app), startArguments(app));
    fs.mkdirSync(menu(), { recursive: true });
    await replace(desktopFile(id), entry);
    if (fs.existsSync(autostartFile(id))) await replace(autostartFile(id), entry);
  }
  if (isWindows) {
    fs.mkdirSync(menu(), { recursive: true });
    for (const old of shortcuts(id)) fs.rmSync(old, { force: true });
    const draft = path.join(menu(), `${id}-pet-talk.lnk`);
    powershell(
      '$link = (New-Object -ComObject WScript.Shell).CreateShortcut($env:PET_LINK); $link.TargetPath = $env:PET_PROGRAM; '
      + '$link.WorkingDirectory = $env:PET_FOLDER; $link.Save()',
      { PET_LINK: draft, PET_PROGRAM: programOf(app), PET_FOLDER: os.homedir() },
    );
    await rename(draft, path.join(menu(), `${name} Pet Talk.lnk`)); // WScript.Shell cannot save under a Thai name
  }
}

/** The menu entry, and on Linux what starts it at login. @param {string} id @returns {string[]} */
export function menuFiles(id) {
  if (isLinux) return [desktopFile(id), autostartFile(id)].filter((file) => fs.existsSync(file));
  return isWindows ? shortcuts(id) : [];
}

/** Windows keeps what starts at login in the registry; app/login-item.js gives it this name. @param {string} id */
export function forgetLogin(id) {
  if (!isWindows) return;
  for (const key of ['Run', 'Explorer\\StartupApproved\\Run']) {
    const place = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\${key}`;
    spawnSync('reg.exe', ['delete', place, '/v', `${id}-pet-talk`, '/f'], { stdio: 'ignore', windowsHide: true });
  }
}
