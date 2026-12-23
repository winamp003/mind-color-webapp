// Stage 7: the student's own history (마음 달력). Pure functions over the records the app already
// loaded: no Firestore read, no clock (the caller passes today's Seoul date), no DOM.
// Only the signed-in student's saved records count. Colours and emotions are the ones the student
// chose; nothing is inferred, scored or ranked, and counts are only described ("3번").
import { compareRecordsNewestFirst } from './domain.js';
import { STAFF_READ_SHORT } from './privacy-text.js';

export const HISTORY_PERIODS = Object.freeze(['day', 'week', 'month']);
export const REFLECTION_MAX_LENGTH = 1000;
export const WEEKDAY_LABELS = Object.freeze(['월', '화', '수', '목', '금', '토', '일']);
export const HISTORY_HASH = '#/student/history';
// Who can read a 마음 돌아보기 (user decision D1, docs/ROADMAP_7_10_20261219.md 결정 기록: the
// homeroom teacher may read a student's records). The screen line, the save button and the saved
// notice all use this one constant, so a later change of audience changes every place together.
export const REFLECTION_AUDIENCE = '나와 담임 선생님';
export const REFLECTION_VISIBILITY = `${REFLECTION_AUDIENCE}만 볼 수 있어요.`;
// Those constants are the wording while the staff duties are off. When they are on
// (src/privacy-text.js), the paper consent may let the homeroom teacher read the note, and the
// teacher judging 우수작 reads it during the judging period, so the line says that instead.
export function reflectionWording(staffDuties = false) {
  return staffDuties
    ? { visibility: STAFF_READ_SHORT, button: '마음 돌아보기 저장' }
    : { visibility: REFLECTION_VISIBILITY, button: `${REFLECTION_AUDIENCE}만 보게 저장` };
}
const DAY_MS = 24 * 60 * 60 * 1000;

// Calendar days are Seoul dates already ("YYYY-MM-DD"); arithmetic runs on UTC noon so no time
// zone can move a day.
const noon = day => new Date(`${day}T12:00:00Z`);
const keyOf = date => date.toISOString().slice(0, 10);
export const isDayKey = value =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(noon(value).getTime()) &&
  keyOf(noon(value)) === value;
export const isMonthKey = value =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const isColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

export function addDays(day, count) {
  return keyOf(new Date(noon(day).getTime() + count * DAY_MS));
}
// Monday of the Monday-to-Sunday week that contains the day (the home screen uses the same week).
export function weekStart(day) {
  return addDays(day, -((noon(day).getUTCDay() + 6) % 7));
}
export const monthOf = day => day.slice(0, 7);
export function addMonths(month, count) {
  const [year, value] = month.split('-').map(Number);
  const index = year * 12 + (value - 1) + count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}
export function daysInMonth(month) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
}

export function periodRange(period, anchor) {
  if (period === 'day') return { period, start: anchor, end: anchor, key: anchor };
  if (period === 'week') {
    const start = weekStart(anchor);
    return { period, start, end: addDays(start, 6), key: start };
  }
  const month = monthOf(anchor);
  return {
    period: 'month',
    start: `${month}-01`,
    end: `${month}-${String(daysInMonth(month)).padStart(2, '0')}`,
    key: month,
  };
}

// One step back or forward. A month step keeps the day of the month where that day exists.
export function shiftAnchor(period, anchor, step) {
  if (period === 'day') return addDays(anchor, step);
  if (period === 'week') return addDays(anchor, step * 7);
  const month = addMonths(monthOf(anchor), step);
  const day = Math.min(Number(anchor.slice(8, 10)), daysInMonth(month));
  return `${month}-${String(day).padStart(2, '0')}`;
}

// The view state kept valid: a known period, no day after today, the selected day inside the range.
export function normalizeHistory(state = {}, today) {
  const period = HISTORY_PERIODS.includes(state.period) ? state.period : 'month';
  let anchor = isDayKey(state.anchor) && state.anchor <= today ? state.anchor : today;
  if (period === 'day' && isDayKey(state.day) && state.day <= today) anchor = state.day;
  const range = periodRange(period, anchor);
  const day =
    period === 'day'
      ? anchor
      : isDayKey(state.day) &&
          state.day >= range.start &&
          state.day <= range.end &&
          state.day <= today
        ? state.day
        : '';
  return { period, anchor, day };
}

// The day picked after moving to another range: today when it is inside, otherwise none.
export function dayAfterMove(period, anchor, today) {
  if (period === 'day') return anchor;
  const range = periodRange(period, anchor);
  return today >= range.start && today <= range.end ? today : '';
}

