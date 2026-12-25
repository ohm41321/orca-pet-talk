import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, beforeEach, test } from 'node:test';
import { LABELS } from '../core/labels.js';
import { OrcaChat, commandOf } from '../system/orca-chat.js';
import { OrcaWatch } from '../system/orca-changes.js';
import { OrcaPet } from '../system/orca-pet.js';
import { orcaData } from '../system/paths.js';
import { logOf, tableOf } from './leveldb-files.js';

/** @import { TestContext } from 'node:test' */
/** @import { Rect } from '../core/placement.js' */
/** @import { OrcaWindows } from '../system/orca-window.js' */

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pet-home-')));
process.env.HOME = process.env.USERPROFILE = home;
process.env.APPDATA = path.join(home, 'AppData');
process.env.XDG_CONFIG_HOME = path.join(home, 'config');
const levels = path.join(orcaData(), 'Local Storage', 'leveldb');

beforeEach(() => {
  fs.rmSync(orcaData(), { recursive: true, force: true, maxRetries: 10 });
  fs.mkdirSync(levels, { recursive: true });
});
after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

// The pet

const window = { x: 100, y: 50, width: 1000, height: 800 };
const workArea = { x: 0, y: 25, width: 1400, height: 900 };

/** @param {Partial<{ above: Rect[], canSee: boolean, isShown: boolean, isRunning: boolean, last: { x: number, y: number }, pid: number, stranger: string }>} [state]
 * @param {ConstructorParameters<typeof OrcaPet>[0]['known']} [known] */
function petIn(state = {}, known) {
  const orca = () => ({ pid: state.pid ?? 1, exe: '/Orca' });
  /** @type {OrcaWindows} */
  const windows = {
    find: () => (state.canSee !== false && state.isShown !== false ? { window, above: state.above ?? [], ...orca() } : null),
    get canSee() {
      return state.canSee !== false;
    },
    running: () => (state.isRunning !== false ? orca() : null),
    strangerAt: () => state.stranger ?? '',
    isDisplayAsleep: () => false,
    focus() {},
  };
  /** @type {{ x: number, y: number }[]} */
  const saved = [];
  const remembered = { get: () => state.last ?? null, set: (/** @type {{ x: number, y: number }} */ position) => saved.push(position) };
  return { pet: new OrcaPet({ windows, workArea: () => workArea, remembered, known }), saved, state, windows };
}

/** Orca's settings. The database stays open as in a running Orca, so changes wait in the -wal file. @param {TestContext} t */
function settingsOf(t, profile = 'local-default') {
  const folder = path.join(orcaData(), 'profiles', profile);
  fs.mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(path.join(folder, 'profile-state.db'));
  t.after(() => db.isOpen && db.close());
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)');
  const statement = db.prepare('INSERT OR REPLACE INTO profile_state_documents VALUES (?, ?)');
  return { db, save: (/** @type {string} */ domain, /** @type {object} */ payload) => statement.run(domain, JSON.stringify(payload)) };
}

let sequence = 0;
/** @param {string} file @param {number} x @param {number} y */
function savePosition(file, x, y) {
  const place = path.join(levels, file);
  const entry = {
    sequence: (sequence += 1), key: Buffer.from('_file://\0\u0001pet-overlay-position'), value: Buffer.from(`\u0001{"x":${x},"y":${y}}`),
  };
  if (file.endsWith('.ldb')) fs.writeFileSync(place, tableOf([entry]));
  else fs.appendFileSync(place, logOf([entry], fs.statSync(place, { throwIfNoEntry: false })?.size));
}

test('without any of its files Orca has the pet at its own size in the corner', () => {
  fs.rmSync(orcaData(), { recursive: true });
  const { pet } = petIn();
  assert.deepEqual(pet.onScreen(), { window, pet: { x: 856, y: 654, width: 180, height: 180 }, exact: true });
});

