// The pets that are installed, and taking one out. A file is only touched when its content shows that it is ours.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mailbox } from '../system/paths.js';
import { commandFiles, isOurCommand } from './commands.js';
import { SetupError, edit, remove, rename } from './files.js';
import { forgetLogin, menuFiles } from './menu.js';
import { apps, bytesOf, commands, namesIn, resourcesOf, settings, workshop } from './places.js';
import { stop, stopStray } from './processes.js';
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

/** Also when its app folder was deleted while it ran. @param {string} id */
export async function stopPet(id) {
  for (const app of appsOf(id)) await stopApp(app);
  const pid = Number(bytesOf(path.join(mailbox(id), 'alive')));
  if (pid) await stopStray(pid);
}

/**
 * Removes everything of one pet but its lines in the owner's files. What cannot be removed does not keep the rest from it.
 * @param {string} id @returns {Promise<string[]>} what was removed
 */
export async function removePet(id) {
  await stopPet(id);
  forgetLogin(id);
  /** @type {string[]} */
  const removed = [];
  /** @type {string[]} */
  const problems = [];
  const attempt = async (/** @type {string} */ file, /** @type {() => void|Promise<void>} */ step) => {
    try {
      await step();
      removed.push(file);
    } catch (error) {
      problems.push(`${file}: cannot be removed (${error instanceof Error ? error.message : error})`);
    }
  };
  for (const app of appsOf(id)) await attempt(app, () => removeApp(app));
  const files = [
    ...menuFiles(id),
    ...commandFiles(id).filter(isOurCommand),
    ...[rulesFile(id)].filter((file) => isOurRules(file, id)),
    ...[path.join(settings(), `${id}-pet-talk`)].filter(isOurSettings),
    ...[mailbox(id)].filter(isOurMailbox),
  ];
  for (const file of files) await attempt(file, () => remove(file));
  forgetSwiftSettings(id);
  if (problems.length) throw new SetupError(problems.join('\n  '));
  return removed;
}

/** Moved away in one step first: half an app would no longer show whose it is, and nobody could take it out. @param {string} app */
async function removeApp(app) {
  fs.mkdirSync(workshop(), { recursive: true });
  const place = path.join(workshop(), `gone-${process.pid}-${path.basename(app)}`);
  await rename(app, place);
  await remove(place);
  if (!namesIn(workshop()).length) await remove(workshop());
}

/** Electron makes these in the settings folder of every app. @param {string} folder */
const isOurSettings = (folder) => ['settings.json', 'Local State', 'Preferences'].some((name) => fs.existsSync(path.join(folder, name)));

/** @param {string} folder */
function isOurMailbox(folder) {
  return Boolean(fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory())
    && namesIn(folder).every((name) => name === 'alive' || /^draft\.|\.say$/.test(name));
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
