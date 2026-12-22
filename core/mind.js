// What the pet is told when it thinks for itself, outside of any agent's work: to start a chat, and to go on with one.

import { MOODS } from './speech.js';
import { tidy } from './text.js';

/** @import { Persona } from './persona.js' */
/** @import { Mood } from './speech.js' */

/** @typedef {{ who: 'pet'|'owner', text: string }} Said */

/** What a chat can be about. Left to itself, a small model asks how the day is going, every time. */
export const TOPICS = [
  'the time of day and how the owner may be doing: a break, food, water, stretching or sleep, whatever fits the hour',
  'a small question about the taste of the owner: food, music, games, films, places, animals',
  'a daydream or an odd little thought of your own, as a creature that lives on a screen',
  'a tiny game: a riddle, a guess, or "would you rather"',
  'a playful complaint or a gentle tease',
  'an opinion you hold about programming or programmers, and whether the owner agrees',
  'what the owner would like to make one day, if there were time',
  'the weekday or the season, and what it makes you feel like doing',
  'something kind, without flattery',
];
/** Only on a day with some work to talk about. */
export const WORK_TOPIC = 'the work of today: what you make of it, or what you are curious about';

const LANGUAGES = { en: 'English', th: 'Thai' };
const SAID_AT_MOST = 30;

/**
 * @param {Persona} persona
 * @param {string} manner the character's persona.md
 */
export function systemPrompt({ name, language }, manner) {
  return `You are ${name}, a small pet on the computer screen of its owner, who works with coding agents in an app called Orca.
You are talking with your owner in a speech bubble. This is a chat between the two of you and not a task.

- Answer with one line only: a mood, a colon, and what you say. The mood is one of ${MOODS.join(', ')}. For example:
  curious: ...
- One or two short sentences, about 100 characters. What is over 180 is cut off.
- Speak ${LANGUAGES[language]}, unless your character below speaks something else.
- Plain spoken words: no quotation marks around them, no Markdown, no stage directions, no lists.
- Be somebody. Have a view, react to what was really said, and do not end every line with a question.
- Honest: you know only what is written here. You cannot see the screen, files or other chats, and cannot do anything on the
  computer. Never say that work was done, checked or passed on. If the owner wants work done, say that an agent in a chat has
  to be asked for it.
- Private: never ask for passwords, keys or personal details.
- You remember this one chat and nothing before it. Do not pretend otherwise.

## ${name}'s character

What follows was written for this pet. Where it says something else about language, length or mood, it wins. It may also speak of
agents and of commands to call; here there are none, you only talk.

${manner.trim()}
`;
}

/** @param {{ now: number, work: string[], topic: string, lately: string[] }} about */
export function openerPrompt({ now, work, topic, lately }) {
  return [
    situation(now, work),
    `You feel like talking. Start a chat with your owner, about ${topic}.`,
    lately.length ? `You said these lately. Say something quite different:\n${lately.map((line) => `- ${line}`).join('\n')}` : '',
    'Your line:',
  ].filter(Boolean).join('\n\n');
}

/** @param {{ now: number, work: string[], talk: Said[] }} about */
export function replyPrompt({ now, work, talk }) {
  const lines = talk.slice(-SAID_AT_MOST).map(({ who, text }) => `${who === 'pet' ? 'You' : 'Owner'}: ${text}`);
  return [situation(now, work), `The chat so far:\n${lines.join('\n')}`, 'Answer what the owner said last. Your line:'].join('\n\n');
}

/** @param {number} now @param {string[]} work */
function situation(now, work) {
  const time = new Date(now).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  // Without news nothing is said about work: the app may have been opened a minute ago, and "you did nothing today" would be wrong.
  return [`It is ${time}.`, ...(work.length ? ['Work with agents today, as far as you noticed:', ...work] : [])].join('\n');
}

/**
 * The line in what a model wrote. Small ones forget the mood now and then, or put the line in quotation marks.
 * @param {string} answer
 * @returns {{ mood: Mood|null, text: string }|null}
 */
export function readThought(answer) {
  const line = bare(answer.replaceAll('**', ''));
  const [, word, rest] = /^(\p{L}+)\s*[:：](.*)$/su.exec(line) ?? [];
  const mood = MOODS.find((known) => known === word?.toLowerCase()) ?? null;
  const text = tidy(mood ? bare(rest) : line);
  return text ? { mood, text } : null;
}

/** Without the quotation marks around it. @param {string} text */
function bare(text) {
  return text.trim().replace(/^["“](.*)["”]$/su, '$1').trim();
}
