// 가입·승인 개편 v2 3C in the browser: 정보 고치기 (a name only, a class move), 승인 취소, 이어서
// 하기 with the same request ID and body (also after a reload, from the server's record), one
// request for a double click, the account management switch, the notice an account sees once, and
// the first-login screen of an account whose approval was cancelled. A fake class-requests server
// answers here; the real server is tested in tests/account-changes.test.js. Synthetic people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClassRequestsController } from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { requestProfile, schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 23, 3);
const year = schoolYearOf(ms);
// 2학년 03 and 1학년 02 in the 2026 school class table.
const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year, section: '03', status: 'active' };
const room1 = { id: 'c1-2', grade: 10, name: '1학년 2반', year, section: '02', status: 'active' };
const view = ({ id, name, grade, section }) => ({ id, name, year, grade, section });
const requestIds = [
  'dddddddd-0000-4000-8000-000000000001',
  'dddddddd-0000-4000-8000-000000000002',
  'dddddddd-0000-4000-8000-000000000003',
];
const review = 'a'.repeat(64);
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const student = (extra = {}) => ({
  id: '11111111-0000-4000-8000-000000000001',
  kind: 'student-role',
  status: 'approved',
  currentRole: 'pending',
  currentClasses: [],
  requester: { uid: 'u-student', displayName: '', email: 'student@example.test' },
  profile: requestProfile(
    'student-role',
    { grade: 2, section: 3, number: 7, name: '가상 가나' },
    ms,
  ),
  decidedAt: 10,
  reason: '입력한 학교 정보 확인',
  createdAt: 1,
  ...extra,
});
const teacher = (extra = {}) => ({
  id: '22222222-0000-4000-8000-000000000002',
  kind: 'teacher-role',
  status: 'approved',
  currentRole: 'pending',
  currentClasses: [],
  requester: { uid: 'u-teacher', displayName: '', email: 'teacher@example.test' },
  profile: requestProfile(
    'teacher-role',
    {
      name: '가상 선생님',
      homeroom: { grade: 2, section: 3 },
      subjects: [{ name: '전기전자', classes: [{ grade: 2, section: 3 }] }],
    },
    ms,
  ),
  decidedAt: 11,
  reason: '입력한 학교 정보 확인',
  createdAt: 2,
  ...extra,
});
const display = row =>
  row.kind === 'student-role'
    ? {
        role: 'student',
        name: row.profile.name,
        grade: row.profile.grade,
        section: row.profile.section,
        number: row.profile.number,
        studentNumber: row.profile.studentNumber,
        source: 'roster',
      }
    : { role: 'teacher', name: row.profile.name, grade: null, section: null, number: null };

