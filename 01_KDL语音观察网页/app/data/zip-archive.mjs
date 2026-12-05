import { DataError, requireState as need } from './value.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const U16 = 0xffff;
const U32 = 0xffffffff;
const crcTable = new Uint32Array(256);
for (let value = 0; value < crcTable.length; value++) {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  crcTable[value] = crc >>> 0;
}

export function crc32(bytes) {
  need(bytes instanceof Uint8Array, 'ZIP_BYTES_REQUIRED');
  let crc = U32;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ U32) >>> 0;
}

function safeName(name) {
  need(typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..'
    && !/[\\/:\u0000-\u001f]/u.test(name), 'ZIP_UNSAFE_MEMBER_NAME');
  const bytes = encoder.encode(name);
  need(bytes.byteLength <= U16, 'ZIP_MEMBER_NAME_TOO_LONG');
  return bytes;
}

function concat(parts) {
  const size = parts.reduce((total, part) => total + part.byteLength, 0);
  need(size <= U32, 'ZIP_TOO_LARGE');
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  return result;
}

function header(size) { return new Uint8Array(size); }
function u16(view, offset, value) { view.setUint16(offset, value, true); }
function u32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

function dosTimestamp(value) {
  const input = new Date(value);
  need(Number.isFinite(input.getTime()), 'ZIP_TIMESTAMP_INVALID');
  const year = Math.min(2107, Math.max(1980, input.getUTCFullYear()));
  const month = input.getUTCMonth() + 1;
  const day = input.getUTCDate();
  const time = (input.getUTCHours() << 11) | (input.getUTCMinutes() << 5) | Math.floor(input.getUTCSeconds() / 2);
  const date = ((year - 1980) << 9) | (month << 5) | day;
  return { time, date };
}

/** Deterministic UTF-8 ZIP with stored members; no compression or external dependency. */
export function createStoredZip(entries, { timestamp } = {}) {
  need(Array.isArray(entries) && entries.length > 0 && entries.length <= U16, 'ZIP_ENTRIES_REQUIRED');
  const names = new Set();
  const stamp = dosTimestamp(timestamp);
  const localParts = [], centralParts = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = safeName(entry?.name);
    need(!names.has(entry.name), 'ZIP_DUPLICATE_MEMBER'); names.add(entry.name);
    need(entry.bytes instanceof Uint8Array && entry.bytes.byteLength <= U32, 'ZIP_MEMBER_BYTES_INVALID');
    const checksum = crc32(entry.bytes);
    const local = header(30), localView = new DataView(local.buffer);
    u32(localView, 0, 0x04034b50); u16(localView, 4, 20); u16(localView, 6, 0x0800); u16(localView, 8, 0);
    u16(localView, 10, stamp.time); u16(localView, 12, stamp.date); u32(localView, 14, checksum);
    u32(localView, 18, entry.bytes.byteLength); u32(localView, 22, entry.bytes.byteLength); u16(localView, 26, name.byteLength); u16(localView, 28, 0);
    localParts.push(local, name, entry.bytes);

    const central = header(46), centralView = new DataView(central.buffer);
    u32(centralView, 0, 0x02014b50); u16(centralView, 4, 20); u16(centralView, 6, 20); u16(centralView, 8, 0x0800); u16(centralView, 10, 0);
    u16(centralView, 12, stamp.time); u16(centralView, 14, stamp.date); u32(centralView, 16, checksum);
    u32(centralView, 20, entry.bytes.byteLength); u32(centralView, 24, entry.bytes.byteLength); u16(centralView, 28, name.byteLength);
    u16(centralView, 30, 0); u16(centralView, 32, 0); u16(centralView, 34, 0); u16(centralView, 36, 0); u32(centralView, 38, 0); u32(centralView, 42, localOffset);
    centralParts.push(central, name);
    localOffset += local.byteLength + name.byteLength + entry.bytes.byteLength;
  }
  const central = concat(centralParts);
  const end = header(22), endView = new DataView(end.buffer);
  u32(endView, 0, 0x06054b50); u16(endView, 4, 0); u16(endView, 6, 0); u16(endView, 8, entries.length); u16(endView, 10, entries.length);
  u32(endView, 12, central.byteLength); u32(endView, 16, localOffset); u16(endView, 20, 0);
  return concat([...localParts, central, end]);
}

