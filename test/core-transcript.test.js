import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { test } from 'node:test';
import { readPersona } from '../core/persona.js';
import { speechFor } from '../core/stop.js';
import { claudeFolder, claudeNews, codexNews, codexSession, questionAtEnd } from '../core/transcript.js';

/** @param {string} id */
const character = (id) => readPersona(readFileSync(new URL(`../characters/${id}/character.json`, import.meta.url), 'utf8'));
const mochi = character('mochi');
const khanom = character('khanom');

const now = Date.parse('2026-12-22T06:16:00Z');
const recently = '2026-12-22T06:15:48.663Z';
const scratch = '/x/0123456789abcdef0123456789abcdef';
const text = { type: 'text', text: 'done' };

/** @param {object} block @param {object} [entry] */
const assistant = (block, entry, stop_reason = 'end_turn') =>
  JSON.stringify({
    type: 'assistant', isSidechain: false, sessionId: 's1', timestamp: recently, entrypoint: 'orca', cwd: '/c/My App',
    message: { stop_reason, content: [block] }, ...entry,
  });

/** @param {string} line @param {string|null} [folder] */
const claudeStop = (line, folder = null) => {
  const news = claudeNews(line, folder, now);
  return news?.type === 'stopped' ? news.stop : null;
};

test('Claude stops', () => {
  const stop = claudeStop(assistant(text));
  assert.deepEqual(stop, {
    kind: 'finished', question: '', session: 's1', call: null, cwd: '/c/My App', at: Date.parse(recently), tookMs: null,
  });
  assert.equal(stop && speechFor(stop, khanom).text, 'My App เสร็จแล้วนะ แวะมาดูหน่อย');
  assert.equal(claudeStop(assistant({ type: 'thinking', thinking: '' })), null);
  assert.equal(claudeStop(assistant(text, {}, 'tool_use')), null);
  assert.equal(claudeStop(assistant(text, { timestamp: '2026-12-22T05:00:00.000Z' })), null, 'an old line copied into a new file');
  assert.equal(claudeStop(assistant(text, { entrypoint: 'sdk-cli' })), null);
  assert.equal(claudeStop(assistant(text, { isSidechain: true })), null);
  assert.equal(claudeStop(assistant(text, { isApiErrorMessage: true }, 'stop_sequence'))?.kind, 'trouble');
  assert.equal(claudeStop(assistant({ type: 'tool_use', id: 'toolu_1', name: 'ExitPlanMode', input: {} }, {}, 'tool_use'))?.kind, 'plan');
});

test('a notice names the folder the Claude session started in', () => {
  const head = `{"type":"mode"}\n{"cwd":"/c/Real Project"}\n{"cwd":"${scratch}"}\n{"cwd":"/c/cut`;
  assert.equal(claudeFolder(head, '/h'), '/c/Real Project');
  assert.equal(claudeFolder(head, '/c/Real Project'), null);
  assert.equal(claudeFolder(JSON.stringify({ cwd: os.homedir() })), null);
  assert.equal(claudeFolder('{"type":"mode"}\n{"message":{"cwd":"/c/nested"}}\n{"cwd":"/c/cut', '/h'), null);
  const line = assistant(text);
  const started = claudeStop(line, '/c/Real Project');
  assert.ok(started && speechFor(started, mochi).text.startsWith('Real Project '));
  const nameless = claudeStop(line, scratch);
  assert.ok(nameless && !speechFor(nameless, mochi).text.includes('0123'));
});

test('Claude asks', () => {
  const ask = { type: 'tool_use', id: 'toolu_1', name: 'AskUserQuestion', input: { questions: [{ question: 'เอาแบบไหน?' }] } };
  const box = claudeStop(assistant(ask, {}, 'tool_use'));
  assert.equal(box?.call, 'toolu_1');
  assert.equal(box && speechFor(box, khanom).text, 'มีเรื่องถามหน่อย: เอาแบบไหน?');
  assert.equal(box && speechFor(box, mochi).isBox, true);
  const typed = claudeStop(assistant({ type: 'text', text: 'เสร็จแล้ว\n\nให้ **deploy** เลยไหม' }));
  assert.equal(typed?.kind, 'question');
  assert.equal(typed?.question, 'ให้ deploy เลยไหม');
  assert.equal(typed && speechFor(typed, mochi).isBox, false);
  const empty = claudeStop(assistant({ ...ask, input: {} }, {}, 'tool_use'));
  assert.deepEqual([empty?.kind, empty?.question], ['question', '']);
});

test('which replies ask', () => {
  for (const asks of [
    'ให้ commit เลยไหมครับ', 'ให้ลงมือเลยไหมครับ? ผมแนะนำให้ทำ', 'Ship it?', 'Ship it? ', '“Ship it?”', 'เลือกก่อนว่าจะทำข้อไหน', 'ทำต่อไหมคะ\n\n---', 'ทำต่อไหม\r\n',
  ]) {
    assert.notEqual(questionAtEnd(asks), null, asks);
  }
  for (const tells of ['ทดสอบผ่าน 14 ข้อ', 'จะสรุปให้ว่าผ่านไหม แล้วส่งบทเต็มให้นะคะ', 'ถามว่าเอาไหม?\nเสร็จแล้ว', 'ระวังไหม้ครับ', '', '???']) {
    assert.equal(questionAtEnd(tells), null, tells);
  }
  assert.equal(questionAtEnd('> **Ship** `it`?'), 'Ship it?');
});