// A fake 3C class-requests server. The administrator's list (approved and closed tabs) carries the
// account's last work as `manage`; manage-apply keeps the work by request ID, and the same request
// ID with the same body continues it. hooks answer an action first (return null to fall through).
function school(rows, { hooks = {}, role = 'admin', mine = [], notices = [] } = {}) {
  const sent = [];
  const server = { ops: {}, heads: {}, notices: [...notices] };
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    const hooked = hooks[body.action]?.(body, server);
    if (hooked) return hooked;
    if (body.action === 'mine')
      return json(200, { role, classes: [], assigned: [], requests: mine });
    if (body.action === 'notices') return json(200, { items: server.notices });
    if (body.action === 'notice-ack') {
      server.notices = server.notices.filter(item => !body.ids.includes(item.id));
      return json(200, { ok: true, left: server.notices.length });
    }
    if (body.action === 'list') {
      const tab = body.tab;
      const shown = rows.filter(row =>
        tab === 'approved'
          ? row.status === 'approved'
          : tab === 'closed'
            ? ['cancelled', 'rejected', 'revoked'].includes(row.status)
            : ['pending', 'processing', 'needs-verification'].includes(row.status),
      );
      return json(200, {
        role: 'admin',
        classes: [room, room1],
        assigned: [],
        list: { tab, size: body.size, sort: body.sort, total: shown.length, start: 0, next: null },
        requests: shown.map(row => {
          const op = server.ops[server.heads[row.requester.uid]];
          return {
            ...row,
            display: display(row),
            ...(op ? { manage: { requestId: op.id, kind: op.kind, state: op.state } } : {}),
          };
        }),
      });
    }
    if (body.action === 'manage-status') {
      const op = server.ops[server.heads[body.uid]];
      return json(200, { operation: op ? { ...op } : null });
    }
    if (body.action === 'manage-apply') {
      const op = server.ops[body.requestId];
      if (op) {
        if (op.fingerprint !== JSON.stringify([body.uid, body.change, body.review]))
          return json(409, { code: 'REQUEST_CONFLICT' });
        for (const step of Object.keys(op.steps)) op.steps[step] = 'done';
        op.state = 'complete';
        return json(200, { operation: { ...op } });
      }
      return json(200, { operation: { ...record(server, body, 'complete') } });
    }
    return json(400, { code: 'INVALID_REQUEST' });
  };
  const ids = [...requestIds];
  const make = (options = {}) => {
    const c = createClassRequestsController({
      getToken: async () => 'synthetic',
      send,
      now: () => ms,
      clock: () => 0,
      wait: async () => {},
      newRequestId: () => ids.shift(),
      onChange() {},
      onApplied() {},
      onDenied() {
        throw Error('unexpected denial');
      },
      canManageAccounts: () => true,
      ...options,
    });
    c.reset(role);
    return c;
  };
  return { make, sent, server, rows };
}
// The work as the server keeps it (accountChanges), with the change and review to send again.
function record(server, body, state, steps = { roster: 'done' }) {
  const op = {
    id: body.requestId,
    uid: body.uid,
    kind: body.change.kind,
    role: 'student',
    state,
    steps: { ...steps },
    closed: { shares: 0, submissions: 0, auto: 0 },
    change: body.change,
    review: body.review,
    fingerprint: JSON.stringify([body.uid, body.change, body.review]),
  };
  server.ops[op.id] = op;
  server.heads[body.uid] = op.id;
  return op;
}
const of = (sent, action) => sent.filter(body => body.action === action);
const ticks = async c => {
  for (let n = 0; n < 50; n++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!c.state.busy) return;
  }
};
const text = html =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const field = (c, name, id, value, extra = {}) =>
  c.input({
    type: 'input',
    isComposing: false,
    target: { dataset: { requestField: name, id }, value, ...extra },
  });
const choose = (c, name, id, value, checked) =>
  c.change({ target: { dataset: { requestField: name, id }, value, checked } });
async function approvedList(s, options) {
  const c = s.make(options);
  await c.act('refresh');
  await c.act('list-tab', 'approved');
  await ticks(c);
  await c.act('list-view', 'full');
  return c;
}
const render = c => renderClassRequests(c.state, ms);
const previewOf = html =>
  html.match(/<section id="request-manage-preview"[\s\S]*?<\/section>/)?.[0] || '';

test('정보 고치기, a name only: the preview says the class and shares stay', async () => {
  const row = student();
  const s = school([row], {
    hooks: {
      'manage-preview': body =>
        json(200, {
          review,
          plan: {
            kind: 'profile',
            role: 'student',
            roster: { changes: [{ field: 'name', before: '가상 가나', after: '가상 가다' }] },
            move: null,
            closes: null,
            homeroom: null,
            subjects: null,
            memberships: null,
            duties: null,
            roleChange: null,
            needsAccountManagement: false,
            sent: body.change,
          },
        }),
    },
  });
  const c = await approvedList(s);
  let html = render(c);
  assert.match(
    html,
    /id="request-manage-edit-11111111-0000-4000-8000-000000000001"[^>]*>정보 고치기</,
  );
  assert.match(
    html,
    /id="request-manage-cancel-11111111-0000-4000-8000-000000000001"[^>]*>승인 취소</,
  );
  await c.act('manage-edit', row.id);
  html = render(c);
  assert.match(html, /id="request-manage-box-11111111-0000-4000-8000-000000000001"/);
  // The name typed with an unfinished Korean syllable stays in the form without a redraw.
  field(c, 'manage-name', row.id, '가상 가ㄷ', { isComposing: true });
  field(c, 'manage-name', row.id, '가상 가다');
  await c.act('manage-preview', row.id);
  const sent = of(s.sent, 'manage-preview');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    action: 'manage-preview',
    uid: 'u-student',
    change: { kind: 'profile', profile: { grade: 2, section: 3, number: 7, name: '가상 가다' } },
  });
  html = render(c);
  const preview = text(previewOf(html));
  assert.match(preview, /이름만 바꿔요\. 학급과 공유는 그대로예요\./);
  assert.doesNotMatch(preview, /닫히는 공유/);
  assert.match(previewOf(html), /id="request-manage-apply"[^>]*>확정</);
});

