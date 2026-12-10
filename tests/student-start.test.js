import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStudentStartHandler, startStudent } from '../server/user-approval-core.mjs';
import { createStudentStartController } from '../src/student-start.js';
import { createDemoRepository, DEMO_STUDENT_UID } from '../src/demo-repository.js';
import { newDraft } from '../src/domain.js';
const uid = 'approved-student',
  clone = value => structuredClone(value);
function fixture(role) {
  const state = {
    user: { uid, disabled: false, customClaims: role ? { role, keep: true } : { keep: true } },
    reads: 0,
  };
  const identities = {
    valid: { uid, ...(role ? { role } : {}) },
    stale: { uid },
    teacher: { uid, role: 'teacher' },
  };
  const deps = {
    verifyToken: async token => {
      if (!identities[token]) throw Error('SENSITIVE_TOKEN');
      return clone(identities[token]);
    },
    getUser: async id => {
      assert.equal(id, uid);
      state.reads++;
      return clone(state.user);
    },
    setClaims: () => assert.fail('Student entry must never assign claims.'),
    reserveApproval: () => assert.fail('Student entry must never write approval records.'),
    readApproval: () => assert.fail('Student entry must not need Firestore.'),
    updateApproval: () => assert.fail('Student entry must not modify approval records.'),
  };
  return { state, deps, handler: createStudentStartHandler(deps) };
}
async function send(f, body = { action: 'start' }, options = {}) {
  const headers = {
    Origin: options.origin || 'https://example.test',
    'Content-Type': options.contentType || 'application/json',
  };
  if (options.token !== null) headers.Authorization = 'Bearer ' + (options.token || 'valid');
  const method = options.method || 'POST',
    response = await f.handler(
      new Request('https://example.test/.netlify/functions/student-start', {
        method,
        headers,
        ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
      }),
    );
  const text = await response.text();
  assert.equal(text.includes('SENSITIVE_'), false);
  return { status: response.status, data: text ? JSON.parse(text) : {} };
}
test('approved students are verified without Auth or Firestore mutations', async () => {
  const f = fixture('student'),
    before = clone(f.state.user);
  const result = await send(f);
  assert.equal(result.status, 200);
  assert.equal(result.data.verified, true);
  assert.equal(result.data.uid, uid);
  assert.deepEqual(f.state.user, before);
});
test('unapproved and staff accounts cannot self-assign student by clicking or posting', async () => {
  for (const role of [undefined, 'teacher', 'admin', 'owner']) {
    const f = fixture(role),
      before = clone(f.state.user);
    const result = await send(f);
    assert.equal(result.status, 403);
    assert.equal(result.data.code, 'STUDENT_APPROVAL_REQUIRED');
    assert.deepEqual(f.state.user, before);
  }
});
test('both current server approval and refreshed token student claim are required', async () => {
  const f = fixture('student');
  assert.equal((await send(f, undefined, { token: 'stale' })).status, 409);
  f.state.user.customClaims.role = 'teacher';
  assert.equal((await send(f)).status, 403);
});
test('disabled or mismatched server accounts fail closed', async () => {
  const f = fixture('student');
  f.state.user.disabled = true;
  assert.equal((await send(f)).status, 403);
  f.state.user.disabled = false;
  f.state.user.uid = 'different';
  assert.equal((await send(f)).status, 403);
});
test('missing, invalid and revoked tokens never reach account reads', async () => {
  for (const token of [null, 'forged', 'revoked']) {
    const f = fixture('student');
    assert.equal((await send(f, undefined, { token })).status, 401);
    assert.equal(f.state.reads, 0);
  }
});
test('student entry rejects role, UID, class and actor overrides', async () => {
  for (const extra of [
    { role: 'student' },
    { role: 'admin' },
    { uid: 'other' },
    { classId: 'class-a' },
    { actorUid: 'admin' },
  ]) {
    const f = fixture('student');
    assert.equal((await send(f, { action: 'start', ...extra })).status, 400);
    assert.equal(f.state.reads, 0);
  }
});
test('wrong method, origin, encoding and oversized body are rejected', async () => {
  for (const options of [
    { method: 'GET' },
    { origin: 'https://other.test' },
    { contentType: 'text/plain' },
  ])
    assert.ok((await send(fixture('student'), undefined, options)).status >= 400);
  assert.equal((await send(fixture('student'), { action: 'x'.repeat(9000) })).status, 413);
});
test('client enters only after refreshed authenticated student claims', async () => {
  let identity = { uid, role: null, status: 'unapproved' },
    approved = 0,
    refreshes = 0;
  const controller = createStudentStartController({
    getIdentity: () => identity,
    refreshSession: async () => {
      refreshes++;
      identity = { uid, role: 'student', status: 'authenticated' };
    },
    onApproved: () => approved++,
  });
  await controller.start();
  assert.equal(approved, 1);
  assert.equal(refreshes, 1);
  assert.equal(controller.state.busy, false);
  assert.equal(controller.state.error, '');
});
test('unapproved account gets a visible approval message without a role assignment API', async () => {
  const identity = { uid, role: null, status: 'unapproved' },
    controller = createStudentStartController({
      getIdentity: () => identity,
      refreshSession: async () => {},
      onApproved: () => assert.fail('No approval'),
    });
  await controller.start();
  assert.match(controller.state.error, /승인/);
  assert.equal(identity.role, null);
  assert.equal(controller.state.busy, false);
});
test('student entry allows an already approved student and rejects stale approval loss', async () => {
  let identity = { uid, role: 'student', status: 'authenticated' },
    approved = 0;
  const controller = createStudentStartController({
    getIdentity: () => identity,
    refreshSession: async () => {},
    onApproved: () => approved++,
  });
  await controller.start();
  assert.equal(approved, 1);
  identity = { uid, role: null, status: 'unapproved' };
  await controller.start();
  assert.equal(approved, 1);
  assert.match(controller.state.error, /승인/);
});
test('network error and timeout give bounded feedback without raw error data', async () => {
  for (const refreshSession of [
    async () => {
      throw Error('SENSITIVE_PROVIDER_TOKEN');
    },
    () => new Promise(() => {}),
  ]) {
    const controller = createStudentStartController({
      getIdentity: () => ({ uid, status: 'unapproved' }),
      refreshSession,
      timeoutMs: 15,
    });
    await controller.start();
    assert.ok(controller.state.error);
    assert.equal(controller.state.error.includes('SENSITIVE_'), false);
    assert.equal(controller.state.busy, false);
  }
});
test('logout discards late approval and double clicks share one pending refresh', async () => {
  let resolve,
    refreshes = 0,
    identity = { uid, status: 'unapproved' };
  const controller = createStudentStartController({
    getIdentity: () => identity,
    refreshSession: () => {
      refreshes++;
      return new Promise(r => {
        resolve = r;
      });
    },
    onApproved: () => assert.fail('Late account result'),
  });
  const pending = controller.start();
  await controller.start();
  assert.equal(refreshes, 1);
  controller.reset();
  identity = { uid: 'other', role: 'student', status: 'authenticated' };
  resolve();
  await pending;
  assert.equal(controller.state.error, '');
  assert.equal(controller.state.busy, false);
});
test('demo saves validated private records in memory and cannot grant sharing or roles', async () => {
  const repo = createDemoRepository(),
    draft = {
      ...newDraft(),
      title: '가상 기록',
      body: '체험용 이야기',
      color: '#A8BFCF',
      colorName: '안개 파랑',
      emotions: ['편안해요'],
    };
  assert.equal(repo.records.length, 0);
  const { record, persisted } = await repo.save(draft);
  assert.equal(persisted, false);
  assert.equal(record.studentId, DEMO_STUDENT_UID);
  assert.equal(record.shared, false);
  assert.equal(record.submitted, false);
  assert.equal(repo.records.length, 1);
  await assert.rejects(repo.save({ ...draft, shared: true }));
  await assert.rejects(repo.save({ ...draft, id: 'other-record' }));
  repo.stop();
  assert.equal(repo.records.length, 0);
  assert.equal(createDemoRepository().records.length, 0);
});