test('the owner replies to Claude', () => {
  /** @param {unknown} content @param {object} [entry] */
  const user = (content, entry) =>
    claudeNews(JSON.stringify({ type: 'user', sessionId: 's1', timestamp: '2026-12-22T06:15:48Z', message: { role: 'user', content }, ...entry }), null, now);
  const replied = { type: 'replied', session: 's1', calls: [], at: now - 12_000 };
  assert.deepEqual(user('เอาเลย'), replied);
  assert.deepEqual(user([{ type: 'text', text: 'เอาเลย' }]), replied);
  assert.deepEqual(user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'A' }]), { ...replied, calls: ['toolu_1'] });
  assert.equal(user('note', { isMeta: true }), null);
  assert.equal(user('a background task finished', { origin: { kind: 'task-notification' } }), null, 'nobody answered');
  assert.equal(user('what was said before', { isCompactSummary: true }), null, 'nobody answered');
  assert.notEqual(user('เอาเลย', { origin: { kind: 'human' } }), null);
  assert.equal(user('to a subagent', { isSidechain: true }), null);
  // The owner may go on with a chat somewhere else, as in an editor.
  for (const entrypoint of ['orca', 'cli', 'claude-vscode', 'something-new']) assert.deepEqual(user('เอาเลย', { entrypoint }), replied);
  for (const entrypoint of ['sdk-cli', 'sdk-ts']) assert.equal(user('from a script', { entrypoint }), null, 'nobody looks at that session');
});

test('Codex', () => {
  /** @param {string} type @param {object} payload */
  const line = (type, payload) => JSON.stringify({ type, timestamp: recently, payload });
  const main = codexSession('{"type":"session_meta","payload":{"id":"t1","cwd":"/c/web","source":"vscode"}}');
  const sub = codexSession('{"type":"session_meta","payload":{"id":"t2","cwd":"/c/web","source":{"subagent":{}},"thread_source":"subagent"}}');
  assert.deepEqual(main, { id: 't1', cwd: '/c/web', isSubagent: false });
  assert.ok(main && sub?.isSubagent);
  assert.equal(codexSession('{"type":"other","payload":{"cwd":"/c"}}'), null);
  /** @param {string} written */
  const stop = (written) => {
    const news = codexNews(written, main, now);
    return news?.type === 'stopped' ? news.stop : null;
  };
  const done = line('event_msg', { type: 'task_complete', last_agent_message: 'ok', duration_ms: 90000 });
  assert.deepEqual(stop(done), {
    kind: 'finished', question: '', session: 't1', call: null, cwd: '/c/web', at: Date.parse(recently), tookMs: 90_000,
  });
  assert.equal(codexNews(done, sub, now), null);
  assert.equal(codexNews(done, main, now + 120_000), null, 'an old line copied into a new file');
  const asks = stop(line('event_msg', { type: 'task_complete', last_agent_message: 'ให้ทำต่อไหมครับ' }));
  assert.deepEqual([asks?.kind, asks?.question, asks?.tookMs], ['question', 'ให้ทำต่อไหมครับ', null]);
  for (const key of ['title', 'question']) {
    const call = { type: 'function_call', name: 'request_user_input_async', arguments: JSON.stringify({ questions: [{ [key]: 'ทางไหนดี' }] }) };
    assert.equal(stop(line('response_item', call))?.question, 'ทางไหนดี');
  }
  assert.equal(stop(line('response_item', { type: 'function_call', name: 'request_user_input', arguments: 'cut {' }))?.question, '');
  for (const payload of [{ type: 'task_started' }, { type: 'message', role: 'user', content: [] }]) {
    const type = payload.role ? 'response_item' : 'event_msg';
    assert.deepEqual(codexNews(line(type, payload), main, now), { type: 'replied', session: 't1', calls: [], at: Date.parse(recently) });
  }
  assert.equal(codexNews(line('response_item', { type: 'message', role: 'assistant', content: [] }), main, now), null);
});

test('a line that is cut short or holds something else is no news and no error', () => {
  const codex = { id: 't1', cwd: '/c/web', isSubagent: false };
  const lines = [
    '', 'null', '7', '[]', '{', '"type":"user"', '{"type":"user"}', '{"type":"user","message":null}',
    '{"type":"assistant","x":"end_turn"}', '{"type":"assistant","message":null,"x":"end_turn"}',
    assistant(text).slice(0, -1), assistant(text, { message: { stop_reason: 'end_turn', content: [null, 'x'] } }),
    '{"payload":null,"x":"task_complete"}', '{"timestamp":"never","payload":{"type":"task_complete"}}', '["task_started"]',
  ];
  for (const line of lines) {
    assert.equal(claudeNews(line, null, now), null, line);
    assert.equal(codexNews(line, codex, now), null, line);
    assert.equal(codexSession(line), null, line);
  }
  for (const line of ['', 'null', '"cwd"', '{"cwd":7}', '{"cwd":"/c/cut']) assert.equal(claudeFolder(line, '/h'), null, line);
});

test('a line without the words that matter is not parsed', (t) => {
  const parse = t.mock.method(JSON, 'parse');
  claudeNews(assistant({ type: 'tool_use', name: 'Read' }, {}, 'tool_use'), null, now);
  codexNews(JSON.stringify({ type: 'event_msg', timestamp: recently, payload: { type: 'token_count' } }), { id: 't1', cwd: '/c', isSubagent: false }, now);
  claudeFolder('{"type":"mode"}\n{"type":"mode"}', '/h');
  assert.equal(parse.mock.callCount(), 0);
});
