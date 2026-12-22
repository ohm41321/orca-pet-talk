// Tells which files below a folder were written to.

import fs from 'node:fs';
import path from 'node:path';

/** How long a file may have been waiting when its folder is found late. Older news is no news. */
const RECENT_MS = 120_000;
/** A program may still have a file open that it wrote to this long ago. */
const IN_USE_MS = 14 * 24 * 3600_000;

export class TreeWatcher {
  #root;
  #depth;
  #suffix;
  #changed;
  #staysOpen;
  #checkEveryMs;
  #settleMs;
  #isRecursive;
  /** @type {Map<string, fs.FSWatcher>} */
  #watchers = new Map();
  /** @type {Map<string, NodeJS.Timeout>} */
  #settling = new Map();
  /** How long the files were that may still be open. @type {Map<string, number>} */
  #sizes = new Map();
  /** @type {NodeJS.Timeout|undefined} */
  #timer;
  /** Which folder is being watched: a new one with the same name is another folder. */
  #identity = '';
  #hasComplained = false;

  /**
   * @param {string} root may appear later, or go away and come back
   * @param {object} options
   * @param {number} options.depth how many folders lie between the root and the files; anything deeper is left out
   * @param {string} options.suffix of the files that count
   * @param {(file: string) => void} options.changed called once for all writes to a file within `settleMs`
   * @param {boolean} [options.staysOpen] the files are written by a program that keeps them open. macOS and Windows tell
   *    about such a file only when it is closed, so its size is looked at too.
   * @param {number} [options.checkEveryMs]
   * @param {number} [options.settleMs]
   * @param {boolean} [options.isRecursive] one watch for everything, or one for each folder. On Linux Node's recursive mode
   *    watches every single file, and the number of watches is limited.
   */
  constructor(root, {
    depth, suffix, changed, staysOpen = false, checkEveryMs = 2000, settleMs = 250, isRecursive = process.platform !== 'linux',
  }) {
    this.#root = root;
    this.#depth = depth;
    this.#suffix = suffix;
    this.#changed = changed;
    this.#staysOpen = staysOpen && process.platform !== 'linux';
    this.#checkEveryMs = checkEveryMs;
    this.#settleMs = settleMs;
    this.#isRecursive = isRecursive;
  }

  start() {
    this.#check(false);
    this.#timer = setInterval(() => this.#check(true), this.#checkEveryMs);
  }

  stop() {
    clearInterval(this.#timer);
    this.#forget(this.#root);
    for (const timer of this.#settling.values()) clearTimeout(timer);
    this.#settling.clear();
  }

  /** @param {boolean} isLate whether files may have been written before the root was found */
  #check(isLate) {
    const identity = identityOf(this.#root);
    if (identity !== this.#identity) {
      this.#forget(this.#root);
      this.#identity = identity;
      this.#sizes.clear();
      if (identity) this.#watch(this.#root, 0);
      if (isLate) this.#catchUp(this.#root, 0);
      if (this.#staysOpen) for (const file of this.#filesIn(this.#root, 0, IN_USE_MS)) this.#sizes.set(file, sizeOf(file));
    }
    for (const [file, size] of this.#sizes) {
      const now = sizeOf(file);
      if (now < 0) this.#sizes.delete(file);
      else if (now !== size) this.#touch(file);
    }
  }

  /** @param {string} folder @param {number} level */
  #watch(folder, level) {
    try {
      const watcher = fs.watch(folder, { recursive: this.#isRecursive }, (event, name) => {
        if (name) this.#seen(path.join(folder, name), level, event);
      });
      // Windows reports a removed folder this way.
      watcher.on('error', () => this.#forget(folder));
      this.#watchers.set(folder, watcher);
      if (this.#isRecursive || level === this.#depth) return;
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (entry.isDirectory()) this.#watch(path.join(folder, entry.name), level + 1);
      }
    } catch (error) {
      // The folder went away again, or the system has no watches left.
      this.#forget(folder);
      if (this.#hasComplained || /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return;
      this.#hasComplained = true;
      console.error(`${folder} cannot be watched:`, error);
    }
  }

  /** @param {string} file @param {number} level @param {string} event */
  #seen(file, level, event) {
    if (!this.#isRecursive && event === 'rename') {
      // Linux reports a removed root under its own name. The next one can have the same inode, so it would not be noticed.
      if (level === 0 && file === path.join(this.#root, path.basename(this.#root))) this.#forget(this.#root);
      // A folder that was made, moved or removed. One with the name of an old one needs a new watch.
      this.#forget(file);
      if (level < this.#depth && isFolder(file)) {
        this.#watch(file, level + 1);
        return this.#catchUp(file, level + 1);
      }
    }
    this.#touch(file);
  }

  /** Files can be written before their folder is watched. @param {string} folder @param {number} level */
  #catchUp(folder, level) {
    for (const file of this.#filesIn(folder, level, RECENT_MS)) this.#touch(file);
  }

  /**
   * @param {string} folder
   * @param {number} level
   * @param {number} withinMs leaves out files that nobody wrote to for longer
   * @returns {Generator<string>}
   */
  * #filesIn(folder, level, withinMs) {
    for (const entry of entriesOf(folder)) {
      const entryPath = path.join(folder, entry.name);
      if (!entry.isDirectory()) {
        if (entry.name.endsWith(this.#suffix) && Date.now() - writtenAt(entryPath) < withinMs) yield entryPath;
      } else if (level < this.#depth) yield* this.#filesIn(entryPath, level + 1, withinMs);
    }
  }

  /** @param {string} file */
  #touch(file) {
    if (!file.endsWith(this.#suffix) || this.#settling.has(file)) return;
    if (path.relative(this.#root, file).split(path.sep).length > this.#depth + 1) return;
    this.#settling.set(file, setTimeout(() => {
      this.#settling.delete(file);
      if (this.#staysOpen) this.#sizes.set(file, sizeOf(file));
      this.#changed(file);
    }, this.#settleMs));
  }

  /** Stops watching a folder and everything below it. @param {string} folder */
  #forget(folder) {
    for (const [watched, watcher] of this.#watchers) {
      if (watched !== folder && !watched.startsWith(folder + path.sep)) continue;
      watcher.close();
      this.#watchers.delete(watched);
    }
    if (folder === this.#root) this.#identity = '';
  }
}

/** @param {string} folder */
function identityOf(folder) {
  const info = fs.statSync(folder, { throwIfNoEntry: false });
  return info ? `${info.dev}:${info.ino}` : '';
}

/** @param {string} folder */
function entriesOf(folder) {
  try {
    return fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** @param {string} file */
function isFolder(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** @param {string} file */
function writtenAt(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
}

/** @param {string} file -1 when it is gone */
function sizeOf(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.size ?? -1;
}
