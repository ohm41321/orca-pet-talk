import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexNews, codexSession } from '../core/transcript.js';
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

test('what is older than twelve hours does not count, also in a project that goes on', () => {
  const HOUR = 60 * MINUTE;
  const day = new Workday();
  for (let i = 0; i < 9; i += 1) day.stopped(stop({ at: START + i * MINUTE }));
  day.stopped(stop({ at: START + 1 * HOUR, kind: 'trouble' }));
  day.stopped(stop({ at: START + 12 * HOUR }));
  assert.deepEqual(day.summary(START + 12 * HOUR), ['- Shop: 9 finished replies, ran into trouble once, last heard of 1 min ago'],
    'the first one is twelve hours old by now');
  assert.deepEqual(day.summary(START + 13 * HOUR), ['- Shop: 1 finished reply, last heard of 60 min ago']);
  assert.deepEqual(day.summary(START + 24 * HOUR), []);
  day.stopped(stop({ at: START + 40 * HOUR }));
  assert.deepEqual(day.summary(START + 40 * HOUR), ['- Shop: 1 finished reply, last heard of 1 min ago']);
});

test('news that comes late does not make a project older', () => {
  const day = new Workday();
  day.stopped(stop({ at: START }));
  day.stopped(stop({ at: START - 5 * MINUTE, session: 't' }));
  assert.deepEqual(day.summary(START + 10 * MINUTE), ['- Shop: 2 finished replies, last heard of 10 min ago']);
});

test('the work of Codex counts like that of Claude', () => {
  const session = codexSession('{"type":"session_meta","payload":{"id":"t1","cwd":"/Code/Only Codex","source":"vscode"}}');
  assert.ok(session);
  const day = new Workday();
  const HOUR = 60 * MINUTE;
  for (const at of [...Array(9).keys()].map((i) => START + i * MINUTE).concat(START + 40 * HOUR)) {
    const line = { type: 'event_msg', timestamp: new Date(at).toISOString(), payload: { type: 'task_complete', last_agent_message: 'Done.' } };
    const news = codexNews(JSON.stringify(line), session, at);
    assert.equal(news?.type, 'stopped');
    if (news?.type === 'stopped') day.stopped(news.stop);
  }
  assert.deepEqual(day.summary(START + 40 * HOUR), ['- Only Codex: 1 finished reply, last heard of 1 min ago']);
});
