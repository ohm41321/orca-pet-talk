// What the agents did lately, as far as the pet can tell from where they stopped. Kept in memory only.

import { projectOf } from './project.js';

/** @import { Stop } from './stop.js' */

const MINUTE = 60_000;
/** An agent that was interrupted never says that it stopped. */
const LONGEST_SILENCE_MS = 30 * MINUTE;
/** The owner may still be reading what just came in, or be writing the next task. */
const JUST_NOW_MS = 3 * MINUTE;
const REMEMBERED_MS = 12 * 60 * MINUTE;
const MOST_PROJECTS = 5;

export class Workday {
  /** When each session at work was last heard of. @type {Map<string, number>} */
  #atWork = new Map();
  /** How the turns of each project ended, one by one: each is forgotten on its own. @type {Map<string, Pick<Stop, 'kind'|'at'>[]>} */
  #projects = new Map();
  #lastNewsAt = -Infinity;

  /** The owner wrote, or a tool came back: the agent goes on. @param {string} session @param {number} at */
  goesOn(session, at) {
    this.#atWork.set(session, at);
    this.#lastNewsAt = Math.max(this.#lastNewsAt, at);
  }

  /** @param {Stop} stop */
  stopped({ session, cwd, kind, at }) {
    this.#atWork.delete(session);
    this.#lastNewsAt = Math.max(this.#lastNewsAt, at);
    const { name } = projectOf(cwd);
    if (!name) return;
    this.#projects.set(name, [...recent(this.#projects.get(name) ?? [], at), { kind, at }]);
  }

  /** No agent is working and nothing has just come in. @param {number} now */
  isQuiet(now) {
    for (const [session, at] of this.#atWork) if (now - at >= LONGEST_SILENCE_MS) this.#atWork.delete(session);
    return this.#atWork.size === 0 && now - this.#lastNewsAt >= JUST_NOW_MS;
  }

  /** One line for each project, the latest first. For the pet's own head, so in English. @param {number} now */
  summary(now) {
    return [...this.#projects]
      .map(([name, stops]) => ({ name, stops: recent(stops, now) }))
      .filter(({ stops }) => stops.length)
      .map(({ name, stops }) => ({ name, stops, at: Math.max(...stops.map((stop) => stop.at)) }))
      .sort((a, b) => b.at - a.at)
      .slice(0, MOST_PROJECTS)
      .map(({ name, stops, at }) => {
        const count = (/** @type {Stop['kind']} */ kind) => stops.filter((stop) => stop.kind === kind).length;
        const [finished, troubles] = [count('finished'), count('trouble')];
        const parts = [];
        if (finished) parts.push(`${finished} finished ${finished === 1 ? 'reply' : 'replies'}`);
        if (troubles) parts.push(`ran into trouble ${troubles === 1 ? 'once' : `${troubles} times`}`);
        return `- ${name}: ${[...parts, `last heard of ${ago(now - at)}`].join(', ')}`;
      });
  }
}

/** @template {{ at: number }} T @param {T[]} stops @param {number} now */
function recent(stops, now) {
  return stops.filter(({ at }) => now - at < REMEMBERED_MS);
}

/** @param {number} ms */
function ago(ms) {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  return minutes < 90 ? `${minutes} min ago` : `${Math.round(minutes / 60)} hours ago`;
}
