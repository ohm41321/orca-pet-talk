// Reads one key from the files of a LevelDB database, where Chromium keeps its Local Storage. Each change has a sequence
// number, the higher the newer. A `.log` file holds the latest changes; `.ldb` files are sorted tables written from it.
// https://github.com/google/leveldb/tree/main/doc describes both.

/** @typedef {{ sequence: bigint, value: Buffer|null }} Change what was last written under the key; null when it was deleted */

/**
 * Only the end of a key is compared: in front of it Chromium puts the address of the page.
 * @param {Buffer} log @param {Buffer} keyEnd @returns {Change|null}
 */
export function latestInLog(log, keyEnd) {
  /** @type {Change|null} */
  let latest = null;
  for (const batch of batchesIn(log)) {
    const reader = new Reader(batch);
    const first = reader.bytes(8).readBigUInt64LE();
    const count = reader.bytes(4).readUInt32LE();
    for (let index = 0; index < count; index += 1) {
      const isDeleted = reader.byte() === 0;
      const key = reader.bytes(reader.varint());
      const value = isDeleted ? null : reader.bytes(reader.varint());
      latest = newer(latest, key, keyEnd, { sequence: first + BigInt(index), value });
    }
  }
  return latest;
}

const LOG_BLOCK = 32 * 1024;
const [FULL, FIRST, MIDDLE, LAST] = [1, 2, 3, 4];

/** A batch longer than a block is written in pieces. The last one may still be on its way to the disk. @param {Buffer} log */
function* batchesIn(log) {
  /** @type {Buffer[]} */
  let pieces = [];
  for (let at = 0; at + 7 <= log.length;) {
    const left = LOG_BLOCK - (at % LOG_BLOCK);
    if (left < 7) {
      at += left;
      continue;
    }
    const length = log.readUInt16LE(at + 4);
    const kind = log[at + 6];
    const end = at + 7 + length;
    if (kind < FULL || kind > LAST || end > log.length) return;
    if (kind === FULL || kind === FIRST) pieces = [];
    pieces.push(log.subarray(at + 7, end));
    if (kind === FULL || kind === LAST) yield Buffer.concat(pieces);
    at = end;
  }
}

const TABLE_MARK = 0xdb4775248b80fb57n;

/** @param {Buffer} table @param {Buffer} keyEnd @returns {Change|null} */
export function latestInTable(table, keyEnd) {
  const footer = table.subarray(-48);
  if (footer.length < 48 || footer.readBigUInt64LE(40) !== TABLE_MARK) throw new Error('not a LevelDB table');
  const reader = new Reader(footer);
  placeOf(reader); // of a block about the table itself
  /** @type {Change|null} */
  let latest = null;
  for (const { value: place } of entriesOf(blockAt(table, placeOf(reader)))) {
    for (const { key, value } of entriesOf(blockAt(table, placeOf(new Reader(place))))) {
      const mark = key.readBigUInt64LE(key.length - 8);
      const change = { sequence: mark >> 8n, value: (mark & 0xffn) === 0n ? null : value };
      latest = newer(latest, key.subarray(0, -8), keyEnd, change);
    }
  }
  return latest;
}

/** @param {Change|null} latest @param {Buffer} key @param {Buffer} keyEnd @param {Change} change */
function newer(latest, key, keyEnd, change) {
  if (!key.subarray(-keyEnd.length).equals(keyEnd)) return latest;
  return latest && latest.sequence > change.sequence ? latest : change;
}

/** @param {Reader} reader */
const placeOf = (reader) => ({ offset: reader.varint(), size: reader.varint() });

/** @param {Buffer} table @param {{ offset: number, size: number }} place */
function blockAt(table, { offset, size }) {
  const block = new Reader(table.subarray(offset)).bytes(size);
  const compression = table[offset + size];
  if (compression === 0) return block;
  if (compression === 1) return unsnap(block);
  throw new Error(`compression ${compression} is unknown`);
}

/** Each key says how much of it is the same as in the one before. @param {Buffer} block */
function* entriesOf(block) {
  const restarts = block.readUInt32LE(block.length - 4);
  const reader = new Reader(block.subarray(0, block.length - 4 - restarts * 4));
  let key = Buffer.alloc(0);
  while (!reader.isDone) {
    const [shared, own, length] = [reader.varint(), reader.varint(), reader.varint()];
    key = Buffer.concat([key.subarray(0, shared), reader.bytes(own)]);
    yield { key, value: reader.bytes(length) };
  }
}

/** Snappy: pieces of text, and copies of what came earlier. @param {Buffer} packed */
export function unsnap(packed) {
  const reader = new Reader(packed);
  const out = Buffer.alloc(reader.varint());
  let end = 0;
  while (!reader.isDone) {
    const tag = reader.byte();
    const kind = tag & 3;
    if (kind === 0) {
      const short = tag >> 2;
      const length = 1 + (short < 60 ? short : reader.number(short - 59));
      if (end + length > out.length) throw new Error('longer than it says');
      end += reader.bytes(length).copy(out, end);
      continue;
    }
    const length = kind === 1 ? 4 + ((tag >> 2) & 7) : 1 + (tag >> 2);
    const back = kind === 1 ? ((tag >> 5) << 8) | reader.byte() : reader.number(kind === 2 ? 2 : 4);
    if (back === 0 || back > end || end + length > out.length) throw new Error('a copy of nothing');
    // One by one: a copy may run into what it has just written.
    for (const stop = end + length; end < stop; end += 1) out[end] = out[end - back];
  }
  if (end !== out.length) throw new Error('shorter than it says');
  return out;
}

class Reader {
  #buffer;
  #at = 0;

  /** @param {Buffer} buffer */
  constructor(buffer) {
    this.#buffer = buffer;
  }

  get isDone() {
    return this.#at >= this.#buffer.length;
  }

  /** @param {number} count */
  bytes(count) {
    const end = this.#at + count;
    if (end > this.#buffer.length) throw new Error('cut short');
    const found = this.#buffer.subarray(this.#at, end);
    this.#at = end;
    return found;
  }

  byte() {
    return this.bytes(1)[0];
  }

  /** @param {number} size in bytes, 1 to 4 */
  number(size) {
    return this.bytes(size).readUIntLE(0, size);
  }

  /** Seven bits in each byte, the lowest first. */
  varint() {
    let value = 0;
    for (let factor = 1; ; factor *= 128) {
      const byte = this.byte();
      value += (byte & 127) * factor;
      if (byte < 128) return value;
    }
  }
}
