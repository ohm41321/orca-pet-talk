import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { commandOf } from '../setup/commands.js';
import { addToMenu, desktopEntry, stillOff } from '../setup/menu.js';
import { commands, menu, programOf } from '../setup/places.js';
import { start, startArguments } from '../setup/processes.js';
import { fillRules, isOurRules, windowsRule } from '../setup/rules.js';
import { newHome, newId } from './setup-home.js';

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
  // Git Bash may have that folder on its PATH where the agents' PowerShell does not.
  if (process.platform === 'win32') assert.match(commandOf('mochi').powershell, /^& "[A-Z]:\/[^\\]*\/\.local\/bin\/mochi-say\.cmd"$/);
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

test('an update leaves the pet off at login where the desktop switched it off', () => {
  const entry = desktopEntry('Mochi', '/new/PetTalk', []);
  const before = desktopEntry('Mochi', '/old/PetTalk', []);
  assert.equal(stillOff(entry, before), entry);
  assert.equal(stillOff(entry, `${before}Hidden=true\nX-GNOME-Autostart-enabled=false\nX-Other=1\n`), `${entry}Hidden=true\nX-GNOME-Autostart-enabled=false\n`);
});

test('the Start menu finds an app in a folder with a Thai name', { skip: process.platform !== 'win32' && 'needs Windows' }, async (t) => {
  // The machines that run this have no Thai code page, so WScript.Shell alone would write question marks.
  const { at } = newHome(t);
  const home = at('สมชาย');
  Object.assign(process.env, { USERPROFILE: home, APPDATA: path.join(home, 'Roaming') });
  const pet = { id: newId(), name: 'ขนม' };
  const app = path.join(home, 'Programs', `${pet.id}-pet-talk`);
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(programOf(app), '');
  await addToMenu(pet, app);
  await addToMenu(pet, app); // an update
  assert.deepEqual(fs.readdirSync(menu()), ['ขนม Pet Talk.lnk']);
  const link = fs.readFileSync(path.join(menu(), 'ขนม Pet Talk.lnk'));
  assert.ok(link.includes(Buffer.from('สมชาย', 'utf16le')), 'the whole path is in it');
});

test('on macOS the app starts as an app, also from an editor that runs its own program as Node', { skip: process.platform !== 'darwin' && 'needs macOS' }, async (t) => {
  t.after(() => { delete process.env.ELECTRON_RUN_AS_NODE; });
  process.env.ELECTRON_RUN_AS_NODE = '1';
  const app = '/nowhere/Mochi Pet Talk.app';
  const calls = t.mock.method(childProcess, 'execFileSync', () => `123 ${programOf(app)}\n`);
  syncBuiltinESMExports();
  try {
    await start(app);
  } finally {
    calls.mock.restore();
    syncBuiltinESMExports();
  }
  const [program, args, options] = calls.mock.calls[0].arguments;
  assert.deepEqual([program, args], ['/usr/bin/open', ['-g', app]]);
  assert.ok(options?.env?.PATH);
  assert.ok(!('ELECTRON_RUN_AS_NODE' in options.env));
});
