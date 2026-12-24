// 가입·승인 개편 v2 4단계 in the browser: 내 수업 학급 of an approved teacher (빼기, 반 더하기,
// 과목 더하기, 바뀌는 점 보기, 변경 신청 보내기, 신청 취소), the card hidden with the staff menus
// off, read-only with another open request, and the administrator's preview of a 교과 학급 변경
// (이미 반영됨, 다른 과목에 남아요, the check of duties changed after the request). A fake
// class-requests server answers here; the real server is tested in tests/subject-update.test.js.
// Synthetic classes and people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliedMessage, createClassRequestsController } from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { createStaffAdminController } from '../src/staff-admin.js';
import { renderStaffDuties } from '../src/views/staff-admin.js';
import { schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 24, 3);
const year = schoolYearOf(ms);
const rooms = [
  { id: 'c1', name: '가상 1학년 2반', year, grade: 10, section: '2' },
  { id: 'c2', name: '가상 2학년 3반', year, grade: 11, section: '3' },
  { id: 'c3', name: '가상 3학년 1반', year, grade: 12, section: '1' },
];
const labels = Object.fromEntries(rooms.map(room => [room.id, room.name]));
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const subjectRow = (extra = {}) => ({
  id: '44444444-0000-4000-8000-000000000001',
  kind: 'subject-update',
  status: 'pending',
  currentRole: 'teacher',
  currentClasses: [],
  fromClass: null,
  toClass: null,
  changes: [{ subject: '전기전자', add: ['c3'], remove: ['c1'] }],
  baseVersion: 1,
  labels,
  before: [{ subject: '전기전자', classIds: ['c1', 'c2'] }],
  createdAt: ms - 3600000,
  decidedAt: null,
  reason: '',
  ...extra,
});

// The teacher's fake server: 전기전자 in c1·c2, 신재생에너지 in c2 (version 1).
function teacherServer({ others = [], state = {}, answers = {} } = {}) {
  const calls = [];
  let open = null;
  const send = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    const answer = answers[body.action]?.(body);
    if (answer) return answer;
    if (body.action === 'mine')
      return json(200, {
        role: 'teacher',
        classes: [],
        assigned: [rooms[0]],
        requests: [...others, ...(open ? [open] : [])],
      });
    if (body.action === 'subject-state')
      return json(200, {
        version: 1,
        subjects: [
          { subject: '전기전자', classIds: ['c1', 'c2'] },
          { subject: '신재생에너지', classIds: ['c2'] },
        ],
        classes: rooms,
        labels,
        open,
        limits: { subjects: 5, classes: 30 },
        ...state,
      });
    if (body.action === 'submit') {
      open = subjectRow({ changes: body.changes, baseVersion: body.baseVersion });
      return json(200, { ok: true });
    }
    if (body.action === 'cancel') {
      open = null;
      return json(200, { ok: true });
    }
    return json(400, { code: 'INVALID_REQUEST' });
  };
  return { calls, send };
}
// The administrator's fake server: one pending 교과 학급 변경 and its preview.
function adminServer(plan, { approve } = {}) {
  const calls = [];
  const row = {
    ...subjectRow(),
    requester: { uid: 'u-teacher', displayName: '', email: 'teacher@example.test' },
  };
  const send = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.action === 'list')
      return json(200, { role: 'admin', classes: rooms, assigned: [], requests: [row] });
    if (body.action === 'preview') return json(200, { request: row, review: 'r'.repeat(64), plan });
    if (body.action === 'approve') return approve(body);
    return json(400, { code: 'INVALID_REQUEST' });
  };
  return { calls, send, row };
}
const controller = (send, options = {}) =>
  createClassRequestsController({
    getToken: async () => 'synthetic',
    send,
    now: () => ms,
    clock: () => 0,
    wait: async () => {},
    onChange() {},
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
    canUseSubjects: () => true,
    ...options,
  });
const settle = async c => {
  for (let n = 0; n < 50; n++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!c.state.busy && !c.state.subjectUpdate.busy) return;
  }
};
const render = c => renderClassRequests(c.state, ms);
const typed = (field, value, extra = {}) => ({
  type: 'input',
  isComposing: false,
  target: { value, dataset: { requestField: field, ...extra } },
});
const picked = (field, value, extra = {}) => ({
  target: { value, dataset: { requestField: field, ...extra } },
});

