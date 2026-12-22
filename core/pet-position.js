// The pet's position in Chromium's Local Storage. Orca saves it as `pet-overlay-position` = `{"x":1220,"y":673}`.

/** Chromium's mark for a name in latin1 stands between the page's address and the name. */
export const POSITION_KEY = Buffer.from('\0\u0001pet-overlay-position', 'latin1');

/** @param {Buffer} value as stored: a byte for the encoding, then the text @returns {{ x: number, y: number }|null} */
export function positionIn(value) {
  try {
    const { x, y } = JSON.parse(value.toString(value[0] === 0 ? 'utf16le' : 'latin1', 1));
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch {
    return null;
  }
}
