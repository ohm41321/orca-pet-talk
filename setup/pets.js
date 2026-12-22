// The pets that are installed, and taking one out. A file is only touched when its content shows that it is ours.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mailbox } from '../system/paths.js';
import { commandFiles, isOurCommand } from './commands.js';
import { SetupError, edit } from './files.js';
import { forgetLogin, menuFiles } from './menu.js';
import { apps, bytesOf, commands, namesIn, programOf, resourcesOf, settings } from './places.js';
import { stop } from './processes.js';
import { edits, isOurRules, petsInRules, rulesFile } from './rules.js';

const isMac = process.platform === 'darwin';

/** Ids go into paths, so nothing else may pass for one. @param {string} id */
export const isId = (id) => /^[a-z][a-z0-9-]{1,29}$/.test(id);

/** The id of the pet an app folder belongs to; null when it is not one of ours. @param {string} app @returns {string|null} */
export function petOf(app) {
  if (isMac) {
    const about = bytesOf(path.join(app, 'Contents', 'Info.plist')) ?? '';
    return about.match(/<key>CFBundleIdentifier<\/key>\s*<string>local\.([a-z][a-z0-9-]*)\.pet-talk<\/string>/)?.[1] ?? null;
  }
  const id = path.basename(app).match(/^([a-z][a-z0-9-]*)-pet-talk$/)?.[1];
  return id && fs.existsSync(path.join(resourcesOf(app), 'character', 'character.json')) ? id : null;
}

/** App folders of one pet: more than one after a change of name on macOS. @param {string} id */
export function appsOf(id) {
  return namesIn(apps()).map((name) => path.join(apps(), name)).filter((app) => petOf(app) === id);
}

/** Ids of all installed pets, also of one whose app is already in the Trash. @returns {string[]} */
export function findPets() {
  const inApps = namesIn(apps()).flatMap((name) => petOf(path.join(apps(), name)) ?? []);
  const inCommands = namesIn(commands()).filter((name) => name.endsWith('-say') && isOurCommand(path.join(commands(), name)));
  return [...new Set([...inApps, ...petsInRules(), ...inCommands.map((name) => name.slice(0, -'-say'.length))])].filter(isId).sort();
}

/** The old Swift version has its character in another place and does not know `--quit`. @param {string} app */
export function stopApp(app) {
  return stop(app, { answersQuit: fs.existsSync(path.join(resourcesOf(app), 'character')) });
}

/**
 * Removes everything of one pet but its lines in the owner's files.
 * @param {string} id @returns {Promise<string[]>} what was removed
 */
export async function removePet(id) {
  const old = appsOf(id);
  for (const app of old) await stopApp(app);
  forgetLogin(id);
  const files = [
    ...old,
    ...menuFiles(id),
    ...commandFiles(id).filter(isOurCommand),
    ...[rulesFile(id)].filter((file) => isOurRules(file, id)),
    ...[path.join(settings(), `${id}-pet-talk`)].filter((folder) => fs.existsSync(folder)),
  ];
  for (const file of files) remove(file);
  forgetSwiftSettings(id);
  if (fs.existsSync(mailbox(id))) remove(mailbox(id));
  return files;
}

/** The old version's settings. @param {string} id */
export function forgetSwiftSettings(id) {
  const file = path.join(settings(), '..', 'Preferences', `local.${id}.pet-talk`);
  if (!isMac || !fs.existsSync(`${file}.plist`)) return;
  try {
    execFileSync('/usr/bin/defaults', ['delete', file], { stdio: 'ignore' }); // or the system goes on remembering them
  } catch {}
  fs.rmSync(`${file}.plist`, { force: true });
}

/** @param {string} file */
function remove(file) {
  try {
    fs.rmSync(file, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    throw new SetupError(`${file}: cannot be removed (${error instanceof Error ? error.message : error})`);
  }
}

/**
 * Takes the pets' lines out of the owner's files. One file that cannot be changed does not keep the other from it.
 * @param {string[]} ids @returns {Promise<{ files: string[], problems: string[] }>}
 */
export async function forgetRules(ids) {
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const problems = [];
  for (const { file, change } of edits(null, ids)) {
    const before = bytesOf(file);
    try {
      await edit(file, change);
      if (bytesOf(file) !== before) files.push(file);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { files, problems };
}
