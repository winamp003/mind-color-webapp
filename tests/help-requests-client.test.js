// Stage 8 help requests in the browser (docs/HELP_REQUESTS_20261220.md): honest statuses, the
// emergency numbers for "지금 도움이 필요해요", nothing attached automatically, drafts forgotten on
// reset, the teacher's confirmation steps, the entry in the help area and the DEV demo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHelpRequestsController, focusHelpResult } from '../src/help-requests.js';
import { renderStudentHelp, renderHelpInbox } from '../src/views/help-requests.js';
import { renderHelpContacts } from '../src/views/help-contacts.js';
import { resolveRoute, appNav } from '../src/app/routes.js';
import { createHelpRequestsDemo } from '../src/demo-help-requests.js';
import {
  HELP_STUDENT_STATUS,
  planHelpCreate,
  helpCreateInput,
  staffNextStatuses,
  applyHelpStatus,
  studentHelpView,
} from '../src/help-request-policy.js';

const T0 = Date.parse('2026-12-21T01:00:00Z');
const student = (overrides = {}) => ({
  loaded: true,
  loading: false,
  error: '',
  unavailable: false,
  requests: [],
  draft: { type: '', message: '', presets: [] },
  sending: false,
  result: null,
  note: { id: '', text: '', busy: false, error: '' },
  cancel: { id: '', busy: false, error: '' },
  ...overrides,
});
const view = (type, status, extra = {}) => ({
  id: '00000000-0000-4000-8000-00000000000' + (extra.n || 1),
  type,
  status,
  createdAt: T0,
  statusAt: T0,
  message: '',
  presets: [],
  notes: [],
  canNote: ['open', 'acknowledged', 'in_progress', 'referred'].includes(status),
  canCancel: ['open', 'acknowledged', 'in_progress', 'referred'].includes(status),
  ...extra,
});
const numbers = ['tel:112', 'tel:119', 'tel:1388', 'tel:109'];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const button = dataset => ({ dataset });
const field = (helpField, value, extra = {}) => ({
  type: 'input',
  target: { dataset: { helpField, ...extra }, value, checked: extra.checked },
});

test('"지금 도움이 필요해요" shows the emergency numbers before anything is sent', () => {
  const html = renderStudentHelp(student({ draft: { type: 'urgent', message: '', presets: [] } }));
  for (const number of numbers) assert.match(html, new RegExp('href="' + number + '"'));
  assert.match(html, /이 앱은 바로 답하지 못할 수 있어요\. 급하면 지금 전화해 주세요\./);
  // The numbers come before the message box and the send button.
  assert.ok(html.indexOf('tel:112') < html.indexOf('id="help-message"'));
  assert.ok(html.indexOf('tel:112') < html.indexOf('data-help-action="send"'));
  // Never a promise of a real-time answer.
  assert.doesNotMatch(html, /바로 답해|즉시 답|실시간으로 확인|24시간 대응/);
  // The other kinds do not show the emergency box until chosen, but keep 1388 and 109 below.
  const calm = renderStudentHelp(
    student({ draft: { type: 'homeroom', message: '', presets: [] } }),
  );
  assert.doesNotMatch(calm, /tel:112/);
  assert.match(calm, /tel:1388/);
  assert.match(calm, /담임·상담 선생님/);
});

test('the student page says only what they write is sent, and escapes it', () => {
  const html = renderStudentHelp(
    student({ draft: { type: 'homeroom', message: '<img src=x onerror=1>', presets: ['meet'] } }),
  );
  assert.match(html, /내가 쓴 내용만 전달돼요/);
  assert.match(html, /마음 기록, AI 대화, 사진, 색, 감정은 함께 보내지 않아요/);
  assert.match(html, /&lt;img src=x onerror=1&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /id="help-preset-meet"[^>]*checked/);
  assert.match(html, /받는 사람 · <strong>담임 선생님<\/strong>/);
});

