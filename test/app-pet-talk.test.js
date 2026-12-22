import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PetTalk } from '../app/pet-talk.js';
import { LABELS } from '../core/labels.js';
import { readPersona } from '../core/persona.js';
import { createSpeech } from '../core/speech.js';

/** @import { Answer, Outcome, Parts, Place } from '../app/pet-talk.js' */
/** @import { Speech } from '../core/speech.js' */
/** @import { Stop } from '../core/stop.js' */

const persona = readPersona(readFileSync(new URL('../characters/mochi/character.json', import.meta.url), 'utf8'));
const { lines } = persona;
const labels = LABELS.en;

const START = 1_800_000_000_000;
const MINUTE = 60;
const CHAT = '01234567-89ab';
/** @type {Place} */
const PLACE = { window: { x: 0, y: 0, width: 1400, height: 900 }, pet: { x: 1200, y: 700, width: 120, height: 120 }, exact: true };
const ON_PET = { x: 1250, y: 750 };
const ON_BUBBLE = { x: 900, y: 600 };
const AWAY = { x: 10, y: 10 };

/** A pet with a pretended Orca, screen, voice and clock. */
async function desk({ hasVoice = true } = {}) {
  let now = START;
  /** @type {() => void} */
  let tick = () => {};
  /** Everything at work here, for the tests to look at and to change. */
  const world = {
    place: /** @type {Place|null} */ (PLACE),
    pointer: AWAY,
    isHere: true,
    isMicrophoneFree: true,
    microphoneLooks: 0,
    looks: 0,
    /** What the bubble shows, null while it is hidden. @type {string|null} */
    shown: null,
    isDrawn: true,
    isBusy: false,
    canAnswer: false,
    /** @type {{ answer: Answer, why?: string }} */
    answer: { answer: 'closed' },
    /** @type {{ text: string, chat: string }[]} */
    sent: [],
    /** @type {(outcome: Outcome) => void} */
    arrive: () => {},
    /** @type {string[]} */
    aloud: [],
    /** @type {string[]} */
    log: [],
  };
  /** @type {Speech|null} */
  let speech = null;
  const settings = { quiet: false, aloud: true };
  const loginItem = { isAvailable: true, isOn: false };
  const gear = { isVisible: false };
  /** @type {Parts} */
  const parts = {
    pet: { onScreen: () => (world.looks++, world.place) },
    chat: {
      idOfSession: (session) => (session ? `chat-of-${session}` : null),
      send: (text, chat) => new Promise((arrive) => {
        world.sent.push({ text, chat });
        world.arrive = arrive;
      }),
    },
    listener: { start: () => world.log.push('listener on'), stop: () => world.log.push('listener off') },
    bubble: {
      get bounds() {
        return world.shown === null || !world.isDrawn ? null : { x: 800, y: 550, width: 300, height: 120 };
      },
      get isBusy() {
        return world.isBusy;
      },
      say(next, canAnswer) {
        speech = next;
        Object.assign(world, { canAnswer, answer: { answer: 'closed' }, shown: null });
      },
      answer: (answer, why) => (world.answer = { answer, why }),
      place: () => {},
      show: () => (world.shown = speech?.text ?? null),
      hide: () => (world.shown = null),
      destroy: () => world.log.push('bubble gone'),
    },
    gear: {
      get isVisible() {
        return gear.isVisible;
      },
      show: () => (gear.isVisible = true),
      hide: () => (gear.isVisible = false),
      destroy: () => world.log.push('gear gone'),
    },
    tray: { refresh: () => world.log.push('tray'), destroy: () => world.log.push('tray gone') },
    voice: {
      hasLines: hasVoice,
      isFree: async () => (world.microphoneLooks++, world.isMicrophoneFree),
      say: (line, level) => world.aloud.push(level === undefined ? line : `${line} ${level}`),
      stop: () => world.log.push('voice off'),
    },
    settings,
    loginItem,
    owner: { isHere: () => world.isHere, pointer: () => world.pointer },
    clock: { now: () => now, every: (_ms, run) => ((tick = run), () => world.log.push('clock off')) },
    quit: () => world.log.push('quit'),
  };
  const pet = new PetTalk({ persona, parts });
  await pet.start();

  /** @param {string} text @param {Partial<Speech>} [rest] */
  const agentSays = (text, rest) => pet.hear({ ...createSpeech({ text, cwd: '/a', source: 'agent', at: now }), session: 's', ...rest });
  /** @param {Partial<Stop>} stop */
  const stops = (stop) =>
    pet.notice({ type: 'stopped', stop: { kind: 'finished', question: '', session: 's', call: null, cwd: '/Code/Shop', at: now, tookMs: null, ...stop } });
  const asks = (question = 'Blue or red?', rest = {}) => stops({ kind: 'question', question, ...rest });
  /** @param {string[]} calls */
  const ownerWrites = (session = 's', ...calls) => pet.notice({ type: 'replied', session, calls, at: now });
  const wait = async (/** @type {number} */ seconds) => {
    for (let i = 0; i < seconds * 4; i++) {
      now += 250;
      tick();
      await null; // a question about the microphone is answered between two ticks
      await null;
      await null;
    }
  };
  const choose = (/** @type {string} */ label) => {
    const entry = pet.menu().find((each) => each.label === label);
    assert.ok(entry?.click, `${label} is in the menu`);
    entry.click();
  };
  return { pet, world, settings, loginItem, gear, agentSays, stops, asks, ownerWrites, wait, choose };
}

