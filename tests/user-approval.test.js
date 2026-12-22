import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApprovalHandler, isPendingUser, userReview } from '../server/user-approval-core.mjs';
import { approvalReference, readDirectoryApprovals } from '../server/user-approval-firebase.mjs';
import { createAdminController } from '../src/admin.js';
const admin = 'test-admin',
  target = 'test-pending',
  other = 'test-other';
const clone = value => structuredClone(value);
const account = (uid, claims = {}, extra = {}) => ({
  uid,
  email: `${uid}@example.test`,
  disabled: false,
  metadata: { creationTime: '2026-01-01' },
  customClaims: claims,
  providerData: [{ providerId: 'google.com' }],
  ...extra,
});
function fixture() {
  const users = new Map(
    [
      account(admin, { role: 'admin' }),
      account('second-admin', { role: 'admin' }),
      account(
        target,
        { existingPermission: true, nested: { pilot: true } },
        { passwordHash: 'SECRET_HASH', passwordSalt: 'SECRET_SALT' },
      ),
      account(other),
      account('student', { role: 'student' }),
    ].map(user => [user.uid, user]),
  );
  const state = {
    users,
    locks: new Map(),
    writes: [],
    reserveFail: false,
    writeFail: false,
    readFail: false,
    auditFail: false,
    afterReserve: null,
  };
  const identities = {
    admin: { uid: admin, role: 'admin' },
    second: { uid: 'second-admin', role: 'admin' },
    student: { uid: 'student', role: 'student' },
    roleless: { uid: admin },
  };
  const deps = {
    verifyToken: async token => {
      if (!identities[token]) throw Error('SECRET_TOKEN');
      return clone(identities[token]);
    },
    getUser: async uid => {
      if (state.readFail && uid === target && state.writes.length) throw Error('SECRET_READ');
      if (!users.has(uid)) throw Error('SECRET_MISSING');
      return clone(users.get(uid));
    },
    listUsers: async () => ({ users: [...users.values()].map(clone) }),
    readApproval: async uid => clone(state.locks.get(uid) || null),
    reserveApproval: async (uid, record) => {
      if (state.reserveFail) throw Error('SECRET_STORE');
      if (state.locks.has(uid)) throw Object.assign(Error('exists'), { code: 6 });
      state.locks.set(uid, clone(record));
      state.afterReserve?.();
    },
    updateApproval: async (uid, patch) => {
      if (state.auditFail && state.writes.length) throw Error('SECRET_AUDIT');
      state.locks.set(uid, { ...state.locks.get(uid), ...clone(patch) });
    },
    setClaims: async (uid, claims) => {
      state.writes.push({ uid, claims: clone(claims) });
      if (state.writeFail) throw Error('SECRET_WRITE');
      users.get(uid).customClaims = clone(claims);
    },
    now: () => 1700000000000,
  };
  return { state, deps, handler: createApprovalHandler(deps) };
}
const body = (f, role = 'student') => ({
  action: 'approve',
  uid: target,
  confirmedUid: target,
  email: f.state.users.get(target).email,
  role,
  review: userReview(f.state.users.get(target)),
});
async function send(f, data, options = {}) {
  const headers = {
    Origin: options.origin || 'https://app.example.test',
    'Content-Type': options.contentType || 'application/json',
  };
  if (options.token !== null) headers.Authorization = 'Bearer ' + (options.token || 'admin');
  const method = options.method || 'POST';
  const response = await f.handler(
    new Request('https://app.example.test/.netlify/functions/admin-users', {
      method,
      headers,
      ...(method === 'GET' ? {} : { body: JSON.stringify(data) }),
    }),
  );
  const text = await response.text();
  assert.equal(text.includes('SECRET_'), false);
  return { status: response.status, ok: response.ok, data: text ? JSON.parse(text) : {} };
}
test('pending excludes all role fields, disabled and legacy admin accounts', () => {
  assert.equal(isPendingUser(account('new')), true);
  for (const user of [
    account('x', { role: null }),
    account('x', { role: 'unknown' }),
    account('x', { admin: true }),
    account('x', { isAdmin: true }),
    account('x', {}, { disabled: true }),
    account('x', {}, { email: null }),
  ])
    assert.equal(isPendingUser(user), false);
});
test('missing, invalid, student and roleless tokens cannot approve or list', async () => {
  for (const token of [null, 'forged', 'revoked', 'student', 'roleless']) {
    const f = fixture();
    for (const payload of [{ action: 'list' }, body(f)])
      assert.ok((await send(f, payload, { token })).status >= 400);
    assert.equal(f.state.writes.length, 0);
    assert.equal(f.state.locks.size, 0);
  }
});
test('fresh server role and enabled account required despite old admin token', async () => {
  for (const mode of ['demoted', 'disabled']) {
    const f = fixture();
    if (mode === 'disabled') f.state.users.get(admin).disabled = true;
    else f.state.users.get(admin).customClaims.role = 'student';
    assert.equal((await send(f, body(f))).status, 403);
    assert.equal(f.state.writes.length, 0);
  }
});
test('method, cross-origin, content-type and forged actor fields rejected', async () => {
  for (const options of [
    { method: 'GET' },
    { origin: 'https://evil.example.test' },
    { contentType: 'text/plain' },
  ]) {
    const f = fixture();
    assert.ok((await send(f, body(f), options)).status >= 400);
    assert.equal(f.state.writes.length, 0);
  }
  const f = fixture();
  assert.equal((await send(f, { ...body(f), actorUid: 'second-admin' })).status, 400);
  assert.equal((await send(f, { action: '__proto__' })).status, 400);
});
test('pending list exposes only explicit account metadata', async () => {
  const f = fixture(),
    result = await send(f, { action: 'list' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.users.map(user => user.uid).sort(), [target, other].sort());
  for (const user of result.data.users) {
    assert.equal(user.passwordHash, undefined);
    assert.equal(user.passwordSalt, undefined);
    assert.equal(user.customClaims, undefined);
    assert.match(user.review, /^[a-f0-9]{64}$/);
  }
});
test('directory approval lookup reads one exact pending account and never reserves or changes roles', async () => {
  const f = fixture();
  f.deps.listUsers = async () => {
    throw Error('A targeted lookup must not scan the pending list.');
  };
  const result = await send(f, { action: 'lookup', uid: target });
  assert.equal(result.status, 200);
  assert.equal(result.data.user.uid, target);
  assert.equal(result.data.user.review, userReview(f.state.users.get(target)));
  assert.equal(result.data.user.passwordHash, undefined);
  assert.equal(result.data.user.customClaims, undefined);
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.state.locks.size, 0);
  for (const payload of [
    { action: 'lookup', uid: 'student' },
    { action: 'lookup', uid: target, role: 'admin' },
    { action: 'lookup', uid: '' },
  ])
    assert.ok((await send(f, payload)).status >= 400);
  for (const token of [null, 'student'])
    assert.ok((await send(f, { action: 'lookup', uid: target }, { token })).status >= 400);
});
test('targeted approval lookup rechecks current admin after reading the account', async () => {
  const f = fixture(),
    read = f.deps.readApproval;
  f.deps.readApproval = async uid => {
    const value = await read(uid);
    f.state.users.get(admin).customClaims.role = 'student';
    return value;
  };
  assert.equal((await send(f, { action: 'lookup', uid: target })).status, 403);
  assert.equal(f.state.writes.length, 0);
});
test('directory approval selection obtains a new review without approving and drops a late result', async () => {
  const seen = [];
  let resolveLookup;
  const client = createAdminController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      seen.push(JSON.parse(options.body));
      return Response.json({
        user: {
          uid: target,
          email: target + '@example.test',
          review: 'a'.repeat(64),
          approvalState: null,
        },
      });
    },
  });
  await client.openTarget(target);
  assert.deepEqual(seen, [{ action: 'lookup', uid: target }]);
  assert.equal(client.state.selectedUid, target);
  assert.equal(client.state.confirmed, false);
  assert.equal(client.state.busy, false);
  const late = createAdminController({
    getToken: async () => 'synthetic-token',
    fetchImpl: () =>
      new Promise(resolve => {
        resolveLookup = resolve;
      }),
  });
  const pending = late.openTarget(target);
  await new Promise(resolve => setImmediate(resolve));
  late.reset();
  resolveLookup(
    Response.json({
      user: { uid: target, email: target + '@example.test', review: 'a'.repeat(64) },
    }),
  );
  await pending;
  assert.deepEqual(late.state.users, []);
  assert.equal(late.state.selectedUid, '');
});
test('approval authorization denial notifies the app so other admin data can be cleared', async () => {
  let blocked = 0;
  const client = createAdminController({
    getToken: async () => 'synthetic-token',
    onAccessDenied: () => blocked++,
    fetchImpl: async () => Response.json({ code: 'ADMIN_REQUIRED' }, { status: 403 }),
  });
  await client.openTarget(target);
  assert.equal(blocked, 1);
  assert.deepEqual(client.state.users, []);
  assert.equal(client.state.selectedUid, '');
  let calls = 0;
  const expired = createAdminController({
    getToken: async () => {
      throw Error('private-token-detail');
    },
    onAccessDenied: () => blocked++,
    fetchImpl: async () => {
      calls++;
    },
  });
  await expired.openTarget(target);
  assert.equal(blocked, 2);
  assert.equal(calls, 0);
  assert.deepEqual(expired.state.users, []);
  assert.doesNotMatch(expired.state.error, /private-token-detail/);
});
test('student and teacher approvals preserve existing claims and other users', async () => {
  for (const role of ['student', 'teacher']) {
    const f = fixture(),
      before = clone(f.state.users.get(target).customClaims),
      otherBefore = clone(f.state.users.get(other));
    const result = await send(f, body(f, role));
    assert.equal(result.status, 200);
    assert.equal(result.data.verified, true);
    assert.equal(result.data.approved, true);
    assert.deepEqual(f.state.writes, [{ uid: target, claims: { ...before, role } }]);
    assert.deepEqual(f.state.users.get(other), otherBefore);
    assert.equal(f.state.locks.get(target).state, 'approved');
  }
});
test('admin grant, wrong UID/email/review and conflicting target rejected', async () => {
  for (const changes of [
    { role: 'admin' },
    { confirmedUid: other },
    { email: 'other@example.test' },
    { review: 'a'.repeat(64) },
    { uid: other, confirmedUid: other },
  ]) {
    const f = fixture();
    assert.ok((await send(f, { ...body(f), ...changes })).status >= 400);
    assert.equal(f.state.writes.length, 0);
  }
});
test('disabled, preapproved and changed target accounts rejected', async () => {
  for (const change of [
    u => (u.disabled = true),
    u => (u.customClaims.role = 'student'),
    u => (u.customClaims.role = 'teacher'),
    u => (u.customClaims.role = 'admin'),
    u => (u.customClaims.admin = true),
    u => (u.email = 'changed@example.test'),
    u => (u.metadata.creationTime = '2026-02-01'),
    u => (u.customClaims.nested.pilot = false),
  ]) {
    const f = fixture(),
      payload = body(f);
    change(f.state.users.get(target));
    assert.ok((await send(f, payload)).status >= 400);
    assert.equal(f.state.writes.length, 0);
  }
});
test('target changes after reservation are preserved, not overwritten', async () => {
  const f = fixture();
  f.state.afterReserve = () => {
    f.state.users.get(target).customClaims.concurrent = true;
  };
  assert.ok((await send(f, body(f))).status >= 400);
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.state.locks.get(target).state, 'needs-verification');
  assert.equal(f.state.users.get(target).customClaims.concurrent, true);
});
test('concurrent administrators compete for one UID-bound reservation', async () => {
  const f = fixture(),
    payload = body(f);
  const results = await Promise.all([
    send(f, payload),
    send(f, { ...payload, role: 'teacher' }, { token: 'second' }),
  ]);
  assert.equal(results.filter(r => r.ok).length, 1);
  assert.equal(f.state.writes.length, 1);
  assert.equal(f.state.locks.size, 1);
  assert.ok((await send(f, payload)).status >= 400);
  assert.equal(f.state.writes.length, 1);
});
test('reservation failure prevents Auth changes', async () => {
  const f = fixture();
  f.state.reserveFail = true;
  assert.equal((await send(f, body(f))).status, 503);
  assert.equal(f.state.writes.length, 0);
});
test('Auth failure retains reservation and blocks blind retries', async () => {
  const f = fixture(),
    payload = body(f);
  f.state.writeFail = true;
  const result = await send(f, payload);
  assert.equal(result.status, 503);
  assert.notEqual(result.data.verified, true);
  assert.equal(f.state.users.get(target).customClaims.role, undefined);
  f.state.writeFail = false;
  assert.equal((await send(f, payload)).status, 409);
  assert.equal(f.state.writes.length, 1);
});
test('readback failure after Auth write is not verified success', async () => {
  const f = fixture();
  f.state.readFail = true;
  const result = await send(f, body(f));
  assert.equal(result.status, 503);
  assert.notEqual(result.data.verified, true);
  assert.equal(f.state.users.get(target).customClaims.role, 'student');
  assert.equal(f.state.locks.get(target).state, 'needs-verification');
});
test('audit failure reports partial success; verification repairs without another Auth write', async () => {
  const f = fixture();
  f.state.auditFail = true;
  const result = await send(f, body(f));
  assert.equal(result.status, 503);
  assert.equal(result.data.applied, true);
  assert.equal(result.data.verified, true);
  f.state.auditFail = false;
  const verified = await send(f, { action: 'verify', uid: target });
  assert.equal(verified.data.verified, true);
  assert.equal(f.state.locks.get(target).state, 'approved');
  assert.equal(f.state.writes.length, 1);
});
test('verification never overwrites unexpected current claims', async () => {
  const f = fixture();
  f.state.auditFail = true;
  await send(f, body(f));
  f.state.auditFail = false;
  f.state.users.get(target).customClaims.role = 'teacher';
  const result = await send(f, { action: 'verify', uid: target });
  assert.equal(result.data.verified, false);
  assert.equal(f.state.users.get(target).customClaims.role, 'teacher');
  assert.equal(f.state.writes.length, 1);
});
test('admin client resets confirmation when changing role and never sends before confirmation', async () => {
  const sent = [],
    f = fixture(),
    user = { uid: target, email: 'test@example.test', review: body(f).review };
  const controller = createAdminController({
    getToken: async () => 'fake-token',
    fetchImpl: async (url, options) => {
      const data = JSON.parse(options.body);
      sent.push(data);
      return Response.json(
        data.action === 'list'
          ? { users: [user], cursor: null }
          : { uid: target, role: data.role, approved: true, verified: true },
      );
    },
  });
  await controller.load();
  controller.select(target);
  await controller.approve();
  assert.equal(sent.length, 1);
  controller.confirm(true);
  controller.setRole('teacher');
  assert.equal(controller.state.confirmed, false);
  controller.confirm(true);
  await controller.approve();
  assert.equal(sent[1].uid, target);
  assert.equal(sent[1].confirmedUid, target);
  assert.equal(sent[1].role, 'teacher');
  assert.equal(controller.state.users.length, 0);
});
test('late admin request cannot restore users after logout', async () => {
  let resolve;
  const controller = createAdminController({
    getToken: async () => 'fake-token',
    fetchImpl: async () =>
      new Promise(r => {
        resolve = r;
      }),
  });
  const pending = controller.load();
  await new Promise(r => setImmediate(r));
  controller.reset();
  resolve(
    Response.json({ users: [{ uid: target, email: 'test@example.test', review: 'a'.repeat(64) }] }),
  );
  await pending;
  assert.equal(controller.state.users.length, 0);
  assert.equal(controller.state.loading, false);
});
test('list refresh invalidates the earlier UID/email confirmation', async () => {
  let round = 0;
  const controller = createAdminController({
    getToken: async () => 'fake',
    fetchImpl: async () =>
      Response.json({
        users: [
          {
            uid: target,
            email: ++round === 1 ? 'before@example.test' : 'after@example.test',
            review: String(round).repeat(64),
          },
        ],
      }),
  });
  await controller.load();
  controller.select(target);
  controller.confirm(true);
  await controller.load();
  assert.equal(controller.state.confirmed, false);
  assert.equal(controller.state.selectedUid, '');
});
test('uncertain transport outcome locks the client until server verification', async () => {
  const controller = createAdminController({
    getToken: async () => 'fake',
    fetchImpl: async (url, options) => {
      if (JSON.parse(options.body).action === 'list')
        return Response.json({
          users: [{ uid: target, email: 'pending@example.test', review: 'a'.repeat(64) }],
        });
      throw Error('Network failure');
    },
  });
  await controller.load();
  controller.select(target);
  controller.confirm(true);
  await controller.approve();
  assert.equal(controller.state.users[0].approvalState, 'needs-verification');
});
test('Auth-applied audit-pending users remain visible for readback after page reload', async () => {
  const f = fixture();
  f.state.auditFail = true;
  await send(f, body(f));
  f.state.auditFail = false;
  const result = await send(f, { action: 'list' }),
    row = result.data.users.find(user => user.uid === target);
  assert.ok(row);
  assert.equal(row.approvalState, 'processing');
});

