// Level 4 (큰 글씨의 PPT): the PPTX is unzipped and its XML parsed here, so the
// checks look at the real package, not at the deck description.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { renderWorksheetPptx, writeZip } from '../server/worksheet-pptx.mjs';
import {
  createLearningWorksheetHandler,
  worksheetHash,
} from '../server/learning-worksheet-core.mjs';
import { slideTextLines, SLIDE_STYLE } from '../server/learning-assist-levels.mjs';
import {
  ASSIST_CHECKS_ALL,
  CLASS_ID,
  assistConfig,
  assistSetup,
  electricalBase,
  renewableBase,
  runLevel,
  solarBase,
} from './fixtures/assist-worksheets.mjs';

const code = expected => error => {
  assert.equal(error.code, expected);
  return true;
};
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = bytes => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** Reads a zip through its central directory and checks every CRC. */
function unzip(bytes) {
  const buffer = Buffer.from(bytes);
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, 'end of central directory');
  const count = buffer.readUInt16LE(end + 10);
  let pos = buffer.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buffer.readUInt32LE(pos), 0x02014b50);
    const method = buffer.readUInt16LE(pos + 10),
      crc = buffer.readUInt32LE(pos + 16),
      compressed = buffer.readUInt32LE(pos + 20),
      size = buffer.readUInt32LE(pos + 24),
      nameLength = buffer.readUInt16LE(pos + 28),
      extra = buffer.readUInt16LE(pos + 30),
      comment = buffer.readUInt16LE(pos + 32),
      local = buffer.readUInt32LE(pos + 42),
      name = buffer.subarray(pos + 46, pos + 46 + nameLength).toString('utf8');
    const localName = buffer.readUInt16LE(local + 26),
      localExtra = buffer.readUInt16LE(local + 28),
      start = local + 30 + localName + localExtra;
    const raw = buffer.subarray(start, start + compressed);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(data.length, size, name);
    assert.equal(crc32(data), crc, name);
    files.set(name, data);
    pos += 46 + nameLength + extra + comment;
  }
  return files;
}
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
});
const xmlOf = (files, name) => {
  const text = files.get(name)?.toString('utf8');
  assert.ok(text, name);
  return { text, doc: parser.parse(text) };
};
/** Collects every value of a key anywhere in a parsed XML tree. */
function collect(node, key, out = []) {
  if (Array.isArray(node)) node.forEach(v => collect(v, key, out));
  else if (node && typeof node === 'object')
    for (const [k, v] of Object.entries(node)) {
      if (k === key) Array.isArray(v) ? out.push(...v) : out.push(v);
      collect(v, key, out);
    }
  return out;
}
const textsOf = doc =>
  collect(doc, 'a:t').map(v => (typeof v === 'object' ? (v['#text'] ?? '') : String(v)));

async function approvedDeck(base, extra = {}, items = ['Q1', 'Q2']) {
  const ctx = await assistSetup({ base });
  const result = await runLevel(ctx, 4, { items, ...extra });
  return { ctx, version: result.publicVersion };
}

test('the solar slide deck follows the example: title, material, Q1 and Q2 with answer areas', async () => {
  const { version } = await approvedDeck(solarBase, {
    extraOperations: ['visual'],
    options: { visualKind: 'table' },
  });
  const deck = version.slides.slides;
  assert.deepEqual(
    deck.map(s => [s.kind, s.heading]),
    [
      ['title', '태양광 발전량 자료 해석'],
      ['material', '자료'],
      ['question', 'Q1'],
      ['question', 'Q2'],
    ],
  );
  assert.deepEqual(deck[1].material.table.headers, ['요일', '발전량(kWh)']);
  // The material is also next to each question.
  assert.equal(deck[2].material.label, '자료');
  assert.equal(deck[3].material.label, '자료 다시 보기');
  assert.deepEqual(
    deck.filter(s => s.points !== undefined && s.points !== null).map(s => [s.itemId, s.points]),
    [
      ['Q1', 4],
      ['Q2', 6],
    ],
  );
  assert.ok(deck.filter(s => s.kind === 'question').every(s => s.answer));
});

