// What the owner does to the pet with the mouse, told from looks at the button. The more often, the
// better it is known where a drag began and ended.

/** @typedef {{ x: number, y: number }} Point */

/** `presses` and `moves` only ever grow. `moves` leaves out those with the button down.
 * @typedef {{ presses: number, moves: number, isDown: boolean }} Button */

/** Makes a `Button` where the system only tells whether it is down right now. A click between two looks is missed there. */
export class Presses {
  #presses = 0;
  #moves = 0;
  #wasDown = false;

  /** @param {boolean} isDown @param {boolean} [wasPressed] the system knows of a press since the last look @returns {Button} */
  look(isDown, wasPressed = false) {
    const isNew = wasPressed || (isDown && !this.#wasDown);
    if (isNew) this.#presses++;
    // Nobody knows how far the hand came before it pressed, or went after it let go. So both count from where it is seen.
    if (isNew || !isDown) this.#moves++;
    this.#wasDown = isDown;
    return { presses: this.#presses, moves: this.#moves, isDown };
  }
}

/** `dragging` comes with every look while the pet is in the hand, `dragged` once, when it is let go. `place` is what `grab`
 * answered when the button went down, `by` the way from there.
 * @template P @typedef {{ kind: 'poked', place: P } | { kind: 'dragging'|'dragged', place: P, by: Point }} Touch */

/** Orca's own: a hand that moves less has not dragged its pet. */
const DRAG_FROM = 4;
/** After a longer pause, as when the computer slept, nobody knows where the button was pressed. */
const LONGEST_GAP_MS = 1_000;

/** @template P */
export class Touches {
  /** @type {{ now: number, pointer: Point, button: Button }|null} */
  #last = null;
  /** @type {{ from: Point, place: P, isDragged: boolean }|null} */
  #held = null;

  /** The button went down on the pet and is not up yet. */
  get isHeld() {
    return this.#held !== null;
  }

  get isDragging() {
    return this.#held?.isDragged ?? false;
  }

  /**
   * @param {{ now: number, pointer: Point, button: Button, grab: (point: Point) => P|null }} look `grab` is asked once for
   *    each press: what is under it, null for anything but the pet
   * @returns {Touch<P>|null}
   */
  look({ now, pointer, button, grab }) {
    const last = this.#last;
    this.#last = { now, pointer, button };
    if (!last || now - last.now > LONGEST_GAP_MS) {
      this.#held = null;
      return null;
    }
    // Without a free move since the last look, all the way from there was dragged, or no way at all.
    const onlyDragged = button.moves === last.button.moves;
    const isNew = button.presses !== last.button.presses;
    if (isNew) {
      const from = onlyDragged ? last.pointer : pointer;
      const place = grab(from);
      this.#held = place && { from, place, isDragged: false };
    }
    if (!this.#held) return null;

    const { from, place } = this.#held;
    // A hand that leaves right after a click has not dragged anything.
    const to = onlyDragged || button.isDown ? pointer : isNew ? from : last.pointer;
    const by = { x: to.x - from.x, y: to.y - from.y };
    // Once on its way it is dragged, even if it comes back to where it was.
    const isDragged = this.#held.isDragged || Math.hypot(by.x, by.y) >= DRAG_FROM;
    this.#held = button.isDown ? { from, place, isDragged } : null;
    if (isDragged) return { kind: button.isDown ? 'dragging' : 'dragged', place, by };
    return button.isDown ? null : { kind: 'poked', place };
  }
}
