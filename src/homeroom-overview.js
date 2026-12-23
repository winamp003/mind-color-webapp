// "우리 반 한눈에" (docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md): the homeroom's class overview
// from the staff-access answer `homeroom-summary` (every record, private ones included, of the
// students whose paper consent has 담임 열람; date, chosen colour and chosen words only).
// Reuses the stage 7 pure functions of the teacher dashboard. Each private original counts once;
// shared or submitted copies are not part of this answer, so nothing is counted twice. Counts are
// counts of records and words the students chose: no score, no ranking, and a student without
// records is simply shown without records (never "미참여" or a risk).
import {
  dailyExpressions,
  expressionDistributions,
  expressionFlow,
  getTeacherPeriod,
  isDateInTeacherPeriod,
} from './teacher-dashboard.js';

export const OVERVIEW_PERIODS = Object.freeze([
  ['day', '하루'],
  ['week', '한 주'],
  ['month', '한 달'],
]);
const dayKey = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const noon = key => new Date(key + 'T12:00:00Z');
const iso = date => date.toISOString().slice(0, 10);

// The anchor one period earlier (step -1) or later (step 1). A month moves to the 1st.
export function shiftOverviewAnchor(period, anchor, step) {
  if (!dayKey(anchor)) return anchor;
  const date = noon(anchor);
  const sign = step < 0 ? -1 : 1;
  if (period === 'month')
    return iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + sign, 1, 12)));
  date.setUTCDate(date.getUTCDate() + sign * (period === 'week' ? 7 : 1));
  return iso(date);
}
// A period that starts after today has nothing to show yet.
export const periodStartsAfter = (period, anchor, today) =>
  getTeacherPeriod({ period, anchor }).start > today;

export function buildHomeroomOverview(data) {
  if (!data) return null;
  const range = getTeacherPeriod({ period: data.period, anchor: data.anchor });
  const students = Array.isArray(data.students) ? data.students : [];
  const allowed = new Set(students.filter(row => row.consent).map(row => row.uid));
  // One entry per student record (expressionFlow keeps the first of a student + record id pair).
  const all = expressionFlow(
    (Array.isArray(data.records) ? data.records : []).filter(
      record =>
        record &&
        allowed.has(record.studentId) &&
        dayKey(record.date) &&
        Array.isArray(record.emotions),
    ),
  );
  const previousRange = { ...range, start: range.previousStart, end: range.previousEnd };
  const current = all.filter(record => isDateInTeacherPeriod(record.date, range));
  const previous = all.filter(record => isDateInTeacherPeriod(record.date, previousRange));
  const days = dailyExpressions(current, range);
  const distribution = expressionDistributions(current);
  return {
    range,
    period: range.period,
    anchor: range.anchor,
    total: students.length,
    consentCount: allowed.size,
    participantCount: new Set(current.map(record => record.studentId)).size,
    recordCount: current.length,
    activeDays: days.filter(day => day.recordCount > 0).length,
    days,
    emotions: distribution.emotions,
    colors: distribution.colors,
    truncated: data.truncated === true,
    // Roster order as the server gave it (student number), never sorted by counts.
    students: students.map(row => {
      if (!row.consent) return { ...row, count: null, previousCount: null, flow: [] };
      const own = current.filter(record => record.studentId === row.uid);
      return {
        ...row,
        count: own.length,
        previousCount: previous.filter(record => record.studentId === row.uid).length,
        flow: own,
      };
    }),
  };
}