test('size, zoom and position come from Orca and follow every change', (t) => {
  const { save } = settingsOf(t);
  save('ui', { petSize: 200, petVisible: true, uiZoomLevel: 0 });
  save('settings', { experimentalPet: true });
  savePosition('000003.log', 10, 40);
  const { pet, saved } = petIn();
  assert.deepEqual(pet.onScreen()?.pet, { x: 110, y: 90, width: 200, height: 200 });
  pet.onScreen();
  assert.deepEqual(saved, [{ x: 10, y: 40 }], 'files that did not change are not read again');
  save('ui', { petSize: 100, uiZoomLevel: 1 });
  savePosition('000003.log', 50, 60);
  assert.deepEqual(pet.onScreen()?.pet, { x: 160, y: 122, width: 120, height: 120 });
  assert.deepEqual(saved.at(-1), { x: 50, y: 60 });
});

test('there is no pet when it is hidden or switched off', (t) => {
  const { save } = settingsOf(t);
  save('ui', { petVisible: false });
  save('settings', { experimentalPet: true });
  const { pet } = petIn();
  assert.equal(pet.onScreen(), null);
  save('ui', { petVisible: true });
  assert.ok(pet.onScreen());
  save('settings', { experimentalPet: false });
  assert.equal(pet.onScreen(), null);
  save('settings', {});
  assert.equal(petIn().pet.onScreen(), null, 'the pet is an experiment that is off by default');
});

test('the profile in use counts', (t) => {
  settingsOf(t).save('ui', { petSize: 100 });
  settingsOf(t, 'work').save('ui', { petSize: 300 });
  const { pet } = petIn();
  assert.equal(pet.onScreen()?.pet.width, 100);
  fs.writeFileSync(path.join(orcaData(), 'orca-profile-index.json'), JSON.stringify({ activeProfileId: 'work' }));
  assert.equal(pet.onScreen()?.pet.width, 300);
});

test('the newest log is ahead of older ones and of the tables', () => {
  savePosition('000005.ldb', 1, 1);
  const { pet, saved } = petIn();
  pet.onScreen();
  savePosition('000004.log', 2, 2);
  pet.onScreen();
  savePosition('000006.log', 3, 3);
  pet.onScreen();
  fs.writeFileSync(path.join(levels, '000007.log'), 'nothing about the pet');
  pet.onScreen();
  assert.deepEqual(saved, [1, 2, 3, 3].map((at) => ({ x: at, y: at })));
});

test('of several tables the newest change counts, and one that cannot be read leaves the last position', () => {
  savePosition('000009.ldb', 1, 41);
  savePosition('000005.ldb', 2, 42);
  const { pet, saved } = petIn({ last: { x: 5, y: 46 } });
  pet.onScreen();
  assert.deepEqual(saved, [{ x: 2, y: 42 }]);
  fs.writeFileSync(path.join(levels, '000010.ldb'), 'half a table');
  assert.equal(pet.onScreen()?.pet.x, 102);
  assert.equal(petIn({ last: { x: 5, y: 46 } }).pet.onScreen()?.pet.x, 105, 'an older table would be wrong');
  savePosition('000011.log', 3, 43);
  assert.equal(pet.onScreen()?.pet.x, 103, 'a log is newer than any table');
});

test('files that cannot be read leave the last values', (t) => {
  const { db, save } = settingsOf(t);
  save('ui', { petSize: 200 });
  savePosition('000003.log', 10, 20);
  const { pet } = petIn();
  const before = pet.onScreen();
  assert.equal(before?.pet.width, 200);
  db.close();
  fs.writeFileSync(path.join(orcaData(), 'profiles', 'local-default', 'profile-state.db'), 'not a database');
  fs.mkdirSync(path.join(levels, '000009.log'));
  assert.deepEqual(pet.onScreen(), before);
});