test('the teacher card marks classes and sends only the differences once', async () => {
  const server = teacherServer();
  const c = controller(server.send);
  c.reset('teacher');
  await c.act('refresh');
  await settle(c);
  assert.deepEqual(
    server.calls.map(body => body.action).filter(action => action !== 'profile-status'),
    ['mine', 'subject-state'],
  );
  let html = render(c);
  assert.match(html, /id="subject-update-card"/);
  assert.match(html, /<h3 id="subject-update-title">내 수업 학급<\/h3>/);
  assert.match(html, /id="subject-update-reload"/);
  // Stored subjects in one order: 신재생에너지 then 전기전자 (index 0 and 1).
  assert.match(html, /data-subject-remove="1:c1"[^>]*>빼기</);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /id="subject-update-add-0"/);
  assert.match(html, /data-subject-add="0"/);
  assert.match(html, /id="subject-update-new-name"[^>]*maxlength="20"/);
  assert.doesNotMatch(html, /id="subject-update-submit"/);

  // 빼기 c1 from 전기전자, 반 더하기 c3 to 전기전자, a new subject 정보통신 in c1.
  await c.act('subject-update-remove', '1:c1');
  html = render(c);
  assert.match(html, /id="subject-update-remove-1-c1"[^>]*aria-pressed="true"[^>]*>빼기 취소</);
  c.change(picked('subject-update-pick', 'c3', { index: '1' }));
  await c.act('subject-update-add', '1');
  assert.match(render(c), /data-subject-add-undo="1:c3"[^>]*>더하기 취소</);
  c.input(typed('subject-update-name', '정보통신'));
  c.change(picked('subject-update-new-class', 'c1'));
  await c.act('subject-update-new');
  html = render(c);
  assert.match(html, /<legend>정보통신 <span class="tag">새 과목<\/span><\/legend>/);

  await c.act('subject-update-preview');
  html = render(c);
  assert.match(html, /id="subject-update-review"/);
  assert.match(html, /더하는 학급/);
  assert.match(html, /빼는 학급/);
  // c1 stays with 정보통신, so subject access to it does not end.
  assert.match(
    html,
    /전기전자<\/span> · 가상 1학년 2반 <span class="record-meta">다른 과목에 남아요/,
  );
  assert.doesNotMatch(html, /교과 조회가 끝나는 학급/);
  assert.match(html, /관리자가 승인하면 바뀌어요. 그 전에는 지금 학급 그대로예요./);
  assert.match(html, /id="subject-update-submit"/);

  await c.act('subject-update-submit');
  await settle(c);
  const submit = server.calls.find(body => body.action === 'submit');
  assert.deepEqual(submit, {
    action: 'submit',
    kind: 'subject-update',
    changes: [
      { subject: '전기전자', add: ['c3'], remove: ['c1'] },
      { subject: '정보통신', add: ['c1'], remove: [] },
    ],
    baseVersion: 1,
  });
  html = render(c);
  assert.match(html, /변경 신청을 보냈어요. 관리자가 승인하면 바뀌어요./);
  assert.match(html, /보낸 변경 신청/);
  assert.match(html, /id="subject-update-cancel"/);
  // Nothing can be marked while the request waits; it is not a second generic request card.
  assert.doesNotMatch(html, /id="subject-update-preview"/);
  assert.doesNotMatch(html, /data-subject-remove=/);
  assert.equal((html.match(/data-kind="subject-update"/g) || []).length, 0);

  await c.act('subject-update-cancel');
  await settle(c);
  const cancel = server.calls.find(body => body.action === 'cancel');
  assert.deepEqual(cancel, { action: 'cancel', id: '44444444-0000-4000-8000-000000000001' });
  assert.match(render(c), /변경 신청을 취소했어요./);
  assert.match(render(c), /id="subject-update-preview"/);
});

test('a removal that ends subject access says so; a change without differences is not sent', async () => {
  const server = teacherServer();
  const c = controller(server.send);
  c.reset('teacher');
  await c.act('refresh');
  await settle(c);
  await c.act('subject-update-preview');
  assert.match(render(c), /바뀌는 점이 없어요./);
  assert.match(render(c), /id="subject-update-error"[^>]*role="alert"/);
  await c.act('subject-update-remove', '1:c1');
  await c.act('subject-update-preview');
  const html = render(c);
  assert.match(html, /교과 조회가 끝나는 학급/);
  assert.match(html, /이 학급의 수업 분위기를 더 볼 수 없어요./);
  // A new mark drops the review: 바뀌는 점 보기 again before sending.
  await c.act('subject-update-remove', '1:c1');
  assert.doesNotMatch(render(c), /id="subject-update-review"/);
  await c.act('subject-update-submit');
  assert.equal(server.calls.filter(body => body.action === 'submit').length, 0);
});

