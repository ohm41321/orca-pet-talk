#!/usr/bin/env node
// node make-voice.js <character> '<command>': records the character's fixed lines with a voice of your own. The command
// runs once for each line, with the text in LINE and the file to write in OUT (.m4a). It can be anything: a text-to-speech
// program, a script around your own voice model, a request to a server. With the voice of macOS:
//   node make-voice.js mochi 'say -o "$OUT" "$LINE"'
// On Windows the command runs in cmd, where they are written %LINE% and %OUT%.
// Then run node install.js with that character and switch "Voice" on in the pet's menu.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { recordings } from './core/persona.js';
import { findCharacter, readCharacter } from './setup/characters.js';
import { SetupError, rename } from './setup/files.js';
import { run } from './setup/run.js';

await run(import.meta.filename, { least: 2, most: 2 }, async ([character, command]) => {
  const folder = findCharacter(character);
  const { persona } = readCharacter(folder);
  const voice = path.join(folder, 'voice');
  fs.mkdirSync(voice, { recursive: true });

  for (const { file, text } of recordings(persona)) {
    // Under another name first: a recording from last time must not pass for a new one.
    const draft = path.join(voice, `new-${file}.m4a`);
    fs.rmSync(draft, { force: true });
    try {
      const { status, signal, error } = spawnSync(command, { shell: true, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, LINE: text, OUT: draft } });
      if (status !== 0) throw new SetupError(`${file}: the command failed (${error?.message ?? signal ?? `exit ${status}`})`);
      if (!fs.statSync(draft, { throwIfNoEntry: false })?.size) throw new SetupError(`${file}: the command wrote nothing to OUT`);
      await rename(draft, path.join(voice, `${file}.m4a`));
    } finally {
      fs.rmSync(draft, { force: true });
    }
    console.log(`${file}.m4a  ${text}`);
  }
});
