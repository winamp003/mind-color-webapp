import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTeacherDashboard,
  getTeacherPeriod,
  isDateInTeacherPeriod,
} from '../src/teacher-dashboard.js';
import { renderTeacher } from '../src/views/teacher.js';

const anchor = '2026-12-06';
const students = [
  { id: 'student-a', name: '가상 학생 A', number: 1 },
  { id: 'student-b', name: '가상 학생 B', number: 2 },
  { id: 'student-c', name: '가상 학생 C', number: 3 },
];
const record = patch => ({
  id: 'shared:r1',
  sourceId: 'r1',
  sourceType: 'shared',
  studentId: 'student-a',
  date: anchor,
  title: '동의한 제목',
  body: 'SYNTHETIC_SHARED_BODY',
  color: '#123abc',
  colorName: '내가 붙인 이름',
  emotions: ['내가 표현한 마음'],
  shared: true,
  submitted: false,
  feedback: '',
  feedbackEditable: true,
  ...patch,
});
const records = [
  record({}),
  record({
    id: 'submission:task:r1',
    sourceType: 'submission',
    body: 'IMMUTABLE_SUBMISSION_BODY',
    emotions: ['제출 당시 표현'],
    shared: false,
    submitted: true,
    feedbackEditable: false,
  }),
  record({
    id: 'submission:task:r2',
    sourceId: 'r2',
    studentId: 'student-b',
    date: '2026-12-03',
    sourceType: 'submission',
    shared: false,
    submitted: true,
    color: '#ffffff',
    colorName: '내 흰색',
    emotions: ['또 다른 마음'],
    feedback: '저장한 교사 피드백',
  }),
  record({ id: 'shared:r3', sourceId: 'r3', date: '2026-11-30' }),
  record({ id: 'shared:r4', sourceId: 'r4', studentId: 'student-b', date: '2026-12-01' }),
  record({ id: 'shared:r5', sourceId: 'r5', date: '2026-11-29' }),
];
const build = patch =>
  buildTeacherDashboard({ records, students, period: 'week', anchor, alerts: null, ...patch });
const assignment = {
  id: 'task',
  title: '가상 과제',
  description: '동일 기준',
  dueDate: '2026-12-10',
};

