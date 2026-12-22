// The left mouse button, wherever it is pressed. Only asked for, never listened to: that needs no permission on macOS.

import { Presses } from '../core/touch.js';
import { isLeftDown } from './linux.js';
import { native } from './native.js';
import { leftKey } from './windows.js';

/** @import { Button } from '../core/touch.js' */

const SESSION = 0; // kCGEventSourceStateCombinedSessionState
const LEFT_DOWN = 1; // kCGEventLeftMouseDown
const MOVED = 5; // kCGEventMouseMoved, without a button down
const LEFT = 0; // kCGMouseButtonLeft

const quartz = native('The mouse button', (koffi) => {
  const graphics = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
  return {
    count: graphics.func('uint32_t CGEventSourceCounterForEventType(int32_t state, uint32_t type)'),
    isDown: graphics.func('bool CGEventSourceButtonState(int32_t state, uint32_t button)'),
  };
});

const presses = new Presses();

/** @type {Partial<Record<NodeJS.Platform, () => Button|null>>} */
const SYSTEMS = {
  darwin() {
    const cg = quartz();
    return cg && { presses: cg.count(SESSION, LEFT_DOWN), moves: cg.count(SESSION, MOVED), isDown: cg.isDown(SESSION, LEFT) };
  },
  win32() {
    const key = leftKey();
    return key && presses.look(key.isDown, key.wasPressed);
  },
  linux() {
    const isDown = isLeftDown();
    return isDown === null ? null : presses.look(isDown);
  },
};
let hasFailed = false;

/** @returns {Button|null} null where it cannot be told */
export function leftButton() {
  try {
    return SYSTEMS[process.platform]?.() ?? null;
  } catch (error) {
    // Asked many times a second: one line in the log is enough.
    if (!hasFailed) console.error('The mouse button cannot be read:', error);
    hasFailed = true;
    return null;
  }
}
