import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export const WORKSHEET_IMPORT_LIMITS = Object.freeze({
  fileBytes: 256 * 1024,
  archiveEntries: 128,
  expandedBytes: 4 * 1024 * 1024,
  xmlBytes: 1024 * 1024,
  pages: 12,
  textCharacters: 20000,
});
const decoder = new TextDecoder('utf-8', { fatal: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const plain = value => (typeof value === 'string' ? value : '');
const forbiddenControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
});
class SourceError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = code => {
  throw new SourceError(code);
};

function xml(bytes) {
  if (bytes.byteLength > WORKSHEET_IMPORT_LIMITS.xmlBytes) fail('XML_LIMIT');
  const value = decoder.decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(value) || forbiddenControl.test(value)) fail('UNSAFE_XML');
  if (XMLValidator.validate(value) !== true) fail('INVALID_XML');
  return { raw: value, nodes: parser.parse(value) };
}
function walk(value, visitor) {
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
    count > WORKSHEET_IMPORT_LIMITS.archiveEntries ||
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
      total > WORKSHEET_IMPORT_LIMITS.expandedBytes ||
      expanded > WORKSHEET_IMPORT_LIMITS.xmlBytes ||
      expanded > Math.max(1, compressed) * 200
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
              maxOutputLength: Math.min(WORKSHEET_IMPORT_LIMITS.xmlBytes, entry.expanded + 1),
            });
      if (value.length !== entry.expanded || crc32(value) !== entry.crc) fail('ARCHIVE_INTEGRITY');
      return value;
    },
  };
}

function docxText(bytes) {
  const zip = archive(bytes),
    issues = new Set();
  const types = xml(zip.read('[Content_Types].xml'));
  if (
    !types.raw.includes(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    )
  )
    fail('INVALID_DOCX');
  for (const name of zip.entries.keys()) {
    if (/(?:^|\/)vbaProject\.bin$/i.test(name)) fail('ACTIVE_DOCUMENT_CONTENT');
    if (name.startsWith('word/media/')) issues.add('IMAGES_PRESENT');
    if (/^word\/(?:header|footer|footnotes|endnotes|comments)\d*\.xml$/.test(name))
      issues.add('ADDITIONAL_STORY_PARTS');
    if (name.endsWith('.rels'))
      walk(xml(zip.read(name)).nodes, (key, value) => {
        if (key === '@_TargetMode' && String(value).toLowerCase() === 'external')
          issues.add('EXTERNAL_RESOURCE');
      });
  }
  const document = xml(zip.read('word/document.xml'));
  if (
    !/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|purl\.oclc\.org\/ooxml\/wordprocessingml\/main/.test(
      document.raw,
    )
  )
    fail('INVALID_DOCX');
  const elements = new Set();
  walk(document.nodes, key => elements.add(key));
  for (const [element, code] of [
    ['tbl', 'TABLE_PRESENT'],
    ['oMath', 'FORMULA_PRESENT'],
    ['oMathPara', 'FORMULA_PRESENT'],
    ['drawing', 'IMAGES_PRESENT'],
    ['pict', 'IMAGES_PRESENT'],
    ['object', 'EMBEDDED_OBJECT'],
    ['altChunk', 'EMBEDDED_OBJECT'],
    ['ins', 'TRACKED_CHANGES'],
    ['del', 'TRACKED_CHANGES'],
    ['fldChar', 'FIELD_CONTENT'],
    ['instrText', 'FIELD_CONTENT'],
    ['numPr', 'NUMBERING_LAYOUT'],
  ])
    if (elements.has(element)) issues.add(code);
  const text = [];
  function collect(nodes) {
    for (const node of Array.isArray(nodes) ? nodes : [])
      for (const [key, value] of Object.entries(node)) {
        if (key === 't') {
          for (const part of value || [])
            if (part['#text'] !== undefined) text.push(String(part['#text']));
        } else if (key === 'tab') text.push('\t');
        else if (key === 'br' || key === 'cr') text.push('\n');
        else if (key !== ':@' && key !== '#text') {
          collect(value);
          if (key === 'p') text.push('\n');
        }
      }
  }
  collect(document.nodes);
  return {
    text: text
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    issues: [...issues],
  };
}

