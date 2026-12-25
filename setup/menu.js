// The entry in the Start menu or on the Linux desktop, and what starts the app at login.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bytesOf, menu, namesIn, programOf, settings } from './places.js';
import { powershell, startArguments } from './processes.js';
import { remove, rename, replace } from './files.js';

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

/** What the desktop wrote into the autostart file to switch the app off stays in the new one. @param {string} entry @param {string} before */
export function stillOff(entry, before) {
  return entry + (before.match(/^(Hidden|X-GNOME-Autostart-enabled)[ \t]*=.*$/gm) ?? []).map((line) => `${line}\n`).join('');
}

/**
 * WScript.Shell writes only letters of the system's own code page, so a home folder with a Thai name can become question marks or
 * an error. Shell.Application writes them all, but only into a shortcut that is there already.
 */
const MAKE_SHORTCUT = `
$shell = New-Object -ComObject WScript.Shell
try {
  $link = $shell.CreateShortcut($env:PET_LINK)
  $link.TargetPath = $env:PET_PROGRAM
  $link.WorkingDirectory = $env:PET_FOLDER
  $isRight = (Test-Path -LiteralPath $link.TargetPath) -and (Test-Path -LiteralPath $link.WorkingDirectory)
  if ($isRight) { $link.Save() }
} catch { $isRight = $false }
if (-not $isRight) {
  $name = [guid]::NewGuid().ToString() + '.lnk'
  $draft = Join-Path $env:ProgramData $name
  try {
    $link = $shell.CreateShortcut($draft)
    $link.TargetPath = Join-Path $env:SystemRoot 'explorer.exe'
    $link.Save()
    $link = (New-Object -ComObject Shell.Application).NameSpace($env:ProgramData).ParseName($name).GetLink
    $link.Path = $env:PET_PROGRAM
    $link.WorkingDirectory = $env:PET_FOLDER
    $link.Save()
    [IO.File]::Copy($draft, $env:PET_LINK, $true)
  } finally { Remove-Item -LiteralPath $draft -Force -ErrorAction SilentlyContinue }
}`;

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
    const before = bytesOf(autostartFile(id));
    if (before !== null) await replace(autostartFile(id), stillOff(entry, before));
  }
  if (isWindows) {
    fs.mkdirSync(menu(), { recursive: true });
    const draft = path.join(menu(), `${id}-pet-talk.lnk`);
    const old = shortcuts(id).filter((file) => file !== draft);
    powershell(MAKE_SHORTCUT, { PET_LINK: draft, PET_PROGRAM: programOf(app), PET_FOLDER: os.homedir() });
    for (const file of old) await remove(file);
    await rename(draft, path.join(menu(), `${name} Pet Talk.lnk`));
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
