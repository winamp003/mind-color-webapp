import { dateKey } from './data.js';
import { copyFeedbackThread, isFeedbackSticker } from './feedback-notes.js';
import { mindSummaryError } from './mind-summary.js';

const periods = new Set(['day', 'week', 'month']);
const text = (value, limit = 2000) =>
  typeof value === 'string' ? value.trim().slice(0, limit) : '';
const hex = value =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : '';
const iso = date => date.toISOString().slice(0, 10);
function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T12:00:00.000Z');
  return Number.isFinite(date.getTime()) && iso(date) === value ? date : null;
}
const shifted = (value, offset) => {
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
};

// `date` is the student's existing KST calendar key, not a UTC timestamp. UTC
// calendar arithmetic prevents the execution host's time zone from shifting it.
export function getTeacherPeriod({ period = 'week', anchor = dateKey() } = {}) {
  const kind = periods.has(period) ? period : 'week',
    day = calendarDate(anchor);
  if (!day)
    return {
      period: kind,
      anchor: text(anchor, 10),
      start: '',
      end: '',
      previousStart: '',
      previousEnd: '',
      label: '조회 날짜를 선택해 주세요',
      valid: false,
      error: '조회 날짜를 확인해 주세요.',
    };
  let start = new Date(day),
    end = new Date(day),
    previousStart,
    previousEnd;
  if (kind === 'day') {
    previousStart = shifted(start, -1);
    previousEnd = new Date(previousStart);
  }
  if (kind === 'week') {
    start = shifted(day, -((day.getUTCDay() + 6) % 7));
    end = shifted(start, 6);
    previousStart = shifted(start, -7);
    previousEnd = shifted(start, -1);
  }
  if (kind === 'month') {
    start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1, 12));
    end = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0, 12));
    previousStart = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - 1, 1, 12));
    previousEnd = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 0, 12));
  }
  const from = iso(start),
    to = iso(end);
  return {
    period: kind,
    anchor: iso(day),
    start: from,
    end: to,
    previousStart: iso(previousStart),
    previousEnd: iso(previousEnd),
    label: from === to ? from : `${from} ~ ${to}`,
    valid: true,
    error: '',
  };
}

export function isDateInTeacherPeriod(date, range) {
  return Boolean(range?.valid && calendarDate(date) && date >= range.start && date <= range.end);
}

function rosterStudents(students) {
  const found = new Map();
  for (const source of Array.isArray(students) ? students : []) {
    const id = text(source?.id, 128);
    if (
      !id ||
      found.has(id) ||
      (source.status && source.status !== 'active') ||
      (source.role && source.role !== 'student')
    )
      continue;
    found.set(id, {
      id,
      name: text(source.name || source.displayName, 80) || '학생',
      number:
        typeof source.number === 'number' && Number.isFinite(source.number)
          ? source.number
          : text(String(source.number || ''), 20),
    });
  }
  return [...found.values()];
}

