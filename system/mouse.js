// The left mouse button, wherever it is pressed. Only counted, never listened to: that needs no permission on macOS.
// Windows and Linux are not looked at yet, so there the pet does not feel a touch.

import { native } from './native.js';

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

/** @returns {Button|null} null where it cannot be told */
export function leftButton() {
  const cg = process.platform === 'darwin' ? quartz() : null;
  return cg && { presses: cg.count(SESSION, LEFT_DOWN), moves: cg.count(SESSION, MOVED), isDown: cg.isDown(SESSION, LEFT) };
}
