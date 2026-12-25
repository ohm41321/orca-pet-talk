#!/usr/bin/env node
// node check-orca.js: tells whether everything the pet needs from Orca is still where it was. For after an update of Orca, with Orca
// open. Only reads: Orca is not changed and no chat gets a message. Ends with 0 when all is well, 1 when something has changed, and
// 2 when not everything could be checked.

import { lastSeen, reportOn } from './setup/orca-report.js';
import { run } from './setup/run.js';
import { OrcaChat } from './system/orca-chat.js';
import { OrcaPet } from './system/orca-pet.js';
import { createOrcaWindows } from './system/orca-window.js';

await run(import.meta.filename, { most: 0 }, async () => {
  const windows = createOrcaWindows();
  const { petPosition, orcaKnown } = lastSeen();
  const pet = new OrcaPet({
    windows,
    workArea: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    remembered: { get: () => petPosition, set() {} },
    known: { get: () => orcaKnown, set() {} },
  });
  const { lines, exitCode } = await reportOn({ windows, pet, chat: new OrcaChat({ running: () => windows.running() }) });
  console.log(lines.join('\n'));
  if (exitCode === 1) console.log('\nThe pet goes by what it last knew. If Orca was updated a moment ago, run this again in some minutes. Otherwise Pet Talk needs an update.');
  process.exitCode = exitCode;
});
