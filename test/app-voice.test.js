import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { Voice } from '../app/voice.js';

const RECORDINGS = ['finished-1.m4a', 'finished-2.m4a', 'question-1.mp3', 'reminder-1.wav', 'reminder-2.wav', 'reminder-10.wav'];

/** @param {import('node:test').TestContext} t @param {{ files?: string[], isMicrophoneOn?: () => Promise<boolean> }} [options] */
function voiceWith(t, { files = RECORDINGS, isMicrophoneOn = async () => false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'pet-voice-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const file of files) writeFileSync(join(folder, file), '');
  /** @type {string[]} */
  const played = [];
  const player = { isPlaying: false, play: (/** @type {string} */ file) => void played.push(basename(file)), stop: () => (player.isPlaying = false) };
  return { voice: new Voice({ folder, player, isMicrophoneOn, random: () => 0 }), player, played };
}

test('a line is not the same twice in a row', async (t) => {
  const { voice, played } = voiceWith(t);
  for (let i = 0; i < 3; i++) await voice.say('finished');
  await voice.say('question');
  await voice.say('question');
  assert.deepEqual(played, ['finished-1.m4a', 'finished-2.m4a', 'finished-1.m4a', 'question-1.mp3', 'question-1.mp3']);
});

test('each reminder has its own recording', async (t) => {
  const { voice, played } = voiceWith(t);
  await voice.say('reminder', 2);
  await voice.say('reminder', 1);
  await voice.say('reminder', 3);
  assert.deepEqual(played, ['reminder-2.wav', 'reminder-1.wav']);
});

test('silent while something records, and when that is not known', async (t) => {
  for (const isMicrophoneOn of [async () => true, () => Promise.reject(new Error('no answer'))]) {
    const { voice, played } = voiceWith(t, { isMicrophoneOn });
    assert.equal(await voice.isFree(), false);
    await voice.say('finished');
    assert.deepEqual(played, []);
  }
});

test('one line at a time', async (t) => {
  const { voice, player, played } = voiceWith(t);
  await Promise.all([voice.say('finished'), voice.say('question')]);
  assert.deepEqual(played, ['finished-1.m4a']);
  player.isPlaying = true;
  assert.equal(await voice.isFree(), false);
  await voice.say('question');
  assert.equal(played.length, 1);
  player.isPlaying = false;
  assert.equal(await voice.isFree(), true);
});

test('a line stopped while it asks about the microphone is not played', async (t) => {
  /** @type {(isOn: boolean) => void} */
  let answer = () => {};
  const { voice, played } = voiceWith(t, { isMicrophoneOn: () => new Promise((resolve) => (answer = resolve)) });
  const line = voice.say('finished');
  voice.stop();
  answer(false);
  await line;
  assert.deepEqual(played, []);
});

test('without recordings there is no voice', async (t) => {
  const { voice } = voiceWith(t, { files: ['readme.txt', 'finished.m4a', '.DS_Store', 'finished-1.txt'] });
  assert.equal(voice.hasLines, false);
  assert.equal(await voice.isFree(), false);
  const player = { isPlaying: false, play: () => assert.fail('nothing to play'), stop: () => {} };
  for (const folder of [null, '/nowhere/voice']) {
    const none = new Voice({ folder, player, isMicrophoneOn: async () => false });
    assert.equal(none.hasLines, false);
    await none.say('hello');
  }
});