test('a real PPTX: 16:9, editable title/text/table/shapes, Korean font, sizes, no notes or hidden slides', async () => {
  const { version } = await approvedDeck(
    electricalBase,
    { extraOperations: ['visual'], options: { visualKind: 'diagram' } },
    ['Q1', 'Q2', 'Q3'],
  );
  const out = await renderWorksheetPptx(version);
  assert.equal(Buffer.from(out.bytes.subarray(0, 4)).toString('hex'), '504b0304');
  assert.equal(out.contentHash, version.hash);
  assert.equal(out.filename, '옴의_법칙_실험_정리_슬라이드_v' + version.version + '.pptx');
  const again = await renderWorksheetPptx(version);
  assert.deepEqual(Buffer.from(again.bytes), Buffer.from(out.bytes), 'deterministic bytes');
  const files = unzip(out.bytes);
  const names = [...files.keys()];
  assert.ok(
    !names.some(n => /notesSlide|notesMaster|comments|customXml|vbaProject|\.bin$/i.test(n)),
  );
  const types = xmlOf(files, '[Content_Types].xml').text;
  assert.ok(types.includes('presentationml.slide+xml'));
  assert.ok(!/macroEnabled|vbaProject/.test(types));
  const presentation = xmlOf(files, 'ppt/presentation.xml').doc['p:presentation'];
  assert.equal(presentation['p:sldSz']['@cx'], '12192000');
  assert.equal(presentation['p:sldSz']['@cy'], '6858000');
  const app = xmlOf(files, 'docProps/app.xml').doc.Properties;
  assert.equal(app.Notes, '0');
  assert.equal(app.HiddenSlides, '0');
  assert.equal(Number(app.Slides), version.slides.slides.length);
  const core = xmlOf(files, 'docProps/core.xml').text;
  assert.ok(core.includes('<dc:title>학습지</dc:title>'));
  assert.ok(core.includes('<dc:creator></dc:creator>'));
  for (const hidden of ['assist-student', 'assist-teacher', 'TEACHER_ONLY', CLASS_ID])
    assert.ok(!core.includes(hidden) && !out.filename.includes(hidden), hidden);
  const theme = xmlOf(files, 'ppt/theme/theme1.xml').text;
  assert.ok(theme.includes('<a:font script="Hang" typeface="맑은 고딕"/>'));

  const slideNames = names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  assert.equal(slideNames.length, version.slides.slides.length);
  const all = [];
  let tables = 0,
    groups = 0,
    connectors = 0;
  for (const [index, name] of slideNames
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .entries()) {
    const { text, doc } = xmlOf(files, name);
    assert.ok(!/\bshow="0"/.test(text), 'no hidden slide');
    const slide = doc['p:sld'];
    // Every run declares Korean with the Korean font for East Asian text.
    for (const run of collect(slide, 'a:rPr')) {
      assert.equal(run['@lang'], 'ko-KR');
      assert.equal(run['a:ea']['@typeface'], '맑은 고딕');
      assert.ok(Number(run['@sz']) >= 2000, name + ' font ≥ 20pt');
    }
    // Title placeholder at 36pt; question text at 26pt; table cells at 20pt.
    const title = collect(slide, 'p:sp').find(sp => sp['p:nvSpPr']?.['p:nvPr']?.['p:ph']);
    assert.ok(title, name + ' has a title');
    const titleSizes = collect(title, 'a:rPr').map(r => Number(r['@sz']));
    assert.ok(titleSizes.every(v => v >= 3200 && v <= 4000));
    for (const sp of collect(slide, 'p:sp')) {
      const shapeName = sp['p:nvSpPr']['p:cNvPr']['@name'];
      const sizes = collect(sp, 'a:rPr').map(r => Number(r['@sz']));
      if (/^문항/.test(shapeName)) assert.ok(sizes.every(v => v >= 2400 && v <= 2800));
      // Shapes stay on the slide.
      const off = sp['p:spPr']['a:xfrm']['a:off'],
        ext = sp['p:spPr']['a:xfrm']['a:ext'];
      assert.ok(Number(off['@x']) + Number(ext['@cx']) <= 12192000, shapeName);
      assert.ok(Number(off['@y']) + Number(ext['@cy']) <= 6858000, shapeName);
    }
    for (const frame of collect(slide, 'p:graphicFrame')) {
      const tbl = frame['a:graphic']['a:graphicData']['a:tbl'];
      assert.ok(tbl, 'tables are editable a:tbl objects');
      tables++;
      const rows = [].concat(tbl['a:tr']);
      const header = textsOf(rows[0]);
      all.push({ index, header });
    }
    groups += collect(slide, 'p:grpSp').length;
    connectors += collect(slide, 'p:cxnSp').length;
    all.push({ index, texts: textsOf(slide) });
  }
  assert.ok(tables >= 3);
  assert.ok(groups >= 2, 'flow and structure diagrams are groups of shapes');
  assert.ok(connectors >= 3, 'arrows are connector shapes');
  // The 10-row table is split; every part repeats the header row.
  const headers = all.filter(v => v.header).map(v => v.header.join('|'));
  assert.ok(headers.filter(h => h === '측정|전압|전류').length >= 2);
  const texts = all.filter(v => v.texts).map(v => v.texts.join(' '));
  assert.ok(texts.some(t => t.includes('Q1 (계속)')));
  assert.ok(texts.some(t => t.includes('자료 (계속)')));
  // Points appear once per item, however many slides it spans.
  assert.equal(texts.filter(t => t.includes('Q1 (6점)')).length, 1);
  assert.equal(texts.filter(t => t.includes('(2점)')).length, 2);
  assert.ok(!texts.some(t => /Q1 \(계속\) \(\d점\)/.test(t)));
  // Units, the safety sentence and the answer area survive.
  const joined = texts.join(' ');
  for (const word of ['1.5 V', '0.5 A', '만지지 마시오', '답안 작성 공간', '회로 구성', '전류계'])
    assert.ok(joined.includes(word), word);
});