test('calendar day, Monday week and month use KST date keys independently of host zone', () => {
  const day = getTeacherPeriod({ period: 'day', anchor });
  assert.equal(day.start, anchor);
  assert.equal(day.end, anchor);
  assert.equal(day.previousStart, '2026-12-05');
  const week = getTeacherPeriod({ period: 'week', anchor });
  assert.equal(week.start, '2026-11-30');
  assert.equal(week.end, '2026-12-06');
  assert.equal(week.previousStart, '2026-11-23');
  assert.equal(week.previousEnd, '2026-11-29');
  const month = getTeacherPeriod({ period: 'month', anchor });
  assert.equal(month.start, '2026-12-01');
  assert.equal(month.end, '2026-12-31');
  assert.equal(month.previousStart, '2026-11-01');
  assert.equal(month.previousEnd, '2026-11-30');
});
test('leap months and year boundaries retain complete calendar periods', () => {
  assert.equal(getTeacherPeriod({ period: 'month', anchor: '2028-02-15' }).end, '2028-02-29');
  assert.equal(
    getTeacherPeriod({ period: 'month', anchor: '2027-01-01' }).previousStart,
    '2026-12-01',
  );
  const week = getTeacherPeriod({ period: 'week', anchor: '2027-01-01' });
  assert.equal(week.start, '2026-12-28');
  assert.equal(week.end, '2027-01-03');
});
test('invalid dates fail to empty data with an actionable filter error', () => {
  const model = build({ anchor: '2026-02-30' });
  assert.equal(model.range.valid, false);
  assert.equal(model.summary.recordCount, 0);
  assert.equal(model.daily.length, 0);
  assert.ok(model.range.error);
  assert.equal(
    isDateInTeacherPeriod(
      '2026-02-30',
      getTeacherPeriod({ period: 'month', anchor: '2026-02-01' }),
    ),
    false,
  );
});
test('shared and submitted copies of the same student original count once', () => {
  const model = build();
  assert.equal(model.summary.studentCount, 3);
  assert.equal(model.summary.participantCount, 2);
  assert.equal(model.summary.recordCount, 4);
  assert.equal(model.summary.pendingFeedbackCount, 3);
  assert.equal(model.records.find(r => r.sourceId === 'r1').body, 'SYNTHETIC_SHARED_BODY');
  assert.equal(model.records.find(r => r.sourceId === 'r1').copies.length, 2);
});
test('deduplication is scoped to a student and keeps both immutable feedback targets', () => {
  const model = build({
    records: [
      ...records,
      record({ id: 'shared:other-r1', studentId: 'student-b', sourceId: 'r1' }),
    ],
  });
  assert.equal(model.summary.recordCount, 5);
  assert.equal(model.copies.length, 6);
  const copies = model.records.find(r => r.studentId === 'student-a' && r.sourceId === 'r1').copies;
  assert.deepEqual(
    copies.map(c => c.id),
    ['shared:r1', 'submission:task:r1'],
  );
  assert.equal(copies[1].feedbackEditable, false);
  assert.equal(copies[1].body, 'IMMUTABLE_SUBMISSION_BODY');
});
test('day and month filters do not include neighboring dates or out-of-period records', () => {
  const day = build({ period: 'day' }),
    month = build({ period: 'month' });
  assert.equal(day.summary.recordCount, 1);
  assert.equal(day.summary.participantCount, 1);
  assert.equal(day.summary.pendingFeedbackCount, 1);
  assert.equal(month.summary.recordCount, 3);
  assert.equal(month.summary.participantCount, 2);
  assert.equal(month.summary.pendingFeedbackCount, 2);
  assert.equal(build({ period: 'day', anchor: '2027-01-01' }).summary.recordCount, 0);
});
test('unknown, inactive, temporary and nonconsented entries never reach aggregates', () => {
  const model = build({
    records: [
      record({ studentId: 'outside-class', body: 'DO_NOT_LEAK_OUTSIDE' }),
      record({ shared: false, submitted: false, body: 'DO_NOT_LEAK_PRIVATE' }),
      record({ active: false, body: 'DO_NOT_LEAK_REVOKED' }),
      record({ temporary: true, body: 'DO_NOT_LEAK_LOCAL' }),
      record({ sourceType: 'private', body: 'DO_NOT_LEAK_ORIGINAL' }),
    ],
  });
  assert.equal(model.summary.recordCount, 0);
  assert.equal(model.summary.participantCount, 0);
  assert.doesNotMatch(JSON.stringify(model), /DO_NOT_LEAK/);
});
test('roster students without shared entries remain visible without a risk classification', () => {
  const model = build(),
    empty = model.students.find(student => student.id === 'student-c');
  assert.equal(empty.recordCount, 0);
  assert.equal(empty.status, 'no-shared-records');
  assert.equal(empty.lastRecordDate, '');
  assert.doesNotMatch(JSON.stringify(model), /riskScore|위험학생|미참여/);
});
test('emotion and color distributions use direct expressions, never a color-to-emotion mapping', () => {
  const model = build({
    records: [
      record({
        emotions: ['내 단어', '내 단어', '다른 단어'],
        color: '#00ff00',
        colorName: '학생의 뜻',
      }),
    ],
  });
  assert.deepEqual(model.emotionDistribution, [
    { label: '내 단어', count: 1 },
    { label: '다른 단어', count: 1 },
  ]);
  assert.deepEqual(model.colorDistribution, [
    { color: '#00FF00', colorName: '학생의 뜻', count: 1 },
  ]);
  assert.doesNotMatch(JSON.stringify(model), /긍정|부정|진단|위험 점수/);
});
test('period comparison and daily changes count records instead of scoring mood', () => {
  const model = build();
  assert.equal(model.comparison.previousRecordCount, 1);
  assert.equal(model.comparison.recordDelta, 3);
  assert.equal(model.daily.length, 7);
  assert.equal(
    model.daily.reduce((n, day) => n + day.recordCount, 0),
    4,
  );
  assert.equal(model.daily.find(day => day.date === anchor).recordCount, 1);
});
test('an unavailable alert stream differs from an available empty request list', () => {
  assert.equal(build().summary.helpRequestCount, null);
  assert.equal(build({ alerts: [] }).summary.helpRequestCount, 0);
  const alerts = [
    { studentId: 'student-a', date: anchor, status: 'unreviewed' },
    { studentId: 'student-b', date: anchor, status: 'completed' },
    { studentId: 'other-class', date: anchor, status: 'unreviewed' },
    { studentId: 'student-a', date: '2026-11-01', status: 'unreviewed' },
  ];
  assert.equal(build({ alerts }).summary.helpRequestCount, 1);
});
test('teacher drafts do not masquerade as saved feedback or change pending counts', () => {
  const model = build({
    records: [record({ feedback: ' UNSAVED_TEACHER_DRAFT\n', persistedFeedback: '' })],
  });
  assert.equal(model.summary.pendingFeedbackCount, 1);
  assert.equal(model.copies[0].feedback, '');
  assert.equal(model.copies[0].feedbackDraft, ' UNSAVED_TEACHER_DRAFT\n');
});
test('only an explicit consented photo description survives the projection', () => {
  const model = build({
    records: [
      record({
        photo: 'DO_NOT_RENDER_IMAGE',
        photoName: 'DO_NOT_RENDER_FILENAME',
        aiConversation: 'DO_NOT_RENDER_CHAT',
        photoDescription: '내가 확인하여 공유한 장면 설명',
      }),
    ],
  });
  assert.equal(model.copies[0].photoDescription, '내가 확인하여 공유한 장면 설명');
  assert.doesNotMatch(JSON.stringify(model), /DO_NOT_RENDER/);
  assert.equal(build({ records: [record({})] }).copies[0].photoDescription, '');
});
test('dashboard aggregation never mutates the caller roster, copies or labels', () => {
  const before = JSON.stringify({ students, records });
  build();
  assert.equal(JSON.stringify({ students, records }), before);
});
test('overview renders filter controls, honest counts and inactive alert state', () => {
  const html = renderTeacher({
    page: 'overview',
    records,
    students,
    assignment,
    dashboard: { period: 'week', anchor, alerts: null },
  });
  assert.match(html, /id="teacher-period"/);
  assert.match(html, /id="teacher-date"/);
  assert.match(html, /id="teacher-student-list"/);
  assert.match(html, /data-metric="records"[\s\S]*?data-count="4"/);
  assert.match(html, /시범 미활성/);
  assert.match(html, /가상 학생 C/);
});
test('student details retain separate submission text, readonly state and feedback target', () => {
  const html = renderTeacher({
    page: 'student',
    records,
    students,
    assignment,
    selectedId: 'submission:task:r1',
    dashboard: { period: 'week', anchor, studentId: 'student-a', alerts: [] },
  });
  assert.match(html, /IMMUTABLE_SUBMISSION_BODY/);
  assert.match(html, /SYNTHETIC_SHARED_BODY/);
  assert.match(html, /id="feedback-form" data-id="submission:task:r1"/);
  assert.match(html, /id="teacher-feedback"[^>]*disabled/);
  assert.match(html, /data-action="teacher-dashboard-home"/);
});
test('revoked copies and former students disappear from an already selected detail', () => {
  const html = renderTeacher({
    page: 'student',
    records: records.filter(record => record.studentId !== 'student-a'),
    students,
    assignment,
    selectedId: 'shared:r1',
    dashboard: { period: 'week', anchor, studentId: 'student-a' },
  });
  assert.match(html, /공유 기록 없음/);
  assert.doesNotMatch(html, /SYNTHETIC_SHARED_BODY|IMMUTABLE_SUBMISSION_BODY|id="feedback-form"/);
  const outside = renderTeacher({
    page: 'student',
    records,
    students: [],
    assignment,
    dashboard: { period: 'week', anchor, studentId: 'student-a' },
  });
  assert.doesNotMatch(outside, /SYNTHETIC_SHARED_BODY|IMMUTABLE_SUBMISSION_BODY/);
});
test('student names, labels, shared text and descriptions cannot inject markup', () => {
  const html = renderTeacher({
    page: 'student',
    records: [
      record({ body: '<script>BAD_BODY</script>', photoDescription: '<img src=x onerror=BAD>' }),
    ],
    students: [{ id: 'student-a', name: '<img src=x onerror=BAD>' }],
    assignment,
    dashboard: { period: 'day', anchor, studentId: 'student-a' },
  });
  assert.match(html, /&lt;script&gt;BAD_BODY&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=BAD&gt;/);
  assert.doesNotMatch(html, /<script>|<img/);
});
test('existing shared and feedback pages apply the same period without changing feedback IDs', () => {
  for (const page of ['shared', 'submissions', 'feedback']) {
    const html = renderTeacher({
      page,
      records,
      students,
      assignment,
      dashboard: { period: 'day', anchor },
    });
    assert.match(html, /id="teacher-period"/);
    assert.match(html, /id="teacher-date"/);
    assert.doesNotMatch(html, /data-id="shared:r3"|data-id="shared:r4"/);
    assert.match(html, /id="feedback-form"/);
  }
});