test('the server refusals show short texts; the card is hidden with the staff menus off', async () => {
  const stale = teacherServer({
    answers: { submit: () => json(409, { code: 'STALE_REQUEST' }) },
  });
  const c = controller(stale.send);
  c.reset('teacher');
  await c.act('refresh');
  await settle(c);
  await c.act('subject-update-remove', '1:c2');
  await c.act('subject-update-preview');
  await c.act('subject-update-submit');
  await settle(c);
  assert.match(render(c), /수업 학급이 그 사이 바뀌었어요. 다시 불러온 뒤 고쳐 주세요./);

  const pending = teacherServer({
    answers: { submit: () => json(409, { code: 'REQUEST_PENDING' }) },
  });
  const d = controller(pending.send);
  d.reset('teacher');
  await d.act('refresh');
  await settle(d);
  await d.act('subject-update-remove', '1:c2');
  await d.act('subject-update-preview');
  await d.act('subject-update-submit');
  await settle(d);
  assert.match(render(d), /이미 처리 중인 신청이 있어요. 그 신청이 끝난 뒤 보내 주세요./);

  const off = teacherServer();
  const e = controller(off.send, { canUseSubjects: () => false });
  e.reset('teacher');
  await e.act('refresh');
  await settle(e);
  assert.equal(off.calls.filter(body => body.action === 'subject-state').length, 0);
  assert.doesNotMatch(render(e), /subject-update-card/);
});

test('another open request of the account leaves the card read-only', async () => {
  const other = {
    id: '55555555-0000-4000-8000-000000000001',
    kind: 'teacher-assign',
    status: 'pending',
    currentRole: 'teacher',
    currentClasses: [rooms[0]],
    fromClass: null,
    toClass: rooms[1],
    createdAt: ms - 60000,
    decidedAt: null,
    reason: '',
  };
  const server = teacherServer({ others: [other] });
  const c = controller(server.send);
  c.reset('teacher');
  await c.act('refresh');
  await settle(c);
  const html = render(c);
  assert.match(html, /처리 중인 신청이 끝나면 보낼 수 있어요./);
  assert.doesNotMatch(html, /id="subject-update-preview"/);
  assert.doesNotMatch(html, /id="subject-update-new-name"/);
  await c.act('subject-update-remove', '1:c1');
  assert.deepEqual(c.state.subjectUpdate.rows[1].remove, []);
});

test('an empty duty list still lets a teacher add a subject', async () => {
  const server = teacherServer({ state: { version: 0, subjects: [], labels: {} } });
  const c = controller(server.send);
  c.reset('teacher');
  await c.act('refresh');
  await settle(c);
  assert.match(render(c), /아직 등록된 수업 학급이 없어요./);
  await c.act('subject-update-new');
  assert.match(render(c), /과목 이름을 적어 주세요./);
  assert.match(render(c), /id="subject-update-new-name"[^>]*aria-invalid="true"/);
});

const changedPlan = {
  kind: 'subject-update',
  before: [{ subject: '전기전자', classes: [{ id: 'c2', name: '가상 2학년 3반' }] }],
  after: [{ subject: '전기전자', classes: [{ id: 'c2', name: '가상 2학년 3반' }] }],
  added: [{ subject: '전기전자', id: 'c3', name: '가상 3학년 1반', already: false }],
  removed: [{ subject: '전기전자', id: 'c1', name: '가상 1학년 2반', already: true, keeps: false }],
  lostAccess: [],
  changedSince: true,
  version: 3,
};

test('the administrator confirms duties changed after the request before approving', async () => {
  let answer = () => json(409, { code: 'DUTY_CHANGED' });
  const server = adminServer(changedPlan, { approve: body => answer(body) });
  const c = controller(server.send);
  c.reset('admin');
  await c.act('refresh');
  await settle(c);
  const id = server.row.id;
  let html = render(c);
  assert.match(html, /교과 학급 변경/);
  // Never in a bulk approval.
  assert.doesNotMatch(html, new RegExp('id="request-select-' + id));

  await c.act('row-open', id);
  await c.act('preview', id);
  await settle(c);
  html = render(c);
  assert.match(html, /지금 교과/);
  assert.match(html, /승인 후/);
  assert.match(
    html,
    /신청 뒤 이 교사의 업무가 바뀌었어요. 아래는 지금 업무에 신청한 차이만 다시 적용한 결과예요./,
  );
  assert.match(html, new RegExp('id="request-duty-confirm-' + id + '"'));
  assert.match(html, /바뀐 업무를 보고 확인했어요/);
  assert.match(html, /<li class="is-already">[^]*?이미 반영됨/);

  c.input(typed('reason', '수업 학급 확인', { id }));
  await c.act('approve', id);
  await settle(c);
  let approve = server.calls.filter(body => body.action === 'approve').at(-1);
  assert.equal('dutyConfirmed' in approve, false);
  html = render(c);
  assert.match(
    html,
    /신청 뒤 이 교사의 업무가 바뀌었어요. 바뀐 내용을 보고 확인란을 체크해 주세요./,
  );
  assert.equal(c.state.preview?.request?.id, id);

  c.change(picked('duty-confirm', 'on', { id }));
  assert.equal(c.state.preview.dutyConfirmed, false);
  c.change({ target: { checked: true, dataset: { requestField: 'duty-confirm', id } } });
  assert.equal(c.state.preview.dutyConfirmed, true);
  answer = () => json(200, { ok: true, applied: { added: 1, removed: 0 } });
  await c.act('approve', id);
  await settle(c);
  approve = server.calls.filter(body => body.action === 'approve').at(-1);
  assert.equal(approve.dutyConfirmed, true);
  assert.equal(approve.review, 'r'.repeat(64));
  assert.match(render(c), /승인을 완료했어요. 수업 학급 1개를 더했어요./);
});

