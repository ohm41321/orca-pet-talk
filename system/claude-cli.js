// Asks Claude Code for one line, with the account the owner is logged in with. No chat appears in Orca, no session is saved, and
// Claude gets no tools and none of the owner's own instructions.
//
// Codex cannot stand in. Tried with 0.179: whatever is switched off, `codex exec` keeps some tools, among them the owner's
// ChatGPT connectors, and always reads ~/.codex/AGENTS.md, which tells it to speak through the pet.

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { orcaData } from './paths.js';

/** @typedef {{ kind: 'said', text: string } | { kind: 'failed', why: string }} Answer */

const SYSTEM_FILE = 'system.md';

/**
 * Nothing that changes goes on the command line: npm installs Claude as a .cmd file on Windows, and cmd.exe would read it.
 * - The smallest model says dull things in Thai and picks moods at random. A line costs less than a thousand tokens either way.
 * - Safe mode leaves out the owner's CLAUDE.md, hooks, plugins and servers: they are for work.
 */
const ARGS = ['-p', '--model', 'sonnet', '--system-prompt-file', SYSTEM_FILE, '--tools', '', '--safe-mode', '--strict-mcp-config',
  '--disable-slash-commands', '--no-session-persistence', '--output-format', 'text'];

const TIMEOUT_MS = 60_000;
const SHELL_TIMEOUT_MS = 10_000;

/** Beside the traces of an agent's own session, API keys: the pet may use the owner's plan, but not run up a bill. */
const NOT_OURS = /^(ORCA_|ELECTRON_|CLAUDE|ANTHROPIC_|NODE_OPTIONS$)/i;

export class ClaudeCli {
  #folder;
  #system;
  #findPath;
  #patienceMs;
  /** @type {Promise<string>|undefined} */
  #path;

  /**
   * @param {object} options
   * @param {string} options.folder a folder of the app's own, where there is nothing to read
   * @param {string} options.system the system prompt
   * @param {() => Promise<string>} [options.findPath] where to look for the command
   * @param {number} [options.patienceMs]
   */
  constructor({ folder, system, findPath = loginPath, patienceMs = TIMEOUT_MS }) {
    this.#folder = folder;
    this.#system = system;
    this.#findPath = findPath;
    this.#patienceMs = patienceMs;
  }

