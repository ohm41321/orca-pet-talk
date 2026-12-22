// Finds the pet's position in the raw bytes of Chromium's Local Storage files.
//
// Orca saves it as `pet-overlay-position` = `{"x":1220,"y":673}`. The `.log` file holds plain records with the newest last.
// An `.ldb` file is compressed, newest first, and can cut a value short; a cut value is skipped, not guessed.

const KEY = 'pet-overlay-position';

/** @param {Buffer} buffer the contents of a `.log` file */
export function latestInLog(buffer) {
  return positions(buffer).at(-1) ?? null;
}

/** @param {Buffer} buffer the contents of an `.ldb` file */
export function latestInTable(buffer) {
  return positions(buffer)[0] ?? null;
}

/** @param {Buffer} buffer */
function positions(buffer) {
  /** @type {{ x: number, y: number }[]} */
  const found = [];
  for (let hit = buffer.indexOf(KEY); hit >= 0; hit = buffer.indexOf(KEY, hit + KEY.length)) {
    const start = hit + KEY.length;
    const value = /\{.*?\}/s.exec(buffer.toString('latin1', start, start + 80));
    if (!value) continue;
    try {
      const { x, y } = JSON.parse(value[0]);
      if (Number.isFinite(x) && Number.isFinite(y)) found.push({ x, y });
    } catch {
      // Cut short, or overwritten by the compression.
    }
  }
  return found;
}
