// First-login self-report and easy administrator approval in the browser (추가 기능 4;
// docs/ROLES_AND_FIRST_LOGIN_20261220.md). Synthetic people only; the server checks everything
// again (tests/class-requests-profile.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_APPROVAL_REASON,
  approvalExtras,
  createClassRequestsController,
  followUpMessage,
  profileProblem,
  profileRequest,
} from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { blankProfileForm, numberPreview, profileSummary } from '../src/views/first-login.js';
import { requestProfile } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 20, 3);
const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year: 2026, section: '3' };
function controller(send, extra = {}) {
  return createClassRequestsController({
    getToken: async () => 'synthetic',
    send,
    onChange() {},
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
    ...extra,
  });
}
const studentRow = (id, number, name) => ({
  kind: 'student-role',
  id,
  status: 'pending',
  currentRole: 'pending',
  currentClasses: [],
  requester: { uid: 'u-' + id, displayName: '', email: id + '@example.test' },
  profile: requestProfile('student-role', { entryYear: 2025, studentNumber: number, name }, ms),
  suggestion: { status: 'matched', classId: room.id },
  paperConsent: null,
});

test('the first-login form is checked before sending and becomes the request body', () => {
  const form = { ...blankProfileForm(), name: '  ', entryYear: '2025', studentNumber: '20312' };
  assert.equal(profileProblem(form, ms).field, 'name');
  form.name = '가상 하늘';
  form.studentNumber = '40312';
  assert.equal(profileProblem(form, ms).field, 'studentNumber');
  form.studentNumber = '20312';
  assert.equal(profileProblem(form, ms), null);
  assert.deepEqual(profileRequest(form), {
    kind: 'student-role',
    profile: { entryYear: 2025, studentNumber: '20312', name: '가상 하늘' },
  });
  assert.equal(numberPreview(form, ms).text, '2학년 3반 12번');
  assert.equal(numberPreview({ ...form, entryYear: '2026' }, ms).state, 'warn');
  const teacher = {
    ...blankProfileForm(),
    who: 'teacher',
    name: '가상 선생님',
    homeroom: true,
    homeroomGrade: '2',
    homeroomSection: '',
  };
  assert.equal(profileProblem(teacher, ms).field, 'homeroomSection');
  Object.assign(teacher, { homeroomSection: '3', teaches: true, subjectName: '전기전자' });
  assert.equal(profileProblem(teacher, ms).field, 'subjectClass');
  teacher.subjectClasses = ['1-2', '2-3'];
  assert.equal(profileProblem(teacher, ms), null);
  assert.deepEqual(profileRequest(teacher).profile, {
    name: '가상 선생님',
    homeroom: { grade: 2, section: 3 },
    subject: {
      name: '전기전자',
      classes: [
        { grade: 1, section: 2 },
        { grade: 2, section: 3 },
      ],
    },
  });
  assert.match(profileSummary('teacher-role', profileRequest(teacher).profile), /전기전자/);
});

test('a pending user submits the self-report once and an empty or marked-up name never reaches the server', async () => {
  const calls = [];
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'mine') return Response.json({ role: 'pending', requests: [] });
    return Response.json({ ok: true });
  });
  c.reset('pending');
  await c.act('refresh');
  await c.act('submit', undefined, 'student-role');
  assert.equal(calls.length, 1);
  assert.equal(c.state.profileError.field, 'name');
  const type = (field, value, isComposing = false) =>
    c.input({ type: 'input', target: { dataset: { requestField: field }, value }, isComposing });
  type('name', '<b>가상</b> 하늘', true);
  type('studentNumber', '20312');
  c.change({ target: { dataset: { requestField: 'entryYear' }, value: '2025' } });
  await c.act('submit', undefined, 'student-role');
  assert.equal(calls.length, 1);
  assert.equal(c.state.profileError.field, 'name');
  assert.doesNotMatch(renderClassRequests(c.state), /<b>가상/);
  type('name', "가상 O'하늘", true);
  // An administrator-only field is ignored for a pending user.
  c.input({ type: 'input', target: { dataset: { requestField: 'reason', id: 'x' }, value: 'no' } });
  assert.deepEqual(c.state.reasons, {});
  await c.act('submit', undefined, 'student-role');
  assert.deepEqual(calls[1], {
    action: 'submit',
    kind: 'student-role',
    profile: { entryYear: 2025, studentNumber: '20312', name: "가상 O'하늘" },
  });
});

