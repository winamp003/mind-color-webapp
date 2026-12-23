import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createClassRequestsHandler,
  handleRequest,
  proposedRequest,
  requestInput,
  requestView,
} from '../server/class-requests-core.mjs';
import { classFail, classHash } from '../server/class-management-core.mjs';

const id = 'abcabcab-1234-4444-abcd-000000000001';
const operationId = 'abcabcab-1234-4444-abcd-000000000002';
const reason = '신청자와 소속 확인';
const first = { id: 'first', year: 2026, grade: 10, section: '1', name: '가상 1반' };
const second = { ...first, id: 'second', section: '2', name: '가상 2반' };
const move = {
  action: 'submit',
  kind: 'student-move',
  fromClassId: first.id,
  toClassId: second.id,
};
const signup = { action: 'submit', kind: 'teacher-role' };
const invalid = { status: 400, code: 'INVALID_REQUEST' };
const forbidden = { status: 403, code: 'NOT_ALLOWED' };
const stale = { status: 409, code: 'STALE_REQUEST' };
const closed = { status: 409, code: 'REQUEST_CLOSED' };
const uncertain = { status: 503, code: 'VERIFY_REQUIRED' };

function actor(role, uid = 'virtual-' + role) {
  const customClaims = role === 'pending' ? {} : { role };
  return {
    role,
    identity: { uid, ...customClaims },
    user: {
      uid,
      email: uid + '@example.test',
      metadata: { creationTime: '2026-12-17T00:00:00Z' },
      customClaims,
    },
  };
}
const admin = actor('admin');

test('request payloads never choose the applicant, privileged fields, arbitrary classes or private data', () => {
  for (const input of [
    null,
    [],
    { action: 'grant' },
    { action: 'mine', uid: 'another' },
    { action: 'list', role: 'admin' },
    { ...move, actorUid: 'someone' },
    { ...move, uid: 'other' },
    { ...move, role: 'teacher' },
    { ...move, status: 'approved' },
    { ...move, privateRecords: [] },
    { ...move, conversation: 'fixture' },
    { ...move, members: [] },
    { ...move, fromClassId: '' },
    { ...move, toClassId: '../members' },
    { ...move, toClassId: 'a\\b' },
    { ...move, toClassId: '.' },
    { ...move, toClassId: 'abc\n' },
    { ...signup, kind: 'admin-role' },
    { ...signup, toClassId: second.id },
    { action: 'cancel', id: 'abc' },
    { action: 'cancel', id, reason },
    { action: 'reject', id, reason: '  ' },
    { action: 'reject', id, reason: 'x'.repeat(161) },
    { action: 'reject', id, reason: 'a\nb' },
    { action: 'approve', id, reason },
    { action: 'approve', id, review: 'x'.repeat(64), reason },
    { action: 'approve', id, review: 'f'.repeat(64), reason, change: move },
  ])
    assert.throws(() => requestInput(input), invalid);
});

test('applicants request only a pending role or changes within their confirmed role and source memberships', () => {
  const pending = actor('pending').user;
  const student = actor('student').user;
  const teacher = actor('teacher').user;
  const context = { assigned: [first], classes: [first, second] };
  const empty = { ...context, assigned: [] };
  const proposal = (user, body, scope = context) =>
    proposedRequest(user, requestInput(body), scope);
  for (const kind of ['student-role', 'teacher-role']) {
    const result = proposal(pending, { ...signup, kind }, empty);
    assert.equal(result.currentRole, 'pending');
    assert.equal(result.toClass, null);
    assert.equal(Object.hasOwn(result, 'email'), false);
    assert.deepEqual(pending.customClaims, {});
  }
  assert.throws(() => proposal(pending, move), forbidden);
  assert.throws(() => proposal(student, signup), forbidden);
  assert.throws(() => proposal(teacher, move), forbidden);
  assert.throws(() => proposal({ ...student, disabled: true }, move), forbidden);
  assert.throws(() => proposal({ ...pending, customClaims: { admin: true } }, signup), forbidden);
  const assign = { action: 'submit', kind: 'student-assign', toClassId: second.id };
  assert.equal(proposal(student, assign, empty).toClass.id, second.id);
  assert.throws(() => proposal(student, assign), stale);
  assert.throws(() => proposal(student, move, empty), stale);
  assert.throws(() => proposal(student, { ...move, fromClassId: 'other' }), stale);
  assert.throws(() => proposal(student, { ...move, toClassId: 'closed' }), stale);
  assert.throws(() => proposal(student, { ...move, toClassId: first.id }), stale);
  assert.equal(proposal(teacher, { ...assign, kind: 'teacher-assign' }).fromClass, null);
  assert.equal(proposal(teacher, { ...move, kind: 'teacher-move' }).fromClass.id, first.id);
});

