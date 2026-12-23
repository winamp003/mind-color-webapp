// Student roster workbook (.xlsx) → roster entries (가입·승인 개편 v2 2단계). Pure and in memory:
// the file is read once on the server and never stored. Formulas are never evaluated and external
// links are never followed; a formula's cached value is used only when it is a plain number or
// text. Memo cells (C–J) decide the status only; their text is never returned or stored. A corrupt
// or unverifiable file stops with a code before anything is saved.
//
// Sheet layout (one class per sheet):
//   A1  "2026학년도 스마트기계과 1학년 1반 담임 : ○○○" (spaces may vary; the teacher is ignored)
//   3행 header: A = 번호, B = 성  명
//   4행~ data: A = number (a number or text), B = name, C–J = memos
// Reading a sheet stops at the first row whose number is missing, not a number or not larger than
// the previous one, or where B says 성명 again: older lists sometimes sit below.
import { createHash } from 'node:crypto';
import { ZipXmlError, createZipXmlReader } from './zip-xml.mjs';
import { composeStudentNumber, schoolClassFor, schoolClassesFor } from '../src/school-classes.js';
import { NAME_MAX, normalizeName } from '../src/school-roster.js';

export const ROSTER_IMPORT_LIMITS = Object.freeze({
  fileBytes: 1024 * 1024,
  archiveEntries: 256,
  expandedBytes: 16 * 1024 * 1024,
  xmlBytes: 4 * 1024 * 1024,
  expansionRatio: 200,
  sheets: 60,
  rowsPerSheet: 2000,
  cellsPerSheet: 40000,
});
export const SKIPPED_SHEET = '전체(성별)';
export const ROSTER_STATUSES = Object.freeze(['enrolled', 'left', 'check']);
// Status words of a memo. The last word written in the last memo decides.
const STATUS_WORDS = Object.freeze([
  ['전출', 'left'],
  ['자퇴', 'left'],
  ['전학', 'left'],
  ['퇴학', 'left'],
  ['제적', 'left'],
  ['전입', 'enrolled'],
  ['복학', 'enrolled'],
  ['휴학', 'check'],
  ['전과', 'check'],
]);

export class RosterImportError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = code => {
  throw new RosterImportError(code);
};
const { archive, xml } = createZipXmlReader(ROSTER_IMPORT_LIMITS);
const stable = value =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(key => [key, stable(value[key])]),
        )
      : value;
export const rosterHash = value =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');

// preserveOrder nodes: { tag: [children], ':@': { '@_attr': value } } and { '#text': value }.
const tagOf = node => Object.keys(node || {}).find(key => key !== ':@') || '';
const attr = (node, name) => {
  const value = node?.[':@']?.['@_' + name];
  return value === undefined ? undefined : String(value);
};
const children = node => (Array.isArray(node?.[tagOf(node)]) ? node[tagOf(node)] : []);
const named = (nodes, tag) => (Array.isArray(nodes) ? nodes : []).filter(n => tagOf(n) === tag);
const first = (nodes, tag) => named(nodes, tag)[0] || null;
const unescapeExcel = text =>
  text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => {
    const code = parseInt(hex, 16);
    return [9, 10, 13].includes(code) ? String.fromCharCode(code) : '';
  });
const ownText = node =>
  children(node)
    .map(part => (part['#text'] !== undefined ? String(part['#text']) : ''))
    .join('');
// The text of <si> or <is>: <t>, or the <t> of each rich-text run <r>. Phonetic runs are skipped.
function stringItem(node) {
  let text = '';
  for (const part of children(node)) {
    const tag = tagOf(part);
    if (tag === 't') text += ownText(part);
    else if (tag === 'r') for (const t of named(children(part), 't')) text += ownText(t);
  }
  return unescapeExcel(text);
}
const squash = value =>
  String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, '');

function partPath(base, target) {
  const parts = (target.startsWith('/') ? [] : base.split('/').filter(Boolean)).concat(
    target.split('/').filter(Boolean),
  );
  const out = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') {
      if (!out.length) fail('INVALID_WORKBOOK');
      out.pop();
    } else out.push(part);
  }
  return out.join('/');
}
const dirOf = path => path.split('/').slice(0, -1).join('/');
function relationships(zip, path) {
  const name = partPath(dirOf(path), '_rels/' + path.split('/').pop() + '.rels');
  if (!zip.entries.has(name)) return [];
  const root = first(xml(zip.read(name)).nodes, 'Relationships');
  return named(children(root), 'Relationship').map(node => ({
    id: attr(node, 'Id') || '',
    type: attr(node, 'Type') || '',
    target: attr(node, 'Target') || '',
    external: String(attr(node, 'TargetMode') || '').toLowerCase() === 'external',
  }));
}

