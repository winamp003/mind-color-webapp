// 학생 명렬 workbook reader (가입·승인 개편 v2 2단계, server/roster-import.mjs). The sample
// workbook tests/fixtures/roster-sample.xlsx is synthetic (scripts/make-roster-fixture.mjs); the
// variants below are built in memory from the same sheets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import {
  ROSTER_IMPORT_LIMITS,
  RosterImportError,
  memoStatus,
  parseRosterWorkbook,
  parseSheetTitle,
  rosterNames,
} from '../server/roster-import.mjs';
import { WORKSHEET_IMPORT_LIMITS } from '../server/worksheet-import.mjs';
import {
  buildRosterWorkbook,
  rosterSampleSheets,
  rosterSampleWorkbook,
  zipFiles,
} from '../scripts/make-roster-fixture.mjs';

const sample = readFileSync(new URL('./fixtures/roster-sample.xlsx', import.meta.url));
const code = (fn, expected) =>
  assert.throws(fn, error => error instanceof RosterImportError && error.code === expected);
const byNumber = (result, studentNumber) =>
  result.entries.find(entry => entry.studentNumber === studentNumber);
const sheetFor = (result, classCode) => result.sheets.find(sheet => sheet.code === classCode);

test('the committed sample workbook is the one the generator builds', () => {
  const fresh = parseRosterWorkbook(rosterSampleWorkbook());
  assert.equal(parseRosterWorkbook(sample).contentHash, fresh.contentHash);
});

test('the sample reads 14 classes of six students with the expected statuses', () => {
  const result = parseRosterWorkbook(sample);
  assert.equal(result.entries.length, 84);
  assert.deepEqual(result.sets, [
    { schoolYear: 2026, grade: 1, codes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] },
  ]);
  for (let classCode = 1; classCode <= 14; classCode++)
    assert.equal(result.entries.filter(entry => entry.code === classCode).length, 6, classCode);
  const counts = { enrolled: 0, left: 0, check: 0 };
  for (const entry of result.entries) counts[entry.status]++;
  assert.deepEqual(counts, { enrolled: 74, left: 7, check: 3 });
  assert.deepEqual(result.duplicates, []);
  // Every entry has exactly the stored shape.
  for (const entry of result.entries)
    assert.deepEqual(Object.keys(entry).sort(), [
      'code',
      'grade',
      'name',
      'names',
      'number',
      'schoolYear',
      'status',
      'studentNumber',
    ]);
});

test('the summary sheet is skipped and every A1 spelling finds its class', () => {
  const result = parseRosterWorkbook(sample);
  assert.deepEqual(result.sheets[0], {
    index: 1,
    name: '전체(성별)',
    state: 'skipped',
    reason: 'SUMMARY_SHEET',
  });
  assert.equal(result.sheets.filter(sheet => sheet.state === 'read').length, 14);
  // Extra spaces, no spaces, spaces inside 학년도/학년/반 and non-breaking spaces.
  for (const classCode of [2, 3, 4, 5]) assert.equal(sheetFor(result, classCode).count, 6);
  // 섬유패션디자인과 is 섬유디자인과 of the table.
  assert.equal(sheetFor(result, 12).label, '섬유패션디자인과 1반');
  assert.equal(byNumber(result, '11201').code, 12);
  assert.deepEqual(parseSheetTitle('2026학년도 스마트기계과 1학년 1반 담임 : 가상교사'), {
    schoolYear: 2026,
    grade: 1,
    code: 1,
    label: '스마트기계과 1반',
  });
  assert.equal(parseSheetTitle('2026 학년도  신재생에너지과  2 학년 1 반').code, 7);
  assert.equal(parseSheetTitle('2026학년도 섬유디자인과 3학년 1반').code, 11);
  assert.equal(parseSheetTitle('1학년 1반 명렬').reason, 'TITLE_NOT_FOUND');
  assert.equal(parseSheetTitle('2026학년도 없는학과 1학년 1반').reason, 'CLASS_NOT_IN_TABLE');
  assert.equal(parseSheetTitle('2030학년도 스마트기계과 1학년 1반').reason, 'NO_CLASS_TABLE');
});

