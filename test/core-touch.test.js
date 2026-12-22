import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Presses, Touches } from '../core/touch.js';

/** A pet between 100 and 200, and a hand that is looked at every quarter of a second. */
function hand() {
  /** @type {Touches<string>} */
  const touches = new Touches();
  const mouse = { now: 0, x: 150, presses: 7, moves: 40, isDown: false };
  /** @param {Partial<typeof mouse>} change what happened since the last look */
  const look = (change = {}) => {
    Object.assign(mouse, { now: mouse.now + 250 }, change);
    const { now, x, ...button } = mouse;
    return touches.look({ now, pointer: { x, y: 0 }, button, grab: (point) => (point.x >= 100 && point.x < 200 ? 'pet' : null) });
  };
  return { look, mouse };
}
const POKED = { kind: 'poked', place: 'pet' };

test('a click, however short or long', () => {
  const { look } = hand();
  assert.equal(look(), null, 'presses from before the first look do not count');
  assert.equal(look(), null);
  assert.deepEqual(look({ presses: 8 }), POKED, 'down and up between two looks');
  assert.equal(look(), null, 'once');
  assert.equal(look({ presses: 9, isDown: true }), null);
  assert.equal(look(), null);
  assert.deepEqual(look({ isDown: false, x: 152 }), POKED, 'a hand is never quite still');
});

test('a click by a hand that comes or goes', () => {
  const { look } = hand();
  look({ x: 900 });
  assert.deepEqual(look({ x: 150, moves: 60, presses: 8 }), POKED, 'came and clicked');
  assert.equal(look({ presses: 9, isDown: true }), null);
  assert.deepEqual(look({ x: 900, moves: 80, isDown: false }), POKED, 'let go and left');
});

test('a click beside the pet', () => {
  const { look } = hand();
  look({ x: 300 });
  assert.equal(look({ presses: 8, isDown: true }), null);
  assert.equal(look({ x: 150 }), null, 'something else is dragged over the pet');
  assert.equal(look({ isDown: false }), null);
});

test('dragging', () => {
  const { look } = hand();
  /** @param {string} kind @param {number} x */
  const by = (kind, x) => ({ kind, place: 'pet', by: { x, y: 0 } });
  look();
  assert.equal(look({ x: 153, presses: 8, isDown: true }), null, 'not yet');
  assert.deepEqual(look({ x: 400 }), by('dragging', 250), 'from where the hand rested');
  assert.deepEqual(look({ x: 151 }), by('dragging', 1), 'on its way, even back where it was');
  assert.deepEqual(look({ x: 450, isDown: false }), by('dragged', 300));
  assert.equal(look(), null, 'once');
  look({ x: 150, moves: 50 });
  assert.deepEqual(look({ x: 190, presses: 9 }), { kind: 'dragged', place: 'pet', by: { x: 40, y: 0 } }, 'between two looks');
});

test('after a long pause nobody knows what was pressed where', () => {
  const { look, mouse } = hand();
  look();
  look({ presses: 8, isDown: true });
  assert.equal(look({ now: mouse.now + 5000, isDown: false }), null);
  assert.equal(look({ now: mouse.now + 5000, presses: 12 }), null);
  assert.deepEqual(look({ presses: 13 }), POKED);
});

/** The same pet where the system only tells whether the button is down, and perhaps that it was pressed since the last look. */
function plainHand() {
  const presses = new Presses();
  /** @type {Touches<string>} */
  const touches = new Touches();
  let now = 0;
  /** @param {number} x @param {boolean} [isDown] @param {boolean} [wasPressed] */
  return (x, isDown = false, wasPressed = false) => touches.look({
    now: (now += 8), pointer: { x, y: 0 }, button: presses.look(isDown, wasPressed), grab: (point) => (point.x >= 100 && point.x < 200 ? 'pet' : null),
  });
}

test('a click where only the button itself can be seen', () => {
  const look = plainHand();
  look(900, true, true);
  assert.equal(look(150, true), null, 'pressed somewhere else before the first look');
  assert.equal(look(150), null);
  assert.equal(look(150, true), null);
  assert.equal(look(151, true), null);
  assert.deepEqual(look(151), POKED);
  assert.equal(look(151), null, 'once');
  look(900);
  assert.equal(look(150, true), null, 'came and pressed');
  assert.deepEqual(look(900), POKED, 'let go and left');
  look(150);
  assert.deepEqual(look(150, false, true), POKED, 'down and up between two looks');
  assert.equal(look(150, true, true), null);
  assert.equal(look(150, true, true), null, 'up and down again between two looks');
  assert.deepEqual(look(150), POKED);
});

test('dragging where only the button itself can be seen', () => {
  const look = plainHand();
  look(150);
  assert.equal(look(150, true), null);
  assert.deepEqual(look(300, true), { kind: 'dragging', place: 'pet', by: { x: 150, y: 0 } });
  assert.deepEqual(look(420, true), { kind: 'dragging', place: 'pet', by: { x: 270, y: 0 } });
  assert.deepEqual(look(480), { kind: 'dragged', place: 'pet', by: { x: 270, y: 0 } }, 'where it was last seen in the hand');
  assert.equal(look(150), null);
});
