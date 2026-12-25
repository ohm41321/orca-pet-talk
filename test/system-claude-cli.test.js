import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { ClaudeCli, loginPath } from '../system/claude-cli.js';
import { orcaData } from '../system/paths.js';
import { newHome } from './setup-home.js';

const isWindows = process.platform === 'win32';

/** Stands in for Claude: writes down how it was called, and does as it is told. */
const PRETENDED = `
const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8').on('data', (part) => (input += part)).on('end', () => {
  const system = fs.existsSync('system.md') ? fs.readFileSync('system.md', 'utf8') : null;
  fs.writeFileSync(__filename + '.call', JSON.stringify({ args: process.argv.slice(2), input, system, cwd: process.cwd(), env: process.env, pid: process.pid }));
  ANSWER
});`;

/** @param {import('node:test').TestContext} t @param {string} answer what Claude does, in JavaScript @param {number} [patienceMs]
 * @param {boolean} [isWrapped] the command is a script that starts Claude and waits for it, as a version manager's is */
function computer(t, answer, patienceMs, isWrapped = false) {
  t.mock.method(console, 'error', () => {});
  const { at } = newHome(t, 'bin dir');
  const script = at('bin dir', 'claude.cjs');
  fs.writeFileSync(script, PRETENDED.replace('ANSWER', answer));
  // On Windows as npm installs it.
  installed(at('bin dir'), isWindows ? `"${process.execPath}" "${script}" %*` : `${isWrapped ? '' : 'exec '}"${process.execPath}" "${script}" "$@"\nexit $?`);
  const cli = new ClaudeCli({ folder: at('app data', 'mind'), system: 'You are โมจิ.', findPath: async () => ['relative', at('gone'), at('bin dir')].join(path.delimiter), patienceMs });
  const call = () => JSON.parse(fs.readFileSync(`${script}.call`, 'utf8'));
  return { at, cli, call };
}

/** Claude as one shell command. @param {string} folder @param {string} command */
function installed(folder, command) {
  if (isWindows) fs.writeFileSync(path.join(folder, 'claude.cmd'), `@${command}\r\n`);
  else fs.writeFileSync(path.join(folder, 'claude'), `#!/bin/sh\n${command}\n`, { mode: 0o755 });
}

const says = (/** @type {string} */ text) => `console.log(${JSON.stringify(text)});`;
const fails = (/** @type {string} */ text) => `console.log(${JSON.stringify(text)}); process.exitCode = 1;`;

/** The shell command line must stay harmless whatever is written in the bubble. */
const PROMPT = 'หิวไหม "&" %PATH% $(id) `x` \' ^ | > out\nline two';

test('Claude is asked without tools, session or the owner\'s settings', async (t) => {
  const { at, cli, call } = computer(t, says('happy: ค่ะ'));
  Object.assign(process.env, { ORCA_X: '1', CLAUDE_CODE_X: '1', ANTHROPIC_API_KEY: 'key', PET_TEST: 'kept' });
  t.after(() => ['ORCA_X', 'CLAUDE_CODE_X', 'ANTHROPIC_API_KEY', 'PET_TEST'].forEach((name) => delete process.env[name]));
  const answer = await cli.ask(PROMPT);
  assert.deepEqual([answer?.kind, answer?.kind === 'said' && answer.text.trim()], ['said', 'happy: ค่ะ']);
  const { args, input, system, cwd, env } = call();
  assert.equal(input, PROMPT);
  assert.equal(system, 'You are โมจิ.');
  assert.equal(fs.realpathSync.native(cwd), at('app data', 'mind'));
  assert.equal(args[args.indexOf('--tools') + 1], '', 'an empty argument survives cmd.exe');
  for (const flag of ['-p', '--safe-mode', '--no-session-persistence', '--strict-mcp-config']) assert.ok(args.includes(flag), flag);
  assert.deepEqual(['ORCA_X', 'CLAUDE_CODE_X', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'PET_TEST'].map((name) => env[name]),
    [undefined, undefined, undefined, undefined, 'kept'], 'no key, so no bill');
});

test('Claude uses the account chosen in Orca', async (t) => {
  const { at, cli, call } = computer(t, says('hi'));
  const chosen = path.join(orcaData(), 'claude-profiles', 'selected-host');
  fs.mkdirSync(path.dirname(chosen), { recursive: true });
  fs.mkdirSync(at('account'));
  fs.writeFileSync(chosen, `${at('account')}\n`);
  await cli.ask('x');
  assert.equal(call().env.CLAUDE_CONFIG_DIR, at('account'));
  fs.rmdirSync(at('account'));
  await cli.ask('x');
  assert.equal(call().env.CLAUDE_CONFIG_DIR, undefined, 'an account that was removed');
});

