// What the agents are told about the pet.

import fs from 'node:fs';
import path from 'node:path';
import { blocksIn, withBlock, withLine, withoutBlock, withoutLine } from './files.js';
import { bytesOf, claude, codex, namesIn } from './places.js';

/** @param {string} id */
export const rulesFile = (id) => path.join(claude(), `${id}-pet.md`);
const memory = () => path.join(claude(), 'CLAUDE.md');
const agents = () => path.join(codex(), 'AGENTS.md');

/**
 * In one pass, so that braces inside the character's own text stay as they are.
 * @param {string} template @param {{ name: string, command: string, persona: string }} values
 */
export function fillRules(template, values) {
  return template
    .replace(/\r\n/g, '\n')
    .replace(/\{(name|command|persona)\}/g, (_, slot) => values[/** @type {keyof typeof values} */ (slot)].replace(/\r\n/g, '\n').trimEnd());
}

/** `file` is a file this project wrote, not one of the owner's with a similar name. @param {string} file @param {string} id */
export function isOurRules(file, id) {
  const text = bytesOf(file);
  return text !== null && /^# .+, the pet in Orca\r?\n/.test(text) && text.includes(`${id}-say`);
}

/** Ids of the pets the agents know about. @returns {string[]} */
export function petsInRules() {
  const files = namesIn(claude()).flatMap((name) => name.match(/^([a-z][a-z0-9-]*)-pet\.md$/)?.[1] ?? []);
  return [...files.filter((id) => isOurRules(rulesFile(id), id)), ...blocksIn(bytesOf(agents()) ?? '')];
}

/**
 * What to change in the owner's files so that agents know `pet` (nobody, when null) and not `others`.
 * @param {{ id: string, rules: string }|null} pet @param {string[]} others
 * @returns {{ file: string, change: (text: string) => string }[]}
 */
export function edits(pet, others) {
  const rules = pet && Buffer.from(pet.rules, 'utf8').toString('latin1');
  const line = (/** @type {string} */ id) => `@${id}-pet.md`;
  const all = [
    {
      folder: claude(),
      file: memory(),
      change(/** @type {string} */ text) {
        const without = others.reduce((rest, id) => withoutLine(rest, line(id)), text);
        return pet ? withLine(without, line(pet.id)) : without;
      },
    },
    {
      folder: codex(),
      file: agents(),
      change(/** @type {string} */ text) {
        const without = others.reduce(withoutBlock, text);
        return pet && rules ? withBlock(without, pet.id, rules) : without;
      },
    },
  ];
  return all.filter(({ folder }) => fs.existsSync(folder));
}

/** What the agents cannot guess about PowerShell. @param {string} powershell how the command is written there */
export function windowsRule(powershell) {
  return `- In PowerShell the command is \`${powershell} '...'\`. Keep the text there on one line and without \`"\`, \`&\`, \`|\`, \`<\`,\n`
    + '  `>` and `%`: it goes through cmd, which would take what follows for a command of its own.\n';
}
