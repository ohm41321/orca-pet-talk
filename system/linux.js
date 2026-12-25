// Orca's window on Linux: through the X server, also when that is XWayland. A native Wayland window can be seen by nobody
// but its own app, so there `canSee` is false and only the process is looked for.
//
// libxcb and not Xlib: a window that closes while it is looked at is an answer there, not the end of this process.

import fs from 'node:fs';
import path from 'node:path';
import { frontOrca, lastOrca } from './front-orca.js';
import { native } from './native.js';

/** @import { Rect } from '../core/placement.js' */
/** @import { OrcaProcess, SystemWindows } from './orca-window.js' */

const ANY_TYPE = 0; // XCB_GET_PROPERTY_TYPE_ANY
const CLIENT_MESSAGE = 33; // XCB_CLIENT_MESSAGE
const TO_WINDOW_MANAGER = (1 << 19) | (1 << 20); // XCB_EVENT_MASK_SUBSTRUCTURE_NOTIFY | _REDIRECT
const EVERY_DESKTOP = 0xffff_ffff;
const RETRY_MS = 5000;
const LEFT_BUTTON = 1 << 8; // XCB_BUTTON_MASK_1, after the owner's own order of the buttons
const VIEWABLE = 2; // XCB_MAP_STATE_VIEWABLE

const ATOMS = ['_NET_CLIENT_LIST_STACKING', '_NET_CLIENT_LIST', '_NET_CURRENT_DESKTOP', '_NET_WM_PID', '_NET_WM_STATE',
  '_NET_WM_STATE_HIDDEN', '_NET_WM_DESKTOP', '_GTK_FRAME_EXTENTS', '_NET_ACTIVE_WINDOW', '_NET_SUPPORTING_WM_CHECK', '_NET_WM_NAME',
  'WM_TRANSIENT_FOR'];

/**
 * Window managers with a desktop for each monitor. The current one is only that of the monitor the owner is at, but they unmap
 * what is on no monitor. GNOME and KDE keep the windows of every desktop mapped, so there only the desktop's number tells.
 */
const DESKTOP_PER_MONITOR = new Set(['i3', 'bspwm', 'herbstluftwm', 'qtile', 'xmonad', 'awesome', 'leftwm', 'spectrwm']);

const xcb = native('The X server', (koffi) => {
  const lib = koffi.load('libxcb.so.1');
  const cookie = koffi.struct({ sequence: 'uint32_t' });
  const screens = koffi.struct({ data: 'void *', rem: 'int', index: 'int' });
  /** @param {string} name */
  const reply = (name) => lib.func(name, 'void *', ['void *', cookie, 'void *']);
  return {
    connect: lib.func('xcb_connect', 'void *', ['str', 'void *']),
    hasError: lib.func('xcb_connection_has_error', 'int', ['void *']),
    disconnect: lib.func('xcb_disconnect', 'void', ['void *']),
    setup: lib.func('xcb_get_setup', 'void *', ['void *']),
    screens: lib.func('xcb_setup_roots_iterator', screens, ['void *']),
    atom: lib.func('xcb_intern_atom', cookie, ['void *', 'uint8_t', 'uint16_t', 'str']),
    atomReply: reply('xcb_intern_atom_reply'),
    property: lib.func('xcb_get_property', cookie, ['void *', 'uint8_t', 'uint32_t', 'uint32_t', 'uint32_t', 'uint32_t', 'uint32_t']),
    propertyReply: reply('xcb_get_property_reply'),
    geometry: lib.func('xcb_get_geometry', cookie, ['void *', 'uint32_t']),
    geometryReply: reply('xcb_get_geometry_reply'),
    translate: lib.func('xcb_translate_coordinates', cookie, ['void *', 'uint32_t', 'uint32_t', 'int16_t', 'int16_t']),
    translateReply: reply('xcb_translate_coordinates_reply'),
    attributes: lib.func('xcb_get_window_attributes', cookie, ['void *', 'uint32_t']),
    attributesReply: reply('xcb_get_window_attributes_reply'),
    tree: lib.func('xcb_query_tree', cookie, ['void *', 'uint32_t']),
    treeReply: reply('xcb_query_tree_reply'),
    pointer: lib.func('xcb_query_pointer', cookie, ['void *', 'uint32_t']),
    pointerReply: reply('xcb_query_pointer_reply'),
    send: lib.func('xcb_send_event', cookie, ['void *', 'uint8_t', 'uint32_t', 'uint32_t', 'void *']),
    flush: lib.func('xcb_flush', 'int', ['void *']),
    /** @param {unknown} pointer @param {number} offset @param {'uint8_t'|'uint16_t'|'int16_t'|'uint32_t'} type @returns {number} */
    read: (pointer, offset, type) => koffi.decode(pointer, offset, type),
    /** @param {unknown} pointer @param {number} offset @param {number} length @returns {number[]} */
    readNumbers: (pointer, offset, length) => Array.from(koffi.decode(pointer, offset, 'uint32_t', length)),
    /** @param {unknown} pointer @param {number} offset @param {number} length @returns {string} */
    readText: (pointer, offset, length) => Buffer.from(koffi.decode(pointer, offset, 'uint8_t', length)).toString(),
    free: koffi.free,
  };
});