test('a stale admin access version cannot approve, and loss during a list or verification reveals no result', async () => {
  const stale = fixture();
  stale.state.users.get(admin).customClaims.accessVersion = 'changed';
  assert.equal((await send(stale, body(stale))).status, 403);
  assert.equal(stale.state.writes.length, 0);
  assert.equal(stale.state.locks.size, 0);
  for (const action of ['list', 'verify']) {
    const f = fixture();
    if (action === 'verify') {
      f.state.auditFail = true;
      await send(f, body(f));
      f.state.auditFail = false;
    }
    const read = f.deps.readApproval;
    f.deps.readApproval = async uid => {
      const approval = await read(uid);
      f.state.users.get(admin).disabled = true;
      return approval;
    };
    const response = await send(f, action === 'list' ? { action } : { action, uid: target });
    assert.equal(response.status, 403);
    assert.deepEqual(response.data, { code: 'ADMIN_REQUIRED' });
    assert.notEqual(f.state.locks.get(target)?.state, 'approved');
  }
});
test('approval rechecks the actor after reading the reserved target and before writing claims', async () => {
  const f = fixture();
  const read = f.deps.getUser;
  f.deps.getUser = async uid => {
    const user = await read(uid);
    if (uid === target && f.state.locks.has(uid))
      f.state.users.get(admin).customClaims.role = 'student';
    return user;
  };
  assert.equal((await send(f, body(f))).status, 403);
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.state.locks.get(target).writeAttempted, false);
});
test('one masked directory read returns only original approval role, state and time for current accounts', async () => {
  const f = fixture();
  await send(f, body(f, 'teacher'));
  const approval = f.state.locks.get(target);
  const originalTime = approval.verifiedAt;
  f.deps.now = () => originalTime + 10000;
  assert.equal((await send(f, { action: 'verify', uid: target })).data.verified, true);
  assert.equal(f.state.locks.get(target).verifiedAt, originalTime);
  const rows = [
    { uid: target, creationTime: '2026-01-01' },
    { uid: other, creationTime: '2026-01-01' },
    { uid: 'recreated', creationTime: '2026-02-02' },
    { uid: 'missing', creationTime: '2026-01-01' },
    { uid: 'invalid', creationTime: '2026-01-01' },
  ];
  const records = [
    approval,
    { ...approval, uid: other, state: 'needs-verification', requestedAt: originalTime - 5000 },
    { ...approval, uid: 'recreated' },
    undefined,
    { ...approval, uid: 'invalid', role: 'admin' },
  ];
  let calls = 0;
  const db = {
    collection: name => {
      assert.equal(name, 'roleApprovals');
      return { doc: id => ({ id }) };
    },
    async getAll(...refs) {
      calls++;
      const options = refs.pop();
      assert.deepEqual(options.fieldMask.sort(), [
        'accountCreatedHash',
        'requestedAt',
        'role',
        'state',
        'uid',
        'verifiedAt',
      ]);
      assert.deepEqual(
        refs,
        rows.map(row => approvalReference(db, row.uid)),
      );
      return records.map(record => ({ data: () => record }));
    },
  };
  const invalid = [
    { uid: 'no-date' },
    ...['', '.', '..', 'x/y', 'x\\y', '\u0000'].map(uid => ({ uid, creationTime: '2026-01-01' })),
  ];
  assert.equal((await readDirectoryApprovals(db, invalid)).size, 0);
  await assert.rejects(readDirectoryApprovals(db, Array(51).fill(rows[0])), {
    code: 'INVALID_REQUEST',
  });
  const result = await readDirectoryApprovals(db, [...rows, ...invalid]);
  assert.equal(calls, 1);
  assert.deepEqual(
    [...result],
    [
      [target, { role: 'teacher', state: 'approved', at: new Date(originalTime).toISOString() }],
      [
        other,
        {
          role: 'teacher',
          state: 'needs-verification',
          at: new Date(originalTime - 5000).toISOString(),
        },
      ],
    ],
  );
});