test('student support summaries include only own visible requests and preserve completed status metadata', () => {
  const alerts = [
    {
      id: 'own',
      studentId: 'student-a',
      date: anchor,
      status: 'unreviewed',
      sourceKind: 'share',
      sourceId: 'shared:r1',
      label: 'OWN_VISIBLE_REQUEST',
      requestedHelp: false,
      explanation: 'DO_NOT_SHOW_RAW_EXPLANATION',
    },
    {
      id: 'done',
      studentId: 'student-a',
      date: anchor,
      status: 'completed',
      sourceKind: 'help',
      sourceId: 'help-independent',
      label: 'OWN_COMPLETED_HELP',
      requestedHelp: true,
    },
    {
      id: 'other',
      studentId: 'student-b',
      date: anchor,
      status: 'unreviewed',
      sourceKind: 'help',
      label: 'DO_NOT_SHOW_OTHER_STUDENT',
    },
    {
      id: 'old',
      studentId: 'student-a',
      date: '2026-11-01',
      status: 'unreviewed',
      sourceKind: 'help',
      label: 'DO_NOT_SHOW_OTHER_PERIOD',
    },
    {
      id: 'revoked',
      studentId: 'student-a',
      date: anchor,
      status: 'unreviewed',
      sourceKind: 'share',
      sourceId: 'revoked-copy',
      label: 'DO_NOT_SHOW_REVOKED_COPY',
    },
    {
      id: 'cross-source',
      studentId: 'student-a',
      date: anchor,
      status: 'unreviewed',
      sourceKind: 'share',
      sourceId: 'shared:r4',
      label: 'DO_NOT_SHOW_OTHER_STUDENT_SOURCE',
    },
  ];
  const html = renderTeacher({
    page: 'student',
    records,
    students,
    assignment,
    dashboard: { period: 'week', anchor, studentId: 'student-a', alerts, demo: true },
  });
  assert.match(html, /id="teacher-student-support-summary"/);
  assert.match(html, /OWN_VISIBLE_REQUEST/);
  assert.match(html, /OWN_COMPLETED_HELP/);
  assert.match(html, /확인 완료/);
  assert.match(html, /학생 직접 도움 요청 · 예/);
  assert.match(html, /href="#\/teacher\/alerts"/);
  assert.doesNotMatch(
    html,
    /DO_NOT_SHOW_OTHER_STUDENT|DO_NOT_SHOW_OTHER_PERIOD|DO_NOT_SHOW_REVOKED_COPY|DO_NOT_SHOW_RAW_EXPLANATION/,
  );
  const withdrawn = renderTeacher({
    page: 'student',
    records: [],
    students,
    assignment,
    dashboard: {
      period: 'week',
      anchor,
      studentId: 'student-a',
      alerts: alerts.slice(0, 1),
      demo: true,
    },
  });
  assert.doesNotMatch(withdrawn, /OWN_VISIBLE_REQUEST/);
});
test('production student support shows inactive integration without inventing zero requests', () => {
  const html = renderTeacher({
    page: 'student',
    records,
    students,
    assignment,
    dashboard: { period: 'week', anchor, studentId: 'student-a', alerts: null, demo: false },
  });
  assert.match(html, /도움 요청 연동 미활성/);
  assert.doesNotMatch(html, /학생 직접 도움 요청 ·|0건/);
});
