import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftButton } from '../system/mouse.js';

test('the button can be asked for on macOS, and nothing throws elsewhere', (t) => {
  const complaint = t.mock.method(console, 'error', () => {});
  const button = leftButton();
  if (process.platform === 'darwin') {
    assert.ok(button);
    assert.deepEqual(Object.values(button).map((value) => typeof value), ['number', 'number', 'boolean']);
  } else assert.equal(button, null);
  assert.deepEqual(complaint.mock.calls.map((call) => call.arguments), []);
});