// Month grid, Monday first. Days of other months are empty cells, so the month reads on its own.
export function monthCells(month) {
  const first = `${month}-01`;
  const lead = (noon(first).getUTCDay() + 6) % 7;
  const count = daysInMonth(month);
  const cells = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= count; day++) cells.push(`${month}-${String(day).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}
export function weekDays(anchor) {
  const start = weekStart(anchor);
  return WEEKDAY_LABELS.map((_, index) => addDays(start, index));
}

// The student's own saved records. A tab-only photo, an unsaved draft or another student never count.
export function savedOwnRecords(records, studentId) {
  if (!hasText(studentId) || !Array.isArray(records)) return [];
  return records.filter(
    record =>
      record &&
      record.studentId === studentId &&
      hasText(record.id) &&
      record.temporary !== true &&
      record.persisted !== false &&
      isDayKey(record.date),
  );
}
export function recordsBetween(records, start, end) {
  return records
    .filter(record => record.date >= start && record.date <= end)
    .sort(compareRecordsNewestFirst);
}

// Colours the student chose on one day, oldest first, each colour once.
export function dayColors(records) {
  const seen = new Map();
  for (const record of [...records].sort(compareRecordsNewestFirst).reverse())
    if (isColor(record.color) && !seen.has(record.color.toUpperCase()))
      seen.set(record.color.toUpperCase(), {
        color: record.color.toUpperCase(),
        colorName: hasText(record.colorName) ? record.colorName.trim() : '',
      });
  return [...seen.values()];
}

// How often each chosen colour appears, with the student's latest name for it.
export function colorCounts(records) {
  const counts = new Map();
  for (const record of [...records].sort(compareRecordsNewestFirst)) {
    if (!isColor(record.color)) continue;
    const color = record.color.toUpperCase();
    const entry = counts.get(color) || {
      color,
      colorName: hasText(record.colorName) ? record.colorName.trim() : '',
      count: 0,
    };
    entry.count++;
    counts.set(color, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

// How often each emotion word the student chose or wrote appears; once per record.
export function emotionCounts(records) {
  const counts = new Map();
  for (const record of records) {
    const words = new Set(
      (Array.isArray(record.emotions) ? record.emotions : []).filter(hasText).map(w => w.trim()),
    );
    for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko-KR'));
}

export function summarizePeriod(records, range) {
  const inside = recordsBetween(records, range.start, range.end);
  return {
    range,
    records: inside,
    days: new Set(inside.map(record => record.date)).size,
    colors: colorCounts(inside),
    emotions: emotionCounts(inside),
    summaries: inside.filter(record => record.mindSummary),
  };
}

// The same-length period just before, side by side. Nothing is called better or worse.
export function comparePeriods(records, period, anchor) {
  const current = summarizePeriod(records, periodRange(period, anchor));
  const previous = summarizePeriod(records, periodRange(period, shiftAnchor(period, anchor, -1)));
  const before = new Set(previous.emotions.map(item => item.label));
  return {
    current,
    previous,
    together: current.emotions.filter(item => before.has(item.label)).map(item => item.label),
  };
}

// "마음 돌아보기" belongs to one week or one month. The document id says which, so a forged id
// cannot point anywhere else (firestore.rules checks the same pattern).
export function reflectionId(period, anchor) {
  if (!isDayKey(anchor)) return '';
  if (period === 'week') return `week_${weekStart(anchor)}`;
  if (period === 'month') return `month_${monthOf(anchor)}`;
  return '';
}
export function parseReflectionId(id) {
  const match = /^(week|month)_(\d{4}-\d{2}(?:-\d{2})?)$/.exec(typeof id === 'string' ? id : '');
  if (!match) return null;
  const [, period, key] = match;
  if (period === 'week' ? !isDayKey(key) || weekStart(key) !== key : !isMonthKey(key)) return null;
  return { period, key };
}
export function reflectionError(text) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return '돌아보기를 한 글자 이상 적어 주세요.';
  if (value.length > REFLECTION_MAX_LENGTH) return '돌아보기는 1,000자 이내로 적어 주세요.';
  if (value.includes('\uE000')) return '돌아보기에 쓸 수 없는 글자가 있어요.';
  return '';
}

const format = (day, options) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', ...options }).format(noon(day));
export const dayLabel = (day, weekday = true) =>
  format(day, { month: 'long', day: 'numeric', ...(weekday ? { weekday: 'long' } : {}) });
export function monthLabel(month, today) {
  const [year, value] = month.split('-').map(Number);
  return today && today.slice(0, 4) === month.slice(0, 4) ? `${value}월` : `${year}년 ${value}월`;
}

// The title of the shown range: "2026년 12월", "12월 14일 ~ 12월 20일", "12월 3일 수요일".
export function rangeTitle(range) {
  if (range.period === 'day')
    return format(range.start, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  if (range.period === 'week')
    return `${dayLabel(range.start, false)} ~ ${dayLabel(range.end, false)}`;
  return monthLabel(range.key);
}

// A short name used inside sentences: 이번 달 / 지난달 / 11월, 이번 주 / 지난주 / 12월 7일 주, 오늘 / 어제.
export function rangeName(range, today) {
  const current = periodRange(range.period, today);
  const before = periodRange(range.period, shiftAnchor(range.period, today, -1));
  if (range.period === 'day')
    return range.start === today
      ? '오늘'
      : range.start === before.start
        ? '어제'
        : dayLabel(range.start, false);
  if (range.period === 'week')
    return range.start === current.start
      ? '이번 주'
      : range.start === before.start
        ? '지난주'
        : `${dayLabel(range.start, false)} 주`;
  return range.key === current.key
    ? '이번 달'
    : range.key === before.key
      ? '지난달'
      : monthLabel(range.key, today);
}
