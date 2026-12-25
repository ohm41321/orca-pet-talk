// What check-orca.js finds out: everything the pet needs from Orca, looked at once. Only reads, and sends nothing.

import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Changed, findingOf, strangerIn } from '../system/orca-changes.js';
import { findPets } from './pets.js';
import { bytesOf, settings } from './places.js';

/** @import { Finding } from '../system/orca-changes.js' */
/** @import { OrcaChat } from '../system/orca-chat.js' */
/** @import { OrcaPet } from '../system/orca-pet.js' */
/** @import { OrcaWindows } from '../system/orca-window.js' */

/** @type {Record<Finding['need'], string>} */
const NAMES = {
  window: 'Orca’s program and window',
  settings: 'the pet’s size and whether it is shown (profile-state.db)',
  position: 'the pet’s place (Local Storage)',
  chats: 'which chat a session belongs to (agent-session-domain.db)',
  answers: 'replies to a chat (orca agent show, orca agent send)',
};
const STATES = { ok: 'OK', busy: 'NOT CHECKED', changed: 'CHANGED' };

/** Orca writes while this reads. Whatever fails is looked at again before it counts. */
const LOOKS = 5;

/**
 * @param {{ windows: Pick<OrcaWindows, 'find'|'running'|'strangerAt'>, pet: Pick<OrcaPet, 'check'>, chat: Pick<OrcaChat, 'check'|'tryCommand'>,
 *   pauseMs?: number }} orca
 * @returns {Promise<{ lines: string[], exitCode: number }>} 0 when all is well, 1 when something has changed, 2 when not all could be checked
 */
export async function reportOn({ windows, pet, chat, pauseMs = 1000 }) {
  /** @type {Finding[]} */
  let findings = [];
  for (let look = 0; look < LOOKS; look += 1) {
    if (look) await sleep(pauseMs);
    const [chats] = chat.check();
    findings = [windowOf(windows), ...pet.check(), chats, await chat.tryCommand()];
    if (findings.every(({ state, need }) => state === 'ok' || (state === 'busy' && (need === 'window' || need === 'answers')))) break;
  }
  const lines = findings.map(({ need, state, why }) => `${STATES[state].padEnd(11)}  ${NAMES[need]}${why ? `: ${why}` : ''}`);
  const has = (/** @type {Finding['state']} */ state) => findings.some((finding) => finding.state === state);
  return { lines, exitCode: has('changed') ? 1 : has('busy') ? 2 : 0 };
}

/** @param {Pick<OrcaWindows, 'find'|'running'|'strangerAt'>} windows @returns {Finding} */
function windowOf(windows) {
  const stranger = windows.running() ? null : strangerIn(windows);
  if (stranger) return findingOf('window', new Changed(`Orca runs as ${path.basename(stranger.exe)}`));
  if (!windows.running()) return { need: 'window', state: 'busy', why: 'Orca is closed. Start it and run this again' };
  if (!windows.find()) return { need: 'window', state: 'busy', why: 'Orca runs, but its window cannot be seen. Bring it to the screen and run this again' };
  return findingOf('window', null);
}

/** What the installed pet last read, so that a key that has gone since is missed. */
export function lastSeen() {
  const [id] = findPets();
  const saved = id && bytesOf(path.join(settings(), `${id}-pet-talk`, 'settings.json'));
  try {
    const { petPosition = null, orcaKnown = null } = JSON.parse(saved || '{}');
    return { petPosition, orcaKnown };
  } catch {
    return { petPosition: null, orcaKnown: null };
  }
}
