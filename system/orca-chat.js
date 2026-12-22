// Sends the owner's answer to the chat the pet spoke for, through Orca's own command.

import { execFile } from 'node:child_process';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isChat } from '../core/speech.js';
import { orcaData } from './paths.js';

/** @import { Labels } from '../core/labels.js' */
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

export class OrcaChat {
  #running;

  /** @param {{ running: () => OrcaProcess|null }} options */
  constructor({ running }) {
    this.#running = running;
  }

  /**
   * The Orca chat a Claude or Codex session belongs to, from Orca's own records. Only reads.
   * @param {string} session
   * @returns {string|null}
   */
  idOfSession(session) {
    if (!session) return null;
    try {
      const db = new DatabaseSync(path.join(orcaData(), 'agent-session-domain.db'), { readOnly: true, timeout: 200 });
      try {
        const id = db.prepare(`
          SELECT r.session_id AS id FROM agent_session_records r, json_each(r.record_json, '$.providerHandleChain') h
          WHERE ?1 IN (json_extract(h.value, '$.handle.sessionId'), json_extract(h.value, '$.handle.threadId'))
          ORDER BY json_extract(r.record_json, '$.updatedAt') DESC LIMIT 1`).get(session)?.id;
        return typeof id === 'string' && isChat(id) ? id : null;
      } finally {
        db.close();
      }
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
    if (shown.ok !== true) return { kind: 'refused', why: shown.error?.message ?? labels.unknown };
    const places = Array.isArray(shown.result?.places) ? shown.result.places : [];
    if (places.some((/** @type {any} */ place) => ['waiting', 'blocked'].includes(place?.state))) return { kind: 'blocked' };
    // One argument, so an answer that starts with a dash is not read as an option.
    const reply = await this.#orca(['agent', 'send', '--id', chat, `--text=${text}`, '--json']);
    if (!reply || LOST_TOUCH.includes(reply.error?.code)) return { kind: 'unsure' };
    if (reply.ok !== true) return { kind: 'refused', why: reply.error?.message ?? labels.unknown };
    return { kind: reply.result?.status === 'accepted' ? 'sent' : 'unsure' };
  }

  /**
   * @param {string[]} args
   * @returns {Promise<any>} what the command printed, or null when it gave no answer in time
   */
  #orca(args) {
    const exe = this.#running()?.exe;
    if (!exe) return Promise.resolve(null);
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOT_OURS.test(name)));
    return new Promise((resolve) => {
      // A refusal ends with an error code and is explained on stdout all the same.
      execFile(commandOf(exe), args, { env, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 26 }, (_error, stdout) => {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          resolve(null);
        }
      });
    });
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