test('the applicant view omits identity, actor, internal reviews, operations and contact details', () => {
  const publicFields = {
    id,
    status: 'approved',
    kind: move.kind,
    fromClass: first,
    toClass: second,
    currentRole: 'student',
    currentClasses: [first],
    createdAt: 1,
    decidedAt: 2,
    reason,
  };
  const requester = { uid: 'a', email: 'a@example.test', displayName: '가상 신청자' };
  const row = {
    ...publicFields,
    ...requester,
    actorUid: 'b',
    ownerKey: 'key',
    accountReview: 'hash',
    operationId,
    claims: {},
    members: [],
    privateRecords: [],
    conversation: 'private',
  };
  assert.deepEqual(requestView(row), publicFields);
  assert.deepEqual(requestView(row, true), { ...publicFields, requester, actorUid: 'b' });
});

// The fixture simulates the repository reservation. Firestore ownership and contention
// are checked separately with the Auth and Firestore emulators.
function fixture(body = move) {
  const applicant = actor(body.kind.endsWith('-role') ? 'pending' : 'student');
  const context =
    applicant.role === 'pending'
      ? { classes: [], assigned: [] }
      : { classes: [first, second], assigned: [first], versions: new Map([[second.id, 7]]) };
  const row = {
    ...proposedRequest(applicant.user, body, context),
    id,
    status: 'pending',
    createdAt: 1,
  };
  const calls = { transitions: [], writes: [], grants: [] };
  const deps = {
    authorize: async () => admin,
    rows: async () => [row],
    find: async () => ({ ...row }),
    context: async () => context,
    transition: async (actor, item, status, detail, reservation) => {
      if (row.status !== (reservation ? 'processing' : 'pending')) classFail(409, 'REQUEST_CLOSED');
      calls.transitions.push({ status, detail, reservation });
      row.status = status;
      return operationId;
    },
    approval: {
      getUser: async uid => (uid === admin.identity.uid ? admin.user : applicant.user),
      readApproval: async () => null,
      reserveApproval: async () => {},
      updateApproval: async () => {},
      setClaims: async (uid, claims) => {
        calls.grants.push({ uid, claims });
        applicant.user.customClaims = claims;
      },
    },
    classes: {
      preview: async input => ({ review: classHash(input) }),
      apply: async input => {
        calls.writes.push(input);
        return { operation: { status: 'completed', id: input.requestId } };
      },
    },
  };
  const send = (data, who = admin) => handleRequest(deps, who, requestInput(data), 'fixture');
  const preview = () => send({ action: 'preview', id });
  const approve = (review, who) => send({ action: 'approve', id, review, reason }, who);
  return { deps, row, context, calls, applicant, send, preview, approve };
}

test('only applicants submit or cancel and only administrators see the queue and decide', async () => {
  const { send, deps, applicant, calls } = fixture();
  for (const data of [
    { action: 'list' },
    { action: 'preview', id },
    { action: 'approve', id, review: 'f'.repeat(64), reason },
    { action: 'reject', id, reason },
  ])
    await assert.rejects(send(data, applicant), forbidden);
  for (const data of [move, { action: 'mine' }, { action: 'cancel', id }])
    await assert.rejects(send(data), forbidden);
  await assert.rejects(
    send({ action: 'reject', id, reason }, actor('admin', applicant.identity.uid)),
    forbidden,
  );
  let stored;
  deps.submit = async (actor, proposal) => {
    if (stored) classFail(409, 'REQUEST_PENDING');
    stored = proposal;
  };
  await send(move, applicant);
  assert.equal(stored.uid, applicant.identity.uid);
  await assert.rejects(send(move, applicant), { code: 'REQUEST_PENDING' });
  assert.deepEqual(calls, { transitions: [], writes: [], grants: [] });
  await send({ action: 'cancel', id }, applicant);
  await assert.rejects(send({ action: 'reject', id, reason }), closed);
  assert.deepEqual(
    calls.transitions.map(call => call.status),
    ['cancelled'],
  );
});

test('an administrator can reject with a reason even if the proposed destination no longer exists', async () => {
  const { send, preview, context, calls } = fixture();
  context.classes = [first];
  await assert.rejects(preview(), stale);
  await send({ action: 'reject', id, reason: '  ' + reason + '  ' });
  assert.deepEqual(calls.transitions, [
    { status: 'rejected', detail: reason, reservation: undefined },
  ]);
  assert.equal(calls.writes.length, 0);
  await assert.rejects(preview(), closed);
});