const question = lines.question.replace('{question}', 'Blue or red?');

// How long a line is there

test('a passing line goes away by itself', async () => {
  const { world, agentSays, wait } = await desk();
  agentSays('Hello there.');
  await wait(0.25);
  assert.equal(world.shown, 'Hello there.');
  await wait(7.5);
  assert.equal(world.shown, 'Hello there.', 'eight seconds at least');
  await wait(0.5);
  assert.equal(world.shown, null);
  await wait(30);
  assert.equal(world.shown, null, 'and stays away');
});

test('passing lines wait for each other', async () => {
  const { world, agentSays, wait } = await desk();
  agentSays('One.');
  agentSays('Two.');
  await wait(1);
  assert.equal(world.shown, 'One.');
  await wait(8);
  assert.equal(world.shown, 'Two.');
});

test('a line that stays makes room for others and comes back', async () => {
  const { world, agentSays, wait } = await desk();
  agentSays('May I?', { stays: true });
  await wait(10 * MINUTE);
  assert.equal(world.shown, 'May I?', 'it stays while there is nothing else');
  agentSays('By the way.', { session: 'other' });
  await wait(0.5);
  assert.equal(world.shown, 'By the way.');
  await wait(9);
  assert.equal(world.shown, 'May I?', 'back after the other one');
});

test('a line that stays is on screen long enough before it makes room', async () => {
  const { world, agentSays, wait } = await desk();
  agentSays('May I?', { stays: true });
  await wait(1);
  agentSays('By the way.', { session: 'other' });
  await wait(5);
  assert.equal(world.shown, 'May I?');
  await wait(3);
  assert.equal(world.shown, 'By the way.');
});

test('no time passes while the pet cannot be seen', async () => {
  const { world, agentSays, wait } = await desk();
  agentSays('Hello there.');
  await wait(2);
  world.place = null;
  await wait(2 * MINUTE);
  assert.equal(world.shown, null);
  world.place = PLACE;
  await wait(4);
  assert.equal(world.shown, 'Hello there.');
  await wait(3);
  assert.equal(world.shown, null);
});

test('no time passes before the bubble is drawn', async () => {
  const { world, agentSays, wait } = await desk();
  world.isDrawn = false;
  agentSays('Hello there.');
  await wait(20);
  world.isDrawn = true;
  await wait(7);
  assert.equal(world.shown, 'Hello there.');
  await wait(1);
  assert.equal(world.shown, null);
});

test('the bubble waits for a pointer that moves over it, not for one left there', async () => {
  const { world, agentSays, wait } = await desk();
  agentSays('Hello there.');
  await wait(1);
  for (let i = 0; i < 20; i++) {
    world.pointer = { x: ON_BUBBLE.x + i, y: ON_BUBBLE.y };
    await wait(1);
  }
  assert.equal(world.shown, 'Hello there.');
  await wait(11);
  assert.equal(world.shown, null);
});

test('nothing is looked up while there is nothing to say', async () => {
  const { world, wait } = await desk();
  await wait(MINUTE);
  world.looks = 0;
  await wait(10 * MINUTE);
  assert.equal(world.looks, 0);
});

// Agents that stop

test('newer news from the same session takes the place of a fixed line', async () => {
  const { world, stops, asks, wait } = await desk();
  stops({});
  await wait(1);
  assert.equal(world.shown, lines.finished.replace('{project}', 'Shop'));
  asks();
  await wait(0.5);
  assert.equal(world.shown, question);
});

test('an end of turn right after a question is not news', async () => {
  const { world, stops, asks, wait } = await desk();
  asks();
  await wait(1);
  stops({});
  await wait(MINUTE);
  assert.equal(world.shown, question);
});