test('학급 이동: the class is chosen and the preview shows the shares that close', async () => {
  const row = student();
  const s = school([row], {
    hooks: {
      'manage-preview': () =>
        json(200, {
          review,
          plan: {
            kind: 'profile',
            role: 'student',
            roster: {
              changes: [
                { field: 'grade', before: 2, after: 1 },
                { field: 'section', before: 3, after: 2 },
              ],
            },
            move: { from: view(room), to: view(room1) },
            closes: { shares: 3, submissions: 1, auto: 1 },
            homeroom: null,
            subjects: null,
            memberships: null,
            duties: null,
            roleChange: null,
            needsAccountManagement: false,
          },
        }),
    },
  });
  const c = await approvedList(s);
  await c.act('manage-edit', row.id);
  choose(c, 'manage-grade', row.id, '1');
  choose(c, 'manage-section', row.id, '2');
  // The one exact class of the new 학년·반 is chosen.
  assert.equal(c.state.manage.form.classId, room1.id);
  await c.act('manage-preview', row.id);
  assert.deepEqual(of(s.sent, 'manage-preview')[0].change, {
    kind: 'profile',
    profile: { grade: 1, section: 2, number: 7, name: '가상 가나' },
    classId: room1.id,
  });
  const preview = text(previewOf(render(c)));
  assert.match(preview, /학급 이동 · .*2학년 3반 → .*1학년 2반/);
  assert.match(preview, /닫히는 공유 · 개별 공유 3건 · 제출 1건 · 자동 공유 켜짐→꺼짐/);
  assert.match(preview, /새 반에서는 학생이 다시 골라야 공유돼요\./);
  assert.doesNotMatch(preview, /이름만 바꿔요/);
});

test('승인 취소: the preview names the closing shares, the classes let go, the duties and the role', async () => {
  const s = school([student(), teacher()], {
    hooks: {
      'manage-preview': body =>
        json(200, {
          review,
          plan:
            body.uid === 'u-student'
              ? {
                  kind: 'cancel',
                  role: 'student',
                  roster: { changes: [], release: true },
                  move: null,
                  closes: { shares: 2, submissions: 0, auto: 0 },
                  homeroom: null,
                  subjects: null,
                  memberships: [view(room)],
                  duties: null,
                  roleChange: { from: 'student', to: null },
                  needsAccountManagement: true,
                }
              : {
                  kind: 'cancel',
                  role: 'teacher',
                  roster: { changes: [], release: true },
                  move: null,
                  closes: null,
                  homeroom: null,
                  subjects: null,
                  memberships: [view(room)],
                  duties: {
                    subjects: [{ name: '전기전자', classIds: [room.id] }],
                    counselor: true,
                    tempAdmin: null,
                  },
                  roleChange: { from: 'teacher', to: null },
                  needsAccountManagement: true,
                },
        }),
    },
  });
  const c = await approvedList(s);
  await c.act('manage-cancel', student().id);
  assert.deepEqual(of(s.sent, 'manage-preview')[0], {
    action: 'manage-preview',
    uid: 'u-student',
    change: { kind: 'cancel' },
  });
  let html = previewOf(render(c));
  let preview = text(html);
  assert.match(preview, /승인 취소 미리보기/);
  assert.match(preview, /닫히는 공유 · 개별 공유 2건 · 제출 0건 · 자동 공유 꺼져 있음/);
  assert.match(preview, /해제될 학급 · .*2학년 3반/);
  assert.match(preview, /역할을 회수해요\. 학생은 다시 신청할 수 있어요\./);
  assert.match(html, /id="request-manage-apply" class="button danger"[^>]*>승인 취소 확정</);
  await c.act('manage-cancel', teacher().id);
  preview = text(previewOf(render(c)));
  assert.match(preview, /지울 업무 · 교과 전기전자 · 상담/);
  assert.match(preview, /역할을 회수해요\. 선생님은 다시 신청할 수 있어요\./);
});

