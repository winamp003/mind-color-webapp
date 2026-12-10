import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { extractWorksheetSource, WORKSHEET_IMPORT_LIMITS } from '../server/worksheet-import.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const crc32 = bytes => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
};
function zip(files) {
  let offset = 0;
  const local = [],
    central = [];
  for (const [name, value, expandedOverride] of files) {
    const bytes = Buffer.from(value),
      label = Buffer.from(name),
      header = Buffer.alloc(30),
      entry = Buffer.alloc(46),
      crc = crc32(bytes);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(expandedOverride ?? bytes.length, 22);
    header.writeUInt16LE(label.length, 26);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x800, 8);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(bytes.length, 20);
    entry.writeUInt32LE(expandedOverride ?? bytes.length, 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(header, label, bytes);
    central.push(entry, label);
    offset += header.length + label.length + bytes.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
const types =
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const body = inner =>
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>' +
  inner +
  '</w:body></w:document>';
const docx = (inner, extra = []) =>
  zip([['[Content_Types].xml', types], ['word/document.xml', body(inner)], ...extra]);
const importDocx = bytes =>
  extractWorksheetSource({
    name: 'synthetic-worksheet.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes,
  });

test('text import preserves the original bytes and requires a real teacher comparison', async () => {
  const bytes = Buffer.from('교사가 직접 작성한 문항\n단위와 배점은 원본과 비교하세요.'),
    before = Buffer.from(bytes),
    result = await extractWorksheetSource({ name: 'worksheet.txt', mimeType: 'text/plain', bytes });
  assert.equal(result.status, 'review-required');
  assert.equal(result.complete, false);
  assert.equal(result.requiresOriginalReview, true);
  assert.equal(result.sha256, sha(bytes));
  assert.equal(result.text, bytes.toString());
  assert.deepEqual(bytes, before);
  assert.deepEqual(result.issues, ['ORIGINAL_COMPARISON_REQUIRED']);
});
test('simple DOCX extracts text in paragraph and run order without claiming layout preservation', async () => {
  const bytes = docx(
      '<w:p><w:r><w:t>첫 문항</w:t></w:r><w:r><w:t>을 확인하세요.</w:t></w:r></w:p><w:p><w:r><w:t>둘째 문항</w:t><w:tab/><w:t>단위 V &amp; A</w:t></w:r></w:p>',
    ),
    before = Buffer.from(bytes),
    result = await importDocx(bytes);
  assert.equal(result.status, 'review-required');
  assert.equal(result.text, '첫 문항을 확인하세요.\n둘째 문항\t단위 V & A');
  assert.equal(result.complete, false);
  assert.equal(result.sha256, sha(bytes));
  assert.deepEqual(bytes, before);
});
test('DOCX equations, tables and pictures block automatic reconstruction', async () => {
  const result = await importDocx(
    docx(
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>표 내용</w:t></w:r></w:p></w:tc></w:tr></w:tbl><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath><w:p><w:r><w:drawing/></w:r></w:p>',
      [['word/media/image1.png', 'synthetic image bytes']],
    ),
  );
  assert.equal(result.status, 'unsupported');
  for (const code of [
    'TABLE_PRESENT',
    'FORMULA_PRESENT',
    'IMAGES_PRESENT',
    'ORIGINAL_COMPARISON_REQUIRED',
  ])
    assert.ok(result.issues.includes(code));
  assert.equal(result.complete, false);
});
test('external relationships, tracked revisions and automatic numbering are disclosed as unsupported', async () => {
  const rel =
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" TargetMode="External" Target="https://example.test/not-fetched"/></Relationships>';
  const result = await importDocx(
    docx(
      '<w:p><w:pPr><w:numPr/></w:pPr><w:ins><w:r><w:t>수정 중인 문항</w:t></w:r></w:ins></w:p>',
      [['word/_rels/document.xml.rels', rel]],
    ),
  );
  assert.equal(result.status, 'unsupported');
  for (const code of ['EXTERNAL_RESOURCE', 'TRACKED_CHANGES', 'NUMBERING_LAYOUT'])
    assert.ok(result.issues.includes(code));
});
test('malicious archives and XML fail with bounded codes and no raw document error', async () => {
  const cases = [
    zip([['../outside', 'x']]),
    zip([
      ['duplicate', 'a'],
      ['duplicate', 'b'],
    ]),
    zip([['bomb', 'x', WORKSHEET_IMPORT_LIMITS.expandedBytes + 1]]),
    zip([
      ['[Content_Types].xml', types],
      [
        'word/document.xml',
        '<!DOCTYPE root [<!ENTITY x "unsafe">]>' + body('<w:p><w:r><w:t>&x;</w:t></w:r></w:p>'),
      ],
    ]),
  ];
  for (const bytes of cases) {
    const result = await importDocx(bytes);
    assert.equal(result.status, 'unsupported');
    assert.equal(result.text, '');
    assert.equal(result.complete, false);
    assert.ok(result.issues.every(code => /^[A-Z_]+$/.test(code)));
  }
});
test('wrong signatures, mismatched types, invalid UTF-8 and oversize files never become confirmed text', async () => {
  for (const value of [
    { name: 'x.pdf', mimeType: 'application/pdf', bytes: Buffer.from('not a PDF') },
    { name: 'x.txt', mimeType: 'application/pdf', bytes: Buffer.from('text') },
    { name: 'x.txt', mimeType: 'text/plain', bytes: Buffer.from([255, 255]) },
    {
      name: 'x.txt',
      mimeType: 'text/plain',
      bytes: Buffer.alloc(WORKSHEET_IMPORT_LIMITS.fileBytes + 1, 65),
    },
  ]) {
    const result = await extractWorksheetSource(value);
    assert.equal(result.status, 'unsupported');
    assert.equal(result.text, '');
    assert.equal(result.complete, false);
  }
});
async function pdfSource({ vector = false, pages = 1 } = {}) {
  const document = await PDFDocument.create(),
    font = await document.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = document.addPage([595.28, 841.89]);
    page.drawText('Synthetic original worksheet ' + (i + 1), { x: 45, y: 780, font, size: 12 });
    if (vector)
      page.drawRectangle({ x: 45, y: 650, width: 120, height: 50, color: rgb(0.9, 0.9, 0.9) });
  }
  return document.save();
}
test('a real text PDF is a review candidate while drawn layouts remain unsupported', async () => {
  const bytes = await pdfSource(),
    before = Uint8Array.from(bytes),
    simple = await extractWorksheetSource({
      name: 'source.pdf',
      mimeType: 'application/pdf',
      bytes,
    });
  assert.equal(simple.status, 'review-required');
  assert.ok(simple.text.includes('Synthetic original worksheet 1'));
  assert.deepEqual(bytes, before);
  const complex = await extractWorksheetSource({
    name: 'source.pdf',
    mimeType: 'application/pdf',
    bytes: await pdfSource({ vector: true }),
  });
  assert.equal(complex.status, 'unsupported');
  assert.ok(complex.issues.includes('VECTOR_LAYOUT_PRESENT'));
});
test('PDF page limits stop extraction without returning partial content as successful', async () => {
  const result = await extractWorksheetSource({
    name: 'long.pdf',
    mimeType: 'application/pdf',
    bytes: await pdfSource({ pages: 13 }),
  });
  assert.equal(result.status, 'unsupported');
  assert.equal(result.text, '');
  assert.ok(result.issues.includes('PAGE_LIMIT'));
});