test("the agent's own words need not stay once its question is there", async () => {
  const { pet, world, agentSays, asks, wait } = await desk();
  agentSays('Blue or red, what do you think?', { stays: true });
  await wait(1);
  asks();
  await wait(9);
  assert.equal(world.shown, question);
  pet.close();
  await wait(1);
  assert.equal(world.shown, null, 'the other one does not return');
});

test('an answer in the chat closes the bubble', async () => {
  const { world, asks, ownerWrites, wait } = await desk();
  asks();
  await wait(1);
  ownerWrites('another');
  assert.equal(world.shown, question, 'that was another chat');
  ownerWrites('s');
  assert.equal(world.shown, null);
  await wait(2 * 60 * MINUTE);
  assert.equal(world.shown, null, 'and no reminder follows');
});

test('an answer in the chat also settles a line that still waits', async () => {
  const { world, asks, ownerWrites, wait } = await desk();
  world.place = null;
  asks();
  await wait(1);
  ownerWrites('s');
  world.place = PLACE;
  await wait(5);
  assert.equal(world.shown, null);
});

test('a question with buttons is answered by its own call only', async () => {
  const { world, asks, ownerWrites, wait } = await desk();
  asks('Blue or red?', { call: 'call-1' });
  await wait(1);
  assert.equal(world.canAnswer, false, 'Orca takes that answer in the chat only');
  ownerWrites('s', 'call-0');
  assert.equal(world.shown, question);
  ownerWrites('s', 'call-1');
  assert.equal(world.shown, null);
});

// Reminders

test('a question nobody answers comes up again', async () => {
  const { world, asks, wait } = await desk();
  asks();
  await wait(1);
  world.aloud.length = 0;
  await wait(10 * MINUTE);
  assert.equal(world.shown, `${lines.reminders[0]} “Blue or red?”`);
  assert.deepEqual(world.aloud, ['reminder 1']);
  await wait(15 * MINUTE);
  assert.equal(world.shown, `${lines.reminders[1]} “Blue or red?”`);
  assert.deepEqual(world.aloud, ['reminder 1', 'reminder 2']);
});

test('a reminder waits until the pet can be seen', async () => {
  const { world, settings, asks, wait } = await desk();
  settings.aloud = false;
  asks();
  await wait(1);
  world.place = null;
  await wait(3 * 60 * MINUTE);
  world.place = PLACE;
  await wait(1);
  assert.equal(world.shown, `${lines.reminders[0]} “Blue or red?”`, 'the first one was not used up');
});

test('a reminder waits until the owner is back', async () => {
  const { world, asks, wait } = await desk();
  asks();
  await wait(1);
  world.aloud.length = 0;
  world.isHere = false;
  await wait(3 * 60 * MINUTE);
  assert.deepEqual(world.aloud, []);
  world.isHere = true;
  await wait(1);
  assert.deepEqual(world.aloud, ['reminder 1']);
});

test('with the pet out of sight a reminder is only spoken, and not into a call', async () => {
  const { world, asks, wait } = await desk();
  asks();
  await wait(1);
  world.aloud.length = 0;
  world.place = null;
  world.isMicrophoneFree = false;
  await wait(11 * MINUTE);
  assert.deepEqual(world.aloud, []);
  assert.ok(world.microphoneLooks > 1 && world.microphoneLooks <= 13, `${world.microphoneLooks} looks at the microphone in a minute`);
  world.isMicrophoneFree = true;
  await wait(6);
  assert.deepEqual(world.aloud, ['reminder 1']);
});

test('sent to rest while it looks at the microphone, the pet does not remind', async () => {
  const { world, settings, asks, wait } = await desk();
  asks();
  await wait(1);
  world.aloud.length = 0;
  world.place = null;
  await wait(10 * MINUTE - 1.25);
  assert.equal(world.microphoneLooks, 0);
  Object.defineProperty(world, 'isMicrophoneFree', { get: () => (settings.quiet = true) });
  await wait(1);
  assert.equal(world.microphoneLooks, 1);
  settings.quiet = false;
  world.place = PLACE;
  await wait(1);
  assert.deepEqual(world.aloud, ['reminder 1'], 'it was not used up');
});

// Answers

/** A line on screen with the field open. */
async function writing({ stays = false } = {}) {
  const d = await desk();
  d.agentSays('Shall I go on?', { chat: CHAT, stays });
  await d.wait(1);
  d.pet.click();
  d.world.isBusy = true;
  return d;
}