test('account management off: 승인 취소 is disabled with the note and sends nothing', async () => {
  const row = student();
  const s = school([row]);
  const c = await approvedList(s, { canManageAccounts: () => false });
  const html = render(c);
  assert.match(
    html,
    /id="request-manage-cancel-11111111-0000-4000-8000-000000000001"[^>]*aria-describedby="request-manage-off-[^"]+"[^>]* disabled>승인 취소</,
  );
  assert.match(text(html), /승인 취소는 계정 관리가 켜져 있을 때만 할 수 있어요\./);
  await c.act('manage-cancel', row.id);
  assert.equal(of(s.sent, 'manage-preview').length, 0);
  // 정보 고치기 still works with the switch off.
  assert.doesNotMatch(html, /id="request-manage-edit-[^"]+"[^>]* disabled/);
});

test('account management off on the server only: the preview answer says so', async () => {
  const row = student();
  const s = school([row], {
    hooks: { 'manage-preview': () => json(409, { code: 'ACCOUNT_MANAGEMENT_OFF' }) },
  });
  const c = await approvedList(s);
  await c.act('manage-cancel', row.id);
  assert.match(text(render(c)), /승인 취소는 계정 관리가 켜져 있을 때만 할 수 있어요\./);
  assert.equal(previewOf(render(c)), '');
});

const namePlan = {
  kind: 'profile',
  role: 'student',
  roster: { changes: [{ field: 'name', before: '가상 가나', after: '가상 가다' }] },
  move: null,
  closes: null,
  homeroom: null,
  subjects: null,
  memberships: null,
  duties: null,
  roleChange: null,
  needsAccountManagement: false,
};
async function previewed(s, row, options) {
  const c = await approvedList(s, options);
  await c.act('manage-edit', row.id);
  field(c, 'manage-name', row.id, '가상 가다');
  await c.act('manage-preview', row.id);
  return c;
}

test('a lost answer: 이어서 하기 sends the same request ID and body, and a double click sends one', async () => {
  const row = student();
  let applies = 0;
  const s = school([row], {
    hooks: {
      'manage-preview': () => json(200, { review, plan: namePlan }),
      'manage-apply': (body, server) => {
        applies++;
        // The first answer is lost after the server started the work.
        if (applies === 1) {
          record(server, body, 'running', { roster: 'pending' });
          return json(503, { code: 'UNAVAILABLE' });
        }
        return null;
      },
    },
  });
  const c = await previewed(s, row);
  // Two clicks on 확정 before the answer: one request.
  const first = c.act('manage-apply', row.id);
  const second = c.act('manage-apply', row.id);
  await Promise.all([first, second]);
  await ticks(c);
  assert.equal(of(s.sent, 'manage-apply').length, 1);
  const sentFirst = of(s.sent, 'manage-apply')[0];
  assert.deepEqual(sentFirst, {
    action: 'manage-apply',
    uid: 'u-student',
    change: { kind: 'profile', profile: { grade: 2, section: 3, number: 7, name: '가상 가다' } },
    review,
    requestId: requestIds[0],
  });
  let html = render(c);
  assert.match(
    html,
    /id="request-manage-resume-11111111-0000-4000-8000-000000000001"[^>]*>이어서 하기</,
  );
  // Two clicks on 이어서 하기: one request, the same body.
  await Promise.all([c.act('manage-resume', row.id), c.act('manage-resume', row.id)]);
  await ticks(c);
  const applied = of(s.sent, 'manage-apply');
  assert.equal(applied.length, 2);
  assert.deepEqual(applied[1], sentFirst);
  assert.equal(c.state.message, '정보를 고쳤어요.');
  html = render(c);
  assert.doesNotMatch(html, /관리 작업 미완료/);
});

test('double click on 바뀌는 점 보기 sends one preview', async () => {
  const row = student();
  const s = school([row], {
    hooks: { 'manage-preview': () => json(200, { review, plan: namePlan }) },
  });
  const c = await approvedList(s);
  await c.act('manage-edit', row.id);
  field(c, 'manage-name', row.id, '가상 가다');
  await Promise.all([c.act('manage-preview', row.id), c.act('manage-preview', row.id)]);
  assert.equal(of(s.sent, 'manage-preview').length, 1);
  assert.ok(previewOf(render(c)));
});

