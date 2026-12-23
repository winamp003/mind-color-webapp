import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFString, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import jpeg from 'jpeg-js';
import {
  worksheetHash,
  WorksheetError,
  WORKSHEET_EDITABLE_FIELDS,
  diagramLayout,
  isAssistPublicVersion,
  validateAssistPublicVersion,
} from './learning-worksheet-core.mjs';

export const WORKSHEET_PDF_FONT = Object.freeze({
  file: 'server/assets/fonts/NanumGothic-Regular.ttf',
  sha256: '76f45ef4a6bcff344c837c95a7dcc26e017e38b5846d5ae0cdcb5b86be2e2d31',
  license: 'SIL Open Font License 1.1',
});
export const WORKSHEET_PDF_LIMITS = Object.freeze({
  pages: 30,
  imageBytes: 65536,
  imagePixels: 4_000_000,
  totalImagePixels: 8_000_000,
  pdfBytes: 8 * 1024 * 1024,
});
const A4 = [595.275590551, 841.88976378],
  MARGIN = 43,
  BOTTOM = 43,
  WIDTH = A4[0] - MARGIN * 2,
  PAGE_CAPACITY = A4[1] - MARGIN - 31 - BOTTOM - 16;
const black = rgb(0.08, 0.08, 0.08),
  lineColor = rgb(0.45, 0.45, 0.45),
  gray = rgb(0.96, 0.96, 0.96);
