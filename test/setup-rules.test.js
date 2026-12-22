import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { commandOf } from '../setup/commands.js';
import { desktopEntry } from '../setup/menu.js';
import { commands } from '../setup/places.js';
import { startArguments } from '../setup/processes.js';
import { fillRules, isOurRules, windowsRule } from '../setup/rules.js';
import { newHome } from './setup-home.js';

const template = fs.readFileSync(path.join(import.meta.dirname, '..', 'agent', 'rules.md'), 'utf8');

test('the rules are filled in once', () => {
  const persona = '- **Voice:** says {name}, {command} and $& and $1.\r\n- second line\r\n\r\n';
  const rules = fillRules('# {name}\r\n\r\n{persona}\r\nCall `{command}` for {name}, not {other}.\r\n', { name: 'ขนม', command: 'x-say', persona });
  assert.equal(rules, '# ขนม\n\n- **Voice:** says {name}, {command} and $& and $1.\n- second line\nCall `x-say` for ขนม, not {other}.\n');
});

test('the real rules leave no slot open and are recognised later', (t) => {
  const { at } = newHome(t);
  const rules = fillRules(template, { name: 'Mochi', command: '~/.local/bin/mochi-say', persona: '- calm' });
  assert.doesNotMatch(rules, /[{}]/);
  assert.ok(rules.endsWith("\n## Mochi's character\n\n- calm\n"), 'the character comes last, so that a heading in it takes nothing in');
  assert.ok(rules.includes("`~/.local/bin/mochi-say --mood shocked '...'`"));
  fs.writeFileSync(at('mochi-pet.md'), rules);
  assert.ok(isOurRules(at('mochi-pet.md'), 'mochi'));
  assert.ok(!isOurRules(at('mochi-pet.md'), 'khanom'));
  assert.ok(!isOurRules(at('nothing.md'), 'mochi'));
});

test('what PowerShell needs is told with the other rules, not in the character', () => {
  const rules = fillRules(template, { name: 'Mochi', command: 'mochi-say', persona: 'Calm.', powershell: windowsRule('mochi-say') });
  assert.match(rules, /carry on without it\.\n- \*\*PowerShell:\*\* there [^]*of its own\.\n- \*\*Honest, always/);
  assert.ok(rules.endsWith('\n\nCalm.\n'));
});

test('the short command is only used when its folder is on PATH', (t) => {
  newHome(t);
  const before = process.env.PATH;
  t.after(() => { process.env.PATH = before; });
  process.env.PATH = [path.join('somewhere', 'else'), `${commands()}${path.sep}`].join(path.delimiter);
  assert.equal(commandOf('mochi').command, 'mochi-say');
  process.env.PATH = [commands() + '2', ''].join(path.delimiter);
  const { command, powershell, typed } = commandOf('mochi');
  if (process.platform === 'win32') {
    assert.match(command, /^"[A-Z]:\/[^\\]*\/\.local\/bin\/mochi-say"$/); // the test's home has a space in its name
    assert.match(powershell, /^& "[A-Z]:\/[^\\]*\/\.local\/bin\/mochi-say\.cmd"$/);
    assert.match(typed, /^& "[A-Z]:\\[^/]*\\\.local\\bin\\mochi-say\.cmd"$/);
  } else {
    assert.equal(command, '~/.local/bin/mochi-say');
    assert.equal(typed, command);
  }
});

test('the app is started through X11 on Linux, and with nothing elsewhere', () => {
  const args = startArguments('/nowhere');
  if (process.platform !== 'linux') return assert.deepEqual(args, []);
  assert.equal(args[0], '--ozone-platform=x11');
  assert.ok(args.length === 1 || args[1] === '--no-sandbox');
});

test('a desktop entry survives an odd path', () => {
  const entry = desktopEntry('ขนม', '/home/a b$c/100%/"x"\\y/PetTalk', ['--ozone-platform=x11']);
  assert.match(entry, /^\[Desktop Entry\]\nType=Application\nName=ขนม Pet Talk\n/);
  // A backslash of the command line is written twice in the file.
  assert.ok(entry.includes(String.raw`Exec="/home/a b\\$c/100%%/\\"x\\"\\\\y/PetTalk" --ozone-platform=x11` + '\n'), entry);
});
