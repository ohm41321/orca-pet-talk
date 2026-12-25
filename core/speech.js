// What the pet says, and which line comes next.

import { projectOf, sameWork } from './project.js';
import { fill, graphemes, tidy } from './text.js';

export { graphemes, tidy };

/** @import { Persona } from './persona.js' */
/** @import { Project } from './project.js' */

/** How the pet feels about a line. The agent picks one with `--mood`.
 * @typedef {'happy'|'sulky'|'shocked'|'thinking'|'worried'|'curious'} Mood */

/** `agent`: written by the working agent through the say command. `own`: the pet's own chat with the owner. `offer`: the pet would
 * like to have such chats, and the owner was not asked yet. The others are fixed lines: an agent that stopped, and a reminder about
 * a question nobody answered.
 * @typedef {'agent'|'own'|'offer'|'finished'|'question'|'trouble'|'reminder'} Source */

/**
 * - `cwd` is the folder the agent's session belongs to.
 * - `session` is the Claude or Codex session that spoke, empty when unknown.
 * - `chat` is the Orca chat that spoke, when the say command knew it.
 * - `isBox`: a question with buttons. Orca only takes its answer in the chat itself.
 * - `stays` until it is answered or closed.
 * - `isBack`: it was on screen before and comes back after another line.
 * @typedef {{ text: string, mood: Mood|null, cwd: string, project: Project, source: Source, at: number,
 *    session: string, chat: string, isBox: boolean, stays: boolean, isBack: boolean }} Speech
 */

/** @type {Mood[]} */
export const MOODS = ['happy', 'sulky', 'shocked', 'thinking', 'worried', 'curious'];

/**
 * @param {{ text: string, mood?: Mood|null, cwd: string, source: Source, at: number }} values
 * @returns {Speech}
 */
export function createSpeech({ text, mood = null, cwd, source, at }) {
  const stays = source !== 'agent' && source !== 'finished';
  return { text, mood, cwd, project: projectOf(cwd), source, at, session: '', chat: '', isBox: false, stays, isBack: false };
}

/**
 * Time to look up from other work and read it.
 * @param {Speech} speech
 */
export function secondsOf(speech) {
  return Math.min(25, Math.max(8, 5 + graphemes(speech.text).length * 0.12));
}

/**
 * Ids end up as arguments of the `orca` command.
 * @param {string} id
 */
export function isChat(id) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{7,99}$/.test(id);
}

/**
 * What the say command writes: the shell's folder, the Claude or Codex session id, the Orca chat id, the mood and "keep"
 * (each may be empty but the folder), then what the pet says.
 * @param {string} contents
 * @param {number} at
 * @param {(session: string) => string|null} sessionFolder
 * @returns {Speech|null}
 */
export function speechFromSayFile(contents, at, sessionFolder = () => null) {
  const [folder, session, chat, mood, keep, ...rest] = contents.split('\n');
  const text = tidy(rest.join('\n'));
  if (!folder || !text) return null;
  return {
    ...createSpeech({ text, mood: MOODS.find((known) => known === mood) ?? null, cwd: sessionFolder(session) ?? folder, source: 'agent', at }),
    session,
    chat: isChat(chat) ? chat : '',
    stays: keep === 'keep',
  };
}

/**
 * What the chat gets when the owner answers in the bubble. The note tells the agent which line is meant, and that the owner
 * is looking at the bubble.
 * @param {Speech} speech
 * @param {string} answer
 * @param {Persona} persona
 */
export function messageFor(speech, answer, persona) {
  return `${answer.trim()}\n\n${fill(persona.lines.answered, { line: tidy(speech.text, 80) })}`;
}

/**
 * The owner wrote to `session`: whether that settles this line.
 * @param {Speech} speech
 * @param {string} session
 * @param {number} at
 */
export function isSettled(speech, session, at) {
  return session !== '' && speech.session === session && speech.at < at && (speech.stays || speech.source !== 'agent');
}

const CAPACITY = 3;
const STAYING_CAPACITY = 12;
const SHELF_LIFE_MS = 10 * 60_000;
/** An agent writes its last line, then its reply. "Finished" right after that would only repeat it. */
const QUIET_AFTER_AGENT_MS = 90_000;

