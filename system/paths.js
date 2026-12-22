// Where Orca, Claude Code, Codex and the mailbox keep their files. Looked up at call time, so tests can move them.

import os from 'node:os';
import path from 'node:path';

/** Orca's own folder: settings, chats and Local Storage. */
export function orcaData() {
  const home = os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'orca');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'orca');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'orca');
}

/**
 * The folder agents put their lines in. In /tmp because a sandboxed agent may not write to the home folder.
 * @param {string} id the pet's
 */
export function mailbox(id) {
  return process.platform === 'win32' ? path.join(os.tmpdir(), `${id}-pet`) : `/tmp/${id}-pet-${process.getuid?.()}`;
}

/** Orca gives every Claude account a home of its own, but links its `projects` here: a junction on Windows, a symlink elsewhere. */
export function claudeProjects() {
  return path.join(os.homedir(), '.claude', 'projects');
}

export function codexSessions() {
  return path.join(os.homedir(), '.codex', 'sessions');
}
