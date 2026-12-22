// The name a person knows a folder by.

import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

/**
 * - `name` is the repository's name, or empty when the folder says nothing useful.
 * - `worktree` is the worktree's own name when the folder is in one.
 * @typedef {{ name: string, worktree: string|null, label: string }} Project
 */

/** @typedef {import('node:path').PlatformPath} PlatformPath */

/**
 * Agents move into subfolders, worktrees and scratch folders. The repository's name comes from git, and a worktree's `.git`
 * file names the repository it belongs to.
 * @param {string} folder
 * @param {string} home
 * @param {{ path?: PlatformPath, readGit?: (file: string) => string|null }} system for tests of another system's paths
 * @returns {Project}
 */
export function projectOf(folder, home = os.homedir(), { path = nodePath, readGit = readGitEntry } = {}) {
  for (let at = path.resolve(folder); at !== path.dirname(at) && !isSameFolder(at, home, path); at = path.dirname(at)) {
    const git = readGit(path.join(at, '.git'));
    if (git === null) continue;
    // Git writes forward slashes on Windows too. Newer versions can write the path relative to the worktree.
    const repository = /^(?:gitdir: )?(.*?)[\\/]\.git[\\/]worktrees[\\/]/.exec(git)?.[1];
    return repository === undefined
      ? project(path.basename(at))
      : project(path.basename(path.resolve(at, `${repository}/`)), path.basename(at));
  }
  const last = path.basename(folder);
  const isId = /^[0-9a-f-]{16,}$/i.test(last);
  return project(isId || isSameFolder(folder, home, path) ? '' : last);
}

/** @param {string} a @param {string} b */
export function isSameFolder(a, b, path = nodePath) {
  return folderKey(a, path) === folderKey(b, path);
}

/**
 * Whether two agents are at work in the same place. A shell may have moved into a subfolder of the session's folder, or the
 * other way round.
 * @param {string} a
 * @param {string} b
 */
export function sameWork(a, b, path = nodePath) {
  const [one, other] = [folderKey(a, path), folderKey(b, path)];
  return one === other || one.startsWith(other + path.sep) || other.startsWith(one + path.sep);
}

/**
 * Windows takes `C:\Code` and `c:/code/` for the same folder. A name with accents can be spelled in two ways.
 * @param {string} folder
 * @param {PlatformPath} path
 */
function folderKey(folder, path) {
  const full = path.resolve(folder).normalize();
  return path.sep === '\\' ? full.toLowerCase() : full;
}

/** @param {string} name @param {string|null} worktree @returns {Project} */
function project(name, worktree = null) {
  return { name, worktree, label: worktree === null ? name : `${name} · ${worktree}` };
}

/**
 * What a `.git` file says, empty for a real `.git` folder, null when there is neither.
 * @param {string} file
 */
function readGitEntry(file) {
  try {
    if (fs.statSync(file).isDirectory()) return '';
  } catch {
    return null;
  }
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