test('an approval without changed duties sends no dutyConfirmed; subject texts for refusals', async () => {
  const plan = {
    ...changedPlan,
    removed: [
      { subject: '전기전자', id: 'c1', name: '가상 1학년 2반', already: false, keeps: true },
    ],
    lostAccess: [{ id: 'c2', name: '가상 2학년 3반' }],
    changedSince: false,
  };
  const server = adminServer(plan, {
    approve: () => json(409, { code: 'STALE_REQUEST' }),
  });
  const c = controller(server.send);
  c.reset('admin');
  await c.act('refresh');
  await settle(c);
  const id = server.row.id;
  await c.act('row-open', id);
  await c.act('preview', id);
  await settle(c);
  const html = render(c);
  assert.doesNotMatch(html, /request-duty-confirm-/);
  assert.match(html, /다른 과목에 남아요/);
  assert.match(html, /교과 조회가 끝나는 학급/);
  c.input(typed('reason', '수업 학급 확인', { id }));
  await c.act('approve', id);
  await settle(c);
  const approve = server.calls.find(body => body.action === 'approve');
  assert.equal('dutyConfirmed' in approve, false);
  assert.match(
    render(c),
    /미리보기 뒤에 이 교사의 업무가 바뀌었어요. 승인 미리보기를 다시 눌러 주세요./,
  );
});

test('the request card before a preview shows the change against the duties of that time', () => {
  const html = renderClassRequests(
    {
      role: 'teacher',
      loaded: true,
      requests: [subjectRow({ status: 'approved', decidedAt: ms, reason: '확인' })],
      assigned: [],
      classes: [],
      subjectsOn: false,
    },
    ms,
  );
  assert.match(html, /교과 학급 변경/);
  assert.match(html, /신청 당시 교과/);
  assert.match(html, /전기전자 · 가상 1학년 2반, 가상 2학년 3반/);
  assert.match(html, /전기전자 · 가상 2학년 3반, 가상 3학년 1반/);
  assert.match(html, /더하는 학급/);
});

test('appliedMessage says the counts, and the staff duty preview warns of an open request', async () => {
  assert.equal(appliedMessage({ added: 2, removed: 1 }), ' 수업 학급 2개를 더하고 1개를 뺐어요.');
  assert.equal(appliedMessage({ added: 0, removed: 3 }), ' 수업 학급 3개를 뺐어요.');
  assert.equal(appliedMessage({ added: 0, removed: 0 }), '');
  assert.equal(appliedMessage(undefined), '');

  const teacher = {
    uid: 't1',
    name: '가상 선생님',
    email: 'teacher@example.test',
    homeroom: [],
    subjects: [],
    counselor: false,
    tempAdmin: null,
    version: 1,
  };
  let open = true;
  const send = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.action === 'teachers')
      return Response.json({
        teachers: [teacher],
        classes: rooms,
        tempAdminMax: 6,
        tempAdminCount: 0,
      });
    return Response.json({
      review: 'review-1',
      before: { counselor: false },
      after: { counselor: true },
      ...(open ? { openSubjectRequest: true } : {}),
    });
  };
  const c = createStaffAdminController({
    getToken: async () => 'synthetic',
    onChange() {},
    onDenied() {},
    send,
  });
  c.ensure('staff');
  await new Promise(resolve => setTimeout(resolve, 0));
  c.click({ dataset: { staffAction: 'edit', uid: 't1', kind: 'counselor' } });
  await c.click({ dataset: { staffAction: 'preview' } });
  assert.match(
    renderStaffDuties(c.state),
    /id="staff-open-subject-request"[^>]*>이 교사의 교과 학급 변경 신청이 열려 있어요. 저장하면 그 신청은 승인할 때 다시 확인해야 해요./,
  );
  open = false;
  await c.click({ dataset: { staffAction: 'preview' } });
  assert.doesNotMatch(renderStaffDuties(c.state), /staff-open-subject-request/);
});
