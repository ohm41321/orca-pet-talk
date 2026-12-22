// Counting, cutting and filling in text. What a reader sees as one letter can be several code points: Thai vowels and tone
// marks belong to the letter under them.

const letters = new Intl.Segmenter('th', { granularity: 'grapheme' });
const words = new Intl.Segmenter('th', { granularity: 'word' });

/** @param {string} text */
export function graphemes(text) {
  return Array.from(letters.segment(text), ({ segment }) => segment);
}

/**
 * One paragraph, cut between words. Thai has no spaces between words, so the word breaker decides.
 * @param {string} text
 */
export function tidy(text, max = 180) {
  const line = text.split(/\p{White_Space}+/u).filter(Boolean).join(' ');
  const all = graphemes(line);
  if (all.length <= max) return line;

  const kept = all.slice(0, max - 1);
  const room = kept.join('');
  /** @type {Set<number>} */
  const letterEnds = new Set();
  let length = 0;
  for (const letter of kept) letterEnds.add((length += letter.length));

  let cut = 0;
  for (const { segment, index, isWordLike } of words.segment(line)) {
    const end = index + segment.length;
    if (end > room.length) break;
    // The word breaker can end a word inside a letter, before the vowel ำ.
    if (isWordLike && letterEnds.has(end)) cut = end;
  }
  return `${cut ? room.slice(0, cut) : room}…`;
}

/**
 * Puts the values in a line's `{slots}`, all in one pass: a value may itself contain something that looks like a slot.
 * @param {string} line
 * @param {Record<string, string>} values
 */
export function fill(line, values) {
  return line.replace(/\{([^{}]*)\}/g, (slot, name) => (Object.hasOwn(values, name) ? values[name] : slot));
}

/**
 * Puts other words in the place of some. Thai has no spaces, and Intl takes ผมจะ ("I will") for one word, so a Thai word counts
 * wherever it stands; one that only looks alike, as คะแนน does for คะ, is kept by naming it too, since the longest that fits counts.
 * In other scripts only whole words count. What is in quotation marks stays as it is.
 * @param {string} text
 * @param {Record<string, string>} others
 */
export function reword(text, others) {
  const known = Object.keys(others).sort((a, b) => b.length - a.length);
  if (!known.length) return text;
  const patterns = known.map((word) => {
    const exact = word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
    return /\p{Script=Thai}/u.test(word) ? exact : `(?<!\\p{L})${exact}(?!\\p{L})`;
  });
  const any = new RegExp(patterns.join('|'), 'gu');
  const parts = text.split(/(“[^”]*”|"[^"]*")/);
  return parts.map((part, index) => (index % 2 ? part : part.replace(any, (word) => others[word]))).join('');
}
