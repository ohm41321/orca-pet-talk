import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestInLog, latestInTable, unsnap } from '../core/leveldb.js';
import { POSITION_KEY, positionIn } from '../core/pet-position.js';
import { logOf, tableOf } from './leveldb-files.js';

const key = Buffer.from('_file://\0\u0001pet-overlay-position', 'latin1');
const other = Buffer.from('_file://\0\u0001pet-overlay-positions', 'latin1');
/** @param {string} text */
const value = (text) => Buffer.from(`\u0001${text}`, 'latin1');

/** Nothing but pieces of text, which is a valid way to pack. @param {Buffer} block */
const pack = (block) => {
  const size = [];
  let rest = block.length;
  for (; rest > 127; rest >>= 7) size.push((rest & 127) | 128);
  return Buffer.concat([Buffer.from([...size, rest, 61 << 2, (block.length - 1) & 255, (block.length - 1) >> 8]), block]);
};

test('the last change in a log counts, also when it is written in pieces', () => {
  const log = logOf([
    { sequence: 1, key, value: value('one') },
    { sequence: 2, key: other, value: Buffer.alloc(100_000, 7) },
    { sequence: 3, key, value: value('two') },
    { sequence: 4, key: other, value: Buffer.alloc(32_768 * 2, 7) },
  ]);
  assert.deepEqual(latestInLog(log, POSITION_KEY), { sequence: 3n, value: value('two') });
  assert.equal(latestInLog(Buffer.alloc(0), POSITION_KEY), null);
  assert.equal(latestInLog(logOf([{ sequence: 1, key: other, value: value('x') }]), POSITION_KEY), null);
  const deleted = Buffer.concat([log, logOf([{ sequence: 5, key, value: null }], log.length)]);
  assert.deepEqual(latestInLog(deleted, POSITION_KEY), { sequence: 5n, value: null });
});

test('a record that is still being written is left out', () => {
  const first = logOf([{ sequence: 1, key, value: value('one') }]);
  const second = logOf([{ sequence: 2, key, value: value('two') }], first.length);
  for (let length = 0; length < second.length; length += 1) {
    assert.equal(latestInLog(Buffer.concat([first, second.subarray(0, length)]), POSITION_KEY)?.sequence, 1n, `${length} bytes`);
  }
  assert.equal(latestInLog(Buffer.concat([first, second]), POSITION_KEY)?.sequence, 2n);
});

test('a table is read, packed or not', () => {
  const entries = [
    { sequence: 9, key, value: value('new') }, { sequence: 300, key: other, value: value('x') },
  ];
  for (const options of [{}, { compression: 1, pack }]) {
    assert.deepEqual(latestInTable(tableOf(entries, options), POSITION_KEY), { sequence: 9n, value: value('new') });
  }
  assert.deepEqual(latestInTable(tableOf([{ sequence: 9, key, value: null }]), POSITION_KEY), { sequence: 9n, value: null });
  assert.equal(latestInTable(tableOf([entries[1]]), POSITION_KEY), null);
  assert.throws(() => latestInTable(tableOf(entries, { compression: 2 }), POSITION_KEY), /compression 2/);
  assert.throws(() => latestInTable(tableOf(entries).subarray(1), POSITION_KEY));
  assert.throws(() => latestInTable(Buffer.from('short'), POSITION_KEY), /not a LevelDB table/);
});

test('snappy: text, near and far copies, and copies that run into themselves', () => {
  const packed = Buffer.from([
    17, 2 << 2, 97, 98, 99, // "abc"
    (2 << 2) | 1, 3, // 6 bytes from 3 back
    (3 << 2) | 2, 9, 0, // 4 bytes from 9 back
    (3 << 2) | 3, 1, 0, 0, 0, // 4 bytes from 1 back
  ]);
  assert.equal(unsnap(packed).toString(), 'abcabcabcabcaaaaa');
  for (const broken of [[3, 1 << 2, 97, 98], [1, 1 << 2, 97, 98], [4, (3 << 2) | 2, 1, 0], [4, 0, 97, (2 << 2) | 2, 0, 0], [9, 7 << 2, 97]]) {
    assert.throws(() => unsnap(Buffer.from(broken)), String(broken));
  }
});

test('a position is two numbers, in either of Chromium’s encodings', () => {
  assert.deepEqual(positionIn(value('{"x":1220,"y":-644.9}')), { x: 1220, y: -644.9 });
  assert.deepEqual(positionIn(Buffer.concat([Buffer.from([0]), Buffer.from('{"x":1,"y":2}', 'utf16le')])), { x: 1, y: 2 });
  for (const text of ['', '{"x":"1","y":2}', '{"x":1}', 'null', '{"x":1,"y":']) assert.equal(positionIn(value(text)), null, text);
});
