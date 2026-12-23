// Level 4 (큰 글씨의 PPT) writer. Loaded only when a teacher asks for a PPTX.
// Builds a real OOXML package with editable text boxes, tables and shapes.
// No speaker notes, no hidden slides, neutral file name and document properties.
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { WorksheetError } from './learning-worksheet-core.mjs';
import { SLIDE_STYLE, slideTextLines, diagramLayout } from './learning-assist-levels.mjs';
import { validateAssistPublicVersion } from './worksheet-assist-public.mjs';

export const WORKSHEET_PPTX_FONT = '맑은 고딕';
export const WORKSHEET_PPTX_LIMITS = Object.freeze({ slides: 200, bytes: 16 * 1024 * 1024 });
const EMU = 914400,
  PT = 12700;
const inch = value => Math.round(value * EMU);
const sha = value => createHash('sha256').update(value).digest('hex');
const LEFT = 0.55,
  TOP = 1.45,
  BOTTOM = 7.05,
  FULL = 12.2,
  HALF = 6.0,
  RIGHT_X = 6.85,
  RIGHT_W = 5.93;
const INK = '111111',
  LINE = '404040',
  HEADER_FILL = 'D9D9D9';

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = value =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

// --- zip (store/deflate) ----------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Minimal deterministic zip writer (DOS time fixed at 1980-01-01). */
export function writeZip(entries) {
  const locals = [],
    centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(33, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// --- drawing helpers ----------------------------------------------------------
function runProps(size, { bold = false, color = INK } = {}) {
  return (
    `<a:rPr lang="ko-KR" altLang="en-US" sz="${Math.round(size * 100)}"` +
    (bold ? ' b="1"' : ' b="0"') +
    ' dirty="0">' +
    `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` +
    `<a:latin typeface="${WORKSHEET_PPTX_FONT}"/>` +
    `<a:ea typeface="${WORKSHEET_PPTX_FONT}"/>` +
    `<a:cs typeface="${WORKSHEET_PPTX_FONT}"/>` +
    '</a:rPr>'
  );
}
function paragraphs(lines, size, options = {}) {
  const values = lines.flatMap(line => String(line).split('\n'));
  return (values.length ? values : [''])
    .map(line =>
      line
        ? '<a:p><a:pPr><a:lnSpc><a:spcPct val="105000"/></a:lnSpc></a:pPr>' +
          `<a:r>${runProps(size, options)}<a:t>${esc(line)}</a:t></a:r></a:p>`
        : `<a:p><a:endParaRPr lang="ko-KR" sz="${Math.round(size * 100)}"/></a:p>`,
    )
    .join('');
}
const xfrm = (x, y, w, h, extra = '') =>
  `<a:xfrm${extra}><a:off x="${inch(x)}" y="${inch(y)}"/><a:ext cx="${inch(w)}" cy="${inch(h)}"/></a:xfrm>`;

class SlideBuilder {
  constructor() {
    this.id = 1;
    this.shapes = [];
    this.images = [];
  }
  next() {
    this.id += 1;
    return this.id;
  }
  title(text) {
    const id = this.next();
    this.shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="제목 ${id}"/>` +
        '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>' +
        `<p:spPr>${xfrm(LEFT, 0.3, FULL, 1.0)}</p:spPr>` +
        '<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="45720" rIns="0" bIns="45720" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>' +
        paragraphs([text], SLIDE_STYLE.titlePt, { bold: true }) +
        '</p:txBody></p:sp>',
    );
  }
  text(x, y, w, h, lines, size, { bold = false, name = '본문', box = false, anchor = 't' } = {}) {
    const id = this.next();
    const fill = box
      ? `<a:noFill/><a:ln w="19050"><a:solidFill><a:srgbClr val="${LINE}"/></a:solidFill></a:ln>`
      : '<a:noFill/>';
    const inset = box ? 91440 : 0;
    this.shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)} ${id}"/><p:cNvSpPr${box ? '' : ' txBox="1"'}/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}</p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square" lIns="${inset}" tIns="45720" rIns="${inset}" bIns="45720" anchor="${anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>` +
        paragraphs(lines, size, { bold }) +
        '</p:txBody></p:sp>',
    );
  }
  table(x, y, w, table, alt) {
    const id = this.next();
    const columns = table.headers.length;
    const colW = inch(w / columns);
    const rowH = inch((SLIDE_STYLE.tablePt * 1.9) / 72);
    const cell = (value, header) =>
      '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>' +
      (value
        ? `<a:p><a:r>${runProps(SLIDE_STYLE.tablePt, { bold: header })}<a:t>${esc(value)}</a:t></a:r></a:p>`
        : `<a:p><a:endParaRPr lang="ko-KR" sz="${SLIDE_STYLE.tablePt * 100}"/></a:p>`) +
      '</a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr">' +
      ['lnL', 'lnR', 'lnT', 'lnB']
        .map(
          side =>
            `<a:${side} w="12700"><a:solidFill><a:srgbClr val="${LINE}"/></a:solidFill></a:${side}>`,
        )
        .join('') +
      (header
        ? `<a:solidFill><a:srgbClr val="${HEADER_FILL}"/></a:solidFill>`
        : '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>') +
      '</a:tcPr></a:tc>';
    const rows = [table.headers, ...table.rows];
    this.shapes.push(
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="표 ${id}"${alt ? ` descr="${esc(alt)}"` : ''}/>` +
        '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
        `<p:xfrm><a:off x="${inch(x)}" y="${inch(y)}"/><a:ext cx="${colW * columns}" cy="${rowH * rows.length}"/></p:xfrm>` +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
        '<a:tbl><a:tblPr firstRow="1" bandRow="0"/><a:tblGrid>' +
        `<a:gridCol w="${colW}"/>`.repeat(columns) +
        '</a:tblGrid>' +
        rows
          .map(
            (row, index) =>
              `<a:tr h="${rowH}">` +
              row.map(value => cell(value, index === 0)).join('') +
              '</a:tr>',
          )
          .join('') +
        '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>',
    );
    return (rowH * rows.length) / EMU;
  }
  box(x, y, w, h, label, idName = '도형') {
    const id = this.next();
    return (
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${idName} ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
      '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>' +
      `<a:ln w="19050"><a:solidFill><a:srgbClr val="${INK}"/></a:solidFill></a:ln></p:spPr>` +
      '<p:txBody><a:bodyPr wrap="square" lIns="45720" tIns="45720" rIns="45720" bIns="45720" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>' +
      paragraphs([label], SLIDE_STYLE.tablePt).replace(/<a:pPr>/g, '<a:pPr algn="ctr">') +
      '</p:txBody></p:sp>'
    );
  }
  arrow(x1, y1, x2, y2) {
    const id = this.next();
    const flipH = x2 < x1 ? ' flipH="1"' : '';
    const flipV = y2 < y1 ? ' flipV="1"' : '';
    return (
      `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="화살표 ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
      `<p:spPr>${xfrm(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), flipH + flipV)}` +
      '<a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>' +
      `<a:ln w="22225"><a:solidFill><a:srgbClr val="${INK}"/></a:solidFill><a:tailEnd type="triangle" w="med" len="med"/></a:ln>` +
      '</p:spPr></p:cxnSp>'
    );
  }
  diagram(x, y, w, diagram, alt) {
    const id = this.next();
    const layout = diagramLayout(diagram, w);
    const parts = [
      ...layout.boxes.map(box => this.box(x + box.x, y + box.y, box.w, box.h, box.text)),
      ...layout.arrows.map(a => this.arrow(x + a.x1, y + a.y1, x + a.x2, y + a.y2)),
    ];
    const height = layout.height;
    this.shapes.push(
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="그림 ${id}"${alt ? ` descr="${esc(alt)}"` : ''}/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="${inch(x)}" y="${inch(y)}"/><a:ext cx="${inch(w)}" cy="${inch(height)}"/>` +
        `<a:chOff x="${inch(x)}" y="${inch(y)}"/><a:chExt cx="${inch(w)}" cy="${inch(height)}"/></a:xfrm></p:grpSpPr>` +
        parts.join('') +
        '</p:grpSp>',
    );
    return height;
  }
  picture(x, y, w, h, media, alt) {
    const id = this.next();
    const rel = 'rId' + (this.images.length + 2);
    this.images.push({ rel, media });
    this.shapes.push(
      `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="그림 ${id}" descr="${esc(alt)}"/>` +
        '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
        `<p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
    );
  }
  xml() {
    return (
      XML +
      `<p:sld ${NS}><p:cSld><p:spTree>` +
      '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
      this.shapes.join('') +
      '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
    );
  }
}

function imageSize(bytes, mediaType) {
  if (mediaType === 'image/png')
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  let pos = 2;
  while (pos + 9 < bytes.length && bytes[pos] === 0xff) {
    const marker = bytes[pos + 1];
    const size = bytes.readUInt16BE(pos + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { width: bytes.readUInt16BE(pos + 7), height: bytes.readUInt16BE(pos + 5) };
    pos += size + 2;
  }
  return { width: 4, height: 3 };
}

const lineHeightIn = size => (size * 1.3) / 72;
const textHeight = (value, size, widthIn) =>
  Math.max(1, slideTextLines(value, size, widthIn * 72)) * lineHeightIn(size) + 0.15;

function drawMaterial(slide, material, version, mediaFor, { x = RIGHT_X, w = RIGHT_W } = {}) {
  let y = TOP;
  // A material slide carries the label in its title; beside a question it gets its own.
  if (x === RIGHT_X) {
    slide.text(x, y, w, 0.45, [material.label], SLIDE_STYLE.tablePt, {
      bold: true,
      name: '자료 제목',
    });
    y += 0.5;
  }
  for (const paragraph of material.paragraphs) {
    const h = textHeight(paragraph, SLIDE_STYLE.materialPt, w);
    slide.text(x, y, w, h, [paragraph], SLIDE_STYLE.materialPt, { name: '자료' });
    y += h + 0.05;
  }
  const source = version.items.find(item => item.id === material.fromItemId);
  for (const image of material.images) {
    const block = source.blocks[image.block];
    const media = mediaFor(block);
    const room = Math.max(1.0, Math.min(2.2, BOTTOM - y - 0.4));
    const ratio = media.height / media.width;
    const width = Math.min(w, room / ratio);
    slide.picture(x, y, width, width * ratio, media, image.alt);
    y += width * ratio + 0.05;
    const h = textHeight('그림 설명: ' + image.alt, SLIDE_STYLE.tablePt, w);
    slide.text(x, y, w, h, ['그림 설명: ' + image.alt], SLIDE_STYLE.tablePt, { name: '그림 설명' });
    y += h + 0.05;
  }
  if (material.diagram) y += slide.diagram(x, y, w, material.diagram, material.alt) + 0.15;
  if (material.table) y += slide.table(x, y, w, material.table, material.alt) + 0.1;
  return y;
}

function drawQuestion(slide, data, version, mediaFor) {
  const hasMaterial = Boolean(data.material);
  const width = hasMaterial ? HALF : FULL;
  slide.title(data.heading + (data.points !== null ? ' (' + data.points + '점)' : ''));
  let y = TOP;
  if (data.text) {
    const h = textHeight(data.text, SLIDE_STYLE.bodyPt, width);
    slide.text(LEFT, y, width, h, [data.text], SLIDE_STYLE.bodyPt, { name: '문항' });
    y += h + 0.1;
  }
  if (data.template?.recordTable) {
    y += slide.table(LEFT, y, width, data.template.recordTable, null) + 0.1;
  }
  if (data.template?.selfCheck?.length) {
    const lines = data.template.selfCheck.map(v => '□ ' + v);
    const h = lines.length * lineHeightIn(SLIDE_STYLE.tablePt) + 0.15;
    slide.text(LEFT, y, width, h, lines, SLIDE_STYLE.tablePt, { name: '스스로 확인' });
    y += h + 0.1;
  }
  if (data.answer) {
    const fields = data.answer.fields;
    const available = Math.max(fields.length * 0.75, BOTTOM - y);
    const each = Math.max(0.7, available / fields.length - 0.08);
    for (const field of fields) {
      const label = field.label + ' (' + field.lines + '줄 분량)';
      slide.text(LEFT, y, width, each, [label], SLIDE_STYLE.tablePt, {
        name: '답안 작성 공간',
        box: true,
      });
      y += each + 0.08;
    }
  }
  if (hasMaterial) drawMaterial(slide, data.material, version, mediaFor);
}

function presentationXml(count) {
  const ids = Array.from(
    { length: count },
    (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`,
  ).join('');
  return (
    XML +
    `<p:presentation ${NS} saveSubsetFonts="1">` +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    `<p:sldIdLst>${ids}</p:sldIdLst>` +
    `<p:sldSz cx="${SLIDE_STYLE.widthEmu}" cy="${SLIDE_STYLE.heightEmu}"/>` +
    '<p:notesSz cx="6858000" cy="9144000"/>' +
    '<p:defaultTextStyle><a:lvl1pPr><a:defRPr lang="ko-KR" sz="2600">' +
    `<a:latin typeface="${WORKSHEET_PPTX_FONT}"/><a:ea typeface="${WORKSHEET_PPTX_FONT}"/><a:cs typeface="${WORKSHEET_PPTX_FONT}"/>` +
    '</a:defRPr></a:lvl1pPr></p:defaultTextStyle>' +
    '</p:presentation>'
  );
}
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const rels = list =>
  XML +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
    .join('') +
  '</Relationships>';
const placeholderTree = withTitle =>
  '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
  (withTitle
    ? '<p:sp><p:nvSpPr><p:cNvPr id="2" name="제목 개체 틀 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>' +
      `<p:spPr>${xfrm(LEFT, 0.3, FULL, 1.0)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
      '<p:txBody><a:bodyPr anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR"/></a:p></p:txBody></p:sp>'
    : '') +
  '</p:spTree>';
const fontRef = kind =>
  `<a:latin typeface="+${kind}-lt"/><a:ea typeface="+${kind}-ea"/><a:cs typeface="+${kind}-cs"/>`;
function masterXml() {
  return (
    XML +
    `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
    placeholderTree(true) +
    '</p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    '<p:txStyles>' +
    `<p:titleStyle><a:lvl1pPr><a:defRPr sz="3600" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>${fontRef('mj')}</a:defRPr></a:lvl1pPr></p:titleStyle>` +
    `<p:bodyStyle><a:lvl1pPr><a:defRPr sz="2600"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>${fontRef('mn')}</a:defRPr></a:lvl1pPr></p:bodyStyle>` +
    `<p:otherStyle><a:lvl1pPr><a:defRPr sz="2600"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>${fontRef('mn')}</a:defRPr></a:lvl1pPr></p:otherStyle>` +
    '</p:txStyles></p:sldMaster>'
  );
}
function layoutXml() {
  return (
    XML +
    `<p:sldLayout ${NS} type="titleOnly" preserve="1"><p:cSld name="제목만">` +
    placeholderTree(true) +
    '</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
  );
}
function themeXml() {
  const color = (name, value) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const font = tag =>
    `<a:${tag}><a:latin typeface="${WORKSHEET_PPTX_FONT}"/><a:ea typeface="${WORKSHEET_PPTX_FONT}"/><a:cs typeface="${WORKSHEET_PPTX_FONT}"/>` +
    `<a:font script="Hang" typeface="${WORKSHEET_PPTX_FONT}"/></a:${tag}>`;
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = w =>
    `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`;
  return (
    XML +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="학습지"><a:themeElements>' +
    '<a:clrScheme name="학습지">' +
    `<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>` +
    color('dk2', '1F1F1F') +
    color('lt2', 'F2F2F2') +
    color('accent1', '1F4E79') +
    color('accent2', '404040') +
    color('accent3', '7F7F7F') +
    color('accent4', '595959') +
    color('accent5', '2E5E3E') +
    color('accent6', '5A3E1B') +
    color('hlink', '1F4E79') +
    color('folHlink', '5A3E8C') +
    '</a:clrScheme>' +
    `<a:fontScheme name="학습지">${font('majorFont')}${font('minorFont')}</a:fontScheme>` +
    '<a:fmtScheme name="학습지">' +
    `<a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    `<a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst>` +
    '</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
  );
}

function contentTypes(count, extensions) {
  const ct = 'application/vnd.openxmlformats-officedocument.presentationml.';
  return (
    XML +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (extensions.has('png') ? '<Default Extension="png" ContentType="image/png"/>' : '') +
    (extensions.has('jpeg') ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : '') +
    `<Override PartName="/ppt/presentation.xml" ContentType="${ct}presentation.main+xml"/>` +
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${ct}slideMaster+xml"/>` +
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${ct}slideLayout+xml"/>` +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    `<Override PartName="/ppt/presProps.xml" ContentType="${ct}presProps+xml"/>` +
    `<Override PartName="/ppt/viewProps.xml" ContentType="${ct}viewProps+xml"/>` +
    `<Override PartName="/ppt/tableStyles.xml" ContentType="${ct}tableStyles+xml"/>` +
    Array.from(
      { length: count },
      (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${ct}slide+xml"/>`,
    ).join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>'
  );
}
// Neutral document properties: no title of a student, author, school or notes.
const coreXml = () =>
  XML +
  '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
  '<dc:title>학습지</dc:title><dc:creator></dc:creator><cp:lastModifiedBy></cp:lastModifiedBy><cp:revision>1</cp:revision>' +
  '<dcterms:created xsi:type="dcterms:W3CDTF">2000-01-01T00:00:00Z</dcterms:created>' +
  '<dcterms:modified xsi:type="dcterms:W3CDTF">2000-01-01T00:00:00Z</dcterms:modified>' +
  '</cp:coreProperties>';
const appXml = count =>
  XML +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
  `<Application>오늘의 마음색</Application><PresentationFormat>와이드스크린</PresentationFormat><Slides>${count}</Slides><Notes>0</Notes><HiddenSlides>0</HiddenSlides>` +
  '</Properties>';

/** Renders the approved level-4 public version to a PPTX package. */
export async function renderWorksheetPptx(input) {
  const version = validateAssistPublicVersion(input, 'PPTX');
  if (!version.slides) throw new WorksheetError(409, 'PPTX_NOT_AVAILABLE');
  const deck = version.slides.slides;
  if (deck.length > WORKSHEET_PPTX_LIMITS.slides) throw new WorksheetError(422, 'PPTX_SLIDE_LIMIT');
  const media = new Map();
  const mediaFor = block => {
    if (!media.has(block.sha256)) {
      const bytes = Buffer.from(block.dataBase64, 'base64');
      const ext = block.mediaType === 'image/png' ? 'png' : 'jpeg';
      media.set(block.sha256, {
        name: 'image' + (media.size + 1) + '.' + ext,
        ext,
        bytes,
        ...imageSize(bytes, block.mediaType),
      });
    }
    return media.get(block.sha256);
  };
  const slides = deck.map(data => {
    const slide = new SlideBuilder();
    if (data.kind === 'question') drawQuestion(slide, data, version, mediaFor);
    else if (data.kind === 'material') {
      slide.title(data.heading);
      drawMaterial(slide, data.material, version, mediaFor, { x: LEFT, w: FULL });
    } else {
      slide.title(data.heading);
      let y = TOP;
      for (const line of data.lines) {
        const h = textHeight(line, SLIDE_STYLE.bodyPt, FULL);
        slide.text(LEFT, y, FULL, h, [line], SLIDE_STYLE.bodyPt, { name: '본문' });
        y += h + 0.1;
      }
    }
    return slide;
  });
  const entries = [
    {
      name: '[Content_Types].xml',
      data: contentTypes(slides.length, new Set([...media.values()].map(m => m.ext))),
    },
    {
      name: '_rels/.rels',
      data: rels([
        ['rId1', REL + 'officeDocument', 'ppt/presentation.xml'],
        [
          'rId2',
          'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
          'docProps/core.xml',
        ],
        ['rId3', REL + 'extended-properties', 'docProps/app.xml'],
      ]),
    },
    { name: 'docProps/core.xml', data: coreXml() },
    { name: 'docProps/app.xml', data: appXml(slides.length) },
    { name: 'ppt/presentation.xml', data: presentationXml(slides.length) },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: rels([
        ['rId1', REL + 'slideMaster', 'slideMasters/slideMaster1.xml'],
        ...slides.map((_, i) => [
          'rId' + (i + 2),
          REL + 'slide',
          'slides/slide' + (i + 1) + '.xml',
        ]),
        ['rId' + (slides.length + 2), REL + 'presProps', 'presProps.xml'],
        ['rId' + (slides.length + 3), REL + 'viewProps', 'viewProps.xml'],
        ['rId' + (slides.length + 4), REL + 'theme', 'theme/theme1.xml'],
        ['rId' + (slides.length + 5), REL + 'tableStyles', 'tableStyles.xml'],
      ]),
    },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml() },
    {
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: rels([
        ['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml'],
        ['rId2', REL + 'theme', '../theme/theme1.xml'],
      ]),
    },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layoutXml() },
    {
      name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      data: rels([['rId1', REL + 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    },
    { name: 'ppt/theme/theme1.xml', data: themeXml() },
    { name: 'ppt/presProps.xml', data: XML + `<p:presentationPr ${NS}/>` },
    {
      name: 'ppt/viewProps.xml',
      data: XML + `<p:viewPr ${NS}><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
    },
    {
      name: 'ppt/tableStyles.xml',
      data:
        XML +
        '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>',
    },
  ];
  slides.forEach((slide, i) => {
    entries.push({ name: 'ppt/slides/slide' + (i + 1) + '.xml', data: slide.xml() });
    entries.push({
      name: 'ppt/slides/_rels/slide' + (i + 1) + '.xml.rels',
      data: rels([
        ['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml'],
        ...slide.images.map(image => [image.rel, REL + 'image', '../media/' + image.media.name]),
      ]),
    });
  });
  for (const value of media.values())
    entries.push({ name: 'ppt/media/' + value.name, data: value.bytes });
  const bytes = writeZip(entries);
  if (bytes.length > WORKSHEET_PPTX_LIMITS.bytes) throw new WorksheetError(422, 'PPTX_FILE_LIMIT');
  const title =
    version.title
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 60) || '학습지';
  return {
    bytes,
    filename: title + '_슬라이드_v' + version.version + '.pptx',
    contentHash: version.hash,
    bytesSha256: sha(bytes),
    slideCount: slides.length,
  };
}