test('text numbers, a blank name and older lists below a stop row', () => {
  const result = parseRosterWorkbook(sample);
  // Class 5 writes its numbers as text.
  assert.deepEqual(
    result.entries.filter(entry => entry.code === 5).map(entry => entry.studentNumber),
    ['10501', '10502', '10503', '10504', '10505', '10506'],
  );
  // Class 6: number 3 has no name and is skipped; the numbers go on to 7.
  assert.equal(sheetFor(result, 6).skipped, 1);
  assert.deepEqual(
    result.entries.filter(entry => entry.code === 6).map(entry => entry.number),
    [1, 2, 4, 5, 6, 7],
  );
  assert.equal(sheetFor(result, 7).stop, 'NUMBER_NOT_INCREASING');
  assert.equal(sheetFor(result, 8).stop, 'HEADER_REPEATED');
  assert.equal(sheetFor(result, 9).stop, 'BLANK_ROW');
  assert.equal(sheetFor(result, 1).stop, 'END_OF_SHEET');
  // The older lists never become entries.
  const names = result.entries.flatMap(entry => entry.names);
  for (const older of ['정예전', '정보전', '강예전', '조예전'])
    assert.equal(names.includes(older), false);
});

test('memo forms decide the status by the last memo and never leave the server', () => {
  const result = parseRosterWorkbook(sample);
  assert.deepEqual(
    result.entries.filter(entry => entry.code === 10).map(entry => entry.status),
    ['left', 'left', 'left', 'enrolled', 'left', 'check'],
  );
  assert.deepEqual(
    result.entries.filter(entry => entry.code === 11).map(entry => entry.status),
    ['enrolled', 'check', 'left', 'left', 'left', 'check'],
  );
  assert.deepEqual(sheetFor(result, 10).statuses, { enrolled: 1, left: 4, check: 1 });
  const text = JSON.stringify(result);
  for (const memo of ['8.10', '11.4', '4.30', '11.30', '5.26', '9.6', '휴학', '비고', '가상교사'])
    assert.equal(text.includes(memo), false, memo);
  assert.equal(memoStatus('전출8.10'), 'left');
  assert.equal(memoStatus('자퇴 11.4'), 'left');
  assert.equal(memoStatus('4.30 자퇴'), 'left');
  assert.equal(memoStatus('전입.11.30'), 'enrolled');
  assert.equal(memoStatus('전입 5.26 전출 9.6'), 'left');
  assert.equal(memoStatus('전출 3.2 복학 9.1'), 'enrolled');
  assert.equal(memoStatus('휴학'), 'check');
  assert.equal(memoStatus('전과'), 'check');
  assert.equal(memoStatus('모르는 말'), 'check');
});

test('foreign names keep both spellings and 동명이인 stay separate students', () => {
  const result = parseRosterWorkbook(sample);
  assert.deepEqual(byNumber(result, '11302'), {
    schoolYear: 2026,
    grade: 1,
    code: 13,
    number: 2,
    studentNumber: '11302',
    name: 'KIM ALEKSEI (김가상)',
    names: ['KIM ALEKSEI', '김가상'],
    status: 'enrolled',
  });
  // Rich-text runs and inline strings.
  assert.deepEqual(byNumber(result, '10203').names, ['이시험']);
  assert.deepEqual(byNumber(result, '11401').names, ['김가상']);
  assert.deepEqual(byNumber(result, '10101').names, ['김가상']);
  assert.deepEqual(rosterNames('KIM ALEKSEI\n(김가상)').names, ['KIM ALEKSEI', '김가상']);
  const long = rosterNames('가'.repeat(80));
  assert.equal(long.name.length, 60);
  assert.equal(long.names[0].length, 60);
  assert.equal(long.valid, false);
});

test('one class left out of the file reads 13 classes', () => {
  const sheets = rosterSampleSheets().filter(sheet => sheet.name !== '그래픽아트과1');
  const result = parseRosterWorkbook(buildRosterWorkbook(sheets));
  assert.equal(result.entries.length, 78);
  assert.equal(result.sets[0].codes.includes(13), false);
  assert.equal(result.sets[0].codes.length, 13);
});

