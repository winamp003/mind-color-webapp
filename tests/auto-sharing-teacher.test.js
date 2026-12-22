import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTeacherDashboard } from '../src/teacher-dashboard.js';
import { renderTeacher } from '../src/views/teacher.js';

const anchor = '2026-12-17';
const students = [{ id: 'student-a', name: '가상 학생' }];
const automatic = {
  id: 'auto:r1',
  studentId: 'student-a',
  sourceId: 'r1',
  date: anchor,
  shared: true,
  submitted: false,
  sourceType: 'auto',
  autoShared: true,
  color: '#12ab56',
  emotions: ['기대돼요'],
  statistics: false,
};
const model = records => buildTeacherDashboard({ records, students, period: 'day', anchor });
const render = (page, records, filter = 'all') =>
  renderTeacher({
    page,
    records,
    students,
    filter,
    selectedId: 'auto:r1',
    assignment: { title: '가상 과제', description: '', dueDate: anchor },
    dashboard: { period: 'day', anchor, studentId: students[0].id },
  });

test('auto copies without explicit statistics consent are readable but absent from both reporting periods', () => {
  for (const statistics of [false, undefined, 'true', 1]) {
    const records = [
      { ...automatic, statistics },
      { ...automatic, statistics, id: 'auto:r2', sourceId: 'r2', date: '2026-12-16' },
    ];
    const data = model(records);
    assert.equal(data.copies.length, 1);
    const empty = model([]);
    for (const key of [
      'summary',
      'comparison',
      'daily',
      'emotionDistribution',
      'colorDistribution',
      'records',
      'students',
    ])
      assert.deepEqual(data[key], empty[key]);
    assert.doesNotMatch(render('overview', records), /기대돼요|12AB56/);
    for (const page of ['shared', 'student']) {
      const html = render(page, records);
      assert.match(html, /자동 공유/);
      assert.match(html, /통계 제외/);
      assert.match(html, /기대돼요/);
      assert.match(html, /#12AB56/);
      assert.doesNotMatch(html, /id="feedback-form"|피드백 대상|이 사본의 피드백 확인/);
    }
  }
});

test('consented automatic copies count in statistics but never as feedback targets or submissions', () => {
  const records = [{ ...automatic, statistics: true }];
  const data = model(records);
  assert.equal(data.summary.recordCount, 1);
  assert.equal(data.summary.pendingFeedbackCount, 0);
  assert.equal(data.students[0].sharedCount, 1);
  assert.equal(data.students[0].submissionCount, 0);
  assert.equal(data.students[0].pendingFeedbackCount, 0);
  assert.equal(data.daily[0].participantCount, 1);
  assert.equal(data.comparison.recordDelta, 1);
  assert.deepEqual(data.emotionDistribution, [{ label: '기대돼요', count: 1 }]);
  assert.match(render('overview', records), /기대돼요/);
  assert.match(render('student', records), /통계 포함/);
  for (const page of ['feedback', 'submissions'])
    assert.doesNotMatch(render(page, records), /기대돼요|auto:r1|id="feedback-form"/);
  for (const filter of ['pending', 'done'])
    assert.doesNotMatch(render('shared', records, filter), /기대돼요|auto:r1/);
});

test('extra fields are discarded before rendering and only shared color or emotions are shown', () => {
  const expanded = {
    ...automatic,
    statistics: true,
    emotions: ['<가상>'],
    title: 'PRIVATE_TITLE',
    body: 'PRIVATE_BODY',
    colorName: 'PRIVATE_LABEL',
    photo: 'PRIVATE_IMAGE',
    photoDescription: 'PRIVATE_DESCRIPTION',
    feedback: 'PRIVATE_COMMENT',
    persistedFeedback: 'PRIVATE_PERSISTED',
    aiConversation: 'PRIVATE_CHAT',
    summary: 'PRIVATE_SUMMARY',
    feedbackEditable: true,
  };
  const records = [expanded];
  assert.doesNotMatch(JSON.stringify(model(records)), /PRIVATE_/);
  for (const page of ['overview', 'student', 'shared']) {
    const html = render(page, records);
    assert.doesNotMatch(html, /PRIVATE_|<가상>|<img|id="feedback-form"/);
    assert.match(html, /&lt;가상&gt;/);
  }
  assert.doesNotMatch(render('student', [{ ...expanded, color: '' }]), /record-swatch/);
  assert.doesNotMatch(render('shared', [{ ...expanded, emotions: [] }]), /가상&gt;/);
});

test('out-of-scope automatic records disappear, and an unrelated submission retains its own feedback form', () => {
  for (const patch of [
    { studentId: 'other' },
    { shared: false },
    { active: false },
    { sharedForCurrentTeacher: false },
    { temporary: true },
    { autoShared: false },
    { sourceType: 'shared' },
    { color: '', emotions: [] },
  ]) {
    const records = [{ ...automatic, ...patch }];
    assert.equal(model(records).copies.length, 0);
    assert.doesNotMatch(render('student', records), /자동 공유|기대돼요/);
  }
  const submission = {
    ...automatic,
    autoShared: false,
    sourceType: 'submission',
    id: 'submission:activity:r1',
    shared: false,
    submitted: true,
    body: '제출한 글',
    feedback: '',
  };
  const records = [automatic, submission];
  assert.equal(model(records).summary.pendingFeedbackCount, 1);
  assert.match(render('student', records), /id="feedback-form" data-id="submission:activity:r1"/);
  assert.match(render('feedback', records), /제출한 글/);
  assert.doesNotMatch(render('feedback', records), /auto:r1/);
});
