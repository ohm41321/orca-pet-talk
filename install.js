#!/usr/bin/env node
// node install.js [character]: builds the app and installs it with one character, and tells Claude and Codex how to speak
// as the pet. A character is the name of a folder in pets/ (your own) or characters/ (mochi when you give none), or any
// folder with character.json and persona.md. Safe to run again, and needed after a change to one of the two files;
// another character replaces the one before. node uninstall.js takes all of it out.
//   --no-start   install it without starting it

import { buildApp } from './setup/build.js';
import { installPet } from './setup/installing.js';
import { run } from './setup/run.js';

await run(import.meta.filename, { most: 1, options: { 'no-start': { type: 'boolean' } } }, async ([character = 'mochi'], options) => {
  await installPet({ character, starts: !options['no-start'], build: buildApp });
});
