// When the pet starts a chat by itself: a few times a day, spread over the hours the owner is there.

/** `day` is the owner's, `count` how many chats it had so far, `failures` how many came to nothing, `nextAt` when the next may come.
 * @typedef {{ day: string, count: number, failures: number, nextAt: number }} ChatDay */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Someone who works past midnight is still in the same day. */
const DAY_STARTS_AT = 5 * HOUR;
/** The day's chats are spread over about this long. */
const SPREAD = 8 * HOUR;
/** Even one that came to nothing can have used some of the owner's plan. */
const MOST_FAILURES = 3;
/** What the owner may choose in a character. More would not be company any more. */
export const MOST_CHATS = 10;

export class ChatTimes {
  #saved;
  #random;

  /** @param {{ saved: { chatDay: ChatDay|null }, random: () => number }} options `saved` outlives a restart of the app */
  constructor({ saved, random }) {
    this.#saved = saved;
    this.#random = random;
  }

  /** Ask only while the owner is there: the first question of a day starts it. @param {number} now @param {number} perDay */
  isDue(now, perDay) {
    if (perDay === 0) return false;
    const today = this.#today(now);
    return today.count < perDay && today.failures < MOST_FAILURES && now >= today.nextAt;
  }

  /** @param {number} now @param {number} perDay */
  started(now, perDay) {
    const today = this.#today(now);
    this.#saved.chatDay = { ...today, count: today.count + 1, nextAt: now + (SPREAD / Math.max(1, perDay)) * this.#between(0.6, 1.4) };
  }

  /** Tried again after a while, a few times a day. @param {number} now */
  failed(now) {
    const today = this.#today(now);
    this.#saved.chatDay = { ...today, failures: today.failures + 1, nextAt: now + HOUR };
  }

  /** @param {number} now @returns {ChatDay} */
  #today(now) {
    const day = dayOf(now);
    const last = this.#saved.chatDay;
    // A clock that was wrong for a while must not put the next chat weeks away.
    if (last?.day === day && last.nextAt - now <= SPREAD * 1.4) return last;
    return (this.#saved.chatDay = { day, count: 0, failures: 0, nextAt: now + this.#between(15, 75) * MINUTE });
  }

  /** @param {number} least @param {number} most */
  #between(least, most) {
    return least + this.#random() * (most - least);
  }
}

/** @param {number} now */
function dayOf(now) {
  const date = new Date(now - DAY_STARTS_AT);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}
