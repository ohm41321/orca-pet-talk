import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SetupError, blocksIn, checkEdit, edit, remove, withBlock, withLine, withoutBlock, withoutLine } from '../setup/files.js';
import { newHome } from './setup-home.js';

const START = '<!-- mochi-pet:start -->';
const END = '<!-- mochi-pet:end -->';
/** Rules as this project writes them. */
const OURS = '# Mochi, the pet in Orca\n\nCall `mochi-say`.';
const broken = { name: 'SetupError', message: /must be there once each.*Nothing was changed/ };

test('one line is added once and taken out again', () => {
  const line = '@mochi-pet.md';
  assert.equal(withLine('', line), '@mochi-pet.md\n');
  assert.equal(withLine('mine\n', line), 'mine\n@mochi-pet.md\n');
  assert.equal(withLine('mine', line), 'mine\n@mochi-pet.md\n');
  assert.equal(withLine('mine\r\n', line), 'mine\r\n@mochi-pet.md\r\n');
  assert.equal(withLine('a\n  @mochi-pet.md \r\nb', line), 'a\n  @mochi-pet.md \r\nb');
  assert.equal(withoutLine('a\n@mochi-pet.md\nb', line), 'a\nb');
  assert.equal(withoutLine('a\r\n@mochi-pet.md\r\n\r\nb\r\n', line), 'a\r\n\r\nb\r\n');
  for (const other of ['see @mochi-pet.md\n', '@mochi-pet.md.bak\n', '@my-mochi-pet.md\n']) assert.equal(withoutLine(other, line), other);
});

test('a block goes in and out without touching a byte around it', () => {
  for (const mine of ['', '# Mine\nrule\n', '\n\n# Mine\n\n\n', 'a\r\nb\r\n', 'caf\xe9 \xff\xfe\x00 \xe0\xb8\x82\n']) {
    const once = withBlock(mine, 'mochi', `${OURS}\nmore\n`);
    assert.ok(once.startsWith(mine));
    assert.equal(withoutBlock(once, 'mochi'), mine);
    assert.equal(withBlock(once, 'mochi', `${OURS}\nmore\n`), once, 'a second install changes nothing');
  }
});

test('a block keeps its place and the line ends of the file', () => {
  assert.equal(withBlock(`a\r\n${START}\r\n${OURS.replaceAll('\n', '\r\n')}\r\n${END}\r\nb`, 'mochi', 'new\nrules'), `a\r\n${START}\r\nnew\r\nrules\r\n${END}\r\nb`);
});

test('a missing newline at the end does not glue the marker to the last line', () => {
  const text = withBlock('my last rule', 'mochi', OURS);
  assert.equal(text, `my last rule\n${START}\n${OURS}\n${END}\n`);
  assert.equal(withoutBlock(text, 'mochi'), 'my last rule\n');
});

test('a block that is not surely ours is left alone', () => {
  const damaged = {
    'end glued to the next rule': `a\n${START}\n${OURS}\n${END}my rule\nmore of mine\n`,
    'start glued to the rule before': `my rule${START}\n${OURS}\n${END}\nmine\n`,
    'both glued': `my rule${START}\n${OURS}\n${END}my rule\n`,
    'no end': `a\n${START}\n${OURS}\nmine\n`,
    'no start': `a\n${OURS}\n${END}\nmine\n`,
    'wrong order': `${END}\n${OURS}\n${START}\n`,
    'twice': `${START}\n${OURS}\n${END}\nmine\n${START}\n${OURS}\n${END}\n`,
    'two starts': `${START}\n${START}\n${OURS}\n${END}\n`,
  };
  for (const [what, text] of Object.entries(damaged)) {
    assert.throws(() => withoutBlock(text, 'mochi'), broken, what);
    assert.throws(() => withBlock(text, 'mochi', OURS), broken, what);
    assert.deepEqual(blocksIn(text), ['mochi'], what);
  }
});

test('the same markers around somebody else\'s lines are not ours', () => {
  for (const text of [`a\n${START}\nmy own notes about mochi-say\n${END}\n`, `${START}\nmy own notes\n`]) {
    assert.deepEqual(blocksIn(text), []);
    assert.equal(withoutBlock(text, 'mochi'), text);
    assert.throws(() => withBlock(text, 'mochi', OURS), SetupError);
  }
});

