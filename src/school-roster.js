// Shared by the browser and the server (docs/ROLES_AND_FIRST_LOGIN_20261220.md). Self-reported
// school details from the first login (추가 기능 4), teacher duties (추가 기능 5) and the paper
// consent items (D1–D4). None of this is authority: roles stay Custom Claims, memberships stay
// server-written, and these values are request data, roster data or admin-recorded consent only.
import { consentTerm } from './consent-policy.js';
import { hasSchoolClassTable, schoolClassByCode, composeStudentNumber } from './school-classes.js';

// Sections offered by the old teacher class picker (before the school class table, 2026-12-23).
export const MAX_SECTIONS = 15;
// Names: Korean or a foreign name in Latin letters, commas and brackets allowed (가입 개편 v2).
export const NAME_MAX = 60;
export const SCHOOL_GRADES = Object.freeze([1, 2, 3]);
// High school 1·2·3학년 are stored as class grades 10·11·12 (src/class-grades.js, AGENTS.md §1).
export const toClassGrade = grade => grade + 9;
export const MAX_SUBJECT_CLASSES = 30;
export const MAX_SUBJECTS = 5;
export const TEMP_ADMIN_MAX_DEFAULT = 6;

const KST = 9 * 3600000;
export const schoolYearOf = (ms = Date.now()) => consentTerm(ms).schoolYear;
export const kstDateKey = (ms = Date.now()) => new Date(ms + KST).toISOString().slice(0, 10);
export function validDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
const dayNumber = key => Date.parse(key + 'T00:00:00Z') / 86400000;

// 5 digits: grade (1–3), class (01–99), number (01–99). 20312 → 2학년 3반 12번.
export function parseStudentNumber(value) {
  const text = String(value ?? '').trim();
  if (!/^[1-3]\d{4}$/.test(text)) return null;
  const grade = Number(text[0]),
    section = Number(text.slice(1, 3)),
    number = Number(text.slice(3));
  if (section < 1 || number < 1) return null;
  return { grade, section, number };
}
export const studentNumberLabel = item =>
  item ? item.grade + '학년 ' + item.section + '반 ' + item.number + '번' : '';
// "1학년 신재생에너지과 1반 5번" from the school class table of that school year. Without a table,
// or for a code the table does not have, the plain number label is used instead.
export function studentClassLabel(item, ms = Date.now()) {
  if (!item) return '';
  const entry = schoolClassByCode(item.schoolYear || schoolYearOf(ms), item.grade, item.section);
  return entry
    ? item.grade + '학년 ' + entry.label + (item.number ? ' ' + item.number + '번' : '')
    : studentNumberLabel(item);
}
export function entryYearRange(ms = Date.now()) {
  const year = schoolYearOf(ms);
  return { min: year - 4, max: year };
}
export function validEntryYear(value, ms = Date.now()) {
  const { min, max } = entryYearRange(ms);
  return Number.isInteger(value) && value >= min && value <= max;
}
// A mismatch is only a hint for the student and the administrator (repeaters, transfers).
export const entryYearMismatch = (profile, ms = Date.now()) =>
  Boolean(profile) && schoolYearOf(ms) - profile.entryYear + 1 !== profile.grade;

const clean = value =>
  typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
export function normalizeName(value) {
  const text = clean(value);
  return text.length >= 1 &&
    text.length <= NAME_MAX &&
    /^[\p{L}\p{M}][\p{L}\p{M} ·.,'()-]*$/u.test(text)
    ? text
    : null;
}
export function normalizeSubject(value) {
  const text = clean(value);
  return text.length >= 1 &&
    text.length <= 20 &&
    /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ·()+&-]*$/u.test(text)
    ? text
    : null;
}
const sectionNumber = value => {
  const number = typeof value === 'string' && /^\d{1,2}$/.test(value) ? Number(value) : value;
  return Number.isInteger(number) && number >= 1 && number <= 99 ? number : null;
};
const grade = value => (SCHOOL_GRADES.includes(value) ? value : null);
const plain = (value, keys) =>
  Boolean(value) &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key));

