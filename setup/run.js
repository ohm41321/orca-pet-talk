// How the scripts read their arguments and how they end: a mistake the reader can mend is a sentence, not a stack trace.

import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { SetupError } from './files.js';

/**
 * @param {string} script its first comment is the help
 * @param {{ least?: number, most: number, options?: import('node:util').ParseArgsOptionsConfig }} takes
 * @param {(given: string[], options: Record<string, unknown>) => Promise<void>} work
 */
export async function run(script, { least = 0, most, options = {} }, work) {
  let given;
  try {
    given = parseArgs({ allowPositionals: true, options });
  } catch {} // an unknown option
  if (!given || given.positionals.length < least || given.positionals.length > most) {
    console.error(helpOf(script));
    process.exitCode = 64;
    return;
  }
  try {
    await work(given.positionals, given.values);
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}

/** @param {string} script */
function helpOf(script) {
  const lines = fs.readFileSync(script, 'utf8').split(/\r?\n/).slice(1);
  return lines.slice(0, lines.findIndex((line) => !line.startsWith('//'))).map((line) => line.replace(/^\/\/ ?/, '')).join('\n');
}
