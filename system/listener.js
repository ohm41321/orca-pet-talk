// Hears the lines agents write with the say command, and notices when an agent stops or gets its answer.

import fs from 'node:fs';
import path from 'node:path';
import { speechFromSayFile } from '../core/speech.js';
import { claudeFolder, claudeNews, codexNews, codexSession } from '../core/transcript.js';
import { GrowingFiles, headOf } from './growing-files.js';
import { claudeProjects, codexSessions, mailbox } from './paths.js';
import { TreeWatcher } from './watch-tree.js';

/** @import { Speech } from '../core/speech.js' */
/** @import { Happening } from '../core/stop.js' */
/** @import { CodexSession } from '../core/transcript.js' */

/** A line nobody could show for this long was about something that is over. */
const STALE_MS = 120_000;
/** The say command takes a mailbox where this file is five minutes old for one that a crash or a shutdown left behind. */
const ALIVE = 'alive';
const ALIVE_EVERY_MS = 30_000;
/** Every Claude line but the first few names the folder. A longer beginning without one will not get one. */
const HEAD_ENOUGH = 64 * 1024;

export class Listener {
  #petId;
  #heard;
  #happened;
  #checkEveryMs;
  #files = new GrowingFiles();
  /** Where each Claude session file was started; null when it does not say. @type {Map<string, string|null>} */
  #claudeFolders = new Map();
  /** @type {Map<string, CodexSession>} */
  #codexSessions = new Map();
  /** @type {TreeWatcher[]} */
  #trees = [];
  #mailbox = '';
  /** @type {fs.FSWatcher|null} */
  #mailboxWatcher = null;
  #mailboxIdentity = 0;
  #aliveAt = 0;
  #hasComplained = false;
  /** @type {NodeJS.Timeout|undefined} */
  #timer;

  /**
   * @param {object} options
   * @param {string} options.petId
   * @param {(speech: Speech) => void} options.heard
   * @param {(happening: Happening) => void} options.happened
   * @param {number} [options.checkEveryMs] how often to look for folders that came, went or were replaced
   */
  constructor({ petId, heard, happened, checkEveryMs = 2000 }) {
    this.#petId = petId;
    this.#heard = heard;
    this.#happened = happened;
    this.#checkEveryMs = checkEveryMs;
  }