async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading = pdfjs.getDocument({
    data: Uint8Array.from(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: true,
    enableXfa: false,
    useWorkerFetch: false,
    disableAutoFetch: true,
    maxImageSize: 4_000_000,
    verbosity: 0,
  });
  let document;
  try {
    document = await loading.promise;
    if (document.numPages > WORKSHEET_IMPORT_LIMITS.pages) fail('PAGE_LIMIT');
    const permissions = await document.getPermissions();
    if (permissions && !permissions.includes(pdfjs.PermissionFlag.COPY)) fail('COPY_NOT_ALLOWED');
    if (await document.hasJSActions()) fail('ACTIVE_DOCUMENT_CONTENT');
    if (Object.keys((await document.getAttachments()) || {}).length) fail('EMBEDDED_DOCUMENT');
    const pages = [],
      issues = new Set();
    const imageOps = new Set(
      [
        'paintImageXObject',
        'paintInlineImageXObject',
        'paintImageMaskXObject',
        'paintSolidColorImageMask',
        'paintImageXObjectRepeat',
        'paintImageMaskXObjectRepeat',
      ]
        .map(key => pdfjs.OPS[key])
        .filter(Number.isInteger),
    );
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index),
        annotations = await page.getAnnotations({ intent: 'display' });
      if (annotations.length) issues.add('ANNOTATIONS_PRESENT');
      const operators = await page.getOperatorList();
      if (operators.fnArray.some(op => imageOps.has(op))) issues.add('IMAGES_PRESENT');
      if (operators.fnArray.includes(pdfjs.OPS.constructPath)) issues.add('VECTOR_LAYOUT_PRESENT');
      const content = await page.getTextContent({
        disableNormalization: false,
        includeMarkedContent: false,
      });
      pages.push(
        content.items
          .map(item => (typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
          .join('')
          .trim(),
      );
    }
    return { text: pages.join('\n\n').trim(), issues: [...issues] };
  } finally {
    await loading.destroy();
  }
}

export async function extractWorksheetSource({ name = '', mimeType = '', bytes } = {}) {
  const input = bytes instanceof Uint8Array ? bytes : null,
    sha256 = input ? digest(input) : '',
    kind = /\.pdf$/i.test(name)
      ? 'pdf'
      : /\.docx$/i.test(name)
        ? 'docx'
        : /\.(?:txt|text)$/i.test(name)
          ? 'text'
          : '';
  const base = { kind, sha256, complete: false, requiresOriginalReview: true };
  try {
    if (!input || !input.length || input.length > WORKSHEET_IMPORT_LIMITS.fileBytes)
      fail('FILE_SIZE_LIMIT');
    const expected = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      text: 'text/plain',
    }[kind];
    if (!expected || (mimeType && mimeType.split(';')[0].trim().toLowerCase() !== expected))
      fail('FILE_TYPE_MISMATCH');
    let extracted;
    if (kind === 'pdf') {
      if (Buffer.from(input.subarray(0, 5)).toString('ascii') !== '%PDF-')
        fail('FILE_SIGNATURE_MISMATCH');
      extracted = await pdfText(input);
    } else if (kind === 'docx') {
      if (input.length < 4 || Buffer.from(input.subarray(0, 4)).readUInt32LE() !== 0x04034b50)
        fail('FILE_SIGNATURE_MISMATCH');
      extracted = docxText(input);
    } else extracted = { text: decoder.decode(input).replace(/^\ufeff/, ''), issues: [] };
    if (!extracted.text.trim()) fail('TEXT_UNAVAILABLE');
    if (extracted.text.length > WORKSHEET_IMPORT_LIMITS.textCharacters) fail('TEXT_LIMIT');
    if (forbiddenControl.test(extracted.text) || extracted.text.includes('\ufffd'))
      fail('UNRECOGNIZED_TEXT');
    return {
      ...base,
      status: extracted.issues.length ? 'unsupported' : 'review-required',
      text: extracted.text,
      issues: [...extracted.issues, 'ORIGINAL_COMPARISON_REQUIRED'],
    };
  } catch (error) {
    return {
      ...base,
      status: 'unsupported',
      text: '',
      issues: [
        error instanceof SourceError
          ? error.code
          : error?.name === 'PasswordException'
            ? 'PASSWORD_PROTECTED'
            : 'EXTRACTION_FAILED',
        'ORIGINAL_COMPARISON_REQUIRED',
      ],
    };
  }
}
