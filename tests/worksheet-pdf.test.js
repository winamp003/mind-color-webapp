import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { renderWorksheetPdf, createWorksheetPdf } from '../server/worksheet-pdf.mjs';
import { worksheetSample, signWorksheet } from './fixtures/worksheet-sample.mjs';

async function readPdf(bytes) {
  const loading = getDocument({
      data: Uint8Array.from(bytes),
      isEvalSupported: false,
      useSystemFonts: false,
      verbosity: 0,
    }),
    document = await loading.promise;
  try {
    const pages = [];
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      pages.push({
        width: page.view[2],
        height: page.view[3],
        text: (await page.getTextContent()).items.map(item => item.str || '').join(' '),
      });
    }
    return { pages, metadata: (await document.getMetadata()).info };
  } finally {
    await loading.destroy();
  }
}
test('real multi-page PDF embeds a Korean font and preserves approved questions, tables, formulae and units', async () => {
  const source = worksheetSample(),
    result = await renderWorksheetPdf(source),
    parsed = await readPdf(result.bytes);
  assert.equal(result.contentHash, source.hash);
  assert.equal(Buffer.from(result.bytes.subarray(0, 5)).toString(), '%PDF-');
  assert.ok(parsed.pages.length >= 2);
  assert.equal(parsed.pages.length, result.pageCount);
  const all = parsed.pages
    .map(page => page.text)
    .join('')
    .replace(/\s/g, '');
  for (const item of source.items)
    assert.equal(all.split(item.prompt.replace(/\s/g, '')).length - 1, 1);
  for (const value of [
    '태양광발전의원리',
    '학습목표',
    '전압(V)',
    '전류(A)',
    'P=V×I',
    'E=P×t',
    '4.0',
    '0.20',
    '8.0',
    '0.40',
    '이름____________________',
  ])
    assert.ok(all.includes(value));
  for (const [index, page] of parsed.pages.entries()) {
    assert.ok(Math.abs(page.width - 595.275590551) < 0.01);
    assert.ok(Math.abs(page.height - 841.88976378) < 0.01);
    assert.ok(page.text.includes(index + 1 + ' / ' + parsed.pages.length));
  }
  const loaded = await PDFDocument.load(result.bytes),
    fonts = loaded.getPages()[0].node.Resources().lookup(PDFName.of('Font'));
  assert.ok(fonts.keys().length > 0);
  assert.ok(
    loaded.context
      .enumerateIndirectObjects()
      .some(([, value]) => value instanceof PDFDict && value.has(PDFName.of('FontFile2'))),
  );
  assert.equal(parsed.metadata.Author, '');
  assert.equal(parsed.metadata.Title, '학습지');
  assert.ok(!parsed.metadata.Subject.includes(source.id));
});
test('basic and customized files carry their exact public content hashes without mutating the source', async () => {
  const basic = worksheetSample(),
    custom = worksheetSample({ adapted: true }),
    before = structuredClone(custom);
  const basePdf = await renderWorksheetPdf(basic),
    customPdf = await renderWorksheetPdf(custom),
    again = await createWorksheetPdf(custom);
  assert.equal(basePdf.contentHash, basic.hash);
  assert.equal(customPdf.contentHash, custom.hash);
  assert.notEqual(basePdf.contentHash, customPdf.contentHash);
  assert.notEqual(basePdf.bytesSha256, customPdf.bytesSha256);
  assert.deepEqual(Buffer.from(again), Buffer.from(customPdf.bytes));
  assert.deepEqual(custom, before);
  assert.ok(customPdf.filename.endsWith('_v1.pdf'));
  assert.ok(!/[\\/\r\n@]/.test(customPdf.filename));
});
test('forged version hashes and teacher-only or student-sensitive extra fields fail closed', async () => {
  await assert.rejects(
    renderWorksheetPdf({ ...worksheetSample(), hash: '0'.repeat(64) }),
    error => error.code === 'PDF_VERSION_MISMATCH',
  );
  for (const key of ['studentName', 'emotions', 'teacherAnswers', 'evidence', 'review'])
    await assert.rejects(
      renderWorksheetPdf(signWorksheet({ ...worksheetSample(), [key]: 'PRIVATE_MATERIAL_CANARY' })),
      error => error.code === 'PDF_PUBLIC_CONTENT_INVALID',
    );
  const source = worksheetSample();
  source.fixed.assessmentCriteria = 'TEACHER_MARKING_PRIVATE_CANARY';
  await assert.rejects(
    renderWorksheetPdf(signWorksheet(source)),
    error => error.code === 'PDF_PUBLIC_CONTENT_INVALID',
  );
});
test('image metadata is excluded while an approved teaching image remains in the document', async () => {
  const result = await renderWorksheetPdf(
    worksheetSample({ metadata: 'GPS_AND_STUDENT_METADATA_CANARY' }),
  );
  assert.ok(!Buffer.from(result.bytes).includes(Buffer.from('GPS_AND_STUDENT_METADATA_CANARY')));
  const parsed = await readPdf(result.bytes);
  assert.ok(
    parsed.pages
      .map(page => page.text)
      .join(' ')
      .includes('가상 수업용 도식'),
  );
});
test('unsupported characters, complex LaTeX and unprintably wide formulae produce errors rather than a broken PDF', async () => {
  const source = worksheetSample();
  source.items[0].prompt += '\u{10ffff}';
  await assert.rejects(
    renderWorksheetPdf(signWorksheet(source)),
    error => error.code === 'PDF_UNSUPPORTED_CHARACTER',
  );
  for (const [formula, code] of [
    ['\\frac{1}{2}', 'PDF_LATEX_REQUIRES_REVIEWED_IMAGE'],
    ['A'.repeat(4000), 'PDF_FORMULA_TOO_WIDE'],
  ]) {
    const value = worksheetSample();
    value.items[0].blocks = [{ type: 'formula', text: formula }];
    await assert.rejects(renderWorksheetPdf(signWorksheet(value)), error => error.code === code);
  }
});
test('a corrupt image or an altered image hash cannot be silently omitted', async () => {
  const source = worksheetSample();
  source.items[0].blocks[0].sha256 = '0'.repeat(64);
  await assert.rejects(
    renderWorksheetPdf(signWorksheet(source)),
    error => error.code === 'PDF_IMAGE_INVALID',
  );
});