test('approval binds the exact request, administrator, account creation and current class preview', async () => {
  const f = fixture();
  const { review } = await f.preview();
  await assert.rejects(f.approve('0'.repeat(64)), stale);
  await assert.rejects(f.approve(review, actor('admin', 'other')), stale);
  f.context.versions.set(second.id, 8);
  await assert.rejects(f.approve(review), stale);
  f.context.versions.set(second.id, 7);
  f.context.classes = [first, { ...second, section: '3' }];
  await assert.rejects(f.approve(review), stale);
  f.context.classes = [first, second];
  f.applicant.user.metadata.creationTime = '2026-12-18T00:00:00Z';
  await assert.rejects(f.approve(review), stale);
  assert.deepEqual(f.calls, { transitions: [], writes: [], grants: [] });
});

test('role grants go through the existing approval reservation and readback, preserving other claims', async () => {
  for (const role of ['student', 'teacher']) {
    const f = fixture({ ...signup, kind: role + '-role' });
    f.applicant.user.customClaims = { keep: true };
    Object.assign(f.row, proposedRequest(f.applicant.user, { kind: role + '-role' }, f.context));
    const { review } = await f.preview();
    assert.equal(f.calls.grants.length, 0);
    const events = [];
    f.deps.approval.reserveApproval = async (uid, record) => events.push(record.state);
    f.deps.approval.updateApproval = async (uid, record) => events.push(record.state);
    await f.approve(review);
    assert.deepEqual(events, ['processing', 'approved']);
    assert.deepEqual(f.calls.grants, [
      { uid: f.applicant.identity.uid, claims: { keep: true, role } },
    ]);
    assert.equal(f.calls.writes.length, 0);
    assert.equal(f.row.status, 'approved');
    await assert.rejects(f.approve(review), closed);
  }
});

test('prior authorization or an existing role reservation invalidates a signup review', async () => {
  const f = fixture(signup);
  const { review } = await f.preview();
  f.deps.approval.readApproval = async () => ({ state: 'processing' });
  await assert.rejects(f.approve(review), stale);
  f.deps.approval.readApproval = async () => null;
  // Approved meanwhile in another menu (3B): refused with its own code, never granted again.
  f.applicant.user.customClaims.role = 'student';
  await assert.rejects(f.approve(review), { status: 409, code: 'ALREADY_APPROVED' });
  assert.deepEqual(f.calls.grants, []);
  assert.equal(f.row.status, 'pending');
});

test('an unconfirmed Auth write is held for verification even when the SDK call resolved', async () => {
  const f = fixture(signup);
  const { review } = await f.preview();
  let attempts = 0;
  f.deps.approval.setClaims = async () => {
    attempts++;
  };
  await assert.rejects(f.approve(review), uncertain);
  assert.equal(f.row.status, 'needs-verification');
  await assert.rejects(f.approve(review), closed);
  assert.equal(attempts, 1);
});

test('a role refusal before its reservation returns the request to pending instead of freezing it', async () => {
  // 2026-12-23: another administrator's class or account work held the global lock, so the
  // reservation was refused. Nothing was written, yet the request stayed needs-verification and
  // could no longer be approved, rejected or cancelled.
  for (const refuse of [
    async () => {
      const { ApprovalError } = await import('../server/user-approval-core.mjs');
      throw new ApprovalError(409, 'APPROVAL_LOCKED');
    },
    async () => {
      throw Object.assign(new Error('exists'), { code: 'already-exists' });
    },
  ]) {
    const f = fixture(signup);
    const { review } = await f.preview();
    f.deps.approval.reserveApproval = refuse;
    await assert.rejects(f.approve(review), { status: 409, code: 'APPROVAL_LOCKED' });
    assert.equal(f.row.status, 'pending');
    assert.deepEqual(
      f.calls.transitions.map(call => call.status),
      ['processing', 'pending'],
    );
    assert.deepEqual(f.calls.grants, []);
    f.deps.approval.reserveApproval = async () => {};
    await f.approve(review);
    assert.equal(f.row.status, 'approved');
  }
  // The account stopped being pending between the review and the role step.
  const f = fixture(signup);
  const { review } = await f.preview();
  let reads = 0;
  const getUser = f.deps.approval.getUser;
  f.deps.approval.getUser = async uid => {
    const user = await getUser(uid);
    if (uid === f.applicant.identity.uid && ++reads === 2)
      return { ...user, customClaims: { ...user.customClaims, role: 'teacher' } };
    return user;
  };
  await assert.rejects(f.approve(review), { status: 409, code: 'NOT_PENDING' });
  assert.equal(f.row.status, 'pending');
  assert.deepEqual(f.calls.grants, []);
  f.deps.approval.getUser = getUser;
  await f.send({ action: 'reject', id, reason });
  assert.equal(f.row.status, 'rejected');
});

