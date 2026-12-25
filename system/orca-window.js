// Orca's window on the screen and what lies in front of it.

import { linuxWindows } from './linux.js';
import { macWindows } from './macos.js';
import { windowsWindows } from './windows.js';

/** @import { Rect } from '../core/placement.js' */

/**
 * `window` is the page's area, without a title bar that is not part of the page. `above` are other apps' windows in front.
 * @typedef {{ window: Rect, above: Rect[], pid: number, exe: string }} OrcaWindow
 */

/** @typedef {{ pid: number, exe: string }} OrcaProcess */

/**
 * - `find` is null when Orca is not running, minimised or on another desktop.
 * - `canSee` is false where nobody may look at windows, as on Wayland. Read it after `find`.
 * - `running` works even then.
 * - `strangerAt` is the program a process runs when it is called like Orca and yet is none this app knows. Otherwise empty.
 * - `focus` hands the keyboard back to Orca.
 * @typedef {{ find(): OrcaWindow|null, readonly canSee: boolean, running(): OrcaProcess|null, strangerAt(pid: number): string,
 *    isDisplayAsleep(): boolean, focus(): void }} OrcaWindows
 */

/** What a system file provides. Anything in it may throw.
 * @typedef {{ find(): OrcaWindow|null, canSee(): boolean, running(): OrcaProcess|null, programOf(pid: number): string,
 *    isOrca(exe: string): boolean, isDisplayAsleep(): boolean, focus(): void }} SystemWindows */

/** @type {Partial<Record<NodeJS.Platform, (toDip: (rect: Rect) => Rect) => SystemWindows>>} */
const SYSTEMS = { darwin: macWindows, win32: windowsWindows, linux: linuxWindows };

/**
 * @param {{ toDip?: (rect: Rect) => Rect }} [options] `toDip` turns physical pixels into Electron's; Windows and X11 need it
 * @returns {OrcaWindows}
 */
export function createOrcaWindows({ toDip = (rect) => rect } = {}) {
  const system = SYSTEMS[process.platform]?.(toDip);
  let hasFailed = false;

  /** @template T @param {(system: SystemWindows) => T} ask @param {T} otherwise @returns {T} */
  function attempt(ask, otherwise) {
    try {
      return system ? ask(system) : otherwise;
    } catch (error) {
      // Asked four times a second: one line in the log is enough.
      if (!hasFailed) console.error('Orca\'s window cannot be read:', error);
      hasFailed = true;
      return otherwise;
    }
  }

  return {
    find: () => attempt((windows) => windows.find(), null),
    get canSee() {
      return attempt((windows) => windows.canSee(), false);
    },
    running: () => attempt((windows) => windows.running(), null),
    strangerAt: (pid) => attempt((windows) => {
      const exe = windows.programOf(pid);
      return /orca[^\\/]*$/i.test(exe) && !windows.isOrca(exe) ? exe : '';
    }, ''),
    isDisplayAsleep: () => attempt((windows) => windows.isDisplayAsleep(), false),
    focus: () => attempt((windows) => windows.focus(), undefined),
  };
}
