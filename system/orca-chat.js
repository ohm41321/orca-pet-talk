// Sends the owner's answer to the chat the pet spoke for, through Orca's own command.

import { execFile } from 'node:child_process';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isChat } from '../core/speech.js';
import { Changed, findingOf, mustExist } from './orca-changes.js';
import { orcaData } from './paths.js';

/** @import { Labels } from '../core/labels.js' */
/** @import { Finding } from './orca-changes.js' */
/** @import { OrcaProcess } from './orca-window.js' */

/**
 * - `blocked`: the chat shows a question or a permission box, and Orca queues messages behind it.
 * - `unsure`: Orca did not say whether it took the message.
 * @typedef {{ kind: 'sent' } | { kind: 'blocked' } | { kind: 'refused', why: string } | { kind: 'unsure' }} Outcome
 */

const TIMEOUT_MS = 20_000;

/** Orca lost touch after taking the command; the message may have arrived. */
const LOST_TOUCH = ['runtime_timeout', 'runtime_unavailable', 'operation_unknown'];

/** A pet started from a terminal in Orca must not talk as the agent in that terminal. */
const NOT_OURS = /^(ORCA_|ELECTRON_|CLAUDE|CODEX_|NODE_OPTIONS$)/i;

/** What one of the newest chats does not have. The pet listens to Claude and Codex only, and other agents have ids of their own. */
const NOT_AS_KNOWN = `
  WITH newest AS (SELECT record_json AS record FROM agent_session_records ORDER BY rowid DESC LIMIT 20)
  SELECT 'providerHandleChain' AS gone FROM newest WHERE json_type(record, '$.providerHandleChain') IS NOT 'array'
  UNION SELECT 'updatedAt' FROM newest WHERE json_type(record, '$.updatedAt') IS NULL
  UNION SELECT 'handle.sessionId, handle.threadId' FROM newest, json_each(record, '$.providerHandleChain') h
    WHERE COALESCE(json_extract(h.value, '$.handle.sessionId'), json_extract(h.value, '$.handle.threadId')) IS NULL
    AND (json_type(h.value, '$.handle') IS NOT 'object'
      OR COALESCE(json_extract(h.value, '$.handle.provider'), json_extract(record, '$.provider')) IN ('claude', 'codex'))`;

export class OrcaChat {
  #running;
  #run;
  /** What was wrong with the last answer of the command, and which Orca gave it. @type {{ problem: Changed|null, pid: number|undefined }} */
  #oddAnswer = { problem: null, pid: undefined };

  /** @param {{ running: () => OrcaProcess|null, run?: typeof runCommand }} options */
  constructor({ running, run = runCommand }) {
    this.#running = running;
    this.#run = run;
  }