function projectedCopy(source, ids) {
  if (!source || !ids.has(source.studentId) || source.active === false || source.temporary === true)
    return null;
  if (source.shared !== true && source.submitted !== true) return null;
  if (source.sourceType && !['shared', 'submission', 'auto'].includes(source.sourceType))
    return null;
  if (source.sharedForCurrentTeacher === false && source.submittedForCurrentTeacher !== true)
    return null;
  const id = text(source.id, 500),
    sourceId = text(source.sourceId || source.recordId || source.id, 500);
  if (!id || !sourceId || !calendarDate(source.date)) return null;
  const emotions = [
    ...new Set(
      (Array.isArray(source.emotions) ? source.emotions : [])
        .filter(v => typeof v === 'string')
        .map(v => text(v, 30))
        .filter(Boolean),
    ),
  ].slice(0, 7);
  const color = hex(source.color);
  // Automatic copies are read-only projections. Even an accidentally enlarged
  // response must never populate the manual-copy fields, feedback or photos.
  if (source.sourceType === 'auto' || source.autoShared === true) {
    if (
      source.sourceType !== 'auto' ||
      source.autoShared !== true ||
      source.shared !== true ||
      source.submitted !== false ||
      (!color && !emotions.length)
    )
      return null;
    return {
      id,
      sourceId,
      studentId: source.studentId,
      date: source.date,
      sourceType: 'auto',
      autoShared: true,
      shared: true,
      submitted: false,
      color,
      emotions,
      statistics: source.statistics === true,
      title: '',
      body: '',
      colorName: '',
      feedback: '',
      feedbackEditable: false,
    };
  }
  const persistedFeedback = Object.hasOwn(source, 'persistedFeedback')
    ? source.persistedFeedback
    : source.feedback;
  const feedbackThread = copyFeedbackThread(source, persistedFeedback);
  return {
    id,
    sourceId,
    studentId: source.studentId,
    date: source.date,
    title: text(source.title, 80),
    body: text(source.body),
    color,
    colorName: color ? text(source.colorName, 30) : '',
    emotions,
    shared: source.shared === true,
    submitted: source.submitted === true,
    sourceType: source.sourceType || (source.submitted && !source.shared ? 'submission' : 'shared'),
    feedback: text(persistedFeedback, 1000),
    // Stage 7 add-on 1: every sent comment (text and/or sticker), oldest first. A comment is
    // never edited, so the form below the list always starts a new one (feedbackInput).
    feedbackThread,
    hasFeedback: feedbackThread.length > 0,
    feedbackDraft: Object.hasOwn(source, 'feedbackInput')
      ? typeof source.feedbackInput === 'string'
        ? source.feedbackInput.slice(0, 1000)
        : ''
      : Object.hasOwn(source, 'persistedFeedback')
        ? typeof source.feedback === 'string'
          ? source.feedback.slice(0, 1000)
          : ''
        : undefined,
    feedbackStickerDraft: isFeedbackSticker(source.feedbackStickerInput)
      ? source.feedbackStickerInput
      : '',
    feedbackEditable: source.feedbackEditable !== false,
    // The summary the student confirmed travels only inside an individually shared or
    // submitted copy (never in automatic copies, which return above). Not aggregated.
    ...(source.mindSummary !== undefined && !mindSummaryError(source.mindSummary)
      ? { mindSummary: source.mindSummary }
      : {}),
    // Only a field already present on the consented copy is displayed. Photo
    // bytes, filenames, private originals and AI conversation fields are omitted.
    photoDescription: Object.hasOwn(source, 'photoDescription')
      ? text(source.photoDescription, 240)
      : '',
  };
}