test('the same file registered twice reads the same content hash', () => {
  assert.equal(
    parseRosterWorkbook(rosterSampleWorkbook()).contentHash,
    parseRosterWorkbook(rosterSampleWorkbook()).contentHash,
  );
  const changed = rosterSampleSheets();
  changed[1].rows[3][1] = '김바뀜';
  assert.notEqual(
    parseRosterWorkbook(buildRosterWorkbook(changed)).contentHash,
    parseRosterWorkbook(rosterSampleWorkbook()).contentHash,
  );
});

test('a class on two sheets, an empty sheet and an unknown title are kept out', () => {
  const sheets = rosterSampleSheets();
  sheets.push({ name: '스마트기계과1 사본', rows: sheets[1].rows.map(row => row && [...row]) });
  sheets.push({ name: '전자과 빈칸', rows: [[...sheets[7].rows[0]], null, ['번호', '성명']] });
  sheets.push({
    name: '모르는 반',
    rows: [['2026학년도 우주과 1학년 1반'], null, ['번호', '성명']],
  });
  sheets.push({ name: '다른 표', rows: [['명렬'], null, ['순', '이름']] });
  const result = parseRosterWorkbook(buildRosterWorkbook(sheets));
  const copies = result.sheets.filter(sheet => sheet.code === 1);
  assert.deepEqual(
    copies.map(sheet => sheet.excluded),
    ['DUPLICATE_CLASS', 'DUPLICATE_CLASS'],
  );
  assert.equal(result.duplicates.length, 6);
  assert.deepEqual(result.duplicates[0], { schoolYear: 2026, studentNumber: '10101', count: 2 });
  // Class 7 is on its own sheet and on an empty one: two sheets for one class.
  assert.equal(
    result.sheets.find(sheet => sheet.name === '전자과 빈칸').excluded,
    'DUPLICATE_CLASS',
  );
  assert.equal(
    result.sheets.find(sheet => sheet.name === '모르는 반').reason,
    'CLASS_NOT_IN_TABLE',
  );
  assert.equal(result.sheets.find(sheet => sheet.name === '다른 표').reason, 'TITLE_NOT_FOUND');
  assert.equal(
    result.entries.some(entry => entry.code === 1 || entry.code === 7),
    false,
  );
  assert.equal(result.entries.length, 72);

  const empty = rosterSampleSheets().slice(0, 2);
  empty[1].rows = empty[1].rows.slice(0, 3);
  const alone = parseRosterWorkbook(buildRosterWorkbook(empty));
  assert.equal(alone.sheets[1].excluded, 'EMPTY_SHEET');
  assert.equal(alone.entries.length, 0);

  const header = rosterSampleSheets().slice(0, 2);
  header[1].rows[2] = ['순', '이름'];
  assert.equal(
    parseRosterWorkbook(buildRosterWorkbook(header)).sheets[1].reason,
    'HEADER_NOT_FOUND',
  );
  const hidden = rosterSampleSheets().slice(0, 2);
  hidden[1].hidden = true;
  assert.equal(parseRosterWorkbook(buildRosterWorkbook(hidden)).sheets[1].reason, 'HIDDEN_SHEET');
});

