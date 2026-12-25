// Starting and stopping an installed app. It is told apart by the exact path of its program, never by a part of the name.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SetupError, codeOf } from './files.js';
import { bytesOf, namesIn, programOf } from './places.js';

/**
 * Arguments the app must always be started with.
 * @param {string} app its folder
 */
export function startArguments(app) {
  if (process.platform !== 'linux') return [];
  // Orca's window can only be found through X11. Without the sandbox a page could reach the system, but the app only
  // loads its own local files; it is left out only where Chromium cannot start with it.
  return ['--ozone-platform=x11', ...(canSandbox(app) ? [] : ['--no-sandbox'])];
}

/** Chromium needs either a helper that belongs to root or the right to make user namespaces. @param {string} app */
function canSandbox(app) {
  const helper = fs.statSync(path.join(app, 'chrome-sandbox'), { throwIfNoEntry: false });
  if (helper?.uid === 0 && helper.mode & 0o4000) return true;
  const is = (/** @type {string} */ setting, /** @type {string} */ value) => bytesOf(`/proc/sys/${setting}`)?.trim() === value;
  return !is('kernel/apparmor_restrict_unprivileged_userns', '1')
    && !is('kernel/unprivileged_userns_clone', '0')
    && !is('user/max_user_namespaces', '0');
}

/** Someone who runs this from an editor made with Electron may have this set, and then the app would start as plain Node. */
function environment() {
  const { ELECTRON_RUN_AS_NODE: _, ...rest } = process.env;
  return rest;
}

/** @param {string} app */
export async function start(app) {
  const program = programOf(app);
  if (process.platform === 'darwin') {
    execFileSync('/usr/bin/open', ['-g', app], { env: environment() }); // -g leaves the focus where it is
  } else {
    const child = spawn(program, startArguments(app), { detached: true, stdio: 'ignore', cwd: os.homedir(), env: environment() });
    await once(child, 'spawn');
    child.unref();
  }
  // An app that breaks while it loads was started without an error too.
  await sleep(2000);
  if (!running(program).length) throw new SetupError(`it ended right away. Run "${program}" in a terminal to see why`);
}

/**
 * Asks the app to close, and ends it when it does not.
 * @param {string} app
 * @param {{ answersQuit?: boolean, patience?: number }} [options] the old Swift version does not know `--quit`
 */
export async function stop(app, { answersQuit = true, patience = 5000 } = {}) {
  const program = programOf(app);
  if (!running(program).length) return;
  const until = Date.now() + patience;
  if (answersQuit) {
    spawnSync(program, [...startArguments(app), '--quit'], { stdio: 'ignore', timeout: patience, killSignal: 'SIGKILL', env: environment() });
  } else {
    kill(running(program), 'SIGTERM');
  }
  if (await isGone(program, until)) return;
  kill(running(program), 'SIGKILL');
  if (!(await isGone(program, Date.now() + 5000))) throw new SetupError(`${app} is running and cannot be closed. Close it and run this again.`);
}

/** Ends an app whose folder is gone, so that it cannot be asked. @param {number} pid nothing happens when this is no pet */
export async function stopStray(pid) {
  const find = () => processes().filter((each) => each.pid === pid).map((each) => each.pid);
  for (const signal of /** @type {const} */ (['SIGTERM', 'SIGKILL'])) {
    kill(find(), signal);
    if (await areGone(find, Date.now() + 5000)) return;
  }
  throw new SetupError(`the pet with the process number ${pid} cannot be closed. Close it and run this again.`);
}

/** @param {string} program @param {number} until */
const isGone = (program, until) => areGone(() => running(program), until);

/** @param {() => number[]} find @param {number} until */
async function areGone(find, until) {
  while (find().length) {
    if (Date.now() > until) return false;
    await sleep(100);
  }
  return true;
}

/** @param {number[]} pids @param {NodeJS.Signals} signal */
function kill(pids, signal) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {} // gone in the meantime
  }
}

/** @param {string} program @returns {number[]} */
export function running(program) {
  const wanted = real(program);
  return processes().filter((each) => real(each.program) === wanted).map((each) => each.pid);
}

/** @param {string} file */
function real(file) {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return file;
  }
}

/** Every running program called PetTalk. @returns {{ pid: number, program: string }[]} */
function processes() {
  if (process.platform === 'linux') {
    return namesIn('/proc').filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
      try {
        // A program goes on running when its file is deleted.
        const program = fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '');
        return path.basename(program) === 'PetTalk' ? [{ pid: Number(pid), program }] : [];
      } catch {
        return []; // another user's, or gone
      }
    });
  }
  const list = process.platform === 'win32'
    ? powershell("Get-Process PetTalk -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.Id) $($_.Path)\" }")
    // Any other locale turns the letters of a Thai name into escapes.
    : ps(['-axo', 'pid=,comm='], { LC_ALL: 'en_US.UTF-8' });
  return [...list.matchAll(/^ *(\d+) (.*\bPetTalk(?:\.exe)?)\r?$/gmi)].map(([, pid, program]) => ({ pid: Number(pid), program }));
}

/** @param {string[]} args @param {Record<string, string>} env */
function ps(args, env) {
  try {
    return execFileSync('/bin/ps', args, { encoding: 'utf8', env, maxBuffer: 1 << 26 });
  } catch (error) {
    // The sandbox of a coding agent lets nobody look at other programs.
    if (codeOf(error) === 'EPERM') throw new SetupError('Not allowed to see which programs are running. Run this outside the sandbox.');
    throw error;
  }
}

/**
 * Values go in as environment variables: they need no quoting and keep every letter. An error ends the script early;
 * without the last line PowerShell would also call it a failure when a search at the end found nothing.
 * @param {string} script @param {Record<string, string>} [values]
 */
export function powershell(script, values = {}) {
  const utf8 = '$ErrorActionPreference = "Stop"; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ';
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${utf8}${script}\nexit 0`], {
    encoding: 'utf8', env: { ...process.env, ...values }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
}
