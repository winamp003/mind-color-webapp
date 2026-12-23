// Shared by the browser and the server (docs/ROLES_AND_FIRST_LOGIN_20261220.md). Self-reported
// school details from the first login (추가 기능 4), teacher duties (추가 기능 5) and the paper
// consent items (D1–D4). None of this is authority: roles stay Custom Claims, memberships stay
// server-written, and these values are request data, roster data or admin-recorded consent only.
import { consentTerm } from './consent-policy.js';

// Sections offered in the teacher's class picker. Students type theirs in the 5-digit number.
export const MAX_SECTIONS = 15;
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
  return text.length >= 1 && text.length <= 20 && /^[\p{L}\p{M}][\p{L}\p{M} ·.'-]*$/u.test(text)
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

export function studentProfile(input, ms = Date.now()) {
  if (!plain(input, ['entryYear', 'studentNumber', 'name'])) return null;
  const parsed = parseStudentNumber(input.studentNumber),
    name = normalizeName(input.name);
  if (!parsed || !name || !validEntryYear(input.entryYear, ms)) return null;
  return {
    entryYear: input.entryYear,
    studentNumber: String(input.studentNumber),
    ...parsed,
    name,
  };
}
const classSlot = item =>
  plain(item, ['grade', 'section']) && grade(item.grade) && sectionNumber(item.section)
    ? { grade: item.grade, section: sectionNumber(item.section) }
    : null;
export function teacherProfile(input) {
  if (!plain(input, ['name', 'homeroom', 'subject'])) return null;
  const name = normalizeName(input.name);
  if (!name) return null;
  let homeroom = null,
    subject = null;
  if (input.homeroom !== undefined && input.homeroom !== null) {
    homeroom = classSlot(input.homeroom);
    if (!homeroom) return null;
  }
  if (input.subject !== undefined && input.subject !== null) {
    if (!plain(input.subject, ['name', 'classes']) || !Array.isArray(input.subject.classes))
      return null;
    const title = normalizeSubject(input.subject.name),
      classes = input.subject.classes.map(classSlot);
    const keys = new Set(classes.map(item => item && item.grade * 100 + item.section));
    if (
      !title ||
      !classes.length ||
      classes.length > MAX_SUBJECT_CLASSES ||
      classes.some(item => !item) ||
      keys.size !== classes.length
    )
      return null;
    subject = {
      name: title,
      classes: classes.sort((a, b) => a.grade - b.grade || a.section - b.section),
    };
  }
  return { name, homeroom, subject };
}
export function requestProfile(kind, input, ms = Date.now()) {
  if (kind === 'student-role') return studentProfile(input, ms);
  if (kind === 'teacher-role') return teacherProfile(input);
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
export function findClass(classes, slot, ms = Date.now()) {
  if (!slot) return { classId: '', status: 'missing' };
  const year = schoolYearOf(ms);
  const matches = (classes || []).filter(
    item =>
      (item.status ?? 'active') === 'active' &&
      item.grade === toClassGrade(slot.grade) &&
      sectionKey(item.section) === String(slot.section) &&
      (!item.year || item.year === year),
  );
  return matches.length === 1
    ? { classId: matches[0].id, status: 'matched' }
    : { classId: '', status: matches.length ? 'ambiguous' : 'missing' };
}
export function suggestPlacement(kind, profile, classes, ms = Date.now()) {
  if (!profile) return null;
  if (kind === 'student-role')
    return {
      ...findClass(classes, profile, ms),
      warning: entryYearMismatch(profile, ms) ? 'entry-year' : '',
    };
  const homeroom = profile.homeroom
    ? findClass(classes, profile.homeroom, ms)
    : { classId: '', status: 'none' };
  const subject = (profile.subject?.classes || []).map(slot => findClass(classes, slot, ms));
  return {
    ...homeroom,
    subjectClassIds: subject.filter(item => item.classId).map(item => item.classId),
    subjectMissing: subject.filter(item => !item.classId).length,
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
