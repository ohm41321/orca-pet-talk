import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Settings } from '../app/settings.js';

/** @param {import('node:test').TestContext} t */
function place(t) {
  const folder = mkdtempSync(join(tmpdir(), 'pet-settings-'));
  const file = join(folder, 'new folder', 'settings.json');
  t.after(() => {
    // Some tests lock them.
    for (const each of [dirname(file), file]) if (existsSync(each)) chmodSync(each, 0o755);
    rmSync(folder, { recursive: true, force: true });
  });
  return file;
}

test('choices are still there after a restart', (t) => {
  const file = place(t);
  const settings = new Settings(file);
  assert.deepEqual([settings.quiet, settings.aloud, settings.petPosition], [false, false, null]);
  settings.aloud = true;
  settings.petPosition = { x: 12, y: 34.5 };
  settings.chooseChats(0);
  settings.chatDay = { day: '2026-12-22', count: 2, failures: 1, nextAt: 1234 };
  settings.orcaKnown = { profile: 'work', values: { petSize: 300, petVisible: true } };
  settings.orcaTold = { version: '1:2', lost: ['chats'] };
  const next = new Settings(file);
  assert.deepEqual([next.quiet, next.aloud, next.petPosition], [false, true, { x: 12, y: 34.5 }]);
  assert.deepEqual([next.orcaKnown, next.orcaTold], [{ profile: 'work', values: { petSize: 300, petVisible: true } }, { version: '1:2', lost: ['chats'] }]);
  assert.equal(next.mayAskClaude, null, 'nobody was asked');
  next.answerAboutClaude(false);
  assert.equal(new Settings(file).mayAskClaude, false, 'no is an answer too');
  next.answerAboutClaude(true, 0);
  assert.equal(new Settings(file).mayAskClaude, true);
  assert.deepEqual([next.chatsPerDay, next.chatDay], [0, { day: '2026-12-22', count: 2, failures: 1, nextAt: 1234 }], 'never is a choice too');
  next.quiet = true;
  assert.deepEqual([new Settings(file).quiet, new Settings(file).aloud], [true, true]);
  assert.deepEqual(readdirSync(join(file, '..')), ['settings.json'], 'no half-written file is left');
});

test('the same place again is not written', (t) => {
  const file = place(t);
  const settings = new Settings(file);
  settings.petPosition = { x: 1, y: 2 };
  const before = statSync(file, { bigint: true });
  settings.petPosition = { x: 1, y: 2 };
  assert.deepEqual(statSync(file, { bigint: true }), before);
  settings.petPosition = null;
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).petPosition, null);
});

test('a damaged file is like a new one', (t) => {
  const file = place(t);
  new Settings(file).quiet = true;
  for (const damaged of ['', '{"quiet": tr', 'null', '[]', '{"quiet":"yes","aloud":1,"petPosition":{"x":"1","y":null},"chatsPerDay":99,"mayAskClaude":"true","chatDay":{"day":1,"count":0,"failures":0,"nextAt":0}}',
    '{"chatDay":{"day":"2026-12-22","count":0,"nextAt":0}}']) {
    writeFileSync(file, damaged);
    const settings = new Settings(file);
    assert.deepEqual([settings.quiet, settings.aloud, settings.petPosition], [false, false, null], damaged);
    assert.deepEqual([settings.chatsPerDay, settings.chatDay, settings.mayAskClaude], [null, null, null], damaged);
  }
});

const isRoot = process.getuid?.() === 0;

/** Settings the owner has made before, and ways to keep new ones off the disk. @param {import('node:test').TestContext} t @param {object} saved */
function used(t, saved) {
  t.mock.method(console, 'error', () => {});
  const file = place(t);
  mkdirSync(dirname(file));
  writeFileSync(file, JSON.stringify(saved, null, 2));
  return {
    file,
    settings: new Settings(file),
    /** What the app would find after a restart, and then on a disk that can be written again. */
    restarted: () => new Settings(file),
    /** Nothing new can be put into place, as in a folder that cannot be written. */
    block: () => mkdirSync(`${file}.new`),
    /** The old file cannot be written either. */
    lock: () => chmodSync(file, 0o444),
    /** Both, because Windows puts nothing in the place of a file that is read-only. */
    unblock: () => (chmodSync(file, 0o644), rmSync(`${file}.new`, { recursive: true })),
  };
}

test('a no that cannot be saved strikes out the yes in the file, and nothing else', (t) => {
  const { settings, restarted, block, unblock } = used(t, { quiet: true, aloud: true, chatsPerDay: 3, mayAskClaude: true, petPosition: { x: 1, y: 2 } });
  block();
  assert.equal(settings.answerAboutClaude(false), true, 'no yes is left');
  assert.equal(settings.mayAskClaude, false);
  unblock();
  const next = restarted();
  assert.deepEqual([next.mayAskClaude, next.quiet, next.aloud, next.chatsPerDay, next.petPosition], [null, true, true, 3, { x: 1, y: 2 }], 'the owner is asked again');
  settings.quiet = false;
  assert.deepEqual([restarted().mayAskClaude, restarted().quiet], [false, false], 'once it can be saved, it is');
});

test('a folder that cannot be written does not bring an old yes back', { skip: (process.platform === 'win32' || isRoot) && 'no such folder there' }, (t) => {
  for (const isFileLocked of [false, true]) {
    const { file, settings, restarted, lock } = used(t, { quiet: true, chatsPerDay: 3, mayAskClaude: true });
    assert.equal(settings.mayAskClaude, true);
    if (isFileLocked) lock();
    chmodSync(dirname(file), 0o555);
    assert.equal(settings.answerAboutClaude(false), !isFileLocked, 'says so when the old yes is still there');
    assert.deepEqual([restarted().mayAskClaude, restarted().quiet, restarted().chatsPerDay], [null, true, 3]);
  }
});