// Column letters → number (A = 1). Only A–J matter here.
function columnOf(reference) {
  const letters = /^([A-Z]{1,3})\d+$/.exec(reference || '')?.[1];
  if (!letters) return 0;
  let value = 0;
  for (const letter of letters) value = value * 26 + (letter.charCodeAt(0) - 64);
  return value;
}
const EMPTY = Object.freeze({ kind: 'empty' });
const UNREADABLE = Object.freeze({ kind: 'unreadable' });
// One cell → { kind: 'empty' | 'number' | 'text' | 'unreadable', value }.
function cellValue(node, shared) {
  const type = attr(node, 't') || 'n';
  const parts = children(node);
  const formula = first(parts, 'f');
  const cached = first(parts, 'v');
  // An external reference in a formula ([1]Sheet!A1) is never trusted, cached or not.
  if (formula && /\[/.test(ownText(formula))) return UNREADABLE;
  let result;
  if (type === 'inlineStr') {
    const inline = first(parts, 'is');
    result = inline ? { kind: 'text', value: stringItem(inline) } : EMPTY;
  } else if (!cached) result = formula ? UNREADABLE : EMPTY;
  else {
    const raw = ownText(cached);
    if (type === 'n') {
      const value = Number(raw);
      result = raw.trim() && Number.isFinite(value) ? { kind: 'number', value } : UNREADABLE;
    } else if (type === 's') {
      const index = /^\d{1,7}$/.test(raw.trim()) ? Number(raw) : -1;
      result =
        index >= 0 && index < shared.length ? { kind: 'text', value: shared[index] } : UNREADABLE;
    } else if (type === 'str' || type === 'd') result = { kind: 'text', value: unescapeExcel(raw) };
    else result = UNREADABLE; // b (boolean), e (error) or anything unknown
  }
  if (result.kind === 'text' && !result.value.trim()) return EMPTY;
  return result;
}

// Rows of one worksheet as Map(row number → cells[1..10]); bounded.
function sheetRows(nodes, shared) {
  const worksheet = first(nodes, 'worksheet');
  const data = first(children(worksheet), 'sheetData');
  const rows = new Map();
  let previous = 0,
    cells = 0;
  const list = named(children(data), 'row');
  if (list.length > ROSTER_IMPORT_LIMITS.rowsPerSheet) fail('ROW_LIMIT');
  for (const row of list) {
    const declared = attr(row, 'r');
    const number = declared === undefined ? previous + 1 : Number(declared);
    if (!Number.isInteger(number) || number <= previous || number > 1048576)
      fail('INVALID_WORKBOOK');
    previous = number;
    const values = new Array(11).fill(EMPTY);
    let column = 0;
    for (const cell of named(children(row), 'c')) {
      if (++cells > ROSTER_IMPORT_LIMITS.cellsPerSheet) fail('ROW_LIMIT');
      const reference = attr(cell, 'r');
      const next = reference === undefined ? column + 1 : columnOf(reference);
      if (!next || next <= column) fail('INVALID_WORKBOOK');
      column = next;
      if (column <= 10) values[column] = cellValue(cell, shared);
    }
    rows.set(number, values);
  }
  return rows;
}

const TITLE = /^(\d{4})\s*학년도\s*(.+?)\s*([1-3])\s*학년\s*(\d{1,2})\s*반/;
// A1 title → the class in the school class table, or a reason it could not be found.
export function parseSheetTitle(text) {
  const clean = String(text ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  const match = TITLE.exec(clean);
  if (!match) return { reason: 'TITLE_NOT_FOUND' };
  const schoolYear = Number(match[1]),
    grade = Number(match[3]),
    section = Number(match[4]);
  if (schoolYear < 2000 || schoolYear > 2100 || section < 1) return { reason: 'TITLE_NOT_FOUND' };
  if (!schoolClassesFor(schoolYear, grade)) return { reason: 'NO_CLASS_TABLE', schoolYear, grade };
  const entry = schoolClassFor(schoolYear, grade, match[2], section);
  if (!entry) return { reason: 'CLASS_NOT_IN_TABLE', schoolYear, grade };
  return { schoolYear, grade, code: entry.code, label: entry.label };
}
// The last status word of a memo, or 'check' when no known word is in it.
export function memoStatus(text) {
  const value = String(text ?? '').normalize('NFC');
  let best = -1,
    status = 'check';
  for (const [word, result] of STATUS_WORDS) {
    const at = value.lastIndexOf(word);
    if (at > best) {
      best = at;
      status = result;
    }
  }
  return status;
}
function rowStatus(cells) {
  for (let column = 10; column >= 3; column--) {
    const cell = cells[column];
    if (cell.kind === 'empty') continue;
    return cell.kind === 'text' ? memoStatus(cell.value) : 'check';
  }
  return 'enrolled';
}
// "KIM ALEKSEI\n(김가상)" → both spellings for comparison. Each is at most 60 characters.
export function rosterNames(text) {
  const lines = String(text ?? '')
    .normalize('NFC')
    .split(/\r\n|\r|\n/)
    .map(line =>
      line
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\((.*)\)$/, '$1')
        .trim(),
    )
    .filter(Boolean);
  const names = [...new Set(lines.map(line => line.slice(0, NAME_MAX)))];
  const name = String(text ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX);
  const valid = lines.every(line => normalizeName(line) === line && line.length <= NAME_MAX);
  return { name, names, valid };
}
function parseNumber(cell) {
  if (cell.kind === 'number') return Number.isInteger(cell.value) ? cell.value : null;
  if (cell.kind === 'text' && /^\s*\d{1,3}\s*$/.test(cell.value)) return Number(cell.value);
  return null;
}

// One sheet → its class, entries and a report. Never returns memo text.
function readSheet(rows) {
  const title = rows.get(1)?.[1] || EMPTY;
  if (title.kind !== 'text') return { state: 'unreadable', reason: 'TITLE_NOT_FOUND' };
  const place = parseSheetTitle(title.value);
  if (place.reason) return { state: 'unreadable', ...place };
  const header = rows.get(3) || [];
  if (
    header[1]?.kind !== 'text' ||
    header[2]?.kind !== 'text' ||
    squash(header[1].value) !== '번호' ||
    squash(header[2].value) !== '성명'
  )
    return { state: 'unreadable', reason: 'HEADER_NOT_FOUND', ...place };
  const entries = [];
  let last = 0,
    skipped = 0,
    stop = 'END_OF_SHEET';
  const numbers = [...rows.keys()].filter(row => row >= 4).sort((a, b) => a - b);
  for (let row = 4, index = 0; index < numbers.length; row++, index++) {
    if (numbers[index] !== row) {
      stop = 'BLANK_ROW';
      break;
    }
    const cells = rows.get(row);
    const [number, name] = [cells[1], cells[2]];
    if (name.kind === 'text' && squash(name.value) === '성명') {
      stop = 'HEADER_REPEATED';
      break;
    }
    if (number.kind === 'unreadable' || name.kind === 'unreadable')
      return { state: 'unreadable', reason: 'CELL_UNREADABLE', ...place };
    const value = parseNumber(number);
    if (value === null) {
      stop = number.kind === 'empty' && name.kind === 'empty' ? 'BLANK_ROW' : 'NOT_A_NUMBER';
      break;
    }
    if (value <= last) {
      stop = 'NUMBER_NOT_INCREASING';
      break;
    }
    if (value > 99) {
      stop = 'NOT_A_NUMBER';
      break;
    }
    last = value;
    if (name.kind !== 'text') {
      if (name.kind === 'empty') {
        skipped++;
        continue;
      }
      return { state: 'unreadable', reason: 'CELL_UNREADABLE', ...place };
    }
    const { name: display, names, valid } = rosterNames(name.value);
    if (!names.length) {
      skipped++;
      continue;
    }
    const status = rowStatus(cells);
    entries.push({
      schoolYear: place.schoolYear,
      grade: place.grade,
      code: place.code,
      number: value,
      studentNumber: composeStudentNumber(place.grade, place.code, value),
      name: display,
      names,
      // A name that does not look like a name is kept, but someone should look at it.
      status: valid ? status : status === 'left' ? 'left' : 'check',
    });
  }
  return { state: 'read', ...place, entries, skipped, stop };
}

const countStatus = entries =>
  Object.fromEntries(
    ROSTER_STATUSES.map(status => [status, entries.filter(row => row.status === status).length]),
  );

// bytes: the uploaded workbook. Returns { entries, sheets, duplicates, sets, contentHash } where
// entries are only those of classes that can replace the stored roster: an empty sheet, a class
// found on two sheets or any duplicate student number keeps that class out.
export function parseRosterWorkbook(bytes) {
  try {
    const input = bytes instanceof Uint8Array ? bytes : null;
    if (!input || !input.length || input.length > ROSTER_IMPORT_LIMITS.fileBytes)
      fail('FILE_SIZE_LIMIT');
    if (input.length < 4 || Buffer.from(input.subarray(0, 4)).readUInt32LE() !== 0x04034b50)
      fail('FILE_SIGNATURE_MISMATCH');
    const zip = archive(input);
    for (const name of zip.entries.keys())
      if (/(?:^|\/)vbaProject\.bin$/i.test(name)) fail('ACTIVE_CONTENT');
    const types = xml(zip.read('[Content_Types].xml')).raw;
    if (
      !types.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml')
    )
      fail('NOT_XLSX');
    const office = relationships(zip, '').find(rel => /\/officeDocument$/.test(rel.type));
    if (!office || office.external) fail('INVALID_WORKBOOK');
    const workbookPath = partPath('', office.target);
    const workbook = first(xml(zip.read(workbookPath)).nodes, 'workbook');
    const rels = relationships(zip, workbookPath);
    const sharedRel = rels.find(rel => /\/sharedStrings$/.test(rel.type) && !rel.external);
    const shared = [];
    if (sharedRel) {
      const sst = first(
        xml(zip.read(partPath(dirOf(workbookPath), sharedRel.target))).nodes,
        'sst',
      );
      for (const item of named(children(sst), 'si')) shared.push(stringItem(item));
    }
    const sheetNodes = named(children(first(children(workbook), 'sheets')), 'sheet');
    if (sheetNodes.length > ROSTER_IMPORT_LIMITS.sheets) fail('SHEET_LIMIT');
    const sheets = [];
    sheetNodes.forEach((node, position) => {
      const name = String(attr(node, 'name') || '').slice(0, 31);
      const report = { index: position + 1, name };
      const rel = rels.find(item => item.id === attr(node, 'id'));
      if (squash(name) === SKIPPED_SHEET)
        return sheets.push({ ...report, state: 'skipped', reason: 'SUMMARY_SHEET' });
      if (['hidden', 'veryHidden'].includes(attr(node, 'state')))
        return sheets.push({ ...report, state: 'skipped', reason: 'HIDDEN_SHEET' });
      if (!rel || !/\/worksheet$/.test(rel.type))
        return sheets.push({ ...report, state: 'skipped', reason: 'NOT_A_WORKSHEET' });
      if (rel.external)
        return sheets.push({ ...report, state: 'unreadable', reason: 'EXTERNAL_SHEET' });
      const rows = sheetRows(
        xml(zip.read(partPath(dirOf(workbookPath), rel.target))).nodes,
        shared,
      );
      sheets.push({ ...report, ...readSheet(rows) });
    });
    // Group the classes read: two sheets for one class, an empty class or a duplicate number
    // keeps that class out of the save.
    const byClass = new Map();
    for (const sheet of sheets.filter(item => item.state === 'read')) {
      const key = sheet.schoolYear + '_' + sheet.grade + '_' + sheet.code;
      byClass.set(key, [...(byClass.get(key) || []), sheet]);
    }
    const numberCount = new Map();
    for (const sheet of sheets.filter(item => item.state === 'read'))
      for (const entry of sheet.entries) {
        const key = entry.schoolYear + '_' + entry.studentNumber;
        numberCount.set(key, (numberCount.get(key) || 0) + 1);
      }
    const duplicates = [...numberCount]
      .filter(([, count]) => count > 1)
      .map(([key, count]) => {
        const [schoolYear, studentNumber] = key.split('_');
        return { schoolYear: Number(schoolYear), studentNumber, count };
      })
      .sort(
        (a, b) => a.schoolYear - b.schoolYear || a.studentNumber.localeCompare(b.studentNumber),
      );
    const entries = [];
    for (const group of byClass.values())
      for (const sheet of group) {
        if (group.length > 1) sheet.excluded = 'DUPLICATE_CLASS';
        else if (!sheet.entries.length) sheet.excluded = 'EMPTY_SHEET';
        else if (
          sheet.entries.some(
            entry => numberCount.get(entry.schoolYear + '_' + entry.studentNumber) > 1,
          )
        )
          sheet.excluded = 'DUPLICATE_NUMBER';
        if (!sheet.excluded) entries.push(...sheet.entries);
      }
    entries.sort(
      (a, b) => a.schoolYear - b.schoolYear || a.studentNumber.localeCompare(b.studentNumber),
    );
    const sets = new Map();
    for (const entry of entries) {
      const key = entry.schoolYear + '_' + entry.grade;
      const set = sets.get(key) || { schoolYear: entry.schoolYear, grade: entry.grade, codes: [] };
      if (!set.codes.includes(entry.code)) set.codes.push(entry.code);
      sets.set(key, set);
    }
    const reports = sheets.map(({ entries: list, ...sheet }) => ({
      ...sheet,
      ...(list ? { count: list.length, statuses: countStatus(list) } : {}),
    }));
    return {
      entries,
      sheets: reports,
      duplicates,
      sets: [...sets.values()]
        .map(set => ({ ...set, codes: set.codes.sort((a, b) => a - b) }))
        .sort((a, b) => a.schoolYear - b.schoolYear || a.grade - b.grade),
      contentHash: rosterHash({
        entries,
        sheets: reports.map(({ name, ...rest }) => rest),
      }),
    };
  } catch (error) {
    if (error instanceof RosterImportError) throw error;
    if (error instanceof ZipXmlError) throw new RosterImportError(error.code);
    throw new RosterImportError('CORRUPT_FILE');
  }
}