// A class code must exist in the school class table of that school year. Without a table there
// is no class to choose (never an earlier year's table).
const tableSlot = (slot, year) =>
  Boolean(slot) &&
  hasSchoolClassTable(year) &&
  Boolean(schoolClassByCode(year, slot.grade, slot.section));
const whole = value =>
  typeof value === 'string' && /^\d{1,2}$/.test(value) ? Number(value) : value;

// Students send 학년, 학급 코드 (section: the class picked from the table) and 출석번호 with their
// name. The server derives the student number and the entry year (학년도 − 학년 + 1); only an
// administrator may set another entry year (repeaters, transfers: options.admin). An older tab may
// still send {entryYear, studentNumber, name}: its entry year is ignored and derived the same way.
export function studentProfile(input, ms = Date.now(), options = {}) {
  const year = schoolYearOf(ms);
  let slot, name, entryYear;
  if (plain(input, ['entryYear', 'studentNumber', 'name']) && 'studentNumber' in input) {
    slot = parseStudentNumber(input.studentNumber);
    name = normalizeName(input.name);
  } else {
    const keys = ['grade', 'section', 'number', 'name', ...(options.admin ? ['entryYear'] : [])];
    if (!plain(input, keys)) return null;
    const number = whole(input.number);
    slot =
      grade(input.grade) && sectionNumber(input.section) && sectionNumber(number)
        ? { grade: input.grade, section: sectionNumber(input.section), number }
        : null;
    name = normalizeName(input.name);
    if (options.admin && input.entryYear !== undefined) entryYear = input.entryYear;
  }
  if (!slot || !name || !tableSlot(slot, year)) return null;
  const derived = year - slot.grade + 1;
  if (entryYear === undefined) entryYear = derived;
  if (!validEntryYear(entryYear, ms)) return null;
  return {
    schoolYear: year,
    entryYear,
    ...(entryYear !== derived ? { entryYearEdited: true } : {}),
    studentNumber: composeStudentNumber(slot.grade, slot.section, slot.number),
    grade: slot.grade,
    section: slot.section,
    number: slot.number,
    name,
  };
}
const classSlot = (item, year) => {
  if (!plain(item, ['grade', 'section']) || !grade(item.grade) || !sectionNumber(item.section))
    return null;
  const slot = { grade: item.grade, section: sectionNumber(item.section) };
  return tableSlot(slot, year) ? slot : null;
};
const slotOrder = (a, b) => a.grade - b.grade || a.section - b.section;
const subjectKey = name => name.toLocaleLowerCase('ko-KR').replace(/\s+/g, '');
// One subject: a name and its own classes (1–30, no repeats). Subjects never share a class list.
function subjectEntry(input, year) {
  if (!plain(input, ['name', 'classes']) || !Array.isArray(input.classes)) return null;
  const title = normalizeSubject(input.name),
    classes = input.classes.map(item => classSlot(item, year));
  const keys = new Set(classes.map(item => item && item.grade * 100 + item.section));
  if (
    !title ||
    !classes.length ||
    classes.length > MAX_SUBJECT_CLASSES ||
    classes.some(item => !item) ||
    keys.size !== classes.length
  )
    return null;
  return { name: title, classes: classes.sort(slotOrder) };
}
// Teachers: 담임교사 picks one homeroom class (homeroom), 비담임교사 sends null. Both may add up to
// MAX_SUBJECTS subjects, each with its own classes; none at all ("수업 학급 없음") is an empty list,
// never an empty subject. An older tab's single `subject` is read as a list of one.
export function teacherProfile(input, ms = Date.now()) {
  const legacy = plain(input, ['name', 'homeroom', 'subject']) && !('subjects' in (input || {}));
  if (!legacy && !plain(input, ['name', 'homeroom', 'subjects'])) return null;
  const year = schoolYearOf(ms);
  const name = normalizeName(input.name);
  if (!name) return null;
  let homeroom = null;
  if (input.homeroom !== undefined && input.homeroom !== null) {
    homeroom = classSlot(input.homeroom, year);
    if (!homeroom) return null;
  }
  const list = legacy
    ? input.subject === undefined || input.subject === null
      ? []
      : [input.subject]
    : input.subjects === undefined
      ? []
      : input.subjects;
  if (!Array.isArray(list) || list.length > MAX_SUBJECTS) return null;
  const subjects = list.map(item => subjectEntry(item, year));
  if (subjects.some(item => !item)) return null;
  if (new Set(subjects.map(item => subjectKey(item.name))).size !== subjects.length) return null;
  return { schoolYear: year, name, homeroom, subjects };
}
// A stored teacher profile from before 2026-12-23 kept one `subject`; read both shapes the same.
export const teacherSubjects = profile =>
  Array.isArray(profile?.subjects) ? profile.subjects : profile?.subject ? [profile.subject] : [];
