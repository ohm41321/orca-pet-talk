// When the pet starts a chat by itself: a few times a day, spread over the hours the owner is there.

/** `day` is the owner's, `count` how many chats it had so far, `nextAt` when the next one may come.
 * @typedef {{ day: string, count: number, nextAt: number }} ChatDay */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Someone who works past midnight is still in the same day. */
const DAY_STARTS_AT = 5 * HOUR;
/** The day's chats are spread over about this long. */
const SPREAD = 8 * HOUR;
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
    return today.count < perDay && now >= today.nextAt;
  }

  /** @param {number} now @param {number} perDay */
  started(now, perDay) {
    const { day, count } = this.#today(now);
    this.#saved.chatDay = { day, count: count + 1, nextAt: now + (SPREAD / Math.max(1, perDay)) * this.#between(0.6, 1.4) };
  }

  /** It cost nothing or next to nothing, so it does not count, but it is not tried again at once. @param {number} now */
  failed(now) {
    this.#saved.chatDay = { ...this.#today(now), nextAt: now + HOUR };
  }

  /** @param {number} now @returns {ChatDay} */
  #today(now) {
    const day = dayOf(now);
    const last = this.#saved.chatDay;
    // A clock that was wrong for a while must not put the next chat weeks away.
    if (last?.day === day && last.nextAt - now <= SPREAD * 1.4) return last;
    return (this.#saved.chatDay = { day, count: 0, nextAt: now + this.#between(15, 75) * MINUTE });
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