test('one click approves a self-reported student with the suggested class and a default reason', async () => {
  const calls = [];
  const row = studentRow('a', '20312', "가상 O'하늘");
  row.requester.displayName = '<img src=x onerror=bad>';
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: [row], classes: [room] });
    if (body.action === 'preview') return Response.json({ request: row, review: 'hash-a' });
    return Response.json({ ok: true, followUps: { roster: 'done', classroom: 'done' } });
  });
  c.reset('admin');
  await c.act('refresh');
  const html = renderClassRequests(c.state);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /O'하늘/);
  assert.match(html, /O&#39;하늘/);
  assert.match(html, /확인하고 승인/);
  await c.act('preview', 'a');
  assert.deepEqual(calls[1], {
    action: 'preview',
    id: 'a',
    profile: { entryYear: 2025, studentNumber: '20312', name: "가상 O'하늘" },
    classId: room.id,
  });
  await c.act('approve', 'a');
  assert.deepEqual(calls[2], {
    action: 'approve',
    id: 'a',
    review: 'hash-a',
    reason: DEFAULT_APPROVAL_REASON,
    profile: calls[1].profile,
    classId: room.id,
  });
  assert.match(c.state.message, /이름·학번 저장·학급 배정까지 마쳤어요/);
  assert.equal(
    followUpMessage({ roster: 'done', subjects: 'failed:CLASS_NOT_FOUND' }).includes(
      '하지 못했어요',
    ),
    true,
  );
});

test('an edited student number is sent only after it passes the same check as the server', () => {
  const row = studentRow('a', '20312', '가상 하늘');
  assert.equal(approvalExtras({ ...row, profile: null }, {}), null);
  const choice = {
    classId: '',
    subjectClassIds: [],
    name: '가상 하늘',
    studentNumber: '2031',
    entryYear: '2025',
    subjectName: '',
  };
  assert.equal(approvalExtras(row, choice), null);
  choice.studentNumber = '20313';
  assert.deepEqual(approvalExtras(row, choice), {
    profile: { entryYear: 2025, studentNumber: '20313', name: '가상 하늘' },
  });
});

test('bulk approval previews first, approves one at a time and stops on an unknown result', async () => {
  const rows = [
    studentRow('a', '20312', '가상 하나'),
    studentRow('b', '20313', '가상 두리'),
    studentRow('c', '20314', '가상 세리'),
  ];
  const calls = [];
  let listed = rows;
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: listed, classes: [room] });
    if (body.action === 'bulk-preview')
      return Response.json({
        items: body.items.map(item =>
          item.id === 'b'
            ? { id: 'b', code: 'REQUEST_NOT_PENDING' }
            : { id: item.id, review: 'r-' + item.id },
        ),
      });
    if (body.id === 'c') return Response.json({ code: 'INTERNAL' }, { status: 500 });
    return Response.json({ ok: true, followUps: { roster: 'done', classroom: 'done' } });
  });
  c.reset('admin');
  await c.act('refresh');
  await c.act('bulk-preview');
  assert.match(c.state.error, /먼저 골라/);
  await c.act('select-all');
  assert.deepEqual(c.state.selected, ['a', 'b', 'c']);
  await c.act('bulk-preview');
  assert.deepEqual(
    calls.at(-1).items.map(item => [item.id, item.classId]),
    [
      ['a', room.id],
      ['b', room.id],
      ['c', room.id],
    ],
  );
  assert.equal(c.state.bulk.items.length, 3);
  listed = [rows[1]];
  await c.act('bulk-approve');
  const approvals = calls.filter(body => body.action === 'approve');
  assert.deepEqual(
    approvals.map(body => [body.id, body.review, body.reason]),
    [
      ['a', 'r-a', DEFAULT_APPROVAL_REASON],
      ['c', 'r-c', DEFAULT_APPROVAL_REASON],
    ],
  );
  assert.match(c.state.message, /1명을 승인했어요/);
  assert.match(c.state.message, /1명은 승인하지 못했어요/);
  assert.match(c.state.message, /남은 신청은 처리하지 않았어요/);
  assert.equal(c.state.bulk, null);
});

test('only self-reported students can be put into a bulk approval', async () => {
  const teacherRow = {
    ...studentRow('t', '20312', '가상 선생님'),
    kind: 'teacher-role',
    profile: requestProfile('teacher-role', { name: '가상 선생님' }, ms),
    suggestion: null,
  };
  const plain = { ...studentRow('p', '20312', '가상'), profile: null, suggestion: null };
  const c = controller(async () =>
    Response.json({ role: 'admin', requests: [teacherRow, plain], classes: [room] }),
  );
  c.reset('admin');
  await c.act('refresh');
  await c.act('select-all');
  assert.deepEqual(c.state.selected, []);
  assert.doesNotMatch(renderClassRequests(c.state), /class-request-bulk-start/);
});