/**
 * @param {(rect: Rect) => Rect} toDip
 * @returns {SystemWindows}
 */
export function linuxWindows(toDip) {
  const programOf = (/** @type {number} */ pid) => exeIn('/proc', pid);
  const orca = lastOrca(programOf);
  const { exeOf } = orca;
  let searchedAt = -Infinity;
  let window = 0;
  /** @type {boolean|null} */
  let canSee = null;

  function running() {
    const last = orca.get();
    if (last) return last;
    const now = performance.now();
    if (now - searchedAt < RETRY_MS) return null;
    searchedAt = now;
    const found = orcaIn('/proc');
    return found && orca.found(found);
  }

  function find() {
    orca.get(); // forgets one that has ended
    const x = connected();
    let hasWindow = false;
    /** @param {XServer} x */
    function* shown(x) {
      for (const seen of x.windows()) {
        if (isOrca(exeOf(seen.pid))) hasWindow = true;
        if (seen.isShown) yield seen;
      }
    }
    const seen = x && frontOrca(shown(x), {
      exeOf,
      isOrca,
      page: ({ rect, isDialog }) => (isDialog ? null : rect && toDip(rect)),
      bounds: ({ rect }) => rect && toDip(rect),
    });
    // On a Wayland desktop with an X server beside it, Orca without an X window has one nobody can see.
    canSee = x !== null && (hasWindow || !isWayland() || running() === null);
    if (!seen) return null;
    window = seen.found.id;
    return { window: seen.window, above: seen.above, ...orca.found(seen) };
  }

  return {
    find,
    canSee() {
      if (canSee === null) find();
      return canSee === true;
    },
    running,
    programOf,
    isOrca,
    isDisplayAsleep: () => isAsleep('/sys/class/drm', !isWayland()),
    focus() {
      if (find()) connected()?.activate(window);
    },
  };
}

/** On Wayland the X server hears of the mouse only over X windows, which is where Orca's pet can be found at all.
 * @returns {boolean|null} null without an X server */
export function isLeftDown() {
  return connected()?.isLeftDown() ?? null;
}

export function isWayland() {
  return process.platform === 'linux' && (Boolean(process.env.WAYLAND_DISPLAY) || process.env.XDG_SESSION_TYPE === 'wayland');
}

/** @type {XServer|null} */
let server = null;
let triedAt = -Infinity;

/** The connection that everything here shares. */
function connected() {
  if (server?.isLost()) {
    server.close();
    server = null;
  }
  const now = performance.now();
  if (!server && now - triedAt > RETRY_MS) {
    triedAt = now;
    server = XServer.open();
  }
  return server;
}

/** One connection to the X server. Exported for the tests, which bring a server of their own. */
export class XServer {
  /** @returns {XServer|null} */
  static open() {
    const lib = process.env.DISPLAY ? xcb() : null;
    if (!lib) return null;
    const connection = lib.connect(process.env.DISPLAY, null);
    if (lib.hasError(connection)) {
      lib.disconnect(connection);
      return null;
    }
    return new XServer(lib, connection);
  }