test('a 429 waits and sends the same apply again; a partial result keeps the box for 이어서 하기', async () => {
  const row = student();
  let applies = 0;
  const s = school([row], {
    hooks: {
      'manage-preview': () => json(200, { review, plan: namePlan }),
      'manage-apply': (body, server) => {
        applies++;
        if (applies === 1) return json(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '2' });
        if (applies === 2) {
          const op = record(server, body, 'partial', { roster: 'failed:ACCOUNT_CHANGE_BUSY' });
          return json(200, { operation: { ...op } });
        }
        return null;
      },
    },
  });
  const c = await previewed(s, row);
  await c.act('manage-apply', row.id);
  await ticks(c);
  const applied = of(s.sent, 'manage-apply');
  assert.equal(applied.length, 2);
  assert.deepEqual(applied[1], applied[0]);
  const html = render(c);
  const result = text(
    html.match(/<div class="request-manage-result"[\s\S]*?<\/div><\/div>/)?.[0] || html,
  );
  assert.match(result, /이름·학번 저장 · 실패 · 다른 관리 작업이 진행 중이었어요\./);
  assert.match(html, /id="request-manage-resume-11111111-0000-4000-8000-000000000001"/);
  await c.act('manage-resume', row.id);
  await ticks(c);
  assert.equal(of(s.sent, 'manage-apply').length, 3);
  assert.deepEqual(of(s.sent, 'manage-apply')[2], applied[0]);
});

test('after a reload: the list marks the work, and 이어서 하기 takes the request ID and body from the server', async () => {
  const row = student();
  const s = school([row], {
    hooks: {
      'manage-preview': () => json(200, { review, plan: namePlan }),
      'manage-apply': (body, server) =>
        server.ops[body.requestId]
          ? null
          : json(200, {
              operation: { ...record(server, body, 'partial', { roster: 'unknown:UNAVAILABLE' }) },
            }),
    },
  });
  const before = await previewed(s, row);
  await before.act('manage-apply', row.id);
  await ticks(before);
  const sentFirst = of(s.sent, 'manage-apply')[0];
  // A new page: nothing kept in the browser.
  const c = await approvedList(s);
  assert.deepEqual(c.state.ops, {});
  let html = render(c);
  assert.match(text(html), /관리 작업 미완료/);
  assert.match(html, /id="request-manage-resume-11111111-0000-4000-8000-000000000001"/);
  await c.act('manage-resume', row.id);
  await ticks(c);
  assert.equal(of(s.sent, 'manage-status').length, 1);
  assert.deepEqual(of(s.sent, 'manage-status')[0], { action: 'manage-status', uid: 'u-student' });
  const applied = of(s.sent, 'manage-apply');
  assert.equal(applied.length, 2);
  assert.deepEqual(applied[1], sentFirst);
  html = render(c);
  assert.doesNotMatch(text(html), /관리 작업 미완료/);
  assert.equal(c.state.message, '정보를 고쳤어요.');
});

test('a teacher: the homeroom is chosen on purpose; the class now keeps it and 담임 맡지 않음 sends none', async () => {
  const row = teacher();
  const s = school([row], {
    hooks: {
      'manage-preview': () =>
        json(200, {
          review,
          plan: {
            ...namePlan,
            role: 'teacher',
            roster: { changes: [{ field: 'name', before: '가상 선생님', after: '가상 새이름' }] },
          },
        }),
    },
  });
  const c = await approvedList(s);
  await c.act('manage-edit', row.id);
  // The signup's homeroom class is chosen ahead.
  assert.equal(c.state.manage.form.homeroom, room.id);
  field(c, 'manage-name', row.id, '가상 새이름');
  await c.act('manage-preview', row.id);
  assert.deepEqual(of(s.sent, 'manage-preview')[0].change, {
    kind: 'profile',
    profile: { name: '가상 새이름', homeroom: { grade: 2, section: 3 } },
    classId: room.id,
  });
  assert.match(text(previewOf(render(c))), /학급과 공유는 그대로예요\./);
  choose(c, 'manage-homeroom', row.id, 'none');
  await c.act('manage-preview', row.id);
  assert.deepEqual(of(s.sent, 'manage-preview')[1].change, {
    kind: 'profile',
    profile: { name: '가상 새이름', homeroom: null },
  });
  // Nothing chosen: the form asks first and sends nothing.
  choose(c, 'manage-homeroom', row.id, '');
  await c.act('manage-preview', row.id);
  assert.equal(of(s.sent, 'manage-preview').length, 2);
  assert.match(text(render(c)), /담임 학급을 골라 주세요\./);
});

