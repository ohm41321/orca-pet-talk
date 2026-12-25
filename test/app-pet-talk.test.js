import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PetTalk } from '../app/pet-talk.js';
import { Settings } from '../app/settings.js';
import { ChatTimes } from '../core/chat-times.js';
import { LABELS } from '../core/labels.js';
import { readPersona } from '../core/persona.js';
import { projectOf } from '../core/project.js';
import { createSpeech } from '../core/speech.js';
import { codexNews, codexSession } from '../core/transcript.js';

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

/** A pet with a pretended Orca, screen, voice and clock. `chatsPerDay` is what the owner chose, `ofCharacter` what the character asks for.
 * @param {{ hasVoice?: boolean, chatsPerDay?: number|null, ofCharacter?: number, mayAskClaude?: boolean|null,
 *   kept?: Settings, language?: 'en'|'th' }} [options] `kept` are real settings in a file */
async function desk({ hasVoice = true, chatsPerDay = 0, ofCharacter = 0, mayAskClaude = true, kept, language = 'en' } = {}) {
  let now = START;
  /** What runs, and how often. @type {Map<() => void, number>} */
  const timers = new Map();
  /** Everything at work here, for the tests to look at and to change. */
  const world = {
    place: /** @type {Place|null} */ (PLACE),
    pointer: AWAY,
    button: /** @type {import('../core/touch.js').Button|null} */ ({ presses: 0, moves: 0, isDown: false }),
    /** Where the pet was dragged. @type {{ x: number, y: number }[]} */
    moves: [],
    /** Where the bubble was put, by the pet it belongs to. @type {number[]} */
    bubbleAt: [],
    isGearHit: false,
    isHere: true,
    isActive: true,
    isInCall: false,
    /** What the pet asked its mind, and how to answer. @type {string[]} */
    thoughts: [],
    /** @type {(answer: Awaited<ReturnType<Parts['mind']['ask']>>) => void} */
    think: () => {},
    /** Calls off what was asked last. @type {AbortSignal|undefined} */
    signal: undefined,
    /** How often the owner was asked whether the pet may use Claude, and with how many chats a day. @type {number[]} */
    asked: [],
    /** @type {(may: boolean) => void} */
    decide: () => {},
    /** Whether what the owner agreed to reaches the disk, and what they were told did not. */
    isSaved: true,
    /** @type {string[]} */
    warnings: [],
    isMicrophoneFree: true,
    microphoneLooks: 0,
    looks: 0,
    /** What no longer works with Orca, null while it is closed. @type {ReturnType<Parts['orca']['look']>} */
    orca: { version: '1', lost: [] },
    orcaLooks: 0,
    /** Messages of the system. @type {string[]} */
    notices: [],
    /** What the bubble shows, null while it is hidden. @type {string|null} */
    shown: null,
    isDrawn: true,
    isBusy: false,
    canAnswer: false,
    project: '',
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
  const chosen = { quiet: false, aloud: true, chatsPerDay, mayAskClaude, chatDay: null, orcaTold: null };
  const settings = kept ?? Object.assign(chosen, {
    chooseChats: (/** @type {number} */ times) => {
      chosen.chatsPerDay = times;
      return world.isSaved;
    },
    answerAboutClaude: (/** @type {boolean} */ may, times = chosen.chatsPerDay) => {
      Object.assign(chosen, { mayAskClaude: may, chatsPerDay: times });
      return world.isSaved;
    },
  });
  const loginItem = { isAvailable: true, isOn: false };
  const gear = { isVisible: false };
  /** @type {Parts} */
  const parts = {
    pet: { onScreen: () => (world.looks++, world.place), moved: (place, by) => {
      world.moves.push(by);
      return (world.place = { ...place, pet: { ...place.pet, x: place.pet.x + by.x, y: place.pet.y + by.y } });
    } },
    chat: {
      idOfSession: (session) => (session ? `chat-of-${session}` : null),
      send: (text, chat) => new Promise((arrive) => {
        world.sent.push({ text, chat });
        world.arrive = arrive;
      }),
    },
    orca: { look: () => (world.orcaLooks++, world.orca) },
    mind: {
      ask: (prompt, signal) => new Promise((answer) => {
        world.thoughts.push(prompt);
        world.signal = signal;
        world.think = answer;
      }),
    },
    consent: {
      ask: (times) => new Promise((answer) => {
        world.asked.push(times);
        world.decide = answer;
      }),
      tellUnsaved: async (choice) => void world.warnings.push(choice),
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
        Object.assign(world, { canAnswer, project: next.project.label, answer: { answer: 'closed' }, shown: null });
      },
      answer: (answer, why) => (world.answer = { answer, why }),
      place: ({ pet: { x } }) => world.bubbleAt.push(x),
      show: () => (world.shown = speech?.text ?? null),
      hide: () => (world.shown = null),
      destroy: () => world.log.push('bubble gone'),
    },
    gear: {
      get isVisible() {
        return gear.isVisible;
      },
      takes: () => world.isGearHit,
      show: () => (gear.isVisible = true),
      hide: () => (gear.isVisible = false),
      destroy: () => world.log.push('gear gone'),
    },
    tray: { refresh: () => world.log.push('tray'), open: () => world.log.push('menu'), tell: (text) => world.notices.push(text), destroy: () => world.log.push('tray gone') },
    voice: {
      hasLines: hasVoice,
      isFree: async () => (world.microphoneLooks++, world.isMicrophoneFree),
      say: (line, level) => world.aloud.push(level === undefined ? line : `${line} ${level}`),
      stop: () => world.log.push('voice off'),
    },
    settings,
    loginItem,
    owner: { isHere: () => world.isHere, isActive: () => world.isActive, isInCall: async () => world.isInCall, pointer: () => world.pointer, button: () => world.button },
    clock: { now: () => now, every: (ms, run) => (timers.set(run, ms), () => (timers.delete(run), world.log.push('clock off'))) },
    chatTimes: new ChatTimes({ saved: settings, random: () => 0 }),
    random: () => 0,
    quit: () => world.log.push('quit'),
  };
  const pet = new PetTalk({ persona: { ...persona, chatsPerDay: ofCharacter, language }, parts });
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
    const end = now + Math.ceil(seconds * 4) * 250;
    while (now < end) {
      // Nothing happens in between while nothing is followed closely, and some tests wait for days.
      now += [...timers.values()].every((ms) => ms === 250) ? 250 - ((now - START) % 250) : 10;
      for (const [run, ms] of [...timers]) if ((now - START) % ms === 0) run();
      if (now % 250) continue;
      await null; // a question about the microphone is answered between two ticks
      await null;
      await null;
    }
  };
  /** Four looks a day, half an hour each: long enough for a chat that is due to come. @param {number} days */
  const daysPass = async (days) => {
    for (let look = 0; look < days * 4; look += 1) {
      now += 5.5 * 3_600_000;
      await wait(30 * 60);
    }
  };
  const choose = (/** @type {string} */ label) => {
    const entry = pet.menu().flatMap((each) => [each, ...(each.submenu ?? [])]).find((each) => each.label === label);
    assert.ok(entry?.click, `${label} is in the menu`);
    entry.click();
  };
  /** Between two looks. */
  const click = async (at = ON_PET) => {
    world.pointer = at;
    await wait(0.25);
    if (world.button) world.button = { ...world.button, presses: world.button.presses + 1 };
    await wait(0.25);
  };
  /** What the pet thinks of, once it was asked. @param {string} text */
  const thinks = async (text) => {
    world.think({ kind: 'said', text });
    await wait(0.5);
  };
  /** The owner answers the question about Claude. @param {boolean} may */
  const decides = async (may) => {
    world.decide(may);
    await wait(0.5);
  };
  return { pet, parts, thinks, decides, daysPass, world, settings, loginItem, gear, agentSays, stops, asks, ownerWrites, wait, choose, click, timers };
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

