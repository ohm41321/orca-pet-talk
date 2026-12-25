// Picks Orca's window out of a list of windows, the same way on every system.

/** @import { Rect } from '../core/placement.js' */
/** @import { OrcaProcess, OrcaWindow } from './orca-window.js' */

/** Orca's other windows are smaller: a menu, or the title bar strip of a full-screen window on macOS. */
const MIN_HEIGHT = 300;

/** Process ids are given out again, so what is known about them is thrown away now and then. */
const KEEP_MS = 60_000;

/**
 * @template {{ pid: number }} W
 * @param {Iterable<W>} windows from the front to the back; read no further than Orca's
 * @param {{ exeOf: (pid: number) => string, isOrca: (exe: string) => boolean, page: (window: W) => Rect|null,
 *    bounds: (window: W) => Rect|null }} system `page` is the area of Orca's page, `bounds` what another window covers
 * @returns {(OrcaWindow & { found: W })|null}
 */
export function frontOrca(windows, { exeOf, isOrca, page, bounds }) {
  /** @type {Rect[]} */
  const above = [];
  for (const found of windows) {
    const exe = exeOf(found.pid);
    if (isOrca(exe)) {
      const window = page(found);
      if (window && window.height > MIN_HEIGHT) return { window, above, pid: found.pid, exe, found };
    } else if (found.pid !== process.pid) {
      const rect = bounds(found);
      if (rect) above.push(rect);
    }
  }
  return null;
}

/**
 * Asks once per process which program it runs, until `forget`.
 * @param {(pid: number) => string} lookup
 * @returns {((pid: number) => string) & { forget(): void }}
 */
export function remember(lookup, keepMs = KEEP_MS) {
  /** @type {Map<number, string>} */
  const known = new Map();
  let since = 0;
  const programOf = (/** @type {number} */ pid) => {
    const now = performance.now();
    if (now - since > keepMs) {
      known.clear();
      since = now;
    }
    let exe = known.get(pid);
    if (exe === undefined) known.set(pid, (exe = lookup(pid)));
    return exe;
  };
  return Object.assign(programOf, { forget: () => known.clear() });
}

/**
 * The Orca that was found last. Once it has ended, everything known about processes goes with it: after an update Orca comes back
 * with another number, which may have been asked about while it was just starting, and its old one may belong to another program.
 * @param {(pid: number) => string} lookup
 */
export function lastOrca(lookup) {
  const exeOf = remember(lookup);
  /** @type {OrcaProcess|null} */
  let orca = null;
  return {
    exeOf,
    /** @param {OrcaProcess} process */
    found: ({ pid, exe }) => (orca = { pid, exe }),
    /** @returns {OrcaProcess|null} null when it has ended, or was never found */
    get() {
      if (orca && lookup(orca.pid) !== orca.exe) {
        orca = null;
        exeOf.forget();
      }
      return orca;
    },
  };
}