test('an answer goes to the chat that spoke', async () => {
  const { pet, world, wait } = await writing();
  assert.deepEqual(world.answer, { answer: 'writing', why: undefined });
  const sending = pet.send('  Yes, please.  ');
  pet.send('twice');
  pet.click();
  world.isBusy = false;
  await wait(MINUTE);
  assert.equal(world.shown, 'Shall I go on?', 'it waits for the outcome');
  assert.equal(world.answer.answer, 'sending');
  assert.deepEqual(world.sent, [{ chat: CHAT, text: `Yes, please.\n\n${lines.answered.replace('{line}', 'Shall I go on?')}` }]);
  world.arrive({ kind: 'sent' });
  await sending;
  await wait(0.25);
  assert.equal(world.shown, lines.sent);
  assert.equal(world.canAnswer, false);
  await wait(3);
  assert.equal(world.shown, null);
});

test('without a chat id the session tells where an answer goes, and without either there is no field', async () => {
  const { pet, world, agentSays, wait } = await desk();
  agentSays('Shall I go on?');
  await wait(1);
  pet.click();
  pet.send('Yes');
  assert.equal(world.sent[0].chat, 'chat-of-s');
  pet.close();
  agentSays('Who am I?', { session: '' });
  await wait(1);
  assert.equal(world.canAnswer, false);
  pet.click();
  assert.equal(world.shown, null, 'a click closes it');
});

test('the bubble stays while something is written, not for an empty field', async () => {
  const { world, wait } = await writing();
  await wait(10 * MINUTE);
  assert.equal(world.shown, 'Shall I go on?');
  world.isBusy = false;
  await wait(9);
  assert.equal(world.shown, null);
});

test('an answer is not sent when it is empty', async () => {
  const { pet, world } = await writing();
  await pet.send(' \n ');
  assert.deepEqual(world.sent, []);
  assert.equal(world.answer.answer, 'writing');
});

/** @type {[Outcome, string][]} */
const failures = [
  [{ kind: 'blocked' }, lines.blocked],
  [{ kind: 'unsure' }, lines.unsure],
  [{ kind: 'refused', why: 'the chat\nis closed' }, lines.refused.replace('{reason}', 'the chat is closed')],
];
for (const [outcome, why] of failures) {
  test(`${outcome.kind}: the bubble says why, and the answer can be sent again`, async () => {
    const { pet, world, wait } = await writing();
    const sending = pet.send('Yes');
    world.arrive(outcome);
    await sending;
    assert.deepEqual(world.answer, { answer: 'failed', why });
    await wait(5 * MINUTE);
    assert.equal(world.shown, 'Shall I go on?', 'it does not leave with the text in it');
    pet.send('Yes');
    assert.equal(world.sent.length, 2);
  });
}

test('an error while sending counts as unsure', async () => {
  const { pet, world } = await writing();
  const sending = pet.send('Yes');
  world.arrive(/** @type {any} */ (Promise.reject(new Error('no orca command'))));
  await sending;
  assert.deepEqual(world.answer, { answer: 'failed', why: lines.unsure });
});

test('a failed answer is settled when the owner writes in the chat', async () => {
  const { pet, world, ownerWrites } = await writing();
  const sending = pet.send('Yes');
  world.arrive({ kind: 'blocked' });
  await sending;
  ownerWrites('another');
  assert.equal(world.shown, 'Shall I go on?');
  ownerWrites('s');
  assert.equal(world.shown, null);
});

test('the reply that the answer itself causes does not close the bubble too early', async () => {
  const { pet, world, ownerWrites } = await writing({ stays: true });
  const sending = pet.send('Yes');
  ownerWrites('s');
  assert.equal(world.shown, 'Shall I go on?');
  world.arrive({ kind: 'sent' });
  await sending;
});

test('closing while an answer is on its way keeps the text when it fails', async () => {
  const { pet, world, wait } = await writing();
  const sending = pet.send('Yes, but\nkeep the old one.');
  pet.close();
  assert.equal(world.shown, null);
  world.arrive({ kind: 'blocked' });
  await sending;
  world.isBusy = false;
  await wait(1);
  const told = `${lines.blocked} “Yes, but keep the old one.”`;
  assert.equal(world.shown, told);
  await wait(5 * MINUTE);
  assert.equal(world.shown, told, 'until it is closed');
  pet.click();
  assert.equal(world.shown, null);
});

test('closing while an answer is on its way says nothing when it arrives', async () => {
  const { pet, world, wait } = await writing();
  const sending = pet.send('Yes');
  pet.close();
  world.arrive({ kind: 'sent' });
  await sending;
  await wait(5);
  assert.equal(world.shown, null);
});