test('statuses are honest: sent is never called delivered, failure says it was not delivered', () => {
  const sent = renderStudentHelp(student({ result: { kind: 'sent', id: 'x', type: 'homeroom' } }));
  assert.match(sent, /보냈어요\.<\/strong> 선생님이 아직 확인하지 않았어요/);
  assert.doesNotMatch(sent, /전달 완료|전달됐어요|확인했어요/);
  const failed = renderStudentHelp(
    student({
      draft: { type: 'homeroom', message: '쓰던 말', presets: [] },
      result: { kind: 'failed', code: 'NO_HOMEROOM', type: 'homeroom' },
    }),
  );
  assert.match(failed, /보내지 못했어요\. 선생님께 전달되지 않았어요\./);
  assert.match(failed, /담임 선생님이 아직 앱에 연결되어 있지 않아요/);
  assert.match(failed, /data-help-action="retry"/);
  for (const number of numbers) assert.match(failed, new RegExp(number));
  // The draft stays so the student can try again.
  assert.match(failed, />쓰던 말<\/textarea>/);
  const network = renderStudentHelp(student({ result: { kind: 'failed', code: '' } }));
  assert.match(network, /전달되지 않았어요/);
  // Each status reads as what happened, nothing more.
  assert.deepEqual(HELP_STUDENT_STATUS, {
    open: '보냈어요 · 선생님이 아직 확인하지 않았어요',
    acknowledged: '선생님이 확인했어요',
    in_progress: '상담 진행 중이에요',
    referred: '상담 선생님께 연결했어요',
    closed: '마무리됐어요',
    cancelled: '내가 취소했어요',
  });
  const list = renderStudentHelp(
    student({
      requests: Object.keys(HELP_STUDENT_STATUS).map((status, index) =>
        view('homeroom', status, { n: index + 1 }),
      ),
    }),
  );
  for (const label of Object.values(HELP_STUDENT_STATUS)) assert.ok(list.includes(label), label);
});

test('while the switch is off the page shows the contacts and a plain line, with nothing to send', () => {
  for (const html of [
    renderStudentHelp(student(), { available: false }),
    renderStudentHelp(student({ unavailable: true })),
  ]) {
    assert.match(html, /앱에서 선생님께 도움을 요청하는 기능은 아직 열리지 않았어요/);
    for (const number of numbers) assert.match(html, new RegExp(number));
    assert.doesNotMatch(html, /data-help-action="send"|<textarea|type="radio"/);
  }
});

test('an open request of the same kind is shown with a follow-up instead of a new form', () => {
  const html = renderStudentHelp(
    student({
      draft: { type: 'counselor', message: '', presets: [] },
      requests: [view('counselor', 'acknowledged')],
    }),
  );
  assert.match(html, /이미 보낸 요청이 있어요/);
  assert.match(html, /data-help-action="note-open"/);
  assert.doesNotMatch(html, /data-help-action="send"/);
});

