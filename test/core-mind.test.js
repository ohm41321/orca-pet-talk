import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openerPrompt, readThought, replyPrompt, systemPrompt } from '../core/mind.js';
import { readPersona } from '../core/persona.js';
import { MOODS } from '../core/speech.js';

const persona = readPersona(readFileSync(new URL('../characters/khanom/character.json', import.meta.url), 'utf8'));
const now = new Date(2026, 11, 22, 16, 5).getTime();

test('the character comes last and word for word', () => {
  const prompt = systemPrompt(persona, '\nCalls me "$& boss" {name}.\n## Loud\n');
  assert.ok(prompt.endsWith('Calls me "$& boss" {name}.\n## Loud\n'));
  assert.match(prompt, /^You are Khanom,/);
  assert.match(prompt, /Speak Thai, unless/);
  for (const mood of MOODS) assert.ok(prompt.includes(mood));
});

test('an opener knows the time, the work and what was said lately', () => {
  const prompt = openerPrompt({ now, work: ['- Shop: 2 finished replies'], topic: 'tea', lately: ['Hello?'] });
  for (const part of ['Tuesday', '22 December 2026', '16:05', '- Shop: 2 finished replies', 'about tea.', '- Hello?']) assert.ok(prompt.includes(part), part);
  const bare = openerPrompt({ now, work: [], topic: 'tea', lately: [] });
  assert.doesNotMatch(bare, /lately|[Ww]ork/, 'not knowing of any work is no reason to talk about none');
});

test('a reply sees the chat, and only the last part of a long one', () => {
  const talk = Array.from({ length: 40 }, (_, i) => ({ who: i % 2 ? /** @type {const} */ ('owner') : /** @type {const} */ ('pet'), text: `line ${i}.` }));
  const prompt = replyPrompt({ now, work: [], talk });
  assert.ok(prompt.includes('You: line 38.\nOwner: line 39.\n\nAnswer'));
  assert.ok(!prompt.includes('line 9.'));
});

test('the line in an answer', () => {
  assert.deepEqual(readThought('curious: Tea or coffee?\n'), { mood: 'curious', text: 'Tea or coffee?' });
  assert.deepEqual(readThought('**Happy**: หิวไหม\nกินข้าวกัน'), { mood: 'happy', text: 'หิวไหม กินข้าวกัน' });
  assert.deepEqual(readThought('"sulky: You forgot me."'), { mood: 'sulky', text: 'You forgot me.' });
  assert.deepEqual(readThought('worried: “Go to bed.”'), { mood: 'worried', text: 'Go to bed.' });
  assert.deepEqual(readThought('Riddle: what has keys but no locks?'), { mood: null, text: 'Riddle: what has keys but no locks?' });
  assert.deepEqual(readThought('constructor: x'), { mood: null, text: 'constructor: x' });
  for (const empty of ['', ' \n', 'happy:', '""']) assert.equal(readThought(empty), null, empty);
  assert.ok((readThought(`happy: ${'word '.repeat(100)}`)?.text.length ?? 999) <= 180);
});
