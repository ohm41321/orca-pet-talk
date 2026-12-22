import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { commandFiles, writeCommand } from '../setup/commands.js';
import { appOf, programOf, resourcesOf } from '../setup/places.js';
import { mailbox } from '../system/paths.js';
import { newHome, newId } from './setup-home.js';

const isWindows = process.platform === 'win32';
const project = path.join(import.meta.dirname, '..');
const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
const THAI = 'ลูกแมวว่าบั๊กไม่ได้อยู่ตรงนี้นะ';

/** @typedef {(args: string[], options: { cwd: string, env: NodeJS.ProcessEnv }) => { status: number|null, stdout: string, stderr: string }} Say */

/** The command as each shell runs it. @type {Record<string, { skip: boolean|string, say: (id: string) => Say }>} */
const shells = {
  sh: {
    skip: isWindows && !fs.existsSync(gitBash) && 'there is no Git Bash',
    say: (id) => (args, options) => {
      const [file] = commandFiles(id);
      const [program, ...first] = isWindows ? [gitBash, file.replaceAll('\\', '/')] : [file];
      return spawnSync(program, [...first, ...args], { ...options, encoding: 'utf8' });
    },
  },
  'pet-say.js': {
    skip: false,
    say: (id) => (args, options) => spawnSync(process.execPath, [path.join(project, 'bin', 'pet-say.js'), `${id}-say`, ...args], { ...options, encoding: 'utf8' }),
  },
  PowerShell: {
    skip: !isWindows,
    say: (id) => (args, options) => {
      const quoted = (/** @type {string} */ text) => `'${text.replaceAll("'", "''")}'`;
      const script = `$ProgressPreference = 'SilentlyContinue'; & ${[commandFiles(id)[1], ...args].map(quoted).join(' ')}; exit $LASTEXITCODE`;
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encoded], { ...options, encoding: 'utf8' });
    },
  },
  cmd: {
    skip: !isWindows,
    say: (id) => (args, options) => {
      const line = [commandFiles(id)[1], ...args].map((text) => `"${text}"`).join(' ');
      return spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...options, encoding: 'utf8', windowsVerbatimArguments: true });
    },
  },
};

/** An installed command, a mailbox like the app's, and a folder to call from. @param {import('node:test').TestContext} t @param {string} id */
async function prepare(t, id) {
  const { at } = newHome(t, 'ที่ทำงาน');
  await writeCommand(id);
  if (isWindows) {
    // pet-say.cmd runs the installed app as Node. Node itself does as well.
    const app = appOf({ id, name: id });
    const script = path.join(resourcesOf(app), 'app', 'bin', 'pet-say.js');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.copyFileSync(process.execPath, programOf(app));
    fs.copyFileSync(path.join(project, 'bin', 'pet-say.js'), script);
    fs.writeFileSync(path.join(resourcesOf(app), 'app', 'package.json'), '{ "type": "module" }');
  }
  const box = mailbox(id);
  fs.mkdirSync(box, { mode: 0o700 });
  fs.writeFileSync(path.join(box, 'alive'), '1\n');
  t.after(() => fs.rmSync(box, { recursive: true, force: true }));
  const { CLAUDE_CODE_SESSION_ID: _, CODEX_THREAD_ID: __, ORCA_AGENT_SESSION_ID: ___, ...env } = process.env;
  return { box, cwd: at('ที่ทำงาน'), env };
}

/** The parts of the only file in the mailbox, which is then empty again. @param {string} box */
function received(box) {
  const files = fs.readdirSync(box).filter((name) => name !== 'alive');
  assert.equal(files.length, 1, files.join(' '));
  assert.match(files[0], /^\d{10}-\d+\.say$/);
  const contents = fs.readFileSync(path.join(box, files[0]), 'utf8');
  fs.rmSync(path.join(box, files[0]));
  const [folder, session, chat, mood, keep, ...text] = contents.split('\n');
  assert.equal(text.pop(), '', 'it ends with a newline');
  return { folder, session, chat, mood, keep, text: text.join('\n') };
}

