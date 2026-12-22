import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readPersona, recordings } from '../core/persona.js';
import { copyCharacter } from '../setup/characters.js';
import { newHome } from './setup-home.js';

const project = path.join(import.meta.dirname, '..');

/** @param {string} folder @param {string} command */
const record = (folder, command) => spawnSync(process.execPath, [path.join(project, 'make-voice.js'), folder, command], { encoding: 'utf8' });

test('each fixed line is recorded once', (t) => {
  const { at } = newHome(t);
  fs.cpSync(path.join(project, 'characters', 'khanom'), at('khanom'), { recursive: true });
  fs.rmSync(at('khanom', 'voice'), { recursive: true, force: true });
  const lines = recordings(readPersona(fs.readFileSync(at('khanom', 'character.json'), 'utf8')));

  // Node stands in for a text-to-speech program: it is the one program that is surely there.
  const [line, out] = process.platform === 'win32' ? ['!LINE!', '!OUT!'] : ['$LINE', '$OUT'];
  const program = `"${process.execPath}" -e "fs.writeFileSync(process.argv[2], process.argv[1])" "${line}" "${out}"`;
  const { status, stdout, stderr } = record(at('khanom'), program);
  assert.equal(status, 0, stderr);
  assert.equal(stdout.trim().split(/\r?\n/).length, lines.length);
  const names = fs.readdirSync(at('khanom', 'voice')).sort();
  assert.deepEqual(names, lines.map(({ file }) => `${file}.m4a`).sort());
  for (const { file, text } of lines) assert.equal(fs.readFileSync(at('khanom', 'voice', `${file}.m4a`), 'utf8'), text);

  // A command that fails, or writes nothing, does not touch the recordings from before.
  for (const [command, trouble] of [['exit 3', 'the command failed (exit 3)'], ['echo hello', 'the command wrote nothing']]) {
    const failed = record(at('khanom'), command);
    assert.equal(failed.status, 1);
    assert.ok(failed.stderr.startsWith(`finished-1: ${trouble}`), failed.stderr);
  }
  assert.deepEqual(fs.readdirSync(at('khanom', 'voice')).sort(), names);
});

test('a line cannot run as a command', (t) => {
  const { at } = newHome(t);
  fs.cpSync(path.join(project, 'characters', 'mochi'), at('mochi'), { recursive: true });
  const persona = JSON.parse(fs.readFileSync(at('mochi', 'character.json'), 'utf8'));
  const evil = `x" & echo gone>"${at('evil')}" & "$(touch '${at('evil')}')`;
  persona.voice = { finished: [evil] };
  fs.writeFileSync(at('mochi', 'character.json'), JSON.stringify(persona));
  const [first] = recordings(readPersona(JSON.stringify(persona)));
  assert.equal(first.text, evil);

  const isWindows = process.platform === 'win32';
  const save = `"${process.execPath}" -e "fs.writeFileSync(process.env.OUT, process.env.LINE)"`;
  const { status, stderr } = record(at('mochi'), `${save} ${isWindows ? '"!LINE!"' : '"$LINE"'}`);
  assert.equal(status, 0, stderr);
  assert.equal(fs.readFileSync(at('mochi', 'voice', `${first.file}.m4a`), 'utf8'), evil);
  assert.ok(!fs.existsSync(at('evil')));
  if (isWindows) assert.match(record(at('mochi'), `${save} "%LINE%"`).stderr, /Write !LINE!/);
});

test('the app gets the character and its recordings, nothing else', (t) => {
  const { at } = newHome(t, 'from/voice', 'to');
  for (const name of ['character.json', 'persona.md', 'model.onnx', 'voice/finished-1.m4a', 'voice/hello-1.WAV', 'voice/._finished-1.m4a', 'voice/notes.txt']) {
    fs.writeFileSync(at('from', name), name);
  }
  copyCharacter(at('from'), at('to', 'character'));
  const copied = fs.readdirSync(at('to'), { recursive: true }).map((name) => String(name).replaceAll('\\', '/')).sort();
  assert.deepEqual(copied, ['character', 'character/character.json', 'character/persona.md', 'character/voice', 'character/voice/finished-1.m4a', 'character/voice/hello-1.WAV']);
});
