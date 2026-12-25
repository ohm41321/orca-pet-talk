import assert from 'node:assert/strict';
import childProcess, { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { readPersona } from '../core/persona.js';
import { installPet } from '../setup/installing.js';
import { appOf, commands, programOf, resourcesOf, settings } from '../setup/places.js';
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

/** @param {Parameters<typeof installPet>[0]['build']} [build] @param {boolean} [replaces] */
const install = (/** @type {string} */ folder, build = async ({ persona, work }) => fakeApp(path.join(work, 'built'), persona), replaces) =>
  installPet({ character: folder, starts: false, replaces, build });
/** Takes out the pet that is there. */
const replace = (/** @type {string} */ folder) => install(folder, undefined, true);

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

/** What marks a block as ours. @param {Pet} pet */
const ourRules = ({ id, name }) => `# ${name}, the pet in Orca\n\nCall \`${id}-say\`.\n`;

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
  assert.match(rules, /^# Mochi, the pet in Orca\n[^]*\n- \*\*Honest, always:[^]*\n\n- \*\*Voice:\*\* calm\.\n$/);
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
  await replace(character(at('b'), second));
  assert.deepEqual(findPets(), [second.id]);
  assert.ok(!Object.keys(snapshot(at())).some((file) => file.includes(first.id)));
  assert.ok(!fs.readFileSync(at('.codex', 'AGENTS.md'), 'utf8').includes(first.id));

  // The same pet under another name, and another pet under the same name.
  for (const name of ['khanom', 'Khanom']) await install(character(at('b'), { id: second.id, name }));
  const third = { id: newId(), name: 'Khanom' };
  if (isMac) assert.deepEqual(fs.readdirSync(at('Applications')), ['Khanom Pet Talk.app']);
  await replace(character(at('c'), third));
  assert.deepEqual(findPets(), [third.id]);
  if (isMac) assert.deepEqual(fs.readdirSync(at('Applications')), ['Khanom Pet Talk.app']);
});

test('another pet and what was chosen in its menu are only taken out when asked to', async (t) => {
  const { at } = homeWithAgents(t);
  const [first, second] = [{ id: newId(), name: 'Mochi' }, { id: newId(), name: 'Khanom' }];
  await install(character(at('a'), first));
  const choices = path.join(settings(), `${first.id}-pet-talk`, 'settings.json');
  fs.mkdirSync(path.dirname(choices), { recursive: true });
  fs.writeFileSync(choices, '{"quiet":true}');
  const other = character(at('my other pet'), second);
  const before = snapshot(at());
  let builds = 0;
  await assert.rejects(install(other, async () => assert.fail(`build ${(builds += 1)}`)), (/** @type {Error} */ error) => {
    assert.equal(error.name, 'SetupError');
    assert.match(error.message, /^Nothing was installed or changed\./);
    assert.ok(error.message.includes(`node install.js "${other}" --replace`), error.message);
    assert.ok(error.message.includes(first.id));
    return true;
  });
  assert.equal(builds, 0);
  assert.deepEqual(snapshot(at()), before);

  // An update keeps them.
  await install(at('a'));
  assert.equal(fs.readFileSync(choices, 'utf8'), '{"quiet":true}');

  await replace(other);
  assert.deepEqual(findPets(), [second.id]);
  assert.ok(!fs.existsSync(choices));
});

test('an update leaves the pet open at login', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  const folder = character(at('a'), pet);
  await install(folder);
  const program = programOf(appOf(pet));
  // What app/login-item.js writes on Linux. Windows keeps it in the registry, under the path of the program.
  const autostart = path.join(settings(), 'autostart', `${pet.id}-pet-talk.desktop`);
  if (process.platform === 'linux') {
    fs.mkdirSync(path.dirname(autostart), { recursive: true });
    fs.writeFileSync(autostart, 'of an earlier version');
  }
  const calls = t.mock.method(childProcess, 'spawnSync');
  syncBuiltinESMExports();
  try {
    await install(folder);
  } finally {
    calls.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls.mock.calls.map((call) => String(call.arguments[0])).filter((command) => /reg/i.test(path.basename(command))), []);
  assert.ok(fs.existsSync(program));
  if (process.platform === 'linux') assert.ok(fs.readFileSync(autostart, 'utf8').includes(program));
});