function groupCopies(copies) {
  const groups = new Map();
  for (const copy of copies) {
    const key = JSON.stringify([copy.studentId, copy.sourceId]);
    if (!groups.has(key)) groups.set(key, []);
    const bucket = groups.get(key);
    if (!bucket.some(item => item.id === copy.id)) bucket.push(copy);
  }
  return [...groups.entries()]
    .map(([key, values]) => {
      const ordered = [...values].sort(
        (a, b) =>
          Number(b.shared) - Number(a.shared) ||
          b.date.localeCompare(a.date) ||
          a.id.localeCompare(b.id),
      );
      const canonical = ordered[0];
      return {
        ...canonical,
        key,
        shared: ordered.some(copy => copy.shared),
        submitted: ordered.some(copy => copy.submitted),
        feedbackPending: ordered.some(copy => !copy.autoShared && !copy.hasFeedback),
        copies: ordered,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}

// Stage 7: data-source-agnostic helpers. Each takes record-like objects
// ({studentId, sourceId, date, color, colorName, emotions, mindSummary?}) that the caller is already
// allowed to show, so later permitted sources can reuse them. Today the caller is
// buildTeacherDashboard with the teacher's consented copies, deduplicated per student record.
export function expressionDistributions(records = []) {
  return distributions(Array.isArray(records) ? records : []);
}
// One entry per calendar day of the range, including days without records.
export function dailyExpressions(records = [], range) {
  const list = Array.isArray(records) ? records : [],
    days = [];
  if (!range?.valid) return days;
  for (let day = calendarDate(range.start); iso(day) <= range.end; day = shifted(day, 1)) {
    const key = iso(day),
      own = list.filter(record => record.date === key);
    days.push({
      date: key,
      recordCount: own.length,
      participantCount: new Set(own.map(record => record.studentId)).size,
      ...distributions(own),
    });
  }
  return days;
}
// One student's records in date order, each student record once even when it was both shared
// and submitted.
export function expressionFlow(records = []) {
  const seen = new Set(),
    flow = [];
  for (const record of [...(Array.isArray(records) ? records : [])].sort(
    (a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)),
  )) {
    const key = JSON.stringify([record.studentId, record.sourceId || record.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    flow.push(record);
  }
  return flow;
}
function distributions(records) {
  const emotions = new Map(),
    colors = new Map();
  for (const record of records) {
    for (const label of record.emotions) emotions.set(label, (emotions.get(label) || 0) + 1);
    if (record.color) {
      const key = JSON.stringify([record.color, record.colorName]);
      const item = colors.get(key) || {
        color: record.color,
        colorName: record.colorName || '학생이 선택한 색',
        count: 0,
      };
      item.count++;
      colors.set(key, item);
    }
  }
  return {
    emotions: [...emotions]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko')),
    colors: [...colors.values()].sort(
      (a, b) =>
        b.count - a.count ||
        a.color.localeCompare(b.color) ||
        a.colorName.localeCompare(b.colorName, 'ko'),
    ),
  };
}

export function buildTeacherDashboard({
  records = [],
  students = [],
  period = 'week',
  anchor = dateKey(),
  alerts = [],
} = {}) {
  const roster = rosterStudents(students),
    ids = new Set(roster.map(s => s.id)),
    range = getTeacherPeriod({ period, anchor });
  const copies = (Array.isArray(records) ? records : [])
    .map(record => projectedCopy(record, ids))
    .filter(Boolean);
  const currentCopies = copies.filter(copy => isDateInTeacherPeriod(copy.date, range));
  // Keep the authorized reading list separate from both aggregation periods.
  const countable = copy => !copy.autoShared || copy.statistics;
  const current = groupCopies(currentCopies.filter(countable));
  const previousRange = { ...range, start: range.previousStart, end: range.previousEnd };
  const previous = groupCopies(
    copies.filter(copy => countable(copy) && isDateInTeacherPeriod(copy.date, previousRange)),
  );
  const participants = new Set(current.map(record => record.studentId)),
    previousParticipants = new Set(previous.map(record => record.studentId));
  const activeAlerts = Array.isArray(alerts)
    ? alerts.filter(
        alert =>
          ids.has(alert?.studentId) &&
          isDateInTeacherPeriod(alert.date, range) &&
          alert.status !== 'completed',
      )
    : null;
  const rows = roster.map(student => {
    const own = current.filter(record => record.studentId === student.id),
      before = previous.filter(record => record.studentId === student.id);
    return {
      ...student,
      recordCount: own.length,
      sharedCount: own.filter(r => r.shared).length,
      submissionCount: own.filter(r => r.submitted).length,
      pendingFeedbackCount: own.filter(r => r.feedbackPending).length,
      lastRecordDate: own[0]?.date || '',
      records: own,
      status: own.length ? 'shared-records' : 'no-shared-records',
      // Stage 7: the student's own words this period and the previous one, counted per record.
      // Counts of expressions, not a mood score; a student without shared records gets empty lists.
      emotionCounts: distributions(own).emotions,
      previousEmotionCounts: distributions(before).emotions,
      previousRecordCount: before.length,
    };
  });
  const distribution = distributions(current),
    daily = dailyExpressions(current, range);
  return {
    period: range.period,
    anchor: range.anchor,
    range,
    summary: {
      studentCount: roster.length,
      participantCount: participants.size,
      recordCount: current.length,
      pendingFeedbackCount: current.filter(record => record.feedbackPending).length,
      helpRequestCount: activeAlerts ? activeAlerts.length : null,
    },
    emotionDistribution: distribution.emotions,
    colorDistribution: distribution.colors,
    daily,
    students: rows,
    records: current,
    copies: currentCopies,
    comparison: {
      recordCount: current.length,
      previousRecordCount: previous.length,
      recordDelta: current.length - previous.length,
      participantCount: participants.size,
      previousParticipantCount: previousParticipants.size,
      participantDelta: participants.size - previousParticipants.size,
    },
    privacyNote:
      '학생이 공유·제출에 동의한 현재 학급의 사본만 집계합니다. ' +
      (currentCopies.some(copy => copy.autoShared)
        ? '자동 공유는 학생이 통계 활용에도 동의한 경우에만 포함합니다. '
        : '') +
      '공유 기록이 없다는 이유로 참여나 위험 여부를 판단하지 않습니다.',
  };
}
