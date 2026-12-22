#!/usr/bin/env node
// node uninstall.js [id]: removes everything install.js added, for one pet or for all of them. Orca and its pet are
// untouched.

import { SetupError } from './setup/files.js';
import { clear } from './setup/installing.js';
import { findPets, forgetRules, isId, removePet } from './setup/pets.js';
import { workshop } from './setup/places.js';
import { run } from './setup/run.js';

await run(import.meta.filename, { most: 1 }, async ([id]) => {
  if (id && !isId(id)) throw new SetupError(`${id} is not a pet's id. An id is the first part of the command, "mochi" for mochi-say.`);
  const pets = id ? [id] : findPets();
  if (!pets.length) throw new SetupError('No pet is installed.');

  // The owner's files first: when one needs a hand, the rest is taken out all the same.
  const { files, problems } = await forgetRules(pets);
  for (const file of files) console.log(`Cleaned: ${file}`);
  let removed = 0;
  for (const pet of pets) {
    for (const file of await removePet(pet)) {
      console.log(`Removed: ${file}`);
      removed += 1;
    }
  }
  clear(workshop()); // left by an interrupted install
  if (!files.length && !removed && !problems.length) throw new SetupError(`Nothing of ${id} is installed.`);
  if (problems.length) throw new SetupError(['Left to do:', ...problems].join('\n  '));
});
