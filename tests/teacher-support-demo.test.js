import test from 'node:test';
import assert from 'node:assert/strict';
import { dateKey } from '../src/data.js';
import { createRoleDemoData } from '../src/demo-role-data.js';
import {
  assessSyntheticSupport,
  createTeacherSupportDemo,
  DEMO_SUPPORT_STATUSES,
} from '../src/teacher-support-demo.js';
import { renderTeacherAlerts, renderStudentHelpDemo } from '../src/views/teacher-support.js';

const source = (overrides = {}) => ({
  id: 'shared-1',
  classId: 'class-1',
  studentId: 'student-1',
  date: dateKey(),
  demo: true,
  active: true,
  shared: true,
  submitted: false,
  studentRequestedHelp: true,
  demoSupportScenario: 'safety-request',
  body: 'SYNTHETIC_PRIVATE_BODY_NOT_FOR_ALERT',
  feedback: 'PRESERVE_FEEDBACK',
  ...overrides,
});
const options = records => ({
  records,
  students: [{ id: 'student-1', name: '가상 학생' }],
  classId: 'class-1',
  period: 'day',
  anchor: dateKey(),
});
const fixedClock = () => '2026-12-06T03:00:00.000Z';

test('three declared, consented synthetic scenarios create distinct support categories', () => {
  assert.equal(assessSyntheticSupport(source()).kind, 'safety');
  assert.equal(
    assessSyntheticSupport(source({ demoSupportScenario: 'repeated-bullying' })).kind,
    'relationship',
  );
  assert.equal(
    assessSyntheticSupport(source({ demoSupportScenario: 'explicit-help' })).kind,
    'help',
  );
});
test('body keywords, quotations and negations are never an alert classifier', () => {
  for (const demoSupportScenario of ['quoted', 'negated', 'ordinary', '']) {
    assert.equal(
      assessSyntheticSupport(
        source({
          demoSupportScenario,
          body: '가상 인용·부정 문장: 자해라는 단어를 읽었고 지금 그런 생각은 없어요.',
        }),
      ),
      null,
    );
  }
  assert.equal(assessSyntheticSupport(source({ studentRequestedHelp: false })), null);
});
test('private, withdrawn and non-demo inputs cannot create support alerts', () => {
  for (const fields of [{ shared: false, submitted: false }, { active: false }, { demo: false }])
    assert.equal(assessSyntheticSupport(source(fields)), null);
});
test('visible alerts require matching class, active consent, roster and calendar range', () => {
  const support = createTeacherSupportDemo(),
    records = [
      source(),
      source({ id: 'other-class', classId: 'class-2' }),
      source({ id: 'other-student', studentId: 'student-2' }),
      source({ id: 'old', date: dateKey(-1) }),
    ];
  assert.deepEqual(
    support.getAlerts(options(records)).map(alert => alert.sourceId),
    ['shared-1'],
  );
  assert.deepEqual(support.getAlerts({ ...options(records), classId: 'empty', students: [] }), []);
  assert.deepEqual(support.getAlerts({ ...options(records), anchor: 'invalid' }), []);
});
test('alert projections contain neither source body, feedback, colour nor photographs', () => {
  const support = createTeacherSupportDemo(),
    alerts = support.getAlerts(
      options([
        source({
          color: '#000000',
          photo: 'PRIVATE_IMAGE',
          email: 'PRIVATE_EMAIL',
          token: 'PRIVATE_TOKEN',
        }),
      ]),
    );
  const encoded = JSON.stringify(alerts);
  for (const privateValue of [
    'SYNTHETIC_PRIVATE_BODY_NOT_FOR_ALERT',
    'PRESERVE_FEEDBACK',
    'PRIVATE_IMAGE',
    'PRIVATE_EMAIL',
    'PRIVATE_TOKEN',
    '#000000',
  ])
    assert.ok(!encoded.includes(privateValue));
  alerts[0].history.push('CLIENT_MUTATION');
  assert.deepEqual(support.getAlerts(options([source()]))[0].history, []);
});
test('teacher status changes require a reason and retain previous/new state and time', () => {
  const support = createTeacherSupportDemo({ clock: fixedClock }),
    visibleAlerts = support.getAlerts(options([source()])),
    id = visibleAlerts[0].id;
  assert.equal(support.update({ id, status: 'acknowledged', reason: '', visibleAlerts }).ok, false);
  assert.equal(
    support.update({ id, status: 'unknown', reason: '직접 확인', visibleAlerts }).ok,
    false,
  );
  assert.equal(
    support.update({
      id,
      status: 'acknowledged',
      reason: '직접 만나 안전 확인을 진행할 계획',
      visibleAlerts,
    }).ok,
    true,
  );
  const updated = support.getAlerts(options([source()]))[0];
  assert.equal(updated.status, 'acknowledged');
  assert.deepEqual(updated.history, [
    {
      from: 'unreviewed',
      to: 'acknowledged',
      reason: '직접 만나 안전 확인을 진행할 계획',
      at: fixedClock(),
      actor: '가상 담당 교사',
    },
  ]);
});
test('withdrawal removes derived alerts and rejects a stale status form while preserving copies', () => {
  const support = createTeacherSupportDemo(),
    record = source(),
    before = structuredClone(record),
    alerts = support.getAlerts(options([record]));
  record.active = false;
  const current = support.getAlerts(options([record]));
  assert.deepEqual(current, []);
  assert.equal(
    support.update({
      id: alerts[0].id,
      status: 'completed',
      reason: '이전 화면 요청',
      visibleAlerts: current,
    }).ok,
    false,
  );
  assert.equal(record.body, before.body);
  assert.equal(record.feedback, before.feedback);
  record.active = true;
  assert.equal(support.getAlerts(options([record])).length, 1);
});
test('explicit help requires active target class, matching roster, message and voluntary consent', () => {
  const support = createTeacherSupportDemo(),
    input = {
      classId: 'class-1',
      studentId: 'student-1',
      message: '상담할 시간을 부탁해요.',
      consent: true,
      classes: [{ id: 'class-1', status: 'active' }],
      students: [{ id: 'student-1' }],
    };
  for (const changes of [
    { consent: false },
    { message: '' },
    { message: '가'.repeat(401) },
    { classes: [] },
    { students: [] },
    { classes: [{ id: 'class-1', status: 'inactive' }] },
  ])
    assert.equal(support.submitHelp({ ...input, ...changes }).ok, false);
  assert.equal(support.submitHelp(input).ok, true);
});
test('explicit help whitelists only the student-selected request and can be withdrawn locally', () => {
  const support = createTeacherSupportDemo({ clock: fixedClock }),
    result = support.submitHelp({
      classId: 'class-1',
      studentId: 'student-1',
      message: '직접 고른 가상 도움 요청',
      consent: true,
      classes: [{ id: 'class-1', status: 'active' }],
      students: [{ id: 'student-1' }],
      chat: 'NEVER_ATTACH_CHAT',
      photo: 'NEVER_ATTACH_PHOTO',
      token: 'NEVER_ATTACH_TOKEN',
    });
  const alerts = support.getAlerts(options([]));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].explanation, '직접 고른 가상 도움 요청');
  assert.ok(!JSON.stringify(alerts).includes('NEVER_ATTACH'));
  assert.equal(support.withdrawHelp(result.id), true);
  assert.deepEqual(support.getAlerts(options([])), []);
});
test('tab reset removes explicit help and status histories without persistent storage', () => {
  const support = createTeacherSupportDemo(),
    alert = support.getAlerts(options([source()]))[0];
  support.update({
    id: alert.id,
    status: 'completed',
    reason: '가상 확인 완료',
    visibleAlerts: [alert],
  });
  support.reset();
  const next = support.getAlerts(options([source()]))[0];
  assert.equal(next.status, 'unreviewed');
  assert.deepEqual(next.history, []);
});
test('support view escapes selected messages and exposes reason-required status history', () => {
  const alert = {
    ...source(),
    sourceId: 'shared-1',
    sourceKind: 'share',
    kind: 'help',
    label: '직접 도움 요청',
    explanation: '<img src=x onerror=evil()>',
    status: 'unreviewed',
    history: [],
  };
  const html = renderTeacherAlerts({
    alerts: [alert],
    students: [{ id: 'student-1', name: '<script>이름</script>' }],
    selectedId: alert.id,
    demo: true,
  });
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('support-update-form'));
  assert.ok(html.includes('maxlength="400" required'));
  for (const value of Object.keys(DEMO_SUPPORT_STATUSES))
    assert.ok(html.includes(`value="${value}"`));
  assert.ok(html.includes('실제 학생을 감시하거나 교사에게 알림을 보내지 않습니다.'));
});
test('student help view describes voluntary disclosure and urgent help limitations explicitly', () => {
  const html = renderStudentHelpDemo({
    classes: [{ id: 'class-1', name: '가상 학급' }],
    message: '<private>',
  });
  for (const text of [
    '실제 교사에게 전달되지 않으며',
    '긴급 대응을 보장하지 않습니다',
    '자발적으로 동의',
    '자동으로 첨부하지 않습니다',
    'help-class',
    'help-message',
    'help-consent',
  ])
    assert.ok(html.includes(text));
  assert.ok(html.includes('&lt;private&gt;'));
  assert.ok(!html.includes('fetch('));
});
test('teacher fixtures separate two assigned classes and retain no private records', () => {
  const data = createRoleDemoData(),
    teacher = data.users.find(user => user.uid === 'demo-teacher');
  assert.equal(teacher.classes.length, 2);
  assert.equal(
    data.users.filter(
      user => user.role === 'student' && user.classes.some(c => c.id === 'demo-class-2'),
    ).length,
    0,
  );
  assert.ok(
    data.sharedCopies.every(
      record =>
        record.classId === 'demo-class-1' && (record.shared || record.submitted) && !record.photo,
    ),
  );
  const support = createTeacherSupportDemo(),
    alerts = support.getAlerts({
      records: data.sharedCopies,
      students: data.students,
      classId: 'demo-class-1',
      period: 'day',
      anchor: dateKey(),
    });
  assert.equal(alerts.length, 3);
});