test('the reason is told when Claude cannot', async (t) => {
  const { cli } = computer(t, fails('Some words\nNot logged in\n'));
  assert.deepEqual(await cli.ask('x'), { kind: 'failed', why: 'Not logged in' });
});

test('called off before it starts, Claude is not started', async (t) => {
  const { at, call } = computer(t, says('hi'));
  const consent = new AbortController();
  const findPath = async () => (consent.abort(), at('bin dir'));
  const answer = await new ClaudeCli({ folder: at('mind'), system: '', findPath }).ask('x', consent.signal);
  assert.equal(answer?.kind, 'failed');
  assert.throws(call, 'the PATH was still being looked up');
});

/**
 * How the stand-in was called, once it runs. It may never get that far, and then the test has to end and say why.
 * @param {() => any} call @param {Promise<unknown>} asked @param {number} [patienceMs]
 */
async function started(call, asked, patienceMs = 10_000) {
  /** @type {unknown} */
  let answer;
  asked.then((said) => (answer = said), (error) => (answer = error));
  for (const until = Date.now() + patienceMs; ; await sleep(20)) {
    // Read first: the answer may have come after the last look.
    const isOver = answer !== undefined || Date.now() > until;
    try {
      return call();
    } catch (error) {
      // Not there yet, or not complete.
      if (isOver) assert.fail(`the stand-in for Claude did not start: ${answer === undefined ? `nothing in ${patienceMs / 1000} s` : JSON.stringify(answer)}, ${error}`);
    }
  }
}

test('a stand-in that never starts ends the test and says why', { timeout: 20_000 }, async (t) => {
  const { at, cli, call } = computer(t, '');
  installed(at('bin dir'), 'echo broken');
  await assert.rejects(started(call, cli.ask('x')), /did not start: .*broken.*ENOENT/s);
  await assert.rejects(started(call, new Promise(() => {}), 100), /did not start: nothing in 0.1 s.*ENOENT/s);
});

/** @param {number} pid */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// On Windows npm's `claude` is a .cmd file, so the program that asks Claude is a child of cmd.exe and does not end with it.
for (const [how, why, patienceMs, isWrapped] of /** @type {const} */ ([
  ['called off', 'called off', undefined, false], ['out of time', 'no answer in 2 s', 2000, false], ['called off behind a script', 'called off', undefined, true],
])) {
  test(`${how}, the program behind the command is really gone`, async (t) => {
    const { cli, call } = computer(t, 'setTimeout(() => {}, 20_000);', patienceMs, isWrapped);
    const consent = new AbortController();
    const asked = cli.ask('x', consent.signal);
    const { pid } = await started(call, asked);
    t.after(() => isRunning(pid) && process.kill(pid, 'SIGKILL'));
    assert.ok(isRunning(pid));
    const before = Date.now();
    if (!patienceMs) consent.abort();
    assert.deepEqual(await asked, { kind: 'failed', why });
    while (isRunning(pid) && Date.now() - before < 10_000) await sleep(20);
    assert.ok(!isRunning(pid));
    assert.ok(Date.now() - before < 10_000, 'it did not just come to its own end');
  });
}

test('a Claude that does not read is no accident', async (t) => {
  const { at, cli } = computer(t, '');
  installed(at('bin dir'), 'echo gone');
  assert.equal((await cli.ask('x'.repeat(1 << 22)))?.kind, 'said');
});

test('without Claude there is no answer, until one is installed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { at } = newHome(t, 'new');
  const places = [at('old'), at('new')];
  const cli = new ClaudeCli({ folder: at('mind'), system: '', findPath: async () => places.shift() ?? '' });
  installed(at('new'), 'echo hi');
  assert.equal(await cli.ask('x'), null);
  assert.equal((await cli.ask('x'))?.kind, 'said', 'the PATH is looked up again');
  assert.equal((await cli.ask('x'))?.kind, 'said', 'and kept from then on');
});

test('a shell that hangs does not hold up the pet', { skip: isWindows && 'no login shell there' }, async (t) => {
  const { at } = newHome(t, 'bin');
  // As an interactive shell does.
  fs.writeFileSync(at('bin', 'shell'), "#!/bin/sh\ntrap '' TERM\nsleep 8\n", { mode: 0o755 });
  const { SHELL } = process.env;
  process.env.SHELL = at('bin', 'shell');
  t.after(() => (SHELL === undefined ? delete process.env.SHELL : (process.env.SHELL = SHELL)));
  const before = Date.now();
  const found = await loginPath(200);
  assert.ok(Date.now() - before < 5000, 'it is ended, whether it wants to or not');
  assert.ok(found.startsWith(process.env.PATH ?? ''), 'then the PATH of the app has to do');
});