test('no block of commands in the guides puts one pet in the place of another', () => {
  for (const guide of ['SETUP.md', 'README.md', 'README.th.md']) {
    const blocks = [...fs.readFileSync(path.join(project, guide), 'utf8').matchAll(/```sh\r?\n([^]*?)```/g)].map(([, block]) => block);
    assert.ok(blocks.some((block) => block.includes('node install.js')), guide);
    for (const block of blocks) {
      const pets = [...block.matchAll(/^node install\.js *([a-z][a-z0-9-]*)?/gm)].map(([, id = 'mochi']) => id);
      assert.ok(pets.length <= 1, `${guide}:\n${block}`);
      // It is about the pet that was just installed, or stands alone.
      for (const [, id] of block.matchAll(/^([a-z][a-z0-9-]*)-say /gm)) assert.ok(!pets.length || pets[0] === id, `${guide}:\n${block}`);
      assert.ok(!(block.includes('git pull') && pets.length), `${guide}: an update names no pet, because the reader may have another one\n${block}`);
    }
  }
});

test('the old Swift version is replaced', { skip: !isMac }, async (t) => {
  const { at } = homeWithAgents(t);
  const [old, same] = [{ id: newId(), name: 'Old' }, { id: newId(), name: 'Mochi' }];
  fakeApp(appOf(old), old, { isSwift: true });
  fakeApp(appOf(same), same, { isSwift: true });
  await replace(character(at('a'), same));
  assert.deepEqual(fs.readdirSync(at('Applications')), ['Mochi Pet Talk.app']);
  assert.ok(fs.existsSync(path.join(resourcesOf(appOf(same)), 'character', 'character.json')));
});

test('everything in the way is named before anything is changed', async (t) => {
  const { at } = homeWithAgents(t);
  const [old, pet] = [{ id: newId(), name: 'Old' }, { id: newId(), name: 'Mochi' }];
  await install(character(at('old'), old));
  fs.writeFileSync(at('.codex', 'AGENTS.md'), `<!-- ${old.id}-pet:start -->\n${ourRules(old)}<!-- ${old.id}-pet:end -->my own rule\n`);
  fs.writeFileSync(path.join(commands(), `${pet.id}-say`), 'my own script');
  fs.writeFileSync(at('.claude', `${pet.id}-pet.md`), '# My own notes\n');
  const folder = character(at('new'), pet);
  const before = snapshot(at());
  await assert.rejects(install(folder, () => assert.fail('must not be built'), true), (/** @type {Error} */ error) => {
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
  await assert.rejects(install('nobody'), { name: 'SetupError', message: /No such character: nobody\. There are: .*mochi/ });
});

test('a pet of your own is found by its name in pets/, and three fields and a system prompt are all it needs', async (t) => {
  const { at } = homeWithAgents(t);
  const id = newId();
  const folder = path.join(project, 'pets', id);
  const shelf = path.dirname(folder);
  const hadShelf = fs.existsSync(shelf);
  t.after(() => fs.rmSync(hadShelf ? folder : shelf, { recursive: true, force: true }));
  const prompt = '# Poko\n\nYou are a lighthouse keeper.\n\n## Never\n\nCall it `{command}`.\n';
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'character.json'), JSON.stringify({ id, name: 'Poko', language: 'en' }));
  fs.writeFileSync(path.join(folder, 'persona.md'), prompt);

  await install(id);
  assert.deepEqual(findPets(), [id]);
  assert.ok(fs.readFileSync(at('.claude', `${id}-pet.md`), 'utf8').endsWith(`\n\n${prompt}`), 'word for word');
  assert.ok(fs.readFileSync(at('.codex', 'AGENTS.md'), 'utf8').includes(prompt.trimEnd().replaceAll('\n', '\r\n')));

  // A change to the prompt arrives with the next run.
  fs.writeFileSync(path.join(folder, 'persona.md'), 'You are a cat now.\n');
  await install(id);
  for (const file of [at('.claude', `${id}-pet.md`), at('.codex', 'AGENTS.md')]) {
    assert.ok(fs.readFileSync(file, 'utf8').includes('You are a cat now.'));
    assert.ok(!fs.readFileSync(file, 'utf8').includes('lighthouse'));
  }
});

test('the characters in the guides can be used as they are written', () => {
  for (const guide of ['SETUP.md', 'README.md', 'README.th.md']) {
    const examples = [...fs.readFileSync(path.join(project, guide), 'utf8').matchAll(/```json\r?\n(\{ "id"[^]*?)```/g)];
    assert.ok(examples.length, guide);
    for (const [, json] of examples) readPersona(json);
  }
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
    [path.join(settings(), 'dog-pet-talk', 'letters.txt')]: 'mine',
    [at('.codex', 'AGENTS.md')]: '<!-- dog-pet:start -->\nWalk the dog, the pet in Orca Street.\n<!-- dog-pet:end -->\n',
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

  // Another pet leaves them alone too. One with the same id has to be told apart first.
  await install(character(at('a'), { id: newId(), name: 'Mochi' }));
  assert.equal(uninstall().status, 0);
  for (const [file, text] of Object.entries(mine)) assert.equal(fs.readFileSync(file, 'utf8'), text);
  await assert.rejects(install(character(at('b'), { id: 'dog', name: 'Dog' })), /AGENTS\.md: the lines between .* were not made by this installer/);
});

