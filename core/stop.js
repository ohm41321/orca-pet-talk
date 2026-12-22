// An agent stopped and waits for the owner.

import { projectOf } from './project.js';
import { createSpeech } from './speech.js';
import { fill, reword, tidy } from './text.js';

/** @import { Persona } from './persona.js' */
/** @import { Mood, Source, Speech } from './speech.js' */

/**
 * - `question` is what a `question` asks, empty when the session file does not say.
 * - `call` is the tool call that is waiting, for a question with buttons or a plan.
 * - `tookMs` is how long the turn was, when the session file says.
 * @typedef {{ kind: 'finished'|'question'|'plan'|'trouble', question: string, session: string, call: string|null,
 *    cwd: string, at: number, tookMs: number|null }} Stop
 */

/**
 * What the session files tell. `replied`: the owner wrote to the chat, or answered the tool calls named there.
 * @typedef {{ type: 'stopped', stop: Stop } | { type: 'replied', session: string, calls: string[], at: number }} Happening
 */

/** @type {Record<Stop['kind'], { mood: Mood, source: Source }>} */
const KINDS = {
  finished: { mood: 'happy', source: 'finished' },
  question: { mood: 'curious', source: 'question' },
  plan: { mood: 'curious', source: 'question' },
  trouble: { mood: 'worried', source: 'trouble' },
};

/** @param {Stop} stop */
export function needsAnswer(stop) {
  return stop.kind === 'question' || stop.kind === 'plan';
}

/**
 * @param {Stop} stop
 * @param {Persona} persona
 * @returns {Speech}
 */
export function speechFor(stop, persona) {
  const project = projectOf(stop.cwd).name || persona.lines.somewhere;
  const text = tidy(fill(persona.lines[stop.kind], { project, question: reword(stop.question, persona.words) || project }));
  return {
    ...createSpeech({ text, ...KINDS[stop.kind], cwd: stop.cwd, at: stop.at }),
    session: stop.session,
    isBox: stop.call !== null,
  };
}

/** Each wait is counted from the line before it. After the last one the pet lets it go. */
const WAITS_MS = [10, 15, 20, 30].map((minutes) => minutes * 60_000);

/** Questions the owner has not answered yet, and when the pet brings them up again. */
export class OpenQuestions {
  /** `said` counts the reminders so far. @type {{ stop: Stop, said: number, next: number }[]} */
  #open = [];

  /** @param {Stop} stop */
  add(stop) {
    if (!needsAnswer(stop)) return;
    this.#open = this.#open.filter((question) => question.stop.session !== stop.session);
    this.#open.push({ stop, said: 0, next: stop.at + WAITS_MS[0] });
  }

  get isEmpty() {
    return this.#open.length === 0;
  }

  /** @param {string} session */
  contains(session) {
    return this.#open.some((question) => question.stop.session === session);
  }

  /**
   * True when this ended a question. The result of another tool call does not answer a question with buttons.
   * @param {string} session
   * @param {string[]} calls
   */
  replied(session, calls) {
    const before = this.#open.length;
    this.#open = this.#open.filter(
      ({ stop }) => stop.session !== session || (calls.length > 0 && (stop.call === null || !calls.includes(stop.call))),
    );
    return this.#open.length < before;
  }

  /** @param {number} now */
  isDue(now) {
    return this.#open.some((question) => question.next <= now);
  }

  /**
   * The next reminder, one at a time. Ask only when the owner can see or hear it: the levels pass by asking.
   * @param {number} now
   * @param {Persona} persona
   * @returns {{ speech: Speech, level: number }|null}
   */
  reminder(now, persona) {
    const due = this.#open.find((question) => question.next <= now);
    if (!due) return null;
    const { stop } = due;
    const level = ++due.said;
    if (level < WAITS_MS.length) due.next = now + WAITS_MS[level];
    else this.#open = this.#open.filter((question) => question !== due);

    const { reminders } = persona.lines;
    const line = reminders[Math.min(level, reminders.length) - 1];
    // The bubble with the question may be closed by now, so the reminder brings it along.
    const text = tidy(stop.kind === 'question' && stop.question ? `${line} “${reword(stop.question, persona.words)}”` : line);
    const speech = createSpeech({ text, mood: level === 1 ? 'curious' : 'sulky', cwd: stop.cwd, source: 'reminder', at: now });
    return { speech: { ...speech, session: stop.session, isBox: stop.call !== null }, level };
  }
}
