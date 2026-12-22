// Makes the files of a LevelDB database, for what reads them.

/** @typedef {{ sequence: number, key: Buffer, value: Buffer|null }} Entry */

/** @param {number} value */
function varint(value) {
  const bytes = [];
  for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return Buffer.from([...bytes, value]);
}

/** @param {Buffer} bytes */
const sized = (bytes) => Buffer.concat([varint(bytes.length), bytes]);

/** @param {bigint} value */
function eightBytes(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

/**
 * Batches as they follow each other in a log, each with one change.
 * @param {Entry[]} entries @param {number} [before] how long the log is already
 */
export function logOf(entries, before = 0) {
  /** @type {Buffer[]} */
  const parts = [];
  let at = before;
  const add = (/** @type {Buffer} */ part) => {
    parts.push(part);
    at += part.length;
  };
  for (const { sequence, key, value } of entries) {
    const change = value ? [Buffer.from([1]), sized(key), sized(value)] : [Buffer.from([0]), sized(key)];
    let rest = Buffer.concat([eightBytes(BigInt(sequence)), Buffer.from([1, 0, 0, 0]), ...change]);
    for (let isFirst = true, isLast = false; !isLast; isFirst = false) {
      if (32768 - (at % 32768) < 7) add(Buffer.alloc(32768 - (at % 32768)));
      const piece = rest.subarray(0, 32768 - (at % 32768) - 7);
      rest = rest.subarray(piece.length);
      isLast = rest.length === 0;
      const head = Buffer.alloc(7); // the checksum in front is not looked at
      head.writeUInt16LE(piece.length, 4);
      head[6] = isFirst ? (isLast ? 1 : 2) : isLast ? 4 : 3;
      add(Buffer.concat([head, piece]));
    }
  }
  return Buffer.concat(parts);
}

/** Keys share their beginnings, as in real tables. @param {{ key: Buffer, value: Buffer }[]} entries */
function blockOf(entries) {
  /** @type {Buffer} */
  let last = Buffer.alloc(0);
  const parts = entries.map(({ key, value }) => {
    let shared = 0;
    while (shared < last.length && shared < key.length && last[shared] === key[shared]) shared += 1;
    last = key;
    return Buffer.concat([varint(shared), varint(key.length - shared), varint(value.length), key.subarray(shared), value]);
  });
  return Buffer.concat([...parts, Buffer.from([0, 0, 0, 0, 1, 0, 0, 0])]); // one restart point, at 0
}

/** @param {Entry[]} entries sorted by key @param {{ compression?: number, pack?: (block: Buffer) => Buffer }} [options] */
export function tableOf(entries, { compression = 0, pack = (block) => block } = {}) {
  /** @type {Buffer[]} */
  const parts = [];
  let at = 0;
  const add = (/** @type {Buffer} */ block) => {
    const place = Buffer.concat([varint(at), varint(block.length)]);
    parts.push(block, Buffer.from([compression, 0, 0, 0, 0]));
    at += block.length + 5;
    return place;
  };
  const index = entries.map(({ sequence, key, value }) => {
    const whole = Buffer.concat([key, eightBytes((BigInt(sequence) << 8n) | (value ? 1n : 0n))]);
    return { key: whole, value: add(pack(blockOf([{ key: whole, value: value ?? Buffer.alloc(0) }]))) };
  });
  const places = Buffer.concat([add(pack(blockOf([]))), add(pack(blockOf(index)))]);
  return Buffer.concat([...parts, places, Buffer.alloc(40 - places.length), eightBytes(0xdb4775248b80fb57n)]);
}
