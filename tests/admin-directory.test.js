import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createAdminDirectoryHandler,
  projectDirectoryUser,
} from '../server/admin-directory-core.mjs';
import {
  firebaseDirectoryDependencies,
  DIRECTORY_CLASS_LIMIT,
} from '../server/admin-directory-firebase.mjs';

const clone = value => structuredClone(value);
const account = (uid, claims = {}, extra = {}) => ({
  uid,
  email: uid + '@example.test',
  displayName: uid,
  disabled: false,
  customClaims: claims,
  metadata: { creationTime: '2026-01-01' },
  ...extra,
});
const defaults = () => [
  account('admin', { role: 'admin' }),
  account('student', { role: 'student' }, { displayName: '가나 학생' }),
  account('teacher', { role: 'teacher' }),
  account('pending'),
  account('disabled-pending', {}, { disabled: true }),
  account('unknown', { role: 'unknown' }),
  account('null-role', { role: null }),
  account('legacy', { admin: true }),
];
function fixture({ rows = defaults(), limits = {} } = {}) {
  const state = {
    rows,
    clock: Date.UTC(2026, 11, 3),
    scans: [],
    classes: [],
    checks: 0,
    verifications: 0,
    actor: account('admin', { role: 'admin' }),
    read: null,
    list: null,
    verify: null,
  };
  const deps = {
    now: () => state.clock,
    verifyToken: async token => {
      state.verifications++;
      if (state.verify) return state.verify(token, state.verifications);
      if (token === 'invalid') throw Error('UPSTREAM_PRIVATE_ERROR');
      return {
        uid: token === 'student' ? 'student' : 'admin',
        role: token === 'student' ? 'student' : token === 'roleless' ? null : 'admin',
      };
    },
    getUser: async uid => {
      state.checks++;
      if (uid !== state.actor.uid) throw Error('UPSTREAM_PRIVATE_ERROR');
      return clone(state.actor);
    },
    listUsers: async (size, cursor) => {
      state.scans.push({ size, cursor });
      return state.list ? state.list(size, cursor) : { users: clone(state.rows) };
    },
    readClasses: async (uid, role) => {
      state.classes.push({ uid, role });
      return state.read ? state.read(uid, role) : { classes: [], membershipStatus: 'unassigned' };
    },
  };
  return { state, deps, handler: createAdminDirectoryHandler(deps, limits) };
}
async function send(f, body = { action: 'list' }, options = {}) {
  const method = options.method || 'POST',
    headers = {
      Origin: options.origin || 'https://app.example.test',
      'Content-Type': options.contentType || 'application/json',
    };
  if (options.token !== null) headers.Authorization = 'Bearer ' + (options.token || 'admin');
  const response = await f.handler(
    new Request('https://app.example.test/.netlify/functions/admin-directory', {
      method,
      headers,
      ...(method === 'GET' ? {} : { body: options.raw ?? JSON.stringify(body) }),
    }),
  );
  const raw = await response.text();
  assert.equal(raw.includes('UPSTREAM_PRIVATE_ERROR'), false);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return { status: response.status, data: raw ? JSON.parse(raw) : {} };
}
test('directory projection classifies unknown and legacy roles without returning Auth secrets', () => {
  const source = account(
    'user',
    {},
    {
      passwordHash: 'PRIVATE_HASH',
      passwordSalt: 'PRIVATE_SALT',
      providerData: [{ accessToken: 'PRIVATE_PROVIDER' }],
      refreshToken: 'PRIVATE_REFRESH',
    },
  );
  assert.deepEqual(projectDirectoryUser(source), {
    uid: 'user',
    displayName: 'user',
    email: 'user@example.test',
    role: 'pending',
    disabled: false,
    approvalEligible: true,
  });
  assert.equal(projectDirectoryUser(account('disabled', {}, { disabled: true })).role, 'pending');
  assert.equal(
    projectDirectoryUser(account('disabled', {}, { disabled: true })).approvalEligible,
    false,
  );
  for (const email of [undefined, null, ''])
    for (const disabled of [false, true]) {
      const row = projectDirectoryUser(account('no-email', {}, { email, disabled }));
      assert.equal(row.role, 'other');
      assert.equal(row.approvalEligible, false);
    }
  for (const claims of [
    { role: null },
    { role: '' },
    { role: 'unknown' },
    { admin: true },
    { isAdmin: true },
  ])
    assert.equal(projectDirectoryUser(account('other', claims)).role, 'other');
});
test('anonymous, invalid, student, roleless, disabled and demoted administrators receive no directory', async () => {
  for (const token of [null, 'invalid', 'student', 'roleless']) {
    const f = fixture(),
      result = await send(f, { action: 'list' }, { token });
    assert.ok(result.status >= 400);
    assert.equal(f.state.scans.length, 0);
    assert.equal(result.data.users, undefined);
  }
  for (const mode of ['disabled', 'demoted']) {
    const f = fixture();
    if (mode === 'disabled') f.state.actor.disabled = true;
    else f.state.actor.customClaims.role = 'student';
    assert.equal((await send(f)).status, 403);
    assert.equal(f.state.scans.length, 0);
  }
});
test('read-only request schema rejects write actions, actor fields, invalid filters and oversized bodies', async () => {
  for (const body of [
    { action: 'approve' },
    { action: 'disable' },
    { action: 'assign' },
    { action: 'list', uid: 'another' },
    { action: 'list', role: 'owner' },
    { action: 'list', status: 'active' },
    { action: 'list', sort: 'customClaims' },
    { action: 'list', page: 0 },
    { action: 'list', pageSize: 100 },
    { action: 'list', query: 'x'.repeat(121) },
    { action: 'list', snapshotId: 'forged' },
    { action: 'list', refresh: true, page: 2 },
  ]) {
    const f = fixture();
    assert.equal((await send(f, body)).status, 400);
    assert.equal(f.state.scans.length, 0);
  }
  for (const options of [
    { method: 'GET' },
    { origin: 'https://elsewhere.example.test' },
    { contentType: 'text/plain' },
    { raw: '{"action":' },
  ]) {
    const f = fixture();
    assert.ok((await send(f, { action: 'list' }, options)).status >= 400);
    assert.equal(f.state.scans.length, 0);
  }
  assert.equal((await send(fixture(), { action: 'list', query: 'x'.repeat(5000) })).status, 413);
});
test('global counts, NFC name/email search, role and disabled status are independent', async () => {
  const f = fixture(),
    initial = await send(f);
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.data.counts, {
    total: 8,
    student: 1,
    teacher: 1,
    admin: 1,
    pending: 2,
    other: 3,
    enabled: 7,
    disabled: 1,
  });
  assert.equal(initial.data.complete, true);
  assert.match(initial.data.asOf, /Z$/);
  assert.match(initial.data.expiresAt, /Z$/);
  assert.equal(Date.parse(initial.data.expiresAt) - Date.parse(initial.data.asOf), 60_000);
  const searched = await send(f, { action: 'list', query: '가나'.normalize('NFD') });
  assert.deepEqual(
    searched.data.users.map(user => user.uid),
    ['student'],
  );
  assert.deepEqual(searched.data.counts, initial.data.counts);
  const email = await send(f, { action: 'list', query: 'TEACHER@EXAMPLE' });
  assert.deepEqual(
    email.data.users.map(user => user.uid),
    ['teacher'],
  );
  const disabled = await send(f, { action: 'list', role: 'pending', status: 'disabled' });
  assert.deepEqual(
    disabled.data.users.map(user => user.uid),
    ['disabled-pending'],
  );
  assert.equal(disabled.data.users[0].approvalEligible, false);
  assert.equal(f.state.scans.length, 1);
  assert.equal(f.state.verifications, 8);
  assert.equal(f.state.checks, 8);
});
test('name search includes the tail of a complete supported Auth display name', async () => {
  const displayName = '가'.repeat(100) + '이름끝검색',
    f = fixture({ rows: [account('long-name', {}, { displayName })] });
  const result = await send(f, { action: 'list', query: '이름끝검색' });
  assert.equal(result.status, 200);
  assert.equal(result.data.filteredTotal, 1);
  assert.equal(result.data.users[0].displayName, displayName);
});
test('pagination and stable sort use the whole snapshot while metadata is read only for the current page', async () => {
  const rows = Array.from({ length: 23 }, (_, i) =>
      account(
        'uid-' + String(i).padStart(2, '0'),
        { role: 'student' },
        { displayName: '같은 이름' },
      ),
    ),
    f = fixture({ rows });
  const first = await send(f, { action: 'list', pageSize: 10 });
  assert.equal(first.data.filteredTotal, 23);
  assert.equal(first.data.pageCount, 3);
  assert.equal(first.data.users[0].uid, 'uid-00');
  assert.equal(f.state.classes.length, 10);
  const second = await send(f, {
    action: 'list',
    page: 2,
    pageSize: 10,
    snapshotId: first.data.snapshotId,
    direction: 'desc',
  });
  assert.deepEqual(
    second.data.users.map(user => user.uid),
    rows.slice(10, 20).map(user => user.uid),
  );
  assert.equal(f.state.classes.length, 20);
  assert.equal(f.state.scans.length, 1);
  assert.equal(
    (await send(f, { action: 'list', page: 4, pageSize: 10 })).data.code,
    'PAGE_OUT_OF_RANGE',
  );
  const empty = await send(f, { action: 'list', query: 'no-match' });
  assert.equal(empty.data.pageCount, 1);
  assert.equal(empty.data.filteredTotal, 0);
  assert.deepEqual(empty.data.users, []);
});
test('revision is deterministic across Auth page order and cache regeneration', async () => {
  const a = fixture(),
    b = fixture({ rows: defaults().reverse() });
  const first = await send(a),
    second = await send(b);
  assert.equal(first.data.snapshotId, second.data.snapshotId);
  a.state.clock += 60_001;
  const renewed = await send(a, { action: 'list', snapshotId: first.data.snapshotId });
  assert.equal(renewed.status, 200);
  assert.equal(a.state.scans.length, 2);
  assert.equal(renewed.data.snapshotId, first.data.snapshotId);
  a.state.rows[1].displayName = '바뀐 이름';
  const refreshed = await send(a, { action: 'list', refresh: true });
  assert.notEqual(refreshed.data.snapshotId, first.data.snapshotId);
  assert.deepEqual(await send(a, { action: 'list', snapshotId: first.data.snapshotId }), {
    status: 409,
    data: { code: 'DIRECTORY_CHANGED' },
  });
});
test('fresh identity, token revocation and server role are checked again after metadata reads', async () => {
  for (const mode of ['demoted', 'disabled', 'revoked', 'different-uid', 'different-role']) {
    const f = fixture();
    f.state.read = async () => {
      if (mode === 'demoted') f.state.actor.customClaims.role = 'student';
      if (mode === 'disabled') f.state.actor.disabled = true;
      return { classes: [], membershipStatus: 'unassigned' };
    };
    if (['revoked', 'different-uid', 'different-role'].includes(mode))
      f.state.verify = async (token, count) => {
        if (count === 1) return { uid: 'admin', role: 'admin' };
        if (mode === 'revoked') throw Error('UPSTREAM_PRIVATE_ERROR');
        return {
          uid: mode === 'different-uid' ? 'another' : 'admin',
          role: mode === 'different-role' ? 'student' : 'admin',
        };
      };
    const result = await send(f);
    assert.equal(result.status, mode === 'revoked' ? 401 : 403);
    assert.equal(result.data.users, undefined);
    assert.equal(f.state.verifications, 2);
  }
});
test('partial scans, repeated cursors, duplicate UIDs and capacity failures never expose partial counts', async () => {
  const cases = [
    {
      list: async (size, cursor) => {
        if (cursor) throw Error('UPSTREAM_PRIVATE_ERROR');
        return { users: [account('one')], pageToken: 'next' };
      },
    },
    { list: async () => ({ users: [account(crypto.randomUUID())], pageToken: 'repeated' }) },
    { list: async () => ({ users: [account('one'), account('one')] }) },
    { rows: [account('one'), account('two')], limits: { maxUsers: 1 } },
    { rows: [account('one')], limits: { maxBytes: 2 } },
    { list: async () => ({ users: [account('one')], pageToken: 'more' }), limits: { maxPages: 1 } },
  ];
  for (const scenario of cases) {
    const f = fixture(scenario);
    if (scenario.list) f.state.list = scenario.list;
    const result = await send(f);
    assert.equal(result.status, 503);
    assert.deepEqual(result.data, { code: 'DIRECTORY_UNAVAILABLE' });
  }
});
test('concurrent queries and explicit refresh share one in-flight full scan', async () => {
  const f = fixture();
  let release, startedResolve;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    started = new Promise(resolve => {
      startedResolve = resolve;
    });
  f.state.list = async () => {
    startedResolve();
    await gate;
    return { users: defaults() };
  };
  const first = send(f);
  await started;
  const second = send(f, { action: 'list', refresh: true, query: 'student' });
  await new Promise(resolve => setImmediate(resolve));
  release();
  const results = await Promise.all([first, second]);
  assert.deepEqual(
    results.map(result => result.status),
    [200, 200],
  );
  assert.equal(f.state.scans.length, 1);
  assert.equal(results[0].data.snapshotId, results[1].data.snapshotId);
});
test('a timed out scan frees its slot and its late result cannot replace a newer snapshot', async () => {
  const f = fixture({ limits: { scanTimeoutMs: 15 } });
  let release;
  f.state.list = async () =>
    new Promise(resolve => {
      release = resolve;
    });
  assert.equal((await send(f)).status, 503);
  f.state.list = async () => ({ users: [account('fresh')] });
  const fresh = await send(f);
  assert.equal(fresh.status, 200);
  release({ users: [account('late')] });
  await new Promise(resolve => setImmediate(resolve));
  const cached = await send(f);
  assert.equal(cached.data.snapshotId, fresh.data.snapshotId);
  assert.deepEqual(
    cached.data.users.map(user => user.uid),
    ['fresh'],
  );
  assert.equal(f.state.scans.length, 2);
});
test('metadata failure and expiry fail closed, and invalid UID paths never reach Firestore metadata', async () => {
  const broken = fixture();
  broken.state.read = async () => {
    throw Error('UPSTREAM_PRIVATE_ERROR');
  };
  assert.deepEqual(await send(broken), { status: 503, data: { code: 'DIRECTORY_UNAVAILABLE' } });
  const expired = fixture();
  expired.state.read = async () => {
    expired.state.clock += 60_001;
    return { classes: [], membershipStatus: 'unassigned' };
  };
  assert.deepEqual(await send(expired), { status: 409, data: { code: 'DIRECTORY_EXPIRED' } });
  const path = fixture({ rows: [account('uid/other')] });
  const result = await send(path);
  assert.equal(result.status, 200);
  assert.equal(result.data.users[0].membershipStatus, 'needs-review');
  assert.equal(path.state.classes.length, 0);
});
function metadataStore(entries) {
  const values = new Map(Object.entries(entries)),
    reads = [],
    masks = [];
  const snapshot = path => ({
    id: path.split('/').at(-1),
    exists: values.has(path),
    data: () => clone(values.get(path)),
  });
  const reference = path => ({
    path,
    collection: part => collection(path + '/' + part),
    get: async () => {
      reads.push(path);
      return snapshot(path);
    },
  });
  const collection = path => ({
    doc: id => reference(path + '/' + id),
    select: (...fields) => ({
      limit: limit => ({
        get: async () => {
          reads.push(path);
          masks.push(fields);
          const prefix = path + '/';
          const paths = [...values.keys()]
            .filter(value => value.startsWith(prefix) && !value.slice(prefix.length).includes('/'))
            .slice(0, limit);
          return { size: paths.length, docs: paths.map(snapshot) };
        },
      }),
    }),
  });
  const db = {
    collection,
    getAll: async (...args) => {
      const options = args.pop();
      assert.deepEqual(options, { fieldMask: ['name', 'role', 'status'] });
      masks.push(options.fieldMask);
      return args.map(ref => {
        reads.push(ref.path);
        return snapshot(ref.path);
      });
    },
  };
  return { values, reads, masks, db };
}
test('Firebase adapter projects only enrollment/member/class metadata and cross-checks active assignments', async () => {
  const store = metadataStore({
    'users/student/enrollments/class-a': {
      classId: 'class-a',
      role: 'student',
      status: 'active',
      privateField: 'PRIVATE_FIELD',
    },
    'classes/class-a': { name: '가상 학급', privateField: 'PRIVATE_FIELD' },
    'classes/class-a/members/student': {
      role: 'student',
      status: 'active',
      privateField: 'PRIVATE_FIELD',
    },
  });
  const verification = [];
  const deps = firebaseDirectoryDependencies({
    servicesFactory: () => ({
      db: store.db,
      auth: {
        verifyIdToken: async (...args) => {
          verification.push(args);
          return { uid: 'admin', role: 'admin' };
        },
      },
    }),
  });
  assert.deepEqual(await deps.readClasses('student', 'student'), {
    classes: [{ id: 'class-a', name: '가상 학급' }],
    membershipStatus: 'verified',
  });
  assert.deepEqual(store.masks[0], ['classId', 'role', 'status']);
  assert.equal(
    store.reads.some(value => /privateRecords|sharedRecords|feedback|submissions/.test(value)),
    false,
  );
  await deps.verifyToken('synthetic-token');
  assert.deepEqual(verification, [['synthetic-token', true]]);
  assert.equal(store.reads.at(-1), 'accountAccess/admin');
  store.values.set('accountAccess/admin', { blocked: true });
  await assert.rejects(() => deps.verifyToken('synthetic-token'), {
    status: 401,
    code: 'AUTH_REQUIRED',
  });
  store.values.delete('accountAccess/admin');
  store.values.get('classes/class-a/members/student').status = 'inactive';
  assert.deepEqual(await deps.readClasses('student', 'student'), {
    classes: [],
    membershipStatus: 'needs-review',
  });
  store.values.get('users/student/enrollments/class-a').status = 'inactive';
  assert.deepEqual(await deps.readClasses('student', 'student'), {
    classes: [],
    membershipStatus: 'unassigned',
  });
  const prior = store.reads.length;
  assert.deepEqual(await deps.readClasses('student/other', 'student'), {
    classes: [],
    membershipStatus: 'needs-review',
  });
  assert.equal(store.reads.length, prior);
});
test('Firebase adapter flags missing metadata and enforces its enrollment read bound', async () => {
  const store = metadataStore({
      'users/student/enrollments/class-a': {
        classId: 'class-a',
        role: 'student',
        status: 'active',
      },
    }),
    deps = firebaseDirectoryDependencies({ servicesFactory: () => ({ db: store.db }) });
  assert.equal((await deps.readClasses('student', 'student')).membershipStatus, 'needs-review');
  for (let i = 0; i < DIRECTORY_CLASS_LIMIT + 1; i++)
    store.values.set('users/student/enrollments/class-' + i, {
      classId: 'class-' + i,
      role: 'student',
      status: 'active',
    });
  await assert.rejects(() => deps.readClasses('student', 'student'));
});
function twoAuthPages() {
  const first = [
    account('admin', { role: 'admin' }, { displayName: '기존 사용자 0000' }),
    ...Array.from({ length: 999 }, (_, index) => {
      const uid = 'first-' + String(index + 1).padStart(4, '0');
      return account(
        uid,
        { role: 'student' },
        { displayName: '기존 사용자 ' + String(index + 1).padStart(4, '0') },
      );
    }),
  ];
  const second = Array.from({ length: 5 }, (_, index) =>
    account(
      'second-' + index,
      { role: 'teacher' },
      {
        displayName: '두 번째 전용 이름 ' + index,
        email: 'z-only-second-' + index + '@example.test',
      },
    ),
  );
  return { first, second };
}
test('all 1000+5 Auth accounts contribute to counts, global search and sorted browser pages', async () => {
  const { first, second } = twoAuthPages(),
    f = fixture();
  f.state.list = async (size, cursor) => {
    assert.equal(size, 1000);
    if (cursor === undefined) return { users: clone(first), pageToken: 'auth-page-two' };
    assert.equal(cursor, 'auth-page-two');
    return { users: clone(second) };
  };
  const initial = await send(f, { action: 'list', pageSize: 10, sort: 'email', direction: 'desc' });
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.data.counts, {
    total: 1005,
    student: 999,
    teacher: 5,
    admin: 1,
    pending: 0,
    other: 0,
    enabled: 1005,
    disabled: 0,
  });
  assert.equal(initial.data.filteredTotal, 1005);
  assert.equal(initial.data.pageCount, 101);
  assert.deepEqual(
    initial.data.users.map(user => user.uid),
    [
      ...second
        .slice()
        .reverse()
        .map(user => user.uid),
      ...first
        .slice(-5)
        .reverse()
        .map(user => user.uid),
    ],
  );
  assert.equal(f.state.classes.length, 10);
  for (const filters of [
    { query: '두 번째 전용 이름' },
    { query: 'Z-ONLY-SECOND-' },
    { role: 'teacher' },
  ]) {
    const result = await send(f, {
      action: 'list',
      ...filters,
      pageSize: 10,
      sort: 'displayName',
      direction: 'desc',
      snapshotId: initial.data.snapshotId,
    });
    assert.equal(result.status, 200);
    assert.equal(result.data.filteredTotal, 5);
    assert.equal(result.data.pageCount, 1);
    assert.deepEqual(
      result.data.users.map(user => user.uid),
      second
        .slice()
        .reverse()
        .map(user => user.uid),
    );
    assert.deepEqual(result.data.counts, initial.data.counts);
  }
  const later = await send(f, {
    action: 'list',
    page: 2,
    pageSize: 10,
    sort: 'email',
    direction: 'desc',
    snapshotId: initial.data.snapshotId,
  });
  assert.equal(later.status, 200);
  assert.deepEqual(
    later.data.users.map(user => user.uid),
    first
      .slice(-15, -5)
      .reverse()
      .map(user => user.uid),
  );
  assert.equal(f.state.classes.length, 35);
  assert.deepEqual(f.state.scans, [
    { size: 1000, cursor: undefined },
    { size: 1000, cursor: 'auth-page-two' },
  ]);
});
test('concurrent queries share the entire two-page Auth scan, including its in-flight cursor page', async () => {
  const { first, second } = twoAuthPages(),
    f = fixture();
  let release, startedResolve;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    startedSecond = new Promise(resolve => {
      startedResolve = resolve;
    });
  f.state.list = async (size, cursor) => {
    assert.equal(size, 1000);
    if (cursor === undefined) return { users: clone(first), pageToken: 'shared-page-two' };
    assert.equal(cursor, 'shared-page-two');
    startedResolve();
    await gate;
    return { users: clone(second) };
  };
  const initial = send(f, { action: 'list', pageSize: 10 });
  await startedSecond;
  const concurrent = send(f, { action: 'list', refresh: true, role: 'teacher', pageSize: 10 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state.verifications, 2);
  assert.equal(f.state.scans.length, 2);
  release();
  const [all, teachers] = await Promise.all([initial, concurrent]);
  assert.equal(all.status, 200);
  assert.equal(teachers.status, 200);
  assert.equal(all.data.counts.total, 1005);
  assert.equal(teachers.data.filteredTotal, 5);
  assert.equal(all.data.snapshotId, teachers.data.snapshotId);
  assert.equal(f.state.classes.length, 15);
  assert.deepEqual(f.state.scans, [
    { size: 1000, cursor: undefined },
    { size: 1000, cursor: 'shared-page-two' },
  ]);
});

test('directory recognizes server-created legacy enrollment paths without accepting mismatched IDs or roles', async () => {
  for (const role of ['student', 'teacher']) {
    const store = metadataStore({
      ['users/member/enrollments/class-a']: { role, status: 'active' },
      ['classes/class-a']: { name: '한글 학급' },
      ['classes/class-a/members/member']: { role, status: 'active' },
    });
    const deps = firebaseDirectoryDependencies({ servicesFactory: () => ({ db: store.db }) });
    assert.deepEqual(await deps.readClasses('member', role), {
      classes: [{ id: 'class-a', name: '한글 학급' }],
      membershipStatus: 'verified',
    });
    store.values.get('users/member/enrollments/class-a').classId = 'another-class';
    assert.deepEqual(await deps.readClasses('member', role), {
      classes: [],
      membershipStatus: 'needs-review',
    });
    delete store.values.get('users/member/enrollments/class-a').classId;
    store.values.get('classes/class-a/members/member').role =
      role === 'teacher' ? 'student' : 'teacher';
    assert.deepEqual(await deps.readClasses('member', role), {
      classes: [],
      membershipStatus: 'needs-review',
    });
  }
});

test('미배정 학생은 페이지 분할 전에 확인하고 배정 불일치와 다른 역할은 제외한다', async () => {
  const students = Array.from({ length: 30 }, (_, i) =>
    account('user-' + String(i).padStart(2, '0'), { role: 'student' }),
  );
  const f = fixture({ rows: [...students, account('staff', { role: 'teacher' })] });
  f.state.read = uid =>
    uid === 'user-09'
      ? { classes: [], membershipStatus: 'needs-review' }
      : Number(uid.slice(-2)) < 19
        ? { classes: [{ id: 'class1', name: '가상 1반' }], membershipStatus: 'verified' }
        : { classes: [], membershipStatus: 'unassigned' };
  let checked = [];
  f.deps.readApprovals = async accounts => {
    checked = accounts;
    return new Map([
      [accounts[0].uid, { role: 'student', state: 'approved', at: '2026-01-02T00:00:00.000Z' }],
    ]);
  };
  const result = await send(f, {
    action: 'list',
    role: 'unassigned-student',
    page: 2,
    pageSize: 10,
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.filteredTotal, 11);
  assert.equal(result.data.pageCount, 2);
  assert.equal(result.data.users[0].uid, 'user-29');
  assert.equal(result.data.users[0].approval.role, 'student');
  assert.deepEqual(checked, [{ uid: 'user-29', creationTime: '2026-01-01' }]);
  assert.equal(result.data.counts.student, 30);
  assert.equal(f.state.classes.length, 30);
  assert.equal(JSON.stringify(result.data).includes('creationTime'), false);
});
