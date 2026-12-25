import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Listener } from '../system/listener.js';
import { claudeProjects, codexSessions, mailbox } from '../system/paths.js';

/** @import { TestContext } from 'node:test' */
/** @import { Speech } from '../core/speech.js' */
/** @import { Happening } from '../core/stop.js' */

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pet-home-')));
process.env.HOME = process.env.USERPROFILE = home;
after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

const session = '01234567-89ab-cdef-0123-456789abcdef';
let count = 0;

/** A listener with a mailbox of its own. @param {TestContext} t */
function listen(t) {
  const petId = `test-${process.pid}-${++count}`;
  const box = mailbox(petId);
  /** @type {Speech[]} */
  const speeches = [];
  /** @type {Happening[]} */
  const happenings = [];
  const listener = new Listener({
    petId, checkEveryMs: 100, heard: (speech) => speeches.push(speech), happened: (happening) => happenings.push(happening),
  });
  t.after(() => {
    listener.stop();
    fs.rmSync(box, { recursive: true, force: true, maxRetries: 10 });
  });
  return { listener, box, speeches, happenings };
}

/** Writes a line the way the say command does. @param {string} box @param {string} name @param {string} text @param {string} [from] */
function say(box, name, text, from = '') {
  fs.writeFileSync(path.join(box, `${name}.part`), ['/c/shop', from, '', 'happy', '', text].join('\n'));
  fs.renameSync(path.join(box, `${name}.part`), path.join(box, `${name}.say`));
}

/** @param {() => boolean} isDone @param {string} what */
async function until(isDone, what) {
  for (const end = Date.now() + 15_000; !isDone(); await sleep(10)) assert.ok(Date.now() < end, `waited too long for ${what}`);
}

/** @param {string} file @param {...object} entries */
function append(file, ...entries) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
}

/** @param {string} text @param {object} [rest] */
const claudeReply = (text, rest) => ({
  type: 'assistant', sessionId: session, timestamp: new Date().toISOString(), entrypoint: 'cli', cwd: '/c/shop/deep',
  message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] }, ...rest,
});

/** @param {Happening} happening */
const summary = (happening) => (happening.type === 'stopped'
  ? [happening.stop.kind, happening.stop.session, happening.stop.cwd, happening.stop.question]
  : [happening.type, happening.session]);

test('lines are heard when the system has no watch left, only later', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(fs, 'watch', () => {
    throw Object.assign(new Error('no watches left'), { code: 'ENOSPC' });
  });
  const { listener, box, speeches } = listen(t);
  listener.start();
  say(box, '1-1', 'one');
  await until(() => speeches.length === 1, 'the line');
  assert.deepEqual(fs.readdirSync(box), ['alive']);
});

test('the mailbox shows that somebody reads it, and who', async (t) => {
  const { listener, box } = listen(t);
  fs.mkdirSync(box, { mode: 0o700 });
  const alive = path.join(box, 'alive');
  fs.writeFileSync(alive, 'left behind');
  fs.utimesSync(alive, 1, 1);
  listener.start();
  assert.equal(fs.readFileSync(alive, 'utf8'), `${process.pid}\n`);
  assert.ok(Date.now() - fs.statSync(alive).mtimeMs < 60_000);
  fs.rmSync(box, { recursive: true });
  await until(() => fs.existsSync(alive), 'a new mailbox');
  listener.stop();
  assert.ok(!fs.existsSync(box));
});

test('lines are heard in the order of their names and then deleted', async (t) => {
  const { listener, box, speeches } = listen(t);
  fs.mkdirSync(box, { mode: 0o700 });
  say(box, '2-1', 'two');
  say(box, '1-1', 'one');
  say(box, '0-1', 'too old');
  const threeMinutesAgo = Date.now() / 1000 - 180;
  fs.utimesSync(path.join(box, '0-1.say'), threeMinutesAgo, threeMinutesAgo);
  fs.writeFileSync(path.join(box, '3-1.part'), 'half written');
  listener.start();
  assert.deepEqual(speeches.map(({ text }) => text), ['one', 'two']);
  assert.deepEqual([speeches[0].mood, speeches[0].cwd, speeches[0].source], ['happy', '/c/shop', 'agent']);
  assert.deepEqual(fs.readdirSync(box).sort(), ['3-1.part', 'alive']);
  say(box, '4-1', 'three\nlines\nlong');
  await until(() => speeches.length === 3, 'a new line');
  assert.deepEqual(fs.readdirSync(box).sort(), ['3-1.part', 'alive']);
  listener.stop();
  assert.ok(!fs.existsSync(box), 'the say command must notice that nobody listens');
});

