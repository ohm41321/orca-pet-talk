// Reads the moments an agent stops, and the moments its owner replies, out of Claude Code and Codex session files.
// The files are large and every write is read, so a line is searched for a few words before it is parsed.

import os from 'node:os';
import { isSameFolder } from './project.js';

/** @import { Happening, Stop } from './stop.js' */

/** Resumed and forked sessions copy old lines into new files; only something that just happened is news. */
const FRESH_MS = 120_000;

/** Sessions a person is looking at. Scripts that call Claude in the background use other entry points. */
const CLAUDE_ENTRYPOINTS = ['orca', 'cli'];

/**
 * The folder a Claude session was started in, from the beginning of its file. A session started in the home folder has no
 * project of its own, so the agent's current folder says more.
 * @param {string} head
 * @returns {string|null}
 */
export function claudeFolder(head, home = os.homedir()) {
  for (const line of head.split('\n')) {
    const cwd = line.includes('"cwd"') ? parse(line)?.cwd : undefined;
    if (typeof cwd === 'string') return isSameFolder(cwd, home) ? null : cwd;
  }
  return null;
}

/**
 * @param {string} line
 * @param {string|null} folder the one from `claudeFolder`
 * @param {number} now
 * @returns {Happening|null}
 */
export function claudeNews(line, folder, now) {
  if (line.includes('"type":"user"')) return claudeReply(line);
  const stop = claudeStop(line, folder, now);
  return stop && { type: 'stopped', stop };
}

/**
 * A finished background task and the summary of a long chat are written as user lines too, but nobody replied.
 * @param {string} line
 * @returns {Happening|null}
 */
function claudeReply(line) {
  const entry = parse(line);
  if (entry?.type !== 'user' || entry.isSidechain === true || entry.isMeta === true || entry.isCompactSummary === true) return null;
  if (entry.origin?.kind === 'task-notification') return null;
  // From a script. Not a list of where people are: the owner may go on with a chat in an editor, and not to hear them would be worse.
  if (text(entry.entrypoint).startsWith('sdk-')) return null;
  const at = time(entry.timestamp);
  const content = entry.message?.content;
  if (typeof entry.sessionId !== 'string' || at === null || content === undefined) return null;
  const calls = list(content)
    .filter((block) => block?.type === 'tool_result')
    .map((block) => block.tool_use_id)
    .filter((id) => typeof id === 'string');
  return { type: 'replied', session: entry.sessionId, calls, at };
}

/**
 * @param {string} line
 * @param {string|null} folder
 * @param {number} now
 * @returns {Stop|null}
 */
function claudeStop(line, folder, now) {
  if (!line.includes('"assistant"')) return null;
  if (!['end_turn', 'AskUserQuestion', 'ExitPlanMode', 'isApiErrorMessage'].some((word) => line.includes(word))) return null;
  const entry = parse(line);
  if (entry?.type !== 'assistant' || entry.isSidechain === true || !CLAUDE_ENTRYPOINTS.includes(entry.entrypoint)) return null;
  const cwd = folder ?? entry.cwd;
  const at = time(entry.timestamp);
  const blocks = entry.message?.content;
  if (typeof entry.sessionId !== 'string' || typeof cwd !== 'string' || !isFresh(at, now) || !Array.isArray(blocks)) return null;

  /** @param {Stop['kind']} kind @param {string} [question] @param {unknown} [call] @returns {Stop} */
  const stop = (kind, question = '', call) => ({
    kind, question, session: entry.sessionId, call: typeof call === 'string' ? call : null, cwd, at, tookMs: null,
  });

  if (entry.isApiErrorMessage === true) return stop('trouble');
  for (const block of blocks) {
    if (block?.type !== 'tool_use') continue;
    if (block.name === 'ExitPlanMode') return stop('plan', '', block.id);
    if (block.name === 'AskUserQuestion') return stop('question', text(list(block.input?.questions)[0]?.question), block.id);
  }
  // The thinking and the text of one last message are separate lines that both say end_turn.
  const reply = blocks.findLast((block) => block?.type === 'text')?.text;
  if (entry.message.stop_reason !== 'end_turn' || typeof reply !== 'string') return null;
  const question = questionAtEnd(reply);
  return question === null ? stop('finished') : stop('question', question);
}