  /** @param {NonNullable<ReturnType<typeof xcb>>} lib @param {unknown} connection */
  constructor(lib, connection) {
    this.lib = lib;
    this.connection = connection;
    // `root` is the first field of xcb_screen_t.
    this.root = lib.read(lib.screens(lib.setup(connection)).data, 0, 'uint32_t');
    const asked = ATOMS.map((name) => lib.atom(connection, 0, name.length, name));
    const atoms = asked.map((cookie) => this.#take(lib.atomReply(connection, cookie, null), (reply) => lib.read(reply, 8, 'uint32_t')) ?? 0);
    /** @type {Record<string, number>} */
    this.atoms = Object.fromEntries(ATOMS.map((name, index) => [name, atoms[index]]));
  }

  isLost() {
    return this.lib.hasError(this.connection) !== 0;
  }

  close() {
    this.lib.disconnect(this.connection);
  }

  /** The window manager's windows from the front to the back, hidden ones too. */
  *windows() {
    const stacked = this.#property(this.root, '_NET_CLIENT_LIST_STACKING');
    const opened = this.#property(this.root, '_NET_CLIENT_LIST');
    const desktopNow = this.#property(this.root, '_NET_CURRENT_DESKTOP');
    const list = stacked();
    const byAge = opened();
    const current = desktopNow()[0];
    /** @type {boolean|undefined} */
    let hasOnePerMonitor;
    for (const id of (list.length ? list : this.#inTree(byAge)).reverse()) {
      // All questions leave together, so a window costs one round trip.
      const questions = {
        pid: this.#property(id, '_NET_WM_PID'),
        state: this.#property(id, '_NET_WM_STATE'),
        desktop: this.#property(id, '_NET_WM_DESKTOP'),
        shadow: this.#property(id, '_GTK_FRAME_EXTENTS'),
        owner: this.#property(id, 'WM_TRANSIENT_FOR'),
        isViewable: this.#isViewable(id),
        size: this.#size(id),
        corner: this.#corner(id),
      };
      const [pid = 0] = questions.pid();
      const isHidden = questions.state().includes(this.atoms._NET_WM_STATE_HIDDEN);
      const [desktop = EVERY_DESKTOP] = questions.desktop();
      // An app that draws its own shadow counts it as part of its window.
      const [left = 0, right = 0, top = 0, bottom = 0] = questions.shadow();
      const [owner = 0] = questions.owner();
      const isViewable = questions.isViewable();
      const size = questions.size();
      const corner = questions.corner();
      const isHere = desktop === EVERY_DESKTOP || current === undefined || desktop === current
        || (isViewable && (hasOnePerMonitor ??= DESKTOP_PER_MONITOR.has(this.#windowManager())));
      /** @type {Rect|null} */
      const rect = size && corner && {
        x: corner.x + left,
        y: corner.y + top,
        width: size.width - left - right,
        height: size.height - top - bottom,
      };
      // Some window managers hide a window by moving it out of the screen, to the left or the top.
      const isOnScreen = rect && rect.width > 0 && rect.height > 0 && rect.x + rect.width > 0 && rect.y + rect.height > 0;
      yield { id, pid, isShown: !isHidden && isHere, isDialog: owner !== 0 && owner !== this.root, rect: isOnScreen ? rect : null };
    }
  }

  /** The window manager's name in small letters, empty when it does not say. */
  #windowManager() {
    const [window] = this.#property(this.root, '_NET_SUPPORTING_WM_CHECK')();
    return window ? this.#text(window, '_NET_WM_NAME').toLowerCase() : '';
  }

  /** From the back to the front, for a window manager that lists its windows only by age. The tree has them in their real order
   * unless they are inside frames. @param {number[]} windows */
  #inTree(windows) {
    if (!windows.length) return windows;
    const { lib, connection, root } = this;
    const all = this.#take(lib.treeReply(connection, lib.tree(connection, root), null), (reply) => {
      const length = lib.read(reply, 16, 'uint16_t');
      return length ? lib.readNumbers(reply, 32, length) : [];
    }) ?? [];
    const listed = new Set(windows);
    const inOrder = all.filter((id) => listed.has(id));
    return inOrder.length ? inOrder : windows;
  }

  /** @returns {boolean|null} */
  isLeftDown() {
    const { lib, connection, root } = this;
    return this.#take(lib.pointerReply(connection, lib.pointer(connection, root), null), (reply) => (lib.read(reply, 24, 'uint16_t') & LEFT_BUTTON) !== 0);
  }

  /** Asks the window manager to give a window the keyboard. @param {number} window */
  activate(window) {
    const event = new DataView(new ArrayBuffer(32));
    const isLittle = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    event.setUint8(0, CLIENT_MESSAGE);
    event.setUint8(1, 32);
    event.setUint32(4, window, isLittle);
    event.setUint32(8, this.atoms._NET_ACTIVE_WINDOW, isLittle);
    // 2: asked for by the person at the computer, so the window manager does not hold it back.
    event.setUint32(12, 2, isLittle);
    this.lib.send(this.connection, 0, this.root, TO_WINDOW_MANAGER, new Uint8Array(event.buffer));
    this.lib.flush(this.connection);
  }

  /** @param {number} window @param {string} name @returns {() => number[]} the 32-bit numbers in it, none when it is not set */
  #property(window, name) {
    const { lib, connection } = this;
    const cookie = lib.property(connection, 0, window, this.atoms[name], ANY_TYPE, 0, 4096);
    return () => this.#take(lib.propertyReply(connection, cookie, null), (reply) => {
      const format = lib.read(reply, 1, 'uint8_t');
      const length = lib.read(reply, 16, 'uint32_t');
      return format === 32 && length > 0 ? lib.readNumbers(reply, 32, length) : [];
    }) ?? [];
  }

  /** @param {number} window @param {string} name */
  #text(window, name) {
    const { lib, connection } = this;
    return this.#take(lib.propertyReply(connection, lib.property(connection, 0, window, this.atoms[name], ANY_TYPE, 0, 64), null), (reply) => {
      const length = lib.read(reply, 16, 'uint32_t');
      return lib.read(reply, 1, 'uint8_t') === 8 && length ? lib.readText(reply, 32, length) : '';
    }) ?? '';
  }

  /** Mapped, and everything around it too. @param {number} window */
  #isViewable(window) {
    const { lib, connection } = this;
    const cookie = lib.attributes(connection, window);
    return () => this.#take(lib.attributesReply(connection, cookie, null), (reply) => lib.read(reply, 26, 'uint8_t') === VIEWABLE) ?? false;
  }

  /** @param {number} window */
  #size(window) {
    const { lib, connection } = this;
    const cookie = lib.geometry(connection, window);
    return () => this.#take(lib.geometryReply(connection, cookie, null), (reply) => ({
      width: lib.read(reply, 16, 'uint16_t'),
      height: lib.read(reply, 18, 'uint16_t'),
    }));
  }

  /** Where a window's top left corner is on the screen: its own position is inside the frame. @param {number} window */
  #corner(window) {
    const { lib, connection } = this;
    const cookie = lib.translate(connection, window, this.root, 0, 0);
    return () => this.#take(lib.translateReply(connection, cookie, null), (reply) => ({
      x: lib.read(reply, 12, 'int16_t'),
      y: lib.read(reply, 14, 'int16_t'),
    }));
  }

  /** Reads a reply and frees it. There is none when the window is gone. @template T @param {unknown} reply @param {(reply: unknown) => T} read */
  #take(reply, read) {
    if (!reply) return null;
    try {
      return read(reply);
    } finally {
      this.lib.free(reply);
    }
  }
}