export function requestProfile(kind, input, ms = Date.now(), options = {}) {
  if (kind === 'student-role') return studentProfile(input, ms, options);
  if (kind === 'teacher-role') return teacherProfile(input, ms);
  return null;
}
export const profileKind = profile =>
  profile && 'studentNumber' in profile ? 'student-role' : 'teacher-role';

// Class matching for suggestions only. Legacy grades 1–9 stay unconverted (school type unknown),
// so they are never suggested automatically; the administrator can still pick them by hand.
export function sectionKey(value) {
  const text = String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, '')
    .replace(/반$/, '');
  return /^\d{1,3}$/.test(text) ? String(Number(text)) : text.toLocaleLowerCase('ko-KR');
}
// A class document fits a slot when it is active, has the same class grade (1·2·3 → 10·11·12)
// and the same class code as its section ("08", "8", "8반" all read as 8).
export const classFits = (item, slot) =>
  Boolean(item && slot) &&
  (item.status ?? 'active') === 'active' &&
  item.grade === toClassGrade(slot.grade) &&
  sectionKey(item.section) === String(slot.section);
// Suggest a class only when exactly one active class of this school year fits and the code is in
// that year's school class table. A fitting class without a year is not suggested: the
// administrator confirms the connection (status 'confirm' with its candidates).
//   matched · ambiguous · confirm · missing · no-table (this school year has no class table)
export function findClass(classes, slot, ms = Date.now()) {
  if (!slot) return { classId: '', status: 'missing' };
  const year = schoolYearOf(ms);
  if (!hasSchoolClassTable(year)) return { classId: '', status: 'no-table' };
  if (!schoolClassByCode(year, slot.grade, slot.section)) return { classId: '', status: 'missing' };
  const fits = (classes || []).filter(item => classFits(item, slot));
  const exact = fits.filter(item => item.year === year);
  if (exact.length === 1) return { classId: exact[0].id, status: 'matched' };
  if (exact.length > 1) return { classId: '', status: 'ambiguous' };
  const loose = fits.filter(item => !item.year);
  return loose.length
    ? { classId: '', status: 'confirm', candidates: loose.map(item => item.id) }
    : { classId: '', status: 'missing' };
}
// A request made in an earlier school year names last year's grade: the administrator re-checks.
const staleYear = (profile, ms) =>
  Boolean(profile?.schoolYear) && profile.schoolYear !== schoolYearOf(ms);
