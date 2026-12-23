import { createHash } from 'node:crypto';
import { ZipXmlError, createZipXmlReader, forbiddenControl, walk, zipXmlFail } from './zip-xml.mjs';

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
// The bounded ZIP and XML checks live in server/zip-xml.mjs (shared with the roster import). The
// worksheet keeps its own limits and error codes unchanged.
const SourceError = ZipXmlError;
const fail = zipXmlFail;
const { archive, xml } = createZipXmlReader({
  archiveEntries: WORKSHEET_IMPORT_LIMITS.archiveEntries,
  expandedBytes: WORKSHEET_IMPORT_LIMITS.expandedBytes,
  xmlBytes: WORKSHEET_IMPORT_LIMITS.xmlBytes,
  expansionRatio: 200,
});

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