test('the remembered position helps out when Orca\'s files say nothing', () => {
  const { pet } = petIn({ last: { x: 5, y: 46 } });
  assert.deepEqual(pet.onScreen()?.pet, { x: 105, y: 96, width: 180, height: 180 });
});

test('a pet that was dragged is there at once, and Orca\'s files have the last word', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  settingsOf(t).save('ui', { petSize: 200, uiZoomLevel: 1 });
  savePosition('000001.log', 100, 100);
  const { pet, saved } = petIn();
  const at = () => {
    const rect = pet.onScreen()?.pet;
    return rect && [Math.round(rect.x), Math.round(rect.y)];
  };
  assert.deepEqual(at(), [220, 170]);
  const before = pet.onScreen();
  assert.ok(before);

  const { pet: now, ...rest } = pet.moved(before, { x: 60, y: -24 });
  assert.deepEqual([Math.round(now.x), Math.round(now.y), rest], [280, 146, { window: before.window, exact: true }]);
  assert.deepEqual(at(), [280, 146]);
  savePosition('000001.log', 100, 100);
  assert.deepEqual(at(), [280, 146], 'something else was written');
  assert.deepEqual(saved.at(-1), { x: 100, y: 100 }, 'only what Orca says is remembered');
  savePosition('000001.log', 151, 81);
  assert.deepEqual(at(), [281, 147]);

  const then = pet.onScreen();
  assert.ok(then);
  pet.moved(then, { x: 5000, y: 0 });
  assert.deepEqual(at(), [860, 147], 'it does not leave the window');
  t.mock.timers.tick(15_001);
  assert.deepEqual(at(), [281, 147], 'Orca did not move it after all');
});

test('dragged again before Orca wrote the first place down, the pet does not jump back to it', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  settingsOf(t).save('ui', { petSize: 200, uiZoomLevel: 0 });
  savePosition('000001.log', 100, 100);
  const { pet } = petIn();
  const place = () => {
    const now = pet.onScreen();
    assert.ok(now);
    return now;
  };
  const start = place().pet.x;
  const first = place();
  for (const x of [20, 40, 60]) pet.moved(first, { x, y: 0 });
  const second = place();
  for (const x of [80, 200]) pet.moved(second, { x, y: 0 });
  assert.equal(place().pet.x, start + 260);
  savePosition('000001.log', 161, 100);
  assert.equal(place().pet.x, start + 260, 'the first one arrives');
  savePosition('000001.log', 359, 100);
  assert.equal(place().pet.x, start + 259, 'and the second one');
  savePosition('000001.log', 161, 100);
  assert.equal(place().pet.x, start + 61, 'from then on the files are right again');
});

test('a pet dragged past the edge and back does not jump to the edge again', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  settingsOf(t).save('ui', { petSize: 200, uiZoomLevel: 0 });
  savePosition('000001.log', 100, 100);
  const { pet } = petIn();
  const place = () => {
    const now = pet.onScreen();
    assert.ok(now);
    return now;
  };
  const { window } = place();
  const edge = window.width - 200;
  pet.moved(place(), { x: edge - 100 + 90, y: 0 });
  assert.equal(place().pet.x - window.x, edge);
  pet.moved(place(), { x: -60, y: 0 });
  // Orca keeps it inside the window before it writes the place down.
  savePosition('000001.log', edge, 100);
  assert.equal(place().pet.x - window.x, edge - 60);
  savePosition('000001.log', edge - 60, 100);
  assert.equal(place().pet.x - window.x, edge - 60);
});

test('a window in front hides the pet once it reaches into the box', () => {
  savePosition('000003.log', 0, 40); // the pet's box is 100,90 to 280,270
  const { pet, state } = petIn();
  state.above = [{ x: 260, y: 50, width: 500, height: 500 }, { x: 0, y: 250, width: 900, height: 90 }];
  assert.ok(pet.onScreen(), 'they only touch its empty edge');
  state.above = [{ x: 259, y: 50, width: 500, height: 500 }];
  assert.equal(pet.onScreen(), null);
});