test('text boxes are sized for their wrapped text (PowerPoint wraps Korean by word)', async () => {
  const { version } = await approvedDeck(
    electricalBase,
    { extraOperations: ['visual'], options: { visualKind: 'diagram' } },
    ['Q1', 'Q2', 'Q3'],
  );
  const files = unzip((await renderWorksheetPptx(version)).bytes);
  let checked = 0;
  for (const [name, data] of files) {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
    const slide = parser.parse(data.toString('utf8'))['p:sld'];
    for (const sp of collect(slide, 'p:sp')) {
      const shapeName = sp['p:nvSpPr']['p:cNvPr']['@name'];
      // Answer boxes are empty writing space; the title is one short line.
      if (/^(제목|답안)/.test(shapeName)) continue;
      const ext = sp['p:spPr']['a:xfrm']['a:ext'];
      const widthPt = (Number(ext['@cx']) / 914400) * 72,
        heightPt = (Number(ext['@cy']) / 914400) * 72;
      let needPt = 0;
      for (const p of [].concat(sp['p:txBody']['a:p'])) {
        if (!collect(p, 'a:r').length) continue;
        const size = Number(collect(p, 'a:rPr')[0]['@sz']) / 100;
        // 8pt narrower than the box: stricter than the writer's own estimate.
        needPt += slideTextLines(textsOf(p).join(''), size, widthPt - 8) * size * 1.3;
      }
      if (!needPt) continue;
      checked++;
      assert.ok(
        needPt <= heightPt + 14,
        `${name} ${shapeName}: needs ${needPt.toFixed(0)}pt in ${heightPt.toFixed(0)}pt`,
      );
    }
  }
  assert.ok(checked >= 15, 'checked ' + checked + ' text shapes');
});

