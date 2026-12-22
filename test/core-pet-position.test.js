import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestInLog, latestInTable } from '../core/pet-position.js';

test('the last record of a log and the first of a table count, and a cut one is skipped', () => {
  const log = Buffer.from(
    '_file://\0\u0001pet-overlay-position\u0017\u0001{"x":0,"y":628.5}\u0001META pet-overlay-position\u001c\u0001{"x":1220,"y":644.9}\u0001 pet-overlay-position\u001c\u0001{"x":12',
  );
  assert.deepEqual(latestInLog(log), { x: 1220, y: 644.9 });
  assert.deepEqual(latestInTable(log), { x: 0, y: 628.5 });
});

test('no position is null, not a guess', () => {
  for (const text of ['', 'nothing', 'pet-overlay-position', 'pet-overlay-position{"x":"1","y":2}', 'pet-overlay-position{"x":1}', 'pet-overlay-position{x}']) {
    assert.equal(latestInLog(Buffer.from(text)), null, text);
    assert.equal(latestInTable(Buffer.from(text)), null, text);
  }
  const far = Buffer.from(`pet-overlay-position${' '.repeat(80)}{"x":1,"y":2}`);
  assert.equal(latestInLog(far), null, 'an object further on belongs to something else');
});

test('bytes around the record that are not text do no harm', () => {
  const noise = Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xe0]);
  const record = Buffer.from('pet-overlay-position\u0001{"x":-3,"y":7}');
  assert.deepEqual(latestInLog(Buffer.concat([noise, record, noise])), { x: -3, y: 7 });
});