for (const [shell, { skip, say: sayWith }] of Object.entries(shells)) {
  test(`${shell}: what is said arrives as it was written`, { skip }, async (t) => {
    const id = newId();
    const { box, cwd, env } = await prepare(t, id);
    const say = sayWith(id);
    const plain = { session: '', chat: '', mood: '', keep: '' };
    const isBatch = shell === 'PowerShell' || shell === 'cmd';

    /** @type {[string[], object][]} */
    const cases = [
      [[THAI], { ...plain, text: THAI }],
      [['--mood', 'shocked', '--keep', `${THAI} 100% & <b> | (c) ^ it's $HOME \`x\` !`], { ...plain, mood: 'shocked', keep: 'keep', text: `${THAI} 100% & <b> | (c) ^ it's $HOME \`x\` !` }],
      [['--keep', '--mood=worried', 'two', 'words'], { ...plain, mood: 'worried', keep: 'keep', text: 'two words' }],
      [['-5 degrees', '--keep'], { ...plain, text: '-5 degrees --keep' }],
      [['--mood', 'Sad\\n7', 'x'], { ...plain, mood: 'adn', text: 'x' }],
    ];
    // cmd ends a command at a line end and has no way to write a quote inside quotes.
    if (!isBatch) cases.push([['--', 'line 1\nline 2\n\n"quoted" \\ end'], { ...plain, text: '-- line 1\nline 2\n\n"quoted" \\ end' }]);

    for (const [args, wanted] of cases) {
      const { status, stdout, stderr } = say(args, { cwd, env });
      assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: '', stderr: '' }, args.join(' '));
      const { folder, ...rest } = received(box);
      assert.deepEqual(rest, wanted);
      assert.equal(fs.realpathSync.native(folder), fs.realpathSync.native(cwd));
    }

    say(['x'], { cwd, env: { ...env, CLAUDE_CODE_SESSION_ID: 'claude', CODEX_THREAD_ID: 'codex', ORCA_AGENT_SESSION_ID: 'chat' } });
    const { session, chat } = received(box);
    assert.deepEqual([session, chat], ['claude', 'chat']);
    say(['x'], { cwd, env: { ...env, CODEX_THREAD_ID: 'codex' } });
    assert.equal(received(box).session, 'codex');
  });

  test(`${shell}: a closed app is no error, a missing text is`, { skip }, async (t) => {
    const id = newId();
    const { box, cwd, env } = await prepare(t, id);
    const say = sayWith(id);
    for (const args of [[], ['--keep'], ['--mood', 'happy'], ['--mood']]) {
      const { status, stderr } = say(args, { cwd, env });
      assert.equal(status, 64, args.join(' '));
      assert.match(stderr, new RegExp(`^usage: ${id}-say \\[--mood`));
    }
    assert.deepEqual(fs.readdirSync(box), ['alive']);

    const isClosed = () => {
      const { status, stdout } = say(['x'], { cwd, env });
      assert.deepEqual([status, stdout.trim()], [0, `${id}-say: the pet's app is not running, nothing shown`]);
    };
    // A shutdown or a crash leaves the mailbox behind.
    const sixMinutesAgo = Date.now() / 1000 - 360;
    fs.utimesSync(path.join(box, 'alive'), sixMinutesAgo, sixMinutesAgo);
    isClosed();
    assert.deepEqual(fs.readdirSync(box), ['alive']);
    fs.rmSync(path.join(box, 'alive'));
    isClosed();
    fs.rmSync(box, { recursive: true });
    isClosed();
    if (!isWindows) return;
    fs.rmSync(programOf(appOf({ id, name: id })));
    assert.deepEqual(say(['x'], { cwd, env }).status, 0);
  });
}

test('sh: a mailbox that is a link or belongs to someone else is not used', { skip: isWindows }, async (t) => {
  const id = newId();
  const { box, cwd, env } = await prepare(t, id);
  fs.rmSync(box, { recursive: true });
  fs.symlinkSync(cwd, box);
  assert.match(shells.sh.say(id)(['x'], { cwd, env }).stdout, /not running/);
  assert.deepEqual(fs.readdirSync(cwd), []);
});
