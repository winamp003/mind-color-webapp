// 학생 명렬 server (가입·승인 개편 v2 2단계): the endpoint shell with fake dependencies, and the
// Firestore dependencies against an in-memory store whose transactions run one at a time and can
// be made to fail. Synthetic accounts and the synthetic sample workbook only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FieldPath } from 'firebase-admin/firestore';
import {
  ROSTER_BODY_LIMIT,
  createRosterAdminHandler,
  planSet,
  planSteps,
  rosterInput,
} from '../server/roster-admin-core.mjs';
import { firebaseRosterAdminDependencies } from '../server/roster-admin-firebase.mjs';
import { buildRosterWorkbook, rosterSampleSheets } from '../scripts/make-roster-fixture.mjs';

const sample = readFileSync(new URL('./fixtures/roster-sample.xlsx', import.meta.url));
const file = (bytes = sample, name = '2026 1학년 명렬.xlsx') => ({
  name,
  data: Buffer.from(bytes).toString('base64'),
});
const uuid = () => globalThis.crypto.randomUUID();
const clone = value => (value === undefined ? undefined : structuredClone(value));

// ---- In-memory Firestore (the subset the roster server uses) ----
class Ref {
  constructor(db, path) {
    this.db = db;
    this.path = path;
    this.id = path.split('/').pop();
  }
  async get() {
    return this.db.snap(this.path);
  }
}
class Query {
  constructor(db, name, filters = [], max = Infinity) {
    Object.assign(this, { db, name, filters, max });
  }
  doc(id) {
    return new Ref(this.db, this.name + '/' + id);
  }
  where(field, op, value) {
    return new Query(this.db, this.name, [...this.filters, [field, op, value]], this.max);
  }
  select() {
    return this;
  }
  limit(max) {
    return new Query(this.db, this.name, this.filters, max);
  }
  matches() {
    const out = [];
    for (const [path, data] of this.db.docs) {
      const parts = path.split('/');
      if (parts.length !== 2 || parts[0] !== this.name) continue;
      const ok = this.filters.every(([field, op, value]) => {
        const actual =
          field instanceof FieldPath || typeof field !== 'string' ? parts[1] : data[field];
        return op === '==' ? actual === value : op === '>=' ? actual >= value : actual < value;
      });
      if (ok) out.push(path);
    }
    return out.sort().slice(0, this.max);
  }
  async get() {
    const docs = this.matches().map(path => this.db.snap(path));
    return { docs, size: docs.length, empty: !docs.length };
  }
  count() {
    return { get: async () => ({ data: () => ({ count: this.matches().length }) }) };
  }
}
class FakeDb {
  constructor() {
    this.docs = new Map();
    this.queue = Promise.resolve();
    this.commits = 0;
    this.failCommit = null;
    this.written = new Set();
  }
  collection(name) {
    return new Query(this, name);
  }
  doc(path) {
    return new Ref(this, path);
  }
  snap(path) {
    const data = this.docs.get(path);
    return {
      id: path.split('/').pop(),
      ref: new Ref(this, path),
      exists: data !== undefined,
      data: () => clone(data),
    };
  }
  runTransaction(callback) {
    const run = this.queue.then(async () => {
      const writes = [];
      const tx = {
        get: async target => (target instanceof Ref ? this.snap(target.path) : target.get()),
        getAll: async (...refs) =>
          refs.filter(ref => ref instanceof Ref).map(ref => this.snap(ref.path)),
        set: (ref, data) => writes.push(['set', ref.path, clone(data)]),
        create: (ref, data) => writes.push(['create', ref.path, clone(data)]),
        update: (ref, data) => writes.push(['update', ref.path, clone(data)]),
        delete: ref => writes.push(['delete', ref.path]),
      };
      const result = await callback(tx);
      this.commits++;
      if (this.failCommit?.(writes)) throw Object.assign(Error('UNAVAILABLE'), { code: 14 });
      for (const [kind, path] of writes)
        if (kind === 'create' && this.docs.has(path)) throw Error('ALREADY_EXISTS');
      for (const [kind, path, data] of writes) {
        this.written.add(path.split('/')[0]);
        if (kind === 'delete') this.docs.delete(path);
        else if (kind === 'update') this.docs.set(path, { ...this.docs.get(path), ...data });
        else this.docs.set(path, data);
      }
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

const accounts = {
  'token-admin-a': { uid: 'roster-admin-a', role: 'admin' },
  'token-admin-b': { uid: 'roster-admin-b', role: 'admin' },
  'token-teacher': { uid: 'roster-teacher', role: 'teacher' },
};
function fixture({ stepWrites, clock } = {}) {
  const db = new FakeDb();
  let time = clock ?? Date.parse('2026-12-23T09:00:00+09:00');
  const auth = {
    verifyIdToken: async (token, checkRevoked) => {
      assert.equal(checkRevoked, true);
      if (!accounts[token]) throw Object.assign(Error('bad'), { code: 'auth/argument-error' });
      return { ...accounts[token] };
    },
    getUser: async uid => {
      const account = Object.values(accounts).find(item => item.uid === uid);
      return { uid, disabled: false, customClaims: { role: account.role } };
    },
  };
  const deps = firebaseRosterAdminDependencies({
    servicesFactory: () => ({ auth, db }),
    env: { CLASS_MANAGEMENT_ENABLED: 'true' },
    now: () => (time += 1000),
    ...(stepWrites ? { stepWrites } : {}),
  });
  const handler = createRosterAdminHandler(deps);
  const call = async (body, token = 'token-admin-a') => {
    const response = await handler(
      new Request('https://example.test/.netlify/functions/roster-admin', {
        method: 'POST',
        headers: {
          Origin: 'https://example.test',
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const entries = () =>
    [...db.docs]
      .filter(([path]) => path.startsWith('schoolRosterEntries/'))
      .map(([, data]) => data);
  const set = (year = 2026, grade = 1) => db.docs.get('schoolRosterSets/' + year + '_' + grade);
  return { db, deps, call, entries, set, advance: ms => (time += ms) };
}
async function save(call, bytes = sample, token = 'token-admin-a') {
  const preview = await call({ action: 'preview', file: file(bytes) }, token);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const requestId = uuid();
  const commit = await call(
    { action: 'commit', file: file(bytes), review: preview.body.review, requestId },
    token,
  );
  return { preview, commit, requestId };
}

// ---- Endpoint shell ----
test('the endpoint refuses non-administrators before it reads the body', async () => {
  let read = 0;
  const handler = createRosterAdminHandler({
    authorize: async token => {
      if (token !== 'admin')
        throw Object.assign(Error('no'), { status: 403, code: 'ADMIN_REQUIRED' });
      return { uid: 'a' };
    },
    preview: async () => {
      read++;
      return {};
    },
  });
  const send = (headers, body = '{"action":"preview"}', method = 'POST') =>
    handler(
      new Request('https://example.test/.netlify/functions/roster-admin', {
        method,
        headers: { Origin: 'https://example.test', 'Content-Type': 'application/json', ...headers },
        ...(method === 'POST' ? { body } : {}),
      }),
    );
  assert.equal((await send({ Authorization: 'Bearer teacher' })).status, 403);
  assert.equal((await send({})).status, 401);
  assert.equal(
    (await send({ Authorization: 'Bearer admin', Origin: 'https://other.test' })).status,
    403,
  );
  assert.equal((await send({ Authorization: 'Bearer admin' }, '', 'GET')).status, 405);
  const big = await send({ Authorization: 'Bearer admin' }, 'x'.repeat(ROSTER_BODY_LIMIT + 1));
  assert.equal(big.status, 413);
  assert.equal(read, 0);
  // A real teacher token is refused by the Firestore dependencies too.
  const { call } = fixture();
  const refused = await call({ action: 'preview', file: file() }, 'token-teacher');
  assert.deepEqual(refused, { status: 403, body: { code: 'ADMIN_REQUIRED' } });
});

test('only an .xlsx file of at most 1 MB is accepted, and only on preview and commit', () => {
  assert.throws(() => rosterInput({ action: 'preview', file: file(sample, '명렬.xls') }), {
    code: 'NOT_XLSX',
  });
  assert.throws(() => rosterInput({ action: 'preview', file: { name: 'a.xlsx', data: '***' } }), {
    code: 'INVALID_REQUEST',
  });
  assert.throws(() => rosterInput({ action: 'status', file: file() }), { code: 'INVALID_REQUEST' });
  assert.throws(() => rosterInput({ action: 'preview' }), { code: 'INVALID_REQUEST' });
  assert.throws(
    () => rosterInput({ action: 'preview', file: file(Buffer.alloc(1024 * 1024 + 3)) }),
    { code: 'FILE_SIZE_LIMIT' },
  );
  assert.throws(
    () => rosterInput({ action: 'commit', file: file(), review: 'x', requestId: uuid() }),
    { code: 'INVALID_REQUEST' },
  );
  assert.equal(rosterInput({ action: 'preview', file: file() }).bytes.length, sample.length);
});

test('the server switch is class management: off means unavailable', async () => {
  const deps = firebaseRosterAdminDependencies({
    servicesFactory: () => assert.fail('no services while off'),
    env: {},
  });
  const response = await createRosterAdminHandler(deps)(
    new Request('https://example.test/x', {
      method: 'POST',
      headers: {
        Origin: 'https://example.test',
        Authorization: 'Bearer token-admin-a',
        'Content-Type': 'application/json',
      },
      body: '{"action":"status"}',
    }),
  );
  assert.equal(response.status, 503);
});

// ---- Planning ----
test('a plan replaces only the classes in the file and lists the missing ones', () => {
  const stored = [
    {
      schoolYear: 2026,
      grade: 1,
      code: 1,
      number: 1,
      studentNumber: '10101',
      name: '김가상',
      names: ['김가상'],
      status: 'enrolled',
    },
    {
      schoolYear: 2026,
      grade: 1,
      code: 1,
      number: 2,
      studentNumber: '10102',
      name: '김예시',
      names: ['김예시'],
      status: 'enrolled',
    },
    {
      schoolYear: 2026,
      grade: 1,
      code: 2,
      number: 1,
      studentNumber: '10201',
      name: '이가상',
      names: ['이가상'],
      status: 'enrolled',
    },
  ];
  const plan = planSet({
    schoolYear: 2026,
    grade: 1,
    entries: stored,
    set: { version: 3 },
    replace: new Map([
      [
        1,
        [
          { ...stored[0], status: 'left' },
          { ...stored[1] },
          { ...stored[1], number: 3, studentNumber: '10103', name: '김보기', names: ['김보기'] },
        ],
      ],
    ]),
  });
  assert.equal(plan.version, 3);
  assert.deepEqual(plan.classes[0].changed, [1]);
  assert.deepEqual(plan.classes[0].added, [3]);
  assert.equal(plan.classes[0].unchanged.length, 1);
  assert.deepEqual(
    plan.missing.find(row => row.code === 2),
    { code: 2, label: '스마트용접설비과 1반', kept: 1 },
  );
  assert.equal(plan.missing.length, 13);
  const [step] = planSteps(plan);
  assert.equal(step.expectedVersion, 3);
  assert.deepEqual(step.set.codes, [1, 2]);
  assert.equal(step.set.count, 4);
  // A student missing from a replaced class is removed, never marked as left.
  const removal = planSet({
    schoolYear: 2026,
    grade: 1,
    entries: stored,
    replace: new Map([[1, [stored[0]]]]),
  });
  assert.deepEqual(removal.classes[0].removed, [2]);
  assert.equal(planSteps(removal)[0].writes.length, 0);
});

// ---- Saving with the Firestore dependencies ----
test('preview shows counts without names, and saving writes only the planned shape', async () => {
  const { db, call, entries, set } = fixture();
  const { preview, commit, requestId } = await save(call);
  const shown = JSON.stringify(preview.body);
  for (const name of ['김가상', 'KIM ALEKSEI', '전출']) assert.equal(shown.includes(name), false);
  assert.equal(preview.body.canSave, true);
  assert.deepEqual(preview.body.sets[0].totals, {
    added: 84,
    changed: 0,
    unchanged: 0,
    removed: 0,
    check: 3,
    left: 7,
    count: 84,
  });
  assert.deepEqual(preview.body.sets[0].missing, []);
  assert.equal(commit.status, 200, JSON.stringify(commit.body));
  assert.equal(commit.body.operation.status, 'completed');
  assert.equal(entries().length, 84);
  const entry = db.docs.get('schoolRosterEntries/2026_11302');
  assert.deepEqual(Object.keys(entry).sort(), [
    'code',
    'grade',
    'name',
    'names',
    'number',
    'schoolYear',
    'setVersion',
    'status',
    'studentNumber',
    'updatedAt',
    'uploadId',
  ]);
  assert.deepEqual(entry.names, ['KIM ALEKSEI', '김가상']);
  assert.equal(entry.uploadId, requestId);
  assert.equal(entry.setVersion, 1);
  const stored = set();
  assert.deepEqual(Object.keys(stored).sort(), [
    'codes',
    'contentHash',
    'count',
    'grade',
    'schoolYear',
    'updatedAt',
    'updatedBy',
    'version',
  ]);
  assert.equal(stored.version, 1);
  assert.equal(stored.count, 84);
  assert.deepEqual(stored.codes, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.equal(stored.updatedBy, 'roster-admin-a');
  // History and the operation keep ids and counts only; the lock is released.
  const history = db.docs.get('staffChanges/' + requestId);
  assert.equal(history.type, 'roster');
  assert.equal(history.summary.sets[0].added, 84);
  const bookkeeping = JSON.stringify([history, db.docs.get('rosterOperations/' + requestId)]);
  for (const text of ['김가상', '명렬.xlsx', '10101'])
    assert.equal(bookkeeping.includes(text), false);
  assert.equal(db.docs.has('adminLocks/account-management'), false);
  // Nothing outside the roster's own collections was written (no role, class or account change).
  assert.deepEqual([...db.written].sort(), [
    'adminLocks',
    'rosterOperations',
    'schoolRosterEntries',
    'schoolRosterSets',
    'staffChanges',
  ]);
  const status = await call({ action: 'status' });
  assert.equal(status.body.sets[0].count, 84);
  assert.equal(status.body.sets[0].classes.length, 14);
  assert.deepEqual(status.body.sets[0].classes[9], {
    code: 10,
    label: '토목건축과 2반',
    count: 6,
    check: 1,
    left: 4,
  });
  assert.equal(status.body.stuck, null);
});

test('the same request ID replays its result and the same file again changes nothing', async () => {
  const { db, call, set } = fixture();
  const { preview, commit, requestId } = await save(call);
  const commits = db.commits;
  const replay = await call({
    action: 'commit',
    file: file(),
    review: preview.body.review,
    requestId,
  });
  assert.deepEqual(replay.body, commit.body);
  assert.equal(db.commits, commits + 1); // the reservation read only
  assert.equal(set().version, 1);
  // A different file under the same request ID is a conflict.
  const other = rosterSampleSheets();
  other[1].rows[3][1] = '김바뀜';
  const conflict = await call({
    action: 'commit',
    file: file(buildRosterWorkbook(other)),
    review: preview.body.review,
    requestId,
  });
  assert.deepEqual(conflict, { status: 409, body: { code: 'REQUEST_CONFLICT' } });
  // Registering the same file again: everything unchanged, the version stays.
  const again = await save(call);
  assert.equal(again.preview.body.sets[0].totals.unchanged, 84);
  assert.equal(again.preview.body.sets[0].totals.added, 0);
  assert.equal(again.commit.body.operation.status, 'completed');
  assert.equal(set().version, 1);
});

test('a file without one class keeps that class and replaces the rest', async () => {
  const { call, entries, set } = fixture();
  await save(call);
  const sheets = rosterSampleSheets().filter(sheet => sheet.name !== '그래픽아트과1');
  sheets[1].rows[3][1] = '김바뀜';
  const bytes = buildRosterWorkbook(sheets);
  const { preview, commit } = await save(call, bytes);
  assert.deepEqual(preview.body.sets[0].missing, [
    { code: 13, label: '그래픽아트과 1반', kept: 6 },
  ]);
  assert.equal(preview.body.sets[0].totals.changed, 1);
  assert.deepEqual(preview.body.sets[0].classes[0].changed, [1]);
  assert.equal(commit.body.operation.status, 'completed');
  assert.equal(entries().length, 84);
  assert.equal(entries().filter(entry => entry.code === 13).length, 6);
  assert.equal(set().version, 2);
  assert.deepEqual(set().codes.length, 14);
});

test('a changed roster or file after the preview asks for a new preview', async () => {
  const { db, call, set } = fixture();
  const first = await call({ action: 'preview', file: file() });
  // Another administrator saves first: the set version moves.
  await save(call, sample, 'token-admin-b');
  assert.equal(set().version, 1);
  const stale = await call({
    action: 'commit',
    file: file(),
    review: first.body.review,
    requestId: uuid(),
  });
  assert.deepEqual(stale, { status: 409, body: { code: 'ROSTER_CHANGED' } });
  assert.equal(db.docs.has('adminLocks/account-management'), false);
  // A different file with an old review is refused the same way.
  const fresh = await call({ action: 'preview', file: file() });
  const other = rosterSampleSheets();
  other[2].rows[3][1] = '이바뀜';
  const swapped = await call({
    action: 'commit',
    file: file(buildRosterWorkbook(other)),
    review: fresh.body.review,
    requestId: uuid(),
  });
  assert.deepEqual(swapped, { status: 409, body: { code: 'ROSTER_CHANGED' } });
  assert.equal(set().version, 1);
  const operations = [...db.docs].filter(([path]) => path.startsWith('rosterOperations/'));
  assert.equal(operations.filter(([, op]) => op.status === 'rejected').length, 2);
});

test('two administrators saving at once: one saves, the other waits or previews again', async () => {
  const { call, set } = fixture();
  const a = await call({ action: 'preview', file: file() }, 'token-admin-a');
  const b = await call({ action: 'preview', file: file() }, 'token-admin-b');
  const [first, second] = await Promise.all([
    call(
      { action: 'commit', file: file(), review: a.body.review, requestId: uuid() },
      'token-admin-a',
    ),
    call(
      { action: 'commit', file: file(), review: b.body.review, requestId: uuid() },
      'token-admin-b',
    ),
  ]);
  const results = [first, second].map(item => item.body.operation?.status || item.body.code).sort();
  assert.deepEqual(results, ['ACCOUNT_CHANGE_BUSY', 'completed']);
  assert.equal(set().version, 1);
  // The one that waited holds an older version: it must preview again.
  const late = first.status === 200 ? b : a;
  const retry = await call(
    { action: 'commit', file: file(), review: late.body.review, requestId: uuid() },
    first.status === 200 ? 'token-admin-b' : 'token-admin-a',
  );
  assert.deepEqual(retry, { status: 409, body: { code: 'ROSTER_CHANGED' } });
});

test('a failure while saving keeps the old roster readable and releases the lock', async () => {
  const { db, call, entries, set } = fixture();
  await save(call);
  const before = JSON.stringify(entries());
  const changed = rosterSampleSheets();
  changed[1].rows[3][1] = '김바뀜';
  db.failCommit = writes => writes.some(([, path]) => path.startsWith('schoolRosterEntries/'));
  const { commit } = await save(call, buildRosterWorkbook(changed));
  assert.deepEqual(commit, { status: 503, body: { code: 'ROSTER_INTERRUPTED' } });
  assert.equal(JSON.stringify(entries()), before);
  assert.equal(set().version, 1);
  assert.equal(db.docs.has('adminLocks/account-management'), false);
  db.failCommit = null;
  const retried = await save(call, buildRosterWorkbook(changed));
  assert.equal(retried.commit.body.operation.status, 'completed');
  assert.equal(db.docs.get('schoolRosterEntries/2026_10101').name, '김바뀜');
});

test('a large save goes class by class; a failure midway leaves whole classes only', async () => {
  const { db, call, entries, set } = fixture({ stepWrites: 20 });
  let steps = 0;
  db.failCommit = writes => {
    if (!writes.some(([, path]) => path.startsWith('schoolRosterEntries/'))) return false;
    return ++steps === 3;
  };
  const { commit } = await save(call);
  assert.equal(commit.status, 503);
  // Two steps of three classes each were saved, every one whole; the set version moved twice.
  const saved = entries();
  assert.equal(saved.length, 36);
  for (const classCode of new Set(saved.map(entry => entry.code)))
    assert.equal(saved.filter(entry => entry.code === classCode).length, 6);
  assert.equal(set().version, 2);
  assert.equal(set().count, 36);
  assert.equal(db.docs.has('adminLocks/account-management'), false);
  db.failCommit = null;
  const rest = await save(call);
  assert.equal(rest.preview.body.sets[0].totals.unchanged, 36);
  assert.equal(rest.preview.body.sets[0].totals.added, 48);
  assert.equal(rest.commit.body.operation.status, 'completed');
  assert.equal(entries().length, 84);
  assert.equal(set().count, 84);
});

test('deleting a school year shows its reach first and needs its own confirm', async () => {
  const { db, call, entries, set } = fixture();
  await save(call);
  db.docs.set('schoolRoster/student-a', { role: 'student', schoolYear: 2026, name: '가상' });
  db.docs.set('schoolRoster/student-b', { role: 'student', schoolYear: 2025, name: '가상' });
  db.docs.set('rosterClaims/2026_10101', { uid: 'student-a' });
  db.docs.set('classes/class-a', { name: '가상 학급', status: 'active' });
  const preview = await call({ action: 'delete-preview', schoolYear: 2026 });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.total, 84);
  assert.deepEqual(preview.body.sets, [{ grade: 1, version: 1, count: 84, classes: 14 }]);
  assert.deepEqual(preview.body.links, { accounts: 1, claims: 1 });
  const wrong = await call({
    action: 'delete-commit',
    schoolYear: 2026,
    review: 'a'.repeat(64),
    requestId: uuid(),
  });
  assert.deepEqual(wrong, { status: 409, body: { code: 'ROSTER_CHANGED' } });
  assert.equal(entries().length, 84);
  const done = await call({
    action: 'delete-commit',
    schoolYear: 2026,
    review: preview.body.review,
    requestId: uuid(),
  });
  assert.equal(done.body.operation.status, 'completed');
  assert.equal(entries().length, 0);
  // The set stays as an empty record so its version keeps counting up.
  assert.deepEqual(
    { ...set(), updatedAt: 0 },
    {
      schoolYear: 2026,
      grade: 1,
      version: 2,
      codes: [],
      count: 0,
      contentHash: set().contentHash,
      updatedAt: 0,
      updatedBy: 'roster-admin-a',
    },
  );
  // Accounts, links and classes are untouched.
  assert.ok(db.docs.has('schoolRoster/student-a'));
  assert.ok(db.docs.has('rosterClaims/2026_10101'));
  assert.ok(db.docs.has('classes/class-a'));
  const nothing = await call({ action: 'delete-preview', schoolYear: 2026 });
  assert.equal(nothing.body.total, 0);
  const empty = await call({
    action: 'delete-commit',
    schoolYear: 2026,
    review: nothing.body.review,
    requestId: uuid(),
  });
  assert.deepEqual(empty, { status: 409, body: { code: 'NOTHING_TO_DELETE' } });
});

test('a save left processing by a stopped function can be cleared after a while', async () => {
  const { db, call, advance } = fixture();
  const requestId = uuid();
  db.docs.set('rosterOperations/' + requestId, {
    id: requestId,
    actorUid: 'roster-admin-b',
    status: 'processing',
    type: 'roster-upload',
    createdAt: Date.parse('2026-12-23T09:00:00+09:00'),
  });
  db.docs.set('adminLocks/account-management', { id: requestId, type: 'roster' });
  const early = await call({ action: 'recover', requestId });
  assert.deepEqual(early, { status: 409, body: { code: 'STILL_RUNNING' } });
  const blocked = await save(call);
  assert.deepEqual(blocked.commit, { status: 409, body: { code: 'ACCOUNT_CHANGE_BUSY' } });
  advance(5 * 60 * 1000);
  const status = await call({ action: 'status' });
  assert.equal(status.body.stuck.requestId, requestId);
  const cleared = await call({ action: 'recover', requestId });
  assert.equal(cleared.body.operation.status, 'interrupted');
  assert.equal(db.docs.has('adminLocks/account-management'), false);
  const saved = await save(call);
  assert.equal(saved.commit.body.operation.status, 'completed');
});
