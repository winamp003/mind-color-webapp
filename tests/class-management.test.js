import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createClassManagementHandler,
  classHash,
  validateClassChange,
  ClassManagementError,
} from '../server/class-management-core.mjs';
import { firebaseClassManagementDependencies } from '../server/class-management-firebase.mjs';

const origin = 'https://example.test';
const change = { kind: 'create', name: '가상 5학년 1반', year: 2026, grade: 5, section: '1' };
function fixture() {
  const calls = [];
  const deps = {
    authorize: async token => {
      if (token !== 'admin-fixture') throw new ClassManagementError(403, 'ADMIN_REQUIRED');
      return { uid: 'admin', role: 'admin' };
    },
  };
  for (const action of ['list', 'detail', 'candidates', 'preview', 'apply', 'history'])
    deps[action] = async (body, identity) => {
      calls.push({ body, identity });
      return { safe: true };
    };
  const handler = createClassManagementHandler(deps);
  return {
    calls,
    deps,
    send: (body, extra = {}) =>
      handler(
        new Request(origin + '/api/class-management', {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            Authorization: 'Bearer admin-fixture',
            ...extra,
          },
          body: JSON.stringify(body),
        }),
      ),
    handler,
  };
}
test('class endpoint requires verified same-origin administrator before reading any metadata', async () => {
  const f = fixture();
  assert.equal((await f.send({ action: 'list' }, { Authorization: '' })).status, 401);
  assert.equal((await f.send({ action: 'list' }, { Authorization: 'Bearer student' })).status, 403);
  assert.equal((await f.send({ action: 'list' }, { Origin: 'https://attacker.test' })).status, 403);
  assert.equal(f.calls.length, 0);
});
test('class changes reject roles, credentials, content and unrecognized administrative operations', async () => {
  const f = fixture();
  for (const body of [
    { action: 'delete', classId: 'class-a' },
    { action: 'preview', change: { ...change, token: 'fixture' }, reason: 'class-setup' },
    { action: 'list', role: 'admin' },
    { action: 'list', privateRecords: true },
  ])
    assert.equal((await f.send(body)).status, 400);
  assert.equal(f.calls.length, 0);
});
test('academic identity validates integer year and grade and normalized bounded section', () => {
  assert.equal(validateClassChange({ ...change, section: ' A ' }).section, 'A');
  for (const invalid of [
    { year: 1999 },
    { grade: 13 },
    { section: '' },
    { name: '\nname' },
    { year: '2026' },
  ])
    assert.throws(() => validateClassChange({ ...change, ...invalid }));
});
test('membership input permits at most twenty distinct explicit identities and restricts moves', () => {
  const move = {
    kind: 'membership',
    classId: 'new',
    version: 1,
    role: 'student',
    uids: ['b', 'a'],
    mode: 'move',
    fromClassId: 'old',
  };
  assert.deepEqual(validateClassChange(move).uids, ['a', 'b']);
  const teacherMove = { ...move, role: 'teacher', uids: ['a'] };
  assert.deepEqual(validateClassChange(teacherMove), teacherMove);
  assert.throws(() => validateClassChange({ ...teacherMove, fromClassId: 'new' }));
  for (const invalid of [
    { uids: ['a', 'a'] },
    { role: 'admin' },
    { role: 'teacher' },
    { fromClassId: 'new' },
    { uids: ['../target'] },
    { uids: Array.from({ length: 21 }, (_, i) => 'user' + i) },
  ])
    assert.throws(() => validateClassChange({ ...move, ...invalid }));
});
test('mutation requires a fixed reason, review and UUID rather than caller audit fields', async () => {
  const f = fixture();
  const body = {
    action: 'apply',
    change,
    reason: 'class-setup',
    review: 'a'.repeat(64),
    requestId: '11111111-1111-4111-8111-111111111111',
  };
  assert.equal((await f.send(body)).status, 200);
  for (const invalid of [
    { reason: 'private free text' },
    { review: '' },
    { requestId: 'again' },
    { actorUid: 'someone' },
  ])
    assert.equal((await f.send({ ...body, ...invalid })).status, 400);
  assert.equal(f.calls.length, 1);
});
test('list validation bounds page and query inputs while accepting empty filters', async () => {
  const f = fixture();
  assert.equal(
    (await f.send({ action: 'list', status: 'all', year: '', grade: '', section: '' })).status,
    200,
  );
  for (const invalid of [
    { page: 0 },
    { page: 1.5 },
    { query: 'q'.repeat(121) },
    { status: 'deleted' },
    { grade: 'anything' },
  ])
    assert.equal((await f.send({ action: 'list', ...invalid })).status, 400);
});
test('latest authorization is checked again before sending a successful response', async () => {
  const f = fixture();
  let authorized = 0;
  f.deps.authorize = async () => {
    if (++authorized > 1) throw new ClassManagementError(403, 'ADMIN_REQUIRED');
    return { uid: 'admin', role: 'admin' };
  };
  const response = await f.send({ action: 'list' });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { code: 'ADMIN_REQUIRED' });
});
test('unrecognized storage failures expose no source error or account data', async () => {
  const f = fixture();
  f.deps.list = async () => {
    throw Error('SYNTHETIC_PRIVATE_UPSTREAM');
  };
  const response = await f.send({ action: 'list' });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'CLASS_MANAGEMENT_UNAVAILABLE' });
});
test('401 and 403 failures from other modules pass on only known codes', async () => {
  const f = fixture();
  for (const [status, code, expected] of [
    [401, 'AUTH_REQUIRED', 'AUTH_REQUIRED'],
    [403, 'ADMIN_REQUIRED', 'ADMIN_REQUIRED'],
    [401, 'SYNTHETIC_UPSTREAM_CODE', 'AUTH_REQUIRED'],
    [403, 'SYNTHETIC_UPSTREAM_CODE', 'ADMIN_REQUIRED'],
  ]) {
    f.deps.list = async () => {
      throw Object.assign(Error('SYNTHETIC_PRIVATE_UPSTREAM'), { status, code });
    };
    const response = await f.send({ action: 'list' });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { code: expected });
  }
});
test('oversized requests fail before any list, preview or mutation', async () => {
  const f = fixture();
  assert.equal(
    (await f.send({ action: 'preview', change, reason: 'class-setup', extra: 'x'.repeat(17000) }))
      .status,
    413,
  );
  assert.equal(f.calls.length, 0);
});
test('review hashes bind meaning while remaining independent of object field order', () => {
  assert.equal(classHash({ a: 1, b: 2 }), classHash({ b: 2, a: 1 }));
  assert.notEqual(classHash({ classId: 'old' }), classHash({ classId: 'new' }));
});

