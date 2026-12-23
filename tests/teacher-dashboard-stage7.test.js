// Stage 7 teacher dashboard additions: calendar, colour strip, one student's flow, confirmed
// summaries, comment threads. Only consented copies of the current class reach any of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTeacherDashboard,
  dailyExpressions,
  expressionDistributions,
  expressionFlow,
  getTeacherPeriod,
} from '../src/teacher-dashboard.js';
import { renderTeacher } from '../src/views/teacher.js';
import {
  renderColorCountList,
  renderColorStrip,
  renderCountList,
  renderDayCalendar,
  renderExpressionFlow,
} from '../src/views/expression-charts.js';

const anchor = '2026-12-09';
const students = [
  { id: 'student-a', name: '가상 학생 A', number: 1 },
  { id: 'student-b', name: '가상 학생 B', number: 2 },
  { id: 'student-c', name: '가상 학생 C', number: 3 },
];
const summary = {
  v: 1,
  origin: 'edited',
  mainEmotions: ['설렘'],
  otherEmotions: [],
  situation: 'SUMMARY_SITUATION',
  wish: '',
  summary: '',
};
const copy = patch => ({
  id: 'shared:r1',
  sourceId: 'r1',
  sourceType: 'shared',
  studentId: 'student-a',
  date: anchor,
  title: '동의한 제목',
  body: '동의한 글',
  color: '#A8BFCF',
  colorName: '내가 고른 파랑',
  emotions: ['편안해요'],
  shared: true,
  submitted: false,
  feedback: '',
  feedbackEditable: true,
  ...patch,
});
const auto = patch => ({
  id: 'auto:r9',
  sourceId: 'r9',
  sourceType: 'auto',
  autoShared: true,
  studentId: 'student-b',
  date: anchor,
  color: '#12AB56',
  emotions: ['AUTO_WORD'],
  shared: true,
  submitted: false,
  statistics: false,
  ...patch,
});
const render = (page, records, patch = {}) =>
  renderTeacher({
    page,
    records,
    students,
    assignment: { id: 'task', title: '가상 과제', description: '', dueDate: '' },
    dashboard: { period: 'week', anchor, alerts: null, ...patch },
    selectedId: patch.selectedId || '',
  });

test('pure helpers take any permitted record list and count records, not moods', () => {
  const records = [
    copy({}),
    copy({ id: 'submission:t:r1', sourceType: 'submission', shared: false, submitted: true }),
    copy({ id: 'shared:r2', sourceId: 'r2', date: '2026-12-07', emotions: ['편안해요', '기뻐요'] }),
    copy({ id: 'shared:r3', sourceId: 'r3', studentId: 'student-b', color: '#FFFFFF' }),
  ];
  const flow = expressionFlow(records.filter(record => record.studentId === 'student-a'));
  assert.deepEqual(
    flow.map(record => record.sourceId),
    ['r2', 'r1'],
  );
  const range = getTeacherPeriod({ period: 'week', anchor });
  const days = dailyExpressions(flow, range);
  assert.equal(days.length, 7);
  assert.equal(days.find(day => day.date === anchor).recordCount, 1);
  assert.equal(days.filter(day => day.recordCount === 0).length, 5);
  assert.deepEqual(dailyExpressions(records, { valid: false }), []);
  assert.deepEqual(expressionDistributions(flow).emotions, [
    { label: '편안해요', count: 2 },
    { label: '기뻐요', count: 1 },
  ]);
  assert.deepEqual(expressionDistributions(undefined), { emotions: [], colors: [] });
});