export function suggestPlacement(kind, profile, classes, ms = Date.now()) {
  if (!profile) return null;
  if (kind === 'student-role')
    return {
      ...findClass(classes, profile, ms),
      warning: staleYear(profile, ms)
        ? 'school-year'
        : entryYearMismatch(profile, ms)
          ? 'entry-year'
          : '',
    };
  const homeroom = profile.homeroom
    ? findClass(classes, profile.homeroom, ms)
    : { classId: '', status: 'none' };
  const subjects = teacherSubjects(profile).map(subject => {
    const found = subject.classes.map(slot => findClass(classes, slot, ms));
    return {
      name: subject.name,
      classIds: found.filter(item => item.classId).map(item => item.classId),
      missing: found.filter(item => !item.classId).length,
    };
  });
  return {
    ...homeroom,
    subjects,
    subjectClassIds: [...new Set(subjects.flatMap(item => item.classIds))],
    subjectMissing: subjects.reduce((sum, item) => sum + item.missing, 0),
    warning: staleYear(profile, ms) ? 'school-year' : '',
  };
}

// Paper consent registry (D1–D4).
export const PAPER_ITEMS = Object.freeze([
  ['homeroomRead', '담임 열람', '담임 선생님이 비공개 기록까지 볼 수 있어요.'],
  ['subjectEmotion', '교과담임 감정 열람', '수업 선생님이 학생이 고른 감정만 볼 수 있어요.'],
  ['aiEvaluation', 'AI 평가 활용', '우수작 추천에 이름 없이 글을 AI에 보낼 수 있어요.'],
  ['emotionWorksheet', '감정 학습지 활용', '고른 감정으로 학습지의 말투와 활동을 정해요.'],
]);
export const PAPER_KEYS = Object.freeze(PAPER_ITEMS.map(([key]) => key));
// Items that existed for a while and were removed. A stored or resent value is accepted and
// dropped, never used: 우수작 심사 열람 (excellenceReview) was removed by decision D5 (2026-12-20).
export const RETIRED_PAPER_KEYS = Object.freeze(['excellenceReview']);
export function paperItems(input) {
  if (
    !plain(input, [...PAPER_KEYS, ...RETIRED_PAPER_KEYS]) ||
    PAPER_KEYS.some(key => typeof input[key] !== 'boolean')
  )
    return null;
  return Object.fromEntries(PAPER_KEYS.map(key => [key, input[key]]));
}
// A registry entry counts only for the current school year (March–February, Korea time).
export function paperConsentActive(entry, item, ms = Date.now()) {
  return Boolean(
    entry &&
    PAPER_KEYS.includes(item) &&
    entry.schoolYear === schoolYearOf(ms) &&
    validDateKey(entry.receivedOn) &&
    entry.receivedOn <= kstDateKey(ms) &&
    entry.items?.[item] === true,
  );
}

// Decision D5 (2026-12-20, docs/ROADMAP_7_10_20261219.md): during the appointed period a
// temporary administrator reads every active student (records, private ones included, 마음
// 돌아보기 and homeroom comments) without a paper consent item, and every student appears by name
// in the excellence rankings. Kept as one explicit switch: false closes both paths (nobody opens).
// Sending writing to AI still needs 'AI 평가 활용' (aiEvaluation) whatever this says.
export const TEMP_ADMIN_SEES_ALL_STUDENTS = true;
// Temporary administrator period, inclusive dates in Korea time.
export function validTempPeriod(period, ms = Date.now()) {
  return Boolean(
    plain(period, ['startsOn', 'endsOn']) &&
    validDateKey(period.startsOn) &&
    validDateKey(period.endsOn) &&
    period.startsOn <= period.endsOn &&
    period.endsOn >= kstDateKey(ms) &&
    dayNumber(period.endsOn) - dayNumber(period.startsOn) <= 366,
  );
}
export function tempAdminActive(period, ms = Date.now()) {
  const today = kstDateKey(ms);
  return Boolean(period && period.startsOn <= today && today <= period.endsOn);
}
// Appointments that still count toward the school's limit: running now or starting later.
export const tempAdminCounts = (period, ms = Date.now()) =>
  Boolean(period && period.endsOn >= kstDateKey(ms));
