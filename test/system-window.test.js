import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { frontOrca, lastOrca, remember } from '../system/front-orca.js';
import { isAsleep, isOrca as isOrcaOnLinux, orcaIn } from '../system/linux.js';
import { createOrcaWindows } from '../system/orca-window.js';
import { isOrca as isOrcaOnWindows } from '../system/windows.js';

/** @import { TestContext } from 'node:test' */

const onPosix = { skip: process.platform === 'win32' && 'needs POSIX paths and links' };

/** @param {TestContext} t @param {Record<string, string>} files by path */
function folderWith(t, files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-window-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), contents);
  }
  return folder;
}

test('this system can be asked, and nothing throws', (t) => {
  const complaint = t.mock.method(console, 'error', () => {});
  const windows = createOrcaWindows();
  const seen = windows.find();
  assert.ok(seen === null || (seen.window.height > 0 && seen.pid > 0));
  const running = windows.running();
  assert.ok(running === null || running.pid > 0);
  assert.equal(typeof windows.isDisplayAsleep(), 'boolean');
  // Only an X server can let a Linux app look. Elsewhere this also means that every native function was found.
  if (process.platform !== 'linux') assert.equal(windows.canSee, true);
  assert.deepEqual(complaint.mock.calls.map((call) => call.arguments), []);
});

/** @param {number} pid @param {number} height */
const row = (pid, height) => ({ pid, rect: { x: pid, y: 0, width: 500, height } });

/** @param {{ pid: number, rect: import('../core/placement.js').Rect }[]} rows */
const pick = (rows) => frontOrca(rows, {
  exeOf: (pid) => (pid === 7 ? '/Orca' : '/other'),
  isOrca: (exe) => exe === '/Orca',
  page: ({ rect }) => rect,
  bounds: ({ pid, rect }) => (pid === 9 ? null : rect),
});

test('the front window of Orca is found together with what lies over it', () => {
  // 9 has no area of its own, a low window of Orca is a menu, and this process draws the bubble.
  const seen = pick([row(1, 100), row(9, 900), row(7, 40), row(process.pid, 900), row(2, 900), row(7, 800), row(3, 900)]);
  assert.equal(seen?.window.height, 800);
  assert.equal(seen?.pid, 7);
  assert.deepEqual(seen?.above.map(({ x }) => x), [1, 2]);
  assert.equal(pick([row(1, 900), row(7, 40)]), null);
  assert.equal(pick([]), null);
});

test('a process is asked for its program once, until its id may belong to another', () => {
  let asked = 0;
  const forLong = remember((pid) => `/${pid}/${++asked}`);
  assert.deepEqual([forLong(1), forLong(1), forLong(2)], ['/1/1', '/1/1', '/2/2']);
  asked = 0;
  const forNothing = remember((pid) => `/${pid}/${++asked}`, -1);
  assert.deepEqual([forNothing(1), forNothing(1)], ['/1/1', '/1/2']);
});

test('once Orca has ended, nothing is left of what was known about processes', () => {
  /** @type {Record<number, string>} */
  const programs = { 10: '/Orca' };
  const orca = lastOrca((pid) => programs[pid] ?? '');
  assert.equal(orca.get(), null);
  orca.found({ pid: 10, exe: orca.exeOf(10) });
  assert.equal(orca.exeOf(20), '', 'the new Orca is only starting');
  Object.assign(programs, { 10: '/other', 20: '/Orca' });
  assert.equal(orca.get(), null);
  assert.deepEqual([orca.exeOf(10), orca.exeOf(20)], ['/other', '/Orca']);
  orca.found({ pid: 20, exe: '/Orca' });
  assert.deepEqual(orca.get(), { pid: 20, exe: '/Orca' });
});

test('Orca on Windows', () => {
  assert.ok(!isOrcaOnWindows('C:\\Users\\me\\AppData\\Local\\Orca\\daemon-host-profiles\\0f05\\1.4.321\\build-8b8f\\Orca.exe'), 'its copy in the background');
  assert.ok(isOrcaOnWindows('C:\\Users\\me\\AppData\\Local\\Programs\\Orca\\Orca.exe'));
  assert.ok(!isOrcaOnWindows('C:\\Tools\\NotOrca.exe'));
  assert.ok(!isOrcaOnWindows(''));
});

test('Orca on Linux is not the screen reader of the same name', onPosix, (t) => {
  const folder = folderWith(t, { 'app/resources/app.asar': '', 'bin/orca': '' });
  assert.ok(isOrcaOnLinux('/opt/Orca/orca-ide'));
  assert.ok(isOrcaOnLinux(path.join(folder, 'app/orca')));
  assert.ok(!isOrcaOnLinux(path.join(folder, 'bin/orca')));
  assert.ok(!isOrcaOnLinux(''));
});

test('among Orca\'s processes on Linux the main one is found', onPosix, (t) => {
  const proc = folderWith(t, {
    'version': '',
    '10/cmdline': '/usr/bin/bash\0',
    // Stays after Orca is closed.
    '20/cmdline': '/opt/Orca/orca-ide\0--max-semi-space-size=4\0/opt/Orca/resources/app.asar.unpacked/out/main/daemon-entry.js\0--socket\0/x/daemon.sock\0',
    '30/cmdline': '/opt/Orca/orca-ide --type=renderer --lang=en',
    '40/cmdline': '/opt/Orca/orca-ide\0--type=gpu-process\0',
    '50/cmdline': '/opt/Orca/orca-ide\0/home/me/project\0',
  });
  fs.symlinkSync('/usr/bin/bash', path.join(proc, '10', 'exe'));
  for (const pid of [20, 30, 40]) fs.symlinkSync('/opt/Orca/orca-ide', path.join(proc, String(pid), 'exe'));
  assert.equal(orcaIn(proc), null);
  fs.symlinkSync('/opt/Orca/orca-ide (deleted)', path.join(proc, '50', 'exe'));
  assert.deepEqual(orcaIn(proc), { pid: 50, exe: '/opt/Orca/orca-ide' });
});

test('the display sleeps when every connected output is off', (t) => {
  const drm = folderWith(t, {
    'version': '',
    'card0-eDP-1/status': 'connected\n', 'card0-eDP-1/dpms': 'Off\n',
    'card0-DP-1/status': 'connected\n', 'card0-DP-1/dpms': 'On\n',
    'card0-DP-2/status': 'disconnected\n', 'card0-DP-2/dpms': 'On\n',
  });
  assert.equal(isAsleep(drm), false);
  fs.writeFileSync(path.join(drm, 'card0-DP-1', 'dpms'), 'Off\n');
  assert.equal(isAsleep(drm), true);
  assert.equal(isAsleep(path.join(drm, 'none')), false);
  fs.writeFileSync(path.join(drm, 'card0-eDP-1', 'status'), 'disconnected\n');
  fs.writeFileSync(path.join(drm, 'card0-DP-1', 'status'), 'disconnected\n');
  assert.equal(isAsleep(drm), false, 'nothing connected says nothing');
});
