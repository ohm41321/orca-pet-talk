import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Settings } from '../app/settings.js';

/** @param {import('node:test').TestContext} t */
function place(t) {
  const folder = mkdtempSync(join(tmpdir(), 'pet-settings-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, 'new folder', 'settings.json');
}

test('choices are still there after a restart', (t) => {
  const file = place(t);
  const settings = new Settings(file);
  assert.deepEqual([settings.quiet, settings.aloud, settings.petPosition], [false, false, null]);
  settings.aloud = true;
  settings.petPosition = { x: 12, y: 34.5 };
  settings.chatsPerDay = 0;
  settings.chatDay = { day: '2026-12-22', count: 2, failures: 1, nextAt: 1234 };
  const next = new Settings(file);
  assert.deepEqual([next.quiet, next.aloud, next.petPosition], [false, true, { x: 12, y: 34.5 }]);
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
  for (const damaged of ['', '{"quiet": tr', 'null', '[]', '{"quiet":"yes","aloud":1,"petPosition":{"x":"1","y":null},"chatsPerDay":99,"chatDay":{"day":1,"count":0,"failures":0,"nextAt":0}}',
    '{"chatDay":{"day":"2026-12-22","count":0,"nextAt":0}}']) {
    writeFileSync(file, damaged);
    const settings = new Settings(file);
    assert.deepEqual([settings.quiet, settings.aloud, settings.petPosition], [false, false, null], damaged);
    assert.deepEqual([settings.chatsPerDay, settings.chatDay], [null, null], damaged);
  }
});

test('a choice holds even where it cannot be saved', (t) => {
  t.mock.method(console, 'error', () => {});
  const file = place(t);
  new Settings(file).quiet = false;
  const settings = new Settings(join(file, 'below a file', 'settings.json'));
  settings.quiet = true;
  assert.equal(settings.quiet, true);
});
