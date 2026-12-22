import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LABELS } from '../core/labels.js';
import { LINES } from '../core/lines.js';
import { PersonaError, fill, labelsOf, readPersona, recordings } from '../core/persona.js';
import { MOODS } from '../core/speech.js';

/** @param {string} id one of the characters that come with the app */
const json = (id) => readFileSync(new URL(`../characters/${id}/character.json`, import.meta.url), 'utf8');
const good = json('mochi');
const mochi = readPersona(good);

/**
 * What is said about a character after `change`, or null when nothing is wrong.
 * @param {(character: any) => void} change
 */
function problem(change) {
  const character = JSON.parse(good);
  change(character);
  return problemIn(JSON.stringify(character));
}

/** @param {string} text */
function problemIn(text) {
  try {
    readPersona(text);
    return null;
  } catch (error) {
    assert.ok(error instanceof PersonaError, `not a PersonaError: ${error}`);
    return error.message;
  }
}

test('the characters that come with the app are read as they are written', () => {
  for (const id of ['mochi', 'khanom']) assert.deepEqual(readPersona(json(id)), { chatsPerDay: 0, words: {}, ...JSON.parse(json(id)) });
  assert.equal(problemIn(`\uFEFF${good}`), null, 'Notepad saves with a byte order mark');
  assert.equal(labelsOf(mochi), LABELS.en);
  assert.equal(problem((character) => delete character.voice), null, 'recordings are optional');
});

test('a mistake in the id or the name is named: both end up in paths and shell commands', () => {
  for (const id of ['../x', 'a b', 'A', '', '-x', 'x;y', 'mochi\n', 'x'.repeat(31)]) {
    assert.match(problem((character) => (character.id = id)) ?? '', /^id: 2 to 30/, id);
  }
  for (const name of ['a/b', '', '$(id)', 'a&b', ' x', 'x ', 'a\nb', '\u0D4E/', 'a\u200Db', 'x'.repeat(31)]) {
    assert.match(problem((character) => (character.name = name)) ?? '', /^name: 1 to 30/, name);
  }
  for (const name of ['โมจิ 2', 'Jean-Luc', 'E\u0301va', 'ที่'.repeat(30)]) {
    assert.equal(problem((character) => (character.name = name)), null, name);
  }
});

test('a wrong language is named', () => {
  for (const language of ['xx', 'constructor']) {
    assert.equal(problem((character) => (character.language = language)), 'language: one of en, th');
  }
});

test('a missing field or a wrong type is named', () => {
  for (const field of ['id', 'name', 'language', 'lines']) {
    if (field !== 'lines') assert.equal(problem((character) => delete character[field]), `${field}: missing`);
    assert.match(problem((character) => (character[field] = 7)) ?? '', new RegExp(`^${field}: must be `));
    assert.match(problem((character) => (character[field] = null)) ?? '', new RegExp(`^${field}: must be `));
  }
  for (const key of Object.keys(mochi.lines)) {
    assert.match(problem((character) => (character.lines[key] = { a: 1 })) ?? '', new RegExp(`^lines\\.${key}: must be `));
  }
  assert.equal(problem((character) => (character.lines.reminders = [])), 'lines.reminders: at least one line');
  assert.equal(problem((character) => (character.lines.reminders[1] = 3)), 'lines.reminders[1]: must be text');
  assert.match(problem((character) => (character.voice = [])) ?? '', /^voice: must be an object/);
  assert.match(problem((character) => (character.voice.hello = 'Hi')) ?? '', /^voice\.hello: must be a list/);
  for (const text of ['', '{', 'null', '[]', '"mochi"']) assert.match(problemIn(text) ?? '', /^character\.json: /, text);
});

test('a name and a language are enough: every line that is left out has one to stand in', () => {
  assert.deepEqual(Object.keys(LINES), Object.keys(LABELS));
  for (const [language, lines] of Object.entries(LINES)) {
    const all = readPersona(JSON.stringify({ id: 'poko', name: 'Poko', language }));
    assert.deepEqual(Object.keys(all.lines), Object.keys(mochi.lines), language);
    assert.equal(all.lines.finished, lines.finished);
    assert.equal(all.lines.reminders.length, 4);
    assert.ok(all.lines.poked.length > 1 && all.lines.dragged.length > 1, 'more than one, so that they can take turns');
    assert.ok(all.lines.test.includes('Poko') && all.lines.answered.includes('Poko'), 'the name is filled in');
    assert.doesNotMatch(JSON.stringify(all), /\{name\}/);

    const some = readPersona(JSON.stringify({ id: 'poko', name: 'Poko', language, lines: { sent: 'Off it goes!' } }));
    assert.deepEqual(some.lines, { ...all.lines, sent: 'Off it goes!' });
  }
});

test('a character may keep quiet when it is touched', () => {
  assert.equal(problem((character) => (character.lines.poked = 'Hey!')), 'lines.poked: must be a list, [ … ]');
  assert.equal(problem((character) => (character.lines.dragged = ['Whee, {project}!']))?.split(' ')[0], 'lines.dragged[0]:');
  assert.equal(problem((character) => Object.assign(character.lines, { poked: [], dragged: [] })), null);
});

test('how often the pet starts a chat is a small whole number', () => {
  for (const times of ['3', 1.5, -1, 11, null]) {
    const expected = times === null ? null : 'chatsPerDay: a whole number from 0 to 10';
    assert.equal(problem((character) => (character.chatsPerDay = times)), expected, String(times));
  }
  assert.equal(readPersona(JSON.stringify({ ...JSON.parse(good), chatsPerDay: 3 })).chatsPerDay, 3);
});