function get16(view, offset) { return view.getUint16(offset, true); }
function get32(view, offset) { return view.getUint32(offset, true); }
function signature(view, offset, expected) { need(offset >= 0 && offset + 4 <= view.byteLength && get32(view, offset) === expected, 'ZIP_STRUCTURE_INVALID'); }

/** Strictly reads the subset emitted above and rejects paths, duplicates, encryption and hidden members. */
export function inspectStoredZip(bytes) {
  need(bytes instanceof Uint8Array && bytes.byteLength >= 22, 'ZIP_BYTES_REQUIRED');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let endOffset = -1;
  const floor = Math.max(0, bytes.byteLength - 22 - U16);
  for (let offset = bytes.byteLength - 22; offset >= floor; offset--) {
    if (get32(view, offset) === 0x06054b50) { endOffset = offset; break; }
  }
  need(endOffset >= 0, 'ZIP_END_MISSING');
  signature(view, endOffset, 0x06054b50);
  need(get16(view, endOffset + 4) === 0 && get16(view, endOffset + 6) === 0, 'ZIP_MULTIDISK_NOT_ALLOWED');
  const count = get16(view, endOffset + 8), total = get16(view, endOffset + 10);
  const centralSize = get32(view, endOffset + 12), centralOffset = get32(view, endOffset + 16), commentLength = get16(view, endOffset + 20);
  need(count === total && count > 0 && endOffset + 22 + commentLength === bytes.byteLength
    && centralOffset + centralSize === endOffset, 'ZIP_DIRECTORY_INVALID');
  const entries = [], names = new Set(), regions = [];
  let cursor = centralOffset;
  for (let index = 0; index < count; index++) {
    signature(view, cursor, 0x02014b50);
    const flags = get16(view, cursor + 8), method = get16(view, cursor + 10), checksum = get32(view, cursor + 16);
    const compressed = get32(view, cursor + 20), uncompressed = get32(view, cursor + 24);
    const nameLength = get16(view, cursor + 28), extraLength = get16(view, cursor + 30), noteLength = get16(view, cursor + 32);
    const disk = get16(view, cursor + 34), localOffset = get32(view, cursor + 42);
    need(flags === 0x0800 && method === 0 && compressed === uncompressed && disk === 0, 'ZIP_UNSUPPORTED_FEATURE');
    const nameStart = cursor + 46, nameEnd = nameStart + nameLength;
    need(nameEnd + extraLength + noteLength <= endOffset, 'ZIP_DIRECTORY_INVALID');
    let name;
    try { name = decoder.decode(bytes.subarray(nameStart, nameEnd)); } catch { throw new DataError('ZIP_MEMBER_NAME_INVALID_UTF8'); }
    safeName(name); need(!names.has(name), 'ZIP_DUPLICATE_MEMBER'); names.add(name);

    signature(view, localOffset, 0x04034b50);
    const localFlags = get16(view, localOffset + 6), localMethod = get16(view, localOffset + 8), localChecksum = get32(view, localOffset + 14);
    const localCompressed = get32(view, localOffset + 18), localUncompressed = get32(view, localOffset + 22);
    const localNameLength = get16(view, localOffset + 26), localExtraLength = get16(view, localOffset + 28);
    const localNameStart = localOffset + 30, localNameEnd = localNameStart + localNameLength;
    let localName;
    try { localName = decoder.decode(bytes.subarray(localNameStart, localNameEnd)); } catch { throw new DataError('ZIP_MEMBER_NAME_INVALID_UTF8'); }
    const dataStart = localNameEnd + localExtraLength, dataEnd = dataStart + localCompressed;
    need(localFlags === flags && localMethod === method && localChecksum === checksum && localCompressed === compressed
      && localUncompressed === uncompressed && localName === name && dataEnd <= centralOffset, 'ZIP_LOCAL_HEADER_MISMATCH');
    const member = bytes.slice(dataStart, dataEnd);
    need(crc32(member) === checksum, 'ZIP_CRC_MISMATCH');
    regions.push({ start: localOffset, end: dataEnd });
    entries.push({ name, bytes: member, crc32: checksum });
    cursor = nameEnd + extraLength + noteLength;
  }
  need(cursor === endOffset, 'ZIP_DIRECTORY_INVALID');
  regions.sort((a, b) => a.start - b.start);
  let expectedOffset = 0;
  for (const region of regions) { need(region.start === expectedOffset, 'ZIP_HIDDEN_LOCAL_DATA'); expectedOffset = region.end; }
  need(expectedOffset === centralOffset, 'ZIP_HIDDEN_LOCAL_DATA');
  return entries;
}