test('markers in the owner\'s own sentences are only words', () => {
  const text = `The part from \`${START}\` to \`${END}\` is made by a script.\n`;
  assert.deepEqual(blocksIn(text), []);
  assert.equal(withoutBlock(text, 'mochi'), text);
  assert.equal(withoutBlock(withBlock(text, 'mochi', OURS), 'mochi'), text);
});

test('other pets\' blocks stay', () => {
  const second = OURS.replace('mochi-say', 'mochi-2-say');
  const text = withBlock(withBlock('mine\n', 'mochi', OURS), 'mochi-2', second);
  assert.deepEqual(blocksIn(text), ['mochi', 'mochi-2']);
  assert.equal(withoutBlock(text, 'mochi'), withBlock('mine\n', 'mochi-2', second));
});

test('a persona cannot end the block early', () => {
  assert.throws(() => withBlock('', 'mochi', `a\n${END}\nb`), { name: 'SetupError', message: /persona\.md/ });
});

test('editing keeps the bytes, the mode and the link', async (t) => {
  const { at } = newHome(t, 'dotfiles', '.codex');
  const mine = Buffer.from([0x23, 0x20, 0xff, 0xe9, 0x0a, 0xe0, 0xb8, 0x82]); // not UTF-8, no newline at the end
  fs.writeFileSync(at('dotfiles', 'AGENTS.md'), mine);
  if (process.platform !== 'win32') fs.chmodSync(at('dotfiles', 'AGENTS.md'), 0o640);
  const file = at('.codex', 'AGENTS.md');
  if (!link(t, at('dotfiles', 'AGENTS.md'), file)) return;

  const change = (/** @type {string} */ text) => withBlock(text, 'mochi', OURS);
  checkEdit(file, change);
  await edit(file, change);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.deepEqual(fs.readFileSync(file).subarray(0, mine.length), mine);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o640);

  await edit(file, (text) => withoutBlock(text, 'mochi'));
  assert.deepEqual(fs.readFileSync(file), Buffer.concat([mine, Buffer.from('\n')]));
  assert.deepEqual(fs.readdirSync(at('dotfiles')), ['AGENTS.md'], 'nothing else is left behind');
});

test('a file that cannot be changed is named, and stays as it is', async (t) => {
  const { at } = newHome(t);
  const add = (/** @type {string} */ text) => withLine(text, '@mochi-pet.md');
  const file = at('CLAUDE.md');

  fs.writeFileSync(file, `a\n${START}\n${OURS}\n`);
  const problem = new RegExp(`CLAUDE\\.md: the lines ${START}`);
  assert.throws(() => checkEdit(file, (text) => withoutBlock(text, 'mochi')), { name: 'SetupError', message: problem });
  await assert.rejects(edit(file, (text) => withoutBlock(text, 'mochi')), SetupError);
  assert.equal(fs.readFileSync(file, 'utf8'), `a\n${START}\n${OURS}\n`);

  fs.writeFileSync(file, Buffer.from('\ufeffmine\r\n', 'utf16le'));
  assert.throws(() => checkEdit(file, add), { name: 'SetupError', message: /UTF-16/ });

  if (process.getuid?.() !== 0) {
    fs.writeFileSync(file, 'mine\n');
    fs.chmodSync(file, 0o444);
    assert.throws(() => checkEdit(file, add), { name: 'SetupError', message: /read-only/ });
    checkEdit(file, (text) => text); // nothing to change, nothing in the way
    fs.chmodSync(file, 0o644);
  }

  if (link(t, at('gone.md'), at('LINK.md'))) assert.throws(() => checkEdit(at('LINK.md'), add), { name: 'SetupError', message: /not there/ });
});

/** Windows only lets some users make links. @param {import('node:test').TestContext} t @param {string} to @param {string} from */
function link(t, to, from) {
  try {
    fs.symlinkSync(to, from);
    return true;
  } catch {
    t.diagnostic(`no link could be made at ${path.basename(from)}`);
    return false;
  }
}

test('a folder is removed with all that is in it, also under a Thai name', async (t) => {
  const { at } = newHome(t, 'ขนม', path.join('ขนม', 'ข้างใน'));
  fs.writeFileSync(at('ขนม', 'ข้างใน', 'ไฟล์'), 'x');
  await remove(at('ขนม', 'ข้างใน', 'ไฟล์'));
  assert.ok(!fs.existsSync(at('ขนม', 'ข้างใน', 'ไฟล์')));
  await remove(at('ขนม'));
  assert.ok(!fs.existsSync(at('ขนม')));
  await remove(at('ขนม')); // gone already
});
