// Changing the owner's own files, CLAUDE.md and AGENTS.md. Text is handled as latin1, one character for each byte, so
// whatever encoding a line is in, it comes back as it was. A file is changed completely or not at all.

import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Something the person who runs the script has to know or do. Shown without a stack trace. */
export class SetupError extends Error {
  name = 'SetupError';
}

/** @param {string} text @returns {string[]} with their line ends */
const linesOf = (text) => text.split(/(?<=\n)/);
/** @param {string} line */
const bare = (line) => line.replace(/^[ \t]+|[ \t\r\n]+$/g, '');
/** @param {string} text */
const lineEndOf = (text) => text.match(/\r?\n/)?.[0] ?? '\n';
/** What is added must start on a line of its own. @param {string} text */
const ended = (text) => (text === '' || text.endsWith('\n') ? text : text + lineEndOf(text));

/** @param {string} text @param {string} line */
export function withLine(text, line) {
  if (linesOf(text).some((each) => bare(each) === line)) return text;
  return ended(text) + line + lineEndOf(text);
}

/** @param {string} text @param {string} line */
export function withoutLine(text, line) {
  return linesOf(text).filter((each) => bare(each) !== line).join('');
}

/** @param {string} id */
const markers = (id) => ({ start: `<!-- ${id}-pet:start -->`, end: `<!-- ${id}-pet:end -->` });

/** Did this project write these rules? The markers alone could be the owner's or another program's. @param {string} text @param {string} id */
export const areOurRules = (text, id) => /^# .+, the pet in Orca\r?$/m.test(text) && text.includes(`${id}-say`);

/** The ids of our pets that have a marked block, whole or damaged. @param {string} text @returns {string[]} */
export function blocksIn(text) {
  const found = text.matchAll(/<!-- ([a-z][a-z0-9-]*)-pet:start -->[ \t]*$|^[ \t]*<!-- ([a-z][a-z0-9-]*)-pet:end -->/gm);
  return [...new Set([...found].map(([, start, end]) => start ?? end))].filter((id) => {
    const block = blockAt(text, id);
    return areOurRules(block === 'damaged' || !block ? text : text.slice(block.from, block.to), id);
  });
}

/**
 * Puts the block where the old one is, or at the end. It adds no blank lines, so none pile up.
 * @param {string} text @param {string} id @param {string} content latin1, like `text`
 */
export function withBlock(text, id, content) {
  const { start, end } = markers(id);
  if (content.includes(start) || content.includes(end)) throw new SetupError(`persona.md must not contain ${start} or ${end}`);
  const old = blockAt(text, id);
  if (old === 'damaged') throw damaged(id);
  if (old && !areOurRules(text.slice(old.from, old.to), id)) throw new SetupError(`the lines between ${start} and ${end} were not made by this installer`);
  const before = old ? text.slice(0, old.from) : ended(text);
  const after = old ? text.slice(old.to) : '';
  const block = `${start}\n${content.replace(/\r\n/g, '\n').trimEnd()}\n${end}\n`;
  return before + block.replaceAll('\n', lineEndOf(text)) + after;
}

/** @param {string} text @param {string} id */
export function withoutBlock(text, id) {
  const old = blockAt(text, id);
  if (!old || !areOurRules(old === 'damaged' ? text : text.slice(old.from, old.to), id)) return text;
  if (old === 'damaged') throw damaged(id);
  return text.slice(0, old.from) + text.slice(old.to);
}

/**
 * Only a start marker line and one end marker line after it are surely ours. Anything else, such as a marker glued to the
 * owner's own words, would mean guessing which lines to delete.
 * @param {string} text @param {string} id @returns {{ from: number, to: number }|'damaged'|null}
 */