test('where windows cannot be seen a running Orca is taken to fill the screen', () => {
  const { pet, state } = petIn({ canSee: false, last: { x: 10, y: 40 } });
  assert.deepEqual(pet.onScreen(), { window: workArea, pet: { x: 10, y: 65, width: 180, height: 180 }, exact: false });
  state.isRunning = false;
  assert.equal(pet.onScreen(), null);
  assert.equal(petIn({ isShown: false }).pet.onScreen(), null, 'a window that could be seen and is not there is minimised');
});

// What an update of Orca changes

/** What does not work, as `busy` or `changed`. @param {{ check(): import('../system/orca-changes.js').Finding[] }} part */
const troubles = (part) => part.check().filter(({ state }) => state !== 'ok').map(({ need, state }) => `${need} ${state}`);

/** As the real Orca writes them: `petSize` and `petVisible` are there only once the owner has changed them. */
const PLAIN = { uiZoomLevel: 0 };
const ON = { experimentalPet: true };

test('a file that Windows does not let anybody look at throws nothing', (t) => {
  const { save } = settingsOf(t);
  save('ui', { ...PLAIN, petSize: 300 });
  save('settings', ON);
  savePosition('000003.log', 10, 40);
  const { pet } = petIn();
  const before = pet.onScreen();
  assert.equal(before?.pet.width, 300);
  const stat = t.mock.method(fs, 'statSync', () => {
    throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  });
  assert.deepEqual(pet.onScreen(), before);
  pet.check();
  stat.mock.restore();
  assert.deepEqual(pet.onScreen(), before);
  assert.deepEqual(troubles(pet), []);
});

test('a key that was never there is not missed, and neither is the place of a pet that was never moved', (t) => {
  const { save } = settingsOf(t);
  save('ui', {});
  save('settings', ON);
  const { pet } = petIn();
  assert.equal(pet.onScreen()?.pet.width, 180);
  assert.deepEqual(troubles(pet), []);
});

test('a renamed key is missed, keeps its last value, and is still missed after a restart of this app', (t) => {
  /** @type {any} */
  let kept = null;
  const known = { get: () => kept, set: (/** @type {any} */ now) => (kept = now) };
  const { save } = settingsOf(t);
  save('ui', { ...PLAIN, petSize: 300 });
  save('settings', ON);
  const { pet } = petIn({}, known);
  assert.equal(pet.onScreen()?.pet.width, 300);
  assert.deepEqual(troubles(pet), []);
  save('ui', { ...PLAIN, petWidth: 300 });
  for (const each of [pet, petIn({}, known).pet]) {
    assert.deepEqual(troubles(each), ['settings changed']);
    assert.equal(each.onScreen()?.pet.width, 300);
  }
  save('ui', { ...PLAIN, petSize: 200 });
  assert.deepEqual(troubles(pet), []);
  save('settings', { pet: true });
  assert.deepEqual(troubles(pet), ['settings changed']);
  assert.ok(pet.onScreen(), 'it was on, and nothing says that it is off');
  save('settings', ON);
  save('ui', { petSize: 200, uiZoomLevel: '0' });
  assert.deepEqual(troubles(pet), ['settings changed'], 'another type is another key');
});

test('another profile where the pet was never made larger is no change', (t) => {
  const [first, second] = [settingsOf(t), settingsOf(t, 'work')];
  for (const { save } of [first, second]) save('settings', ON);
  first.save('ui', { ...PLAIN, petSize: 300 });
  second.save('ui', PLAIN);
  const { pet } = petIn();
  assert.equal(pet.onScreen()?.pet.width, 300);
  const index = path.join(orcaData(), 'orca-profile-index.json');
  fs.writeFileSync(index, JSON.stringify({ activeProfileId: 'work' }));
  assert.equal(pet.onScreen()?.pet.width, 180);
  assert.deepEqual(troubles(pet), []);
  fs.writeFileSync(index, JSON.stringify({ active: 'local-default' }));
  assert.deepEqual(troubles(pet), ['settings changed']);
});

