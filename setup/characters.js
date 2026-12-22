// A character folder: character.json, persona.md and perhaps voice/.

import fs from 'node:fs';
import path from 'node:path';
import { PersonaError, readPersona } from '../core/persona.js';
import { SetupError } from './files.js';
import { namesIn } from './places.js';

const root = path.join(import.meta.dirname, '..');
/** The owner's own pets, which Git leaves alone, and the examples. */
const shelves = ['pets', 'characters'].map((name) => path.join(root, name));

/** @param {string} folder */
const isCharacter = (folder) => fs.existsSync(path.join(folder, 'character.json'));

/** @param {string} given a folder, or the name of one in pets/ or characters/ @returns {string} */
export function findCharacter(given) {
  const folder = [path.resolve(given), ...shelves.map((shelf) => path.join(shelf, given))].find(isCharacter);
  if (folder) return folder;
  const names = shelves.flatMap((shelf) => namesIn(shelf).filter((name) => isCharacter(path.join(shelf, name))));
  throw new SetupError(`No such character: ${given}. There are: ${names.join(', ')}.\nOr give a folder that has character.json and persona.md.`);
}

/** @param {string} folder @returns {{ persona: import('../core/persona.js').Persona, manner: string }} */
export function readCharacter(folder) {
  const problems = [];
  let persona;
  try {
    persona = readPersona(fs.readFileSync(path.join(folder, 'character.json'), 'utf8'));
  } catch (error) {
    if (!(error instanceof PersonaError)) throw error;
    problems.push(error.message.startsWith('character.json') ? error.message : `character.json: ${error.message}`);
  }
  let manner = '';
  try {
    manner = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(path.join(folder, 'persona.md')));
    if (!manner.trim()) problems.push('persona.md: is empty. It is the system prompt of the pet: who it is and how it talks');
  } catch (error) {
    problems.push(error instanceof TypeError ? 'persona.md: must be UTF-8' : 'persona.md: missing. It is the system prompt of the pet: who it is and how it talks');
  }
  if (!persona || problems.length) throw new SetupError([`${folder} cannot be used:`, ...problems].join('\n  '));
  return { persona, manner };
}

/**
 * What the app needs of a character. Only the bytes are copied: Finder's notes on a file would make signing fail.
 * @param {string} from @param {string} to
 */
export function copyCharacter(from, to) {
  fs.mkdirSync(path.join(to, 'voice'), { recursive: true });
  const recordings = namesIn(path.join(from, 'voice')).filter((name) => /\.(m4a|mp3|wav)$/i.test(name) && !name.startsWith('.'));
  for (const name of ['character.json', 'persona.md', ...recordings.map((each) => path.join('voice', each))]) {
    fs.writeFileSync(path.join(to, name), fs.readFileSync(path.join(from, name)));
  }
}
