// The whole thing against the real Orca, on a machine nobody uses (GitHub Actions): Orca's pet is switched on, a pet is
// installed, an agent's line is said, answered with mouse and keyboard, and taken out again. Every step leaves a picture.
//   ORCA=<Orca's executable> node test/live/live.js <folder for the pictures>
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { layout } from '../../core/placement.js';
import { createOrcaWindows } from '../../system/orca-window.js';
import { OrcaPet } from '../../system/orca-pet.js';
import { mailbox, orcaData } from '../../system/paths.js';
import { click, picture, screenshot, type } from './desktop.js';

if (!process.env.CI) throw new Error('This changes Orca’s settings and installs a pet. It is for a throwaway machine only.');
const orca = process.env.ORCA ?? '';
const pictures = path.resolve(process.argv[2] ?? 'pictures');
const root = path.resolve(import.meta.dirname, '../..');
fs.mkdirSync(pictures, { recursive: true });

/** @template T @param {string} what @param {() => T | Promise<T>} look @param {number} seconds @returns {Promise<NonNullable<T>>} */
async function until(what, look, seconds) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) {
      screenshot(path.join(pictures, 'failed'));
      throw new Error(`waited ${seconds} s for ${what}`);
    }
    await sleep(500);
  }
}

const windows = createOrcaWindows({});
const pet = new OrcaPet({
  windows,
  workArea: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
  remembered: { get: () => null, set() {} },
});

function startOrca() {
  const child = spawn(orca, process.platform === 'linux' ? ['--ozone-platform=x11'] : [], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}

async function stopOrca() {
  const running = windows.running();
  if (!running) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(running.pid), '/t', '/f']);
  else process.kill(running.pid);
  await until('Orca to close', () => !windows.running(), 30);
  await sleep(2000);
}

/**
 * Orca keeps a hash next to each settings document and a count of all changes; it refuses to open a profile where a
 * document is newer than that count.
 * @param {string} file @param {Record<string, object>} changes
 */
function editSettings(file, changes) {
  const db = new DatabaseSync(file);
  db.exec('BEGIN IMMEDIATE');
  const count = db.prepare(`SELECT value FROM profile_state_meta WHERE key = 'revision'`).get();
  assert.ok(count, 'Orca’s settings have no count of changes');
  const revision = Number(count.value) + 1;
  db.prepare(`UPDATE profile_state_meta SET value = ? WHERE key = 'revision'`).run(String(revision));
  for (const [domain, change] of Object.entries(changes)) {
    const row = db.prepare('SELECT payload FROM profile_state_documents WHERE domain = ?').get(domain);
    const payload = JSON.stringify({ ...JSON.parse(String(row?.payload ?? '{}')), ...change });
    const hash = createHash('sha256').update(payload).digest('hex');
    db.prepare(
      `INSERT INTO profile_state_documents (domain, payload, domain_version, revision, updated_at, content_hash)
      VALUES (?, ?, 1, ?, ?, ?) ON CONFLICT (domain) DO UPDATE SET payload = excluded.payload,
      revision = excluded.revision, updated_at = excluded.updated_at, content_hash = excluded.content_hash`,
    ).run(domain, payload, revision, Date.now(), hash);
  }
  db.exec('COMMIT');
  db.close();
}

/** @param {string[]} args @param {Record<string, string>} env */
function say(args, env = {}) {
  const command = path.join(process.env.HOME ?? process.env.USERPROFILE ?? '', '.local', 'bin', 'mochi-say');
  const options = /** @type {const} */ ({ encoding: 'utf8', env: { ...process.env, ...env } });
  // On Windows the way through cmd is the harder one; the shell script is what Git Bash uses.
  const done =
    process.platform === 'win32'
      ? spawnSync(`"${command}.cmd" ${args.map((arg) => `"${arg}"`).join(' ')}`, { ...options, shell: true })
      : spawnSync(command, args, options);
  assert.equal(done.status, 0, done.stderr);
}

console.log('1. Orca starts for the first time');
startOrca();
const database = path.join(orcaData(), 'profiles', 'local-default', 'profile-state.db');
await until('Orca’s window', () => windows.find(), 120);
await until('Orca’s settings', () => fs.existsSync(database), 60);
await sleep(5000);
screenshot(path.join(pictures, '1-first-start'));
await stopOrca();

console.log('2. Orca’s pet is switched on');
editSettings(database, {
  settings: { experimentalPet: true },
  ui: { petVisible: true, petSize: 180 },
  onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
});
// Written once Orca runs; a window alone may be Orca saying that it cannot open the profile.
const runtime = path.join(orcaData(), 'orca-runtime.json');
fs.rmSync(runtime, { force: true });
startOrca();
await until('Orca to run', () => fs.existsSync(runtime), 120);
const place = await until('the pet', () => pet.onScreen(), 120);
await sleep(8000);
console.log('   ', JSON.stringify({ ...place, canSee: windows.canSee }));
assert.equal(place.exact, true);
screenshot(path.join(pictures, '2-pet'));

console.log('3. A pet is installed');
const installed = spawnSync(process.execPath, ['install.js', 'mochi'], { cwd: root, stdio: 'inherit' });
assert.equal(installed.status, 0);
await until('the mailbox', () => fs.existsSync(mailbox('mochi')), 60);

console.log('4. An agent speaks');
const line = 'Hmm, 100% sure? ลูกแมวว่าตรงนี้แปลก ๆ นะ';
say(['--mood', 'shocked', '--keep', line], { ORCA_AGENT_SESSION_ID: 'no-such-chat-0001' });
/** The paper of a shocked line, looked for where the bubble has to be. */
const paper = [255, 242, 219];
/** @param {string} name */
function bubble(name) {
  const now = pet.onScreen();
  assert.ok(now);
  const spot = layout(now.window, now.pet, { width: 200, height: 70 });
  const shot = picture(screenshot(path.join(pictures, name)));
  const area = { x: spot.x + 20, y: spot.y, width: 160, height: 60 };
  return { share: shot.share(area, paper), shot, middle: { x: area.x + 80, y: area.y + 35 } };
}
await sleep(6000);
const shown = bubble('3-bubble');
console.log('    paper where the bubble belongs:', shown.share.toFixed(2));
assert.ok(shown.share > 0.3, 'no bubble above the pet');

console.log('5. The owner answers, and Orca refuses a chat that does not exist');
if (process.platform === 'darwin') console.log('    skipped: macOS lets no script click without a person’s permission');
else {
  click(shown.middle);
  await sleep(1500);
  bubble('4-writing');
  type('ok');
  await sleep(500);
  type('\n');
  await sleep(12000);
  const failed = bubble('5-refused');
  assert.ok(failed.share > 0.3, 'the bubble went away with the answer');
}

console.log('6. Everything is taken out again');
const removed = spawnSync(process.execPath, ['uninstall.js', 'mochi'], { cwd: root, stdio: 'inherit' });
assert.equal(removed.status, 0);
await until('the mailbox to go', () => !fs.existsSync(mailbox('mochi')), 15);
await sleep(1000);
assert.ok(bubble('6-gone').share < 0.1, 'the bubble is still there');
assert.ok(windows.find(), 'Orca is no longer running');
await stopOrca();
console.log('all steps passed');
process.exit(0);