// esbuild moves import.meta.url to the function entry. The deployed font remains
// at the fixed project-relative included_files path; all bytes still need the pin.
test('a relocated renderer falls back only for a missing module-relative font and still rejects corrupt or unreadable candidates', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url)),
    scratch = resolve(root, '.tools');
  await mkdir(scratch, { recursive: true });
  const folders = [];
  t.after(async () => {
    for (const folder of folders) {
      const full = resolve(folder),
        r = relative(scratch, full);
      if (
        !r ||
        isAbsolute(r) ||
        r === '..' ||
        r.startsWith('..') ||
        !basename(full).startsWith('pdf-module-location-')
      )
        throw Error('UNSAFE_TEST_CLEANUP');
      await rm(full, { recursive: true, force: true });
    }
  });
  const source = await readFile(new URL('../server/worksheet-pdf.mjs', import.meta.url), 'utf8'),
    relocatedSource = source.replace(
      "'./learning-worksheet-core.mjs'",
      JSON.stringify(new URL('../server/learning-worksheet-core.mjs', import.meta.url).href),
    );
  assert.notEqual(relocatedSource, source);
  for (const mode of ['missing', 'corrupt', 'directory']) {
    const folder = await mkdtemp(join(scratch, 'pdf-module-location-'));
    folders.push(folder);
    const modulePath = join(folder, 'renderer.mjs');
    await writeFile(modulePath, relocatedSource);
    const candidate = join(folder, 'assets/fonts/NanumGothic-Regular.ttf');
    if (mode !== 'missing') {
      await mkdir(join(folder, 'assets/fonts'), { recursive: true });
      if (mode === 'directory') await mkdir(candidate);
      else await writeFile(candidate, Buffer.from([0, 1, 0, 0, 1, 2, 3, 4]));
    }
    const moved = await import(pathToFileURL(modulePath).href),
      sample = worksheetSample();
    if (mode === 'missing') {
      const pdf = await moved.renderWorksheetPdf(sample);
      assert.equal(pdf.contentHash, sample.hash);
      assert.equal(Buffer.from(pdf.bytes.subarray(0, 5)).toString(), '%PDF-');
      const parsed = await readPdf(pdf.bytes);
      assert.ok(
        parsed.pages
          .map(p => p.text)
          .join('')
          .includes('태양광'),
      );
    } else
      await assert.rejects(
        moved.renderWorksheetPdf(sample),
        error => error.code === 'PDF_FONT_UNAVAILABLE',
      );
  }
});