test('the help area entry: open adds the link, closed says so, left out changes nothing', () => {
  assert.match(renderHelpContacts({ requests: 'open' }), /href="#\/student\/help"/);
  const closed = renderHelpContacts({ requests: 'closed' });
  assert.match(closed, /아직 열리지 않았어요/);
  assert.doesNotMatch(closed, /#\/student\/help/);
  const plain = renderHelpContacts();
  assert.doesNotMatch(plain, /student\/help|아직 열리지/);
  for (const html of [plain, closed])
    assert.match(html, /tel:1388[\s\S]*tel:109[\s\S]*담임·상담 선생님/);
  assert.deepEqual(resolveRoute('#/student/help', 'student', { classes: true }), {
    role: 'student',
    page: 'help',
    id: undefined,
  });
  assert.equal(resolveRoute('#/teacher/help', 'teacher', { classes: true }).page, 'overview');
  const label = help =>
    appNav({ role: 'teacher', classes: true, help }).find(([page]) => page === 'alerts')[2];
  assert.equal(label(true), '도움 요청');
  assert.equal(label(false), '확인 필요 알림');
});

function harness({ role = 'student', answer } = {}) {
  const bodies = [];
  const hints = [];
  const controller = createHelpRequestsController({
    getToken: async () => 'token',
    getRole: () => role,
    onChange: hint => hints.push(hint),
    send: async (url, options) => {
      const body = JSON.parse(options.body);
      bodies.push({ url, body });
      const result = await answer(body);
      if (result instanceof Response) return result;
      return Response.json(result.data ?? {}, { status: result.status ?? 200 });
    },
    now: () => T0,
  });
  return { controller, bodies, hints };
}

test('a request carries only the chosen kind, phrases and text; nothing else is attached', async () => {
  const created = view('urgent', 'open', { message: '도와주세요' });
  const { controller, bodies } = harness({
    answer: body =>
      body.action === 'mine' ? { data: { requests: [] } } : { data: { request: created } },
  });
  controller.ensure('help');
  await tick();
  controller.change({ target: { dataset: { helpField: 'type' }, value: 'urgent' } });
  controller.change({
    target: { dataset: { helpField: 'preset' }, value: 'quiet', checked: true },
  });
  controller.change({ target: { dataset: { helpField: 'preset' }, value: 'meet', checked: true } });
  controller.change({
    target: { dataset: { helpField: 'preset' }, value: 'diagnose', checked: true },
  });
  controller.input(field('message', '  도와주세요\r\n'));
  await controller.click(button({ helpAction: 'send' }));
  await tick();
  const create = bodies.find(item => item.body.action === 'create');
  assert.equal(create.url, '/.netlify/functions/help-requests');
  assert.deepEqual(create.body, {
    action: 'create',
    type: 'urgent',
    message: '도와주세요',
    presets: ['meet', 'quiet'],
  });
  const s = controller.state.student;
  assert.deepEqual(s.result, { kind: 'sent', id: created.id, type: 'urgent' });
  assert.deepEqual(s.draft, { type: '', message: '', presets: [] });
  assert.equal(s.requests[0].id, created.id);
});

test('a failed send keeps the draft and is not delivered; a duplicate shows the open one', async () => {
  let code = 'NO_COUNSELOR';
  const { controller, bodies } = harness({
    answer: body =>
      body.action === 'mine'
        ? { data: { requests: [view('counselor', 'open')] } }
        : { status: 409, data: { code } },
  });
  controller.change({ target: { dataset: { helpField: 'type' }, value: 'counselor' } });
  controller.input(field('message', '쓰던 말'));
  await controller.click(button({ helpAction: 'send' }));
  assert.deepEqual(controller.state.student.result, {
    kind: 'failed',
    code: 'NO_COUNSELOR',
    type: 'counselor',
  });
  assert.equal(controller.state.student.draft.message, '쓰던 말');
  code = 'ALREADY_OPEN';
  await controller.click(button({ helpAction: 'retry' }));
  await tick();
  assert.equal(controller.state.student.result.kind, 'existing');
  assert.ok(bodies.some(item => item.body.action === 'mine'));
  assert.equal(controller.state.student.requests.length, 1);
  // A server with the switch off turns the page to the contacts-only state.
  code = 'HELP_REQUESTS_UNAVAILABLE';
  controller.change({ target: { dataset: { helpField: 'type' }, value: 'homeroom' } });
  await controller.click(button({ helpAction: 'send' }));
  assert.equal(controller.state.student.unavailable, true);
  assert.equal(controller.state.student.result.kind, 'failed');
});

test('reset (logout, account change) forgets drafts and drops a late answer', async () => {
  let release;
  const { controller } = harness({
    answer: () =>
      new Promise(resolve => {
        release = () => resolve(Response.json({ request: view('homeroom', 'open') }));
      }),
  });
  controller.change({ target: { dataset: { helpField: 'type' }, value: 'homeroom' } });
  controller.input(field('message', '비밀'));
  const sending = controller.click(button({ helpAction: 'send' }));
  await tick();
  assert.equal(controller.state.student.sending, true);
  controller.reset();
  release();
  await sending;
  assert.deepEqual(controller.state.student.draft, { type: '', message: '', presets: [] });
  assert.equal(controller.state.student.result, null);
  assert.deepEqual(controller.state.student.requests, []);
  // Teachers cannot drive the student actions, and students cannot drive the staff ones.
  assert.equal(controller.change({ target: { dataset: { helpField: 'other' } } }), false);
});

test('teachers: one click to acknowledge, a confirmation with a note to close or refer', async () => {
  const row = {
    ...view('homeroom', 'open'),
    updatedAt: T0,
    newNote: false,
    student: { name: '가상 학생', label: '1학년 2반 1번' },
    classroom: { id: 'class-1', name: '가상 1학년 2반', grade: 10 },
    via: ['homeroom'],
    next: ['acknowledged', 'in_progress', 'referred', 'closed'],
    history: [],
    staffNotes: [],
  };
  const { controller, bodies } = harness({
    role: 'teacher',
    answer: body =>
      body.action === 'inbox'
        ? {
            data: {
              duties: { homeroom: [row.classroom], counselor: false },
              requests: [row],
              loadedAt: T0,
            },
          }
        : {
            data: {
              request: {
                ...row,
                status: body.status,
                next: body.status === 'closed' ? [] : ['in_progress', 'referred', 'closed'],
              },
            },
          },
  });
  controller.ensure('alerts');
  await tick();
  let html = renderHelpInbox(controller.state.staff);
  assert.match(html, /새 요청 1건/);
  assert.match(html, /가상 학생/);
  assert.match(html, /담임으로 받음/);
  assert.match(html, /앱 밖으로 알림을 보내지 않아요/);
  await controller.click(button({ helpAction: 'status', id: row.id, status: 'acknowledged' }));
  assert.deepEqual(bodies.at(-1).body, {
    action: 'update',
    id: row.id,
    status: 'acknowledged',
    expected: 'open',
    note: '',
  });
  const updates = () => bodies.filter(item => item.body.action === 'update').length;
  // Closing asks first and needs a note.
  await controller.click(button({ helpAction: 'status', id: row.id, status: 'closed' }));
  assert.equal(updates(), 1);
  html = renderHelpInbox(controller.state.staff);
  assert.match(html, /마무리하면 되돌릴 수 없어요/);
  assert.match(html, /id="help-staff-note-[^"]+"[^>]*required/);
  await controller.click(button({ helpAction: 'status-confirm' }));
  assert.equal(updates(), 1);
  assert.match(controller.state.staff.pending.error, /마무리 메모/);
  controller.input(field('staff-note', '면담함', { id: row.id }));
  await controller.click(button({ helpAction: 'status-confirm' }));
  assert.equal(updates(), 2);
  assert.equal(bodies.at(-1).body.note, '면담함');
  assert.equal(controller.state.staff.requests[0].status, 'closed');
  assert.equal(controller.state.staff.pending, null);
});

test('policy: referral only from the homeroom before counselors see it; closed is final', () => {
  const { request } = planHelpCreate(null, helpCreateInput({ type: 'homeroom' }), {
    uid: 'student-a',
    id: 'r1',
    classId: 'class-1',
    now: T0,
  });
  assert.deepEqual(staffNextStatuses(request, ['homeroom']), [
    'acknowledged',
    'in_progress',
    'referred',
    'closed',
  ]);
  assert.deepEqual(staffNextStatuses(request, []), []);
  const referred = applyHelpStatus(request, {
    to: 'referred',
    expected: 'open',
    actorUid: 't',
    via: ['homeroom'],
    now: T0 + 1,
  });
  assert.equal(referred.counselor, true);
  assert.deepEqual(staffNextStatuses(referred, ['counselor']), ['in_progress', 'closed']);
  const closed = applyHelpStatus(referred, {
    to: 'closed',
    expected: 'referred',
    note: '끝',
    actorUid: 't',
    via: ['counselor'],
    now: T0 + 2,
  });
  assert.deepEqual(staffNextStatuses(closed, ['homeroom', 'counselor']), []);
  assert.match(closed.stateKey, /^done-\d{4}-\d{2}$/);
  const seen = studentHelpView(closed);
  assert.equal('staffNotes' in seen || 'history' in seen || 'studentUid' in seen, false);
  assert.equal(seen.statusAt, T0 + 2);
});

test('focus helper is safe without a document', () => {
  assert.doesNotThrow(() => focusHelpResult('result'));
  assert.doesNotThrow(() => focusHelpResult(undefined));
});

test('DEV demo: the student sends, sees the open request, and cancels it in memory', async () => {
  const demo = createHelpRequestsDemo({ role: 'student', now: () => T0 });
  demo.render('help');
  await tick();
  demo.change({ target: { dataset: { helpField: 'type' }, value: 'homeroom' } });
  demo.input(field('message', '체험 메시지'));
  await demo.click({ closest: () => button({ helpAction: 'send' }) });
  assert.equal(demo.state.student.result.kind, 'sent');
  const id = demo.state.student.requests[0].id;
  demo.change({ target: { dataset: { helpField: 'type' }, value: 'homeroom' } });
  assert.match(demo.render('help'), /이미 보낸 요청이 있어요/);
  await demo.click({ closest: () => button({ helpAction: 'cancel-ask', id }) });
  await demo.click({ closest: () => button({ helpAction: 'cancel-confirm' }) });
  assert.equal(demo.state.student.requests[0].status, 'cancelled');
  assert.match(demo.render('help'), /체험용 가상 요청이에요/);
  assert.equal(await demo.click({ closest: () => null }), false);
});

test('DEV demo: the teacher with homeroom and counselor duties sees and moves synthetic requests', async () => {
  const demo = createHelpRequestsDemo({ role: 'teacher', now: () => T0 });
  demo.render('alerts');
  await tick();
  const rows = demo.state.staff.requests;
  assert.deepEqual(
    rows.map(row => row.status),
    ['open', 'open', 'acknowledged'],
  );
  assert.equal(rows[0].type, 'urgent');
  const html = demo.render('alerts');
  assert.match(html, /지금 도움이 필요해요/);
  assert.match(html, /학교의 긴급 대응 절차/);
  await demo.click({
    closest: () => button({ helpAction: 'status', id: rows[1].id, status: 'acknowledged' }),
  });
  assert.equal(demo.state.staff.requests.find(row => row.id === rows[1].id).status, 'acknowledged');
  await demo.click({ closest: () => button({ helpAction: 'staff-view', view: 'done' }) });
  await tick();
  assert.deepEqual(
    demo.state.staff.requests.map(row => row.status),
    ['closed'],
  );
});
