// What pet-say.cmd runs: node pet-say.js <id>-say [--mood …] [--keep] text. The same as the sh script pet-say, which says
// more about it. A silent pet never breaks an agent's work, so whatever goes wrong on the pet's side ends with 0.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [me, ...words] = process.argv.slice(2);
let mood = '';
let keep = '';
for (;;) {
  if (words[0] === '--mood') [, mood = ''] = words.splice(0, 2);
  else if (words[0]?.startsWith('--mood=')) mood = String(words.shift()).slice('--mood='.length);
  else if (words[0] === '--keep') keep = String(words.shift()).slice('--'.length);
  else break;
}

if (!words.length) {
  console.error(`usage: ${me} [--mood happy|sulky|shocked|thinking|worried|curious] [--keep] "text"`);
  process.exitCode = 64;
} else {
  const pet = `${me.replace(/-say$/, '')}-pet`;
  const folder = process.platform === 'win32' ? path.join(os.tmpdir(), pet) : `/tmp/${pet}-${process.getuid?.()}`;
  const { CLAUDE_CODE_SESSION_ID, CODEX_THREAD_ID, ORCA_AGENT_SESSION_ID } = process.env;
  const parts = [process.cwd(), CLAUDE_CODE_SESSION_ID || CODEX_THREAD_ID || '', ORCA_AGENT_SESSION_ID || '', mood.replace(/[^a-z]/g, ''), keep, words.join(' ')];
  const draft = path.join(folder, `draft.${process.pid}`);
  try {
    // The app touches this file all the time. An old one was left behind by a crash or a shutdown.
    if (Date.now() - fs.statSync(path.join(folder, 'alive')).mtimeMs > 5 * 60_000) throw new Error('nobody reads this');
    fs.writeFileSync(draft, `${parts.join('\n')}\n`, { mode: 0o600 });
    fs.renameSync(draft, path.join(folder, `${Math.floor(Date.now() / 1000)}-${process.pid}.say`));
  } catch {
    console.log(`${me}: the pet's app is not running, nothing shown`);
  }
}
