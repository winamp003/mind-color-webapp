// Bounded ZIP and safe XML reading shared by the worksheet import (server/worksheet-import.mjs) and
// the student roster import (server/roster-import.mjs, 가입·승인 개편 v2 2단계). Everything stays in
// memory: no archive path is ever written to disk, no entity is expanded, no DOCTYPE is accepted.
// Each caller passes its own limits; the checks and error codes are the same for both.
import { inflateRawSync } from 'node:zlib';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export class ZipXmlError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
export const zipXmlFail = code => {
  throw new ZipXmlError(code);
};
const fail = zipXmlFail;
export const forbiddenControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const decoder = new TextDecoder('utf-8', { fatal: true });
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
});

export function walk(value, visitor) {
  if (Array.isArray(value)) {
    for (const entry of value) walk(entry, visitor);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    visitor(key, child);
    walk(child, visitor);
  }
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// limits: { archiveEntries, expandedBytes, xmlBytes, expansionRatio = 200 }
export function createZipXmlReader(limits) {
  const ratio = limits.expansionRatio ?? 200;
  function xml(bytes) {
    if (bytes.byteLength > limits.xmlBytes) fail('XML_LIMIT');
    const value = decoder.decode(bytes);
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(value) || forbiddenControl.test(value))
      fail('UNSAFE_XML');
    if (XMLValidator.validate(value) !== true) fail('INVALID_XML');
    return { raw: value, nodes: parser.parse(value) };
  }
  // Reads only bounded, local ZIP members. No archive path is ever written to disk.
  function archive(input) {
    const data = Buffer.from(input),
      entries = new Map();
    let end = -1;
    for (let pos = data.length - 22; pos >= Math.max(0, data.length - 65557); pos--)
      if (
        data.readUInt32LE(pos) === 0x06054b50 &&
        pos + 22 + data.readUInt16LE(pos + 20) === data.length
      ) {
        end = pos;
        break;
      }
    if (end < 0) fail('INVALID_ARCHIVE');
    const count = data.readUInt16LE(end + 10),
      size = data.readUInt32LE(end + 12),
      start = data.readUInt32LE(end + 16);
    if (
      data.readUInt16LE(end + 4) ||
      data.readUInt16LE(end + 6) ||
      data.readUInt16LE(end + 8) !== count ||
      count > limits.archiveEntries ||
      !count ||
      start + size !== end
    )
      fail('UNSUPPORTED_ARCHIVE');
    let cursor = start,
      total = 0;
    const occupied = [];
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > end || data.readUInt32LE(cursor) !== 0x02014b50) fail('INVALID_ARCHIVE');
      const flags = data.readUInt16LE(cursor + 8),
        method = data.readUInt16LE(cursor + 10),
        crc = data.readUInt32LE(cursor + 16),
        compressed = data.readUInt32LE(cursor + 20),
        expanded = data.readUInt32LE(cursor + 24),
        nameLength = data.readUInt16LE(cursor + 28),
        extraLength = data.readUInt16LE(cursor + 30),
        commentLength = data.readUInt16LE(cursor + 32),
        offset = data.readUInt32LE(cursor + 42);
      if (
        cursor + 46 + nameLength + extraLength + commentLength > end ||
        flags & 0x41 ||
        ![0, 8].includes(method) ||
        [compressed, expanded, offset].includes(0xffffffff)
      )
        fail('UNSUPPORTED_ARCHIVE');
      const name = decoder.decode(data.subarray(cursor + 46, cursor + 46 + nameLength));
      if (
        !name ||
        name.startsWith('/') ||
        name.includes('\\') ||
        name.split('/').includes('..') ||
        forbiddenControl.test(name) ||
        entries.has(name)
      )
        fail('UNSAFE_ARCHIVE_PATH');
      total += expanded;
      if (
        total > limits.expandedBytes ||
        expanded > limits.xmlBytes ||
        expanded > Math.max(1, compressed) * ratio
      )
        fail('ARCHIVE_EXPANSION_LIMIT');
      if (
        offset + 30 > start ||
        data.readUInt32LE(offset) !== 0x04034b50 ||
        data.readUInt16LE(offset + 6) !== flags ||
        data.readUInt16LE(offset + 8) !== method
      )
        fail('INVALID_ARCHIVE');
      const localNameLength = data.readUInt16LE(offset + 26),
        localExtraLength = data.readUInt16LE(offset + 28),
        body = offset + 30 + localNameLength + localExtraLength;
      if (
        decoder.decode(data.subarray(offset + 30, offset + 30 + localNameLength)) !== name ||
        body + compressed > start
      )
        fail('INVALID_ARCHIVE');
      occupied.push([offset, body + compressed]);
      entries.set(name, {
        name,
        method,
        crc,
        expanded,
        compressed,
        data: data.subarray(body, body + compressed),
      });
      cursor += 46 + nameLength + extraLength + commentLength;
    }
    if (cursor !== end) fail('INVALID_ARCHIVE');
    occupied.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < occupied.length; i++)
      if (occupied[i][0] < occupied[i - 1][1]) fail('OVERLAPPING_ARCHIVE_ENTRIES');
    return {
      entries,
      read(name) {
        const entry = entries.get(name);
        if (!entry) fail('MISSING_DOCUMENT_PART');
        const value =
          entry.method === 0
            ? Buffer.from(entry.data)
            : inflateRawSync(entry.data, {
                maxOutputLength: Math.min(limits.xmlBytes, entry.expanded + 1),
              });
        if (value.length !== entry.expanded || crc32(value) !== entry.crc)
          fail('ARCHIVE_INTEGRITY');
        return value;
      },
    };
  }
  return { archive, xml };
}