test('a late outcome leaves the next line alone', async () => {
  const { pet, world, agentSays, wait } = await writing();
  const sending = pet.send('Yes');
  pet.close();
  agentSays('Something else.', { session: 'other' });
  await wait(1);
  world.arrive({ kind: 'sent' });
  await sending;
  assert.equal(world.shown, 'Something else.');
  assert.equal(world.answer.answer, 'closed');
});

// The voice

test('what is said aloud', async () => {
  const { world, stops, ownerWrites, wait } = await desk();
  ownerWrites('s');
  await wait(30);
  stops({});
  assert.deepEqual(world.aloud, [], 'the owner was watching a quick reply');
  ownerWrites('s');
  await wait(2 * MINUTE);
  stops({});
  assert.deepEqual(world.aloud, ['finished']);
  stops({ session: 'long', tookMs: 1000 });
  assert.deepEqual(world.aloud, ['finished'], 'the session file knows best how long it took');
  stops({ kind: 'trouble' });
  stops({ kind: 'plan' });
  assert.deepEqual(world.aloud, ['finished', 'trouble', 'question']);
  world.isHere = false;
  stops({ kind: 'trouble' });
  assert.equal(world.aloud.length, 3, 'not to an empty room');
});

// The menu

test('while the pet rests it neither shows nor says anything', async () => {
  const { world, settings, agentSays, asks, choose, wait } = await desk();
  agentSays('One.');
  agentSays('Two.');
  await wait(1);
  choose(labels.rest);
  assert.equal(settings.quiet, true);
  assert.equal(world.shown, null);
  assert.ok(world.log.includes('voice off'));
  agentSays('Three.');
  asks();
  choose(labels.rest);
  await wait(1);
  assert.equal(world.shown, null, 'nothing is kept for later');
  choose(labels.rest);
  await wait(2 * 60 * MINUTE);
  assert.equal(world.shown, null);
  assert.deepEqual(world.aloud, []);
  choose(labels.rest);
  await wait(1);
  assert.equal(world.shown, `${lines.reminders[0]} “Blue or red?”`, 'the open question is not forgotten');
});

test('the menu shows how things are and changes them', async () => {
  const { pet, world, settings, loginItem, choose, wait } = await desk();
  const shape = () => pet.menu().map(({ label, type, checked }) => [label ?? type, checked]);
  assert.deepEqual(shape(), [
    [labels.voice, true], [labels.rest, false], [labels.test, undefined], [labels.login, false], ['separator', undefined], [labels.quit, undefined],
  ]);
  choose(labels.login);
  assert.equal(loginItem.isOn, true);
  choose(labels.voice);
  assert.equal(settings.aloud, false);
  assert.deepEqual(world.aloud, []);
  choose(labels.voice);
  assert.deepEqual(world.aloud, ['hello']);
  assert.equal(world.log.filter((each) => each === 'tray').length, 4, 'the tray keeps its own copy of the menu');
  choose(labels.test);
  await wait(1);
  assert.equal(world.shown, lines.test);
  choose(labels.quit);
  assert.equal(world.log.at(-1), 'quit');
});

test('the menu leaves out what is not there', async () => {
  const { pet, loginItem } = await desk({ hasVoice: false });
  loginItem.isAvailable = false;
  assert.deepEqual(pet.menu().map((entry) => entry.label), [labels.rest, labels.test, undefined, labels.quit]);
});

// The gear

test('the gear is there while the pointer is on the pet', async () => {
  const { world, gear, wait } = await desk();
  world.pointer = ON_PET;
  await wait(0.25);
  assert.equal(gear.isVisible, true);
  await wait(MINUTE);
  assert.equal(gear.isVisible, true);
  world.pointer = AWAY;
  await wait(0.25);
  assert.equal(gear.isVisible, false);
});

test('there is no gear where the place of the pet is a guess', async () => {
  const { world, gear, wait } = await desk();
  world.place = { ...PLACE, exact: false };
  world.pointer = ON_PET;
  await wait(5);
  assert.equal(gear.isVisible, false);
});

test('the gear leaves with the pet', async () => {
  const { world, gear, wait } = await desk();
  world.pointer = ON_PET;
  await wait(1);
  world.place = null;
  await wait(1);
  assert.equal(gear.isVisible, false);
});

test('the end', async () => {
  const { pet, world } = await desk();
  world.log.length = 0;
  pet.stop();
  assert.deepEqual(world.log, ['clock off', 'listener off', 'voice off', 'bubble gone', 'gear gone', 'tray gone']);
});

test('closing before the start does no harm', () => {
  new PetTalk({ persona }).stop();
});