test('a missing table, a missing file and a document that moved are changes', (t) => {
  /** @type {any} */
  let kept = null;
  const known = { get: () => kept, set: (/** @type {any} */ now) => (kept = now) };
  const { db, save } = settingsOf(t);
  save('ui', { ...PLAIN, petSize: 300 });
  save('settings', ON);
  const { pet } = petIn({}, known);
  pet.onScreen();
  db.exec('CREATE TABLE profile_state_document_parts_meta (domain TEXT)');
  assert.deepEqual(troubles(pet), []);
  db.exec(`INSERT INTO profile_state_document_parts_meta VALUES ('ui')`);
  assert.deepEqual(troubles(pet), ['settings changed'], 'what is left here is out of date');
  db.exec('DELETE FROM profile_state_document_parts_meta; DROP TABLE profile_state_documents');
  assert.deepEqual(troubles(pet), ['settings changed']);
  assert.equal(pet.onScreen()?.pet.width, 300);
  assert.equal(petIn({}, known).pet.onScreen()?.pet.width, 300, 'after a restart of this app too');
  assert.deepEqual(troubles(new OrcaChat({ running: () => null })), ['chats changed']);
  fs.rmSync(levels, { recursive: true });
  assert.deepEqual(troubles(pet), ['settings changed', 'position changed']);
});

test('the pet\'s place under another name is missed once it was known', () => {
  savePosition('000003.log', 10, 40);
  const { pet, state } = petIn({ last: { x: 10, y: 40 } });
  assert.deepEqual(troubles(pet), ['settings changed'], 'there is no profile at all');
  fs.writeFileSync(path.join(levels, '000003.log'), '');
  assert.deepEqual(troubles(pet), ['settings changed', 'position changed']);
  assert.deepEqual(troubles(petIn(state).pet), ['settings changed', 'position changed'], 'after a restart of this app too');
  fs.writeFileSync(path.join(levels, '000003.log'), logOf([{ sequence: 900, key: Buffer.from('\0\u0001pet-overlay-position'), value: Buffer.from('\u0001{"left":1}') }]));
  assert.deepEqual(troubles(pet), ['settings changed', 'position changed']);
});

/** @param {TestContext} t @param {Parameters<typeof petIn>[0]} [state] */
function watched(t, state) {
  const { save, db } = settingsOf(t);
  db.exec('PRAGMA journal_mode = DELETE'); // in the other mode a reader never waits
  save('ui', { ...PLAIN, petSize: 300 });
  save('settings', ON);
  const it = petIn(state);
  const watch = new OrcaWatch({ windows: it.windows, parts: [it.pet] });
  const look = (times = 1) => {
    let seen;
    for (let count = 0; count < times; count += 1) seen = watch.look();
    return seen?.lost ?? null;
  };
  return { ...it, db, save, look };
}

test('a short lock is not a change, only one that never ends', (t) => {
  const { db, pet, look } = watched(t);
  assert.deepEqual(look(), []);
  db.exec('BEGIN EXCLUSIVE');
  assert.deepEqual(troubles(pet), ['settings busy']);
  assert.deepEqual(look(10), []);
  assert.equal(pet.onScreen()?.pet.width, 300);
  db.exec('COMMIT');
  assert.deepEqual(look(), []);
  db.exec('BEGIN EXCLUSIVE');
  assert.deepEqual(look(19), [], 'it is counted from the start');
  assert.deepEqual(look(), ['settings']);
  db.exec('COMMIT');
  assert.deepEqual(look(), []);
});