test('formulas are never evaluated: only a plain cached value is used', () => {
  const sheets = rosterSampleSheets().slice(0, 3);
  // A formula number with a plain cached value is read; a memo formula with a cached text too.
  sheets[1].rows[3][0] = { formula: 'ROW()-3', cached: '1' };
  sheets[1].rows[4][2] = { formula: '"전출"&"9.1"', cached: '전출9.1', type: 'str' };
  // A formula name without a cached value makes its sheet unreadable.
  sheets[2].rows[4][1] = { formula: 'B4' };
  let result = parseRosterWorkbook(buildRosterWorkbook(sheets));
  assert.equal(byNumber(result, '10101').status, 'enrolled');
  assert.equal(byNumber(result, '10102').status, 'left');
  assert.equal(result.sheets[2].state, 'unreadable');
  assert.equal(result.sheets[2].reason, 'CELL_UNREADABLE');
  // An external reference is never trusted, even with a cached value; an error value neither.
  const external = rosterSampleSheets().slice(0, 2);
  external[1].rows[3][1] = { formula: '[1]명단!B4', cached: '김외부', type: 'str' };
  result = parseRosterWorkbook(buildRosterWorkbook(external));
  assert.equal(result.sheets[1].reason, 'CELL_UNREADABLE');
  const error = rosterSampleSheets().slice(0, 2);
  error[1].rows[3][0] = { raw: '<c r="A4" t="e"><v>#REF!</v></c>' };
  assert.equal(parseRosterWorkbook(buildRosterWorkbook(error)).sheets[1].reason, 'CELL_UNREADABLE');
  // An unreadable memo needs a look, but the student is still read.
  const memo = rosterSampleSheets().slice(0, 2);
  memo[1].rows[3][4] = { raw: '<c r="E4" t="e"><v>#N/A</v></c>' };
  assert.equal(byNumber(parseRosterWorkbook(buildRosterWorkbook(memo)), '10101').status, 'check');
});

test('corrupt, oversized, active and unsafe files stop with a code', () => {
  const good = rosterSampleWorkbook();
  code(() => parseRosterWorkbook(good.subarray(0, good.length - 30)), 'INVALID_ARCHIVE');
  const flipped = Buffer.from(good);
  flipped[200] ^= 0xff;
  assert.throws(
    () => parseRosterWorkbook(flipped),
    error =>
      error instanceof RosterImportError &&
      ['ARCHIVE_INTEGRITY', 'CORRUPT_FILE', 'INVALID_ARCHIVE', 'INVALID_XML'].includes(error.code),
  );
  code(() => parseRosterWorkbook(Buffer.from('이름,번호\n김가상,1')), 'FILE_SIGNATURE_MISMATCH');
  code(() => parseRosterWorkbook(new Uint8Array()), 'FILE_SIZE_LIMIT');
  code(
    () => parseRosterWorkbook(new Uint8Array(ROSTER_IMPORT_LIMITS.fileBytes + 1)),
    'FILE_SIZE_LIMIT',
  );
  // A zip bomb: a tiny member that claims to expand far beyond the ratio.
  const bomb = zipFiles([
    ['[Content_Types].xml', '<Types/>'],
    ['xl/worksheets/sheet1.xml', Buffer.alloc(3 * 1024 * 1024, 0x20)],
  ]);
  assert.ok(bomb.length < 64 * 1024);
  code(() => parseRosterWorkbook(bomb), 'ARCHIVE_EXPANSION_LIMIT');
  const sheets = rosterSampleSheets().slice(0, 2);
  code(
    () =>
      parseRosterWorkbook(
        buildRosterWorkbook(sheets, {
          contentType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
        }),
      ),
    'NOT_XLSX',
  );
  code(
    () =>
      parseRosterWorkbook(
        buildRosterWorkbook(sheets, { extraFiles: [['xl/vbaProject.bin', 'macro']] }),
      ),
    'ACTIVE_CONTENT',
  );
  const doctype = zipFiles([
    ['[Content_Types].xml', '<!DOCTYPE x [<!ENTITY a "b">]><Types/>'],
    ['xl/workbook.xml', '<workbook/>'],
  ]);
  code(() => parseRosterWorkbook(doctype), 'UNSAFE_XML');
  code(
    () =>
      parseRosterWorkbook(
        zipFiles([
          ['[Content_Types].xml', '<Types/>'],
          ['../evil.xml', '<x/>'],
        ]),
      ),
    'UNSAFE_ARCHIVE_PATH',
  );
  // The worksheet import keeps its own limits after sharing the ZIP checks.
  assert.deepEqual(
    { ...WORKSHEET_IMPORT_LIMITS },
    {
      fileBytes: 256 * 1024,
      archiveEntries: 128,
      expandedBytes: 4 * 1024 * 1024,
      xmlBytes: 1024 * 1024,
      pages: 12,
      textCharacters: 20000,
    },
  );
  assert.ok(deflateRawSync);
});
