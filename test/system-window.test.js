import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { frontOrca, lastOrca, remember } from '../system/front-orca.js';
import { isAsleep, isOrca as isOrcaOnLinux, orcaIn, XServer } from '../system/linux.js';
import { coverOf, Slide } from '../system/macos.js';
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

const DISPLAY = { x: 0, y: 0, width: 1470, height: 956 };
const BESIDE = { x: 1470, y: -124, width: 1920, height: 1080 };

test('on macOS a video that floats covers the pet, a tool that draws over everything does not', () => {
  const video = { x: 900, y: 500, width: 480, height: 270 };
  assert.deepEqual([coverOf(0, video, [DISPLAY]), coverOf(3, video, [DISPLAY])], [video, video]);
  assert.equal(coverOf(3, DISPLAY, [BESIDE, DISPLAY]), null);
  assert.deepEqual(coverOf(0, DISPLAY, [DISPLAY]), DISPLAY, 'an ordinary window in full screen does');
  assert.equal(coverOf(3, { x: 0, y: 33, width: 1470, height: 843 }, [DISPLAY]), null, 'without the menu bar and the Dock');
  assert.equal(coverOf(3, null, [DISPLAY]), null);
});

test('on macOS a full-screen window that slides away is not followed', () => {
  // As measured on a display with a camera at the top.
  const full = { x: 0, y: 33, width: 1470, height: 923 };
  const displays = [DISPLAY, BESIDE];
  const isSliding = (/** @type {import('../core/placement.js').Rect} */ window, all = displays) => new Slide().isOn(window, all, 1000);
  assert.equal(isSliding(full), false);
  for (const x of [-700, 20, 1470]) assert.equal(isSliding({ ...full, x }), true, `at ${x}`);
  assert.equal(isSliding(BESIDE), false, 'on the other display');
  assert.equal(isSliding({ ...DISPLAY, x: 1470 }, [DISPLAY, { ...DISPLAY, x: 1470 }]), false, 'two of one size');
  assert.equal(isSliding({ x: 200, y: 60, width: 1200, height: 896 }), false, 'any other window may be anywhere');
  assert.equal(isSliding({ ...full, x: 20, height: 700 }), false);

  // An ordinary window can be as big as that too, with the Dock hidden, and be pushed to the side.
  const slide = new Slide();
  assert.ok(slide.isOn({ ...full, x: 100 }, displays, 1000));
  assert.ok(slide.isOn({ ...full, x: 100 }, displays, 1010), 'looked at twice in one moment');
  assert.ok(slide.isOn({ ...full, x: 400 }, displays, 1250));
  assert.ok(slide.isOn({ ...full, x: 400 }, displays, 1500));
  assert.ok(!slide.isOn({ ...full, x: 400 }, displays, 1800), 'it stays there');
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
  assert.equal(isAsleep(drm, true), false);
  fs.writeFileSync(path.join(drm, 'card0-DP-1', 'dpms'), 'Off\n');
  assert.equal(isAsleep(drm, true), true);
  assert.equal(isAsleep(path.join(drm, 'none'), true), false);
  fs.writeFileSync(path.join(drm, 'card0-eDP-1', 'status'), 'disconnected\n');
  fs.writeFileSync(path.join(drm, 'card0-DP-1', 'status'), 'disconnected\n');
  assert.equal(isAsleep(drm, true), false, 'nothing connected says nothing');
});

test('with NVIDIA\'s own driver under X11 the kernel says nothing about the display', onPosix, (t) => {
  const drm = folderWith(t, {
    'card0-DP-1/status': 'connected\n', 'card0-DP-1/dpms': 'Off\n', 'card0/device/uevent': '',
    'card1-eDP-1/status': 'connected\n', 'card1-eDP-1/dpms': 'On\n', 'card1/device/uevent': '',
  });
  fs.symlinkSync('../../../bus/pci/drivers/nvidia', path.join(drm, 'card0/device/driver'));
  fs.symlinkSync('../../../bus/pci/drivers/i915', path.join(drm, 'card1/device/driver'));
  assert.equal(isAsleep(drm, true), false);
  fs.writeFileSync(path.join(drm, 'card1-eDP-1', 'dpms'), 'Off\n');
  assert.equal(isAsleep(drm, true), true, 'the other card is still believed');
  fs.writeFileSync(path.join(drm, 'card1-eDP-1', 'status'), 'disconnected\n');
  assert.equal(isAsleep(drm, true), false);
  assert.equal(isAsleep(drm, false), true, 'under Wayland the kernel switches every card itself');
});

/**
 * An X server with these windows, as xcb's replies would tell of it. `under` is the window's own number in the tree of the root.
 * @typedef {{ x?: number, y?: number, width?: number, height?: number, isViewable?: boolean, props?: Record<string, number[]|string> }} FakeWindow
 * @param {Record<string, number[]|string>} rootProps @param {Record<number, FakeWindow>} windows @param {number[]} [tree]
 */
