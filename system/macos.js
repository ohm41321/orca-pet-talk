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
/** kCGModalPanelWindowLevel. Picture-in-picture, palettes and dialogs float on the layers up to here. Above them are the Dock, menus
 * and tools that draw over everything. */
const HIGHEST_FLOATING = 8;
const MOST_DISPLAYS = 16;
const DOUBLE = 13; // kCFNumberDoubleType
/** How much of a display's width and height a floating window has to fill to be taken for a clear one. The menu bar and the Dock take
 * the rest. */
const EVERYWHERE = 0.8;
/** A sliding window is somewhere else at every look, four times a second. */
const RESTS_MS = 500;

const quartz = native('The window list', (koffi) => {
  const graphics = koffi.load(`${FRAMEWORKS}/CoreGraphics.framework/CoreGraphics`);
  const foundation = koffi.load(`${FRAMEWORKS}/CoreFoundation.framework/CoreFoundation`);
  const processes = koffi.load('/usr/lib/libproc.dylib');
  /** @param {string} name of a CFStringRef constant */
  const constant = (name) => koffi.decode(graphics.symbol(name), 'void *');
  const rect = koffi.struct({ x: 'double', y: 'double', width: 'double', height: 'double' });
  return {
    copyWindows: graphics.func('void *CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeToWindow)'),
    rectOf: graphics.func('bool CGRectMakeWithDictionaryRepresentation(void *dictionary, void *rect)'),
    mainDisplay: graphics.func('uint32_t CGMainDisplayID()'),
    displays: graphics.func('int CGGetActiveDisplayList(uint32_t most, void *displays, void *count)'),
    displayBounds: graphics.func('CGDisplayBounds', rect, ['uint32_t']),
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
    alphaKey: constant('kCGWindowAlpha'),
  };
});

/** @typedef {NonNullable<ReturnType<typeof quartz>>} Quartz */

/** @returns {SystemWindows} */
export function macWindows() {
  const orca = lastOrca(pathOf);
  const { exeOf } = orca;
  const slide = new Slide();

  return {
    find() {
      orca.get(); // forgets one that has ended
      const cg = quartz();
      if (!cg) return null;
      const displays = displaysOf(cg);
      const seen = frontOrca(windowsOf(cg, ON_SCREEN), {
        exeOf,
        isOrca,
        page: ({ layer, rect }) => (layer === 0 ? rect() : null),
        bounds: ({ layer, rect, isClear }) => (isClear() ? null : coverOf(layer, rect(), displays)),
      });
      if (!seen) return null;
      const { window, above, pid, exe } = seen;
      orca.found({ pid, exe });
      return slide.isOn(window, displays, performance.now()) ? null : { window, above, pid, exe };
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
 * What a window of another app hides. One that floats over a whole display, or all of it that is free, does so all the time and lets
 * everything through: a tool that draws on the screen, for example.
 * @param {number} layer @param {Rect|null} rect @param {Rect[]} displays
 */
export function coverOf(layer, rect, displays) {
  const isEverywhere = rect !== null && displays.some(({ width, height }) => rect.width >= width * EVERYWHERE && rect.height >= height * EVERYWHERE);
  return layer > 0 && isEverywhere ? null : rect;
}

/** A full-screen window on its way to or from the screen, as when the owner swipes to another space. The bubble would slide along, over
 * to the next display. */
export class Slide {
  #x = NaN;
  #movedAt = 0;

  /** @param {Rect} window @param {Rect[]} displays @param {number} now */
  isOn(window, displays, now) {
    if (window.x !== this.#x) {
      this.#x = window.x;
      this.#movedAt = now;
    }
    // As wide as its display, and down to the bottom of it; at the top there may be a camera. An ordinary window can be like that
    // too and stand beside its display's edge, but it does not go on moving.
    const isSame = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 1;
    const like = displays.filter(({ y, width, height }) => isSame(window.width, width) && isSame(window.y + window.height, y + height));
    return like.length > 0 && !like.some(({ x }) => isSame(window.x, x)) && now - this.#movedAt < RESTS_MS;
  }
}

/** @param {Quartz} cg @returns {Rect[]} */
function displaysOf(cg) {
  const ids = new Uint32Array(MOST_DISPLAYS);
  const count = new Uint32Array(1);
  if (cg.displays(MOST_DISPLAYS, ids, count) !== 0) return [];
  return Array.from(ids.subarray(0, count[0]), (id) => cg.displayBounds(id));
}

/**
 * Windows from the front to the back. Menus, the Dock and the bubble live on higher layers, and are left out.
 * @param {Quartz} cg
 * @param {number} option
 * @returns {Generator<{ pid: number, layer: number, rect: () => Rect|null, isClear: () => boolean }>}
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
      const layer = numberAt(cg.layerKey) ?? -1;
      if (pid === null || (option === ON_SCREEN && (layer < 0 || layer > HIGHEST_FLOATING))) continue;
      yield {
        pid,
        layer,
        rect() {
          const bounds = cg.get(info, cg.boundsKey);
          if (!bounds || !cg.rectOf(bounds, corners)) return null;
          const [x, y, width, height] = corners;
          return { x, y, width, height };
        },
        isClear() {
          const value = cg.get(info, cg.alphaKey);
          return Boolean(value) && cg.number(value, DOUBLE, corners) && corners[0] === 0;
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