  start() {
    this.#mailbox = mailbox(this.#petId);
    this.#visitMailbox();
    this.#timer = setInterval(() => this.#visitMailbox(), this.#checkEveryMs);
    const options = { suffix: '.jsonl', checkEveryMs: this.#checkEveryMs };
    // `<project>/<session>.jsonl`. The files of subagents lie deeper, in `<project>/<session>/subagents/`.
    const claude = new TreeWatcher(claudeProjects(), { ...options, depth: 1, changed: (file) => this.#tell(() => this.#claudeNews(file)) });
    // `<year>/<month>/<day>/rollout-….jsonl`, open for as long as the session is.
    const codex = new TreeWatcher(codexSessions(), {
      ...options, depth: 3, staysOpen: true, changed: (file) => this.#tell(() => this.#codexNews(file)),
    });
    this.#trees = [claude, codex];
    for (const tree of this.#trees) tree.start();
  }

  stop() {
    clearInterval(this.#timer);
    for (const tree of this.#trees) tree.stop();
    this.#leaveMailbox();
    // Without the folder, the say command knows that nobody listens.
    try {
      if (isOurs(this.#mailbox)) fs.rmSync(this.#mailbox, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      // Windows may still hold a file in it. The command goes by the age of `alive` then.
      console.error(`${this.#mailbox} is left behind:`, error);
    }
  }

  // The mailbox

  /** Reads what is there. macOS clears empty folders out of /tmp after three days, so the folder itself is looked after too. */
  #visitMailbox() {
    /** @type {string[]} */
    let names = [];
    try {
      if (this.#openMailbox()) names = fs.readdirSync(this.#mailbox).filter((name) => name.endsWith('.say')).sort();
    } catch {
      // Removed just now, or still held by Windows. The next visit makes it anew.
      this.#leaveMailbox();
    }
    for (const name of names) {
      const speech = this.#readSayFile(path.join(this.#mailbox, name));
      if (speech) this.#heard(speech);
    }
  }

  /** @returns {boolean} whether the folder is there and ours */
  #openMailbox() {
    if (!fs.lstatSync(this.#mailbox, { throwIfNoEntry: false })) {
      this.#leaveMailbox();
      fs.mkdirSync(this.#mailbox, { mode: 0o700 });
    }
    // Someone else's folder, or a link to one, must not be able to put words in the pet's mouth.
    if (!isOurs(this.#mailbox)) {
      this.#leaveMailbox();
      if (!this.#hasComplained) console.error(`${this.#mailbox} is not ours, so agents cannot speak through the pet`);
      this.#hasComplained = true;
      return false;
    }
    const { ino } = fs.lstatSync(this.#mailbox);
    if (ino !== this.#mailboxIdentity) {
      this.#leaveMailbox();
      fs.chmodSync(this.#mailbox, 0o700);
      this.#mailboxIdentity = ino;
    }
    const alive = path.join(this.#mailbox, ALIVE);
    // Looked for each time: on Linux a new folder can have the number of the old one.
    if (Math.abs(Date.now() - this.#aliveAt) >= ALIVE_EVERY_MS || !fs.existsSync(alive)) {
      this.#aliveAt = Date.now();
      // The process number lets the installer end an app whose folder is gone.
      fs.writeFileSync(alive, `${process.pid}\n`, { mode: 0o600 });
    }
    if (!this.#mailboxWatcher) this.#watchMailbox();
    return true;
  }

  /** Without a watch, as when Linux has none left, a line waits for the next visit. */
  #watchMailbox() {
    try {
      this.#mailboxWatcher = fs.watch(this.#mailbox, () => this.#visitMailbox());
      this.#mailboxWatcher.on('error', () => this.#leaveMailbox());
    } catch (error) {
      if (!this.#hasComplained) console.error(`${this.#mailbox} cannot be watched:`, error);
      this.#hasComplained = true;
    }
  }

  #leaveMailbox() {
    this.#mailboxWatcher?.close();
    this.#mailboxWatcher = null;
  }

  /** @param {string} file @returns {Speech|null} */
  #readSayFile(file) {
    let contents;
    let at;
    try {
      at = Math.round(fs.statSync(file).mtimeMs);
      contents = fs.readFileSync(file, 'utf8');
      // Only what could be deleted is said. Anything else would be said again on the next visit.
      fs.rmSync(file);
    } catch {
      return null;
    }
    if (Date.now() - at >= STALE_MS) return null;
    return speechFromSayFile(contents, at, (session) => this.#folderOfSession(session));
  }

  /** @param {string} id @returns {string|null} */
  #folderOfSession(id) {
    if (!/^[0-9a-f-]+$/i.test(id)) return null;
    const projects = claudeProjects();
    try {
      const file = fs.readdirSync(projects).map((name) => path.join(projects, name, `${id}.jsonl`)).find((file) => fs.existsSync(file));
      return file === undefined ? null : this.#claudeFolder(file);
    } catch {
      return null;
    }
  }

  // Session files

  /** @param {() => Happening[]} read */
  #tell(read) {
    /** @type {Happening[]} */
    let news = [];
    try {
      news = read();
    } catch {
      // The file is gone, or Windows keeps it locked. What was missed comes with its next change.
    }
    for (const happening of news) this.#happened(happening);
  }

  /** @param {string} file */
  #claudeNews(file) {
    const folder = this.#claudeFolder(file);
    return this.#newsIn(file, (line) => claudeNews(line, folder, Date.now()));
  }

  /** @param {string} file */
  #codexNews(file) {
    let session = this.#codexSessions.get(file) ?? null;
    if (!session) {
      const [firstLine, ...rest] = headOf(file).split('\n', 2);
      session = rest.length > 0 ? codexSession(firstLine) : null;
      if (!session) return [];
      this.#codexSessions.set(file, session);
    }
    const known = session;
    return this.#newsIn(file, (line) => codexNews(line, known, Date.now()));
  }

  /** @param {string} file @param {(line: string) => Happening|null} newsOf */
  #newsIn(file, newsOf) {
    return this.#files.newLines(file).map(newsOf).filter((news) => news !== null);
  }

  /** @param {string} file */
  #claudeFolder(file) {
    const known = this.#claudeFolders.get(file);
    if (known !== undefined) return known;
    const head = headOf(file);
    const folder = claudeFolder(head);
    if (folder !== null || head.length > HEAD_ENOUGH) this.#claudeFolders.set(file, folder);
    return folder;
  }
}

/** @param {string} folder */
function isOurs(folder) {
  const info = fs.lstatSync(folder, { throwIfNoEntry: false });
  // Windows has no owner here; its folder for temporary files belongs to one person.
  return info !== undefined && info.isDirectory() && (process.getuid === undefined || info.uid === process.getuid());
}
