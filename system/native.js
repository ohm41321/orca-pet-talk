// Calls into the system's own libraries. They are loaded on first use and only for the system the app runs on, so a
// missing one costs a feature and not the start of the app.

import { createRequire } from 'node:module';

/** @typedef {typeof import('koffi')} Koffi */

/**
 * @template T
 * @param {string} what for the log
 * @param {(koffi: Koffi) => T} load
 * @returns {() => T|null} null for good once a library or a function turned out to be missing
 */
export function native(what, load) {
  /** @type {T|null|undefined} */
  let loaded;
  return () => {
    if (loaded === undefined) {
      loaded = null;
      try {
        loaded = load(createRequire(import.meta.url)('koffi'));
      } catch (error) {
        console.error(`${what} cannot be used:`, error);
      }
    }
    return loaded;
  };
}
