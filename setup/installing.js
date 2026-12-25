// Installing a pet. Everything that can go wrong is tried before anything that is there now is touched.

import fs from 'node:fs';
import path from 'node:path';
import { findCharacter, readCharacter } from './characters.js';
import { commandFiles, commandOf, isOurCommand, writeCommand } from './commands.js';
import { SetupError, checkEdit, codeOf, edit, remove, rename, replace } from './files.js';
import { addToMenu } from './menu.js';
import { appsOf, findPets, forgetSwiftSettings, petOf, removePet, stopApp, stopPet } from './pets.js';
import { appOf, apps, claude, commands, workshop } from './places.js';
import { start } from './processes.js';
import { edits, fillRules, isOurRules, rulesFile, windowsRule } from './rules.js';

/** Letters. Every chat reads the whole character before it starts to work. */
const LONG = 4000;

const template = path.join(import.meta.dirname, '..', 'agent', 'rules.md');

/** @param {{ character: string, starts: boolean, replaces?: boolean, build: typeof import('./build.js').buildApp }} wish
 *    `replaces`: another pet that is installed may be taken out for this one */
export async function installPet({ character, starts, replaces = false, build }) {
  const folder = findCharacter(character);
  const { persona, manner } = readCharacter(folder);
  const { id, name } = persona;
  const app = appOf(persona);
  // One pet at a time: two would both answer to every chat.
  const others = findPets().filter((each) => each !== id);
  if (others.length && !replaces) throw new SetupError(inThePlaceOf(others, persona, character));
  const { command, powershell, typed } = commandOf(id);
  const rules = fillRules(fs.readFileSync(template, 'utf8'), {
    name,
    command,
    persona: manner,
    powershell: process.platform === 'win32' ? windowsRule(powershell) : '',
  });
  const changes = edits({ id, rules }, others);
  checkTargets(id, app, changes);

  console.log(`Building ${name} Pet Talk …`);
  const work = workshop();
  await remove(work); // an interrupted run may have left it
  fs.mkdirSync(work);
  try {
    const built = await build({ persona, character: folder, work });
    // The same pet under another name counts as old too, and so does another pet that has this name.
    const old = [...appsOf(id), ...(fs.existsSync(app) && petOf(app) !== id ? [app] : [])];
    for (const each of [id, ...others]) await stopPet(each);
    for (const each of old) await stopApp(each);
    await swap(built, app, old, work);
  } finally {
    await tolerate('Something is left in the way', () => remove(work));
  }

  for (const other of others) {
    await tolerate(`${other} is not gone completely`, async () => {
      await removePet(other);
      console.log(`Taken out: ${other}`);
    });
  }
  forgetSwiftSettings(id);
  await writeCommand(id);
  if (fs.existsSync(claude())) await replace(rulesFile(id), rules);
  for (const { file, change } of changes) await edit(file, change);
  await tolerate('It is not in the menu', () => addToMenu(persona, app));
  if (starts) await tolerate('It is installed but does not run', () => start(app));

  console.log(`Installed: ${app}`);
  console.log(`Try it:    ${typed} "Hello"`);
  console.log(`Character: ${path.join(folder, 'persona.md')}  (after a change run this again)`);
  if (manner.length > LONG) console.log(`It has ${manner.length} letters, and every chat reads all of them. Shorter is better.`);
  if (!changes.length) {
    console.log('There is no ~/.claude and no ~/.codex yet, so no agent knows about it. Run this again when one is installed.');
    return;
  }
  console.log(`Chats started from now on know ${name}. If Claude asks before every line, allow this in ~/.claude/settings.json:`);
  console.log(`  "permissions": { "allow": [${JSON.stringify(`Bash(${command}:*)`)}] }`);
}

/** Whoever copies a line from a guide may not know that it takes a pet out. @param {string[]} others @param {{ id: string }} pet @param {string} given */
function inThePlaceOf(others, { id }, given) {
  const argument = /^[\w./-]+$/.test(given) ? given : `"${given}"`;
  return `Nothing was installed or changed. There is one pet at a time, and this one is installed: ${others.join(', ')}
To update it, install that one again instead of ${id}.
To have ${id} in its place, run this. It also deletes what you chose in the menu of ${others.join(', ')}:
  node install.js ${argument} --replace`;
}

/**
 * Names everything that is in the way, so that one more try is enough.
 * @param {string} id @param {string} app @param {ReturnType<typeof edits>} changes
 */
function checkTargets(id, app, changes) {
  /** @type {string[]} */
  const problems = [];
  const attempt = (/** @type {() => void} */ step) => {
    try {
      step();
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  };
  for (const folder of [apps(), commands(), ...(fs.existsSync(claude()) ? [claude()] : [])]) {
    attempt(() => {
      fs.mkdirSync(folder, { recursive: true });
      fs.accessSync(folder, fs.constants.W_OK);
    });
  }
  const isForeign = [
    ...(fs.existsSync(app) && !petOf(app) ? [app] : []),
    ...commandFiles(id).filter((file) => fs.existsSync(file) && !isOurCommand(file)),
    ...[rulesFile(id)].filter((file) => fs.existsSync(file) && !isOurRules(file, id)),
  ];
  for (const file of isForeign) problems.push(`${file}: is there already and was not made by this installer`);
  for (const { file, change } of changes) attempt(() => checkEdit(file, change));
  if (problems.length) throw new SetupError(['Nothing was installed or changed:', ...problems].join('\n  '));
}

/**
 * The old app stays whole until the new one is in its place.
 * @param {string} built @param {string} app @param {string[]} old @param {string} work
 */
async function swap(built, app, old, work) {
  /** @type {[string, string][]} */
  const aside = [];
  try {
    for (const each of old) {
      const place = path.join(work, `old-${aside.length}`);
      await rename(each, place);
      aside.push([place, each]);
    }
    await rename(built, app);
  } catch (error) {
    for (const [place, each] of aside) await rename(place, each);
    throw new SetupError(`${app}: cannot be replaced (${codeOf(error)}). Close every program that uses it and run this again. The old one is still there.`);
  }
}

/** For steps the pet can do without. @param {string} trouble @param {() => void|Promise<void>} step */
async function tolerate(trouble, step) {
  try {
    await step();
  } catch (error) {
    console.error(`${trouble}: ${error instanceof Error ? error.message : error}`);
  }
}
