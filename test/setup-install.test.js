import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { installPet } from '../setup/installing.js';
import { appOf, commands, programOf, resourcesOf } from '../setup/places.js';
import { findPets } from '../setup/pets.js';
import { running, stop } from '../setup/processes.js';
import { mailbox } from '../system/paths.js';
import { newHome, newId } from './setup-home.js';

const project = path.join(import.meta.dirname, '..');
const isMac = process.platform === 'darwin';
const mochi = JSON.parse(fs.readFileSync(path.join(project, 'characters', 'mochi', 'character.json'), 'utf8'));

/** @typedef {{ id: string, name: string }} Pet */

/** A character folder. @param {string} folder @param {Pet} pet */
function character(folder, { id, name }) {
  fs.mkdirSync(path.join(folder, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'character.json'), JSON.stringify({ ...mochi, id, name }));
  fs.writeFileSync(path.join(folder, 'persona.md'), '- **Voice:** calm.\n');
  return folder;
}

/** An app folder with everything the installer looks at. @param {string} app @param {Pet} pet @param {{ isSwift?: boolean }} [options] */
function fakeApp(app, { id, name }, { isSwift = false } = {}) {
  const place = path.join(resourcesOf(app), ...(isSwift ? [] : ['character']));
  fs.mkdirSync(place, { recursive: true });
  fs.writeFileSync(path.join(place, 'character.json'), JSON.stringify({ id, name }));
  fs.mkdirSync(path.dirname(programOf(app)), { recursive: true });
  fs.writeFileSync(programOf(app), 'not a program');
  if (isMac) fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<dict>\n<key>CFBundleIdentifier</key>\n    <string>local.${id}.pet-talk</string>\n</dict>`);
  return app;
}

/** @param {Parameters<typeof installPet>[0]['build']} [build] */
const install = (/** @type {string} */ folder, build = async ({ persona, work }) => fakeApp(path.join(work, 'built'), persona)) =>
  installPet({ character: folder, starts: false, build });

/** @param {string[]} args */
const uninstall = (...args) => spawnSync(process.execPath, [path.join(project, 'uninstall.js'), ...args], { encoding: 'utf8' });

/** Every file under a folder with its content, to see that nothing changed. @param {string} folder @returns {Record<string, string>} */
function snapshot(folder) {
  const entries = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  // PowerShell keeps notes of its own, and Windows writes the time into a shortcut.
  const files = entries.map((entry) => path.join(entry.parentPath, entry.name)).filter((file) => !/[\\/]PowerShell[\\/]/i.test(file)).sort();
  return Object.fromEntries(files.map((file) => [file, file.endsWith('.lnk') ? '' : fs.readFileSync(file, 'latin1')]));
}

/** @param {import('node:test').TestContext} t */
function silence(t) {
  t.mock.method(console, 'log', () => {});
}

const CLAUDE = Buffer.from('@my-own.md\n\nBe kind.\n\xff\xe9', 'latin1');
const AGENTS = Buffer.from('# Rules\r\n\r\n- mine \xe0\xb8\x82\r\n', 'latin1');

/** @param {import('node:test').TestContext} t */
function homeWithAgents(t) {
  silence(t);
  const place = newHome(t, '.claude', '.codex');
  fs.writeFileSync(place.at('.claude', 'CLAUDE.md'), CLAUDE);
  fs.writeFileSync(place.at('.codex', 'AGENTS.md'), AGENTS);
  return place;
}

test('a pet is installed, installed again and taken out', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  const folder = character(at('my pet'), pet);
  const say = path.join(commands(), `${pet.id}-say`);

  await install(folder);
  assert.ok(fs.existsSync(programOf(appOf(pet))));
  assert.match(fs.readFileSync(say, 'utf8'), /^#!\/bin\/sh\n[^\r]*$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(say).mode & 0o777, 0o755);
  assert.equal(fs.existsSync(`${say}.cmd`), process.platform === 'win32');
  assert.deepEqual(fs.readFileSync(at('.claude', 'CLAUDE.md')), Buffer.concat([CLAUDE, Buffer.from(`\n@${pet.id}-pet.md\n`)]));
  const rules = fs.readFileSync(at('.claude', `${pet.id}-pet.md`), 'utf8');
  assert.match(rules, /^# Mochi, the pet in Orca\n[^]*\n- \*\*Voice:\*\* calm\.\n- \*\*Honest:/);
  assert.doesNotMatch(rules, /\{\w+\}/);
  const agents = fs.readFileSync(at('.codex', 'AGENTS.md'));
  assert.deepEqual(agents.subarray(0, AGENTS.length), AGENTS);
  assert.equal(agents.subarray(AGENTS.length).toString(), `<!-- ${pet.id}-pet:start -->\n${rules}<!-- ${pet.id}-pet:end -->\n`.replaceAll('\n', '\r\n'));
  assert.deepEqual(findPets(), [pet.id]);

  const once = snapshot(at());
  await install(folder);
  await install(folder);
  assert.deepEqual(snapshot(at()), once);

  const { status, stdout, stderr } = uninstall();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /Cleaned: .*AGENTS\.md\n[^]*Removed: .*-say/);
  assert.deepEqual(findPets(), []);
  assert.deepEqual(fs.readFileSync(at('.claude', 'CLAUDE.md')), Buffer.concat([CLAUDE, Buffer.from('\n')]));
  assert.deepEqual(fs.readFileSync(at('.codex', 'AGENTS.md')), AGENTS);
  const left = Object.keys(snapshot(at())).filter((file) => !file.startsWith(at('my pet')));
  assert.deepEqual(left, [at('.claude', 'CLAUDE.md'), at('.codex', 'AGENTS.md')]);
});

test('there is one pet at a time', async (t) => {
  const { at } = homeWithAgents(t);
  const [first, second] = [{ id: newId(), name: 'Mochi' }, { id: newId(), name: 'ขนม' }];
  await install(character(at('a'), first));
  await install(character(at('b'), second));
  assert.deepEqual(findPets(), [second.id]);
  assert.ok(!Object.keys(snapshot(at())).some((file) => file.includes(first.id)));
  assert.ok(!fs.readFileSync(at('.codex', 'AGENTS.md'), 'utf8').includes(first.id));

  // The same pet under another name, and another pet under the same name.
  for (const name of ['khanom', 'Khanom']) await install(character(at('b'), { id: second.id, name }));
  const third = { id: newId(), name: 'Khanom' };
  if (isMac) assert.deepEqual(fs.readdirSync(at('Applications')), ['Khanom Pet Talk.app']);
  await install(character(at('c'), third));
  assert.deepEqual(findPets(), [third.id]);
  if (isMac) assert.deepEqual(fs.readdirSync(at('Applications')), ['Khanom Pet Talk.app']);
});

test('the old Swift version is replaced', { skip: !isMac }, async (t) => {
  const { at } = homeWithAgents(t);
  const [old, same] = [{ id: newId(), name: 'Old' }, { id: newId(), name: 'Mochi' }];
  fakeApp(appOf(old), old, { isSwift: true });
  fakeApp(appOf(same), same, { isSwift: true });
  await install(character(at('a'), same));
  assert.deepEqual(fs.readdirSync(at('Applications')), ['Mochi Pet Talk.app']);
  assert.ok(fs.existsSync(path.join(resourcesOf(appOf(same)), 'character', 'character.json')));
});

test('everything in the way is named before anything is changed', async (t) => {
  const { at } = homeWithAgents(t);
  const [old, pet] = [{ id: newId(), name: 'Old' }, { id: newId(), name: 'Mochi' }];
  await install(character(at('old'), old));
  fs.writeFileSync(at('.codex', 'AGENTS.md'), `<!-- ${old.id}-pet:start -->\nrules\n<!-- ${old.id}-pet:end -->my own rule\n`);
  fs.writeFileSync(path.join(commands(), `${pet.id}-say`), 'my own script');
  fs.writeFileSync(at('.claude', `${pet.id}-pet.md`), '# My own notes\n');
  const folder = character(at('new'), pet);
  const before = snapshot(at());
  await assert.rejects(install(folder, () => assert.fail('must not be built')), (/** @type {Error} */ error) => {
    assert.equal(error.name, 'SetupError');
    for (const part of [`${pet.id}-say: is there already`, `${pet.id}-pet.md: is there already`, 'AGENTS.md: the lines']) assert.ok(error.message.includes(part), part);
    return true;
  });
  assert.deepEqual(snapshot(at()), before);
});

test('the old app stays when the new one cannot be put in its place', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  const folder = character(at('a'), pet);
  await install(folder);
  const before = snapshot(at());
  await assert.rejects(install(folder, async ({ work }) => path.join(work, 'nothing')), { name: 'SetupError', message: /cannot be replaced \(ENOENT\)/ });
  await assert.rejects(install(folder, () => Promise.reject(new Error('no disk space'))), /no disk space/);
  assert.deepEqual(snapshot(at()), before);
});

test('a mistake in the character is named', async (t) => {
  const { at } = homeWithAgents(t);
  const folder = character(at('a'), { id: 'Bad Id', name: 'Mochi' });
  fs.rmSync(path.join(folder, 'persona.md'));
  await assert.rejects(install(folder), { name: 'SetupError', message: /character\.json: id: [^]*persona\.md: missing/ });
  await assert.rejects(install('nobody'), { name: 'SetupError', message: /No such character: nobody\. Included: .*mochi/ });
});

test('a pet whose app is in the Trash can still be taken out', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  fs.rmSync(appOf(pet), { recursive: true });
  assert.deepEqual(findPets(), [pet.id]);
  assert.equal(uninstall().status, 0);
  assert.ok(!Object.entries(snapshot(at())).some(([file, text]) => !file.startsWith(at('a')) && (file.includes(pet.id) || text.includes(pet.id))));
});

test('the owner\'s files with similar names are not ours', async (t) => {
  const { at } = homeWithAgents(t);
  const mine = {
    [at('.claude', 'dog-pet.md')]: '# My dog, the pet at home\n',
    [path.join(commands(), 'dog-say')]: '#!/bin/sh\necho woof\n',
    [path.join(appOf({ id: 'dog', name: 'Dog' }), 'readme.txt')]: 'mine',
  };
  for (const [file, text] of Object.entries(mine)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const before = snapshot(at());
  assert.deepEqual(findPets(), []);
  for (const [args, message] of /** @type {const} */ ([[[], /No pet is installed/], [['dog'], /Nothing of dog is installed/], [['../dog'], /not a pet's id/]])) {
    const { status, stderr } = uninstall(...args);
    assert.equal(status, 1);
    assert.match(stderr, message);
  }
  assert.deepEqual(snapshot(at()), before);
});

test('a damaged block is reported and does not keep the rest from going', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  const damaged = `<!-- ${pet.id}-pet:start -->\nrules\n<!-- ${pet.id}-pet:end -->my own rule\nand another\n`;
  fs.writeFileSync(at('.codex', 'AGENTS.md'), damaged);
  const { status, stderr } = uninstall(pet.id);
  assert.equal(status, 1);
  assert.match(stderr, /Left to do:\n.*AGENTS\.md: the lines/);
  assert.equal(fs.readFileSync(at('.codex', 'AGENTS.md'), 'utf8'), damaged);
  assert.ok(!fs.existsSync(appOf(pet)));
});

test('settings and the mailbox go with the pet', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  const { settings } = await import('../setup/places.js');
  const own = path.join(settings(), `${pet.id}-pet-talk`);
  for (const folder of [own, mailbox(pet.id)]) fs.mkdirSync(folder, { recursive: true });
  t.after(() => fs.rmSync(mailbox(pet.id), { recursive: true, force: true }));
  assert.equal(uninstall(pet.id).status, 0);
  assert.ok(!fs.existsSync(own));
  assert.ok(!fs.existsSync(mailbox(pet.id)));
});

test('only the program at exactly this path is ended', async (t) => {
  newHome(t);
  // A copy, not a link: a link would be the very program that runs this test.
  const [ours, other] = ['Mochi', 'Mochi 2'].map((name) => appOf({ id: name.toLowerCase().replace(' ', '-'), name }));
  for (const app of [ours, other]) {
    fs.mkdirSync(path.dirname(programOf(app)), { recursive: true });
    fs.copyFileSync(process.execPath, programOf(app), fs.constants.COPYFILE_FICLONE);
    fs.chmodSync(programOf(app), 0o755);
  }
  if (spawnSync(programOf(ours), ['--version']).status !== 0) return t.skip('this Node does not run from another folder');
  const children = [ours, other].map((app) => spawn(programOf(app), ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }));
  t.after(() => children.forEach((child) => child.kill('SIGKILL')));
  await Promise.all(children.map((child) => once(child, 'spawn')));
  assert.deepEqual(running(programOf(ours)), [children[0].pid]);

  const ended = once(children[0], 'exit');
  await stop(ours, { patience: 300 }); // Node does not know --quit, like an app that hangs
  await ended;
  assert.deepEqual(running(programOf(ours)), []);
  assert.deepEqual(running(programOf(other)), [children[1].pid]);
  await stop(other, { answersQuit: false });
  assert.deepEqual(running(programOf(other)), []);
});

test('the scripts explain themselves', () => {
  for (const [script, ...args] of [['install.js', '--what'], ['install.js', 'a', 'b'], ['uninstall.js', 'a', 'b'], ['make-voice.js', 'mochi']]) {
    const { status, stderr } = spawnSync(process.execPath, [path.join(project, script), ...args], { encoding: 'utf8' });
    assert.equal(status, 64);
    assert.match(stderr, new RegExp(`^node ${script.replace('.', '\\.')} `));
  }
});