function blockAt(text, id) {
  const { start, end } = markers(id);
  const starts = [];
  const ends = [];
  let from = 0;
  for (const line of linesOf(text)) {
    const place = { from, to: from + line.length, whole: bare(line) === start || bare(line) === end };
    if (bare(line).endsWith(start)) starts.push(place);
    if (bare(line).startsWith(end)) ends.push(place);
    from = place.to;
  }
  if (!starts.length && !ends.length) return null;
  const [first] = starts;
  const [last] = ends;
  if (starts.length === 1 && ends.length === 1 && first.whole && last.whole && first.from < last.from) {
    return { from: first.from, to: last.to };
  }
  return 'damaged';
}

/** @param {string} id */
function damaged(id) {
  const { start, end } = markers(id);
  return new SetupError(`the lines ${start} and ${end} must be there once each, in this order, with nothing else on them. `
    + 'Nothing was changed. Take the block out by hand and run this again');
}

/**
 * Would `edit` work? Throws a SetupError that names the file.
 * @param {string} file @param {(text: string) => string} change
 */
export function checkEdit(file, change) {
  const { target, exists, text } = read(file);
  if (changed(file, text, change) === text) return;
  for (const needed of exists ? [target, path.dirname(target)] : [path.dirname(target)]) {
    try {
      fs.accessSync(needed, fs.constants.W_OK);
    } catch {
      throw new SetupError(`${file}: cannot be changed, ${needed} is read-only`);
    }
  }
}

/**
 * A linked file stays a link: the file behind it is replaced. The mode stays too.
 * @param {string} file @param {(text: string) => string} change
 */
export async function edit(file, change) {
  const { target, exists, text } = read(file);
  const now = changed(file, text, change);
  if (now !== text) await replace(target, Buffer.from(now, 'latin1'), exists ? target : null);
}

/** @param {string} file @param {string} text @param {(text: string) => string} change */
function changed(file, text, change) {
  if (/^(\xff\xfe|\xfe\xff)/.test(text)) throw new SetupError(`${file}: is UTF-16. Save it as UTF-8 and run this again`);
  try {
    return change(text);
  } catch (error) {
    throw error instanceof SetupError ? new SetupError(`${file}: ${error.message}`) : error;
  }
}

/** @param {string} file */
function read(file) {
  try {
    const target = fs.realpathSync(file);
    return { target, exists: true, text: fs.readFileSync(target, 'latin1') };
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw new SetupError(`${file}: cannot be read (${codeOf(error)})`);
    if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new SetupError(`${file}: is a link to a file that is not there`);
    return { target: file, exists: false, text: '' };
  }
}

/**
 * Written beside the file and renamed over it, so nobody ever sees half of it.
 * @param {string} file @param {string|Buffer} content
 * @param {string|null} [like] a file whose mode and attributes the new one gets
 * @param {number} [mode]
 */
export async function replace(file, content, like = null, mode = 0o644) {
  const draft = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    if (like) fs.copyFileSync(like, draft);
    fs.writeFileSync(draft, content, { mode, flush: true });
    if (!like) fs.chmodSync(draft, mode); // whatever the umask says
    await rename(draft, file);
  } finally {
    await remove(draft);
  }
}

/**
 * Windows refuses while a virus scanner or an ending program still holds a file, mostly for a moment.
 * @param {string} from @param {string} to
 */
export async function rename(from, to) {
  for (let tries = 1; ; tries += 1) {
    try {
      return fs.renameSync(from, to);
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error)) || process.platform !== 'win32' || tries === 25) throw error;
      await sleep(200);
    }
  }
}

/**
 * For the same reason Windows gets some time to let go. Not `rmSync`: there Node 24.0 to 24.13 leaves everything with a letter like
 * ข or é in its path where it is, and says nothing.
 * @param {string} file or a folder with all that is in it
 */
export function remove(file) {
  return fs.promises.rm(file, { recursive: true, force: true, maxRetries: process.platform === 'win32' ? 10 : 0, retryDelay: 200 });
}

/** @param {unknown} error @returns {string} */
export const codeOf = (error) => String(/** @type {NodeJS.ErrnoException} */ (error)?.code ?? error);
