// Where the pet is in Orca's window, and where its bubble goes.

/** In screen coordinates with the origin at the top left.
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect */

/** What Orca knows about its pet. Position and size are in the page's CSS pixels.
 * @typedef {{ x: number, y: number, size: number, visible: boolean, zoom: number }} PetState */

const MARGIN = 8;
/** Width by height of the sprite. */
const SPRITE = 192 / 208;
const TITLE_BAR = 40;
/** Orca keeps the pet this many CSS pixels below the top of its window, out of the title bar. */
const PET_TOP = 36;
/** A 192x208 sprite is drawn against the right edge of a square box, and the head of most pets is a little left of its middle. */
export const HEAD_X = 1 - SPRITE * 0.51;
/** The tail is 11 pixels long. This much of it reaches into the box, down to the head and between the ears, if there are any. */
const DIP = 11;

/** The part of the box that the sprite fills. Only there does Orca take a click for the pet. @param {Rect} pet @returns {Rect} */
export function spriteRect(pet) {
  const width = pet.width * SPRITE;
  return { ...pet, x: pet.x + pet.width - width, width };
}

/**
 * Orca clamps the stored position to its window, so a window made smaller still shows the whole pet.
 * @param {Rect} window
 * @param {PetState} pet
 * @returns {Rect}
 */
export function petRect(window, pet) {
  const size = pet.size * pet.zoom;
  const right = Math.max(0, window.width - size);
  const bottom = Math.max(0, window.height - size);
  const top = Math.min(PET_TOP * pet.zoom, bottom);
  return {
    x: window.x + clamp(pet.x * pet.zoom, 0, right),
    y: window.y + clamp(pet.y * pet.zoom, top, bottom),
    width: size,
    height: size,
  };
}

/**
 * `x` and `y` are the bubble's top left corner on the screen. `tailX` is where the tail points, measured from the bubble's
 * left edge. `tailUp`: the bubble sits below the pet and the tail points up.
 * @param {Rect} window
 * @param {Rect} pet
 * @param {{ width: number, height: number }} bubble
 */
export function layout(window, pet, bubble) {
  const head = pet.x + pet.width * HEAD_X;
  const left = window.x + MARGIN;
  const right = Math.max(left, window.x + window.width - MARGIN - bubble.width);
  const x = clamp(head - bubble.width / 2, left, right);
  const above = pet.y - bubble.height + DIP;
  const tailUp = above < window.y + TITLE_BAR;
  const tailX = clamp(head - x, 28, Math.max(28, bubble.width - 28));
  return { x, y: tailUp ? pet.y + pet.height : above, tailX, tailUp };
}

/** @param {number} value @param {number} low @param {number} high */
function clamp(value, low, high) {
  return Math.min(Math.max(low, value), high);
}
