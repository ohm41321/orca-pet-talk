import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftButton } from '../system/mouse.js';

test('the button can be asked for, and nothing throws', (t) => {
  const complaint = t.mock.method(console, 'error', () => {});
  const button = leftButton();
  // On Linux only an X server can tell, and the machine that runs the tests may have none.
  if (process.platform !== 'linux' || process.env.DISPLAY) {
    assert.ok(button);
    assert.deepEqual(Object.values(button).map((value) => typeof value), ['number', 'number', 'boolean']);
  } else assert.equal(button, null);
  assert.deepEqual(complaint.mock.calls.map((call) => call.arguments), []);
});