export function monthRange(month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, value] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return { from: month + '-01', to: month + '-' + String(last).padStart(2, '0') };
}
export function recentRange(days, ms = Date.now()) {
  return { from: kstDateKey(ms - (days - 1) * 86400000), to: kstDateKey(ms) };
}

// What a teacher duty may read of one student (docs/ROLES_AND_FIRST_LOGIN_20261220.md §6): this
// school year only (March–February, Korea time) and, for a class duty, nothing from before the
// student became an active member of that class. memberSince is the active membership's updatedAt
// in ms (written when the student was placed in the class); old data without it falls back to the
// school year start. A later value only narrows the scope, never widens it.
// since: the earliest creation time; yearFrom/from/to: inclusive date keys in Korea time.
export function readWindow({ memberSince = null, ms = Date.now() } = {}) {
  const { starts, ends } = consentTerm(ms);
  const since =
    Number.isSafeInteger(memberSince) && memberSince > starts ? Math.min(memberSince, ms) : starts;
  return { since, yearFrom: kstDateKey(starts), from: kstDateKey(since), to: kstDateKey(ends - 1) };
}
// The part of a date range inside the scope, or null when nothing is left.
export function clampRange(range, scope) {
  if (!range || !scope) return null;
  const from = range.from > scope.from ? range.from : scope.from;
  const to = range.to < scope.to ? range.to : scope.to;
  return from <= to ? { from, to } : null;
}
// A record is readable when its date is inside the scope and it was not created before the
// student joined (a record without a known creation time is judged by its date alone).
export function recordInWindow(record, scope) {
  return Boolean(
    record &&
    scope &&
    validDateKey(record.date) &&
    record.date >= scope.from &&
    record.date <= scope.to &&
    (typeof record.createdAt !== 'number' || record.createdAt >= scope.since),
  );
}
// The dates a 마음 돌아보기 note covers: week_YYYY-MM-DD (seven days) or month_YYYY-MM.
export function notePeriod(note) {
  if (note?.period === 'month') return monthRange(note.periodKey);
  if (note?.period !== 'week' || !validDateKey(note.periodKey)) return null;
  const end = new Date(Date.parse(note.periodKey + 'T00:00:00Z') + 6 * 86400000);
  return { from: note.periodKey, to: end.toISOString().slice(0, 10) };
}
// A note is readable when its whole period lies in this school year, the period reaches the
// scope, and it was not created before the student joined.
export function noteInWindow(note, scope) {
  const period = notePeriod(note);
  return Boolean(
    period &&
    scope &&
    period.from >= scope.yearFrom &&
    period.to <= scope.to &&
    period.to >= scope.from &&
    (typeof note.createdAt !== 'number' || note.createdAt >= scope.since),
  );
}
// The months a teacher may page through for one student: the scope's first month up to now.
export function windowMonths(scope, ms = Date.now()) {
  const now = kstDateKey(ms).slice(0, 7);
  const last = scope.to.slice(0, 7);
  return { first: scope.from.slice(0, 7), last: last < now ? last : now };
}

// Appended for the request server (가입·승인 개편 v2, 1단계): the same subject name test the
// teacher profile uses (case and spaces ignored), so an approval matches its subjects by name.
export { subjectKey };

