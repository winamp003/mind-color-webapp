import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { firebaseAccountManagementDependencies } from '../server/account-management-firebase.mjs';
import {
  AccountManagementError,
  createAccountManagementHandler,
} from '../server/account-management-core.mjs';

const clone = value => structuredClone(value);
const user = (uid, role, extra = {}) => ({
  uid,
  email: uid + '@example.test',
  disabled: false,
  customClaims: { ...(role ? { role } : {}), feature: true, nested: { retained: 1 } },
  metadata: { creationTime: '2026-01-01T00:00:00.000Z' },
  tokensValidAfterTime: '2026-01-01T00:00:00.000Z',
  ...extra,
});
function fixture() {
  const users = new Map(
    [
      user('actor', 'admin'),
      user('second', 'admin'),
      user('student', 'student'),
      user('teacher', 'teacher'),
      user('target-admin', 'admin'),
    ].map(value => [value.uid, value]),
  );
  const state = {
    users,
    operations: new Map(),
    gates: new Map(),
    lock: null,
    clock: Date.UTC(2026, 11, 4),
    writes: [],
    constraint: null,
    otherAdmin: true,
    legacyPending: false,
    failPhase: null,
    failFinish: 0,
    rpc: {},
    claimsGate: null,
    afterTransition: null,
    reserveHook: null,
    verifyHook: null,
  };
  const deps = {
    now: () => state.clock,
    verifyToken: async token => {
      if (state.verifyHook) return state.verifyHook(token);
      if (!['actor', 'second', 'student'].includes(token)) throw Error('PRIVATE_UPSTREAM_ERROR');
      return { uid: token, role: token === 'student' ? 'student' : 'admin' };
    },
    getUser: async uid => {
      if (!users.has(uid))
        throw Object.assign(Error('PRIVATE_UPSTREAM_ERROR'), { code: 'auth/user-not-found' });
      return clone(users.get(uid));
    },
    readOperation: async id => clone(state.operations.get(id) || null),
    reserve: async (operation, identity) => {
      if (state.reserveHook) await state.reserveHook(operation, identity);
      const old = state.operations.get(operation.id);
      if (old) {
        if (old.fingerprint !== operation.fingerprint)
          throw new AccountManagementError(409, 'REQUEST_CONFLICT');
        return { operation: clone(old), created: false };
      }
      if (state.lock) throw new AccountManagementError(409, 'ACCOUNT_CHANGE_BUSY');
      if (state.legacyPending) throw new AccountManagementError(409, 'APPROVAL_IN_PROGRESS');
      state.lock = operation.id;
      const previousGate = clone(state.gates.get(operation.uid) || null),
        stored = { ...clone(operation), previousGate };
      state.operations.set(operation.id, stored);
      state.gates.set(operation.uid, {
        blocked: true,
        version: operation.id,
        role: operation.before.role,
      });
      return { operation: clone(stored), created: true };
    },
    checkRoleConstraints: async (uid, before, after) =>
      state.constraint ? state.constraint(uid, before, after) : true,
    hasActiveAdminExcept: async (uid, actor) => {
      assert.notEqual(uid, actor);
      return state.otherAdmin;
    },
    transition: async (operation, expectedPhase, phase, patch = {}) => {
      if (state.failPhase === phase) {
        state.failPhase = null;
        throw Error('PRIVATE_UPSTREAM_ERROR');
      }
      const current = state.operations.get(operation.id);
      if (!current || current.phase !== expectedPhase || state.lock !== operation.id) return null;
      Object.assign(current, clone(patch), { phase });
      if (state.afterTransition) await state.afterTransition(phase, current);
      return clone(current);
    },
    finish: async (operation, expectedPhase, options) => {
      if (state.failFinish) {
        state.failFinish--;
        throw Error('PRIVATE_UPSTREAM_ERROR');
      }
      const current = state.operations.get(operation.id);
      if (
        !current ||
        current.phase !== expectedPhase ||
        state.lock !== operation.id ||
        state.gates.get(operation.uid)?.version !== operation.id
      )
        return null;
      Object.assign(
        current,
        { phase: options.status, status: options.status, code: options.code || null },
        options.recoveryActorUid ? { recoveryActorUid: options.recoveryActorUid } : {},
      );
      if (options.gate === 'restore') {
        if (current.previousGate) state.gates.set(current.uid, clone(current.previousGate));
        else state.gates.delete(current.uid);
      } else
        state.gates.set(current.uid, {
          blocked: current.after.disabled,
          version: current.id,
          role: current.after.role,
          minAuthTime: Math.floor(state.clock / 1000),
        });
      state.lock = null;
      return clone(current);
    },
    setClaims: async (uid, claims) => {
      state.writes.push({ type: 'claims', uid, claims: clone(claims) });
      if (state.claimsGate) await state.claimsGate;
      if (state.rpc.claims === 'before') throw Error('PRIVATE_UPSTREAM_ERROR');
      users.get(uid).customClaims = clone(claims);
      if (state.rpc.claims === 'transport')
        throw Object.assign(Error('PRIVATE_UPSTREAM_ERROR'), { code: 'ETIMEDOUT' });
      if (state.rpc.claims === 'after') throw Error('PRIVATE_UPSTREAM_ERROR');
    },
    setDisabled: async (uid, disabled) => {
      state.writes.push({ type: 'disabled', uid, disabled });
      if (state.rpc.disabled === 'before') throw Error('PRIVATE_UPSTREAM_ERROR');
      users.get(uid).disabled = disabled;
      if (state.rpc.disabled === 'after') throw Error('PRIVATE_UPSTREAM_ERROR');
    },
    revokeTokens: async uid => {
      state.writes.push({ type: 'revoke', uid });
      if (state.rpc.revoke === 'before') throw Error('PRIVATE_UPSTREAM_ERROR');
      users.get(uid).tokensValidAfterTime = new Date(state.clock).toISOString();
      if (state.rpc.revoke === 'after') throw Error('PRIVATE_UPSTREAM_ERROR');
    },
    listOperations: async cursor => ({
      operations: [...state.operations.values()]
        .filter(operation => !cursor || operation.id !== cursor)
        .map(clone),
      nextCursor: null,
    }),
  };
  return { state, deps, handler: createAccountManagementHandler(deps) };
}
async function send(f, body, options = {}) {
  const method = options.method || 'POST',
    headers = {
      Origin: options.origin || 'https://app.example.test',
      'Content-Type': options.contentType || 'application/json',
    };
  if (options.token !== null) headers.Authorization = 'Bearer ' + (options.token || 'actor');
  const response = await f.handler(
    new Request('https://app.example.test/.netlify/functions/account-management', {
      method,
      headers,
      ...(method === 'GET' ? {} : { body: options.raw ?? JSON.stringify(body) }),
    }),
  );
  const raw = await response.text();
  assert.equal(raw.includes('PRIVATE_'), false);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return { status: response.status, data: raw ? JSON.parse(raw) : {} };
}
const change = (uid = 'student', value = { role: 'teacher' }) => ({
  uid,
  change: value,
  reason: Object.hasOwn(value, 'role') ? 'role-correction' : 'account-security',
});
async function proposal(f, request = change(), options = {}) {
  const preview = await send(f, { action: 'preview', ...request }, options);
  assert.equal(preview.status, 200);
  return {
    action: 'apply',
    ...request,
    review: preview.data.review,
    requestId: randomUUID(),
    confirmedUid: request.uid,
  };
}
const count = (f, type) => f.state.writes.filter(write => write.type === type).length;