/** Speeches waiting for the pet to be on screen. Lines that stay wait here too while another one is shown. */
export class SpeechQueue {
  /** @type {Speech[]} */
  #waiting = [];
  /** Who spoke in the last moments. @type {Pick<Speech, 'session'|'cwd'|'at'>[]} */
  #lastAgentLines = [];

  get isEmpty() {
    return this.#waiting.length === 0;
  }

  /** @param {Speech} speech */
  add(speech) {
    if (speech.source === 'agent') {
      const { session, cwd, at } = speech;
      this.#lastAgentLines = this.#lastAgentLines.filter((line) => at - line.at < QUIET_AFTER_AGENT_MS);
      // The app's own lines come from no folder, and no agent has said anything with them.
      if (cwd) this.#lastAgentLines.push({ session, cwd, at });
    } else if (speech.source === 'own') {
      this.#waiting = this.#waiting.filter((other) => other.source !== 'own');
    } else {
      this.dropNotices(speech.session);
      // The question itself stays; the agent's own words about it need not stay as well.
      this.#waiting = this.#waiting.map((other) => (speech.stays && other.session === speech.session ? { ...other, stays: false } : other));
    }
    if (speech.source === 'finished' && this.#agentJustSpoke(speech)) return;

    this.#dropExpired(speech.at);
    this.#waiting.push(speech);
    if (this.#waiting.filter((other) => !other.stays).length > CAPACITY) {
      const notice = this.#waiting.findIndex((other) => other.source === 'finished');
      this.#waiting.splice(notice >= 0 ? notice : this.#waiting.findIndex((other) => !other.stays), 1);
    }
    if (this.#waiting.filter((other) => other.stays).length > STAYING_CAPACITY) {
      this.#waiting.splice(this.#waiting.findIndex((other) => other.stays), 1);
    }
  }

  /**
   * The owner wrote to this session: what it was waiting for before that is settled.
   * @param {string} session
   * @param {number} at
   */
  answered(session, at) {
    this.#waiting = this.#waiting.filter((speech) => !isSettled(speech, session, at));
  }

  /**
   * Passing lines first, in order. Then the newest of those that stay.
   * @param {number} now
   * @returns {Speech|null}
   */
  next(now) {
    this.#dropExpired(now);
    const speech =
      this.#waiting.find((other) => !other.stays) ??
      this.#waiting.reduce((/** @type {Speech|null} */ newest, other) => (newest && newest.at >= other.at ? newest : other), null);
    if (speech) this.#waiting.splice(this.#waiting.indexOf(speech), 1);
    return speech;
  }

  /**
   * Whether a line that stays should make room for a while.
   * @param {Speech} shown
   */
  hasNews(shown) {
    return this.#waiting.some((speech) => !speech.stays || speech.at > shown.at);
  }

  /** What the app itself has to say about this session, not what its agent said. @param {string} session */
  dropNotices(session) {
    this.#waiting = this.#waiting.filter((other) => other.source === 'agent' || other.session !== session);
  }

  /** @param {Speech} speech one that was added, and is not to be shown any more */
  drop(speech) {
    this.#waiting = this.#waiting.filter((other) => other !== speech);
  }

  /** @param {Speech} shown */
  putBack(shown) {
    this.#waiting.push({ ...shown, isBack: true });
  }

  /** The pet is not to start chats any more. One that the owner has seen already may come back. */
  dropOpeners() {
    this.#waiting = this.#waiting.filter((speech) => speech.source !== 'own' || speech.isBack);
  }

  /** @param {Source} source */
  dropAll(source) {
    this.#waiting = this.#waiting.filter((speech) => speech.source !== source);
  }

  /** Several agents can be at work in one folder, so the folder counts only where a session is not known. @param {Speech} speech */
  #agentJustSpoke(speech) {
    return this.#lastAgentLines.some(({ session, cwd, at }) => speech.at - at < QUIET_AFTER_AGENT_MS
      && (session && speech.session ? session === speech.session : sameWork(cwd, speech.cwd)));
  }

  /** @param {number} now */
  #dropExpired(now) {
    this.#waiting = this.#waiting.filter((speech) => speech.stays || now - speech.at <= SHELF_LIFE_MS);
  }
}