test('a change counts after some looks in a row, not while Orca is closed, and anew for each start of Orca', (t) => {
  const { save, state, look } = watched(t, { pid: 1 });
  assert.deepEqual(look(), []);
  save('ui', {});
  assert.deepEqual(look(3), []);
  state.isRunning = false;
  assert.equal(look(50), null);
  Object.assign(state, { isRunning: true, pid: 2 });
  assert.deepEqual(look(3), []);
  state.pid = 3;
  assert.deepEqual(look(3), []);
  assert.deepEqual(look(), ['settings']);
  save('ui', { ...PLAIN, petSize: 300 });
  assert.deepEqual(look(), []);
});

test('an Orca whose program has another name is found by the number it wrote down', (t) => {
  const { state, look } = watched(t, { isRunning: false, stranger: '/Orca Next' });
  assert.equal(look(9), null, 'it wrote none');
  fs.writeFileSync(path.join(orcaData(), 'orca-runtime.json'), JSON.stringify({ pid: 5 }));
  assert.deepEqual(look(3), []);
  assert.deepEqual(look(), ['window']);
  state.isRunning = true;
  assert.deepEqual(look(), []);
});

test('Orca that was started again says where the pet is, whatever was dragged before', (t) => {
  const { save } = settingsOf(t);
  save('ui', PLAIN);
  save('settings', ON);
  savePosition('000001.log', 100, 100);
  const { pet, state } = petIn({ pid: 1 });
  const before = pet.onScreen();
  assert.ok(before);
  pet.moved(before, { x: 60, y: 0 });
  assert.equal(pet.onScreen()?.pet.x, before.pet.x + 60);
  state.pid = 2;
  assert.deepEqual(pet.onScreen()?.pet, before.pet);
});

// The chat

const labels = LABELS.en;
const chat = 'chat-0123456789';

test('a session leads to the Orca chat that used it last', () => {
  const chats = new OrcaChat({ running: () => null });
  assert.equal(chats.idOfSession('claude-1'), null, 'there is no database');
  const db = new DatabaseSync(path.join(orcaData(), 'agent-session-domain.db'));
  try {
    db.exec('CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT)');
    /** @param {string} id @param {number} updatedAt @param {...object} handles */
    const add = (id, updatedAt, ...handles) => db.prepare('INSERT INTO agent_session_records VALUES (?, ?)')
      .run(id, JSON.stringify({ updatedAt, providerHandleChain: handles.map((handle) => ({ handle })) }));
    add('chat-newest', 3, { sessionId: 'claude-0' }, { sessionId: 'claude-1' });
    add('chat-older', 2, { sessionId: 'claude-1' });
    add('chat-codex', 1, { threadId: 'codex-1' });
    add('--not-an-id', 4, { sessionId: 'claude-2' });
  } finally {
    db.close();
  }
  assert.deepEqual(['claude-1', 'codex-1', 'claude-2', 'claude-3', ''].map((session) => chats.idOfSession(session)),
    ['chat-newest', 'chat-codex', null, null, null]);
});

test('Orca\'s command lies next to the program', () => {
  assert.equal(commandOf('/a/Orca.app/Contents/MacOS/Orca', 'darwin'), '/a/Orca.app/Contents/Resources/bin/orca');
  assert.equal(commandOf('C:\\a b\\Orca\\Orca.exe', 'win32'), 'C:\\a b\\Orca\\resources\\bin\\orca.exe');
  assert.equal(commandOf('/opt/Orca/orca-ide', 'linux'), '/opt/Orca/resources/bin/orca-ide');
});

