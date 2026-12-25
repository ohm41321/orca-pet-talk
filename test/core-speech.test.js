import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readPersona } from '../core/persona.js';
import { SpeechQueue, createSpeech, graphemes, isChat, isSettled, messageFor, secondsOf, speechFromSayFile, tidy } from '../core/speech.js';
import { speechFor } from '../core/stop.js';

/** @import { Speech } from '../core/speech.js' */

/** @param {string} id */
const character = (id) => readPersona(readFileSync(new URL(`../characters/${id}/character.json`, import.meta.url), 'utf8'));
const mochi = character('mochi');
const khanom = character('khanom');

const now = 1_800_000_000_000;
const SECOND = 1000;
const HOUR = 3_600_000;

/** @param {string} text @param {Partial<Speech>} [rest] */
const said = (text, { cwd = '/a', at = now, ...rest } = {}) => ({ ...createSpeech({ text, cwd, source: 'agent', at }), ...rest });
/** Each in a session of its own: a new notice takes the place of the last one of its session. @param {string} text */
const done = (text, cwd = '/a', at = now) => ({ ...createSpeech({ text, cwd, source: 'finished', at }), session: text });
/** @param {string} question */
const asked = (question, session = 's', at = now, cwd = '/a') =>
  speechFor({ kind: 'question', question, session, call: null, cwd, at, tookMs: null }, mochi);
/** @param {Speech[]} speeches */
const queueOf = (...speeches) => {
  const queue = new SpeechQueue();
  for (const speech of speeches) queue.add(speech);
  return queue;
};
/** Everything that is shown from now on, in order. @param {SpeechQueue} queue */
const drain = (queue, at = now) => {
  const texts = [];
  for (let speech = queue.next(at); speech; speech = queue.next(at)) texts.push(speech.text);
  return texts;
};

test('what the say command writes', () => {
  const speech = speechFromSayFile('/Users/me/Code/My App\n\n\n\n\nบั๊กนี้ซ่อนเก่ง\n  จังเลย\n', now);
  assert.equal(speech?.text, 'บั๊กนี้ซ่อนเก่ง จังเลย');
  assert.equal(speech?.project.label, 'My App');
  assert.equal(speech?.source, 'agent');
  assert.equal(speech?.at, now);

  const file = '/x/chat-scratch/0123456789abcdef0123456789abcdef\nabc-1\n01234567-89ab\nhappy\nkeep\nhi';
  const scratch = speechFromSayFile(file, now);
  assert.equal(scratch?.project.label, '');
  assert.equal(scratch?.session, 'abc-1');
  assert.equal(scratch?.chat, '01234567-89ab');
  assert.equal(scratch?.mood, 'happy');
  assert.equal(scratch?.stays, true);
  assert.equal(speechFromSayFile(file, now, (session) => (session === 'abc-1' ? '/c/Other' : null))?.project.label, 'Other');

  const odd = speechFromSayFile('/tmp\n\n--now --all\ngrumpy\n\nhi', now);
  assert.ok(odd, 'an unknown mood is no reason to stay silent');
  assert.equal(odd.chat, '', 'an id that could be read as an option is refused');
  assert.equal(odd.mood, null);
  assert.equal(odd.stays, false);

  for (const contents of ['/tmp\n\n\n\n\n  \n', 'no newline', '\n\n\n\n\nno folder', '']) assert.equal(speechFromSayFile(contents, now), null);
});

test('chat ids', () => {
  for (const id of ['01234567-89ab', 'a_long-ID']) assert.equal(isChat(id), true, id);
  for (const id of ['', 'short', '--now-now', 'has space', 'semi;colon', 'line-break\n', 'x'.repeat(101)]) assert.equal(isChat(id), false, id);
});

test('long Thai is cut between words', () => {
  const text = 'ขนมกำลังทำงานอยู่นะ'.repeat(20);
  const cut = tidy(text, 60);
  assert.ok(graphemes(cut).length <= 60);
  assert.ok(cut.endsWith('…'));
  assert.ok(text.startsWith(cut.slice(0, -1)));
  assert.match(cut, /(ขนม|กำลัง|ทำงาน|อยู่|นะ)…$/);
  assert.equal(tidy('one two three', 9), 'one two…');
  assert.equal(tidy('one two', 7), 'one two');
});