// 가입·승인 개편 v2, 4단계: an approved teacher asks to add or remove teaching classes
// (classRequests kind 'subject-update'). Shared by the request server and the teacher's screen.
// Per subject (matched by subjectKey) the classes to add and the classes to remove; a subject that
// is not recorded yet is added with its classes. At most SUBJECT_CHANGE_MAX subjects per request.
export const SUBJECT_CHANGE_MAX = MAX_SUBJECTS + 5;
const classIdOk = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\\\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
// The change list as sent, checked and put in one order, or null: every subject named once, each
// with up to MAX_SUBJECT_CLASSES classes to add and to remove, at least one of them, no class twice.
export function subjectChanges(input) {
  if (!Array.isArray(input) || !input.length || input.length > SUBJECT_CHANGE_MAX) return null;
  const out = [];
  for (const item of input) {
    if (!plain(item, ['subject', 'add', 'remove'])) return null;
    const { add, remove } = item;
    if (!Array.isArray(add) || !Array.isArray(remove)) return null;
    const subject = normalizeSubject(item.subject);
    if (
      !subject ||
      add.length > MAX_SUBJECT_CLASSES ||
      remove.length > MAX_SUBJECT_CLASSES ||
      (!add.length && !remove.length) ||
      [...add, ...remove].some(id => !classIdOk(id)) ||
      new Set([...add, ...remove]).size !== add.length + remove.length
    )
      return null;
    out.push({ subject, add: [...add].sort(), remove: [...remove].sort() });
  }
  if (new Set(out.map(item => subjectKey(item.subject))).size !== out.length) return null;
  return out.sort((a, b) => a.subject.localeCompare(b.subject, 'ko'));
}
// Stored subject duties (staffAssignments.subjects: [{subject, classIds}]) in one order, without
// empty subjects or repeated classes.
export function dutySubjectList(subjects) {
  return (Array.isArray(subjects) ? subjects : [])
    .map(item => ({
      subject: typeof item?.subject === 'string' ? item.subject : '',
      classIds: Array.isArray(item?.classIds)
        ? [...new Set(item.classIds.filter(id => typeof id === 'string' && id))].sort()
        : [],
    }))
    .filter(item => item.subject && item.classIds.length)
    .sort((a, b) => a.subject.localeCompare(b.subject, 'ko'));
}
// The duties after a change list, never a replacement of the whole list:
//   subjects  the new subject duties (a subject left without classes is gone)
//   added     [{subject, classId, already}]  already: the class was in that subject before
//   removed   [{subject, classId, already, keeps}]  already: it was not; keeps: another subject
//             still teaches that class, so subject access to it stays
//   lost      class ids no subject teaches any more (their subject access ends)
//   gained    class ids no subject taught before
//   code      '' or SUBJECT_LIMIT, SUBJECT_CLASS_LIMIT, NO_CHANGE
export function applySubjectChanges(current, changes) {
  const before = dutySubjectList(current);
  const list = before.map(item => ({ subject: item.subject, classIds: [...item.classIds] }));
  const added = [],
    removed = [];
  for (const change of changes) {
    let entry = list.find(item => subjectKey(item.subject) === subjectKey(change.subject));
    if (!entry) {
      entry = { subject: change.subject, classIds: [] };
      list.push(entry);
    }
    for (const classId of change.add) {
      const already = entry.classIds.includes(classId);
      if (!already) entry.classIds.push(classId);
      added.push({ subject: entry.subject, classId, already });
    }
    for (const classId of change.remove) {
      const already = !entry.classIds.includes(classId);
      if (!already) entry.classIds = entry.classIds.filter(id => id !== classId);
      removed.push({ subject: entry.subject, classId, already });
    }
  }
  const subjects = dutySubjectList(list);
  const beforeIds = new Set(before.flatMap(item => item.classIds)),
    afterIds = new Set(subjects.flatMap(item => item.classIds));
  for (const item of removed) item.keeps = afterIds.has(item.classId);
  const same =
    JSON.stringify(before.map(item => [subjectKey(item.subject), item.classIds])) ===
    JSON.stringify(subjects.map(item => [subjectKey(item.subject), item.classIds]));
  return {
    subjects,
    added,
    removed,
    lost: [...beforeIds].filter(id => !afterIds.has(id)).sort(),
    gained: [...afterIds].filter(id => !beforeIds.has(id)).sort(),
    code:
      subjects.length > MAX_SUBJECTS
        ? 'SUBJECT_LIMIT'
        : subjects.some(item => item.classIds.length > MAX_SUBJECT_CLASSES)
          ? 'SUBJECT_CLASS_LIMIT'
          : same
            ? 'NO_CHANGE'
            : '',
  };
}
