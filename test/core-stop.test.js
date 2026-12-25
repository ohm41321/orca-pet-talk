import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readPersona } from '../core/persona.js';
import { OpenQuestions, needsAnswer, speechFor } from '../core/stop.js';

/** @import { Stop } from '../core/stop.js' */

/** @param {string} id */
const character = (id) => readPersona(readFileSync(new URL(`../characters/${id}/character.json`, import.meta.url), 'utf8'));
const mochi = character('mochi');
const khanom = character('khanom');

const now = 1_800_000_000_000;
/** @param {number} minutes */
const after = (minutes) => now + minutes * 60_000;
/** @param {Stop['kind']} kind @param {Partial<Stop>} [rest] @returns {Stop} */
const stop = (kind, rest) => ({ kind, question: '', session: 's', call: null, cwd: '/c/shop', at: now, tookMs: null, ...rest });

test('what the pet says when an agent stops', () => {
  const finished = speechFor(stop('finished'), mochi);
  assert.equal(finished.text, 'shop is done! Come and have a look?');
  assert.deepEqual([finished.mood, finished.source, finished.session, finished.at], ['happy', 'finished', 's', now]);
  const plan = speechFor(stop('plan', { call: 'toolu_1' }), mochi);
  assert.equal(plan.text, 'The plan for shop is ready. It waits for your OK.');
  assert.deepEqual([plan.mood, plan.source, plan.isBox], ['curious', 'question', true]);
  const trouble = speechFor(stop('trouble'), mochi);
  assert.deepEqual([trouble.mood, trouble.source, trouble.stays, trouble.isBox], ['worried', 'trouble', true, false]);
  assert.deepEqual((/** @type {Stop['kind'][]} */ (['finished', 'question', 'plan', 'trouble'])).map((kind) => needsAnswer(stop(kind))), [false, true, true, false]);
});

test('a folder or a question that says nothing has a stand-in', () => {
  const scratch = '/x/0123456789abcdef0123456789abcdef';
  assert.equal(speechFor(stop('finished', { cwd: scratch }), mochi).text, 'your work is done! Come and have a look?');
  assert.equal(speechFor(stop('question'), mochi).text, 'I have a question for you: shop');
});

test('a question is said as it was written', () => {
  const persona = { ...mochi, lines: { ...mochi.lines, question: '{project} asks: {question}' } };
  const question = 'Replace {project} and $& with $1?';
  assert.equal(speechFor(stop('question', { question }), persona).text, `shop asks: ${question}`);
});

test('a question is asked in the words of the pet', () => {
  const persona = { ...khanom, words: { ผม: 'ขนม', ครับ: '', คะ: '', ทรงผม: 'ทรงผม', คะแนน: 'คะแนน', I: 'Khanom' } };
  const said = (/** @type {string} */ question) => speechFor(stop('question', { question }), persona).text;
  assert.equal(said('ให้ผม merge เลยไหมครับ?'), 'มีเรื่องถามหน่อย: ให้ขนม merge เลยไหม?');
  assert.equal(said('ถ้าตกลง ผมจะ copy แล้วผมขอ merge นะ'), 'มีเรื่องถามหน่อย: ถ้าตกลง ขนมจะ copy แล้วขนมขอ merge นะ', 'Intl takes ผมจะ for one word');
  assert.equal(said('รวมคะแนนกับแก้ทรงผมด้วยไหมคะ'), 'มีเรื่องถามหน่อย: รวมคะแนนกับแก้ทรงผมด้วยไหม', 'the longest counts');
  assert.equal(said('Shall I merge IDEAS.md?'), 'มีเรื่องถามหน่อย: Shall Khanom merge IDEAS.md?', 'not inside a word where words have spaces');
  assert.equal(said('ใช้ชื่อ "ผมอยู่ในรั้ว" ตามที่ผมเสนอไหม'), 'มีเรื่องถามหน่อย: ใช้ชื่อ "ผมอยู่ในรั้ว" ตามที่ขนมเสนอไหม', 'a name stays');
  assert.equal(speechFor(stop('question', { question: 'ครับ' }), persona).text, 'มีเรื่องถามหน่อย: shop');

  const questions = new OpenQuestions();
  questions.add(stop('question', { question: 'ให้ผมลบไหมครับ' }));
  assert.equal(questions.reminder(after(10), persona)?.speech.text, `${khanom.lines.reminders[0]} “ให้ขนมลบไหม”`);
});

