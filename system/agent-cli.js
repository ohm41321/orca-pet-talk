// Asks Claude Code or Codex for one line, with the account the owner is logged in with. No chat appears in Orca, no session is
// saved, and the agent gets no tools.

import { exec, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { orcaData } from './paths.js';

/** @typedef {{ kind: 'said', text: string } | { kind: 'failed', why: string }} Answer */

/**
 * Nothing that changes goes on the command line: npm installs these as .cmd files on Windows, and cmd.exe would read it.
 * @typedef {{ name: string, args: string[], readsSystemFile: boolean }} Agent
 */

const SYSTEM_FILE = 'system.md';

/** @type {Agent[]} */
const AGENTS = [
  {
    name: 'claude',
    // The smallest model says dull things in Thai and picks moods at random. One line costs less than a thousand tokens either way.
    // Safe mode leaves out the owner's CLAUDE.md, hooks, plugins and servers: they are for work.
    args: ['-p', '--model', 'sonnet', '--system-prompt-file', SYSTEM_FILE, '--tools', '', '--safe-mode', '--strict-mcp-config',
      '--disable-slash-commands', '--no-session-persistence', '--output-format', 'text'],
    readsSystemFile: true,
  },
  {
    name: 'codex',
    args: ['exec', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'read-only',
      '-c', 'approval_policy=never', '-c', 'model_reasoning_effort=low', '-c', 'project_doc_max_bytes=0', '--color', 'never', '-'],
    readsSystemFile: false,
  },
];

const TIMEOUT_MS = 60_000;
const SHELL_TIMEOUT_MS = 10_000;

/** Beside the traces of an agent's own session, API keys: the pet may use the owner's plan, but not run up a bill. */
const NOT_OURS = /^(ORCA_|ELECTRON_|CLAUDE|CODEX_|ANTHROPIC_|OPENAI_|NODE_OPTIONS$)/i;

export class AgentCli {
  #folder;
  #system;
  #findPath;
  /** @type {Promise<string>|undefined} */
  #path;

  /**
   * @param {object} options
   * @param {string} options.folder a folder of the app's own, where there is nothing an agent could read
   * @param {string} options.system the system prompt
   * @param {() => Promise<string>} [options.findPath] where to look for the commands
   */
  constructor({ folder, system, findPath = loginPath }) {
    this.#folder = folder;
    this.#system = system;
    this.#findPath = findPath;
  }

  /** The first agent that answers. @param {string} prompt @returns {Promise<Answer|null>} null: there is no agent to ask */
  async ask(prompt) {
    const PATH = await (this.#path ??= this.#findPath());
    /** @type {Answer|null} */
    let answer = null;
    for (const agent of AGENTS) {
      const file = commandIn(PATH, agent.name);
      if (!file) continue;
      const next = await this.#run(file, agent, prompt, PATH);
      if (next.kind === 'said') return next;
      console.error(`${agent.name}: ${next.why}`);
      answer ??= next;
    }
    // One may be installed later.
    if (!answer) this.#path = undefined;
    return answer;
  }

  /** @param {string} file @param {Agent} agent @param {string} prompt @param {string} PATH @returns {Promise<Answer>} */
  #run(file, { args, readsSystemFile }, prompt, PATH) {
    try {
      fs.mkdirSync(this.#folder, { recursive: true });
      fs.writeFileSync(path.join(this.#folder, SYSTEM_FILE), this.#system);
    } catch (error) {
      return Promise.resolve({ kind: 'failed', why: String(error) });
    }
    const options = { cwd: this.#folder, env: environment(PATH), encoding: /** @type {const} */ ('utf8'), timeout: TIMEOUT_MS, windowsHide: true };
    return new Promise((resolve) => {
      /** @param {import('node:child_process').ExecFileException|null} error @param {string} stdout @param {string} stderr */
      const done = (error, stdout, stderr) => {
        if (!error && stdout.trim()) return resolve({ kind: 'said', text: stdout });
        const why = lastLine(stdout) || lastLine(stderr) || (error?.killed ? `no answer in ${TIMEOUT_MS / 1000} s` : 'no answer');
        resolve({ kind: 'failed', why });
      };
      const child = /\.cmd$/i.test(file)
        ? exec([file, ...args].map((part) => (/^[\w-]+$/.test(part) ? part : `"${part}"`)).join(' '), options, done)
        : execFile(file, args, options, done);
      // It may be gone before it has read anything; `done` tells why.
      child.stdin?.on('error', () => {});
      child.stdin?.end(readsSystemFile ? prompt : `${this.#system}\n---\n\n${prompt}`);
    });
  }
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
async function loginPath() {
  const home = os.homedir();
  const usual = [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), path.join(home, '.bun', 'bin')];
  if (process.platform !== 'win32') usual.push('/opt/homebrew/bin', '/usr/local/bin');
  const own = process.platform === 'win32' ? process.env.PATH : (await shellPath()) ?? process.env.PATH;
  return [own, ...usual].filter(Boolean).join(path.delimiter);
}

/** @returns {Promise<string|null>} */
function shellPath() {
  const shell = os.userInfo().shell || process.env.SHELL || '/bin/sh';
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOT_OURS.test(name)));
  return new Promise((resolve) => {
    // Interactive as well, because that is where version managers for Node add theirs.
    const child = execFile(shell, ['-ilc', '/usr/bin/env'], { env, timeout: SHELL_TIMEOUT_MS }, (_error, stdout) => {
      resolve(/^PATH=(.+)$/m.exec(stdout)?.[1] ?? null);
    });
    child.stdin?.end();
  });
}

/** @param {string} text */
function lastLine(text) {
  return text.split('\n').findLast((line) => line.trim())?.trim() ?? '';
}
