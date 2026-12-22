import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isSameFolder, projectOf, sameWork } from '../core/project.js';

test('names come from the repository', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-talk-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  /** @param {string} name */
  const folder = (name) => {
    const full = path.join(root, name);
    fs.mkdirSync(full, { recursive: true });
    return full;
  };
  folder('Code/Garden/.git');
  const tree = folder('workspaces/Garden/Roses/beds/north');
  // Git writes forward slashes on every system.
  const repository = `${root.replaceAll('\\', '/')}/Code/Garden`;
  fs.writeFileSync(path.join(root, 'workspaces/Garden/Roses/.git'), `gitdir: ${repository}/.git/worktrees/Roses\n`);
  assert.deepEqual(projectOf(folder('Code/Garden/src')), { name: 'Garden', worktree: null, label: 'Garden' });
  assert.deepEqual(projectOf(tree), { name: 'Garden', worktree: 'Roses', label: 'Garden · Roses' });
  assert.equal(projectOf(folder('Code/no-git')).label, 'no-git');
  assert.equal(projectOf(root, root).label, '');

  fs.writeFileSync(path.join(folder('Code/Garden/trees/Oak'), '.git'), 'gitdir: ../../.git/worktrees/Oak\n');
  assert.equal(projectOf(path.join(root, 'Code/Garden/trees/Oak')).label, 'Garden · Oak', 'git can write relative paths');
  fs.writeFileSync(path.join(folder('Code/Garden/lib/seeds'), '.git'), 'gitdir: ../../.git/modules/seeds\n');
  assert.equal(projectOf(path.join(root, 'Code/Garden/lib/seeds')).label, 'seeds', 'a submodule is a project of its own');
});

test('a folder that says nothing useful has no name', () => {
  assert.equal(projectOf('/x/chat-scratch/0123456789abcdef0123456789abcdef').name, '');
  assert.equal(projectOf('/x/chat-scratch/01234567-89ab-4def-8123-456789abcdef').name, '');
  assert.equal(projectOf('/').name, '');
  assert.equal(projectOf('/x/facade').name, 'facade', 'a short word of a to f is a name');
});

test('the home folder is not a project, even when it is a repository', () => {
  const system = { path: path.posix, readGit: (/** @type {string} */ file) => (file === '/Users/me/.git' ? '' : null) };
  assert.equal(projectOf('/Users/me/notes', '/Users/me', system).name, 'notes');
  assert.equal(projectOf('/Users/me/', '/Users/me', system).name, '');
  assert.equal(projectOf('/Users/me/notes', '/Users/other', system).name, 'me');
});

test('Windows folders', () => {
  /** @type {Record<string, string>} */
  const files = {
    'C:\\Users\\me\\.git': '',
    'C:\\Users\\me\\shop\\.git': '',
    'D:\\trees\\blue\\.git': 'gitdir: C:/Users/me/shop/.git/worktrees/blue\n',
  };
  /** @param {string} folder */
  const at = (folder) => projectOf(folder, 'C:\\Users\\Me', { path: path.win32, readGit: (file) => files[file] ?? null });
  assert.equal(at('C:\\Users\\me\\shop\\src\\api').label, 'shop');
  assert.equal(at('C:/Users/me/shop/src').label, 'shop');
  assert.equal(at('D:\\trees\\blue\\src').label, 'shop · blue');
  assert.equal(at('D:\\other\\thing').label, 'thing');
  assert.equal(at('D:\\').label, '');
  assert.equal(at('D:/').label, '');
  for (const home of ['C:\\Users\\Me', 'c:\\users\\me', 'C:/Users/me/']) assert.equal(at(home).label, '', home);
  assert.equal(at('c:/users/me/notes').label, 'notes', 'the search stops at the home folder');
  assert.equal(at('\\\\server\\share\\plans').label, 'plans');
});

test('a shell in a subfolder is at the same work', () => {
  for (const [a, b] of [['/a', '/a'], ['/a', '/a/src'], ['/a/src', '/a'], ['/a/', '/a/src']]) {
    assert.equal(sameWork(a, b, path.posix), true, `${a} ${b}`);
  }
  for (const [a, b] of [['/a', '/b'], ['/a', '/ab'], ['/a', '/A/src'], ['/', '/a']]) {
    assert.equal(sameWork(a, b, path.posix), false, `${a} ${b}`);
  }
  for (const [a, b] of [['C:\\shop', 'c:/Shop/src'], ['C:/shop/src', 'C:\\shop'], ['C:\\shop\\', 'C:\\shop']]) {
    assert.equal(sameWork(a, b, path.win32), true, `${a} ${b}`);
  }
  for (const [a, b] of [['C:\\shop', 'D:\\shop'], ['C:\\shop', 'C:\\shop2'], ['C:\\', 'C:\\shop']]) {
    assert.equal(sameWork(a, b, path.win32), false, `${a} ${b}`);
  }
});

test('the two spellings of an accented name are one folder', () => {
  assert.equal(isSameFolder('/Users/me/caf\u00e9', '/Users/me/cafe\u0301', path.posix), true);
  assert.equal(isSameFolder('/Users/me/shop', '/Users/me/Shop', path.posix), false);
});