test('a role refusal after its reservation exists keeps the request held for verification', async () => {
  const f = fixture(signup);
  const { review } = await f.preview();
  let checks = 0;
  const getUser = f.deps.approval.getUser;
  f.deps.approval.getUser = async uid => {
    const user = await getUser(uid);
    // Reads: the request check, the role step before its reservation, then after it.
    if (uid === f.applicant.identity.uid && ++checks === 3)
      return { ...user, email: 'changed@example.test' };
    return user;
  };
  await assert.rejects(f.approve(review), uncertain);
  assert.equal(f.row.status, 'needs-verification');
  assert.deepEqual(f.calls.grants, []);
});

test('concurrent approvals reserve once and apply only the reviewed single-student move', async () => {
  const f = fixture();
  const { review } = await f.preview();
  const results = await Promise.allSettled([f.approve(review), f.approve(review)]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.find(item => item.status === 'rejected').reason.code, 'REQUEST_CLOSED');
  const change = {
    kind: 'membership',
    role: 'student',
    mode: 'move',
    fromClassId: first.id,
    classId: second.id,
    uids: [f.applicant.identity.uid],
    version: 7,
  };
  const inner = { change, reason: 'student-transfer' };
  assert.deepEqual(f.calls.writes, [
    { ...inner, review: classHash(inner), requestId: operationId },
  ]);
  assert.deepEqual(f.calls.transitions, [
    { status: 'processing', detail: reason, reservation: undefined },
    { status: 'approved', detail: reason, reservation: operationId },
  ]);
  assert.deepEqual(f.calls.grants, []);
});

test('unwithdrawn consent blocks preview and a late consent change restores a cancellable request', async () => {
  const f = fixture();
  const required = { status: 409, code: 'CONSENT_WITHDRAWAL_REQUIRED' };
  const blocked = async () => classFail(required.status, required.code);
  const preview = f.deps.classes.preview;
  f.deps.classes.preview = blocked;
  await assert.rejects(f.preview(), required);
  assert.equal(f.calls.transitions.length, 0);
  f.deps.classes.preview = preview;
  const { review } = await f.preview();
  f.deps.classes.apply = blocked;
  await assert.rejects(f.approve(review), required);
  assert.deepEqual(
    f.calls.transitions.map(call => call.status),
    ['processing', 'pending'],
  );
  await f.send({ action: 'cancel', id }, f.applicant);
  assert.equal(f.row.status, 'cancelled');
});

test('an uncertain or mismatched class operation can neither be marked approved nor replayed', async () => {
  for (const operation of [
    null,
    { status: 'completed', id },
    { status: 'processing', id: operationId },
  ]) {
    const f = fixture();
    const { review } = await f.preview();
    let attempts = 0;
    f.deps.classes.apply = async () => {
      attempts++;
      if (!operation) throw new Error('simulated connection loss');
      return { operation };
    };
    await assert.rejects(f.approve(review), uncertain);
    assert.equal(f.row.status, 'needs-verification');
    await assert.rejects(f.approve(review), closed);
    assert.equal(attempts, 1);
  }
});

function endpoint(deps) {
  const handler = createClassRequestsHandler(deps);
  const origin = 'https://example.test';
  return (data, headers = {}, method = 'POST') =>
    handler(
      new Request(origin + '/api/class-requests', {
        method,
        headers: {
          Origin: origin,
          Authorization: 'Bearer fixture',
          'Content-Type': 'application/json',
          ...headers,
        },
        body: method === 'POST' ? JSON.stringify(data) : undefined,
      }),
    );
}

test('requests require same-origin authenticated JSON and reject extra fields before reading data', async () => {
  let calls = 0;
  const send = endpoint({
    authorize: async () => {
      calls++;
      return admin;
    },
  });
  const data = { action: 'list' };
  assert.equal((await send(data, {}, 'GET')).status, 405);
  assert.equal((await send(data, { Origin: 'https://other.test' })).status, 403);
  assert.equal((await send(data, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await send(data, { Authorization: '' })).status, 401);
  assert.equal((await send(data, { 'Content-Type': 'text/plain' })).status, 400);
  assert.equal((await send({ ...data, uid: 'foreign' })).status, 400);
  assert.equal((await send({ ...data, uid: 'x'.repeat(9000) })).status, 413);
  assert.equal(calls, 0);
});

test('the endpoint rechecks authorization before returning private data and hides internal errors', async () => {
  const f = fixture();
  const send = endpoint(f.deps);
  const data = { action: 'list' };
  const response = await send(data);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal((await response.json()).requests[0].requester.uid, f.applicant.identity.uid);
  let calls = 0;
  f.deps.authorize = async () => {
    if (++calls === 2) classFail(401, 'AUTH_REQUIRED');
    return admin;
  };
  const revoked = await send(data);
  assert.equal(revoked.status, 401);
  assert.deepEqual(await revoked.json(), { code: 'AUTH_REQUIRED' });
  f.deps.rows = async () => {
    throw new Error('private internal details');
  };
  const failure = await send(data);
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { code: 'REQUESTS_UNAVAILABLE' });
});
