// Orca's window on Windows. Everything here is in physical pixels until `toDip`.

import { frontOrca, lastOrca } from './front-orca.js';
import { native } from './native.js';

/** @import { Rect } from '../core/placement.js' */
/** @import { SystemWindows } from './orca-window.js' */

const GWL_EXSTYLE = -20;
/**
 * WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW and WS_EX_NOACTIVATE: screen recorders, game overlays and the like keep such windows
 * over the whole screen, and nobody sees them.
 */
const OVERLAY = 0x20 | 0x80 | 0x0800_0000;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SM_SWAPBUTTON = 23;
const VK_LBUTTON = 1;
const VK_RBUTTON = 2;

const win32 = native('The window list', (koffi) => {
  const user = koffi.load('user32.dll');
  const compositor = koffi.load('dwmapi.dll');
  const kernel = koffi.load('kernel32.dll');
  // BOOL is a 32-bit number, not a C bool. RECT and POINT are plain rows of 32-bit numbers, so typed arrays hold them.
  const eachWindow = koffi.proto('int __stdcall OrcaPetEachWindow(void *window, intptr_t data)');
  return {
    enumWindows: user.func('__stdcall', 'EnumWindows', 'int', [koffi.pointer(eachWindow), 'intptr_t']),
    isVisible: user.func('int __stdcall IsWindowVisible(void *window)'),
    isMinimised: user.func('int __stdcall IsIconic(void *window)'),
    styleOf: user.func('int32_t __stdcall GetWindowLongW(void *window, int index)'),
    processOf: user.func('uint32_t __stdcall GetWindowThreadProcessId(void *window, void *pid)'),
    clientRect: user.func('int __stdcall GetClientRect(void *window, void *rect)'),
    toScreen: user.func('int __stdcall ClientToScreen(void *window, void *point)'),
    toFront: user.func('int __stdcall SetForegroundWindow(void *window)'),
    keyState: user.func('int16_t __stdcall GetAsyncKeyState(int key)'),
    metric: user.func('int __stdcall GetSystemMetrics(int index)'),
    attribute: compositor.func('int32_t __stdcall DwmGetWindowAttribute(void *window, uint32_t attribute, void *value, uint32_t size)'),
    openProcess: kernel.func('void * __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)'),
    imageName: kernel.func('int __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, void *name, void *size)'),
    close: kernel.func('int __stdcall CloseHandle(void *handle)'),
  };
});

/** @typedef {NonNullable<ReturnType<typeof win32>>} Win32 */

/**
 * @param {(rect: Rect) => Rect} toDip
 * @returns {SystemWindows}
 */
export function windowsWindows(toDip) {
  /** @type {unknown} */
  let handle = null;
  const orca = lastOrca(pathOf);
  const { exeOf } = orca;

  function find() {
    orca.get(); // forgets one that has ended
    const api = win32();
    const seen = api && frontOrca(shownWindows(api), {
      exeOf,
      isOrca,
      // Orca draws its own title bar, so its page is the whole client area; the frame around it is not.
      page: (window) => scaled(clientArea(api, window.handle)),
      bounds: (window) => (isOverlay(api, window.handle) ? null : scaled(frameOf(api, window.handle))),
    });
    if (!seen) return null;
    const { window, above, pid, exe, found } = seen;
    orca.found({ pid, exe });
    handle = found.handle;
    return { window, above, pid, exe };
  }

  /** @param {Rect|null} rect */
  const scaled = (rect) => rect && toDip(rect);

  return {
    find,
    canSee: () => win32() !== null,
    running() {
      const last = orca.get();
      if (last) return last;
      const api = win32();
      // Orca also runs helpers without a window, some of them after it was closed. Hidden in the tray it keeps its window.
      for (const window of api ? allWindows(api) : []) {
        const pid = pidOf(/** @type {Win32} */ (api), window);
        const exe = exeOf(pid);
        if (isOrca(exe)) return orca.found({ pid, exe });
      }
      return null;
    },
    programOf: pathOf,
    isOrca,
    // Windows tells this only to programs that wait for its messages.
    isDisplayAsleep: () => false,
    focus() {
      if (find()) win32()?.toFront(handle);
    },
  };
}

/** The button that clicks. Windows asks for the one on the left of the mouse, which is the other one for a left hand. */
export function leftKey() {
  const api = win32();
  if (!api) return null;
  const state = api.keyState(api.metric(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON);
  // Another program that asks can take `wasPressed` away, so it is only a help.
  return { isDown: (state & 0x8000) !== 0, wasPressed: (state & 1) !== 0 };
}

/**
 * Orca also runs a copy of itself from its data folder, for work in the background. That one stays when Orca is closed, and Orca's
 * command is not to be looked up next to it.
 * @param {string} exe
 */
export function isOrca(exe) {
  return /\\Orca\.exe$/i.test(exe) && !/\\daemon-host-profiles\\/i.test(exe);
}

/** @param {Win32} api @returns {unknown[]} the handles of all windows, from the front to the back */
function allWindows(api) {
  /** @type {unknown[]} */
  const handles = [];
  api.enumWindows((/** @type {unknown} */ window) => {
    handles.push(window);
    return 1;
  }, 0);
  return handles;
}

/** @param {Win32} api */
function* shownWindows(api) {
  for (const handle of allWindows(api)) {
    if (api.isVisible(handle) && !api.isMinimised(handle) && !isCloaked(api, handle)) yield { handle, pid: pidOf(api, handle) };
  }
}

/** A window on another virtual desktop and a suspended store app are "visible" too. @param {Win32} api @param {unknown} handle */
function isCloaked(api, handle) {
  const value = new Uint32Array(1);
  return api.attribute(handle, DWMWA_CLOAKED, value, value.byteLength) === 0 && value[0] !== 0;
}

/** @param {Win32} api @param {unknown} handle */
function isOverlay(api, handle) {
  return (api.styleOf(handle, GWL_EXSTYLE) & OVERLAY) !== 0;
}

/** @param {Win32} api @param {unknown} handle */
function pidOf(api, handle) {
  const pid = new Uint32Array(1);
  api.processOf(handle, pid);
  return pid[0];
}

/** @param {Win32} api @param {unknown} handle @returns {Rect|null} */
function clientArea(api, handle) {
  const rect = new Int32Array(4);
  const corner = new Int32Array(2);
  if (!api.clientRect(handle, rect) || !api.toScreen(handle, corner)) return null;
  // The client rectangle starts at 0,0; its right and bottom are its size.
  return sized(corner[0], corner[1], rect[2], rect[3]);
}

/** What is drawn of a window; its own rectangle includes an invisible border. @param {Win32} api @param {unknown} handle */
function frameOf(api, handle) {
  const rect = new Int32Array(4);
  if (api.attribute(handle, DWMWA_EXTENDED_FRAME_BOUNDS, rect, rect.byteLength) !== 0) return null;
  const [left, top, right, bottom] = rect;
  return sized(left, top, right - left, bottom - top);
}

/** @param {number} x @param {number} y @param {number} width @param {number} height @returns {Rect|null} */
function sized(x, y, width, height) {
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** @param {number} pid */
function pathOf(pid) {
  const api = win32();
  const process = api?.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (!api || !process) return '';
  try {
    const name = new Uint16Array(4096);
    const size = new Uint32Array([name.length]);
    return api.imageName(process, 0, name, size) ? Buffer.from(name.buffer, 0, size[0] * 2).toString('utf16le') : '';
  } finally {
    api.close(process);
  }
}