test('slide layout only: not one character of the wording changes', async () => {
  const { ctx, version } = await approvedDeck(solarBase);
  assert.deepEqual(
    version.items.map(i => i.prompt),
    solarBase(ctx.asset).items.map(i => i.prompt),
  );
  assert.equal(ctx.calls.length, 0, 'layout is a local rule');
  assert.equal(ctx.sheet.assistWork.mode, 'rule-only');
  const texts = [];
  for (const [name, data] of unzip((await renderWorksheetPptx(version)).bytes))
    if (/^ppt\/slides\//.test(name) && name.endsWith('.xml'))
      texts.push(textsOf(parser.parse(data.toString('utf8'))).join(''));
  assert.ok(texts.join('').includes('두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.'));
});

test('an approved teaching image is embedded with its description; nothing outside the package is linked', async () => {
  const ctx = await assistSetup({ base: asset => renewableBase(asset, { image: true }) });
  const approved = await runLevel(ctx, 4);
  const files = unzip((await renderWorksheetPptx(approved.publicVersion)).bytes);
  assert.ok(files.has('ppt/media/image1.png'));
  const slides = [...files].filter(([n]) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const pictures = slides.flatMap(([, d]) => collect(parser.parse(d.toString('utf8')), 'p:pic'));
  assert.ok(pictures.length >= 1);
  assert.ok(pictures.every(p => p['p:nvPicPr']['p:cNvPr']['@descr'].includes('가상 수업용 도식')));
  for (const [name, data] of files)
    if (name.endsWith('.rels'))
      assert.ok(!/TargetMode="External"|Target="[a-z]+:/i.test(data.toString()), name);
});

/** Re-signs a tampered copy so the deck check itself, not only the hash, must refuse it. */
const resigned = version => {
  const { hash, ...content } = version;
  return { ...content, hash: worksheetHash(content) };
};

test('a forged, legacy or slide-less copy is refused before any file is written', async () => {
  const { version } = await approvedDeck(solarBase);
  const tamper = change => {
    const copy = structuredClone(version);
    change(copy);
    return copy;
  };
  const forged = [
    copy => (copy.slides.slides.find(s => s.points === 4).points = 5),
    copy => (copy.slides.slides.find(s => s.itemId === 'Q2').points = null),
    copy => (copy.slides.slides.find(s => s.itemId === 'Q1').continued = true),
    copy => (copy.slides.style.bodyPt = 14),
    copy => (copy.slides.style.tablePt = 12),
    copy => (copy.slides.slides[0].notes = '교사용 메모'),
    copy => (copy.slides.slides[0].hidden = true),
    copy => copy.slides.slides.forEach(s => s.kind === 'question' && (s.answer = null)),
    copy => (copy.slides.slides[1].material.fromItemId = 'Q9'),
    copy => (copy.slides.slides[1].kind = 'notes'),
  ];
  for (const change of forged) {
    // Unsigned: the approved hash no longer matches.
    await assert.rejects(() => renderWorksheetPptx(tamper(change)), code('PPTX_VERSION_MISMATCH'));
    // Re-signed: the strict deck check still refuses it.
    await assert.rejects(
      () => renderWorksheetPptx(resigned(tamper(change))),
      code('PPTX_PUBLIC_CONTENT_INVALID'),
      String(change),
    );
  }
  const edited = structuredClone(version);
  edited.items[0].prompt += ' 바뀐 문장';
  await assert.rejects(() => renderWorksheetPptx(edited), code('PPTX_VERSION_MISMATCH'));
  const noSlides = await assistSetup();
  const three = await runLevel(noSlides, 3);
  await assert.rejects(() => renderWorksheetPptx(three.publicVersion), code('PPTX_NOT_AVAILABLE'));
  await assert.rejects(() => noSlides.mutate('pptx'), code('PPTX_NOT_AVAILABLE'));
  await assert.rejects(
    () => renderWorksheetPptx({ title: '기존 판본', items: [] }),
    code('PPTX_PUBLIC_CONTENT_INVALID'),
  );
});

test('the handler streams the PPTX for the approved hash only, and only to the owner teacher', async () => {
  const ctx = await assistSetup();
  await runLevel(ctx, 4);
  const handler = createLearningWorksheetHandler(ctx.deps);
  const send = (token, body) =>
    handler(
      new Request('http://localhost/api/learning-worksheets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ classId: CLASS_ID, requestId: randomUUID(), ...body }),
      }),
    );
  const response = await send('teacher', { action: 'pptx', worksheetId: ctx.sheet.id });
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get('content-type'),
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  );
  assert.equal(response.headers.get('x-worksheet-hash'), ctx.sheet.approval.hash);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), 'PK');
  for (const token of ['student', 'other-teacher']) {
    const denied = await send(token, { action: 'pptx', worksheetId: ctx.sheet.id });
    assert.ok([403, 404].includes(denied.status), token);
  }
  // After a change, the old approval no longer yields a file.
  await ctx.mutate('assist-config', { assist: assistConfig(4, { items: ['Q1'] }) });
  const stale = await send('teacher', { action: 'pptx', worksheetId: ctx.sheet.id });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'APPROVAL_REQUIRED');
});

test('the zip writer produces a valid archive with UTF-8 names', () => {
  const files = unzip(
    writeZip([
      { name: 'a.xml', data: '<a/>' },
      { name: '한글/b.txt', data: Buffer.from('가나다') },
    ]),
  );
  assert.equal(files.get('a.xml').toString(), '<a/>');
  assert.equal(files.get('한글/b.txt').toString(), '가나다');
  assert.equal(SLIDE_STYLE.titlePt, 36);
  assert.ok(ASSIST_CHECKS_ALL.equivalence);
});