test('the notice: asked once, shown with counts only, and 확인했어요 marks it seen', async () => {
  const notice = {
    id: requestIds[2],
    kind: 'moved',
    closed: { shares: 2, submissions: 1, auto: 1 },
    at: 5,
    // Anything else the server would never send is not shown.
    name: '가상 다른 학생',
  };
  const s = school([], { role: 'student', notices: [notice] });
  const c = s.make();
  await c.act('refresh');
  await Promise.all([c.loadNotices(), c.loadNotices()]);
  await c.loadNotices();
  assert.equal(of(s.sent, 'notices').length, 1);
  let html = render(c);
  assert.ok(html.indexOf('id="account-notice"') < html.indexOf('id="class-request-title"'));
  assert.match(
    text(html),
    /학급이 바뀌었어요\. 이전 반 선생님께 보이던 공유 2건과 제출 1건을 닫았어요\.\(자동 공유도 껐어요\.\) 새 반에서 공유하려면 다시 골라 주세요\./,
  );
  assert.doesNotMatch(html, /가상 다른 학생/);
  assert.match(html, /id="account-notice-ack"[^>]*>확인했어요</);
  await c.act('notice-ack');
  assert.deepEqual(of(s.sent, 'notice-ack')[0], { action: 'notice-ack', ids: [requestIds[2]] });
  html = render(c);
  assert.doesNotMatch(html, /id="account-notice"/);
  // Not asked again in this session.
  await c.loadNotices();
  assert.equal(of(s.sent, 'notices').length, 1);
});

test('no notice waiting: nothing is shown', async () => {
  const s = school([], { role: 'student', notices: [] });
  const c = s.make();
  await c.act('refresh');
  await c.loadNotices();
  assert.doesNotMatch(render(c), /id="account-notice"/);
});

test('an account whose approval was cancelled: the notice first, then the first-login form', async () => {
  const revoked = {
    id: '33333333-0000-4000-8000-000000000003',
    kind: 'student-role',
    status: 'revoked',
    currentRole: 'student',
    currentClasses: [],
    profile: requestProfile(
      'student-role',
      { grade: 2, section: 3, number: 7, name: '가상 가나' },
      ms,
    ),
    createdAt: 1,
    decidedAt: 2,
    revokedAt: 3,
    reason: '',
  };
  const s = school([], {
    role: 'pending',
    mine: [revoked],
    notices: [
      {
        id: requestIds[1],
        kind: 'cancelled',
        closed: { shares: 0, submissions: 0, auto: 0 },
        at: 4,
      },
    ],
  });
  const c = s.make();
  await c.act('refresh', undefined, undefined, { silent: true });
  await c.loadNotices();
  assert.equal(c.state.reapply, true);
  const html = render(c);
  const plain = text(html);
  assert.match(plain, /승인이 취소됐어요\. 계속 쓰려면 처음 화면에서 다시 신청해 주세요\./);
  assert.match(
    plain,
    /승인이 취소된 계정이에요\. 다시 쓰려면 아래 내용을 적어 새로 신청해 주세요\./,
  );
  assert.match(plain, /승인 취소/);
  // The first-login form opens for a new signup, under the notice.
  assert.match(html, /id="first-login-name"/);
  assert.ok(html.indexOf('id="account-notice"') < html.indexOf('id="first-login-name"'));
});

test('the 취소·반려 tab lists a cancelled approval as 승인 취소; the new signup shows 다시 신청', async () => {
  const revoked = student({ status: 'revoked', revokedAt: 3 });
  const again = student({
    id: '44444444-0000-4000-8000-000000000004',
    status: 'pending',
    reapply: true,
    decidedAt: null,
  });
  const s = school([revoked, again]);
  const c = s.make();
  await c.act('refresh');
  assert.match(text(render(c)), /다시 신청/);
  await c.act('list-tab', 'closed');
  await ticks(c);
  const html = render(c);
  assert.match(html, /data-status="revoked"[^>]*>승인 취소</);
  // A cancelled approval cannot be managed again from its row.
  assert.doesNotMatch(html, /id="request-manage-edit-/);
});