test('missing, revoked, student and stale administrator identities cannot read or mutate accounts', async () => {
  for (const token of [null, 'invalid', 'student']) {
    const f = fixture();
    for (const body of [{ action: 'history' }, { action: 'preview', ...change() }])
      assert.ok((await send(f, body, { token })).status >= 400);
    assert.equal(f.state.writes.length, 0);
  }
  for (const mode of ['disabled', 'demoted']) {
    const f = fixture();
    if (mode === 'disabled') f.state.users.get('actor').disabled = true;
    else f.state.users.get('actor').customClaims.role = 'student';
    assert.equal((await send(f, { action: 'history' })).status, 403);
  }
});
test('strict read and mutation inputs reject arbitrary histories, actors, free text and claim objects', async () => {
  const f = fixture();
  for (const body of [
    { action: 'history', cursor: 'path/elsewhere' },
    { action: 'history', uid: 'student' },
    { action: 'preview', ...change(), actorUid: 'second' },
    { action: 'preview', ...change(), reason: 'student-private-text' },
    { action: 'preview', ...change('student', { role: 'teacher', disabled: true }) },
    { action: 'preview', ...change('student', { role: 'owner' }) },
    { action: 'preview', ...change('student', { accessVersion: 'forged' }) },
    { action: 'preview', ...change('student/other') },
    { action: 'recover', operationId: 'invalid' },
  ])
    assert.equal((await send(f, body)).status, 400);
  for (const options of [
    { method: 'GET' },
    { origin: 'https://other.example.test' },
    { contentType: 'text/plain' },
    { raw: '{' },
  ])
    assert.ok((await send(f, { action: 'history' }, options)).status >= 400);
  assert.equal((await send(f, { action: 'history', cursor: 'x'.repeat(9000) })).status, 413);
  assert.equal(f.state.writes.length, 0);
});
test('all self changes are business refusals and unknown or legacy targets stay protected', async () => {
  const f = fixture();
  for (const value of [
    { role: 'teacher' },
    { role: null },
    { disabled: true },
    { disabled: false },
  ]) {
    const result = await send(f, { action: 'preview', ...change('actor', value) });
    assert.equal(result.status, 409);
    assert.equal(result.data.code, 'SELF_MANAGEMENT_FORBIDDEN');
  }
  for (const claims of [
    { role: 'unknown' },
    { role: null },
    { admin: true },
    { role: 'student', admin: true },
    { role: 'teacher', isAdmin: true },
  ]) {
    f.state.users.set('other', user('other', null, { customClaims: claims }));
    assert.equal(
      (await send(f, { action: 'preview', ...change('other') })).data.code,
      'TARGET_UNSUPPORTED',
    );
  }
  assert.equal(f.state.writes.length, 0);
});
test('role changes preserve unrelated claims, support authorized admin grants and delete revoked roles', async () => {
  for (const role of ['teacher', 'admin', null]) {
    const f = fixture(),
      before = clone(f.state.users.get('student').customClaims),
      body = await proposal(f, change('student', { role })),
      result = await send(f, body);
    assert.equal(result.status, 200);
    assert.equal(result.data.operation.status, 'completed');
    assert.equal(result.data.operation.id, body.requestId);
    assert.equal(result.data.operation.type, 'role');
    assert.equal(count(f, 'claims'), 1);
    assert.equal(count(f, 'disabled'), 0);
    assert.equal(count(f, 'revoke'), 1);
    const claims = f.state.users.get('student').customClaims;
    assert.equal(claims.feature, before.feature);
    assert.deepEqual(claims.nested, before.nested);
    assert.equal(claims.accessVersion, body.requestId);
    assert.equal(claims.role, role === null ? undefined : role);
    assert.equal(Object.hasOwn(claims, 'role'), role !== null);
    assert.equal(f.state.lock, null);
  }
});
test('disable and restore rotate accessVersion before the distinct disabled write and revoke sessions once', async () => {
  for (const disabled of [true, false]) {
    const f = fixture();
    f.state.users.get('student').disabled = !disabled;
    const body = await proposal(f, change('student', { disabled })),
      result = await send(f, body);
    assert.equal(result.data.operation.status, 'completed');
    assert.equal(result.data.operation.type, 'status');
    assert.deepEqual(
      f.state.writes.map(write => write.type),
      ['claims', 'disabled', 'revoke'],
    );
    assert.equal(f.state.users.get('student').disabled, disabled);
    assert.equal(f.state.gates.get('student').blocked, disabled);
    assert.equal(f.state.gates.get('student').version, body.requestId);
  }
});
test('stale reviews, UID confirmation errors, no-change requests and claim capacity fail before reservation', async () => {
  const f = fixture(),
    body = await proposal(f);
  assert.equal((await send(f, { ...body, confirmedUid: 'teacher' })).status, 400);
  f.state.users.get('student').customClaims.extra = true;
  assert.equal((await send(f, body)).data.code, 'TARGET_CHANGED');
  assert.equal(f.state.operations.size, 0);
  assert.equal(
    (await send(f, { action: 'preview', ...change('teacher', { role: 'teacher' }) })).data.code,
    'NO_CHANGE',
  );
  f.state.users.get('student').customClaims.large = 'x'.repeat(1100);
  assert.equal((await send(f, { action: 'preview', ...change() })).data.code, 'CLAIMS_TOO_LARGE');
  assert.equal(f.state.writes.length, 0);
});
test('last-admin, closed-gate class constraints and legacy approval reservations fail without Auth writes', async () => {
  const f = fixture();
  f.state.otherAdmin = false;
  assert.equal(
    (await send(f, { action: 'preview', ...change('target-admin', { role: 'student' }) })).data
      .code,
    'LAST_ADMIN_REQUIRED',
  );
  const g = fixture(),
    body = await proposal(g);
  g.state.gates.set('student', { version: 'old-version', blocked: false, role: 'student' });
  g.state.constraint = async target => {
    if (g.state.lock) {
      assert.equal(g.state.gates.get(target).blocked, true);
      throw new AccountManagementError(409, 'CLASS_CONFLICT');
    }
    return true;
  };
  const result = await send(g, body);
  assert.equal(result.data.operation.status, 'rejected');
  assert.equal(result.data.operation.code, 'CLASS_CONFLICT');
  assert.equal(g.state.gates.get('student').version, 'old-version');
  assert.equal(g.state.lock, null);
  assert.equal(g.state.writes.length, 0);
  const h = fixture(),
    reserved = await proposal(h);
  h.state.legacyPending = true;
  assert.equal((await send(h, reserved)).data.code, 'APPROVAL_IN_PROGRESS');
  assert.equal(h.state.writes.length, 0);
});
test('same idempotency intent returns its stored result while changed intent is refused', async () => {
  const f = fixture(),
    body = await proposal(f),
    first = await send(f, body),
    again = await send(f, body);
  assert.deepEqual(again.data.operation, first.data.operation);
  assert.equal(count(f, 'claims'), 1);
  assert.equal(count(f, 'revoke'), 1);
  assert.equal(
    (await send(f, { ...body, change: { role: 'admin' } })).data.code,
    'IDEMPOTENCY_CONFLICT',
  );
});
test('a single durable global reservation serializes simultaneous changes to different accounts', async () => {
  const f = fixture(),
    first = await proposal(f),
    second = await proposal(f, change('teacher', { role: 'student' }));
  let release, startedResolve;
  f.state.claimsGate = new Promise(resolve => {
    release = resolve;
  });
  const started = new Promise(resolve => {
    startedResolve = resolve;
  });
  f.state.afterTransition = async phase => {
    if (phase === 'claims-attempted') startedResolve();
  };
  const running = send(f, first);
  await started;
  assert.equal((await send(f, second)).data.code, 'ACCOUNT_CHANGE_BUSY');
  release();
  assert.equal((await running).data.operation.status, 'completed');
  assert.equal(count(f, 'claims'), 1);
});
test('settled RPC errors after their effects are verified without replaying claims, disabled or revoke writes', async () => {
  for (const phase of ['claims', 'disabled', 'revoke']) {
    const f = fixture();
    f.state.rpc[phase] = 'after';
    const body = await proposal(f, change('student', { disabled: true })),
      result = await send(f, body);
    assert.equal(result.data.operation.status, 'completed');
    assert.equal(count(f, 'claims'), 1);
    assert.equal(count(f, 'disabled'), 1);
    assert.equal(count(f, 'revoke'), 1);
  }
});
test('settled errors without the desired effect keep the gate blocked and are never blindly replayed', async () => {
  for (const phase of ['claims', 'disabled', 'revoke']) {
    const f = fixture();
    f.state.rpc[phase] = 'before';
    const body = await proposal(f, change('student', { disabled: true })),
      result = await send(f, body);
    assert.equal(result.data.operation.status, 'needs-verification');
    const before = clone(f.state.writes);
    await send(f, { action: 'recover', operationId: body.requestId });
    assert.deepEqual(f.state.writes, before);
    assert.equal(f.state.gates.get('student').blocked, true);
    assert.equal(f.state.lock, body.requestId);
  }
});
test('transport-ambiguous calls and a crash before durable RPC proof never release or replay in-app', async () => {
  for (const mode of ['transport', 'crash']) {
    const f = fixture();
    if (mode === 'transport') f.state.rpc.claims = 'transport';
    else f.state.failPhase = 'claims-settled';
    const body = await proposal(f),
      result = await send(f, body);
    assert.equal(
      mode === 'crash' ? result.status : result.data.operation.code,
      mode === 'crash' ? 503 : 'MANUAL_REVIEW_REQUIRED',
    );
    const recovered = await send(f, { action: 'recover', operationId: body.requestId });
    assert.equal(recovered.data.operation.code, 'MANUAL_REVIEW_REQUIRED');
    assert.equal(count(f, 'claims'), 1);
    assert.equal(count(f, 'revoke'), 0);
    assert.equal(f.state.lock, body.requestId);
    const history = await send(f, { action: 'history' });
    assert.equal(history.data.operations[0].code, 'MANUAL_REVIEW_REQUIRED');
  }
});
test('final audit failure is recoverable by another fresh administrator without Auth replay', async () => {
  const f = fixture(),
    body = await proposal(f);
  f.state.failFinish = 1;
  const failed = await send(f, body);
  assert.equal(failed.status, 503);
  assert.equal(failed.data.operationId, body.requestId);
  assert.equal(f.state.operations.get(body.requestId).phase, 'revoked');
  assert.equal(f.state.gates.get('student').blocked, true);
  const recovered = await send(
    f,
    { action: 'recover', operationId: body.requestId },
    { token: 'second' },
  );
  assert.equal(recovered.data.operation.status, 'completed');
  assert.equal(recovered.data.operation.actorUid, 'actor');
  assert.equal(f.state.operations.get(body.requestId).recoveryActorUid, 'second');
  assert.equal(count(f, 'claims'), 1);
  assert.equal(count(f, 'revoke'), 1);
  assert.equal(f.state.lock, null);
});
test('concurrent recover workers claim a pending next step exactly once', async () => {
  const f = fixture(),
    body = await proposal(f);
  f.state.failPhase = 'revoke-attempted';
  assert.equal((await send(f, body)).status, 503);
  assert.equal(f.state.operations.get(body.requestId).phase, 'auth-confirmed');
  const recovered = await Promise.all([
    send(f, { action: 'recover', operationId: body.requestId }),
    send(f, { action: 'recover', operationId: body.requestId }, { token: 'second' }),
  ]);
  assert.equal(
    recovered.some(result => result.data.operation.status === 'completed'),
    true,
  );
  assert.equal(count(f, 'claims'), 1);
  assert.equal(count(f, 'revoke'), 1);
  assert.equal(f.state.lock, null);
});
test('only the original actor can start a ready mutation, and recreated targets keep their gate closed', async () => {
  const f = fixture(),
    body = await proposal(f);
  f.state.failPhase = 'claims-attempted';
  assert.equal((await send(f, body)).status, 503);
  assert.equal(f.state.operations.get(body.requestId).phase, 'ready');
  const other = await send(
    f,
    { action: 'recover', operationId: body.requestId },
    { token: 'second' },
  );
  assert.equal(other.data.operation.code, 'ORIGINAL_ACTOR_REQUIRED');
  assert.equal(f.state.writes.length, 0);
  f.state.users.get('student').metadata.creationTime = '2026-02-01T00:00:00.000Z';
  const recreated = await send(f, { action: 'recover', operationId: body.requestId });
  assert.equal(recreated.data.operation.code, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(f.state.gates.get('student').blocked, true);
  assert.equal(f.state.lock, body.requestId);
  assert.equal(f.state.writes.length, 0);
});
test('a target deleted after reservation keeps its old sessions fenced', async () => {
  const f = fixture(),
    body = await proposal(f);
  const reserve = f.deps.reserve;
  f.deps.reserve = async (operation, identity) => {
    const result = await reserve(operation, identity);
    f.state.users.delete(operation.uid);
    return result;
  };
  const reply = await send(f, body);
  assert.equal(reply.data.operation.code, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(f.state.gates.get('student').blocked, true);
  assert.equal(f.state.lock, body.requestId);
  assert.equal(f.state.writes.length, 0);
});
test('fresh administrator checks immediately before writes catch a role loss during constraint reads', async () => {
  const f = fixture(),
    body = await proposal(f);
  f.state.constraint = async () => {
    if (f.state.lock) f.state.users.get('actor').customClaims.role = 'student';
    return true;
  };
  const result = await send(f, body);
  assert.equal(result.status, 403);
  assert.equal(result.data.code, 'ADMIN_REQUIRED');
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.state.lock, null);
  assert.equal(f.state.gates.has('student'), false);
});
test('adapter authentication refusals remain 401/403 and cannot be mistaken for transient server failures', async () => {
  for (const [status, code] of [
    [401, 'AUTH_REQUIRED'],
    [403, 'ADMIN_REQUIRED'],
  ]) {
    const f = fixture(),
      body = await proposal(f);
    f.state.reserveHook = async () => {
      throw Object.assign(Error('PRIVATE_UPSTREAM_ERROR'), { status, code });
    };
    const result = await send(f, body);
    assert.equal(result.status, status);
    assert.equal(result.data.code, code);
    assert.equal(f.state.writes.length, 0);
  }
});
test('audit and history expose only enumerated metadata rather than claims, hashes or future nested fields', async () => {
  const f = fixture(),
    body = await proposal(f);
  await send(f, body);
  const stored = f.state.operations.get(body.requestId);
  stored.before.privateData = 'PRIVATE_AUDIT_VALUE';
  stored.after.privateData = 'PRIVATE_AUDIT_VALUE';
  stored.passwordHash = 'PRIVATE_HASH';
  stored.customClaims = { hidden: 'PRIVATE_CLAIM' };
  const result = await send(f, { action: 'history' });
  assert.equal(result.status, 200);
  const operation = result.data.operations[0];
  assert.deepEqual(Object.keys(operation).sort(), [
    'actorUid',
    'after',
    'before',
    'createdAt',
    'id',
    'reason',
    'status',
    'type',
    'uid',
  ]);
  assert.deepEqual(Object.keys(operation.before).sort(), ['disabled', 'role']);
  assert.deepEqual(Object.keys(operation.after).sort(), ['disabled', 'role']);
});

test('account management checks the server switch before initializing Admin SDK outside a loopback test', async () => {
  const local = {
    NODE_ENV: 'test',
    CHAT_ALLOW_EMULATORS: 'true',
    FIREBASE_PROJECT_ID: 'demo-mind-color',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: 'localhost:8080',
  };
  let calls = 0;
  const deps = env =>
    firebaseAccountManagementDependencies({
      env,
      servicesFactory() {
        calls++;
        return { auth: { getUser: async uid => ({ uid }) } };
      },
    });
  for (const env of [
    {},
    { VITE_ACCOUNT_MANAGEMENT_ENABLED: 'true' },
    { ACCOUNT_MANAGEMENT_ENABLED: 'false', CLASS_MANAGEMENT_ENABLED: 'true' },
    { ...local, NODE_ENV: 'production' },
    { ...local, NETLIFY: 'true' },
    { ...local, VERCEL: '1' },
    { ...local, FIREBASE_PROJECT_ID: 'other' },
    { ...local, FIRESTORE_EMULATOR_HOST: 'example.test:8080' },
    { ...local, FIREBASE_AUTH_EMULATOR_HOST: '' },
  ]) {
    assert.throws(() => deps(env).getUser('test-admin'), {
      status: 503,
      code: 'ACCOUNT_MANAGEMENT_UNAVAILABLE',
    });
  }
  assert.equal(calls, 0);
  for (const env of [local, { NETLIFY: 'true', ACCOUNT_MANAGEMENT_ENABLED: 'true' }]) {
    assert.deepEqual(await deps(env).getUser('test-admin'), { uid: 'test-admin' });
  }
  assert.equal(calls, 2);
});
test('legacy admin sessions and matching versioned sessions can read account history', async () => {
  for (const accessVersion of [undefined, randomUUID()]) {
    const f = fixture();
    const session = { uid: 'actor', role: 'admin' };
    if (accessVersion) {
      session.accessVersion = accessVersion;
      f.state.users.get('actor').customClaims.accessVersion = accessVersion;
    }
    f.deps.verifyToken = async () => clone(session);
    assert.equal((await send(f, { action: 'history' })).status, 200);
    session.accessVersion = randomUUID();
    assert.equal((await send(f, { action: 'history' })).status, 403);
    assert.equal(f.state.writes.length, 0);
  }
});