test('the month calendar keeps empty days quiet and the bar is a count of records', () => {
  const html = render('overview', [copy({}), copy({ id: 'shared:r2', sourceId: 'r2' })], {
    period: 'month',
  });
  assert.match(html, /class="expression-calendar expression-calendar-month"/);
  // December 2026 starts on a Tuesday: one blank cell before the 1st in a Monday-first calendar.
  assert.equal((html.match(/expression-day is-blank/g) || []).length, 1);
  assert.equal((html.match(/data-date="2026-12-\d\d"/g) || []).length, 31);
  assert.equal((html.match(/class="expression-day is-empty"/g) || []).length, 30);
  assert.match(html, /data-date="2026-12-09"[\s\S]*?2개[\s\S]*?width:100%/);
  assert.match(html, /12월 1일 · 기록 없음/);
  assert.match(html, /class="expression-color-strip"/);
  // The only mentions of risk or non-participation are the existing disclaimers that say the
  // counts are neither; the calendar itself carries no label of that kind.
  const calendar = html.match(/<div class="expression-calendar[\s\S]*?<\/ol><\/div>/)[0];
  assert.doesNotMatch(calendar, /위험|순위|점수|미참여/);
  const labels = html.replace(/<p class="(?:principle-note|record-meta)">[^<]*<\/p>/g, '');
  assert.doesNotMatch(labels, /위험|순위|점수|미참여/);
  const week = render('overview', [copy({})]);
  assert.match(week, /expression-calendar-week/);
  // The month's long day table opens on request; the week keeps its seven rows open.
  assert.match(
    html,
    /<details class="teacher-trend-details"><summary>날짜별 표로 자세히 보기<\/summary><div class="table-wrap"><table class="data-table teacher-trend-table">/,
  );
  assert.doesNotMatch(week, /teacher-trend-details/);
  assert.match(week, /<div class="table-wrap"><table class="data-table teacher-trend-table">/);
  assert.equal((week.match(/expression-day is-blank/g) || []).length, 0);
  assert.equal(renderDayCalendar({ days: [] }), '');
  assert.equal(renderColorStrip([{ color: 'red', count: 1 }]), '');
  assert.match(renderCountList([], '없음'), /<p class="empty-note">없음<\/p>/);
  assert.match(
    renderExpressionFlow([{ date: anchor, emotions: ['<b>'], color: 'javascript:x' }]),
    /&lt;b&gt;/,
  );
  assert.doesNotMatch(
    renderExpressionFlow([{ date: anchor, emotions: [], color: 'javascript:x' }]),
    /javascript/,
  );
});

test('automatic copies without statistics consent stay out of calendar, strip and counts', () => {
  const html = render('overview', [auto({})], { period: 'month' });
  assert.doesNotMatch(html, /AUTO_WORD|12AB56/);
  const detail = render('student', [auto({})], { studentId: 'student-b' });
  // The student detail lists the read-only copy (as before) but does not count it.
  assert.match(detail, /expression-flow[\s\S]*AUTO_WORD/);
  assert.match(detail, /이번 기간에 쓴 감정 표현<\/h3><p class="empty-note">/);
  const counted = render('student', [auto({ statistics: true })], { studentId: 'student-b' });
  assert.match(
    counted,
    /이번 기간에 쓴 감정 표현<\/h3><ul class="expression-count-list"><li><span>AUTO_WORD/,
  );
});

test('one student flow shows a shared and submitted record once and compares with the previous period', () => {
  const records = [
    copy({ mindSummary: summary }),
    copy({ id: 'submission:t:r1', sourceType: 'submission', shared: false, submitted: true }),
    copy({ id: 'shared:old', sourceId: 'old', date: '2026-12-02', emotions: ['지난주 낱말'] }),
  ];
  const model = buildTeacherDashboard({ records, students, period: 'week', anchor });
  const a = model.students.find(student => student.id === 'student-a');
  assert.deepEqual(a.emotionCounts, [{ label: '편안해요', count: 1 }]);
  assert.deepEqual(a.previousEmotionCounts, [{ label: '지난주 낱말', count: 1 }]);
  assert.equal(a.previousRecordCount, 1);
  const c = model.students.find(student => student.id === 'student-c');
  assert.deepEqual(
    [c.emotionCounts, c.previousEmotionCounts, c.status],
    [[], [], 'no-shared-records'],
  );
  const html = render('student', records, { studentId: 'student-a' });
  assert.equal((html.match(/<ol class="expression-flow"><li>/g) || []).length, 1);
  assert.equal(
    (html.match(/class="expression-flow">[\s\S]*?<\/ol>/)[0].match(/<li>/g) || []).length,
    1,
  );
  assert.match(html, /<span class="tag lilac">마음 정리<\/span>/);
  assert.match(html, /감정 상태, 점수, 순위가 아니에요/);
  // The roster order is kept on the overview; no list is sorted by how much a student shared.
  const overview = render('overview', [
    copy({ studentId: 'student-c', id: 'shared:c1', sourceId: 'c1' }),
    copy({ studentId: 'student-c', id: 'shared:c2', sourceId: 'c2' }),
  ]);
  const order = [...overview.matchAll(/<tr data-student-id="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(order, ['student-a', 'student-b', 'student-c']);
});

test('a confirmed summary appears only with its consented copy, never in automatic copies or the overview', () => {
  const records = [copy({ mindSummary: summary })];
  const detail = render('student', records, { studentId: 'student-a' });
  assert.match(detail, /학생이 확인한 마음 정리/);
  assert.match(detail, /SUMMARY_SITUATION/);
  for (const page of ['shared', 'feedback']) {
    const html = render(page, records, { selectedId: 'shared:r1' });
    assert.match(html, /SUMMARY_SITUATION/);
  }
  assert.doesNotMatch(render('overview', records), /SUMMARY_SITUATION|마음 정리/);
  const broken = render('student', [copy({ mindSummary: { v: 9, situation: 'BROKEN_SUMMARY' } })], {
    studentId: 'student-a',
  });
  assert.doesNotMatch(broken, /BROKEN_SUMMARY|학생이 확인한 마음 정리/);
  const model = buildTeacherDashboard({
    records: [auto({ statistics: true, mindSummary: summary })],
    students,
    period: 'week',
    anchor,
  });
  assert.doesNotMatch(JSON.stringify(model), /SUMMARY_SITUATION/);
});

test('a sticker-only comment counts as feedback and the conversation travels with the copy', () => {
  const thread = [
    { id: 'first', text: '', sticker: 'best', at: Date.UTC(2026, 11, 9, 1), mine: true },
    { id: 'n1', text: '다음 이야기도 궁금해요', sticker: '', at: Date.UTC(2026, 11, 9, 2) },
  ];
  const records = [copy({ feedbackThread: thread }), copy({ id: 'shared:r2', sourceId: 'r2' })];
  const model = buildTeacherDashboard({ records, students, period: 'week', anchor });
  assert.equal(model.summary.pendingFeedbackCount, 1);
  assert.equal(model.copies.find(item => item.id === 'shared:r1').hasFeedback, true);
  const page = render('feedback', records, { selectedId: 'shared:r1' });
  assert.match(page, /최고야/);
  assert.match(page, /다음 이야기도 궁금해요/);
  assert.match(page, /학생과 소통 <span class="tag">2개<\/span>/);
  const pending = renderTeacher({
    page: 'feedback',
    records,
    students,
    assignment: {},
    filter: 'pending',
    dashboard: { period: 'week', anchor },
  });
  assert.doesNotMatch(pending, /data-id="shared:r1"/);
  assert.match(pending, /data-id="shared:r2"/);
  const detail = render('student', records, { studentId: 'student-a', selectedId: 'shared:r1' });
  assert.match(detail, /피드백 2개 · 마지막/);
  assert.match(detail, /아직 남긴 피드백이 없습니다/);
});

test('an unsent comment draft and sticker survive a re-render but are not saved feedback', () => {
  const records = [
    copy({
      persistedFeedback: '',
      feedback: 'IGNORED_LEGACY_DRAFT',
      feedbackInput: '쓰는 중',
      feedbackStickerInput: 'pat',
    }),
  ];
  const model = buildTeacherDashboard({ records, students, period: 'week', anchor });
  assert.equal(model.copies[0].hasFeedback, false);
  assert.equal(model.copies[0].feedbackDraft, '쓰는 중');
  assert.equal(model.copies[0].feedbackStickerDraft, 'pat');
  const html = render('shared', records, { selectedId: 'shared:r1' });
  assert.match(html, />쓰는 중<\/textarea>/);
  assert.match(html, /value="pat" data-feedback-sticker checked/);
  assert.equal(
    buildTeacherDashboard({
      records: [copy({ feedbackStickerInput: 'not-a-sticker' })],
      students,
      period: 'week',
      anchor,
    }).copies[0].feedbackStickerDraft,
    '',
  );
});

test('withdrawn copies and a class move hide the conversation immediately', () => {
  const secret = [{ id: 'first', text: 'HIDDEN_COMMENT', sticker: 'read', at: 1 }];
  const records = [copy({ feedbackThread: secret })];
  for (const patch of [
    { active: false },
    { shared: false, submitted: false },
    { sharedForCurrentTeacher: false },
    { studentId: 'moved-student' },
  ]) {
    for (const page of ['student', 'shared', 'feedback', 'overview']) {
      const html = render(page, [copy({ feedbackThread: secret, ...patch })], {
        studentId: 'student-a',
        selectedId: 'shared:r1',
      });
      assert.doesNotMatch(html, /HIDDEN_COMMENT/, page + ' ' + JSON.stringify(patch));
    }
  }
  // The student is no longer on this class roster after a move: no detail, no thread.
  const moved = renderTeacher({
    page: 'student',
    records,
    students: students.filter(student => student.id !== 'student-a'),
    assignment: {},
    selectedId: 'shared:r1',
    dashboard: { period: 'week', anchor, studentId: 'student-a' },
  });
  assert.doesNotMatch(moved, /HIDDEN_COMMENT|id="feedback-form"/);
  // Automatic copies never carry a comment thread or a form.
  const automatic = render('student', [auto({ statistics: true, feedbackThread: secret })], {
    studentId: 'student-b',
  });
  assert.doesNotMatch(automatic, /HIDDEN_COMMENT|id="feedback-form"/);
});

test('colour counts keep each colour visible even when two colours share a name', () => {
  const html = renderColorCountList([
    { color: '#a8bfcf', colorName: '고른 색 1', count: 2 },
    { color: '#eacf88', colorName: '고른 색 1', count: 1 },
    { color: 'javascript:x', colorName: '<b>이름</b>', count: 1 },
    { color: '#d9b2ae', colorName: '', count: 0 },
  ]);
  assert.match(html, /<ul class="expression-count-list expression-color-list">/);
  assert.match(html, /background:#A8BFCF.*고른 색 1<\/span><\/span><strong>2회<\/strong>/);
  assert.match(html, /background:#EACF88.*고른 색 1<\/span><\/span><strong>1회<\/strong>/);
  // An unsafe colour gets no swatch, the name is escaped and an empty count is left out.
  assert.doesNotMatch(html, /javascript/);
  assert.match(html, /&lt;b&gt;이름&lt;\/b&gt;/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.equal((html.match(/record-swatch/g) || []).length, 2);
  assert.match(
    renderColorCountList([], '고른 색이 없어요.'),
    /<p class="empty-note">고른 색이 없어요.<\/p>/,
  );
  assert.match(
    renderColorCountList([{ color: '#a8bfcf', count: 1 }]),
    /<span>학생이 선택한 색<\/span>/,
  );
});
