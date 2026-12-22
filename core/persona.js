// Who the pet is: a character folder's `character.json`.

import { MOST_CHATS } from './chat-times.js';
import { LABELS } from './labels.js';
import { LINES } from './lines.js';
import { fill, graphemes } from './text.js';

export { fill } from './text.js';

/**
 * What the pet says without an agent. A character may leave out any of them and gets the one from lines.js. `{project}`,
 * `{question}`, `{reason}` and `{line}` are filled in.
 * - `somewhere` stands in for `{project}` when the folder has no useful name.
 * - `reminders` are for a question nobody answered, one after the other.
 * - `listening` is said when the owner wants to talk, `speechless` when the pet cannot think for itself.
 * - `answered` follows an answer typed in the bubble, so that the agent knows which line it answers.
 * - `poked` and `dragged` are said when the owner clicks the pet or begins to drag it, one of them at random. With an empty
 *   list it keeps quiet.
 * @typedef {{ finished: string, question: string, plan: string, trouble: string, somewhere: string, reminders: string[],
 *    test: string, listening: string, speechless: string, sent: string, blocked: string, refused: string, unsure: string, answered: string,
 *    poked: string[], dragged: string[] }} Lines
 */

/**
 * - `id` is part of file and command names.
 * - `language` is that of the menu and the buttons.
 * - `chatsPerDay` is how often the pet starts a chat by itself, as long as the owner has not chosen in the menu.
 * - `words` are words of the agents that this pet would not use, and what it says instead when it reads out their questions.
 * - `voice` is the text of the recordings, only read by make-voice.js. The reminders are recorded as they are in `lines`.
 * @typedef {{ id: string, name: string, language: 'en'|'th', lines: Lines, chatsPerDay: number,
 *    words: Record<string, string>, voice?: Record<string, string[]> }} Persona
 */

/** The kinds become file names, so nothing else is let through. */
const VOICE_KINDS = ['finished', 'question', 'trouble', 'hello'];

/** Something is wrong in a `character.json`. The message names the field, for the person who writes the character. */
export class PersonaError extends Error {
  name = 'PersonaError';
}

/**
 * @param {string} json
 * @returns {Persona}
 */
export function readPersona(json) {
  const raw = object(parse(json), 'character.json');

  // Both end up in paths, in the app's own files and in shell commands.
  const id = string(raw.id, 'id');
  if (!/^[a-z][a-z0-9-]{1,29}$/.test(id)) throw new PersonaError('id: 2 to 30 of a-z, 0-9 and -, starting with a letter');
  const name = string(raw.name, 'name');
  // Looks at code points, not at letters as a reader sees them: some marks swallow a `/` that follows them.
  if (!/^[\p{L}\p{M}\p{Nd} -]+$/u.test(name) || name.startsWith(' ') || name.endsWith(' ') || graphemes(name).length > 30) {
    throw new PersonaError('name: 1 to 30 letters, digits, spaces and -, without a space at either end');
  }
  const language = string(raw.language, 'language');
  if (!isLanguage(language)) throw new PersonaError(`language: one of ${Object.keys(LABELS).sort().join(', ')}`);

  const given = raw.lines === undefined ? {} : object(raw.lines, 'lines');
  // A line that is left out is not missed, so a misspelt one has to be named here.
  onlyKnown(raw, ['id', 'name', 'language', 'lines', 'chatsPerDay', 'words', 'voice'], 'character.json');
  onlyKnown(given, Object.keys(LINES[language]), 'lines');
  const lines = { ...linesFor(name, language), ...given };
  /** @param {keyof Lines} key @param {string[]} [slots] @param {string} [needed] */
  const line = (key, slots, needed) => spoken(lines[key], `lines.${key}`, slots, needed);

  // Off unless asked for: it uses the owner's plan.
  const chatsPerDay = raw.chatsPerDay ?? 0;
  if (typeof chatsPerDay !== 'number' || !Number.isInteger(chatsPerDay) || chatsPerDay < 0 || chatsPerDay > MOST_CHATS) {
    throw new PersonaError(`chatsPerDay: a whole number from 0 to ${MOST_CHATS}`);
  }

  /** @type {Persona} */
  const persona = {
    id,
    name,
    language,
    lines: {
      finished: line('finished', ['project']),
      question: line('question', ['project', 'question'], 'question'),
      plan: line('plan', ['project']),
      trouble: line('trouble', ['project']),
      somewhere: line('somewhere'),
      reminders: spokenList(lines.reminders, 'lines.reminders'),
      test: line('test'),
      listening: line('listening'),
      speechless: line('speechless', ['reason'], 'reason'),
      sent: line('sent'),
      blocked: line('blocked'),
      refused: line('refused', ['reason'], 'reason'),
      unsure: line('unsure'),
      answered: line('answered', ['line'], 'line'),
      poked: spokenList(lines.poked, 'lines.poked'),
      dragged: spokenList(lines.dragged, 'lines.dragged'),
    },
    chatsPerDay,
    words: wordsIn(raw.words ?? {}),
  };
  if (!persona.lines.reminders.length) throw new PersonaError('lines.reminders: at least one line');

  if (raw.voice !== undefined && raw.voice !== null) {
    persona.voice = {};
    for (const [kind, texts] of Object.entries(object(raw.voice, 'voice'))) {
      if (!VOICE_KINDS.includes(kind)) throw new PersonaError(`voice: ${JSON.stringify(kind)} is not one of ${VOICE_KINDS.join(', ')}`);
      persona.voice[kind] = spokenList(texts, `voice.${kind}`);
    }
  }
  return persona;
}