test('a mailbox that cannot be removed does not keep the app from closing', (t) => {
  const { listener, box } = listen(t);
  listener.start();
  const complaint = t.mock.method(console, 'error', () => {});
  const held = t.mock.method(fs, 'rmSync', () => {
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  });
  listener.stop();
  held.mock.restore();
  assert.equal(complaint.mock.callCount(), 1);
  assert.ok(fs.existsSync(box));
});

test('only the owner can write to the mailbox', { skip: process.platform === 'win32' && 'no modes on Windows' }, (t) => {
  const { listener, box } = listen(t);
  fs.mkdirSync(box);
  fs.chmodSync(box, 0o777);
  listener.start();
  assert.equal(fs.statSync(box).mode & 0o777, 0o700);
});

test('a mailbox that was deleted is made again', async (t) => {
  const { listener, box, speeches } = listen(t);
  listener.start();
  fs.rmSync(box, { recursive: true, maxRetries: 10 });
  await until(() => fs.existsSync(box), 'the new mailbox');
  say(box, '1-1', 'still here');
  await until(() => speeches.length === 1, 'a line in the new mailbox');
});

test('a mailbox that leads somewhere else is left alone', async (t) => {
  const { listener, box, speeches } = listen(t);
  const elsewhere = path.join(home, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, box, 'junction');
  say(elsewhere, '1-1', 'not from an agent');
  const complaint = t.mock.method(console, 'error', () => {});
  listener.start();
  await sleep(350);
  assert.equal(complaint.mock.callCount(), 1);
  assert.deepEqual(speeches, []);
  listener.stop();
  assert.deepEqual(fs.readdirSync(elsewhere), ['1-1.say']);
  assert.ok(fs.lstatSync(box).isSymbolicLink());
});

test('a line belongs to the folder its session was started in', (t) => {
  const { listener, box, speeches } = listen(t);
  append(path.join(claudeProjects(), '-c-real', `${session}.jsonl`), { type: 'mode' }, { cwd: '/c/real' });
  fs.mkdirSync(box);
  say(box, '1-1', 'known', session);
  say(box, '2-1', 'unknown', session.replace('0', '9'));
  say(box, '3-1', 'no session id', '../../x');
  listener.start();
  assert.deepEqual(speeches.map(({ cwd }) => cwd), ['/c/real', '/c/shop', '/c/shop']);
});

test('sessions in folders that did not exist yet are followed', async (t) => {
  const { listener, happenings } = listen(t);
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  listener.start();
  const claude = path.join(claudeProjects(), '-c-shop', `${session}.jsonl`);
  append(claude, { type: 'mode' }, { cwd: '/c/shop' }, claudeReply('done'));
  await until(() => happenings.length === 1, 'the end of a Claude turn');
  append(path.join(claudeProjects(), '-c-shop', session, 'subagents', 'agent-1.jsonl'), claudeReply('done'));
  append(claude, claudeReply('Shall I go on?'));
  await until(() => happenings.length === 2, 'a question from Claude');

  const [year, month, day] = new Date().toISOString().slice(0, 10).split('-');
  const codex = path.join(codexSessions(), year, month, day, 'rollout-1.jsonl');
  const timestamp = new Date().toISOString();
  append(codex, { timestamp, type: 'session_meta', payload: { id: 'codex-1', cwd: '/c/api' } });
  append(codex, { timestamp, type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'done' } });
  await until(() => happenings.length === 3, 'the end of a Codex turn');
  append(codex, { timestamp, type: 'event_msg', payload: { type: 'task_started' } });
  await until(() => happenings.length === 4, 'the next Codex turn');

  await sleep(500);
  assert.deepEqual(happenings.map(summary), [
    ['finished', session, '/c/shop', ''],
    ['question', session, '/c/shop', 'Shall I go on?'],
    ['finished', 'codex-1', '/c/api', ''],
    ['replied', 'codex-1'],
  ]);
});