test('a line is there at once, not at the next look', async () => {
  const { world, agentSays, asks } = await desk();
  agentSays('Hello there.');
  assert.equal(world.shown, 'Hello there.');
  asks();
  assert.equal(world.shown, 'Hello there.', 'the next one waits its turn');
});

test('while Orca\'s window moves the bubble keeps up with it', async () => {
  const { world, agentSays, wait, timers } = await desk();
  const often = () => [...timers.values()];
  agentSays('May I?', { stays: true });
  await wait(5);
  assert.deepEqual(often(), [250], 'nothing moves');
  const shift = (/** @type {number} */ x) => (world.place = { ...PLACE, window: { ...PLACE.window, x }, pet: { ...PLACE.pet, x: PLACE.pet.x + x } });
  shift(10);
  await wait(0.25);
  assert.deepEqual(often(), [250, 8]);
  shift(20);
  [...timers].find(([, ms]) => ms === 8)?.[0]();
  assert.equal(world.bubbleAt.at(-1), PLACE.pet.x + 20);
  await wait(1);
  assert.deepEqual(often(), [250], 'it stands still again');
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
async function writing({ stays = false, cwd = '/a' } = {}) {
  const d = await desk();
  d.agentSays('Shall I go on?', { chat: CHAT, stays, project: projectOf(cwd), cwd });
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

test('that an answer failed keeps no agent in the same folder from being heard', async () => {
  const { pet, world, stops, wait } = await writing({ cwd: '/Code/Shop' });
  const sending = pet.send('Yes');
  pet.close();
  world.arrive({ kind: 'blocked' });
  await sending;
  world.isBusy = false;
  assert.equal(world.shown, null);
  await wait(1);
  assert.equal(world.project, 'Shop');
  pet.close();
  stops({ session: 'other' });
  await wait(1);
  assert.equal(world.shown, lines.finished.replace('{project}', 'Shop'));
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
    ['Talk to Mochi', undefined], [labels.chats, undefined], [labels.claude, true], ['separator', undefined], [labels.voice, true], [labels.rest, false], [labels.test, undefined], [labels.login, false], ['separator', undefined], [labels.quit, undefined],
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
  assert.deepEqual(pet.menu().slice(4).map((entry) => entry.label), [labels.rest, labels.test, undefined, labels.quit]);
});

// The pet's own chat

const HOUR = 60 * MINUTE;

test('the pet starts a chat, as often as chosen', async () => {
  const { world, wait, thinks, pet } = await desk({ chatsPerDay: 1 });
  await wait(14 * MINUTE);
  assert.equal(world.thoughts.length, 0, 'not right away');
  await wait(2 * MINUTE);
  assert.equal(world.thoughts.length, 1);
  assert.equal(world.shown, null, 'it thinks first');
  await thinks('curious: Tea or coffee?');
  assert.equal(world.shown, 'Tea or coffee?');
  assert.equal(world.canAnswer, true);
  await wait(HOUR);
  assert.equal(world.shown, 'Tea or coffee?', 'it waits for an answer');
  assert.deepEqual(world.aloud, [], 'and does not nag');
  pet.close();
  await wait(5 * HOUR);
  assert.equal(world.thoughts.length, 1, 'once a day is once a day');
});

test('no chat while something else is going on', async () => {
  const { world, wait, settings, asks, agentSays, stops, ownerWrites, pet } = await desk({ chatsPerDay: 3 });
  await wait(1);
  /** @param {string} what @param {() => unknown} begin @param {() => unknown} end */
  const during = async (what, begin, end) => {
    await begin();
    await wait(25 * MINUTE);
    assert.equal(world.thoughts.length, 0, what);
    end();
  };
  await during('a break', () => (settings.quiet = true), () => (settings.quiet = false));
  await during('nobody there', () => (world.isActive = false), () => (world.isActive = true));
  await during('a call', () => (world.isInCall = true), () => (world.isInCall = false));
  await during('no pet on the screen', () => (world.place = null), () => (world.place = PLACE));
  await during('a line that waits for the owner', () => agentSays('Look here!', { stays: true }), () => pet.close());
  await during('an agent at work', () => ownerWrites(), () => stops({}));
  world.isHere = false;
  const askAndClose = async () => {
    asks();
    await wait(1);
    pet.close();
  };
  await during('a question that is still open, though its bubble was closed', askAndClose, () => ownerWrites());
  world.isHere = true;
  stops({});
  pet.close();
  await wait(2 * MINUTE);
  assert.equal(world.thoughts.length, 0, 'the owner may be reading the reply');
  await wait(2 * MINUTE);
  assert.equal(world.thoughts.length, 1);
  assert.match(world.thoughts[0], /- Shop: 2 finished replies/);
});

test('never means never, until it is chosen in the menu', async () => {
  const { pet, world, settings, wait, choose, thinks } = await desk();
  await wait(3 * HOUR);
  assert.equal(world.thoughts.length, 0);
  const choices = () => pet.menu()[1].submenu?.map(({ label, type, checked }) => [label, type, checked]);
  assert.deepEqual(choices(), [['Never', 'radio', true], ['Up to 1 a day', 'radio', false], ['Up to 3 a day', 'radio', false], ['Up to 5 a day', 'radio', false]]);
  choose('Up to 3 a day');
  assert.equal(settings.chatsPerDay, 3);
  assert.deepEqual(choices()?.map(([, , checked]) => checked), [false, false, true, false]);
  assert.equal(world.thoughts.length, 1, 'the owner sees at once what they get');
  await thinks('happy: Finally!');
  assert.equal(world.shown, 'Finally!');
  choose('Up to 5 a day');
  assert.equal(world.thoughts.length, 1, 'only the first time');
  choose('Never');
  pet.close();
  await wait(12 * HOUR);
  assert.equal(world.thoughts.length, 1);
});

test('switched on where the pet cannot think, the pet says why; later it keeps that to itself', async () => {
  const { pet, world, wait, choose } = await desk();
  choose('Up to 3 a day');
  world.think(null);
  await wait(1);
  assert.equal(world.shown, lines.speechless.replace('{reason}', labels.noClaude));
  pet.close();
  await wait(50 * MINUTE);
  assert.equal(world.thoughts.length, 1);
  await wait(15 * MINUTE);
  assert.equal(world.thoughts.length, 2, 'tried again after an hour');
  world.think({ kind: 'failed', why: 'usage limit' });
  await wait(1);
  assert.equal(world.shown, null);
});

test('never also stops a chat that is on its way', async () => {
  const { world, wait, choose, thinks, agentSays, pet, parts } = await desk({ chatsPerDay: 3 });
  /** @type {(isInCall: boolean) => void} */
  let tell = () => {};
  parts.owner.isInCall = () => new Promise((answer) => (tell = answer));
  await wait(16 * MINUTE);
  choose('Never');
  tell(false);
  await wait(1);
  assert.equal(world.thoughts.length, 0, 'chosen while the microphone was looked at');

  parts.owner.isInCall = async () => false;
  choose('Up to 3 a day');
  assert.equal(world.thoughts.length, 1);
  choose('Never');
  await thinks('happy: Tea?');
  await wait(1);
  assert.equal(world.shown, null, 'chosen while the pet was thinking');

  choose('Up to 3 a day');
  agentSays('Look here!', { stays: true });
  await wait(1);
  await thinks('happy: Coffee?');
  assert.equal(world.shown, 'Look here!');
  choose('Never');
  pet.close();
  await wait(1);
  assert.equal(world.shown, null, 'chosen while the line was waiting');

  choose('Up to 3 a day');
  choose('Never');
  world.think(null);
  await wait(1);
  assert.equal(world.shown, null, 'and nobody asks any more why there is none');
});

test('the field opens only right after the owner asked for it', async () => {
  const { world, wait, choose } = await desk();
  world.place = null;
  choose('Talk to Mochi');
  await wait(MINUTE);
  world.place = PLACE;
  await wait(1);
  assert.equal(world.shown, lines.listening);
  assert.equal(world.answer.answer, 'closed', 'by now the owner is typing somewhere else');
  choose('Talk to Mochi');
  await wait(1);
  assert.equal(world.answer.answer, 'writing');
});

test('the owner and the pet talk', async () => {
  const { pet, world, wait, choose, thinks } = await desk();
  choose('Talk to Mochi');
  await wait(0.5);
  assert.equal(world.shown, lines.listening);
  assert.deepEqual(world.answer, { answer: 'writing', why: undefined }, 'ready to write');
  assert.equal(world.project, 'Mochi', 'not the name of some project');
  pet.send(' I am tired ');
  assert.equal(world.answer.answer, 'sending');
  assert.deepEqual(world.sent, [], 'no chat in Orca hears of it');
  assert.ok(world.thoughts[0].includes(`You: ${lines.listening}\nOwner: I am tired\n`));
  await thinks('worried: Then rest a little.');
  assert.equal(world.shown, 'Then rest a little.');
  assert.equal(world.answer.answer, 'closed');
  pet.click();
  pet.send('OK');
  assert.ok(world.thoughts[1].includes(`Owner: I am tired\nYou: Then rest a little.\nOwner: OK\n`));
  await thinks('happy: Good.');
  pet.close();
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('Me again');
  assert.doesNotMatch(world.thoughts[2], /tired/, 'a new chat begins from nothing');
});

test('a thought that does not come keeps what was written, and can be tried again', async () => {
  const { pet, world, wait, choose, thinks } = await desk();
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('Hello?');
  world.think({ kind: 'failed', why: 'usage limit' });
  await wait(0.5);
  assert.deepEqual(world.answer, { answer: 'failed', why: lines.speechless.replace('{reason}', 'usage limit') });
  pet.send('Hello?');
  assert.equal(world.thoughts[1].split('Owner: Hello?').length, 2, 'said once');
  await thinks('happy: Hi!');
  assert.equal(world.shown, 'Hi!');
});

test('closing while the pet thinks ends the chat', async () => {
  const { pet, world, wait, choose, thinks } = await desk();
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('Bye');
  pet.close();
  await thinks('sulky: Wait!');
  await wait(MINUTE);
  assert.equal(world.shown, null);
});

test('work goes first, and the chat goes on after it', async () => {
  const { pet, world, wait, choose, thinks, agentSays } = await desk();
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('Hello');
  await thinks('happy: Hi!');
  agentSays('The build is red.');
  await wait(9);
  assert.equal(world.shown, 'The build is red.');
  await wait(10);
  assert.equal(world.shown, 'Hi!');
  pet.click();
  pet.send('How are you?');
  assert.match(world.thoughts[1], /Owner: Hello\nYou: Hi!\nOwner: How are you\?/);
});

test('wanting to talk does not lose what waits for the owner, nor what is being written', async () => {
  const { pet, world, wait, choose, asks } = await desk();
  asks();
  await wait(1);
  pet.click();
  choose('Talk to Mochi');
  await wait(1);
  assert.equal(world.shown, question, 'the answer first');
  pet.close();
  asks();
  await wait(1);
  choose('Talk to Mochi');
  await wait(1);
  assert.equal(world.shown, lines.listening);
  pet.close();
  await wait(1);
  assert.equal(world.shown, question);
});

test('sent to rest while it thinks, the pet stays silent', async () => {
  const { world, wait, choose, thinks, daysPass } = await desk({ chatsPerDay: 3 });
  await wait(16 * MINUTE);
  assert.equal(world.thoughts.length, 1);
  choose(labels.rest);
  await thinks('happy: Hello!');
  await wait(MINUTE);
  assert.equal(world.shown, null);
});

// Whether it may use Claude

const chatsChecked = (/** @type {PetTalk} */ pet) => pet.menu()[1].submenu?.find(({ checked }) => checked)?.label;
const isClaudeOn = (/** @type {PetTalk} */ pet) => pet.menu().find(({ label }) => label === labels.claude)?.checked;

/** Every way to the pet's own chat, up to the question about Claude. */
const ways = {
  /** @param {Awaited<ReturnType<typeof desk>>} at */
  'the owner wants to talk': ({ choose }) => choose('Talk to Mochi'),
  /** @param {Awaited<ReturnType<typeof desk>>} at */
  'chosen in the menu': ({ choose }) => choose('Up to 3 a day'),
  /** @param {Awaited<ReturnType<typeof desk>>} at */
  'switched on in the menu': ({ choose }) => choose(labels.claude),
  /** @param {Awaited<ReturnType<typeof desk>>} at */
  'the character starts chats': async ({ wait, pet, world }) => {
    await wait(16 * MINUTE);
    assert.equal(world.shown, labels.offer);
    pet.click();
  },
};

for (const [way, go] of Object.entries(ways)) {
  test(`nothing goes to Claude before the owner agreed, and never after a no: ${way}`, async () => {
    const at = await desk({ chatsPerDay: null, ofCharacter: 3, mayAskClaude: null });
    const { pet, world, settings, wait, decides, choose, daysPass } = at;
    await go(at);
    await wait(HOUR);
    assert.deepEqual([world.asked, world.thoughts, world.shown], [[3], [], null], 'the question is still open');
    await decides(false);
    assert.equal(settings.mayAskClaude, false);
    assert.deepEqual([chatsChecked(pet), isClaudeOn(pet)], ['Never', false]);
    await daysPass(3);
    assert.equal(world.shown, null, 'nor is the owner asked again');
    pet.click();
    pet.send('Hello?');
    assert.deepEqual([world.asked, world.thoughts], [[3], []]);

    // It can be thought over.
    choose('Talk to Mochi');
    assert.equal(world.asked.length, 2);
    await decides(true);
    assert.equal(world.shown, lines.listening);
    pet.send('Hello!');
    assert.equal(world.thoughts.length, 1);
  });
}

test('the bubble asks before a character starts chats, and closing it says no', async () => {
  const { pet, world, settings, wait, daysPass } = await desk({ chatsPerDay: null, ofCharacter: 5, mayAskClaude: null });
  assert.equal(chatsChecked(pet), 'Never', 'the menu shows what really happens');
  await wait(16 * MINUTE);
  assert.equal(world.shown, labels.offer);
  assert.equal(world.canAnswer, false);
  assert.deepEqual(world.asked, [], 'no window out of nowhere');
  await daysPass(1);
  assert.equal(world.shown, labels.offer, 'it waits');
  pet.close();
  assert.equal(settings.mayAskClaude, false);
  await daysPass(3);
  assert.deepEqual([world.shown, world.asked, world.thoughts], [null, [], []]);
});

test('a choice from before there was a question counts only once the owner agreed', async () => {
  const { pet, world, wait, decides, thinks } = await desk({ chatsPerDay: 1, mayAskClaude: null });
  await wait(16 * MINUTE);
  pet.click();
  assert.deepEqual([world.asked, world.thoughts], [[1], []]);
  await decides(true);
  assert.equal(chatsChecked(pet), 'Up to 1 a day');
  assert.equal(world.thoughts.length, 1, 'the owner sees at once what they get');
  await thinks('happy: Hi!');
  assert.equal(world.shown, 'Hi!');
});

test('where nobody chose chats and no character wants them, nobody is asked', async () => {
  const { world, wait, agentSays, asks, daysPass } = await desk({ chatsPerDay: null, mayAskClaude: null });
  await daysPass(1);
  assert.deepEqual([world.shown, world.asked, world.thoughts], [null, [], []]);
  agentSays('Hello there.');
  assert.equal(world.shown, 'Hello there.', 'all the rest works without Claude');
  await wait(9);
  asks();
  assert.equal(world.shown, question);
});

test('work goes before the offer, and the menu or a break ends it', async () => {
  const { pet, world, settings, wait, choose, agentSays, click, daysPass } = await desk({ chatsPerDay: null, ofCharacter: 3, mayAskClaude: null });
  await wait(16 * MINUTE);
  await wait(10);
  agentSays('The build is red.');
  await wait(1);
  assert.equal(world.shown, 'The build is red.');
  await wait(9);
  assert.equal(world.shown, labels.offer);
  await click();
  assert.equal(world.shown, lines.poked[0]);
  await wait(6);
  assert.equal(world.shown, labels.offer);
  choose(labels.rest);
  choose(labels.rest);
  assert.equal(world.shown, null);
  assert.equal(settings.mayAskClaude, null, 'a break is not a no');
  await wait(20);
  assert.equal(world.shown, labels.offer);
  agentSays('Look here!', { stays: true });
  await wait(30);
  assert.equal(world.shown, 'Look here!');
  choose('Never');
  pet.close();
  await daysPass(1);
  assert.deepEqual([world.shown, world.asked], [null, []], 'also when it waits behind another line');
});

test('a no in the menu leaves the choice as it was', async () => {
  const { pet, world, settings, wait, choose, decides } = await desk({ chatsPerDay: null, mayAskClaude: null });
  choose('Up to 5 a day');
  assert.deepEqual(world.asked, [5], 'the question names what was chosen');
  choose('Up to 3 a day');
  choose('Talk to Mochi');
  await wait(1);
  assert.deepEqual(world.asked, [5], 'one question at a time');
  await decides(false);
  assert.deepEqual([settings.chatsPerDay, chatsChecked(pet), world.shown], [null, 'Never', null]);
});

test('a question that could not be asked is not a no, and not a yes', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { parts, world, settings, wait, choose } = await desk({ mayAskClaude: null });
  const { ask } = parts.consent;
  parts.consent.ask = async () => Promise.reject(new Error('no screen'));
  choose('Talk to Mochi');
  await wait(1);
  assert.deepEqual([settings.mayAskClaude, world.shown, world.thoughts], [null, null, []]);
  parts.consent.ask = ask;
  choose('Talk to Mochi');
  assert.equal(world.asked.length, 1);
});

test('a window that closes with the app is not a no', async () => {
  const { pet, world, settings, choose, decides } = await desk({ mayAskClaude: null });
  choose('Talk to Mochi');
  pet.stop();
  await decides(false);
  assert.deepEqual([settings.mayAskClaude, world.shown], [null, null]);
});

test('switched off in the menu, Claude hears nothing more, and what it still says is not shown', async () => {
  const { pet, world, settings, wait, choose, thinks, agentSays, daysPass } = await desk({ chatsPerDay: 3 });
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('Hello');
  choose(labels.claude);
  assert.deepEqual([settings.mayAskClaude, world.shown, isClaudeOn(pet), chatsChecked(pet)], [false, null, false, 'Never']);
  await thinks('happy: Hi!');
  assert.equal(world.shown, null);

  choose(labels.claude);
  world.decide(true);
  await wait(1);
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('Hello');
  await thinks('happy: Hi!');
  agentSays('Look here!', { stays: true });
  await wait(10);
  assert.equal(world.shown, 'Look here!');
  choose(labels.claude);
  pet.close();
  await wait(1);
  assert.equal(world.shown, null, 'a chat that waits behind another line ends as well');
  await daysPass(3);
  assert.equal(world.thoughts.length, 2);
});

test('a chat that is open without consent sends nothing either', async () => {
  // No way there is known. Should one come up, the last look before Claude is asked stops it.
  const { pet, world, settings, wait, choose } = await desk({ chatsPerDay: 3 });
  for (const answer of [false, null]) {
    settings.answerAboutClaude(true);
    choose('Talk to Mochi');
    await wait(0.5);
    Object.assign(settings, { mayAskClaude: answer });
    pet.send('Hello');
    await wait(0.5);
    assert.deepEqual(world.thoughts, []);
    assert.equal(world.answer.answer, 'failed');
    assert.match(String(world.answer.why), new RegExp(labels.noConsent), 'and it says why');
    pet.close();
  }
});

test('the owner is told when an old yes may come back after a restart', async () => {
  for (const [way, isAsked] of /** @type {const} */ ([['the menu', false], ['the window', true], ['the bubble', false]])) {
    for (const isSaved of [true, false]) {
      const { pet, world, settings, wait, choose, decides } = await desk({ chatsPerDay: 3, mayAskClaude: way === 'the menu' ? true : null });
      world.isSaved = isSaved;
      if (way === 'the menu') choose(labels.claude);
      if (way === 'the window') choose('Talk to Mochi');
      if (isAsked) await decides(false);
      if (way === 'the bubble') {
        await wait(16 * MINUTE);
        assert.equal(world.shown, labels.offer);
        pet.close();
      }
      assert.deepEqual([settings.mayAskClaude, settings.chatsPerDay, world.warnings], [false, 3, isSaved ? [] : ['off']], way);
    }
  }
});

test('the owner is told when an earlier number of chats may come back after a restart', { skip: process.getuid?.() === 0 && 'root may write everything' }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const folder = mkdtempSync(join(tmpdir(), 'pet-disk-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'settings.json');
  /** Neither a new file nor the old one can be written. */
  const lock = () => (mkdirSync(`${file}.new`), chmodSync(file, 0o444));
  const unlock = () => (chmodSync(file, 0o644), rmSync(`${file}.new`, { recursive: true }));
  for (const isLocked of [true, false]) {
    const told = (/** @type {string[]} */ ...choices) => (isLocked ? choices : []);
    writeFileSync(file, JSON.stringify({ chatsPerDay: 5, mayAskClaude: true }));
    const { world, choose, decides, settings } = await desk({ kept: new Settings(file) });
    if (isLocked) lock();
    choose('Never');
    assert.deepEqual([settings.chatsPerDay, world.warnings], [0, told('chats')]);
    choose(labels.claude);
    assert.deepEqual([settings.mayAskClaude, world.warnings], [false, told('chats', 'off')]);
    choose('Up to 1 a day');
    await decides(true);
    assert.deepEqual([settings.mayAskClaude, settings.chatsPerDay], [true, 1]);
    assert.deepEqual([world.asked, world.warnings], [[1], told('chats', 'off', 'chats')], 'and told once for one choice');
    choose('Up to 5 a day');
    assert.deepEqual(world.warnings, told('chats', 'off', 'chats'), 'the file says so already');
    if (isLocked) unlock();
    const { mayAskClaude, chatsPerDay } = new Settings(file);
    assert.deepEqual([mayAskClaude, chatsPerDay], [true, 5]);
  }
});

test('wherever the disk gives up, a yes to one chat a day never becomes one to five', async (t) => {
  t.mock.method(console, 'error', () => {});
  const folder = mkdtempSync(join(tmpdir(), 'pet-disk-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'settings.json');
  /** What a crash would leave, at every step. @type {string[]} */
  const found = [];
  const look = () => {
    const { mayAskClaude, chatsPerDay } = JSON.parse(readFileSync(file, 'utf8'));
    found.push(`${mayAskClaude ?? 'not asked'}, ${chatsPerDay}`);
  };
  for (let writes = 0; writes < 4; writes += 1) {
    writeFileSync(file, JSON.stringify({ chatsPerDay: 5 }));
    const { choose, decides, settings } = await desk({ kept: new Settings(file) });
    const write = fs.writeFileSync;
    let left = writes;
    const full = t.mock.method(fs, 'writeFileSync', (/** @type {Parameters<typeof write>} */ ...given) => {
      look();
      left -= 1;
      if (left < 0) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      write(...given);
    });
    syncBuiltinESMExports();
    try {
      choose('Up to 1 a day');
      await decides(true);
    } finally {
      full.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual([settings.mayAskClaude, settings.chatsPerDay], [true, 1]);
    look();
  }
  assert.deepEqual([...new Set(found)], ['not asked, 5', 'true, 1'], 'asked again, or as it was agreed');
});

test('what the window said about chats holds, whatever the character asks for later', async () => {
  for (const [ofCharacter, said] of /** @type {const} */ ([[undefined, 0], [3, 3]])) {
    const { world, settings, choose, decides } = await desk({ chatsPerDay: null, ofCharacter, mayAskClaude: null });
    choose('Talk to Mochi');
    assert.deepEqual(world.asked, [said]);
    await decides(true);
    assert.equal(settings.chatsPerDay, said);
  }
  const { pet, world, daysPass } = await desk({ chatsPerDay: 0, ofCharacter: 5 });
  await daysPass(1);
  assert.deepEqual([chatsChecked(pet), world.thoughts], ['Never', []]);
});

test('switched off while the pet thinks of a chat, nothing comes of it', async () => {
  const { world, wait, choose, decides, thinks, daysPass } = await desk({ chatsPerDay: 3 });
  await wait(16 * MINUTE);
  assert.equal(world.thoughts.length, 1);
  assert.equal(world.signal?.aborted, false);
  choose(labels.claude);
  assert.equal(world.signal?.aborted, true, 'what has begun is called off');
  await thinks('happy: Tea?');
  await daysPass(1);
  assert.deepEqual([world.shown, world.thoughts.length], [null, 1]);
  choose(labels.claude);
  await decides(true);
  await daysPass(1);
  assert.deepEqual([world.thoughts.length, world.signal?.aborted], [2, false], 'and a yes begins anew');
});

test('what was done with Codex alone goes to Claude too, so only with consent and only for twelve hours', async () => {
  const session = codexSession('{"type":"session_meta","payload":{"id":"t1","cwd":"/Code/Only Codex","source":"vscode"}}');
  assert.ok(session);
  const { pet, parts, world, wait, choose, decides, daysPass } = await desk({ chatsPerDay: null, ofCharacter: 3, mayAskClaude: null });
  const turnEnds = () => {
    const at = parts.clock.now();
    const line = { type: 'event_msg', timestamp: new Date(at).toISOString(), payload: { type: 'task_complete', last_agent_message: 'Done.' } };
    const news = codexNews(JSON.stringify(line), session, at);
    assert.ok(news);
    pet.notice(news);
  };
  for (let i = 0; i < 9; i += 1) turnEnds();
  await daysPass(2);
  turnEnds();
  await wait(MINUTE);
  assert.equal(world.shown, labels.offer);
  pet.click();
  await decides(false);
  await wait(MINUTE);
  assert.deepEqual(world.thoughts, []);

  choose('Up to 3 a day');
  await decides(true);
  assert.equal(world.thoughts.length, 1);
  assert.match(world.thoughts[0], /\n- Only Codex: 1 finished reply, last heard of \d+ min ago\n/);
  choose('Talk to Mochi');
  await wait(0.5);
  pet.send('What did I do?');
  assert.match(world.thoughts[1], /\n- Only Codex: 1 finished reply, /);
});

// A touch

test('every click on the pet gets an answer, and never the same one twice in a row', async () => {
  const { world, wait, click } = await desk();
  await click();
  assert.equal(world.shown, lines.poked[0]);
  assert.equal(world.canAnswer, false);
  await click();
  assert.equal(world.shown, lines.poked[1], 'the new answer takes the place of the old one');
  await click();
  assert.equal(world.shown, lines.poked[0]);
  await wait(0.25);
  for (const presses of [4, 5]) {
    world.button = { presses, moves: 0, isDown: false };
    await wait(0.25);
    assert.equal(world.shown, lines.poked[1], 'a double click is one');
  }
  await wait(6);
  assert.equal(world.shown, null);
  assert.deepEqual([world.sent, world.thoughts, world.aloud], [[], [], []], 'it costs nothing and makes no sound');
});

test('a pet that is dragged says something on the way, and the bubble comes along', async () => {
  const { world, gear, wait } = await desk();
  world.pointer = ON_PET;
  await wait(0.25);
  world.button = { presses: 1, moves: 0, isDown: true };
  await wait(0.5);
  assert.equal(world.shown, null, 'only held');
  assert.equal(gear.isVisible, true);
  for (let way = 100; way <= 700; way += 100) {
    world.pointer = { x: ON_PET.x - way, y: ON_PET.y - 40 };
    await wait(1);
    assert.equal(world.shown, lines.dragged[0], 'one line for the whole way');
    assert.equal(world.bubbleAt.at(-1), PLACE.pet.x - way);
  }
  assert.equal(gear.isVisible, false, 'the gear does not hop after it');
  world.button = { presses: 1, moves: 0, isDown: false };
  await wait(4);
  assert.equal(world.shown, lines.dragged[0]);
  assert.deepEqual(world.moves.at(-1), { x: -700, y: -40 });
  const { length } = world.moves;
  await wait(2);
  assert.equal(world.shown, null, 'over some seconds after it was put down');
  assert.equal(world.moves.length, length);
});

test('whatever the pet says while it is dragged comes along', async () => {
  const { pet, world, agentSays, wait } = await desk();
  agentSays('Hm, the cache.', { stays: true });
  world.pointer = ON_PET;
  await wait(0.25);
  world.button = { presses: 1, moves: 0, isDown: true };
  await wait(0.25);
  world.pointer = { x: ON_PET.x - 300, y: ON_PET.y };
  await wait(0.25);
  assert.equal(world.shown, lines.dragged[0]);
  assert.equal(world.bubbleAt.at(-1), PLACE.pet.x - 300);
  world.button = { presses: 1, moves: 0, isDown: false };
  await wait(6);
  assert.equal(world.shown, 'Hm, the cache.', 'and what it said before is there again');

  pet.click();
  world.isBusy = true;
  world.button = { presses: 2, moves: 0, isDown: true };
  await wait(0.25);
  world.pointer = ON_PET;
  await wait(0.25);
  assert.deepEqual([world.shown, world.answer.answer], ['Hm, the cache.', 'writing'], 'an answer that is being written is left alone');
  assert.equal(world.bubbleAt.at(-1), PLACE.pet.x);
});

test('a hand on the pet is followed closely, so that a quick drag is measured right', async () => {
  const { world, wait, timers } = await desk();
  const often = () => [...timers.values()];
  await wait(1);
  assert.deepEqual(often(), [250], 'not while it is somewhere else');
  world.pointer = ON_PET;
  await wait(0.25);
  assert.deepEqual(often(), [250, 8]);

  // Down, away and up again, all between two ticks. The pointer moved freely before and after.
  const { x, y } = ON_PET;
  const look = (/** @type {number} */ left, /** @type {boolean} */ isDown, /** @type {number} */ moves) => {
    world.pointer = { x: x - left, y };
    world.button = { presses: isDown || left ? 1 : 0, moves, isDown };
  };
  /** @type {[number, boolean, number][]} */
  const course = [[0, false, 5], [0, true, 5], [90, true, 5], [180, true, 5], [180, false, 5], [180, false, 5], [400, false, 9]];
  const follow = [...timers].find(([, ms]) => ms === 8)?.[0];
  assert.ok(follow);
  for (const [left, isDown, moves] of course) {
    look(left, isDown, moves);
    follow();
  }
  assert.deepEqual(world.moves, [90, 180, 180].map((left) => ({ x: -left, y: 0 })));

  await wait(1);
  assert.deepEqual(often(), [250], 'the hand is gone, and the bubble stands still');
});

test('a touch is answered whatever is on screen, and that comes back', async () => {
  const { pet, world, agentSays, asks, wait, click } = await desk();
  agentSays('Hm, the cache.');
  await wait(0.25);
  await click();
  assert.equal(world.shown, lines.poked[0]);
  await wait(6);
  assert.equal(world.shown, 'Hm, the cache.');
  await wait(15);
  assert.equal(world.shown, null);

  asks();
  await wait(0.25);
  for (const next of [lines.poked[1], question, lines.poked[0], question]) {
    await click();
    assert.equal(world.shown, next, 'the only question gives way to a joke, and the next click brings it back');
  }
  await click();
  await wait(6);
  assert.equal(world.shown, question, 'it also comes back by itself');
  pet.close();
  await wait(1);
  assert.equal(world.shown, null, 'once');
});

test('a field that was opened and left empty is not in the way of a click', async () => {
  const { pet, world, asks, wait, click } = await desk();
  asks();
  await wait(1);
  pet.click();
  assert.equal(world.answer.answer, 'writing');
  await click();
  assert.equal(world.shown, lines.poked[0]);
  await wait(6);
  assert.deepEqual([world.shown, world.answer.answer], [question, 'closed']);
});

test('a click on the pet brings back a question that was closed, to be answered', async () => {
  const { pet, world, asks, ownerWrites, wait, click } = await desk();
  asks();
  await wait(1);
  pet.close();
  await wait(1);
  assert.equal(world.shown, null);
  await click();
  assert.equal(world.shown, question);
  await wait(5 * MINUTE);
  assert.equal(world.shown, question, 'it stays, as it did the first time');
  pet.click();
  pet.send('Red');
  assert.equal(world.sent[0].chat, 'chat-of-s');
  world.arrive({ kind: 'sent' });
  ownerWrites();
  await wait(5);
  await click();
  assert.equal(world.shown, lines.poked[0], 'answered, so there is time for a joke');
});

test('a question the owner ignores is gone for good, the next one of that chat is not', async () => {
  const { pet, world, asks, stops, wait, click } = await desk();
  asks();
  await wait(1);
  pet.ignore();
  assert.equal(world.shown, null);
  world.aloud.length = 0;
  await wait(3 * 60 * MINUTE);
  assert.deepEqual([world.shown, world.aloud], [null, []], 'no reminder');
  await click();
  assert.equal(world.shown, lines.poked[0], 'and a click on the pet finds nothing open');
  await wait(10);
  stops({});
  await wait(1);
  assert.equal(world.shown, lines.finished.replace('{project}', 'Shop'), 'what else happens in that chat is still told');
  asks('And now?');
  await wait(1);
  assert.equal(world.shown, question.replace('Blue or red?', 'And now?'));
});

test('a reminder can be ignored too, and the other questions stay open', async () => {
  const { pet, world, asks, wait } = await desk();
  asks('Old?', { session: 'old' });
  await wait(5 * MINUTE);
  asks('Older than the reminder?', { session: 'new' });
  await wait(5 * MINUTE + 1);
  assert.equal(world.shown, `${lines.reminders[0]} “Old?”`);
  pet.ignore();
  await wait(1);
  assert.equal(world.shown, question.replace('Blue or red?', 'Older than the reminder?'));
  pet.close();
  await wait(5 * MINUTE);
  assert.equal(world.shown, `${lines.reminders[0]} “Older than the reminder?”`);
  pet.ignore();
  await wait(3 * 60 * MINUTE);
  assert.equal(world.shown, null);
});

test('only a question can be ignored, and not while it is being answered', async () => {
  const { pet, world, asks, agentSays, wait } = await desk();
  pet.ignore();
  agentSays('Stays.', { stays: true });
  await wait(1);
  pet.ignore();
  assert.equal(world.shown, 'Stays.');
  pet.close();
  asks();
  await wait(1);
  pet.click();
  pet.ignore();
  assert.deepEqual([world.shown, world.answer.answer], [question, 'writing']);
});

test('every further click brings the question before that one, and none gets lost', async () => {
  const { pet, world, asks, wait, click } = await desk();
  for (const session of ['a', 'b', 'c']) {
    asks(`${session}?`, { session });
    await wait(1);
    pet.close();
  }
  const said = (/** @type {string} */ session) => question.replace('Blue or red?', `${session}?`);
  for (const session of ['c', 'b', 'a', 'c']) {
    await click();
    assert.equal(world.shown, said(session));
  }
  for (const next of [said('a'), said('b'), null]) {
    pet.close();
    await wait(1);
    assert.equal(world.shown, next, 'once each');
  }
});

test('a question that is still waiting for its turn is not shown twice', async () => {
  const { pet, world, agentSays, asks, wait, click } = await desk();
  agentSays('Hm, the cache.', { session: 'other' });
  await wait(1);
  asks();
  await click();
  assert.equal(world.shown, question);
  pet.close();
  await wait(1);
  assert.equal(world.shown, 'Hm, the cache.', 'what it was saying comes back');
  pet.close();
  await wait(1);
  assert.equal(world.shown, null);
});

test('a click on the pet leaves an answer that is being written alone, and a pet at rest', async () => {
  const { pet, world, settings, asks, wait, click } = await desk();
  asks('Old?', { session: 'old' });
  await wait(1);
  asks();
  await wait(1);
  pet.close();
  await wait(1);
  assert.equal(world.shown, question, 'the old one was on screen first');
  pet.click();
  world.isBusy = true;
  await click();
  assert.deepEqual([world.shown, world.answer.answer], [question, 'writing']);
  pet.close();
  settings.quiet = true;
  await click();
  assert.equal(world.shown, null);
});

test('what an agent says comes right after the answer to a touch', async () => {
  const { world, agentSays, wait, click } = await desk();
  await click();
  agentSays('Hm, the cache.');
  await wait(1);
  assert.equal(world.shown, lines.poked[0]);
  await wait(5);
  assert.equal(world.shown, 'Hm, the cache.');
});

test('a click that is not for the pet gets no answer', async () => {
  const { world, choose, wait, click } = await desk();
  await click(AWAY);
  assert.equal(world.shown, null, 'elsewhere');
  await click({ x: PLACE.pet.x + 2, y: ON_PET.y });
  assert.equal(world.shown, null, 'beside the sprite, where Orca does not feel it either');
  world.isGearHit = true;
  await click();
  assert.equal(world.shown, null, 'the gear or its menu');
  world.isGearHit = false;
  world.place = null;
  await click();
  world.place = PLACE;
  await wait(0.25);
  assert.equal(world.shown, null, 'another window lies over the pet');
  choose(labels.rest);
  await click();
  assert.equal(world.shown, null, 'it rests');
  choose(labels.rest);
  await click();
  assert.equal(world.shown, lines.poked[0]);
});

test('where the button cannot be told, the pet feels nothing and does not look for it', async () => {
  const { world, wait, click, timers } = await desk();
  world.button = null;
  await click();
  await wait(1);
  assert.equal(world.shown, null);
  assert.deepEqual([...timers.values()], [250]);
});

test('a hand that rests on the pet is looked at less often, but still between any two ends of a click', async () => {
  const { world, choose, wait, timers } = await desk();
  const often = () => [...timers.values()];
  world.pointer = ON_PET;
  await wait(1);
  assert.deepEqual(often(), [250, 30]);
  await wait(MINUTE);
  assert.deepEqual(often(), [250, 30]);

  const look = [...timers].find(([, ms]) => ms === 30)?.[0];
  world.button = { presses: 1, moves: 0, isDown: true };
  look?.();
  assert.deepEqual(often(), [250, 8], 'it may be the start of a drag');
  world.button = { presses: 1, moves: 0, isDown: false };
  await wait(1);
  assert.equal(world.shown, lines.poked[0]);
  assert.deepEqual(often(), [250, 30]);

  choose(labels.rest);
  await wait(0.25);
  assert.deepEqual(often(), [250], 'at rest it has no answer to give');
});

test('a hand that stays on the pet after a drag is still looked at closely', async () => {
  const { world, wait, timers } = await desk();
  world.pointer = ON_PET;
  await wait(0.25);
  world.button = { presses: 1, moves: 0, isDown: true };
  await wait(0.25);
  world.pointer = { x: ON_PET.x - 500, y: ON_PET.y };
  await wait(1);
  world.button = { presses: 1, moves: 1, isDown: false };
  await wait(1);
  assert.deepEqual([...timers.values()], [250, 30], 'the pet is under it, far from where it was');
});

test('at rest a bubble that is open comes along as closely as ever', async () => {
  const { world, choose, wait, timers } = await desk();
  choose(labels.rest);
  choose('Talk to Mochi');
  world.pointer = ON_PET;
  await wait(1);
  assert.equal(world.shown, lines.listening);
  assert.deepEqual([...timers.values()], [250, 30]);
});

test('a joke does not come back after a talk, but what an agent said does', async () => {
  const { pet, world, agentSays, choose, wait, click } = await desk();
  await click();
  assert.equal(world.shown, lines.poked[0]);
  choose('Talk to Mochi');
  await wait(1);
  assert.equal(world.shown, lines.listening);
  pet.close();
  await wait(1);
  assert.equal(world.shown, null);

  agentSays('Hm, the cache.');
  choose('Talk to Mochi');
  await wait(1);
  pet.close();
  await wait(1);
  assert.equal(world.shown, 'Hm, the cache.');
});

// The gear

// Orca's updates

test('the owner hears once for each version of Orca what no longer works, in the language of the menu', async () => {
  const { world, wait, pet, settings } = await desk({ language: 'th' });
  await wait(MINUTE);
  assert.equal(world.shown, null, 'nothing is wrong');
  world.orca = { version: '2', lost: ['position'] };
  await wait(31);
  const { orcaLost, lost, orcaChanged } = LABELS.th;
  assert.equal(world.shown, orcaLost.replace('{what}', lost.position));
  await wait(10 * MINUTE);
  assert.ok(world.shown, 'it stays until it is closed');
  pet.close();
  await wait(60 * MINUTE);
  assert.equal(world.shown, null);
  assert.deepEqual(settings.orcaTold, { version: '2', lost: ['position'] }, 'and is not said again after a restart');
  assert.equal(pet.menu()[0].label, orcaChanged);

  world.orca = { version: '2', lost: ['position', 'chats'] };
  await wait(31);
  assert.equal(world.shown, orcaLost.replace('{what}', lost.chats), 'only what is new');
  pet.close();
  world.orca = { version: '3', lost: ['position'] };
  await wait(31);
  assert.equal(world.shown, orcaLost.replace('{what}', lost.position));
  pet.close();
  world.orca = { version: '4', lost: [] };
  await wait(31);
  assert.notEqual(pet.menu()[0].label, orcaChanged);
  assert.deepEqual(world.notices, []);
});

test('nothing is said about Orca during a break, only after it', async () => {
  const { world, wait, choose, settings } = await desk();
  choose(labels.rest);
  world.orca = { version: '2', lost: ['chats'] };
  await wait(20 * MINUTE);
  assert.deepEqual([world.shown, world.notices, settings.orcaTold], [null, [], null]);
  choose(labels.rest);
  await wait(31);
  assert.ok(world.shown?.includes(labels.lost.chats));
});

test('where the pet cannot be seen the system tells it, once somebody is there', async () => {
  const { world, wait } = await desk();
  Object.assign(world, { place: null, isHere: false, orca: { version: '2', lost: ['window'] } });
  await wait(20 * MINUTE);
  assert.deepEqual(world.notices, []);
  world.isHere = true;
  await wait(31);
  assert.deepEqual(world.notices, [labels.orcaLost.replace('{what}', labels.lost.window)]);
  world.place = PLACE;
  await wait(20 * MINUTE);
  assert.equal(world.shown, null, 'and the pet does not say it too');
  assert.equal(world.notices.length, 1);
});

test('what works again before it was told is not told', async () => {
  const { world, wait } = await desk();
  Object.assign(world, { place: null, orca: { version: '2', lost: ['chats'] } });
  await wait(MINUTE);
  world.orca = { version: '2', lost: [] };
  await wait(31);
  world.place = PLACE;
  await wait(10 * MINUTE);
  assert.deepEqual([world.shown, world.notices], [null, []]);
});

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

test('a part that cannot end does not keep the others open', async (t) => {
  const complaint = t.mock.method(console, 'error', () => {});
  const { pet, parts, world } = await desk();
  world.log.length = 0;
  for (const part of [parts.listener, parts.voice]) part.stop = () => { throw new Error('stuck'); };
  pet.stop();
  assert.deepEqual(world.log, ['clock off', 'bubble gone', 'gear gone', 'tray gone']);
  assert.equal(complaint.mock.callCount(), 2);
});

test('closing before the start does no harm', () => {
  new PetTalk({ persona }).stop();
});

test('starting the app again opens the menu', async () => {
  new PetTalk({ persona }).openMenu(); // too early
  const { pet, world } = await desk();
  world.log.length = 0;
  pet.openMenu();
  assert.deepEqual(world.log, ['menu']);
  pet.stop();
  world.log.length = 0;
  pet.openMenu();
  assert.deepEqual(world.log, []);
});