/** @typedef {{ id: string, cwd: string, isSubagent: boolean }} CodexSession */

/**
 * @param {string} firstLine of a Codex session file
 * @returns {CodexSession|null}
 */
export function codexSession(firstLine) {
  const entry = parse(firstLine);
  const payload = entry?.payload;
  if (entry?.type !== 'session_meta' || typeof payload?.cwd !== 'string') return null;
  return {
    id: text(payload.id),
    cwd: payload.cwd,
    isSubagent: payload.thread_source === 'subagent' || payload.source?.subagent !== undefined,
  };
}

/**
 * @param {string} line
 * @param {CodexSession} session
 * @param {number} now
 * @returns {Happening|null}
 */
export function codexNews(line, session, now) {
  if (session.isSubagent) return null;
  if (!['"task_complete"', '"request_user_input', '"task_started"', '"user"'].some((word) => line.includes(word))) return null;
  const entry = parse(line);
  const payload = entry?.payload;
  const at = time(entry?.timestamp);
  if (typeof payload !== 'object' || payload === null || at === null) return null;

  /** @param {string|null} question @param {number|null} tookMs @returns {Happening|null} */
  const stopped = (question, tookMs = null) => {
    if (!isFresh(at, now)) return null;
    const kind = question === null ? 'finished' : 'question';
    return { type: 'stopped', stop: { kind, question: question ?? '', session: session.id, call: null, cwd: session.cwd, at, tookMs } };
  };

  switch (`${entry.type} ${payload.type}`) {
    case 'event_msg task_started':
      return { type: 'replied', session: session.id, calls: [], at };
    case 'response_item message':
      return payload.role === 'user' ? { type: 'replied', session: session.id, calls: [], at } : null;
    case 'response_item function_call': {
      if (!text(payload.name).startsWith('request_user_input')) return null;
      const first = list(parse(text(payload.arguments))?.questions)[0];
      return stopped(text(first?.title ?? first?.question));
    }
    case 'event_msg task_complete':
      return stopped(questionAtEnd(text(payload.last_agent_message)), typeof payload.duration_ms === 'number' ? payload.duration_ms : null);
    default:
      return null;
  }
}

/**
 * The last line of a reply when it asks the owner something. Tried on 730 real replies: 1 in 20 ends like this.
 * @param {string} reply
 * @returns {string|null}
 */
export function questionAtEnd(reply) {
  const last = reply.split(/[\n\v\f\r\x85\u2028\u2029]/).findLast((line) => /\p{L}/u.test(line));
  if (last === undefined) return null;
  const line = last.replace(/[*`_#>]/g, '').trim();
  const asks = /[?？]["”)\s]*$|(ไหม|มั้ย)\s*(ครับ|คะ|[?？])|(ไหม|มั้ย|หรือเปล่า|หรือไม่|หรือยัง|ข้อไหน|แบบไหน|อันไหน|ทางไหน|ตัวไหน|ยังไงดี|อะไรดี)(ครับ|คะ|ค่ะ|นะ|ดี|\s)*$/;
  return asks.test(line) ? line : null;
}

/** @param {number|null} at @param {number} now @returns {at is number} */
function isFresh(at, now) {
  return at !== null && now - at < FRESH_MS;
}

/**
 * The object on a line, or null: a line can be cut short or hold something else.
 * @param {string} line
 * @returns {any}
 */
function parse(line) {
  try {
    const value = JSON.parse(line);
    return typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** @param {unknown} value @returns {any[]} */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** @param {unknown} value */
function text(value) {
  return typeof value === 'string' ? value : '';
}

/** @param {unknown} value */
function time(value) {
  const at = Date.parse(text(value));
  return Number.isNaN(at) ? null : at;
}