test('an old yes counts only where a no could be saved', { skip: isRoot && 'root may write everything' }, (t) => {
  const { settings, restarted, block, unblock, lock } = used(t, { quiet: true, chatsPerDay: 3, mayAskClaude: true });
  block();
  lock();
  assert.equal(settings.answerAboutClaude(false), false);
  assert.deepEqual([restarted().mayAskClaude, restarted().quiet], [null, true]);
  assert.equal(restarted().answerAboutClaude(true), true, 'the file says so already');
  unblock();
  settings.aloud = true;
  assert.equal(restarted().mayAskClaude, false);
});

test('a first no that cannot be saved costs none of the other choices', (t) => {
  for (const mayAskClaude of [undefined, null, false]) {
    const { file, settings, restarted, block, lock } = used(t, { quiet: true, aloud: true, chatsPerDay: 1, mayAskClaude });
    const before = readFileSync(file, 'utf8');
    block();
    lock();
    assert.equal(settings.answerAboutClaude(false), true, 'there is no yes that could come back');
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.deepEqual([restarted().quiet, restarted().aloud, restarted().chatsPerDay], [true, true, 1]);
  }
});

test('a yes and the number of chats it was for are saved together or not at all', (t) => {
  for (const [mayAskClaude, rest] of /** @type {const} */ ([[null, null], [true, null]])) {
    const { settings, restarted, block, unblock } = used(t, { chatsPerDay: 5, mayAskClaude });
    block();
    assert.equal(settings.answerAboutClaude(true, 1), true);
    assert.deepEqual([settings.mayAskClaude, settings.chatsPerDay], [true, 1]);
    unblock();
    assert.equal(restarted().mayAskClaude, rest, 'no yes to the five of before');
    settings.answerAboutClaude(true, 1);
    assert.deepEqual([restarted().mayAskClaude, restarted().chatsPerDay], [true, 1]);
  }
});

test('a number of chats that cannot be saved does not leave a yes to the old one', (t) => {
  const { settings, restarted, block, unblock } = used(t, { chatsPerDay: 5, mayAskClaude: true });
  block();
  assert.equal(settings.chooseChats(0), true);
  unblock();
  assert.equal(restarted().mayAskClaude, null);
});

test('a number of chats that cannot be saved, and a yes to the old one that cannot be struck out', { skip: isRoot && 'root may write everything' }, (t) => {
  for (const [choose, times] of /** @type {[(settings: Settings) => boolean, number][]} */ ([
    [(settings) => settings.chooseChats(0), 0],
    [(settings) => settings.answerAboutClaude(true, 1), 1],
  ])) {
    const { file, settings, restarted, block, unblock, lock } = used(t, { chatsPerDay: 5, mayAskClaude: true });
    block();
    lock();
    assert.equal(choose(settings), false, 'the owner has to know');
    assert.equal(settings.chatsPerDay, times, 'it holds for now');
    unblock();
    assert.deepEqual([restarted().mayAskClaude, restarted().chatsPerDay], [true, 5], 'this is what they have to know');
    assert.equal(choose(settings), true, 'chosen again, it is saved');
    assert.deepEqual([restarted().mayAskClaude, restarted().chatsPerDay], [true, times]);
  }
});

test('what the file says already needs no warning, and a good yes is not struck out', (t) => {
  const { settings, restarted, block, unblock } = used(t, { chatsPerDay: 5, mayAskClaude: true });
  block();
  assert.deepEqual([settings.chooseChats(5), settings.answerAboutClaude(true, 5), settings.answerAboutClaude(true)], [true, true, true]);
  unblock();
  assert.deepEqual([restarted().mayAskClaude, restarted().chatsPerDay], [true, 5]);
});

test('a choice holds even where it cannot be saved', (t) => {
  t.mock.method(console, 'error', () => {});
  const file = place(t);
  new Settings(file).quiet = false;
  const settings = new Settings(join(file, 'below a file', 'settings.json'));
  settings.quiet = true;
  assert.equal(settings.quiet, true);
});

/** Another program holds the file for a moment, as a virus scanner does. @param {import('node:test').TestContext} t @param {number} times */
function held(t, times, code = 'EPERM') {
  const { renameSync } = fs;
  const rename = t.mock.method(fs, 'renameSync', (/** @type {string} */ from, /** @type {string} */ to) => {
    if (times-- > 0) throw Object.assign(new Error(`${code}: operation not permitted`), { code });
    renameSync(from, to);
  });
  syncBuiltinESMExports();
  t.after(() => (rename.mock.restore(), syncBuiltinESMExports()));
  return rename;
}

test('a file that Windows holds for a moment costs no choice', (t) => {
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    const { file } = used(t, { chatsPerDay: 3, mayAskClaude: true });
    held(t, 3, code);
    const settings = new Settings(file, 'win32');
    assert.equal(settings.mayAskClaude, true, 'the yes from before the restart counts');
    settings.quiet = true;
    assert.deepEqual([new Settings(file).mayAskClaude, new Settings(file).quiet], [true, true]);
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('a file that stays held is given up soon, and elsewhere at once', (t) => {
  for (const [platform, isPatient] of /** @type {const} */ ([['win32', true], ['linux', false]])) {
    const { file } = used(t, { mayAskClaude: true });
    const rename = held(t, Infinity);
    const before = Date.now();
    assert.equal(new Settings(file, platform).mayAskClaude, null);
    assert.ok(Date.now() - before < 1500, 'the pet stands still meanwhile');
    assert.equal(rename.mock.callCount() > 1, isPatient);
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