  /** @param {string} prompt @param {AbortSignal} [signal] calls it off: nothing is sent any more, and a Claude that runs is ended
   * @returns {Promise<Answer|null>} null: Claude Code is not installed */
  async ask(prompt, signal) {
    const PATH = await (this.#path ??= this.#findPath());
    // The first look for it can take seconds.
    if (signal?.aborted) return { kind: 'failed', why: 'called off' };
    const file = commandIn(PATH, 'claude');
    if (!file) {
      // It may be installed later.
      this.#path = undefined;
      return null;
    }
    const answer = await this.#run(file, prompt, PATH, signal);
    if (answer.kind === 'failed' && !signal?.aborted) console.error(`claude: ${answer.why}`);
    return answer;
  }

  /** @param {string} file @param {string} prompt @param {string} PATH @param {AbortSignal} [signal] @returns {Promise<Answer>} */
  #run(file, prompt, PATH, signal) {
    try {
      fs.mkdirSync(this.#folder, { recursive: true });
      fs.writeFileSync(path.join(this.#folder, SYSTEM_FILE), this.#system);
    } catch (error) {
      return Promise.resolve({ kind: 'failed', why: String(error) });
    }
    const options = { cwd: this.#folder, env: environment(PATH), windowsHide: true };
    return new Promise((resolve) => {
      let ended = '';
      const endFor = (/** @type {string} */ why) => {
        ended ||= why;
        endWithChildren(child);
      };
      const callOff = () => endFor('called off');
      const patience = setTimeout(() => endFor(`no answer in ${this.#patienceMs / 1000} s`), this.#patienceMs);
      signal?.addEventListener('abort', callOff);
      let stdout = '';
      let stderr = '';
      const done = (/** @type {boolean} */ isGood) => {
        clearTimeout(patience);
        signal?.removeEventListener('abort', callOff);
        if (!ended && isGood && stdout.trim()) return resolve({ kind: 'said', text: stdout });
        resolve({ kind: 'failed', why: ended || lastLine(stdout) || lastLine(stderr) || 'no answer' });
      };
      const child = /\.cmd$/i.test(file)
        ? spawn([file, ...ARGS].map((part) => (/^[\w-]+$/.test(part) ? part : `"${part}"`)).join(' '), { ...options, shell: true })
        // Elsewhere it leads a group of its own, for `endWithChildren`. A group on Windows would get a window.
        : spawn(file, ARGS, { ...options, detached: process.platform !== 'win32' });
      child.stdout.setEncoding('utf8').on('data', (part) => (stdout += part));
      child.stderr.setEncoding('utf8').on('data', (part) => (stderr += part));
      child.on('error', (error) => ((stderr += error.message), done(false)));
      child.on('close', (code) => done(code === 0));
      // It may be gone before it has read anything; `done` tells why.
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
  }
}

/**
 * The command can be a script, and Claude its child that goes on when only the script is ended: npm's .cmd file on Windows, a version
 * manager's elsewhere. `taskkill` finds the children through their parent, so the parent has to be there still. The other systems end
 * the whole group that the command leads.
 * @param {import('node:child_process').ChildProcess} child
 */
function endWithChildren(child) {
  const endAlone = () => {
    child.kill('SIGKILL');
    // A child that is left would hold them open, and there would never be an answer.
    child.stdout?.destroy();
    child.stderr?.destroy();
  };
  if (process.platform !== 'win32') {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL');
    } catch {} // nobody is left in it
    return endAlone();
  }
  execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, (error) => error && endAlone());
}

/** @param {string} PATH */
function environment(PATH) {
  // Windows spells it Path, and two of them would be one too many.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOT_OURS.test(name) && name.toUpperCase() !== 'PATH'));
  const home = orcaClaudeHome();
  return { ...env, PATH, ...(home && { CLAUDE_CONFIG_DIR: home }) };
}

/** The Claude account chosen in Orca. Orca keeps each one in a home of its own. */
function orcaClaudeHome() {
  try {
    const home = fs.readFileSync(path.join(orcaData(), 'claude-profiles', 'selected-host'), 'utf8').trim();
    return path.isAbsolute(home) && fs.statSync(home).isDirectory() ? home : null;
  } catch {
    return null; // Orca has no accounts of its own, so it is the one in ~/.claude
  }
}

/** @param {string} PATH @param {string} name @returns {string|null} */
function commandIn(PATH, name) {
  const endings = process.platform === 'win32' ? ['.exe', '.cmd'] : [''];
  const files = PATH.split(path.delimiter).filter((folder) => path.isAbsolute(folder))
    .flatMap((folder) => endings.map((ending) => path.join(folder, name + ending)));
  return files.find((file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }) ?? null;
}

/** An app opened at login does not get the PATH that the owner's shell sets up. @returns {Promise<string>} */
export async function loginPath(patienceMs = SHELL_TIMEOUT_MS) {
  const home = os.homedir();
  const usual = [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), path.join(home, '.bun', 'bin')];
  if (process.platform !== 'win32') usual.push('/opt/homebrew/bin', '/usr/local/bin');
  const own = process.platform === 'win32' ? process.env.PATH : (await shellPath(patienceMs)) ?? process.env.PATH;
  return [own, ...usual].filter(Boolean).join(path.delimiter);
}

/** @param {number} timeout @returns {Promise<string|null>} */
function shellPath(timeout) {
  const shell = process.env.SHELL || os.userInfo().shell || '/bin/sh';
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOT_OURS.test(name)));
  return new Promise((resolve) => {
    // Interactive as well, because that is where version managers for Node add theirs. Such a shell ignores a polite SIGTERM.
    const child = execFile(shell, ['-ilc', '/usr/bin/env'], { env, timeout, killSignal: 'SIGKILL' }, (_error, stdout) => {
      resolve(/^PATH=(.+)$/m.exec(stdout)?.[1] ?? null);
    });
    child.stdin?.end();
  });
}

/** @param {string} text */
function lastLine(text) {
  return text.split('\n').findLast((line) => line.trim())?.trim() ?? '';
}
