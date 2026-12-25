// The <id>-say command: installing it, and how it is written so that a shell finds it.

import fs from 'node:fs';
import path from 'node:path';
import { replace } from './files.js';
import { bytesOf, commands } from './places.js';

const isWindows = process.platform === 'win32';
const bin = path.join(import.meta.dirname, '..', 'bin');

/** Both forms of the command say this in their first lines. */
const MARK = 'the Orca pet says it in a speech';

/** @param {string} id @returns {string[]} */
export function commandFiles(id) {
  const file = path.join(commands(), `${id}-say`);
  return isWindows ? [file, `${file}.cmd`] : [file];
}

/** @param {string} file */
export const isOurCommand = (file) => bytesOf(file)?.slice(0, 1000).includes(MARK) ?? false;

/** @param {string} id */
export async function writeCommand(id) {
  fs.mkdirSync(commands(), { recursive: true });
  const [sh, cmd] = commandFiles(id);
  // Git may have changed the line ends: sh cannot read CRLF, and cmd wants it.
  const source = (/** @type {string} */ name) => fs.readFileSync(path.join(bin, name), 'utf8').replace(/\r\n/g, '\n');
  await replace(sh, source('pet-say'), null, 0o755);
  if (cmd) await replace(cmd, source('pet-say.cmd').replaceAll('\n', '\r\n'));
}

/**
 * How the command is written. The short name works only when its folder is on PATH. PowerShell always gets the whole path: Git Bash may
 * have the folder on a PATH of its own, and this may be running there.
 * @param {string} id
 * @returns {{ command: string, powershell: string, typed: string }} for the agents' sh, for their PowerShell, and for the
 *    owner's own terminal
 */
export function commandOf(id) {
  const same = (/** @type {string} */ folder) => (isWindows ? path.resolve(folder).toLowerCase() : path.resolve(folder));
  const isOnPath = (process.env.PATH ?? '').split(path.delimiter).some((each) => each && same(each) === same(commands()));
  const name = `${id}-say`;
  if (!isWindows) {
    const command = isOnPath ? name : `~/.local/bin/${name}`;
    return { command, powershell: '', typed: command };
  }

  const file = path.join(commands(), name);
  const slashes = file.replaceAll('\\', '/');
  // Without .cmd PowerShell would take the file meant for Git Bash, which it cannot run.
  const powershell = `& "${slashes}.cmd"`;
  if (isOnPath) return { command: name, powershell, typed: name };
  const hasSpaces = /[^\w:.\\/~-]/.test(file);
  return {
    command: hasSpaces ? `"${slashes}"` : slashes,
    powershell,
    typed: hasSpaces ? `& "${file}.cmd"` : `${file}.cmd`,
  };
}
