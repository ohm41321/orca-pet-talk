import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEAD_X, layout, petRect, spriteRect } from '../core/placement.js';

const window = { x: 0, y: 33, width: 1470, height: 923 };
const bubble = { width: 300, height: 90 };

/** @param {number} x @param {number} y @param {number} size */
const petAt = (x, y, size, zoom = 1) => ({ x, y, size, zoom, visible: true });

test('a pet in the corner keeps the bubble inside the window', () => {
  const pet = petRect(window, petAt(1220, 673, 250));
  assert.deepEqual(pet, { x: 1220, y: 706, width: 250, height: 250 });
  const place = layout(window, pet, bubble);
  assert.deepEqual([place.x, place.y, place.tailUp], [1162, 627, false]);
  assert.equal(place.y + bubble.height, pet.y + 11, 'only the tail reaches into the box');
  assert.ok(Math.abs(place.x + place.tailX - (1220 + 250 * HEAD_X)) < 0.01);
});

test('a pet near the top puts the bubble below', () => {
  const pet = petRect(window, petAt(600, 50, 250));
  const place = layout(window, pet, bubble);
  assert.equal(place.tailUp, true);
  assert.equal(place.y, pet.y + pet.height);
});

test('a pet at the left edge keeps the bubble and its tail inside', () => {
  const place = layout(window, petRect(window, petAt(-50, 400, 60)), bubble);
  assert.equal(place.x, 8);
  assert.equal(place.tailX, 28);
});

test('a position from a larger window is clamped and zoomed', () => {
  const small = { x: 100, y: 100, width: 800, height: 600 };
  assert.deepEqual(petRect(small, petAt(1220, 673, 200)), { x: 700, y: 500, width: 200, height: 200 });
  assert.deepEqual(petRect(small, petAt(100, 50, 100, 1.2)), { x: 220, y: 160, width: 120, height: 120 });
});

test('the pet stays below the title bar, unless the window is too low for that', () => {
  assert.equal(petRect(window, petAt(600, 0, 250)).y, 33 + 36);
  assert.equal(petRect(window, petAt(600, 36, 250)).y, 33 + 36);
  assert.equal(petRect(window, petAt(600, 37, 250)).y, 33 + 37);
  assert.equal(petRect(window, petAt(600, 0, 250, 1.5)).y, 33 + 54, 'the title bar is measured in CSS pixels');
  const low = { ...window, height: 270 };
  assert.equal(petRect(low, petAt(600, 0, 250)).y, 33 + 20);
  assert.equal(petRect(low, petAt(600, 0, 250, 1.5)).y, 33, 'the pet is higher than the window');
});

test('the sprite is as high as its box and stands at the right edge', () => {
  assert.deepEqual(spriteRect({ x: 100, y: 50, width: 208, height: 208 }), { x: 116, y: 50, width: 192, height: 208 });
});
