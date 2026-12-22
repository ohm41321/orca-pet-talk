// Reads what was added to files that only grow.

import fs from 'node:fs';

/** A session first seen now may be months long; its latest lines are enough, and old ones are dropped by their time. */
const TAIL = 256 * 1024;
const LINE_FEED = 10;

export class GrowingFiles {
  /** How far each file has been read, always up to the end of a line. @type {Map<string, number>} */
  #offsets = new Map();

  /**
   * The complete lines added since the last call.
   * @param {string} path
   * @returns {string[]}
   */
  newLines(path) {
    const file = fs.openSync(path, 'r');
    try {
      const { size } = fs.fstatSync(file);
      const known = this.#offsets.get(path);
      // A file that got shorter was written anew.
      const start = known !== undefined && known <= size ? known : Math.max(0, size - TAIL);
      const bytes = readAt(file, start, size - start);
      // Cut at a line feed and not at a character, so a letter of several bytes stays whole.
      const end = bytes.lastIndexOf(LINE_FEED);
      this.#offsets.set(path, start + end + 1);
      return end < 0 ? [] : bytes.toString('utf8', 0, end).split('\n');
    } finally {
      fs.closeSync(file);
    }
  }
}

/**
 * The beginning of a file. The last line may be cut short.
 * @param {string} path
 */
export function headOf(path, length = 1 << 20) {
  const file = fs.openSync(path, 'r');
  try {
    return readAt(file, 0, Math.min(length, fs.fstatSync(file).size)).toString('utf8');
  } finally {
    fs.closeSync(file);
  }
}

/** @param {number} file @param {number} start @param {number} length */
function readAt(file, start, length) {
  const bytes = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const count = fs.readSync(file, bytes, filled, length - filled, start + filled);
    if (count === 0) break;
    filled += count;
  }
  return bytes.subarray(0, filled);
}
