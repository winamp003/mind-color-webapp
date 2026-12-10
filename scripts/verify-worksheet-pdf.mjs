import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { renderWorksheetPdf, WORKSHEET_PDF_FONT } from '../server/worksheet-pdf.mjs';
import { worksheetSample } from '../tests/fixtures/worksheet-sample.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stamp = () =>
  new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
export async function renderLocalPdfPages(
  bytes,
  { outputDir, prefix = 'page', pages = null, scale = 1.35 } = {},
) {
  const loading = getDocument({
      data: Uint8Array.from(bytes),
      isEvalSupported: false,
      useSystemFonts: false,
      stopAtErrors: true,
      enableXfa: false,
      verbosity: 0,
    }),
    document = await loading.promise;
  const result = [];
  try {
    for (const number of pages || Array.from({ length: document.numPages }, (_, i) => i + 1)) {
      const page = await document.getPage(number),
        viewport = page.getViewport({ scale }),
        canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)),
        context = canvas.getContext('2d');
      await page.render({ canvasContext: context, viewport, background: 'rgb(255,255,255)' })
        .promise;
      const image = prefix + '-' + number + '.png';
      await writeFile(resolve(outputDir, image), canvas.toBuffer('image/png'), { flag: 'wx' });
      const text = await page.getTextContent(),
        operators = await page.getOperatorList(),
        size = page.getViewport({ scale: 1 });
      const badBounds = text.items.filter(
        item =>
          typeof item.str === 'string' &&
          item.str.trim() &&
          (item.transform[4] < 40 ||
            item.transform[4] + item.width > size.width - 40 ||
            item.transform[5] < 18 ||
            item.transform[5] + item.height > size.height - 38),
      );
      result.push({
        page: number,
        width: size.width,
        height: size.height,
        image,
        text: text.items.map(item => item.str || '').join(' '),
        textItems: text.items.length,
        outOfBounds: badBounds.length,
        images: operators.fnArray.filter(op =>
          [OPS.paintImageXObject, OPS.paintInlineImageXObject].includes(op),
        ).length,
      });
    }
    return { pageCount: document.numPages, pages: result };
  } finally {
    await loading.destroy();
  }
}

export async function verifyWorksheetPdfSamples() {
  const out = resolve('test-results/learning-worksheets-3/pdf-' + stamp());
  await mkdir(resolve('test-results/learning-worksheets-3'), { recursive: true });
  await mkdir(out);
  const samples = [];
  for (const [kind, adapted] of [
    ['basic', false],
    ['custom', true],
  ]) {
    const source = worksheetSample({ adapted, metadata: 'IMAGE_METADATA_PRIVATE_CANARY' }),
      generated = await renderWorksheetPdf(source),
      filename = kind + '-' + generated.filename;
    await writeFile(resolve(out, filename), generated.bytes, { flag: 'wx' });
    assert.equal(generated.contentHash, source.hash);
    assert.equal(Buffer.from(generated.bytes.subarray(0, 5)).toString(), '%PDF-');
    assert.ok(generated.pageCount >= 2);
    assert.ok(!Buffer.from(generated.bytes).includes(Buffer.from('IMAGE_METADATA_PRIVATE_CANARY')));
    const rendered = await renderLocalPdfPages(generated.bytes, { outputDir: out, prefix: kind });
    assert.equal(rendered.pageCount, generated.pageCount);
    const all = rendered.pages
      .map(page => page.text)
      .join(' ')
      .replace(/\s/g, '');
    for (const item of source.items)
      assert.equal(all.split(item.prompt.replace(/\s/g, '')).length - 1, 1);
    for (const value of [
      '태양광발전의원리',
      'P=V×I',
      'E=P×t',
      '전압(V)',
      '전류(A)',
      '4.0',
      '0.20',
      '8.0',
      '0.40',
      '1.',
      '2.',
      '3.',
      '4.',
      '5.',
      '6.',
    ])
      assert.ok(all.includes(value), 'Missing approved sample content.');
    for (const page of rendered.pages) {
      assert.ok(Math.abs(page.width - 595.2756) < 0.01 && Math.abs(page.height - 841.8898) < 0.01);
      assert.equal(page.outOfBounds, 0);
      assert.ok(page.text.includes('학습지 v1'));
    }
    assert.equal(
      rendered.pages.reduce((sum, page) => sum + page.images, 0),
      1,
    );
    samples.push({
      kind,
      file: filename,
      contentHash: generated.contentHash,
      bytesSha256: sha(generated.bytes),
      bytes: generated.bytes.length,
      pageCount: rendered.pageCount,
      pages: rendered.pages.map(({ text, ...page }) => page),
    });
  }
  assert.notEqual(samples[0].contentHash, samples[1].contentHash);
  assert.notEqual(samples[0].bytesSha256, samples[1].bytesSha256);
  const summary = {
    createdAt: new Date().toISOString(),
    syntheticOnly: true,
    renderer: 'Mozilla PDF.js 6.5.438 with local Skia canvas',
    font: WORKSHEET_PDF_FONT,
    actualOpenAiCalls: 0,
    externalPdfServiceCalls: 0,
    manualVisualReview: 'required',
    samples,
  };
  await writeFile(resolve(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', {
    flag: 'wx',
  });
  return { output: out, ...summary };
}

async function researchPage() {
  const source = resolve('.tools/learning-research/facet-2026-publisher.pdf'),
    bytes = await readFile(source);
  assert.equal(sha(bytes), 'b6225a7c2869b9ea6a7b59582a8c88271e5ad83ae31a58f8d70a82038cea5df5');
  const out = resolve('.tools/learning-research/rendered-' + stamp());
  await mkdir(out);
  const rendered = await renderLocalPdfPages(bytes, {
    outputDir: out,
    prefix: 'facet',
    pages: [2],
    scale: 1.4,
  });
  return {
    output: out,
    source: relative(process.cwd(), source),
    pageCount: rendered.pageCount,
    pages: rendered.pages.map(({ text, ...page }) => page),
    sourceSha256: sha(bytes),
    localResearchCacheOnly: true,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result =
    process.argv[2] === '--research-facet'
      ? await researchPage()
      : await verifyWorksheetPdfSamples();
  console.log(JSON.stringify(result, null, 2));
}