test('text is counted and cut in letters as a reader sees them', () => {
  assert.equal(graphemes('ที่นี่').length, 2);
  assert.equal(tidy('ที่'.repeat(180)), 'ที่'.repeat(180), '180 letters, 540 code points');
  assert.equal(graphemes(tidy('a'.repeat(500), 60)).length, 60, 'one endless word is cut anywhere');
  const family = '👩‍👩‍👧';
  assert.equal(tidy(family.repeat(30), 10), `${family.repeat(9)}…`);
  // The word breaker ends a word before the vowel here, inside the letter ง้ำ.
  const odd = 'ห็ดิใ็สึป้กาง้ำนีไ่แี่ส้ำจิลำสึค้ำวั้หั้ละทจ่มำท้ละปา';
  const letters = graphemes(odd);
  for (let max = 2; max < letters.length; max++) {
    const kept = tidy(odd, max).slice(0, -1);
    assert.equal(letters.slice(0, graphemes(kept).length).join(''), kept, `cut inside a letter at ${max}`);
  }
});

test('time to read grows with the text, within limits', () => {
  assert.equal(secondsOf(said('hi')), 8);
  assert.equal(secondsOf(said('x'.repeat(100))), 17);
  assert.equal(secondsOf(said('ที่'.repeat(100))), 17);
  assert.equal(secondsOf(said('x'.repeat(180))), 25);
});

test('only what waits for the owner stays', () => {
  /** @param {import('../core/speech.js').Source} source */
  const stays = (source) => createSpeech({ text: 'x', cwd: '/a', source, at: now }).stays;
  assert.deepEqual([stays('question'), stays('trouble'), stays('reminder')], [true, true, true]);
  assert.deepEqual([stays('agent'), stays('finished')], [false, false]);
});

test('a notice stays quiet after the agent spoke', () => {
  const soon = now + 30 * SECOND;
  const queue = queueOf(said('own thought'), done('done', '/a', soon), done('done in subfolder', '/a/src', soon), done('other done', '/b', soon));
  assert.deepEqual(drain(queue, now + 31 * SECOND), ['own thought', 'other done']);
  queue.add(done('a little later', '/a', now + 89 * SECOND));
  queue.add(done('done later', '/a', now + 90 * SECOND));
  assert.deepEqual(drain(queue, now + 91 * SECOND), ['done later']);
});

test('only the agent that spoke keeps its own notice quiet', () => {
  const soon = now + 30 * SECOND;
  const queue = queueOf(said('from a', { session: 'a' }), done('a', '/a', soon), done('b', '/a', soon));
  assert.deepEqual(drain(queue, soon), ['from a', 'b'], 'another agent in the same folder has news');
  // A session in the home folder is above every project.
  assert.deepEqual(drain(queueOf(said('from home', { cwd: '/home/me', session: 'h' }), done('b', '/home/me/shop', soon)), soon), ['from home', 'b']);
  assert.deepEqual(drain(queueOf(said('of unknown origin'), done('b', '/a', soon)), soon), ['of unknown origin'], 'then the folder has to do');
  const moved = queueOf(said('from a', { cwd: '/elsewhere', session: 'a' }), done('a', '/a', soon));
  assert.deepEqual(drain(moved, soon), ['from a'], 'wherever its shell is by now');
});

test('a line of the app itself keeps no notice quiet', () => {
  const queue = queueOf(said('hello from the menu', { cwd: '' }), done('done', process.cwd(), now + SECOND), done('below', `${process.cwd()}/shop`, now + SECOND));
  assert.deepEqual(drain(queue, now + SECOND), ['hello from the menu', 'done', 'below']);
});

test('the queue drops notices first and forgets old lines', () => {
  const queue = queueOf(done('n', '/n'), said('1'), said('2'), said('3'));
  assert.equal(queue.next(now)?.text, '1');
  assert.equal(queue.next(now + HOUR), null);
  assert.deepEqual(drain(queueOf(said('1'), done('n', '/n'), said('2'), said('3'))), ['1', '2', '3'], 'even when a line is older');
  assert.deepEqual(drain(queueOf(said('1'), said('2'), said('3'), said('4'))), ['2', '3', '4'], 'then the oldest line');
});

test('no more than twelve lines stay', () => {
  const queue = new SpeechQueue();
  for (let n = 1; n <= 13; n++) queue.add(asked(`q${n}`, `s${n}`, now + n));
  const texts = drain(queue);
  assert.equal(texts.length, 12);
  assert.ok(texts[0].endsWith('q13'));
  assert.ok(texts[11].endsWith('q2'));
});

test('a question is shown even right after the agent spoke', () => {
  const queue = queueOf(said('own thought'), asked('A or B?', 's'), asked('C or D?', 'other'));
  queue.answered('s', now + SECOND);
  assert.equal(queue.next(now)?.text, 'own thought');
  assert.equal(queue.next(now)?.session, 'other', 'an answered question is not shown, one of another chat is');
  assert.equal(queue.isEmpty, true);
});

