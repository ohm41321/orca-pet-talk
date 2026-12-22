import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isCapturing, isInUse, isMicrophoneOn } from '../system/microphone.js';

const KEY = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const bootedAt = Date.parse('2026-12-22T06:00:00Z');

/** Windows counts 100-nanosecond steps from 1601. @param {string} time */
const fileTime = (time) => `0x${((BigInt(Date.parse(time)) + 11_644_473_600_000n) * 10_000n).toString(16)}`;

/** @param {string} app @param {string} start @param {string} stop */
const used = (app, start, stop) => [
  '', `${KEY}\\${app}`, '    Value    REG_SZ    Allow', `    LastUsedTimeStart    REG_QWORD    ${start}`, `    LastUsedTimeStop    REG_QWORD    ${stop}`, '',
].join('\r\n');

test('on Windows an app records while its last use has no end', () => {
  const head = `\r\n${KEY}\r\n    Value    REG_SZ    Allow\r\n`;
  const before = fileTime('2026-12-22T05:00:00Z');
  const later = fileTime('2026-12-22T07:00:00Z');
  assert.equal(isInUse('', bootedAt), false);
  assert.equal(isInUse(head, bootedAt), false);
  assert.equal(isInUse(head + used('Camera_8wekyb3d8bbwe', later, later), bootedAt), false);
  assert.equal(isInUse(head + used('Camera_8wekyb3d8bbwe', later, later) + used('NonPackaged\\C:#Call#call.exe', later, '0x0'), bootedAt), true);
  assert.equal(isInUse(head + used('NonPackaged\\C:#Call#call.exe', before, '0x0'), bootedAt), false, 'the computer went down during that call');
  assert.equal(isInUse(head + used('Never', '0x0', '0x0'), bootedAt), false);
});

test('on Linux a capture stream records while it runs', (t) => {
  const asound = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-asound-'));
  t.after(() => fs.rmSync(asound, { recursive: true, force: true }));
  /** @param {string} stream @param {string} status */
  const write = (stream, status) => {
    fs.mkdirSync(path.join(asound, stream), { recursive: true });
    fs.writeFileSync(path.join(asound, stream, 'status'), status);
  };
  fs.writeFileSync(path.join(asound, 'cards'), '');
  assert.equal(isCapturing(asound), false);
  write('card0/pcm0p/sub0', 'state: RUNNING\nowner_pid   : 1\n');
  write('card0/pcm0c/sub0', 'closed\n');
  assert.equal(isCapturing(asound), false, 'playing is not recording');
  write('card1/pcm3c/sub1', 'state: RUNNING\nowner_pid   : 1\n');
  assert.equal(isCapturing(asound), true);
});

test('this system gives an answer', async () => {
  assert.equal(typeof await isMicrophoneOn(), 'boolean');
});
