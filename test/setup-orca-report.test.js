import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { reportOn } from '../setup/orca-report.js';

/** @import { Finding } from '../system/orca-changes.js' */

/** @param {Finding['need']} need @param {Finding['state']} [state] @returns {Finding} */
const finding = (need, state = 'ok') => ({ need, state, why: state === 'ok' ? null : 'because' });

/** @param {{ isOpen?: boolean, settings?: Finding['state'][], answers?: Finding['state'] }} [orca] `settings`: look by look */
function report({ isOpen = true, settings = ['ok'], answers = 'ok' } = {}) {
  const orca = { pid: 1, exe: '/Orca' };
  const area = { x: 0, y: 0, width: 1, height: 1 };
  return reportOn({
    windows: { running: () => (isOpen ? orca : null), find: () => (isOpen ? { ...orca, window: area, above: [] } : null), strangerAt: () => '' },
    pet: { check: () => [finding('settings', settings.length > 1 ? settings.shift() : settings[0]), finding('position')] },
    chat: { check: () => [finding('chats'), finding('answers')], tryCommand: async () => finding('answers', answers) },
    pauseMs: 0,
  });
}

test('everything the pet needs has a line, and the exit code tells whether it is all there', async () => {
  const { lines, exitCode } = await report();
  assert.equal(exitCode, 0);
  assert.deepEqual(lines.map((line) => line.slice(0, 13).trim()), ['OK', 'OK', 'OK', 'OK', 'OK']);
});

test('a change is named and ends with 1, a passing lock is looked at again', async () => {
  const { lines, exitCode } = await report({ settings: ['changed'], answers: 'busy' });
  assert.equal(exitCode, 1);
  assert.match(lines[1], /^CHANGED .*profile-state\.db.*: because$/);
  assert.equal((await report({ settings: ['busy', 'changed', 'ok'] })).exitCode, 0);
});

test('what could not be checked is no change, and not well either', async () => {
  const { lines, exitCode } = await report({ isOpen: false });
  assert.equal(exitCode, 2);
  assert.match(lines[0], /^NOT CHECKED .*closed/);
  assert.equal((await report({ settings: ['busy'] })).exitCode, 2);
});

test('the command explains itself', () => {
  const { status, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'check-orca.js'), '--what'], { encoding: 'utf8' });
  assert.equal(status, 64);
  assert.match(stderr, /^node check-orca\.js/);
});