test('a new notice of a session takes the place of its last one', () => {
  const queue = queueOf(asked('old', 's'), asked('elsewhere', 'other'), asked('new', 's', now + SECOND));
  const texts = drain(queue);
  assert.equal(texts.length, 2);
  assert.ok(texts[0].endsWith('new'));
});

test('a question stays while others pass', () => {
  const question = asked('A or B?');
  const queue = queueOf(question, ...['1', '2', '3', '4'].map((name) => said(name, { cwd: '/b', at: now + SECOND })));
  assert.deepEqual([1, 2, 3].map(() => queue.next(now)?.text), ['2', '3', '4']);
  const later = now + HOUR;
  assert.equal(queue.next(later)?.session, 's', 'a question does not expire');
  assert.equal(queue.hasNews(question), false);
  queue.add(said('chatter', { cwd: '/b', at: later }));
  assert.equal(queue.hasNews(question), true);
  queue.putBack(question);
  assert.equal(queue.next(later)?.text, 'chatter');
  assert.equal(queue.next(later)?.isBack, true);
  assert.equal(question.isBack, false, 'the line on screen is not changed');
});

test('the newest staying line is shown and the older one does not take turns', () => {
  const old = asked('old', '1');
  const recent = asked('new', '2', now + 5 * SECOND);
  const queue = queueOf(recent);
  assert.equal(queue.hasNews(old), true);
  queue.putBack(old);
  assert.equal(queue.next(now)?.session, '2');
  assert.equal(queue.hasNews(recent), false);
});

test('an answer settles only what came before', () => {
  const queue = queueOf(said('ตัดสินใจให้หน่อยค่ะ', { session: 's', stays: true }));
  queue.answered('s', now - 60 * SECOND);
  assert.equal(queue.isEmpty, false, 'an old message read late does not answer a new line');
  queue.answered('', now + 60 * SECOND);
  assert.equal(queue.isEmpty, false);
  queue.answered('s', now + 60 * SECOND);
  assert.equal(queue.isEmpty, true);

  assert.equal(isSettled(said('chatter', { session: 's' }), 's', now + 1), false, 'a passing line needs no answer');
  assert.equal(isSettled(done('done'), 'done', now + 1), true);
  assert.equal(isSettled({ ...done('done'), session: '' }, '', now + 1), false, 'two unknown sessions are not the same one');
});

test("a question takes over from the agent's own kept line", () => {
  const kept = said('ลบเลยไหมคะ', { session: 's', stays: true });
  const queue = queueOf(kept, asked('ลบเลยไหมครับ'));
  assert.equal(queue.next(now)?.stays, false);
  assert.equal(queue.next(now)?.stays, true);
  assert.equal(kept.stays, true, "the caller's line is not changed");
});

test('an answer names the line', () => {
  const speech = said('Delete it?');
  assert.equal(messageFor(speech, ' yes\n', mochi), "yes\n\n(Typed in Mochi's bubble that said “Delete it?”)");
  assert.equal(messageFor(speech, 'ลบเลย', khanom), 'ลบเลย\n\n(พิมพ์ตอบใน bubble ของขนมที่พูดว่า “Delete it?”)');
  assert.ok(messageFor(said('Use $& or {line}?'), 'ok', mochi).includes('“Use $& or {line}?”'));
});

test("the pet's own chat stays, and leaves what agents said alone", () => {
  const own = (/** @type {string} */ text) => createSpeech({ text, cwd: '/b', source: 'own', at: now });
  const queue = queueOf(said('Which one?', { stays: true, at: now - 1 }), own('Tea?'), own('Coffee?'));
  assert.deepEqual(drain(queue, now + HOUR), ['Coffee?', 'Which one?'], 'one chat at a time, and an unknown session is not the same session');
});

test('no more chats: one that was not seen yet is dropped, one that was seen is not', () => {
  const own = (/** @type {string} */ text) => createSpeech({ text, cwd: '/b', source: 'own', at: now });
  const queue = queueOf(said('Which one?', { stays: true }), own('Tea?'));
  queue.dropOpeners();
  assert.deepEqual(drain(queue, now), ['Which one?']);
  queue.putBack(own('Coffee?'));
  queue.dropOpeners();
  assert.deepEqual(drain(queue, now), ['Coffee?']);
});

test('expired lines do not push out a new one', () => {
  const queue = queueOf(said('1'), said('2'), said('3'));
  queue.add(done('new', '/a', now + HOUR));
  assert.equal(queue.next(now + HOUR)?.text, 'new');
});
