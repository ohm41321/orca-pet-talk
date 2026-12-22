import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Workday } from '../core/workday.js';

/** @import { Stop } from '../core/stop.js' */

const START = 1_800_000_000_000;
const MINUTE = 60_000;

/** @param {Partial<Stop>} [rest] @returns {Stop} */
const stop = (rest) => ({ kind: 'finished', question: '', session: 's', call: null, cwd: '/Code/Shop', at: START, tookMs: null, ...rest });

test('quiet means that nobody works and nothing has just come in', () => {
  const day = new Workday();
  assert.equal(day.isQuiet(START), true);
  day.goesOn('s', START);
  assert.equal(day.isQuiet(START + 10 * MINUTE), false);
  day.stopped(stop({ at: START + 10 * MINUTE }));
  assert.equal(day.isQuiet(START + 12 * MINUTE), false, 'the owner may be reading it');
  assert.equal(day.isQuiet(START + 13 * MINUTE), true);
});

test('an agent that was interrupted does not count as working for ever', () => {
  const day = new Workday();
  day.goesOn('s', START);
  day.goesOn('t', START + 5 * MINUTE);
  assert.equal(day.isQuiet(START + 34 * MINUTE), false);
  assert.equal(day.isQuiet(START + 35 * MINUTE), true);
});

test('old lines copied into a new session file are no work', () => {
  const day = new Workday();
  day.goesOn('s', START - 600 * MINUTE);
  assert.equal(day.isQuiet(START), true);
});

test('the day in a few lines', () => {
  const day = new Workday();
  day.stopped(stop({ at: START - 13 * 60 * MINUTE, cwd: '/Code/Yesterday' }));
  day.stopped(stop());
  day.stopped(stop({ at: START + 60 * MINUTE }));
  day.stopped(stop({ at: START + 70 * MINUTE, kind: 'trouble' }));
  day.stopped(stop({ at: START + 200 * MINUTE, cwd: '/Code/Blog', session: 't' }));
  day.stopped(stop({ at: START + 250 * MINUTE, cwd: '/Code/Asks', kind: 'question', session: 'u' }));
  assert.deepEqual(day.summary(START + 250 * MINUTE), [
    '- Asks: last heard of 1 min ago',
    '- Blog: 1 finished reply, last heard of 50 min ago',
    '- Shop: 2 finished replies, ran into trouble once, last heard of 3 hours ago',
  ]);
});