/** @param {string} name @param {keyof typeof LINES} language @returns {Lines} */
function linesFor(name, language) {
  const { reminders, poked, dragged, ...others } = LINES[language];
  const named = Object.entries(others).map(([key, text]) => [key, fill(text, { name })]);
  return { ...Object.fromEntries(named), reminders, poked, dragged };
}

/** @param {Record<string, unknown>} given @param {string[]} known @param {string} field */
function onlyKnown(given, known, field) {
  for (const key of Object.keys(given)) {
    if (!known.includes(key)) throw new PersonaError(`${field}: ${JSON.stringify(key)} is not one of ${known.join(', ')}`);
  }
}

/** @param {unknown} value @returns {Record<string, string>} */
function wordsIn(value) {
  const words = Object.entries(object(value, 'words')).map(([word, other]) => {
    const field = `words.${word}`;
    // Nothing in its place is fine: some pets leave out what others say to be polite.
    return [spoken(word, field), other === '' ? '' : spoken(other, field)];
  });
  return Object.fromEntries(words);
}

/** @param {Persona} persona */
export function labelsOf(persona) {
  return LABELS[persona.language];
}

/**
 * File name without its ending, and what is said in it.
 * @param {Persona} persona
 * @returns {{ file: string, text: string }[]}
 */
export function recordings(persona) {
  const kinds = { ...persona.voice, reminder: persona.lines.reminders };
  return Object.entries(kinds)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([kind, texts]) => texts.map((text, index) => ({ file: `${kind}-${index + 1}`, text })));
}

/** @param {string} json */
function parse(json) {
  try {
    // Notepad may put a byte order mark in front.
    return JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new PersonaError(`character.json: not valid JSON, ${error instanceof Error ? error.message : error}`);
  }
}

/** @param {string} language @returns {language is keyof typeof LABELS} */
function isLanguage(language) {
  return Object.hasOwn(LABELS, language);
}

/** @param {unknown} value @param {string} field */
function string(value, field) {
  if (value === undefined) throw new PersonaError(`${field}: missing`);
  if (typeof value !== 'string') throw new PersonaError(`${field}: must be text`);
  return value;
}

/** @param {unknown} value @param {string} field @returns {Record<string, unknown>} */
function object(value, field) {
  if (value === undefined) throw new PersonaError(`${field}: missing`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new PersonaError(`${field}: must be an object, { … }`);
  return /** @type {Record<string, unknown>} */ (value);
}

/**
 * One line that is shown or said.
 * @param {unknown} value
 * @param {string} field
 * @param {string[]} slots the slots that are filled in here
 * @param {string} [needed] the one it cannot do without
 */
function spoken(value, field, slots = [], needed) {
  const text = string(value, field);
  if (!text.trim()) throw new PersonaError(`${field}: must not be empty`);
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) throw new PersonaError(`${field}: must be one line without control characters`);
  for (const [slot, name] of text.matchAll(/\{([^{}]*)\}/g)) {
    if (slots.includes(name)) continue;
    const known = slots.length ? `only ${slots.map((each) => `{${each}}`).join(' and ')}` : 'nothing';
    throw new PersonaError(`${field}: ${slot} is unknown, ${known} is filled in here`);
  }
  if (needed && !text.includes(`{${needed}}`)) throw new PersonaError(`${field}: must contain {${needed}}`);
  return text;
}

/** @param {unknown} value @param {string} field */
function spokenList(value, field) {
  if (value === undefined) throw new PersonaError(`${field}: missing`);
  if (!Array.isArray(value)) throw new PersonaError(`${field}: must be a list, [ … ]`);
  return value.map((text, index) => spoken(text, `${field}[${index}]`));
}