const sha = value => createHash('sha256').update(value).digest('hex');
const fail = (code, status = 422) => {
  throw new WorksheetError(status, code);
};
const only = (value, allowed) => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !allowed.includes(key))
  )
    fail('PDF_PUBLIC_CONTENT_INVALID');
};
function text(value, max = 5000, empty = false) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (!empty && !value.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  )
    fail('PDF_PUBLIC_CONTENT_INVALID');
  return value.replace(/\t/g, '    ').normalize('NFC');
}
let fontBytes;
async function loadFont() {
  if (!fontBytes)
    fontBytes = readFile(new URL('./assets/fonts/NanumGothic-Regular.ttf', import.meta.url))
      .catch(error => {
        if (error?.code !== 'ENOENT') throw error;
        return readFile(resolve(process.cwd(), WORKSHEET_PDF_FONT.file));
      })
      .then(value => {
        if (sha(value) !== WORKSHEET_PDF_FONT.sha256 || value.readUInt32BE(0) !== 0x00010000)
          fail('PDF_FONT_UNAVAILABLE', 503);
        return value;
      })
      .catch(() => {
        fontBytes = null;
        fail('PDF_FONT_UNAVAILABLE', 503);
      });
  return fontBytes;
}
function validate(version) {
  // schemaVersion 2 (AI 도움 단계) public copies use the shared strict check.
  if (isAssistPublicVersion(version)) return validateAssistPublicVersion(version, 'PDF');
  only(version, [
    'id',
    'version',
    'hash',
    'title',
    'subject',
    'unit',
    'fixed',
    'studentAssessment',
    'items',
    'kind',
  ]);
  if (
    typeof version.id !== 'string' ||
    !Number.isInteger(version.version) ||
    version.version < 1 ||
    !/^[a-f0-9]{64}$/.test(version.hash || '') ||
    (version.kind !== undefined && !['base', 'custom'].includes(version.kind))
  )
    fail('PDF_PUBLIC_CONTENT_INVALID');
  const { hash, ...content } = version;
  if (worksheetHash(content) !== hash) fail('PDF_VERSION_MISMATCH', 409);
  const fixedKeys = [
    'topic',
    'learningObjectives',
    'achievementStandards',
    'coreContent',
    'requiredTasks',
    'points',
    'achievementLevel',
  ];
  only(version.fixed, fixedKeys);
  for (const key of fixedKeys) text(version.fixed[key]);
  text(version.title, 100);
  text(version.subject, 80);
  text(version.unit, 100);
  text(version.studentAssessment ?? '', 2000, true);
  if (
    !Array.isArray(version.items) ||
    !version.items.length ||
    version.items.length > 30 ||
    new Set(version.items.map(item => item.id)).size !== version.items.length
  )
    fail('PDF_PUBLIC_CONTENT_INVALID');
  for (const item of version.items) {
    only(item, ['id', 'prompt', 'points', 'answerLines', 'blocks', 'support']);
    text(item.id, 128);
    text(item.prompt);
    if (
      !Number.isFinite(item.points) ||
      item.points < 0 ||
      item.points > 1000 ||
      !Number.isInteger(item.answerLines) ||
      item.answerLines < 0 ||
      item.answerLines > 30
    )
      fail('PDF_PUBLIC_CONTENT_INVALID');
    only(item.support ?? {}, WORKSHEET_EDITABLE_FIELDS);
    for (const value of Object.values(item.support ?? {})) text(value);
    if (!Array.isArray(item.blocks ?? []) || (item.blocks ?? []).length > 20)
      fail('PDF_PUBLIC_CONTENT_INVALID');
    for (const block of item.blocks ?? []) {
      if (block.type === 'paragraph' || block.type === 'formula') {
        only(block, ['type', 'text']);
        text(block.text, 4000);
      } else if (block.type === 'table') {
        only(block, ['type', 'headers', 'rows']);
        if (
          !Array.isArray(block.headers) ||
          !block.headers.length ||
          block.headers.length > 6 ||
          !Array.isArray(block.rows) ||
          block.rows.length > 30 ||
          block.rows.some(row => !Array.isArray(row) || row.length !== block.headers.length)
        )
          fail('PDF_PUBLIC_CONTENT_INVALID');
        for (const value of [...block.headers, ...block.rows.flat()]) text(value, 400, true);
      } else if (block.type === 'image') {
        only(block, ['type', 'mediaType', 'dataBase64', 'alt', 'sha256']);
        text(block.alt, 200);
        if (
          !['image/png', 'image/jpeg'].includes(block.mediaType) ||
          typeof block.dataBase64 !== 'string' ||
          block.dataBase64.length > 90000 ||
          !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(block.dataBase64)
        )
          fail('PDF_IMAGE_INVALID');
        const bytes = Buffer.from(block.dataBase64, 'base64');
        if (
          !bytes.length ||
          bytes.length > WORKSHEET_PDF_LIMITS.imageBytes ||
          sha(bytes) !== block.sha256
        )
          fail('PDF_IMAGE_INVALID');
      } else fail('PDF_PUBLIC_CONTENT_INVALID');
    }
  }
  return version;
}
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const label = Buffer.from(type),
    result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  label.copy(result, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([label, data])), data.length + 8);
  return result;
}
function rgbaPng(image) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = image.width * 4,
    raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++)
    Buffer.from(image.data.buffer, image.data.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1,
    );
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function orientation(bytes) {
  let pos = 2;
  while (pos + 4 <= bytes.length && bytes[pos] === 255) {
    const marker = bytes[pos + 1];
    if (marker === 218 || marker === 217) break;
    const size = bytes.readUInt16BE(pos + 2);
    if (size < 2 || pos + size + 2 > bytes.length) fail('PDF_IMAGE_INVALID');
    if (marker === 225 && bytes.subarray(pos + 4, pos + 10).equals(Buffer.from('Exif\0\0'))) {
      const start = pos + 10;
      if (start + 8 > pos + size + 2) fail('PDF_IMAGE_INVALID');
      const little = bytes.subarray(start, start + 2).toString('ascii') === 'II',
        view = new DataView(bytes.buffer, bytes.byteOffset + start, pos + size + 2 - start);
      try {
        if (view.getUint16(2, little) !== 42) fail('PDF_IMAGE_INVALID');
        const offset = view.getUint32(4, little),
          count = view.getUint16(offset, little);
        if (count > 200) fail('PDF_IMAGE_INVALID');
        for (let i = 0; i < count; i++) {
          const entry = offset + 2 + i * 12;
          if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
        }
      } catch {
        fail('PDF_IMAGE_INVALID');
      }
    }
    pos += size + 2;
  }
  return 1;
}
async function imageFor(pdf, block) {
  const bytes = Buffer.from(block.dataBase64, 'base64');
  let data = bytes,
    width,
    height;
  if (block.mediaType === 'image/png') {
    if (
      bytes.length < 33 ||
      !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      bytes.subarray(12, 16).toString('ascii') !== 'IHDR'
    )
      fail('PDF_IMAGE_INVALID');
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
    let ended = false;
    for (let pos = 8; pos + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(pos);
      if (
        pos + size + 12 > bytes.length ||
        crc32(bytes.subarray(pos + 4, pos + size + 8)) !== bytes.readUInt32BE(pos + size + 8)
      )
        fail('PDF_IMAGE_INVALID');
      const type = bytes.subarray(pos + 4, pos + 8).toString('ascii');
      if (type === 'acTL') fail('PDF_ANIMATED_IMAGE_UNSUPPORTED');
      pos += size + 12;
      if (type === 'IEND') {
        if (pos !== bytes.length) fail('PDF_IMAGE_INVALID');
        ended = true;
        break;
      }
    }
    if (!ended) fail('PDF_IMAGE_INVALID');
  } else {
    if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
      fail('PDF_IMAGE_INVALID');
    if (orientation(bytes) !== 1) fail('PDF_ROTATED_JPEG_REQUIRES_PNG');
    let decoded;
    try {
      decoded = jpeg.decode(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: 4,
        maxMemoryUsageInMB: 64,
      });
    } catch {
      fail('PDF_IMAGE_INVALID');
    }
    width = decoded.width;
    height = decoded.height;
    data = rgbaPng(decoded);
  }
  if (
    !width ||
    !height ||
    width > 4096 ||
    height > 4096 ||
    width * height > WORKSHEET_PDF_LIMITS.imagePixels
  )
    fail('PDF_IMAGE_LIMIT');
  let embedded;
  try {
    embedded = await pdf.embedPng(data);
  } catch {
    fail('PDF_IMAGE_INVALID');
  }
  const scale = Math.min(1, WIDTH / width, 290 / height);
  return { embedded, width: width * scale, height: height * scale, pixels: width * height };
}

