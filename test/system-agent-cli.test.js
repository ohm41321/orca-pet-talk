import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { AgentCli } from '../system/agent-cli.js';
import { orcaData } from '../system/paths.js';
import { newHome } from './setup-home.js';

const isWindows = process.platform === 'win32';

/** Stands in for an agent: writes down how it was called, and does as it is told. */
const PRETENDED = `
const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8').on('data', (part) => (input += part)).on('end', () => {
  const system = fs.existsSync('system.md') ? fs.readFileSync('system.md', 'utf8') : null;
  fs.writeFileSync(__filename + '.call', JSON.stringify({ args: process.argv.slice(2), input, system, cwd: process.cwd(), env: process.env }));
  ANSWER
});`;

/** @param {import('node:test').TestContext} t @param {Record<string, string>} agents what each one does, in JavaScript */
function computer(t, agents) {
  t.mock.method(console, 'error', () => {});
  const { at } = newHome(t, 'bin dir');
  for (const [name, answer] of Object.entries(agents)) {
    const script = at('bin dir', `${name}.cjs`);
    fs.writeFileSync(script, PRETENDED.replace('ANSWER', answer));
    // On Windows as npm installs them.
    if (isWindows) fs.writeFileSync(at('bin dir', `${name}.cmd`), `@"${process.execPath}" "${script}" %*\r\n`);
    else fs.writeFileSync(at('bin dir', name), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  }
  const cli = new AgentCli({ folder: at('app data', 'mind'), system: 'You are โมจิ.', findPath: async () => ['relative', at('gone'), at('bin dir')].join(path.delimiter) });
  const call = (/** @type {string} */ name) => {
    const file = at('bin dir', `${name}.cjs.call`);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  };
  return { at, cli, call };
}

/** Claude as one shell command that reads nothing. @param {string} folder @param {string} command */
function installed(folder, command) {
  if (isWindows) fs.writeFileSync(path.join(folder, 'claude.cmd'), `@${command}\r\n`);
  else fs.writeFileSync(path.join(folder, 'claude'), `#!/bin/sh\n${command}\n`, { mode: 0o755 });
}

const says = (/** @type {string} */ text) => `console.log(${JSON.stringify(text)});`;
const fails = (/** @type {string} */ text) => `console.log(${JSON.stringify(text)}); process.exitCode = 1;`;

/** The shell command line must stay harmless whatever is written in the bubble. */
const PROMPT = 'หิวไหม "&" %PATH% $(id) `x` \' ^ | > out\nline two';

test('Claude is asked without tools, session or the owner\'s settings', async (t) => {
  const { at, cli, call } = computer(t, { claude: says('happy: ค่ะ'), codex: says('no') });
  Object.assign(process.env, { ORCA_X: '1', CLAUDE_CODE_X: '1', ANTHROPIC_API_KEY: 'key', OPENAI_API_KEY: 'key', PET_TEST: 'kept' });
  t.after(() => ['ORCA_X', 'CLAUDE_CODE_X', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'PET_TEST'].forEach((name) => delete process.env[name]));
  const answer = await cli.ask(PROMPT);
  assert.deepEqual([answer?.kind, answer?.kind === 'said' && answer.text.trim()], ['said', 'happy: ค่ะ']);
  const { args, input, system, cwd, env } = call('claude');
  assert.equal(input, PROMPT);
  assert.equal(system, 'You are โมจิ.');
  assert.equal(fs.realpathSync.native(cwd), at('app data', 'mind'));
  assert.equal(args[args.indexOf('--tools') + 1], '', 'an empty argument survives cmd.exe');
  for (const flag of ['-p', '--safe-mode', '--no-session-persistence', '--strict-mcp-config']) assert.ok(args.includes(flag), flag);
  assert.deepEqual(['ORCA_X', 'CLAUDE_CODE_X', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CLAUDE_CONFIG_DIR', 'PET_TEST'].map((name) => env[name]),
    [undefined, undefined, undefined, undefined, undefined, 'kept'], 'no key, so no bill');
  assert.equal(call('codex'), null, 'one agent is enough');
});

test('Claude uses the account chosen in Orca', async (t) => {
  const { at, cli, call } = computer(t, { claude: says('hi') });
  const chosen = path.join(orcaData(), 'claude-profiles', 'selected-host');
  fs.mkdirSync(path.dirname(chosen), { recursive: true });
  fs.mkdirSync(at('account'));
  fs.writeFileSync(chosen, `${at('account')}\n`);
  await cli.ask('x');
  assert.equal(call('claude').env.CLAUDE_CONFIG_DIR, at('account'));
  fs.rmdirSync(at('account'));
  await cli.ask('x');
  assert.equal(call('claude').env.CLAUDE_CONFIG_DIR, undefined, 'an account that was removed');
});

test('Codex takes over when Claude cannot', async (t) => {
  const { cli, call } = computer(t, { claude: fails('Not logged in'), codex: says('hello') });
  const answer = await cli.ask(PROMPT);
  assert.equal(answer?.kind === 'said' && answer.text.trim(), 'hello');
  const { args, input } = call('codex');
  assert.equal(input, `You are โมจิ.\n---\n\n${PROMPT}`, 'it has no option for a system prompt');
  for (const flag of ['exec', '--ephemeral', 'read-only', '--ignore-user-config']) assert.ok(args.includes(flag), flag);
});

test('the first reason is told when nobody answers', async (t) => {
  const { cli } = computer(t, { claude: fails('Some words\nNot logged in\n'), codex: '' });
  assert.deepEqual(await cli.ask('x'), { kind: 'failed', why: 'Not logged in' });
});

test('an agent that does not read is no accident', async (t) => {
  const { at, cli } = computer(t, {});
  installed(at('bin dir'), 'echo gone');
  assert.equal((await cli.ask('x'.repeat(1 << 22)))?.kind, 'said');
});

test('without an agent there is no answer, until one is installed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { at } = newHome(t, 'new');
  const places = [at('old'), at('new')];
  const cli = new AgentCli({ folder: at('mind'), system: '', findPath: async () => places.shift() ?? '' });
  installed(at('new'), 'echo hi');
  assert.equal(await cli.ask('x'), null);
  assert.equal((await cli.ask('x'))?.kind, 'said', 'the PATH is looked up again');
  assert.equal((await cli.ask('x'))?.kind, 'said', 'and kept from then on');
});