test('words the pet would not use are pairs of text, and the second may be empty', () => {
  assert.equal(problem((character) => (character.words = { ผม: 'โมจิ', ครับ: '' })), null);
  assert.equal(problem((character) => (character.words = ['ผม'])), 'words: must be an object, { … }');
  assert.equal(problem((character) => (character.words = { ผม: 1 })), 'words.ผม: must be text');
  assert.equal(problem((character) => (character.words = { ' ': 'x' })), 'words. : must not be empty');
});

test('a misspelt field is named, because leaving one out is no mistake', () => {
  assert.match(problem((character) => (character.lines.finishd = 'Done!')) ?? '', /^lines: "finishd" is not one of finished, /);
  assert.match(problem((character) => (character.line = {})) ?? '', /^character\.json: "line" is not one of id, name, /);
  assert.match(problemIn(good.replace('"sent"', '"__proto__"')) ?? '', /^lines: "__proto__" is not one of /);
});

test('a slot that is needed, unknown or out of place is named', () => {
  assert.equal(problem((character) => (character.lines.question = 'Hm?')), 'lines.question: must contain {question}');
  assert.equal(problem((character) => (character.lines.refused = 'No.')), 'lines.refused: must contain {reason}');
  assert.equal(problem((character) => (character.lines.answered = 'Yes.')), 'lines.answered: must contain {line}');
  assert.match(problem((character) => (character.lines.finished = '{projct} is done')) ?? '', /^lines\.finished: \{projct\} is unknown, only \{project\}/);
  assert.match(problem((character) => (character.lines.plan = '{question}')) ?? '', /^lines\.plan: \{question\} is unknown/);
  assert.match(problem((character) => (character.lines.sent = 'Sent to {project}')) ?? '', /^lines\.sent: \{project\} is unknown, nothing/);
  assert.match(problem((character) => (character.lines.reminders[2] = 'And {project}?')) ?? '', /^lines\.reminders\[2\]: \{project\} is unknown/);
  assert.match(problem((character) => (character.voice.finished = ['{project} is done'])) ?? '', /^voice\.finished\[0\]: \{project\} is unknown/);
  assert.equal(problem((character) => (character.lines.question = '{project} asks: {question}')), null);
  assert.equal(problem((character) => (character.lines.finished = 'All done!')), null, 'the project may be left out');
});

test('an empty line, a line break and a control character are refused in everything the pet says', () => {
  /** @type {[string, (character: any, text: string) => void][]} */
  const places = [
    ['lines.sent', (character, text) => (character.lines.sent = text)],
    ['lines.somewhere', (character, text) => (character.lines.somewhere = text)],
    ['lines.reminders[0]', (character, text) => (character.lines.reminders[0] = text)],
    ['voice.hello[0]', (character, text) => (character.voice.hello = [text])],
  ];
  for (const [field, put] of places) {
    for (const text of ['', '  ', '\n', '\u3000']) {
      assert.equal(problem((character) => put(character, text)), `${field}: must not be empty`);
    }
    for (const text of ['a\nb', 'a\rb', 'a\tb', 'a\0', '\u001b[31mred', 'a\u0085b', 'a\u2028b']) {
      assert.equal(problem((character) => put(character, text)), `${field}: must be one line without control characters`);
    }
  }
});

test('the kinds of recordings are fixed, because they become file names', () => {
  for (const kind of ['../../x', 'reminder', 'constructor', '']) {
    const message = problem((character) => (character.voice = { [kind]: ['hi'] }));
    assert.equal(message, `voice: ${JSON.stringify(kind)} is not one of finished, question, trouble, hello`);
  }
  assert.match(problemIn(good.replace('"hello"', '"__proto__"')) ?? '', /^voice: "__proto__" is not one of/);
});

test('recordings', () => {
  const all = recordings(mochi);
  assert.deepEqual(all.filter(({ file }) => file.startsWith('reminder-')).map(({ text }) => text), mochi.lines.reminders);
  assert.deepEqual(all[0], { file: 'finished-1', text: mochi.voice?.finished[0] });
  assert.deepEqual(all.map(({ file }) => file), [
    'finished-1', 'hello-1', 'question-1', 'reminder-1', 'reminder-2', 'reminder-3', 'reminder-4', 'trouble-1',
  ]);
  assert.deepEqual(recordings({ ...mochi, voice: undefined }).map(({ file }) => file.split('-')[0]), Array(4).fill('reminder'));
});

test('a value is put in a line as it is', () => {
  assert.equal(fill('{project}: {question}', { project: 'shop', question: 'rename {project} to {question}?' }), 'shop: rename {project} to {question}?');
  assert.equal(fill('{project}: {question}', { question: '{project}?', project: '{question}' }), '{question}: {project}?', 'whichever comes first');
  assert.equal(fill('{project} and {project}', { project: 'a' }), 'a and a');
  for (const value of ['$&', '$1', "$'", '$$', '$`']) assert.equal(fill('<{line}>', { line: value }), `<${value}>`);
  assert.equal(fill('{other} {constructor} {', { project: 'a' }), '{other} {constructor} {');
});

test('every language has every word and names every mood', () => {
  for (const [language, labels] of Object.entries(LABELS)) {
    assert.deepEqual(Object.keys(labels), Object.keys(LABELS.en), language);
    assert.deepEqual(Object.keys(labels.moods), MOODS, language);
    for (const word of [...Object.values(labels), ...Object.values(labels.moods)]) assert.ok(word, language);
  }
});
