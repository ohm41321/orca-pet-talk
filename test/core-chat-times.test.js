import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatTimes } from '../core/chat-times.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A Tuesday, in the time of this computer. */
const at = (/** @type {number} */ hour, minute = 0, day = 22) => new Date(2026, 11, day, hour, minute).getTime();

/** @param {number} random */
function plan(random, saved = { chatDay: /** @type {import('../core/chat-times.js').ChatDay|null} */ (null) }) {
  return { times: new ChatTimes({ saved, random: () => random }), saved };
}

/** When the chats of a day come, for an owner who is there from `from` to `to`. @param {ChatTimes} times @param {number} perDay */
function chatsOf(times, perDay, from = at(9), to = at(23)) {
  const chats = [];
  for (let now = from; now < to; now += MINUTE) {
    if (!times.isDue(now, perDay)) continue;
    times.started(now, perDay);
    chats.push(now);
  }
  return chats;
}

test('never more than chosen, and not one after the other', () => {
  for (const random of [0, 0.5, 0.999]) {
    for (const perDay of [1, 3, 5, 10]) {
      const chats = chatsOf(plan(random).times, perDay);
      assert.equal(chats.length, perDay, `${perDay} a day fit into a long one`);
      assert.ok(chats[0] - at(9) >= 15 * MINUTE && chats[0] - at(9) <= 76 * MINUTE, 'not right after good morning');
      for (let i = 1; i < chats.length; i++) assert.ok(chats[i] - chats[i - 1] >= (8 * HOUR / perDay) * 0.6);
    }
  }
});

test('three fit into a day of work', () => {
  assert.equal(chatsOf(plan(0.5).times, 3, at(9), at(17)).length, 3);
});

test('off is off', () => {
  const { times, saved } = plan(0);
  assert.deepEqual(chatsOf(times, 0), []);
  assert.equal(saved.chatDay, null);
});

test('a restart of the app does not begin the day again', () => {
  const { times, saved } = plan(0);
  assert.equal(chatsOf(times, 1, at(9), at(12)).length, 1);
  assert.equal(chatsOf(plan(0, saved).times, 1, at(12), at(23)).length, 0);
});

test('a new day begins in the morning, not at midnight', () => {
  const { times } = plan(0);
  assert.equal(chatsOf(times, 1, at(20), at(24)).length, 1);
  assert.equal(chatsOf(times, 1, at(0, 0, 23), at(4, 59, 23)).length, 0);
  assert.equal(chatsOf(times, 1, at(5, 0, 23), at(12, 0, 23)).length, 1);
});

test('one that failed does not count, and is tried again an hour later', () => {
  const { times, saved } = plan(0);
  times.isDue(at(9), 1);
  assert.equal(times.isDue(at(10), 1), true);
  times.failed(at(10));
  assert.equal(times.isDue(at(10, 59), 1), false);
  assert.equal(times.isDue(at(11), 1), true);
  assert.equal(saved.chatDay?.count, 0);
});

test('a day on which nothing works is given up after three tries', () => {
  const { times } = plan(0);
  const tries = (/** @type {number} */ from, /** @type {number} */ to) => {
    let count = 0;
    for (let now = from; now < to; now += MINUTE) if (times.isDue(now, 3)) times.failed(now), count++;
    return count;
  };
  assert.equal(tries(at(9), at(23)), 3);
  assert.equal(tries(at(9, 0, 23), at(23, 0, 23)), 3, 'the next day is a new one');
});

test('a clock that was wrong does not silence the pet', () => {
  const { times } = plan(0, { chatDay: { day: '2026-12-22', count: 0, failures: 0, nextAt: at(9, 0, 30) } });
  assert.equal(chatsOf(times, 1).length, 1);
});