test('chats that are kept in another way are missed', () => {
  const chats = new OrcaChat({ running: () => null });
  const db = new DatabaseSync(path.join(orcaData(), 'agent-session-domain.db'));
  try {
    db.exec('CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT)');
    assert.deepEqual(troubles(chats), [], 'there is no chat yet');
    const add = (/** @type {object} */ record) => db.prepare('INSERT INTO agent_session_records VALUES (?, ?)').run('chat', JSON.stringify(record));
    add({ updatedAt: 1, providerHandleChain: [] });
    add({ updatedAt: 1, providerHandleChain: [{ handle: { provider: 'claude', sessionId: 'a' } }, { handle: { provider: 'codex', threadId: 'b' } }] });
    add({ updatedAt: 1, providerHandleChain: [{ handle: { agent: 'other', nativeId: 'c' } }] });
    add({ updatedAt: 1, provider: 'newcomer', providerHandleChain: [{ handle: { key: 'd' } }] });
    assert.deepEqual(troubles(chats), []);
    for (const record of [
      { updatedAt: 1, handles: [] },
      { changedAt: 1, providerHandleChain: [] },
      { updatedAt: 1, providerHandleChain: [{ handle: { provider: 'claude', nativeId: 'a' } }] },
      { updatedAt: 1, provider: 'codex', providerHandleChain: [{ handle: { thread: 'a' } }] },
      { updatedAt: 1, providerHandleChain: [{ sessionId: 'a' }] },
    ]) {
      add(record);
      assert.deepEqual(troubles(chats), ['chats changed'], JSON.stringify(record));
      db.exec('DELETE FROM agent_session_records WHERE rowid = (SELECT max(rowid) FROM agent_session_records)');
    }
  } finally {
    db.close();
  }
});

test('without the state of a chat nothing is sent to it, and that is missed until another Orca runs', async () => {
  const exe = path.join(home, 'answers', 'Orca');
  const command = commandOf(exe);
  fs.mkdirSync(path.dirname(command), { recursive: true });
  const orca = { pid: 1, exe };
  /** @type {any} */
  let result = {};
  /** @type {object} */
  let head = { ok: true };
  /** @type {string[]} */
  const asked = [];
  const chats = new OrcaChat({ running: () => orca, run: async (_command, args) => (asked.push(args[1]), JSON.stringify({ ...head, result })) });
  const answers = () => troubles(chats).filter((each) => each.startsWith('answers'));
  assert.deepEqual(answers(), ['answers changed'], 'the command is not there');
  fs.writeFileSync(command, '');
  assert.deepEqual(answers(), []);
  for (result of [{}, { places: [{ status: 'idle' }] }]) {
    assert.deepEqual(await chats.send('yes', chat, labels), { kind: 'refused', why: labels.orcaChanged });
    assert.deepEqual(answers(), ['answers changed']);
  }
  result = { places: [{ state: 'idle' }] };
  head = { success: true };
  assert.deepEqual(await chats.send('yes', chat, labels), { kind: 'refused', why: labels.orcaChanged });
  assert.deepEqual(answers(), ['answers changed']);
  assert.deepEqual(asked, ['show', 'show', 'show']);
  head = { ok: true };
  orca.pid = 2;
  assert.deepEqual(answers(), []);
  result = { places: [] };
  assert.deepEqual(await chats.send('yes', chat, labels), { kind: 'unsure' });
  assert.deepEqual(answers(), ['answers changed'], 'nothing says whether it was accepted');
  result = { places: [{ state: 'idle' }, {}], status: 'accepted' };
  assert.deepEqual(await chats.send('yes', chat, labels), { kind: 'sent' });
  assert.deepEqual(answers(), []);
});

/** A command that writes down what it was called with and gives a prepared answer. An error ends with 1, as in Orca. */
const FAKE_ORCA = `#!/bin/sh
cd "$(dirname "$0")" || exit 2
printf '%s\\0' "$@" > "$2.args"
env > env.txt
cat "$2.json" || exit 2
grep -q '"ok":true' "$2.json"
`;