function fakeServer(rootProps, windows, tree = []) {
  const ROOT = 1;
  /** @type {string[]} */
  const names = [];
  const all = /** @type {Record<number, FakeWindow>} */ ({ [ROOT]: { props: rootProps }, ...windows });
  /** @param {number} size @param {(reply: Buffer) => void} fill */
  const reply = (size, fill) => {
    const made = Buffer.alloc(size);
    fill(made);
    return made;
  };
  const take = (/** @type {unknown} */ _connection, /** @type {unknown} */ cookie) => cookie;
  /** @type {any} */
  const lib = {
    setup: () => null,
    screens: () => ({ data: reply(4, (made) => made.writeUInt32LE(ROOT, 0)) }),
    atom: (/** @type {unknown} */ _c, /** @type {number} */ _only, /** @type {number} */ _length, /** @type {string} */ name) =>
      reply(12, (made) => made.writeUInt32LE(names.push(name), 8)),
    property: (/** @type {unknown} */ _c, /** @type {number} */ _delete, /** @type {number} */ id, /** @type {number} */ atom) => {
      const value = all[id]?.props?.[names[atom - 1]] ?? [];
      const isText = typeof value === 'string';
      return reply(32 + value.length * 4, (made) => {
        made[1] = isText ? 8 : value.length ? 32 : 0;
        made.writeUInt32LE(value.length, 16);
        if (isText) made.write(value, 32, 'latin1');
        else value.forEach((number, index) => made.writeUInt32LE(number, 32 + index * 4));
      });
    },
    geometry: (/** @type {unknown} */ _c, /** @type {number} */ id) => all[id] && reply(24, (made) => {
      made.writeUInt16LE(all[id].width ?? 800, 16);
      made.writeUInt16LE(all[id].height ?? 600, 18);
    }),
    translate: (/** @type {unknown} */ _c, /** @type {number} */ id) => all[id] && reply(16, (made) => {
      made.writeInt16LE(all[id].x ?? 0, 12);
      made.writeInt16LE(all[id].y ?? 0, 14);
    }),
    attributes: (/** @type {unknown} */ _c, /** @type {number} */ id) => all[id] && reply(44, (made) => {
      made[26] = all[id].isViewable === false ? 0 : 2;
    }),
    tree: () => reply(32 + tree.length * 4, (made) => {
      made.writeUInt16LE(tree.length, 16);
      tree.forEach((id, index) => made.writeUInt32LE(id, 32 + index * 4));
    }),
    ...Object.fromEntries(['atom', 'property', 'geometry', 'translate', 'attributes', 'tree'].map((name) => [`${name}Reply`, take])),
    read: (/** @type {Buffer} */ from, /** @type {number} */ offset, /** @type {string} */ type) =>
      type === 'uint8_t' ? from[offset] : type === 'uint16_t' ? from.readUInt16LE(offset)
        : type === 'int16_t' ? from.readInt16LE(offset) : from.readUInt32LE(offset),
    readNumbers: (/** @type {Buffer} */ from, /** @type {number} */ offset, /** @type {number} */ length) =>
      Array.from({ length }, (_, index) => from.readUInt32LE(offset + index * 4)),
    readText: (/** @type {Buffer} */ from, /** @type {number} */ offset, /** @type {number} */ length) => from.toString('latin1', offset, offset + length),
    free: () => {},
  };
  return new XServer(lib, {});
}

/** @param {XServer} server */
const shown = (server) => [...server.windows()].filter((window) => window.isShown).map(({ id }) => id);

test('a window on another desktop is not shown, also where the window manager keeps it mapped', () => {
  const list = { _NET_CLIENT_LIST_STACKING: [10, 11, 12], _NET_CURRENT_DESKTOP: [0], _NET_SUPPORTING_WM_CHECK: [5] };
  const windows = {
    10: { props: { _NET_WM_DESKTOP: [0] } },
    11: { props: { _NET_WM_DESKTOP: [1] } },
    12: { props: { _NET_WM_DESKTOP: [0xffff_ffff] } },
  };
  assert.deepEqual(shown(fakeServer(list, { 5: { props: { _NET_WM_NAME: 'GNOME Shell' } }, ...windows })), [12, 10]);
  assert.deepEqual(shown(fakeServer({ ...list, _NET_SUPPORTING_WM_CHECK: [] }, windows)), [12, 10], 'one without a name');
});

test('with a desktop for each monitor, as i3 has them, the ones on the other monitors are shown too', () => {
  const server = fakeServer(
    { _NET_CLIENT_LIST_STACKING: [10, 11, 12], _NET_CURRENT_DESKTOP: [0], _NET_SUPPORTING_WM_CHECK: [5] },
    {
      5: { props: { _NET_WM_NAME: 'i3' } },
      10: { props: { _NET_WM_DESKTOP: [0] } },
      11: { props: { _NET_WM_DESKTOP: [1] } },
      12: { isViewable: false, props: { _NET_WM_DESKTOP: [2] } },
    },
  );
  assert.deepEqual(shown(server), [11, 10]);
});

test('a window manager that only lists its windows, as dwm does', () => {
  // The list is in the order they were opened, the tree says which one is in front. dwm hides a window by moving it away.
  const windows = { 10: {}, 11: { x: -1600 }, 12: {} };
  const server = fakeServer({ _NET_CLIENT_LIST: [10, 11, 12] }, windows, [40, 12, 11, 10]);
  assert.deepEqual([...server.windows()].map(({ id, rect }) => [id, rect?.x ?? null]), [[10, 0], [11, null], [12, 0]]);
  // One that puts a frame around every window has the frames in the tree.
  assert.deepEqual(shown(fakeServer({ _NET_CLIENT_LIST: [10, 12] }, windows, [40, 41])), [12, 10]);
});

test('a dialog says which window it belongs to', () => {
  const server = fakeServer({ _NET_CLIENT_LIST_STACKING: [10, 11, 12] }, {
    10: {},
    11: { props: { WM_TRANSIENT_FOR: [10] } },
    // For all windows of its app: some apps say this of their only window.
    12: { props: { WM_TRANSIENT_FOR: [1] } },
  });
  assert.deepEqual([...server.windows()].map(({ id, isDialog }) => [id, isDialog]), [[12, false], [11, true], [10, false]]);
});
