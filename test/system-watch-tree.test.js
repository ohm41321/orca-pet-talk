import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { GrowingFiles, headOf } from '../system/growing-files.js';
import { TreeWatcher } from '../system/watch-tree.js';

/** @import { TestContext } from 'node:test' */

const SETTLE_MS = 50;

// The real path: macOS keeps its folder for temporary files behind a link.
const everything = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pet-tree-')));
// Only now: Windows deletes nothing that is still open.
after(() => fs.rmSync(everything, { recursive: true, force: true, maxRetries: 10 }));

const temporaryFolder = () => fs.mkdtempSync(path.join(everything, 'test-'));

/** @param {string} file @param {string} [contents] */
function write(file, contents = 'line\n') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, contents);
}

/** @param {() => boolean} isDone @param {string} what */
async function until(isDone, what) {
  for (const end = Date.now() + 15_000; !isDone(); await sleep(10)) assert.ok(Date.now() < end, `waited too long for ${what}`);
}

/** @param {TestContext} t @param {string} root @param {boolean} isRecursive @param {boolean} [staysOpen] */
function watch(t, root, isRecursive, staysOpen) {
  /** @type {string[]} */
  const seen = [];
  const changed = (/** @type {string} */ file) => seen.push(path.relative(root, file).split(path.sep).join('/'));
  const tree = new TreeWatcher(root, { depth: 1, suffix: '.jsonl', changed, staysOpen, checkEveryMs: 50, settleMs: SETTLE_MS, isRecursive });
  tree.start();
  t.after(() => tree.stop());
  return seen;
}

/** Writes until it is noticed: the system may start a watch a little after it was asked to. @param {string} root @param {string[]} seen */
async function awake(root, seen) {
  await until(() => {
    write(path.join(root, 'awake.jsonl'));
    return seen.includes('awake.jsonl');
  }, 'the first event');
  await sleep(4 * SETTLE_MS);
  seen.length = 0;
}

// Linux uses one watch for each folder, macOS and Windows one for everything.
for (const isRecursive of process.platform === 'linux' ? [false] : [true, false]) {
  const way = isRecursive ? 'one watch' : 'one watch for each folder';

  test(`${way}: old and new folders are watched down to the depth`, async (t) => {
    const root = temporaryFolder();
    write(path.join(root, 'old', 'a.jsonl'));
    const seen = watch(t, root, isRecursive);
    await awake(root, seen);
    write(path.join(root, 'old', 'session', 'subagents', 'deep.jsonl'));
    write(path.join(root, 'old', 'notes.txt'));
    write(path.join(root, 'old', 'a.jsonl'));
    write(path.join(root, 'new', 'b.jsonl'));
    await until(() => seen.includes('old/a.jsonl') && seen.includes('new/b.jsonl'), 'both files');
    await sleep(4 * SETTLE_MS);
    assert.deepEqual([...new Set(seen)].sort(), ['new/b.jsonl', 'old/a.jsonl']);
  });

  test(`${way}: many writes at once are told once`, async (t) => {
    const root = temporaryFolder();
    const seen = watch(t, root, isRecursive);
    await awake(root, seen);
    for (let count = 0; count < 20; count++) write(path.join(root, 'a.jsonl'));
    await until(() => seen.length > 0, 'the file');
    await sleep(4 * SETTLE_MS);
    assert.ok(seen.length <= 2, `told ${seen.length} times`);
  });

  test(`${way}: the root may come later, go away and come back`, async (t) => {
    const root = path.join(temporaryFolder(), 'projects');
    const seen = watch(t, root, isRecursive);
    write(path.join(root, 'shop', 'first.jsonl'));
    await until(() => seen.includes('shop/first.jsonl'), 'a file written before the root was noticed');
    fs.rmSync(root, { recursive: true, maxRetries: 10 });
    await sleep(4 * SETTLE_MS);
    seen.length = 0;
    write(path.join(root, 'shop', 'second.jsonl'));
    await until(() => seen.includes('shop/second.jsonl'), 'a file in the new root');
    seen.length = 0;
    await until(() => {
      write(path.join(root, 'shop', 'second.jsonl'));
      return seen.includes('shop/second.jsonl');
    }, 'a later change in the new root');
  });

  test(`${way}: a folder that was replaced is watched again`, async (t) => {
    const root = temporaryFolder();
    write(path.join(root, 'shop', 'a.jsonl'));
    const seen = watch(t, root, isRecursive);
    await awake(root, seen);
    fs.rmSync(path.join(root, 'shop'), { recursive: true, maxRetries: 10 });
    await sleep(4 * SETTLE_MS);
    seen.length = 0;
    fs.mkdirSync(path.join(root, 'shop'));
    await sleep(4 * SETTLE_MS);
    write(path.join(root, 'shop', 'b.jsonl'));
    await until(() => seen.includes('shop/b.jsonl'), 'a file in the new folder');
  });
}

test('a file is followed while a program keeps it open', async (t) => {
  const root = temporaryFolder();
  write(path.join(root, 'shop', 'old.jsonl'));
  const file = fs.openSync(path.join(root, 'shop', 'old.jsonl'), 'a');
  t.after(() => fs.closeSync(file));
  const seen = watch(t, root, process.platform !== 'linux', true);
  await awake(root, seen);
  for (const what of ['the first write', 'the second write']) {
    fs.writeSync(file, 'line\n');
    await until(() => seen.includes('shop/old.jsonl'), what);
    await sleep(4 * SETTLE_MS);
    seen.length = 0;
  }
  await sleep(200);
  assert.deepEqual(seen, [], 'nothing was written since');
});