/** @param {{ show?: object|string, send?: object|string }} answers */
function fakeOrca(answers) {
  const app = path.join(home, 'an app', 'Orca.app', 'Contents', 'MacOS');
  const exe = path.join(app, 'Orca');
  const command = commandOf(exe);
  const bin = path.dirname(command);
  fs.rmSync(bin, { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(command, FAKE_ORCA, { mode: 0o755 });
  for (const [name, answer] of Object.entries(answers)) {
    fs.writeFileSync(path.join(bin, `${name}.json`), typeof answer === 'string' ? answer : JSON.stringify(answer));
  }
  const argsOf = (/** @type {string} */ name) => {
    const file = path.join(bin, `${name}.args`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\0').slice(0, -1) : null;
  };
  return { chats: new OrcaChat({ running: () => ({ pid: 1, exe }) }), argsOf, env: () => fs.readFileSync(path.join(bin, 'env.txt'), 'utf8') };
}

const idle = { ok: true, result: { places: [{ state: 'idle' }] } };
const onPosix = { skip: process.platform === 'win32' && 'the fake command is a shell script' };

test('an answer reaches the command as it was typed, without this program\'s own Orca settings', onPosix, async () => {
  const ours = { ORCA_TERMINAL_HANDLE: 'x', ELECTRON_RUN_AS_NODE: '1', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: 'x', CODEX_HOME: 'x', NODE_OPTIONS: '--no-warnings', PET_KEEPS: 'this' };
  Object.assign(process.env, ours);
  try {
    const { chats, argsOf, env } = fakeOrca({ show: idle, send: { ok: true, result: { status: 'accepted' } } });
    const text = '--yes "please"; $(rm x)\nand `this`';
    assert.deepEqual(await chats.send(text, chat, labels), { kind: 'sent' });
    assert.deepEqual(argsOf('show'), ['agent', 'show', chat, '--json']);
    assert.deepEqual(argsOf('send'), ['agent', 'send', '--id', chat, `--text=${text}`, '--json']);
    const names = env().split('\n').map((line) => line.split('=')[0]);
    assert.deepEqual(Object.keys(ours).filter((name) => names.includes(name)), ['PET_KEEPS']);
  } finally {
    for (const name of Object.keys(ours)) delete process.env[name];
  }
});

test('nothing is sent to a chat that waits for a click', onPosix, async () => {
  for (const state of ['waiting', 'blocked']) {
    const { chats, argsOf } = fakeOrca({ show: { ok: true, result: { places: [{ state: 'idle' }, { state }] } }, send: idle });
    assert.deepEqual(await chats.send('yes', chat, labels), { kind: 'blocked' });
    assert.equal(argsOf('send'), null);
  }
});

test('every other answer of the command has a meaning', onPosix, async () => {
  /** @type {[{ show?: object|string, send?: object|string }, object][]} */
  const cases = [
    [{ show: { ok: false, error: { code: 'not_found', message: 'No such chat' } } }, { kind: 'refused', why: 'No such chat' }],
    [{ show: { ok: false } }, { kind: 'refused', why: labels.unknown }],
    [{ show: 'Segmentation fault' }, { kind: 'refused', why: labels.noReply }],
    [{ show: idle, send: { ok: false, error: { code: 'closed', message: 'The chat is closed' } } }, { kind: 'refused', why: 'The chat is closed' }],
    [{ show: idle, send: { ok: false, error: { code: 'runtime_timeout', message: 'Too slow' } } }, { kind: 'unsure' }],
    [{ show: idle, send: { ok: true, result: { status: 'queued' } } }, { kind: 'unsure' }],
    [{ show: idle, send: '' }, { kind: 'unsure' }],
  ];
  for (const [answers, outcome] of cases) assert.deepEqual(await fakeOrca(answers).chats.send('yes', chat, labels), outcome);
});

test('a closed Orca and a missing command refuse instead of failing', async () => {
  const refused = { kind: 'refused', why: labels.noReply };
  assert.deepEqual(await new OrcaChat({ running: () => null }).send('yes', chat, labels), refused);
  const exe = path.join(home, 'nowhere', 'Orca');
  assert.deepEqual(await new OrcaChat({ running: () => ({ pid: 1, exe }) }).send('yes', chat, labels), refused);
});
