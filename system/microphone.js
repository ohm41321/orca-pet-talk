// Whether some app is recording or in a call. The pet's voice would end up in it.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { native } from './native.js';

const run = promisify(execFile);

/** Rejects when it cannot be told. @returns {Promise<boolean>} */
export async function isMicrophoneOn() {
  if (process.platform === 'darwin') return isMacRecording();
  if (process.platform === 'win32') return isInUse(await consentStore(), Date.now() - os.uptime() * 1000);
  return isCapturing('/proc/asound') || soundServerRecords();
}

// macOS

const SYSTEM_OBJECT = 1; // kAudioObjectSystemObject

const audio = native('The microphone state', (koffi) => {
  const lib = koffi.load('/System/Library/Frameworks/CoreAudio.framework/CoreAudio');
  // `address` is an AudioObjectPropertyAddress: selector, scope and element, each a UInt32.
  return {
    size: lib.func('int32_t AudioObjectGetPropertyDataSize(uint32_t object, void *address, uint32_t qualifierSize, void *qualifier, void *size)'),
    data: lib.func('int32_t AudioObjectGetPropertyData(uint32_t object, void *address, uint32_t qualifierSize, void *qualifier, void *size, void *data)'),
  };
});

/**
 * A device is "running" while a headset with a microphone only plays, and an app that changes the sound of other apps reads
 * their output as "input". Only both together mean that someone is recorded.
 */
function isMacRecording() {
  const devices = numbersOf(SYSTEM_OBJECT, 'dev#'); // kAudioHardwarePropertyDevices
  if (!devices) throw new Error('CoreAudio gives no list of devices');
  const isRunning = devices.some((device) =>
    (numbersOf(device, 'stm#', 'inpt')?.length ?? 0) > 0 // kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput
    && numbersOf(device, 'gone')?.[0] === 1); // kAudioDevicePropertyDeviceIsRunningSomewhere
  if (!isRunning) return false;
  const processes = numbersOf(SYSTEM_OBJECT, 'prs#'); // kAudioHardwarePropertyProcessObjectList, macOS 14.2
  return !processes || processes.some((process) => numbersOf(process, 'piri')?.[0] === 1); // kAudioProcessPropertyIsRunningInput
}

/**
 * @param {number} object
 * @param {string} selector four letters, as in Apple's headers
 * @returns {Uint32Array|null} the value of a property, null when there is no such property
 */
function numbersOf(object, selector, scope = 'glob') {
  const lib = audio();
  if (!lib) return null;
  const address = new Uint32Array([fourLetters(selector), fourLetters(scope), 0]);
  const size = new Uint32Array(1);
  if (lib.size(object, address, 0, null, size) !== 0) return null;
  const data = new Uint32Array(size[0] / 4);
  if (data.length > 0 && lib.data(object, address, 0, null, size, data) !== 0) return null;
  return data.subarray(0, size[0] / 4);
}

/** @param {string} code */
function fourLetters(code) {
  return Buffer.from(code, 'latin1').readUInt32BE();
}

// Windows

const CONSENT_STORE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
/** From 1601, where Windows counts from, to 1970. */
const EPOCH_MS = 11_644_473_600_000;

async function consentStore() {
  const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  try {
    return (await run(reg, ['query', CONSENT_STORE, '/s'], { windowsHide: true, timeout: 5000, maxBuffer: 1 << 24 })).stdout;
  } catch (error) {
    if (/** @type {{ code?: unknown }} */ (error).code === 1) return ''; // no app has used a microphone yet
    throw error;
  }
}

/**
 * Windows writes down for each app when it last started and stopped using the microphone; stopped at 0 means it still does.
 * @param {string} registry what `reg query` printed
 * @param {number} bootedAt an app that was recording when the computer went down is never marked as stopped
 */
export function isInUse(registry, bootedAt) {
  return registry.split(/^HKEY_/m).some((app) => {
    /** @param {string} name */
    const timeOf = (name) => Number(new RegExp(`^\\s*${name}\\s+REG_QWORD\\s+(0x[0-9a-f]+)`, 'im').exec(app)?.[1] ?? NaN);
    return timeOf('LastUsedTimeStop') === 0 && timeOf('LastUsedTimeStart') / 10_000 - EPOCH_MS >= bootedAt;
  });
}

// Linux

/**
 * True while ALSA is recording from any device. PipeWire and PulseAudio open the device only while an app listens.
 * @param {string} asound
 */
export function isCapturing(asound) {
  /** @param {string} folder @param {RegExp} names */
  const inside = (folder, names) => (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((name) => names.test(name)).map((name) => path.join(folder, name));
  return inside(asound, /^card\d+$/).flatMap((card) => inside(card, /^pcm\d+c$/)).flatMap((device) => inside(device, /^sub\d+$/))
    .some((stream) => /^state:\s*RUNNING/m.test(fs.readFileSync(path.join(stream, 'status'), 'utf8')));
}

/** A Bluetooth headset is no ALSA device. PulseAudio knows it, and so does PipeWire, which answers the same command. */
async function soundServerRecords() {
  try {
    return (await run('pactl', ['list', 'short', 'source-outputs'], { timeout: 3000 })).stdout.trim() !== '';
  } catch (error) {
    if (/** @type {{ killed?: boolean }} */ (error).killed) throw error;
    return false; // not installed, or no sound server runs
  }
}
