// Orca's window on macOS. Bounds and process ids need no screen-recording permission; window titles would, so none is read.

import { frontOrca, lastOrca } from './front-orca.js';
import { native } from './native.js';

/** @import { Rect } from '../core/placement.js' */
/** @import { SystemWindows } from './orca-window.js' */

const FRAMEWORKS = '/System/Library/Frameworks';

// CGWindowListOption
const ALL_WINDOWS = 0;
const ON_SCREEN = 1 | 16; // kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements

const SINT32 = 3; // kCFNumberSInt32Type
const MAX_PATH = 4096; // PROC_PIDPATHINFO_MAXSIZE

const quartz = native('The window list', (koffi) => {
  const graphics = koffi.load(`${FRAMEWORKS}/CoreGraphics.framework/CoreGraphics`);
  const foundation = koffi.load(`${FRAMEWORKS}/CoreFoundation.framework/CoreFoundation`);
  const processes = koffi.load('/usr/lib/libproc.dylib');
  /** @param {string} name of a CFStringRef constant */
  const constant = (name) => koffi.decode(graphics.symbol(name), 'void *');
  return {
    copyWindows: graphics.func('void *CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeToWindow)'),
    rectOf: graphics.func('bool CGRectMakeWithDictionaryRepresentation(void *dictionary, void *rect)'),
    mainDisplay: graphics.func('uint32_t CGMainDisplayID()'),
    isAsleep: graphics.func('uint32_t CGDisplayIsAsleep(uint32_t display)'),
    count: foundation.func('long CFArrayGetCount(void *array)'),
    at: foundation.func('void *CFArrayGetValueAtIndex(void *array, long index)'),
    get: foundation.func('void *CFDictionaryGetValue(void *dictionary, void *key)'),
    number: foundation.func('bool CFNumberGetValue(void *number, long type, void *value)'),
    release: foundation.func('void CFRelease(void *object)'),
    pidPath: processes.func('int proc_pidpath(int pid, void *buffer, uint32_t size)'),
    layerKey: constant('kCGWindowLayer'),
    pidKey: constant('kCGWindowOwnerPID'),
    boundsKey: constant('kCGWindowBounds'),
  };
});

/** @typedef {NonNullable<ReturnType<typeof quartz>>} Quartz */

/** @returns {SystemWindows} */
export function macWindows() {
  const orca = lastOrca(pathOf);
  const { exeOf } = orca;

  return {
    find() {
      orca.get(); // forgets one that has ended
      const cg = quartz();
      const seen = cg && frontOrca(windowsOf(cg, ON_SCREEN), { exeOf, isOrca, page: ({ rect }) => rect(), bounds: ({ rect }) => rect() });
      if (!seen) return null;
      const { window, above, pid, exe } = seen;
      orca.found({ pid, exe });
      return { window, above, pid, exe };
    },
    canSee: () => quartz() !== null,
    running() {
      const last = orca.get();
      if (last) return last;
      const cg = quartz();
      // Orca also runs helpers without a window, some of them after it was closed.
      for (const { pid } of cg ? windowsOf(cg, ALL_WINDOWS) : []) {
        const exe = exeOf(pid);
        if (isOrca(exe)) return orca.found({ pid, exe });
      }
      return null;
    },
    programOf: pathOf,
    isOrca,
    isDisplayAsleep() {
      const cg = quartz();
      return cg !== null && cg.isAsleep(cg.mainDisplay()) !== 0;
    },
    // The bubble's panel takes the keyboard without making its app the active one, so Orca never lost it.
    focus() {},
  };
}

/** @param {string} exe */
function isOrca(exe) {
  return exe.endsWith('/Orca.app/Contents/MacOS/Orca');
}

/**
 * Windows from the front to the back. Menus, the Dock and the bubble live on other layers.
 * @param {Quartz} cg
 * @param {number} option
 * @returns {Generator<{ pid: number, rect: () => Rect|null }>}
 */
function* windowsOf(cg, option) {
  const list = cg.copyWindows(option, 0);
  if (!list) return;
  const number = new Int32Array(1);
  const corners = new Float64Array(4);
  try {
    const count = Number(cg.count(list));
    for (let index = 0; index < count; index++) {
      const info = cg.at(list, index);
      /** @param {unknown} key */
      const numberAt = (key) => {
        const value = cg.get(info, key);
        return value && cg.number(value, SINT32, number) ? number[0] : null;
      };
      const pid = numberAt(cg.pidKey);
      if (pid === null || (option === ON_SCREEN && numberAt(cg.layerKey) !== 0)) continue;
      yield {
        pid,
        rect() {
          const bounds = cg.get(info, cg.boundsKey);
          if (!bounds || !cg.rectOf(bounds, corners)) return null;
          const [x, y, width, height] = corners;
          return { x, y, width, height };
        },
      };
    }
  } finally {
    cg.release(list);
  }
}

const buffer = Buffer.alloc(MAX_PATH);

/** @param {number} pid */
function pathOf(pid) {
  const length = quartz()?.pidPath(pid, buffer, buffer.length) ?? 0;
  return length > 0 ? buffer.toString('utf8', 0, length) : '';
}