test('a file that was left alone for weeks is followed as soon as it is written to again', async (t) => {
  const root = temporaryFolder();
  const names = ['a', 'b', 'c'].map((name) => path.join(root, 'shop', `${name}.jsonl`));
  for (const name of names) {
    write(name);
    const aMonthAgo = Date.now() / 1000 - 30 * 24 * 3600;
    fs.utimesSync(name, aMonthAgo, aMonthAgo);
  }
  const seen = watch(t, root, process.platform !== 'linux', true);
  await awake(root, seen);
  const file = fs.openSync(names[1], 'a');
  t.after(() => fs.closeSync(file));
  for (const what of ['the first write', 'the second write']) {
    fs.writeSync(file, 'line\n');
    await until(() => seen.includes('shop/b.jsonl'), what);
    await sleep(4 * SETTLE_MS);
    assert.deepEqual([...new Set(seen)], ['shop/b.jsonl'], 'the others were left alone');
    seen.length = 0;
  }
});

/** Stands in for the system's watches. @param {TestContext} t @param {(folder: string) => boolean} mayWatch */
function fakeWatches(t, mayWatch) {
  /** @type {Map<string, (event: string, name: string|null) => void>} */
  const watches = new Map();
  const watch = (/** @type {string} */ folder, /** @type {object} */ _options, /** @type {(event: string, name: string|null) => void} */ tell) => {
    if (!mayWatch(folder)) throw Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' });
    watches.set(folder, tell);
    return { on() {}, close: () => watches.delete(folder) };
  };
  t.mock.method(fs, 'watch', /** @type {any} */ (watch));
  return watches;
}

test('when the system lost count of what changed, everything that was just written is looked at', async (t) => {
  const watches = fakeWatches(t, () => true);
  const root = temporaryFolder();
  write(path.join(root, 'shop', 'old.jsonl'));
  fs.utimesSync(path.join(root, 'shop', 'old.jsonl'), 1, 1);
  const seen = watch(t, root, true);
  write(path.join(root, 'shop', 'new.jsonl'));
  watches.get(root)?.('change', null);
  await until(() => seen.length > 0, 'the file nobody named');
  assert.deepEqual(seen, ['shop/new.jsonl']);
});

test('a folder that could not be watched is tried again', async (t) => {
  let hasRoom = false;
  let tries = 0;
  const complaint = t.mock.method(console, 'error', () => {});
  const watches = fakeWatches(t, (folder) => hasRoom || path.basename(folder).startsWith('test-') || (tries++, false));
  const root = temporaryFolder();
  for (const name of ['a', 'b', 'c']) fs.mkdirSync(path.join(root, name));
  const seen = watch(t, root, false);
  assert.deepEqual([...watches.keys()], [root]);
  await sleep(300);
  assert.ok(tries > 3 && tries < 12, `${tries} tries: while there is no room, one at a time is enough`);
  assert.equal(complaint.mock.callCount(), 1);
  write(path.join(root, 'b', 'meanwhile.jsonl'));
  fs.rmSync(path.join(root, 'c'), { recursive: true });
  hasRoom = true;
  await until(() => seen.includes('b/meanwhile.jsonl'), 'what was written before there was a watch');
  assert.deepEqual([...watches.keys()].sort(), [root, path.join(root, 'a'), path.join(root, 'b')].sort());
});

test('old files in a root that comes late are no news', async (t) => {
  const folder = temporaryFolder();
  const root = path.join(folder, 'projects');
  const waiting = path.join(folder, 'elsewhere');
  write(path.join(waiting, 'shop', 'old.jsonl'));
  write(path.join(waiting, 'shop', 'new.jsonl'));
  const anHourAgo = Date.now() / 1000 - 3600;
  fs.utimesSync(path.join(waiting, 'shop', 'old.jsonl'), anHourAgo, anHourAgo);
  const seen = watch(t, root, process.platform !== 'linux');
  fs.renameSync(waiting, root);
  await until(() => seen.includes('shop/new.jsonl'), 'the new file');
  await sleep(4 * SETTLE_MS);
  assert.ok(!seen.includes('shop/old.jsonl'));
});

test('only new and complete lines are read', () => {
  const file = path.join(temporaryFolder(), 'a.jsonl');
  const files = new GrowingFiles();
  fs.writeFileSync(file, 'one\ntwo\nthr');
  assert.deepEqual(files.newLines(file), ['one', 'two']);
  assert.deepEqual(files.newLines(file), []);
  fs.appendFileSync(file, 'ee\n');
  assert.deepEqual(files.newLines(file), ['three']);
  // A write can end in the middle of a letter.
  const letter = Buffer.from('ก\n');
  fs.appendFileSync(file, letter.subarray(0, 2));
  assert.deepEqual(files.newLines(file), []);
  fs.appendFileSync(file, letter.subarray(2));
  assert.deepEqual(files.newLines(file), ['ก']);
});

test('a file that got shorter is read from its start again', () => {
  const file = path.join(temporaryFolder(), 'a.jsonl');
  const files = new GrowingFiles();
  fs.writeFileSync(file, 'a long first line\n');
  files.newLines(file);
  fs.writeFileSync(file, 'new\n');
  assert.deepEqual(files.newLines(file), ['new']);
  fs.writeFileSync(file, 'n');
  assert.deepEqual(files.newLines(file), []);
  fs.appendFileSync(file, 'ow longer than before\n');
  assert.deepEqual(files.newLines(file), ['now longer than before']);
});

test('of a large file seen for the first time only the end is read', () => {
  const file = path.join(temporaryFolder(), 'a.jsonl');
  const line = 'x'.repeat(999);
  fs.writeFileSync(file, `${line}\n`.repeat(1000));
  const lines = new GrowingFiles().newLines(file);
  assert.equal(lines.length, 263);
  assert.equal(lines.at(-1), line);
  assert.equal(headOf(file, 1500), `${line}\n${'x'.repeat(500)}`);
});