test('reminders get sulkier and then stop', () => {
  const questions = new OpenQuestions();
  questions.add(stop('question', { question: 'A or B?' }));
  assert.equal(questions.reminder(after(9), mochi), null);
  assert.equal(questions.isDue(after(9)), false);
  assert.equal(questions.isDue(after(10)), true);
  const first = questions.reminder(after(10), mochi);
  assert.equal(first?.level, 1);
  assert.equal(first?.speech.session, 's');
  assert.equal(first?.speech.stays, true);
  assert.equal(first?.speech.mood, 'curious');
  assert.equal(first?.speech.text, `${mochi.lines.reminders[0]} “A or B?”`);
  assert.equal(questions.reminder(after(24), mochi), null);
  // The owner was away for hours: one line on return, not all of them at once.
  assert.equal(questions.reminder(after(300), mochi)?.speech.mood, 'sulky');
  assert.equal(questions.reminder(after(301), mochi), null);
  assert.equal(questions.reminder(after(320), mochi)?.level, 3);
  assert.equal(questions.reminder(after(350), mochi)?.level, 4);
  assert.equal(questions.reminder(after(9999), mochi), null);
  assert.equal(questions.contains('s'), false);
  for (const persona of [mochi, khanom]) assert.equal(persona.lines.reminders.length, 4, 'one for each wait');
});

test('a character may have fewer lines than there are reminders', () => {
  const short = { ...mochi, lines: { ...mochi.lines, reminders: ['Hey.'] } };
  const questions = new OpenQuestions();
  questions.add(stop('plan', { call: 'toolu_1' }));
  assert.equal(questions.reminder(after(10), short)?.speech.text, 'Hey.');
  const second = questions.reminder(after(30), short);
  assert.equal(second?.speech.text, 'Hey.');
  assert.equal(second?.speech.isBox, true);
});

test('the owner can ask for an open question, and the next reminder counts from there', () => {
  const questions = new OpenQuestions();
  assert.equal(questions.open(after(0), mochi, null), null);
  questions.add(stop('question', { question: 'A or B?', session: 'a' }));
  questions.add(stop('plan', { session: 'b', call: 'toolu_1', at: after(1) }));
  const newest = questions.open(after(5), mochi, null);
  assert.deepEqual([newest?.session, newest?.isBox, newest?.stays, newest?.at], ['b', true, true, after(5)]);
  const other = questions.open(after(6), mochi, 'b');
  assert.equal(other?.text, speechFor(stop('question', { question: 'A or B?' }), mochi).text, 'in the words it was asked in first');
  assert.equal(questions.open(after(6), mochi, 'a')?.session, 'b', 'round again');
  assert.equal(questions.isDue(after(15)), false);
  assert.equal(questions.reminder(after(16), mochi)?.speech.session, 'a');
  questions.replied('b', ['toolu_1']);
  assert.equal(questions.open(after(17), mochi, 'a'), null, 'it is the only one, and on screen');
});

test('after the last reminder a question can be asked for until the day is over', () => {
  const questions = new OpenQuestions();
  questions.add(stop('question', { question: 'A or B?' }));
  for (const minutes of [10, 25, 45, 75]) assert.ok(questions.reminder(after(minutes), mochi));
  assert.equal(questions.isEmpty, true, 'the pet does not wait for it any more');
  assert.ok(questions.open(after(23 * 60), mochi, null));
  assert.equal(questions.isDue(after(9999)), false, 'and does not begin to remind again');
  assert.equal(questions.open(after(24 * 60), mochi, null), null);
});

test('an answer stops the reminders', () => {
  const questions = new OpenQuestions();
  questions.add(stop('finished', { session: 'done' }));
  assert.equal(questions.contains('done'), false);
  questions.add(stop('question', { question: '?', session: 'box', call: 'toolu_1' }));
  assert.equal(questions.replied('box', ['toolu_other']), false, 'a parallel tool finished, nobody answered');
  assert.equal(questions.replied('another', []), false);
  assert.equal(questions.replied('box', ['toolu_1']), true);
  questions.add(stop('question', { question: '?', session: 'text' }));
  assert.equal(questions.replied('text', ['toolu_1']), false);
  assert.equal(questions.replied('text', []), true);
  assert.equal(questions.reminder(after(60), mochi), null);
});

test('a question that is ignored does not come up again, and the others do', () => {
  const questions = new OpenQuestions();
  questions.add(stop('question', { question: 'A or B?', session: 'a' }));
  questions.add(stop('plan', { session: 'b', call: 'toolu_1' }));
  questions.ignore('a');
  assert.deepEqual([questions.contains('a'), questions.contains('b')], [false, true]);
  assert.equal(questions.reminder(after(60), mochi)?.speech.session, 'b');
  assert.equal(questions.isDue(after(60)), false);
  assert.equal(questions.open(after(61), mochi, 'b'), null, 'a click on the pet does not bring it back either');
  questions.ignore('b');
  questions.ignore('never asked');
  assert.equal(questions.isEmpty, true);
  questions.add(stop('question', { question: 'C or D?', session: 'a', at: after(70) }));
  assert.equal(questions.contains('a'), true, 'the next one of that chat is another question');
});

test('a session has one open question, the last one', () => {
  const questions = new OpenQuestions();
  questions.add(stop('question', { question: 'old?' }));
  questions.add(stop('question', { question: 'new?', at: after(5) }));
  assert.equal(questions.isDue(after(10)), false);
  assert.match(questions.reminder(after(15), mochi)?.speech.text ?? '', /“new\?”$/);
  assert.equal(questions.isDue(after(29)), false);
});
