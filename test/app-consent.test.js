import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Consent } from '../app/consent.js';
import { readPersona } from '../core/persona.js';

/** @param {string} id */
const character = (id) => readPersona(readFileSync(new URL(`../characters/${id}/character.json`, import.meta.url), 'utf8'));

const FILE = '/home/me/{odd}/settings.json';

/** @param {string} id @param {number} response the button that is pressed */
function asking(id, response) {
  /** @type {any[]} */
  const windows = [];
  /** @type {unknown[]} */
  const log = [];
  const showMessageBox = async (/** @type {any} */ options) => (log.push('window'), windows.push(options), { response, checkboxChecked: false });
  const consent = new Consent({ persona: character(id), app: { focus: (options) => log.push(options) }, dialog: { showMessageBox }, settingsFile: FILE });
  return { consent, windows, log };
}

test('only the button that allows it is a yes', async () => {
  const { consent, windows, log } = asking('mochi', 1);
  assert.equal(await consent.ask(3), true);
  assert.deepEqual(log, [{ steal: true }, 'window'], 'not behind Orca');
  const [{ buttons, defaultId, cancelId }] = windows;
  assert.equal(buttons[1], 'Allow');
  assert.deepEqual([defaultId, cancelId], [0, 0], 'neither Enter nor Escape says yes');
  assert.equal(await asking('mochi', 0).consent.ask(3), false);
});

test('where a message box would stop the app, it hangs on a window that goes with it', async () => {
  for (const end of [async () => ({ response: 1, checkboxChecked: false }), async () => Promise.reject(new Error('no screen'))]) {
    /** @type {unknown[]} */
    const log = [];
    const holder = /** @type {any} */ ({ destroy: () => log.push('gone') });
    const showMessageBox = (/** @type {unknown[]} */ ...given) => (log.push(given[0] === holder && given.length === 2), end());
    const consent = new Consent({ persona: character('mochi'), app: { focus() {} }, dialog: { showMessageBox }, settingsFile: FILE, openHolder: () => holder });
    await consent.ask(3).catch(() => {});
    assert.deepEqual(log, [true, 'gone']);
  }
});

test('the window says what is sent, whose work that is and what it costs', async () => {
  for (const [id, words] of /** @type {const} */ ([
    ['mochi', ['Mochi', 'your plan', 'Claude Code', 'Codex', '12 hours', 'folder', 'user name', 'system prompt', 'menu']],
    ['khanom', ['Khanom', 'โควต้า', 'Claude Code', 'Codex', '12 ชั่วโมง', 'โฟลเดอร์', 'ชื่อผู้ใช้', 'system prompt', 'เมนู']],
  ])) {
    const { consent, windows } = asking(id, 0);
    await consent.ask(3);
    await consent.ask(0);
    const [withChats, without] = windows.map(({ message, detail }) => `${message}\n${detail}`);
    for (const word of words) assert.ok(without.includes(word), `${id}: ${word}`);
    assert.doesNotMatch(withChats, /[{}]/);
    assert.match(withChats, /up to 3 a day|วันละ 3 ครั้ง/);
    assert.doesNotMatch(without, /a day|วันละ/, 'nothing about chats it would not start');
  }
});

test('a choice that is not saved: the window says which one, what may happen and which file it is about', async () => {
  for (const [id, choice, title, words] of /** @type {const} */ ([
    ['mochi', 'off', /^Claude is switched off/, ['“Allow”']],
    ['mochi', 'chats', /^How often Mochi may start a chat/, ['Mochi may start chats as often as you chose before']],
    ['khanom', 'off', /^ปิดการใช้ Claude แล้ว/, ['“อนุญาต”']],
    ['khanom', 'chats', /Khanom ชวนคุยบ่อยแค่ไหน$/, ['Khanom อาจกลับไปชวนคุยตามจำนวนครั้งที่เคยเลือกไว้']],
  ])) {
    const { consent, windows, log } = asking(id, 0);
    await consent.tellUnsaved(choice);
    assert.deepEqual(log, [{ steal: true }, 'window']);
    const [{ message, detail, buttons, type }] = windows;
    assert.deepEqual([buttons.length, type], [1, 'warning']);
    assert.match(message, title);
    const ways = id === 'mochi' ? ['After a restart', 'choose again in the menu', 'delete the file'] : ['หลังเปิดแอปใหม่', 'เลือกในเมนูอีกครั้ง', 'ลบไฟล์'];
    for (const word of [...words, ...ways, FILE]) assert.ok(detail.includes(word), `${id}: ${word}`);
    if (choice === 'chats') assert.doesNotMatch(message + detail, /switched off|“Allow”|ปิดการใช้|“อนุญาต”/, 'Claude is not off');
  }
});