/** @param {string} proc @param {number|string} pid */
function exeIn(proc, pid) {
  try {
    // An update replaces the file of a running program.
    return fs.readlinkSync(path.join(proc, String(pid), 'exe')).replace(/ \(deleted\)$/, '');
  } catch {
    return '';
  }
}

/**
 * GNOME's screen reader is called orca too, so that name counts only next to an Electron app. An AppImage runs from
 * `/tmp/.mount_*` with the same names inside.
 * @param {string} exe
 */
export function isOrca(exe) {
  const name = path.posix.basename(exe);
  if (name === 'orca-ide') return true;
  return (name === 'orca' || name === 'Orca') && fs.existsSync(path.join(path.dirname(exe), 'resources', 'app.asar'));
}

/**
 * Orca's main process. The same program also runs its helpers (`--type=…`) and, as plain Node, scripts that outlive it.
 * @param {string} proc
 * @returns {OrcaProcess|null}
 */
export function orcaIn(proc) {
  for (const pid of fs.readdirSync(proc)) {
    if (!/^\d+$/.test(pid)) continue;
    const exe = exeIn(proc, pid);
    if (isOrca(exe) && isMain(path.join(proc, pid, 'cmdline'))) return { pid: Number(pid), exe };
  }
  return null;
}

/** @param {string} cmdline */
function isMain(cmdline) {
  try {
    const command = fs.readFileSync(cmdline, 'utf8');
    // Orca starts scripts with its own program too, and one of them stays when Orca is closed.
    return !/[\0 ]--type=/.test(command) && !/\.[cm]?js(\0|$)/.test(command);
  } catch {
    return false;
  }
}

/**
 * True when every connected display is switched off. The kernel knows this under X11 and Wayland alike, except of a card with
 * NVIDIA's own driver under X11: that one does not switch its displays through the kernel, where they seem to be off all the time.
 * @param {string} drm @param {boolean} isX11
 */
export function isAsleep(drm, isX11) {
  /** @param {string} output @param {string} name */
  const read = (output, name) => {
    try {
      return fs.readFileSync(path.join(drm, output, name), 'utf8').trim();
    } catch {
      return '';
    }
  };
  /** @param {string} output such as `card0-DP-1` */
  const isUnknown = (output) => {
    try {
      return isX11 && path.basename(fs.readlinkSync(path.join(drm, output.split('-')[0], 'device', 'driver'))) === 'nvidia';
    } catch {
      return false;
    }
  };
  if (!fs.existsSync(drm)) return false;
  const states = fs.readdirSync(drm).filter((output) => read(output, 'status') === 'connected' && !isUnknown(output))
    .map((output) => read(output, 'dpms'));
  return states.length > 0 && states.every((state) => state === 'Off');
}