  /** Whether Orca still keeps its chats where they were, and has its command. Asks the command nothing. @returns {Finding[]} */
  check() {
    return [findingOf('chats', problemOf(() => this.#checkRecords())), findingOf('answers', problemOf(() => this.#checkCommand()))];
  }

  /** @param {string|null} problem */
  #judge(problem) {
    this.#oddAnswer = { problem: problem === null ? null : new Changed(problem), pid: this.#running()?.pid };
  }

  /** Asks the command about the chat that was used last, and how it wants to be called. Sends nothing.
   * @returns {Promise<Finding>} `busy` when it could not be tried */
  async tryCommand() {
    const orca = this.#running();
    const notTried = (/** @type {string} */ why) => /** @type {Finding} */ ({ need: 'answers', state: 'busy', why });
    if (!orca) return notTried('Orca is closed');
    const problem = problemOf(() => this.#checkCommand());
    if (problem) return findingOf('answers', problem);
    const help = await this.#run(commandOf(orca.exe), ['agent', 'send', '--help']);
    const missing = ['--id', '--text', '--json'].filter((option) => !help.includes(`${option} `));
    if (missing.length) return findingOf('answers', new Changed(`orca agent send: ${missing.join(', ')} gone`));
    const chat = lastChat();
    if (!chat) return notTried('there is no chat yet to ask about');
    const shown = await this.#orca(['agent', 'show', chat, '--json']);
    const odd = shown ? oddityOf(shown) : 'orca agent show: no answer that can be read';
    if (odd) return findingOf('answers', new Changed(odd));
    return shown.ok ? findingOf('answers', null) : notTried(`orca agent show: ${shown.error?.message}`);
  }

  #checkRecords() {
    const gone = withRecords((db) => db.prepare(NOT_AS_KNOWN).all()).map((row) => row.gone);
    if (gone.length) throw new Changed(`${gone.join(', ')}: gone from agent_session_records`);
  }

  #checkCommand() {
    const orca = this.#running();
    if (orca) mustExist(commandOf(orca.exe));
    if (this.#oddAnswer.problem && this.#oddAnswer.pid === orca?.pid) throw this.#oddAnswer.problem;
  }

  /**
   * The Orca chat a Claude or Codex session belongs to, from Orca's own records. Only reads.
   * @param {string} session
   * @returns {string|null}
   */
  idOfSession(session) {
    if (!session) return null;
    try {
      const id = withRecords((db) => db.prepare(`
        SELECT r.session_id AS id FROM agent_session_records r, json_each(r.record_json, '$.providerHandleChain') h
        WHERE ?1 IN (json_extract(h.value, '$.handle.sessionId'), json_extract(h.value, '$.handle.threadId'))
        ORDER BY json_extract(r.record_json, '$.updatedAt') DESC LIMIT 1`).get(session)?.id);
      return typeof id === 'string' && isChat(id) ? id : null;
    } catch {
      return null;
    }
  }

  /**
   * @param {string} text
   * @param {string} chat
   * @param {Labels} labels
   * @returns {Promise<Outcome>}
   */
  async send(text, chat, labels) {
    const shown = await this.#orca(['agent', 'show', chat, '--json']);
    if (!shown) return { kind: 'refused', why: labels.noReply };
    // Without the places nobody knows whether a question is open, and the answer would wait behind it unseen.
    const odd = oddityOf(shown);
    this.#judge(odd);
    if (odd) return { kind: 'refused', why: labels.orcaChanged };
    if (!shown.ok) return { kind: 'refused', why: shown.error?.message ?? labels.unknown };
    const { places } = shown.result;
    if (places.some((/** @type {any} */ place) => ['waiting', 'blocked'].includes(place?.state))) return { kind: 'blocked' };
    // One argument, so an answer that starts with a dash is not read as an option.
    const reply = await this.#orca(['agent', 'send', '--id', chat, `--text=${text}`, '--json']);
    if (!reply || LOST_TOUCH.includes(reply.error?.code)) return { kind: 'unsure' };
    if (reply.ok === false) return { kind: 'refused', why: reply.error?.message ?? labels.unknown };
    const status = reply.result?.status;
    if (reply.ok !== true || typeof status !== 'string') this.#judge('orca agent send: ok or status is gone');
    return { kind: status === 'accepted' ? 'sent' : 'unsure' };
  }

  /**
   * @param {string[]} args
   * @returns {Promise<any>} what the command printed, or null when it gave no answer in time
   */
  #orca(args) {
    const exe = this.#running()?.exe;
    if (!exe) return Promise.resolve(null);
    return this.#run(commandOf(exe), args).then((printed) => {
      try {
        return JSON.parse(printed);
      } catch {
        return null;
      }
    });
  }
}

/** @returns {string|null} */
function lastChat() {
  try {
    const id = withRecords((db) => db.prepare(`
      SELECT session_id AS id FROM agent_session_records ORDER BY json_extract(record_json, '$.updatedAt') DESC LIMIT 1`).get()?.id);
    return typeof id === 'string' && isChat(id) ? id : null;
  } catch {
    return null;
  }
}

/** @param {any} shown what `orca agent show` answered @returns {string|null} what it should have said and did not */
function oddityOf({ ok, result }) {
  if (typeof ok !== 'boolean') return 'orca agent show: ok is gone';
  if (!ok) return null;
  const places = result?.places;
  if (!Array.isArray(places)) return 'orca agent show: places is gone';
  // A chat that is closed has no place.
  return places.length && !places.some((place) => typeof place?.state === 'string') ? 'orca agent show: state is gone' : null;
}

/** @param {string} command @param {string[]} args @returns {Promise<string>} what it printed */
function runCommand(command, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOT_OURS.test(name)));
  return new Promise((resolve) => {
    // A refusal ends with an error code and is explained on stdout all the same.
    execFile(command, args, { env, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 26 }, (_error, stdout) => resolve(stdout));
  });
}

/** @template T @param {(db: DatabaseSync) => T} read @returns {T} */
function withRecords(read) {
  const file = path.join(orcaData(), 'agent-session-domain.db');
  mustExist(file);
  const db = new DatabaseSync(file, { readOnly: true, timeout: 200 });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/** @param {() => void} look @returns {unknown} */
function problemOf(look) {
  try {
    look();
    return null;
  } catch (error) {
    return error;
  }
}

/**
 * Orca's command, next to the program that is running.
 * @param {string} exe
 * @param {NodeJS.Platform} platform
 */
export function commandOf(exe, platform = process.platform) {
  if (platform === 'darwin') return path.posix.join(path.posix.dirname(exe), '..', 'Resources', 'bin', 'orca');
  // Not the orca.cmd beside it: cmd.exe cuts a text at a line break.
  if (platform === 'win32') return path.win32.join(path.win32.dirname(exe), 'resources', 'bin', 'orca.exe');
  return path.posix.join(path.posix.dirname(exe), 'resources', 'bin', 'orca-ide');
}
