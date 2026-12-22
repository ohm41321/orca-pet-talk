import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeProjects, codexSessions, mailbox, orcaData } from '../system/paths.js';

const home = path.join(os.tmpdir(), 'pet-home');
Object.assign(process.env, { HOME: home, USERPROFILE: home });
const real = process.platform;

/** @param {NodeJS.Platform} platform @param {() => void} check */
function on(platform, check) {
  Object.defineProperty(process, 'platform', { value: platform });
  try {
    check();
  } finally {
    Object.defineProperty(process, 'platform', { value: real });
  }
}

test('Orca\'s folder', () => {
  on('darwin', () => assert.equal(orcaData(), path.join(home, 'Library', 'Application Support', 'orca')));
  process.env.APPDATA = path.join(home, 'Roaming');
  on('win32', () => assert.equal(orcaData(), path.join(home, 'Roaming', 'orca')));
  delete process.env.APPDATA;
  on('win32', () => assert.equal(orcaData(), path.join(home, 'AppData', 'Roaming', 'orca')));
  process.env.XDG_CONFIG_HOME = path.join(home, 'xdg');
  on('linux', () => assert.equal(orcaData(), path.join(home, 'xdg', 'orca')));
  // An empty variable counts as not set.
  process.env.XDG_CONFIG_HOME = '';
  on('linux', () => assert.equal(orcaData(), path.join(home, '.config', 'orca')));
});

test('session files and the mailbox', () => {
  assert.equal(claudeProjects(), path.join(home, '.claude', 'projects'));
  assert.equal(codexSessions(), path.join(home, '.codex', 'sessions'));
  on('win32', () => assert.equal(mailbox('mochi'), path.join(os.tmpdir(), 'mochi-pet')));
  if (real !== 'win32') assert.equal(mailbox('mochi'), `/tmp/mochi-pet-${process.getuid?.()}`);
});