export const TEMPLATE_LABELS = Object.freeze({
  'compare-table': '비교·정리표형',
  'activity-card': '활동 카드형',
  mission: '미션 수행형',
  'observation-log': '관찰·기록형',
  'case-analysis': '사례 분석형',
});
function assistTexts(version) {
  return [
    version.title,
    version.subject,
    version.unit,
    ...Object.values(version.fixed),
    version.studentAssessment || '',
    version.intro?.title ?? '',
    version.intro?.text ?? '',
    ...version.activities.flatMap(a => [a.title, a.text]),
    version.closing ?? '',
    version.practice?.title ?? '',
    version.practice?.text ?? '',
    ...version.items.flatMap(item => [
      item.prompt,
      ...item.blocks.flatMap(block =>
        block.type === 'table'
          ? [...block.headers, ...block.rows.flat()]
          : [block.text || block.alt || ''],
      ),
      ...item.visuals.flatMap(v => [
        v.alt,
        ...(v.headers ?? []),
        ...(v.rows ?? []).flat().map(c => c.text),
        ...(v.nodes ?? []).map(c => c.text),
        v.root?.text ?? '',
        ...(v.children ?? []).map(c => c.text),
      ]),
      ...(item.template
        ? [
            ...item.template.fields.map(f => f.label),
            ...(item.template.recordTable
              ? [...item.template.recordTable.headers, ...item.template.recordTable.rows.flat()]
              : []),
            ...item.template.selfCheck,
          ]
        : []),
    ]),
  ];
}
export async function renderWorksheetPdf(input) {
  const version = validate(input),
    pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await loadFont(), { subset: true });
  pdf.setTitle('학습지');
  pdf.setAuthor('');
  pdf.setSubject('교사 승인 학습지 · v' + version.version);
  pdf.setKeywords([]);
  pdf.setCreator('오늘의 마음색');
  pdf.setProducer('오늘의 마음색 PDF');
  pdf.setCreationDate(new Date('2000-01-01T00:00:00Z'));
  pdf.setModificationDate(new Date('2000-01-01T00:00:00Z'));
  pdf.catalog.set(PDFName.of('Lang'), PDFString.of('ko-KR'));
  const characters = new Set(font.getCharacterSet()),
    check = value => {
      for (const char of value)
        if (char !== '\n' && !characters.has(char.codePointAt(0)))
          fail('PDF_UNSUPPORTED_CHARACTER');
      return value;
    };
  const clean = value => check(text(value, 5000, true));
  const labels = {
    instruction: '활동 안내',
    explanation: '설명',
    example: '예시',
    introduction: '도입 활동',
    hint: '도움말',
    activityMode: '활동 방법',
    preparation: '준비 활동',
  };
  const allText = isAssistPublicVersion(version)
    ? assistTexts(version)
    : [
        version.title,
        version.subject,
        version.unit,
        ...Object.values(version.fixed),
        version.studentAssessment || '',
        ...version.items.flatMap(item => [
          item.prompt,
          ...Object.values(item.support ?? {}),
          ...(item.blocks ?? []).flatMap(block =>
            block.type === 'table'
              ? [...block.headers, ...block.rows.flat()]
              : [block.text || block.alt || ''],
          ),
        ]),
      ];
  for (const value of allText) check(text(value, 5000, true));
  check(
    '학년 반 번호 이름 학습지 학습목표 성취기준 핵심내용 필수과제 학습도달기준 평가안내 총배점 답안작성 계속 교과 단원 문항 점 페이지 ' +
      Object.values(labels).join(' ') +
      ' 활동 틀 그림 설명 선택 연습 배점 없음 마무리 □ → — · ' +
      Object.values(TEMPLATE_LABELS).join(' '),
  );
  const images = new Map();
  let pixels = 0;
  for (const item of version.items)
    for (const block of item.blocks ?? [])
      if (block.type === 'image') {
        const image = await imageFor(pdf, block);
        pixels += image.pixels;
        if (pixels > WORKSHEET_PDF_LIMITS.totalImagePixels) fail('PDF_IMAGE_LIMIT');
        images.set(block, image);
      }
  let page, y;
  const pages = [];
  const wrap = (value, size, width = WIDTH) => {
    const lines = [];
    for (const source of clean(value).split('\n')) {
      if (!source) {
        lines.push('');
        continue;
      }
      let line = '';
      for (const char of source) {
        if (line && font.widthOfTextAtSize(line + char, size) > width) {
          lines.push(line.trimEnd());
          line = char === ' ' ? '' : char;
        } else line += char;
      }
      lines.push(line.trimEnd());
    }
    return lines;
  };
  function next() {
    if (pages.length >= WORKSHEET_PDF_LIMITS.pages) fail('PDF_PAGE_LIMIT');
    page = pdf.addPage(A4);
    pages.push(page);
    y = A4[1] - MARGIN;
    if (pages.length > 1) {
      page.drawText(clean(version.title), {
        x: MARGIN,
        y: y - 9,
        font,
        size: 9,
        color: black,
        maxWidth: WIDTH,
      });
      y -= 31;
    }
  }
  function ensure(height) {
    if (height > PAGE_CAPACITY) fail('PDF_BLOCK_TOO_LARGE');
    if (y - height < BOTTOM + 16) next();
  }
  function lines(value, { size = 10.5, height = 16, gap = 8, width = WIDTH, x = MARGIN } = {}) {
    const values = wrap(value, size, width);
    for (const line of values) {
      ensure(height);
      if (line) page.drawText(line, { x, y: y - size, font, size, color: black });
      y -= height;
    }
    y -= gap;
    return values.length * height + gap;
  }
  const measure = (value, size = 10.5, height = 16, gap = 8, width = WIDTH) =>
    wrap(value, size, width).length * height + gap;
  function formula(block) {
    const values = clean(block.text).split('\n');
    if (values.some(value => /\\(?:frac|sqrt|begin|sum|int)\b/.test(value)))
      fail('PDF_LATEX_REQUIRES_REVIEWED_IMAGE');
    let size = 12;
    const maximum = Math.max(...values.map(value => font.widthOfTextAtSize(value, size)));
    if (maximum > WIDTH) size = Math.max(8, (12 * WIDTH) / maximum);
    if (values.some(value => font.widthOfTextAtSize(value, size) > WIDTH + 0.1))
      fail('PDF_FORMULA_TOO_WIDE');
    ensure(values.length * 19 + 10);
    for (const value of values) {
      page.drawText(value, { x: MARGIN, y: y - size, font, size, color: black });
      y -= 19;
    }
    y -= 10;
  }
  function tableMetrics(block) {
    const width = WIDTH / block.headers.length;
    const rows = [block.headers, ...block.rows].map(cells => ({
      cells: cells.map(cell => wrap(cell || ' ', 9.5, width - 14)),
      height: Math.max(...cells.map(cell => wrap(cell || ' ', 9.5, width - 14).length)) * 14 + 12,
    }));
    return { width, rows };
  }
  function table(block) {
    const { width, rows } = tableMetrics(block),
      header = rows[0];
    function row(value, isHeader) {
      ensure(value.height);
      value.cells.forEach((cell, index) => {
        page.drawRectangle({
          x: MARGIN + index * width,
          y: y - value.height,
          width,
          height: value.height,
          borderWidth: 0.6,
          borderColor: lineColor,
          ...(isHeader ? { color: gray } : {}),
        });
        cell.forEach((line, lineIndex) => {
          if (line)
            page.drawText(line, {
              x: MARGIN + index * width + 7,
              y: y - 16 - lineIndex * 14,
              font,
              size: 9.5,
              color: black,
            });
        });
      });
      y -= value.height;
    }
    for (let index = 0; index < rows.length; index++) {
      if (rows[index].height + header.height > PAGE_CAPACITY) fail('PDF_TABLE_ROW_TOO_LARGE');
      if (y - rows[index].height < BOTTOM + 16) {
        next();
        if (index > 0) row(header, true);
      }
      row(rows[index], index === 0);
    }
    y -= 12;
  }
  function blockHeight(block) {
    if (block.type === 'paragraph') return measure(block.text);
    if (block.type === 'formula') return block.text.split('\n').length * 19 + 10;
    if (block.type === 'table')
      return tableMetrics(block).rows.reduce((sum, row) => sum + row.height, 12);
    const image = images.get(block);
    return image.height + 5 + measure(block.alt, 9, 14, 12);
  }
  function drawBlock(block) {
    if (block.type === 'paragraph') lines(block.text);
    else if (block.type === 'formula') formula(block);
    else if (block.type === 'table') table(block);
    else {
      const image = images.get(block),
        caption = measure(block.alt, 9, 14, 12);
      ensure(image.height + 5 + caption);
      page.drawImage(image.embedded, {
        x: MARGIN + (WIDTH - image.width) / 2,
        y: y - image.height,
        width: image.width,
        height: image.height,
      });
      y -= image.height + 5;
      lines(block.alt, { size: 9, height: 14, gap: 12 });
    }
  }
  function answerArea(label, count) {
    if (!count) return;
    ensure(40);
    lines(label, { size: 9, height: 14, gap: 2 });
    for (let row = 0; row < count; row++) {
      if (y - 20 < BOTTOM + 16) {
        next();
        lines(label + ' (계속)', { size: 9, height: 14, gap: 2 });
      }
      page.drawLine({
        start: { x: MARGIN, y: y - 16 },
        end: { x: A4[0] - MARGIN, y: y - 16 },
        thickness: 0.45,
        color: lineColor,
      });
      y -= 20;
    }
  }
  function arrow(x1, y1, x2, y2) {
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 1, color: black });
    const angle = Math.atan2(y2 - y1, x2 - x1);
    for (const side of [-0.45, 0.45])
      page.drawLine({
        start: { x: x2, y: y2 },
        end: { x: x2 - 6 * Math.cos(angle + side), y: y2 - 6 * Math.sin(angle + side) },
        thickness: 1,
        color: black,
      });
  }
  // Boxes and arrows drawn as vector shapes from the shared layout; the alt text
  // is printed below so the picture also reads in black and white.
  function diagram(visual) {
    const shape =
      visual.kind === 'flow'
        ? { kind: 'flow', nodes: visual.nodes.map(n => n.text) }
        : { kind: 'structure', root: visual.root.text, nodes: visual.children.map(n => n.text) };
    const widthIn = Math.min(WIDTH / 72, 4.6);
    const layout = diagramLayout(shape, widthIn, 10);
    const height = layout.height * 72 + 8;
    ensure(height + measure('그림 설명: ' + visual.alt, 9, 14, 12));
    const top = y;
    for (const box of layout.boxes) {
      const bx = MARGIN + box.x * 72,
        by = top - box.y * 72;
      page.drawRectangle({
        x: bx,
        y: by - box.h * 72,
        width: box.w * 72,
        height: box.h * 72,
        borderWidth: 0.9,
        borderColor: black,
      });
      const values = wrap(box.text, 10, box.w * 72 - 10);
      const start = by - (box.h * 72 - values.length * 13) / 2;
      values.forEach((line, i) =>
        page.drawText(line, {
          x: bx + (box.w * 72 - font.widthOfTextAtSize(line, 10)) / 2,
          y: start - 10 - i * 13,
          font,
          size: 10,
          color: black,
        }),
      );
    }
    for (const a of layout.arrows)
      arrow(MARGIN + a.x1 * 72, top - a.y1 * 72, MARGIN + a.x2 * 72, top - a.y2 * 72);
    y -= height;
    lines('그림 설명: ' + visual.alt, { size: 9, height: 14, gap: 12 });
  }
  function drawAssistBody() {
    if (version.intro) {
      lines(version.intro.title, { size: 14, height: 20, gap: 6 });
      lines(version.intro.text, { gap: 12 });
    }
    version.items.forEach((item, index) => {
      const activity = item.activity ? version.activities.find(a => a.id === item.activity) : null;
      if (activity && version.items.findIndex(i => i.activity === activity.id) === index) {
        ensure(60);
        lines(activity.title, { size: 13, height: 19, gap: 4 });
        if (activity.text) lines(activity.text, { gap: 10 });
      }
      const heading = index + 1 + '. ' + item.prompt + ' (' + item.points + '점)';
      if (measure(heading, 11, 17, 9) > PAGE_CAPACITY) fail('PDF_QUESTION_TOO_LONG');
      ensure(Math.min(120, measure(heading, 11, 17, 9) + 40));
      lines(heading, { size: 11, height: 17, gap: 9 });
      for (const block of item.blocks) drawBlock(block);
      for (const visual of item.visuals) {
        if (visual.kind === 'table' || visual.kind === 'blank-table')
          table({ headers: visual.headers, rows: visual.rows.map(row => row.map(c => c.text)) });
        else diagram(visual);
      }
      if (item.template) {
        lines('활동 틀: ' + TEMPLATE_LABELS[item.template.kind], { size: 9.5, height: 14, gap: 6 });
        if (item.template.recordTable) table(item.template.recordTable);
        for (const field of item.template.fields) {
          if (field.mode === 'write') answerArea(field.label, field.lines);
          else lines('□ ' + field.label, { size: 10, height: 16, gap: 4 });
        }
        for (const value of item.template.selfCheck)
          lines('□ ' + value, { size: 10, height: 16, gap: 4 });
      } else answerArea('답안 작성', item.answerLines);
      y -= 16;
    });
    if (version.closing) {
      lines('마무리', { size: 12, height: 18, gap: 4 });
      lines(version.closing, { gap: 12 });
    }
    if (version.practice) {
      lines(version.practice.title + ' (선택 연습 · 배점 없음)', { size: 12, height: 18, gap: 4 });
      lines(version.practice.text, { gap: 12 });
    }
  }
  next();
  lines(version.title, { size: 18, height: 26, gap: 12 });
  lines('교과: ' + version.subject + ' / 단원: ' + version.unit, { size: 10, height: 15, gap: 8 });
  lines('학년 ______  반 ______  번호 ______  이름 ____________________', {
    size: 10,
    height: 16,
    gap: 15,
  });
  for (const [key, label] of [
    ['topic', '수업 주제'],
    ['learningObjectives', '학습 목표'],
    ['achievementStandards', '성취기준'],
    ['coreContent', '핵심 내용'],
    ['requiredTasks', '필수 과제'],
    ['achievementLevel', '학습 도달 기준'],
    ['points', '총배점'],
  ])
    lines(label + ': ' + version.fixed[key], { size: 10, height: 15, gap: 7 });
  if (version.studentAssessment)
    lines('평가 안내: ' + version.studentAssessment, { size: 10, height: 15, gap: 10 });
  if (isAssistPublicVersion(version)) drawAssistBody();
  else
    version.items.forEach((item, index) => {
      const heading = index + 1 + '. ' + item.prompt + ' (' + item.points + '점)',
        support = Object.entries(item.support ?? {}).map(
          ([key, value]) => labels[key] + ': ' + value,
        );
      const height =
        measure(heading, 11, 17, 9) +
        support.reduce((sum, value) => sum + measure(value), 0) +
        (item.blocks ?? []).reduce((sum, block) => sum + blockHeight(block), 0) +
        (item.answerLines ? 22 + item.answerLines * 20 : 0) +
        16;
      if (measure(heading, 11, 17, 9) > PAGE_CAPACITY) fail('PDF_QUESTION_TOO_LONG');
      if (height < PAGE_CAPACITY) ensure(height);
      else ensure(Math.min(80, measure(heading, 11, 17, 9)));
      lines(heading, { size: 11, height: 17, gap: 9 });
      for (const value of support) lines(value);
      for (const block of item.blocks ?? []) drawBlock(block);
      if (item.answerLines) {
        ensure(40);
        lines('답안 작성', { size: 9, height: 14, gap: 2 });
        for (let row = 0; row < item.answerLines; row++) {
          if (y - 20 < BOTTOM + 16) {
            next();
            lines('답안 작성 (계속)', { size: 9, height: 14, gap: 2 });
          }
          page.drawLine({
            start: { x: MARGIN, y: y - 16 },
            end: { x: A4[0] - MARGIN, y: y - 16 },
            thickness: 0.45,
            color: lineColor,
          });
          y -= 20;
        }
      }
      y -= 16;
    });
  pages.forEach((sheet, index) => {
    sheet.drawLine({
      start: { x: MARGIN, y: 35 },
      end: { x: A4[0] - MARGIN, y: 35 },
      thickness: 0.45,
      color: lineColor,
    });
    sheet.drawText('학습지 v' + version.version + ' · ' + (index + 1) + ' / ' + pages.length, {
      x: MARGIN,
      y: 21,
      font,
      size: 8,
      color: black,
    });
  });
  const bytes = await pdf.save({ useObjectStreams: false, addDefaultPage: false });
  if (bytes.length > WORKSHEET_PDF_LIMITS.pdfBytes) fail('PDF_FILE_LIMIT');
  const title =
    version.title
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 60) || '학습지';
  return {
    bytes,
    filename:
      title +
      '_' +
      (version.kind === 'base'
        ? '기본학습지'
        : version.kind === 'custom'
          ? '맞춤학습지'
          : '학습지') +
      '_v' +
      version.version +
      '.pdf',
    contentHash: version.hash,
    bytesSha256: sha(bytes),
    pageCount: pages.length,
  };
}

export async function createWorksheetPdf(publicVersion) {
  return (await renderWorksheetPdf(publicVersion)).bytes;
}
