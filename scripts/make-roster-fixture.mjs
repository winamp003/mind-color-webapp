// Builds the synthetic student roster workbook tests/fixtures/roster-sample.xlsx (가입·승인 개편 v2
// 2단계) with node:zlib only. Every name is a made-up 가상 이름; no real student appears anywhere.
// The workbook follows the school's layout (one class per sheet, A1 title, 3행 header, data from
// 4행, memos in C–J) and carries every exception the roster reader must handle:
//   - a "전체(성별)" summary sheet, which is never read
//   - A1 titles with irregular, missing and non-breaking spaces, and 섬유패션디자인과 for 섬유디자인과
//   - numbers written as text, a numbered row without a name, rich-text and inline names
//   - older lists below a stop row (number restarts, header repeated, blank row)
//   - every memo form ('전출8.10', '자퇴 11.4', '4.30 자퇴', '전입.11.30', 전입 → 전출, 휴학, …)
//   - a foreign name with a line break ("KIM ALEKSEI\n(김가상)") and 동명이인 in two classes
// Usage: node scripts/make-roster-fixture.mjs   (writes tests/fixtures/roster-sample.xlsx)
// Tests import buildRosterWorkbook() and rosterSampleSheets() to build variants in memory.
import { deflateRawSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const escapeXml = value =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
// files: [[name, string | Buffer], …] → a deterministic ZIP (deflate, fixed date).
export function zipFiles(files, { store = false } = {}) {
  const date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  let offset = 0;
  const local = [],
    central = [];
  for (const [name, value] of files) {
    const bytes = Buffer.from(value),
      label = Buffer.from(name),
      body = store ? bytes : deflateRawSync(bytes, { level: 9 }),
      header = Buffer.alloc(30),
      entry = Buffer.alloc(46),
      crc = crc32(bytes);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(store ? 0 : 8, 8);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(label.length, 26);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(store ? 0 : 8, 10);
    entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(bytes.length, 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(header, label, body);
    central.push(entry, label);
    offset += header.length + label.length + body.length;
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

// A cell: a plain value (number → number cell, string → shared string), or
// { inline: text } | { rich: [run, …] } | { formula, cached?, type? } | { raw: '<c …>' }.
const columns = 'ABCDEFGHIJ';
function workbookParts(sheets) {
  const shared = [],
    index = new Map();
  const sharedIndex = key => {
    if (!index.has(key)) {
      index.set(key, shared.length);
      shared.push(key);
    }
    return index.get(key);
  };
  const cellXml = (ref, value) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`;
    if (typeof value === 'string')
      return `<c r="${ref}" t="s"><v>${sharedIndex(JSON.stringify({ t: value }))}</v></c>`;
    if (value.inline !== undefined)
      return (
        `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">` +
        `${escapeXml(value.inline)}</t></is></c>`
      );
    if (value.rich)
      return `<c r="${ref}" t="s"><v>${sharedIndex(JSON.stringify({ r: value.rich }))}</v></c>`;
    if (value.formula !== undefined)
      return (
        `<c r="${ref}"${value.type ? ` t="${value.type}"` : ''}><f>${escapeXml(value.formula)}</f>` +
        `${value.cached !== undefined ? `<v>${escapeXml(value.cached)}</v>` : ''}</c>`
      );
    if (value.raw) return value.raw;
    return '';
  };
  const sheetXml = rows =>
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>' +
    rows
      .map((cells, position) =>
        cells === null
          ? ''
          : `<row r="${position + 1}">` +
            cells
              .map((value, column) => cellXml(columns[column] + (position + 1), value))
              .join('') +
            '</row>',
      )
      .join('') +
    '</sheetData></worksheet>';
  const sheetFiles = sheets.map((sheet, position) => [
    `xl/worksheets/sheet${position + 1}.xml`,
    sheetXml(sheet.rows),
  ]);
  const sst =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">` +
    shared
      .map(key => {
        const item = JSON.parse(key);
        return item.r
          ? '<si>' +
              item.r.map(run => `<r><t xml:space="preserve">${escapeXml(run)}</t></r>`).join('') +
              '<rPh sb="0" eb="1"><t>ガ</t></rPh></si>'
          : `<si><t xml:space="preserve">${escapeXml(item.t)}</t></si>`;
      })
      .join('') +
    '</sst>';
  return { sheetFiles, sst };
}

// sheets: [{ name, rows: [[A, B, C, …] | null, …], hidden? }]
export function buildRosterWorkbook(sheets, { extraFiles = [], contentType } = {}) {
  const { sheetFiles, sst } = workbookParts(sheets);
  const types =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${
      contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
    }"/>` +
    sheetFiles
      .map(
        ([name]) =>
          `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '</Types>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets
      .map(
        (sheet, position) =>
          `<sheet name="${escapeXml(sheet.name)}" sheetId="${position + 1}"` +
          `${sheet.hidden ? ' state="hidden"' : ''} r:id="rId${position + 1}"/>`,
      )
      .join('') +
    '</sheets></workbook>';
  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetFiles
      .map(
        ([name], position) =>
          `<Relationship Id="rId${position + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${name.slice(3)}"/>`,
      )
      .join('') +
    `<Relationship Id="rId${sheetFiles.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    '</Relationships>';
  return zipFiles([
    ['[Content_Types].xml', types],
    ['_rels/.rels', rootRels],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', workbookRels],
    ['xl/sharedStrings.xml', sst],
    ...sheetFiles,
    ...extraFiles,
  ]);
}

const header = ['번호', '성  명', '비고'];
// 1학년 classes of the 2026 table (code order) with six 가상 이름 each.
const CLASS_NAMES = [
  ['스마트기계과', 1, '2026학년도 스마트기계과 1학년 1반 담임 : 가상교사'],
  ['스마트용접설비과', 1, '2026학년도   스마트용접설비과  1학년   1반  담임:가상교사'],
  ['미래자동차과', 1, '2026 학년도 미래자동차과 1 학년 1 반 담임 : 가상교사'],
  ['미래자동차과', 2, '2026학년도미래자동차과1학년2반담임:가상교사'],
  ['스마트자동화과', 1, '2026학년도\u00a0스마트자동화과\u00a01학년\u00a01반 담임 : 가상교사'],
  ['친환경에너지전기과', 1, '2026학년도 친환경에너지전기과 1학년 1반 담임 : 가상교사'],
  ['전자과', 1, '2026학년도 전자과 1학년 1반 담임 : 가상교사'],
  ['신재생에너지과', 1, '2026학년도 신재생에너지과 1학년 1반 담임 : 가상교사'],
  ['토목건축과', 1, '2026학년도 토목건축과 1학년 1반 담임 : 가상교사'],
  ['토목건축과', 2, '2026학년도 토목건축과 1학년 2반 담임 : 가상교사'],
  ['바이오화공과', 1, '2026학년도 바이오화공과 1학년 1반 담임 : 가상교사'],
  ['섬유패션디자인과', 1, '2026학년도 섬유패션디자인과 1학년 1반 담임 : 가상교사'],
  ['그래픽아트과', 1, '2026학년도 그래픽아트과 1학년 1반 담임 : 가상교사'],
  ['신소재세라믹과', 1, '2026학년도 신소재세라믹과 1학년 1반 담임 : 가상교사'],
];
const FAMILY = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신'];
const GIVEN = ['가상', '예시', '보기', '시험', '모의', '연습'];
const synthetic = (code, number) => FAMILY[code - 1] + GIVEN[number - 1];

// The sample workbook's sheets. Expected results are written in tests/roster-import.test.js.
export function rosterSampleSheets() {
  const sheets = [
    {
      name: '전체(성별)',
      rows: [['2026학년도 1학년 전체 (성별)'], null, ['학급', '남', '여'], ['1반', 3, 3]],
    },
  ];
  CLASS_NAMES.forEach(([department, section, title], position) => {
    const code = position + 1;
    const rows = [[title], null, header];
    const people = [1, 2, 3, 4, 5, 6].map(number => [number, synthetic(code, number)]);
    // 동명이인: class 1 has 김가상, class 14 gets another 김가상 below.
    if (code === 5) for (const row of people) row[0] = String(row[0]); // numbers written as text
    if (code === 13) people[1][1] = 'KIM ALEKSEI\n(김가상)'; // foreign name with a line break
    if (code === 14) people[0][1] = { inline: '김가상' }; // 동명이인 of class 1, inline string
    if (code === 2) people[2][1] = { rich: ['이', '시험'] }; // rich-text runs
    for (const [number, name] of people) rows.push([number, name]);
    if (code === 6) {
      // A numbered row with no name sits between 3 and 4: skipped, the numbers go on.
      rows.splice(5, 0, [3, '']);
      for (let index = 6; index < rows.length; index++) rows[index][0] += 1;
    }
    if (code === 7) rows.push([1, '정예전'], [2, '정보전']); // older list: number restarts
    if (code === 8) rows.push(['번호', '성 명'], [1, '강예전']); // header repeated
    if (code === 9) rows.push(null, [1, '조예전']); // blank row, then an older list
    if (code === 10) {
      // Memo forms: the last memo decides, the last word in it wins.
      rows[3][2] = '전출8.10';
      rows[4][2] = '자퇴 11.4';
      rows[5][2] = '4.30 자퇴';
      rows[6][2] = '전입.11.30';
      rows[7][2] = '전입 5.26';
      rows[7][3] = '전출 9.6';
      rows[8][5] = '휴학';
    }
    if (code === 11) {
      rows[3][2] = '복학';
      rows[4][2] = '전과';
      rows[5][9] = '전학';
      rows[6][2] = '퇴학';
      rows[7][2] = '전입 3.2';
      rows[7][4] = '제적';
      rows[8][2] = '비고 확인';
    }
    sheets.push({ name: department + section, rows });
  });
  return sheets;
}

export const rosterSampleWorkbook = () => buildRosterWorkbook(rosterSampleSheets());

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const target = fileURLToPath(new URL('../tests/fixtures/roster-sample.xlsx', import.meta.url));
  writeFileSync(target, rosterSampleWorkbook());
}