test('a damaged block is reported and does not keep the rest from going', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  const damaged = `<!-- ${pet.id}-pet:start -->\n${ourRules(pet)}<!-- ${pet.id}-pet:end -->my own rule\nand another\n`;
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
  const own = path.join(settings(), `${pet.id}-pet-talk`);
  for (const folder of [own, mailbox(pet.id)]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(own, 'settings.json'), '{}');
  fs.writeFileSync(path.join(mailbox(pet.id), '1-1.say'), 'x');
  t.after(() => fs.rmSync(mailbox(pet.id), { recursive: true, force: true }));
  assert.equal(uninstall(pet.id).status, 0);
  assert.ok(!fs.existsSync(own));
  assert.ok(!fs.existsSync(mailbox(pet.id)));
});

test('an app that can only be removed in part is gone all the same, and can be installed again', { skip: process.platform === 'win32' }, async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  fs.mkdirSync(path.join(appOf(pet), 'locked'));
  fs.writeFileSync(path.join(appOf(pet), 'locked', 'file'), '');
  fs.chmodSync(path.join(appOf(pet), 'locked'), 0o500);
  t.after(() => spawnSync('chmod', ['-R', 'u+w', at()]));

  const { status, stderr } = uninstall();
  assert.equal(status, 1);
  assert.match(stderr, /cannot be removed \(/);
  assert.ok(!fs.existsSync(appOf(pet)));
  assert.deepEqual(findPets(), [], 'the rest is taken out all the same');
  spawnSync('chmod', ['-R', 'u+w', at()]);
  await install(character(at('a'), pet));
  assert.equal(uninstall().status, 0);
  assert.deepEqual(fs.readdirSync(path.dirname(appOf(pet))).filter((name) => name.includes('installing')), []);
});

test('an app whose folder was deleted while it ran is ended', { skip: process.platform === 'win32' && 'Windows keeps the folder' }, async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  fs.rmSync(programOf(appOf(pet)));
  fs.copyFileSync(process.execPath, programOf(appOf(pet)), fs.constants.COPYFILE_FICLONE);
  fs.chmodSync(programOf(appOf(pet)), 0o755);
  if (spawnSync(programOf(appOf(pet)), ['--version']).status !== 0) return t.skip('this Node does not run from another folder');
  const child = spawn(programOf(appOf(pet)), ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  fs.mkdirSync(mailbox(pet.id), { mode: 0o700 });
  t.after(() => fs.rmSync(mailbox(pet.id), { recursive: true, force: true }));
  fs.writeFileSync(path.join(mailbox(pet.id), 'alive'), `${child.pid}\n`);
  fs.rmSync(appOf(pet), { recursive: true });

  const ended = once(child, 'exit');
  assert.equal(uninstall(pet.id).status, 0);
  assert.ok(await Promise.race([ended, sleep(5000, null, { ref: false })]), 'it still runs');
  assert.ok(!fs.existsSync(mailbox(pet.id)));
});

test('a number in the mailbox that is not a pet’s is left alone', async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  fs.mkdirSync(mailbox(pet.id), { recursive: true });
  t.after(() => fs.rmSync(mailbox(pet.id), { recursive: true, force: true }));
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  fs.writeFileSync(path.join(mailbox(pet.id), 'alive'), `${child.pid}\n`);
  assert.equal(uninstall(pet.id).status, 0);
  assert.equal(child.exitCode ?? child.signalCode, null);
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

test('a sandbox that hides the running programs is named, not a stack trace', { skip: !isMac }, async (t) => {
  const { at } = homeWithAgents(t);
  const pet = { id: newId(), name: 'Mochi' };
  await install(character(at('a'), pet));
  const sandboxed = ['-p', '(version 1)(allow default)', process.execPath, path.join(project, 'uninstall.js'), pet.id];
  const { status, stderr } = spawnSync('/usr/bin/sandbox-exec', sandboxed, { encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /^Left to do:\n {2}Not allowed to see which programs are running\. Run this outside the sandbox\.\n$/);
});

test('the scripts explain themselves', () => {
  for (const [script, ...args] of [['install.js', '--what'], ['install.js', 'a', 'b'], ['uninstall.js', 'a', 'b'], ['make-voice.js', 'mochi']]) {
    const { status, stderr } = spawnSync(process.execPath, [path.join(project, script), ...args], { encoding: 'utf8' });
    assert.equal(status, 64);
    assert.match(stderr, new RegExp(`^node ${script.replace('.', '\\.')} `));
  }
});