test('the class capacity boundary refuses a new class before the directory becomes unreadable', async () => {
  const docs = Array.from({ length: 250 }, (_, i) => ({
    id: 'class-' + i,
    data: () => ({ name: 'Synthetic class ' + i }),
  }));
  const query = {
    select() {
      return this;
    },
    limit() {
      return this;
    },
    async get() {
      return { docs, size: docs.length };
    },
  };
  const deps = firebaseClassManagementDependencies({
    servicesFactory: () => ({ db: { collection: () => query } }),
    env: {
      NODE_ENV: 'test',
      CHAT_ALLOW_EMULATORS: 'true',
      FIREBASE_PROJECT_ID: 'demo-mind-color',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    },
  });
  await assert.rejects(
    () => deps.preview({ change, reason: 'class-setup' }, { uid: 'admin' }),
    error => error.code === 'CLASS_LIMIT' && error.status === 409,
  );
});

const testEnv = {
  NODE_ENV: 'test',
  CHAT_ALLOW_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: 'demo-mind-color',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
};
const emptyClass = {
  id: 'class-empty',
  name: '가상 6학년 2반',
  year: 2026,
  grade: 6,
  section: '2',
  status: 'active',
  version: 4,
  consentEpoch: 0,
};
// Minimal read-only Firestore stand-in: a path in `filled` returns one document, every other subcollection is empty.
function deleteDeps(filled = []) {
  const result = docs => ({ docs, size: docs.length, empty: !docs.length });
  const query = path => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    where() {
      return query(path + '?where');
    },
    async get() {
      if (path === 'classes')
        return result([emptyClass].map(item => ({ id: item.id, data: () => item })));
      return result(filled.includes(path) ? [{ id: 'synthetic' }] : []);
    },
    doc(id) {
      return { collection: name => query(path + '/' + id + '/' + name) };
    },
  });
  return firebaseClassManagementDependencies({
    servicesFactory: () => ({ db: { collection: name => query(name) } }),
    env: testEnv,
  });
}
const deletion = { kind: 'delete', classId: emptyClass.id, version: 4, name: emptyClass.name };

test('class deletion input needs the class, version, retyped name and a deletion-only reason', async () => {
  assert.deepEqual(validateClassChange({ ...deletion, name: ' 가상 6학년 2반 ' }), deletion);
  for (const invalid of [
    { classId: undefined },
    { version: undefined },
    { version: -1 },
    { name: '' },
    { name: '\n' },
    { status: 'inactive' },
    { uids: ['a'] },
    { year: 2026 },
  ])
    assert.throws(() => validateClassChange({ ...deletion, ...invalid }));
  const f = fixture();
  assert.equal(
    (await f.send({ action: 'preview', change: deletion, reason: 'duplicate-class' })).status,
    200,
  );
  assert.equal(
    (await f.send({ action: 'preview', change: deletion, reason: 'created-by-mistake' })).status,
    200,
  );
  for (const reason of ['term-ended', 'class-correction', 'private free text'])
    assert.equal((await f.send({ action: 'preview', change: deletion, reason })).status, 400);
  // Deletion reasons do not unlock any other kind of change.
  assert.equal(
    (await f.send({ action: 'preview', change, reason: 'duplicate-class' })).status,
    400,
  );
  assert.equal(f.calls.length, 2);
});

test('only an empty class with the exact name and current version produces a deletion review', async () => {
  const preview = await deleteDeps().preview(
    { change: deletion, reason: 'duplicate-class' },
    { uid: 'admin' },
  );
  assert.match(preview.review, /^[a-f0-9]{64}$/);
  assert.equal(preview.after, null);
  assert.equal(preview.before.name, emptyClass.name);
  await assert.rejects(
    () =>
      deleteDeps().preview(
        { change: { ...deletion, name: '가상 6학년 3반' }, reason: 'duplicate-class' },
        { uid: 'admin' },
      ),
    error => error.code === 'CLASS_NAME_MISMATCH' && error.status === 409,
  );
  await assert.rejects(
    () =>
      deleteDeps().preview(
        { change: { ...deletion, version: 3 }, reason: 'duplicate-class' },
        { uid: 'admin' },
      ),
    error => error.code === 'CLASS_CHANGED' && error.status === 409,
  );
  for (const filled of [
    'classes/class-empty/members',
    'classes/class-empty/sharedRecords',
    'classes/class-empty/autoRecords',
    'classes/class-empty/autoFeed',
    'classes/class-empty/activities',
    'classes/class-empty/feedback',
    'learningWorksheets?where',
  ])
    await assert.rejects(
      () =>
        deleteDeps([filled]).preview(
          { change: deletion, reason: 'created-by-mistake' },
          { uid: 'admin' },
        ),
      error => error.code === 'CLASS_NOT_EMPTY' && error.status === 409,
      filled,
    );
});
