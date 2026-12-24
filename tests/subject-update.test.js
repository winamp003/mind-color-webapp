// 수업 학급 더하기·빼기 (가입·승인 개편 v2, 4단계): an approved teacher asks to add or remove
// teaching classes (classRequests kind 'subject-update'); an administrator previews and approves,
// and the duties change in one Firestore transaction. The shared helpers, the real request server
// with its Firestore dependencies on an in-memory Firestore and a fake Auth, and the duty menu's
// hint. Synthetic accounts, class names and subjects only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  handleRequest,
  requestInput,
  requestView,
  selectableClass,
  subjectProposal,
} from '../server/class-requests-core.mjs';
import { firebaseClassRequestDependencies } from '../server/class-requests-firebase.mjs';
import { firebaseStaffAdminDependencies } from '../server/staff-firebase.mjs';
import { handleStaffAdmin, staffAdminInput } from '../server/staff-core.mjs';
import { buildHistory, presentHistory } from '../server/staff-history.mjs';
import {
  MAX_SUBJECT_CLASSES,
  MAX_SUBJECTS,
  SUBJECT_CHANGE_MAX,
  applySubjectChanges,
  dutySubjectList,
  subjectChanges,
} from '../src/school-roster.js';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const year = 2026;
const reason = '수업 학급을 확인했어요';
const LOCK = 'adminLocks/account-management';
const invalid = { status: 400, code: 'INVALID_REQUEST' };
const forbidden = { status: 403, code: 'NOT_ALLOWED' };
const stale = { status: 409, code: 'STALE_REQUEST' };
const off = { status: 503, code: 'STAFF_DUTIES_UNAVAILABLE' };
const ids = count => Array.from({ length: count }, (_, i) => 'x' + String(i).padStart(2, '0'));

// ── An in-memory Firestore ──────────────────────────────────────────────────────────────────────
// As in tests/approval-jobs.test.js, with collection group queries, batches and ref.parent.
function memoryFirestore(seed = {}, hooks = {}) {
  const docs = new Map(),
    versions = new Map();
  let auto = 0;
  const copy = value => (value === undefined ? undefined : structuredClone(value));
  const field = (data, name) => name.split('.').reduce((value, key) => value?.[key], data);
  const plain = value =>
    Boolean(value) &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype;
  function setField(data, name, value) {
    const keys = name.split('.');
    let node = data;
    for (const key of keys.slice(0, -1)) node = plain(node[key]) ? node[key] : (node[key] = {});
    node[keys.at(-1)] = value;
  }
  function merge(target, source) {
    for (const [key, value] of Object.entries(source))
      if (plain(value) && plain(target[key])) merge(target[key], value);
      else target[key] = copy(value);
    return target;
  }
  function snapshot(path) {
    const data = docs.get(path);
    return {
      id: path.split('/').at(-1),
      ref: ref(path),
      exists: data !== undefined,
      data: () => copy(data),
    };
  }
  function ref(path) {
    return {
      path,
      id: path.split('/').at(-1),
      get parent() {
        return collection(path.split('/').slice(0, -1).join('/'));
      },
      collection: name => collection(path + '/' + name),
      get: async () => snapshot(path),
      set: async (data, options) => commit([['set', path, data, options]]),
      update: async data => commit([['update', path, data]]),
      create: async data => commit([['create', path, data]]),
      delete: async () => commit([['delete', path]]),
    };
  }
  function query(path, filters = [], max = Infinity, after = null, group = false) {
    const self = {
      where: (name, op, value) => query(path, [...filters, [name, op, value]], max, after, group),
      select: () => self,
      orderBy: () => self,
      startAfter: doc => query(path, filters, max, doc.ref.path, group),
      limit: count => query(path, filters, count, after, group),
      get: async () => {
        const depth = path.split('/').length + 1;
        const found = [...docs.keys()]
          .filter(key => {
            const parts = key.split('/');
            if (group) return parts.length % 2 === 0 && parts.at(-2) === path;
            return key.startsWith(path + '/') && parts.length === depth;
          })
          .filter(key => !after || key > after)
          .sort()
          .filter(key =>
            filters.every(([name, op, value]) => {
              const actual = field(docs.get(key), name);
              if (op === '==') return actual === value;
              if (op === 'in') return value.includes(actual);
              if (op === 'array-contains') return Array.isArray(actual) && actual.includes(value);
              throw new Error('unsupported query ' + op);
            }),
          )
          .slice(0, max)
          .map(snapshot);
        return { docs: found, size: found.length, empty: found.length === 0 };
      },
    };
    return self;
  }
  function collection(path) {
    const parts = path.split('/');
    return {
      ...query(path),
      id: parts.at(-1),
      get parent() {
        return parts.length > 1 ? ref(parts.slice(0, -1).join('/')) : null;
      },
      doc: id => ref(path + '/' + (id ?? 'auto-' + String(++auto).padStart(6, '0'))),
    };
  }
  function apply([kind, path, data, options]) {
    if (kind === 'create' && docs.has(path))
      throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
    if (kind === 'update' && !docs.has(path))
      throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
    if (kind === 'delete') docs.delete(path);
    else if (kind === 'update') {
      const next = copy(docs.get(path));
      for (const [name, value] of Object.entries(data)) setField(next, name, copy(value));
      docs.set(path, next);
    } else if (kind === 'set' && options?.merge)
      docs.set(path, merge(copy(docs.get(path)) || {}, data));
    else docs.set(path, copy(data));
    versions.set(path, (versions.get(path) || 0) + 1);
  }
  // All writes of one commit, or none.
  function commit(writes) {
    const before = new Map(docs),
      seen = new Map(versions);
    try {
      for (const write of writes) apply(write);
    } catch (error) {
      docs.clear();
      for (const [key, value] of before) docs.set(key, value);
      versions.clear();
      for (const [key, value] of seen) versions.set(key, value);
      throw error;
    }
  }
  const writer = writes => ({
    set: (target, data, options) => void writes.push(['set', target.path, copy(data), options]),
    update: (target, data) => void writes.push(['update', target.path, copy(data)]),
    create: (target, data) => void writes.push(['create', target.path, copy(data)]),
    delete: target => void writes.push(['delete', target.path]),
  });
  function batch() {
    const writes = [];
    return {
      ...writer(writes),
      commit: async () => {
        await hooks.batch?.(writes);
        commit(writes);
      },
    };
  }
  async function runTransaction(work) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const read = new Map(),
        writes = [];
      const note = path => {
        if (!read.has(path)) read.set(path, versions.get(path) || 0);
      };
      const tx = {
        get: async target => {
          if (typeof target.path === 'string') {
            note(target.path);
            return snapshot(target.path);
          }
          const result = await target.get();
          for (const doc of result.docs) note(doc.ref.path);
          return result;
        },
        getAll: async (...targets) =>
          targets
            .filter(target => typeof target?.path === 'string')
            .map(target => {
              note(target.path);
              return snapshot(target.path);
            }),
        ...writer(writes),
      };
      const result = await work(tx);
      if ([...read].some(([path, version]) => (versions.get(path) || 0) !== version)) continue;
      commit(writes);
      return result;
    }
    throw new Error('TRANSACTION_CONTENTION');
  }
  for (const [path, data] of Object.entries(seed)) docs.set(path, copy(data));
  return {
    db: {
      collection,
      collectionGroup: name => query(name, [], Infinity, null, true),
      doc: ref,
      getAll: async (...targets) =>
        targets.filter(target => typeof target?.path === 'string').map(t => snapshot(t.path)),
      runTransaction,
      batch,
    },
    read: path => copy(docs.get(path)),
    write: (path, data) => commit([['set', path, data]]),
    remove: path => commit([['delete', path]]),
    paths: prefix => [...docs.keys()].filter(key => key.startsWith(prefix)),
  };
}

// ── The school ──────────────────────────────────────────────────────────────────────────────────
const rooms = {
  c11: { name: '전기과 1반', year, grade: 10, section: '01', status: 'active', version: 1 },
  c21: { name: '스마트기계과 1반', year, grade: 11, section: '01', status: 'active', version: 2 },
  c22: {
    name: '스마트용접설비과 1반',
    year,
    grade: 11,
    section: '02',
    status: 'active',
    version: 2,
  },
  c23: { name: '미래자동차과 1반', year, grade: 11, section: '03', status: 'active', version: 4 },
  c24: { name: '닫은 반', year, grade: 11, section: '04', status: 'inactive', version: 1 },
  old: { name: '지난 반', year: 2025, grade: 11, section: '05', status: 'active', version: 1 },
  // No year and no status: a class a teacher may be given (as 3C's choices).
  free: { name: '연도 없는 반', grade: 12, section: '01', version: 0 },
};
function person(uid, claims = {}) {
  return {
    uid,
    email: uid + '@example.test',
    displayName: '',
    disabled: false,
    metadata: { creationTime: '2026-12-20T00:00:00Z' },
    customClaims: claims,
  };
}
const term = { startsOn: '2026-12-01', endsOn: '2027-02-26' };

function world(t, { staff = true } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const fake = memoryFirestore(
    Object.fromEntries(Object.entries(rooms).map(([id, room]) => ['classes/' + id, room])),
  );
  const people = new Map(),
    tokens = new Map();
  let issued = 0;
  const account = uid => {
    if (!people.has(uid))
      throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
    return people.get(uid);
  };
  const auth = {
    getUser: async uid => structuredClone(account(uid)),
    getUsers: async list => ({
      users: list
        .map(item => people.get(item.uid))
        .filter(Boolean)
        .map(user => structuredClone(user)),
    }),
    listUsers: async () => ({ users: [...people.values()].map(user => structuredClone(user)) }),
    verifyIdToken: async token => {
      const held = tokens.get(token);
      if (!held) throw Object.assign(new Error('invalid'), { code: 'auth/argument-error' });
      if (account(held.uid).disabled)
        throw Object.assign(new Error('disabled'), { code: 'auth/user-disabled' });
      return { ...structuredClone(held.claims), uid: held.uid, sub: held.uid, auth_time: 1 };
    },
  };
  const signIn = uid => {
    const token = 'token-' + ++issued;
    tokens.set(token, { uid, claims: structuredClone(account(uid).customClaims || {}) });
    return token;
  };
  const env = {
    CLASS_MANAGEMENT_ENABLED: 'true',
    ...(staff ? { STAFF_DUTIES_ENABLED: 'true' } : {}),
  };
  const servicesFactory = () => ({ db: fake.db, auth });
  const deps = firebaseClassRequestDependencies({
    servicesFactory,
    env,
    serverTime: () => 'SERVER_TIME',
  });
  // First approvals are never part of a subject-update: only the latest account is read.
  deps.approval = { getUser: auth.getUser };
  const staffDeps = firebaseStaffAdminDependencies({ servicesFactory, env });
  people.set('virtual-admin', person('virtual-admin', { role: 'admin' }));
  const adminToken = signIn('virtual-admin');
  async function serve(body, token = adminToken) {
    const actor = await deps.authorize(token);
    return handleRequest(deps, actor, requestInput(body), token);
  }
  const staffAdmin = body =>
    handleStaffAdmin(
      staffDeps,
      { uid: 'virtual-admin', role: 'admin' },
      staffAdminInput(body),
      adminToken,
    );
  let made = 0;
  function teacher({
    subjects = [
      { subject: '수학', classIds: ['c22', 'c23'] },
      { subject: '과학', classIds: ['c23'] },
    ],
    version = 3,
    homeroom = 'c21',
    duty = true,
  } = {}) {
    const n = ++made,
      uid = 'teacher-' + n;
    people.set(uid, person(uid, { role: 'teacher' }));
    fake.write('schoolRoster/' + uid, {
      uid,
      role: 'teacher',
      name: '가상 교사' + n,
      schoolYear: year,
      source: 'approval',
      updatedAt: NOW - 8000,
      updatedBy: 'virtual-admin',
    });
    if (homeroom) {
      fake.write(`classes/${homeroom}/members/${uid}`, { role: 'teacher', status: 'active' });
      fake.write(`users/${uid}/enrollments/${homeroom}`, {
        classId: homeroom,
        role: 'teacher',
        status: 'active',
      });
    }
    if (duty)
      fake.write('staffAssignments/' + uid, {
        uid,
        subjects,
        subjectClassIds: [...new Set(subjects.flatMap(item => item.classIds))].sort(),
        counselor: true,
        tempAdmin: term,
        version,
        updatedAt: NOW - 8000,
        updatedBy: 'virtual-admin',
      });
    return { uid, token: signIn(uid) };
  }
  const submit = (who, changes, baseVersion = 3) =>
    serve({ action: 'submit', kind: 'subject-update', changes, baseVersion }, who.token);
  const requests = uid =>
    fake
      .paths('classRequests/')
      .map(path => fake.read(path))
      .filter(row => row.uid === uid);
  const open = uid =>
    requests(uid).find(row => row.kind === 'subject-update' && row.status === 'pending');
  const duty = uid => fake.read('staffAssignments/' + uid);
  const history = () =>
    fake
      .paths('staffChanges/')
      .map(path => fake.read(path))
      .filter(row => row.type === 'duty');
  const preview = id => serve({ action: 'preview', id });
  const approve = (id, review, extra = {}) =>
    serve({ action: 'approve', id, review, reason, ...extra });
  return {
    fake,
    env,
    deps,
    staffDeps,
    people,
    signIn,
    serve,
    staffAdmin,
    teacher,
    submit,
    requests,
    open,
    duty,
    history,
    preview,
    approve,
  };
}

// ── Shared helpers (src/school-roster.js) ───────────────────────────────────────────────────────
test('change lists are checked strictly and put in one order', () => {
  assert.deepEqual(
    subjectChanges([
      { subject: ' 과학 ', add: ['c22'], remove: [] },
      { subject: '수학', add: ['c23', 'c11'], remove: ['c21'] },
    ]),
    [
      { subject: '과학', add: ['c22'], remove: [] },
      { subject: '수학', add: ['c11', 'c23'], remove: ['c21'] },
    ],
  );
  const one = { subject: '수학', add: ['c11'], remove: [] };
  for (const input of [
    null,
    [],
    {},
    'c11',
    [{ ...one, extra: 1 }],
    [{ subject: '수학', add: ['c11'] }],
    [{ subject: '수학', add: [], remove: [] }],
    [{ subject: '', add: ['c11'], remove: [] }],
    [{ subject: 'x'.repeat(21), add: ['c11'], remove: [] }],
    [{ subject: '수학', add: 'c11', remove: [] }],
    [{ subject: '수학', add: ['c11', 'c11'], remove: [] }],
    [{ subject: '수학', add: ['c11'], remove: ['c11'] }],
    [{ subject: '수학', add: ['../c11'], remove: [] }],
    [{ subject: '수학', add: ['.'], remove: [] }],
    [{ subject: '수학', add: [7], remove: [] }],
    [{ subject: '수학', add: ids(MAX_SUBJECT_CLASSES + 1), remove: [] }],
    [{ subject: '수학', add: [], remove: ids(MAX_SUBJECT_CLASSES + 1) }],
    // The same subject twice, by the subject name test (spaces and case ignored).
    [one, { subject: '수 학', add: ['c22'], remove: [] }],
    Array.from({ length: SUBJECT_CHANGE_MAX + 1 }, (_, i) => ({
      subject: '과목' + i,
      add: ['c11'],
      remove: [],
    })),
  ])
    assert.equal(subjectChanges(input), null, JSON.stringify(input)?.slice(0, 80));
  assert.equal(SUBJECT_CHANGE_MAX, MAX_SUBJECTS + 5);
});

test('differences apply to the duties as they are: shared classes stay, the last subject ends access', () => {
  const duties = [
    { subject: '수학', classIds: ['c23', 'c22'] },
    { subject: '과학', classIds: ['c23'] },
  ];
  // Both subjects teach c23: taking it from one keeps subject access to it.
  const shared = applySubjectChanges(
    duties,
    subjectChanges([{ subject: '과학', add: [], remove: ['c23'] }]),
  );
  assert.equal(shared.code, '');
  assert.deepEqual(shared.subjects, [{ subject: '수학', classIds: ['c22', 'c23'] }]);
  assert.deepEqual(shared.removed, [
    { subject: '과학', classId: 'c23', already: false, keeps: true },
  ]);
  assert.deepEqual(shared.lost, []);
  // Every class of every subject: no subject duty left.
  const all = applySubjectChanges(
    duties,
    subjectChanges([
      { subject: '수학', add: [], remove: ['c22', 'c23'] },
      { subject: '과학', add: [], remove: ['c23'] },
    ]),
  );
  assert.deepEqual(all.subjects, []);
  assert.deepEqual(all.lost, ['c22', 'c23']);
  assert.ok(all.removed.every(item => !item.keeps && !item.already));
  // A new subject; a subject named with other spaces merges and keeps the stored name.
  const added = applySubjectChanges(
    duties,
    subjectChanges([
      { subject: '정보', add: ['c11'], remove: [] },
      { subject: '수 학', add: ['c21'], remove: [] },
    ]),
  );
  assert.deepEqual(added.subjects, [
    { subject: '과학', classIds: ['c23'] },
    { subject: '수학', classIds: ['c21', 'c22', 'c23'] },
    { subject: '정보', classIds: ['c11'] },
  ]);
  assert.deepEqual(added.gained, ['c11', 'c21']);
  assert.deepEqual(
    added.added.map(item => item.subject),
    ['수학', '정보'],
  );
  // Differences already in place are marked; nothing at all to do is NO_CHANGE.
  const done = applySubjectChanges(
    duties,
    subjectChanges([{ subject: '수학', add: ['c22'], remove: ['c11'] }]),
  );
  assert.deepEqual(
    [...done.added, ...done.removed].map(item => item.already),
    [true, true],
  );
  assert.equal(done.code, 'NO_CHANGE');
  // Limits: five subjects, thirty classes a subject.
  const five = Array.from({ length: MAX_SUBJECTS }, (_, i) => ({
    subject: '과목' + i,
    classIds: ['c11'],
  }));
  assert.equal(
    applySubjectChanges(five, subjectChanges([{ subject: '정보', add: ['c11'], remove: [] }])).code,
    'SUBJECT_LIMIT',
  );
  assert.equal(
    applySubjectChanges(
      [{ subject: '수학', classIds: ids(MAX_SUBJECT_CLASSES) }],
      subjectChanges([{ subject: '수학', add: ['c11'], remove: [] }]),
    ).code,
    'SUBJECT_CLASS_LIMIT',
  );
  // A legacy duty (one subject, unsorted, a repeated class, an empty entry) is read in order.
  assert.deepEqual(
    dutySubjectList([
      { subject: '수학', classIds: ['c23', 'c22', 'c23'] },
      { subject: '', classIds: ['c11'] },
      { subject: '과학', classIds: [] },
    ]),
    [{ subject: '수학', classIds: ['c22', 'c23'] }],
  );
});

test('a proposal is checked against the duties now and stores no names or contact details', () => {
  const user = person('teacher-x', { role: 'teacher' });
  const classes = Object.entries(rooms).map(([id, room]) => ({
    id,
    ...room,
    status: room.status || 'active',
    year: room.year ?? null,
  }));
  // A legacy duty without a version: version 0, read in order.
  const duty = { subjects: [{ subject: '수학', classIds: ['c23', 'c22', 'c23'] }] };
  const body = changes => ({ changes, baseVersion: 0 });
  const made = subjectProposal(
    user,
    body([{ subject: '수학', add: ['c11'], remove: ['c22'] }]),
    { assigned: [], duty, classes },
    NOW,
    'teacher',
  );
  assert.deepEqual(made.before, [{ subject: '수학', classIds: ['c22', 'c23'] }]);
  assert.deepEqual(made.labels, {
    c11: rooms.c11.name,
    c22: rooms.c22.name,
    c23: rooms.c23.name,
  });
  assert.equal(made.baseVersion, 0);
  assert.equal(JSON.stringify(made).includes('@example.test'), false);
  const refuse = (changes, expected, options = {}) =>
    assert.throws(
      () =>
        subjectProposal(
          user,
          { changes, baseVersion: options.baseVersion ?? 0 },
          { assigned: [], duty, classes },
          NOW,
          options.role ?? 'teacher',
        ),
      expected,
    );
  const one = [{ subject: '수학', add: ['c11'], remove: [] }];
  refuse(one, forbidden, { role: 'student' });
  refuse(one, forbidden, { role: 'admin' });
  refuse(one, stale, { baseVersion: 1 });
  refuse([{ subject: '수학', add: ['c22'], remove: [] }], stale);
  refuse([{ subject: '과학', add: [], remove: ['c22'] }], stale);
  for (const id of ['c24', 'old', 'missing'])
    refuse([{ subject: '수학', add: [id], remove: [] }], { status: 409, code: 'CLASS_NOT_FOUND' });
  assert.equal(selectableClass({ status: 'active', year: null }, NOW), true);
  assert.equal(selectableClass({ status: 'active', year: 2025 }, NOW), false);
  assert.equal(selectableClass(null, NOW), false);
});

// ── Request payloads ────────────────────────────────────────────────────────────────────────────
test('subject-update payloads take exactly their keys', () => {
  const id = randomUUID();
  const changes = [{ subject: '수학', add: ['c11'], remove: [] }];
  const submit = { action: 'submit', kind: 'subject-update', changes, baseVersion: 3 };
  assert.equal(requestInput(submit), submit);
  assert.ok(requestInput({ action: 'subject-state' }));
  assert.ok(
    requestInput({ action: 'approve', id, review: 'a'.repeat(64), reason, dutyConfirmed: true }),
  );
  for (const body of [
    { action: 'subject-state', uid: 'teacher-1' },
    { ...submit, uid: 'other' },
    { ...submit, subjects: [] },
    { ...submit, toClassId: 'c11' },
    { action: 'submit', kind: 'subject-update', changes },
    { ...submit, baseVersion: -1 },
    { ...submit, baseVersion: 1.5 },
    { ...submit, baseVersion: '3' },
    { ...submit, changes: [] },
    { ...submit, changes: [{ ...changes[0], extra: true }] },
    { action: 'approve', id, review: 'a'.repeat(64), reason, dutyConfirmed: false },
    { action: 'approve', id, review: 'a'.repeat(64), reason, dutyConfirmed: 'yes' },
    { action: 'preview', id, dutyConfirmed: true },
    { action: 'reject', id, reason, dutyConfirmed: true },
  ])
    assert.throws(() => requestInput(body), invalid, JSON.stringify(body));
});

// ── The teacher ─────────────────────────────────────────────────────────────────────────────────
test('the teacher card reads the duties, the classes that may be added and the open request', async t => {
  const w = world(t);
  const tc = w.teacher({
    subjects: [
      { subject: '수학', classIds: ['c23', 'c22'] },
      { subject: '과학', classIds: ['c24'] },
    ],
  });
  const state = await w.serve({ action: 'subject-state' }, tc.token);
  assert.equal(state.version, 3);
  assert.deepEqual(state.subjects, [
    { subject: '과학', classIds: ['c24'] },
    { subject: '수학', classIds: ['c22', 'c23'] },
  ]);
  // Active classes of this school year or without a year; never closed or last year's classes.
  assert.deepEqual(state.classes.map(room => room.id).sort(), ['c11', 'c21', 'c22', 'c23', 'free']);
  assert.deepEqual(Object.keys(state.classes[0]).sort(), [
    'grade',
    'id',
    'name',
    'section',
    'year',
  ]);
  // Names of every recorded class, a closed one too.
  assert.deepEqual(state.labels, { c22: rooms.c22.name, c23: rooms.c23.name, c24: rooms.c24.name });
  assert.deepEqual(state.limits, { subjects: MAX_SUBJECTS, classes: MAX_SUBJECT_CLASSES });
  assert.equal(state.open, null);
  await w.submit(tc, [{ subject: '수학', add: ['c11'], remove: ['c23'] }]);
  const again = await w.serve({ action: 'subject-state' }, tc.token);
  assert.equal(again.open.kind, 'subject-update');
  assert.equal(again.open.status, 'pending');
  assert.deepEqual(again.open.changes, [{ subject: '수학', add: ['c11'], remove: ['c23'] }]);
  assert.equal(again.open.baseVersion, 3);
  assert.equal(again.open.labels.c11, rooms.c11.name);
  assert.equal(Object.hasOwn(again.open, 'requester'), false);
  // Before an approval nothing changed.
  assert.equal(w.duty(tc.uid).version, 3);
  // A teacher without any duty yet starts from nothing and may add a subject.
  const fresh = w.teacher({ duty: false, homeroom: null });
  const empty = await w.serve({ action: 'subject-state' }, fresh.token);
  assert.deepEqual([empty.version, empty.subjects, empty.labels], [0, [], {}]);
  await w.submit(fresh, [{ subject: '정보', add: ['c11'], remove: [] }], 0);
  assert.ok(w.open(fresh.uid));
});

test('only an approved teacher reads the card or asks, and only while teacher duties are on', async t => {
  const w = world(t);
  const tc = w.teacher();
  const changes = [{ subject: '수학', add: ['c11'], remove: [] }];
  w.people.set('student-1', person('student-1', { role: 'student' }));
  w.people.set('pending-1', person('pending-1'));
  for (const uid of ['virtual-admin', 'student-1', 'pending-1']) {
    const token = w.signIn(uid);
    await assert.rejects(w.serve({ action: 'subject-state' }, token), forbidden);
    await assert.rejects(
      w.serve({ action: 'submit', kind: 'subject-update', changes, baseVersion: 3 }, token),
      forbidden,
    );
  }
  w.env.STAFF_DUTIES_ENABLED = 'false';
  await assert.rejects(w.serve({ action: 'subject-state' }, tc.token), off);
  await assert.rejects(w.submit(tc, changes), off);
  assert.deepEqual(w.requests(tc.uid), []);
});

test('a request is refused when the screen was stale, over a limit or for a class that may not be given', async t => {
  const w = world(t);
  const tc = w.teacher();
  const refuse = (changes, code, baseVersion = 3) =>
    assert.rejects(w.submit(tc, changes, baseVersion), { status: 409, code });
  await refuse([{ subject: '수학', add: ['c11'], remove: [] }], 'STALE_REQUEST', 2);
  await refuse([{ subject: '수학', add: ['c22'], remove: [] }], 'STALE_REQUEST');
  await refuse([{ subject: '과학', add: [], remove: ['c22'] }], 'STALE_REQUEST');
  await refuse([{ subject: '정보', add: [], remove: ['c22'] }], 'STALE_REQUEST');
  for (const id of ['c24', 'old', 'missing'])
    await refuse([{ subject: '수학', add: [id], remove: [] }], 'CLASS_NOT_FOUND');
  await refuse(
    ['국어', '영어', '정보', '사회'].map(subject => ({ subject, add: ['c11'], remove: [] })),
    'SUBJECT_LIMIT',
  );
  const full = w.teacher({ subjects: [{ subject: '수학', classIds: ids(MAX_SUBJECT_CLASSES) }] });
  await assert.rejects(w.submit(full, [{ subject: '수학', add: ['c11'], remove: [] }]), {
    status: 409,
    code: 'SUBJECT_CLASS_LIMIT',
  });
  assert.deepEqual(w.requests(tc.uid), []);
  assert.deepEqual(w.requests(full.uid), []);
});

test('one open request per account: a second request of any kind waits, a cancel frees it', async t => {
  const w = world(t);
  const tc = w.teacher();
  const changes = [{ subject: '수학', add: ['c11'], remove: [] }];
  await w.submit(tc, changes);
  const stored = w.open(tc.uid);
  assert.deepEqual(Object.keys(stored).sort(), [
    'accountReview',
    'baseVersion',
    'before',
    'changes',
    'createdAt',
    'currentClasses',
    'currentRole',
    'fromClass',
    'id',
    'kind',
    'labels',
    'ownerKey',
    'status',
    'toClass',
    'uid',
  ]);
  assert.equal(stored.currentRole, 'teacher');
  assert.deepEqual(
    stored.currentClasses.map(room => room.id),
    ['c21'],
  );
  assert.deepEqual(stored.before, [
    { subject: '과학', classIds: ['c23'] },
    { subject: '수학', classIds: ['c22', 'c23'] },
  ]);
  // No names of people, no contact details.
  assert.equal(/@example\.test|가상 교사/.test(JSON.stringify(stored)), false);
  await assert.rejects(w.submit(tc, [{ subject: '과학', add: ['c22'], remove: [] }]), {
    status: 409,
    code: 'REQUEST_PENDING',
  });
  await assert.rejects(
    w.serve({ action: 'submit', kind: 'teacher-assign', toClassId: 'c22' }, tc.token),
    { status: 409, code: 'REQUEST_PENDING' },
  );
  // The teacher's own list shows the differences.
  const mine = await w.serve({ action: 'mine' }, tc.token);
  const view = mine.requests.find(row => row.id === stored.id);
  assert.deepEqual(view.changes, stored.changes);
  assert.deepEqual(view.labels, stored.labels);
  assert.deepEqual(view.before, stored.before);
  assert.equal(view.baseVersion, 3);
  // A cancel works even while teacher duties are off; then a homeroom request holds the lock.
  w.env.STAFF_DUTIES_ENABLED = 'false';
  await w.serve({ action: 'cancel', id: stored.id }, tc.token);
  w.env.STAFF_DUTIES_ENABLED = 'true';
  assert.equal(w.fake.read('classRequestLocks/' + stored.ownerKey), undefined);
  await w.serve({ action: 'submit', kind: 'teacher-assign', toClassId: 'c22' }, tc.token);
  await assert.rejects(w.submit(tc, changes), { status: 409, code: 'REQUEST_PENDING' });
});

// ── The administrator ───────────────────────────────────────────────────────────────────────────
test('an approval removes a class from one subject only, in one transaction with counts only', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.submit(tc, [{ subject: '과학', add: [], remove: ['c23'] }]);
  const row = w.open(tc.uid);
  const { request, review, plan } = await w.preview(row.id);
  assert.equal(request.kind, 'subject-update');
  assert.deepEqual(request.changes, row.changes);
  assert.deepEqual(plan, {
    kind: 'subject-update',
    before: [
      { subject: '과학', classes: [{ id: 'c23', name: rooms.c23.name }] },
      {
        subject: '수학',
        classes: [
          { id: 'c22', name: rooms.c22.name },
          { id: 'c23', name: rooms.c23.name },
        ],
      },
    ],
    after: [
      {
        subject: '수학',
        classes: [
          { id: 'c22', name: rooms.c22.name },
          { id: 'c23', name: rooms.c23.name },
        ],
      },
    ],
    added: [],
    removed: [{ subject: '과학', id: 'c23', name: rooms.c23.name, already: false, keeps: true }],
    lostAccess: [],
    changedSince: false,
    version: 3,
  });
  await assert.rejects(w.approve(row.id, 'f'.repeat(64)), stale);
  assert.equal(w.duty(tc.uid).version, 3);
  const result = await w.approve(row.id, review);
  assert.deepEqual(result, { ok: true, applied: { added: 0, removed: 1 } });
  const saved = w.duty(tc.uid);
  assert.deepEqual(saved.subjects, [{ subject: '수학', classIds: ['c22', 'c23'] }]);
  assert.deepEqual(saved.subjectClassIds, ['c22', 'c23']);
  // Counselling and temporary administration stay; the version moves once.
  assert.equal(saved.counselor, true);
  assert.deepEqual(saved.tempAdmin, term);
  assert.equal(saved.version, 4);
  assert.equal(saved.updatedBy, 'virtual-admin');
  const done = w.fake.read('classRequests/' + row.id);
  assert.equal(done.status, 'approved');
  assert.equal(done.reason, reason);
  assert.equal(done.actorUid, 'virtual-admin');
  assert.equal(Object.hasOwn(done, 'jobState'), false);
  assert.equal(w.fake.read('classRequestLocks/' + row.ownerKey), undefined);
  assert.deepEqual(w.fake.paths('approvalJobs/'), []);
  // The history entry is the operation: counts only, never class ids or names.
  const [entry] = w.history();
  assert.equal(entry.id, done.operationId);
  assert.deepEqual(entry.summary, { kind: 'subjects', source: 'request', added: 0, removed: 1 });
  assert.equal(entry.targetUid, tc.uid);
  assert.equal(/c2\d|반/.test(JSON.stringify(entry)), false);
  // The homeroom class is untouched.
  assert.equal(w.fake.read(`classes/c21/members/${tc.uid}`).status, 'active');
  // A second approval finds the request closed and writes nothing.
  await assert.rejects(w.approve(row.id, review), { status: 409, code: 'REQUEST_CLOSED' });
  assert.equal(w.duty(tc.uid).version, 4);
  assert.equal(w.history().length, 1);
});

test('removing every class ends every subject duty; a new subject is added with its classes', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.submit(tc, [
    { subject: '수학', add: [], remove: ['c22', 'c23'] },
    { subject: '과학', add: [], remove: ['c23'] },
  ]);
  const first = await w.preview(w.open(tc.uid).id);
  assert.deepEqual(first.plan.after, []);
  assert.deepEqual(
    first.plan.lostAccess.map(room => room.id),
    ['c22', 'c23'],
  );
  await w.approve(w.open(tc.uid).id, first.review);
  assert.deepEqual(w.duty(tc.uid).subjects, []);
  assert.deepEqual(w.duty(tc.uid).subjectClassIds, []);
  assert.equal(w.duty(tc.uid).counselor, true);
  await w.submit(tc, [{ subject: '정보', add: ['free', 'c11'], remove: [] }], 4);
  const second = await w.preview(w.open(tc.uid).id);
  assert.deepEqual(
    second.plan.added.map(item => [item.subject, item.id, item.already]),
    [
      ['정보', 'c11', false],
      ['정보', 'free', false],
    ],
  );
  const result = await w.approve(w.open(tc.uid).id, second.review);
  assert.deepEqual(result.applied, { added: 2, removed: 0 });
  assert.deepEqual(w.duty(tc.uid).subjects, [{ subject: '정보', classIds: ['c11', 'free'] }]);
  assert.deepEqual(w.duty(tc.uid).subjectClassIds, ['c11', 'free']);
  assert.equal(w.duty(tc.uid).version, 5);
});

test('duties changed in the duty menu after the request need a check and are never overwritten', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.submit(tc, [
    { subject: '과학', add: [], remove: ['c23'] },
    { subject: '수학', add: ['c11'], remove: [] },
  ]);
  const row = w.open(tc.uid);
  // The duty menu tells the administrator about the open request; saving does not close it.
  const change = {
    kind: 'subjects',
    subjects: [
      { subject: '수학', classIds: ['c11', 'c22'] },
      { subject: '과학', classIds: ['c23'] },
    ],
  };
  const dutyPreview = await w.staffAdmin({ action: 'duty-preview', uid: tc.uid, change });
  assert.equal(dutyPreview.openSubjectRequest, true);
  await w.staffAdmin({
    action: 'duty-apply',
    uid: tc.uid,
    change,
    review: dutyPreview.review,
    requestId: randomUUID(),
  });
  assert.equal(w.duty(tc.uid).version, 4);
  assert.equal(w.open(tc.uid).id, row.id);
  const { review, plan } = await w.preview(row.id);
  assert.equal(plan.changedSince, true);
  assert.equal(plan.version, 4);
  // 수학 c11 is already there now; 과학 c23 goes and c23 is no longer taught (수학 lost it).
  assert.deepEqual(
    plan.added.map(item => [item.subject, item.id, item.already]),
    [['수학', 'c11', true]],
  );
  assert.deepEqual(
    plan.removed.map(item => [item.subject, item.id, item.already, item.keeps]),
    [['과학', 'c23', false, false]],
  );
  assert.deepEqual(plan.lostAccess, [{ id: 'c23', name: rooms.c23.name }]);
  await assert.rejects(w.approve(row.id, review), { status: 409, code: 'DUTY_CHANGED' });
  assert.equal(w.duty(tc.uid).version, 4);
  const result = await w.approve(row.id, review, { dutyConfirmed: true });
  assert.deepEqual(result.applied, { added: 0, removed: 1 });
  // The differences on the current duties, not the list the teacher saw (수학 c22·c23 + c11).
  assert.deepEqual(w.duty(tc.uid).subjects, [{ subject: '수학', classIds: ['c11', 'c22'] }]);
  assert.deepEqual(w.duty(tc.uid).subjectClassIds, ['c11', 'c22']);
  // The hint is gone once nothing is open.
  const later = await w.staffAdmin({
    action: 'duty-preview',
    uid: tc.uid,
    change: { kind: 'counselor', value: false },
  });
  assert.equal(Object.hasOwn(later, 'openSubjectRequest'), false);
});

test('a preview refuses what can no longer be applied: nothing left, a limit, a closed class', async t => {
  const w = world(t);
  const write = (uid, subjects, version) =>
    w.fake.write('staffAssignments/' + uid, {
      ...w.duty(uid),
      subjects,
      subjectClassIds: [...new Set(subjects.flatMap(item => item.classIds))].sort(),
      version,
    });
  // Everything asked for is in place already.
  const a = w.teacher();
  await w.submit(a, [{ subject: '수학', add: ['c11'], remove: [] }]);
  write(a.uid, [{ subject: '수학', classIds: ['c11', 'c22', 'c23'] }], 4);
  await assert.rejects(w.preview(w.open(a.uid).id), { status: 409, code: 'NO_CHANGE' });
  // A new subject when five are recorded now.
  const b = w.teacher();
  await w.submit(b, [{ subject: '정보', add: ['c11'], remove: [] }]);
  write(
    b.uid,
    ['국어', '영어', '수학', '과학', '사회'].map(subject => ({ subject, classIds: ['c22'] })),
    4,
  );
  await assert.rejects(w.preview(w.open(b.uid).id), { status: 409, code: 'SUBJECT_LIMIT' });
  // A class closed after the request.
  const c = w.teacher();
  await w.submit(c, [{ subject: '수학', add: ['c11'], remove: [] }]);
  w.fake.write('classes/c11', { ...rooms.c11, status: 'inactive' });
  await assert.rejects(w.preview(w.open(c.uid).id), { status: 409, code: 'CLASS_NOT_FOUND' });
  w.fake.write('classes/c11', rooms.c11);
  // The teacher is no longer this teacher: blocked, or another role.
  const d = w.teacher();
  await w.submit(d, [{ subject: '수학', add: ['c11'], remove: [] }]);
  w.people.get(d.uid).disabled = true;
  await assert.rejects(w.preview(w.open(d.uid).id), { status: 409, code: 'TARGET_CHANGED' });
  w.people.get(d.uid).disabled = false;
  w.people.get(d.uid).customClaims = { role: 'student' };
  await assert.rejects(w.preview(w.open(d.uid).id), { status: 409, code: 'TARGET_CHANGED' });
  // A rejection still works, with or without teacher duties.
  w.env.STAFF_DUTIES_ENABLED = 'false';
  await w.serve({ action: 'reject', id: w.open(d.uid).id, reason });
  assert.equal(w.requests(d.uid)[0].status, 'rejected');
});

test('teacher duties off: preview and approval wait; the request stays open', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.submit(tc, [{ subject: '수학', add: ['c11'], remove: [] }]);
  const row = w.open(tc.uid);
  const { review } = await w.preview(row.id);
  w.env.STAFF_DUTIES_ENABLED = 'false';
  await assert.rejects(w.preview(row.id), off);
  await assert.rejects(w.approve(row.id, review), off);
  await assert.rejects(w.approve(row.id, review, { dutyConfirmed: true }), off);
  assert.equal(w.open(tc.uid).id, row.id);
  assert.equal(w.duty(tc.uid).version, 3);
  w.env.STAFF_DUTIES_ENABLED = 'true';
  await w.approve(row.id, review);
  assert.equal(w.duty(tc.uid).version, 4);
});

test('the global lock, a changed version or a lost request lock write nothing', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.submit(tc, [{ subject: '수학', add: ['c11'], remove: [] }]);
  const row = w.open(tc.uid);
  const { review } = await w.preview(row.id);
  w.fake.write(LOCK, { operationId: 'other', actorUid: 'virtual-admin-2' });
  await assert.rejects(w.approve(row.id, review), { status: 409, code: 'ACCOUNT_CHANGE_BUSY' });
  w.fake.remove(LOCK);
  assert.equal(w.open(tc.uid).id, row.id);
  assert.equal(w.duty(tc.uid).version, 3);
  // The transaction itself checks what it reads (as if something changed after the preview).
  const changes = row.changes;
  const apply = extra =>
    w.deps.applySubjectUpdate({
      row,
      identity: { uid: 'virtual-admin', role: 'admin' },
      operationId: randomUUID(),
      changes,
      version: 3,
      classIds: ['c11'],
      reason,
      ms: NOW,
      ...extra,
    });
  await assert.rejects(apply({ version: 2 }), stale);
  await assert.rejects(apply({ classIds: [] }), stale);
  await assert.rejects(apply({ classIds: ['c24'] }), { status: 409, code: 'CLASS_NOT_FOUND' });
  w.fake.remove('classRequestLocks/' + row.ownerKey);
  await assert.rejects(apply({}), { status: 409, code: 'REQUEST_CLOSED' });
  w.fake.write('classRequestLocks/' + row.ownerKey, { id: row.id });
  assert.equal(w.duty(tc.uid).version, 3);
  assert.deepEqual(w.history(), []);
  assert.deepEqual(await apply({}), { added: 1, removed: 0 });
  assert.equal(w.duty(tc.uid).version, 4);
});

test('a duty check belongs to a subject-update approval only', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.serve({ action: 'submit', kind: 'teacher-assign', toClassId: 'c22' }, tc.token);
  const row = w.requests(tc.uid)[0];
  await assert.rejects(w.approve(row.id, 'a'.repeat(64), { dutyConfirmed: true }), invalid);
  // Subject-update previews take no approval choices.
  const other = w.teacher();
  await w.submit(other, [{ subject: '수학', add: ['c11'], remove: [] }]);
  await assert.rejects(
    w.serve({ action: 'preview', id: w.open(other.uid).id, classId: 'c11' }),
    invalid,
  );
});

test('administrator lists: the subject filter, a teacher row named from the roster, the old list', async t => {
  const w = world(t);
  const tc = w.teacher();
  await w.submit(tc, [{ subject: '수학', add: ['c11'], remove: [] }]);
  const other = w.teacher();
  await w.serve({ action: 'submit', kind: 'teacher-assign', toClassId: 'c22' }, other.token);
  const page = await w.serve({ action: 'list', tab: 'pending', size: 10, kind: 'subject' });
  assert.deepEqual(
    page.requests.map(row => row.kind),
    ['subject-update'],
  );
  const [row] = page.requests;
  assert.equal(row.display.role, 'teacher');
  assert.equal(row.display.name, '가상 교사1');
  assert.equal(row.display.source, 'roster');
  assert.equal(row.requester.uid, tc.uid);
  assert.deepEqual(row.changes, [{ subject: '수학', add: ['c11'], remove: [] }]);
  assert.equal(Object.hasOwn(row, 'suggestion'), false);
  const classes = await w.serve({ action: 'list', tab: 'pending', size: 10, kind: 'class' });
  assert.deepEqual(
    classes.requests.map(item => item.kind),
    ['teacher-assign'],
  );
  const search = await w.serve({ action: 'list', tab: 'pending', size: 10, query: '교사1' });
  assert.deepEqual(
    search.requests.map(item => item.kind),
    ['subject-update'],
  );
  const old = await w.serve({ action: 'list' });
  const listed = old.requests.find(item => item.kind === 'subject-update');
  assert.equal(listed.baseVersion, 3);
  assert.equal(listed.labels.c11, rooms.c11.name);
  // The view of another kind carries none of these fields.
  assert.equal(Object.hasOwn(requestView({ kind: 'teacher-assign' }), 'changes'), false);
});

// ── The duty menu's hint and the history ────────────────────────────────────────────────────────
test('the duty preview names an open subject-update only, never for a homeroom change', async () => {
  const identity = { uid: 'virtual-admin', role: 'admin' };
  const state = {
    uid: 't1',
    assignment: { subjects: [], counselor: false, tempAdmin: null, version: 0 },
    homeroom: [],
  };
  let open = true;
  const asked = [];
  const deps = {
    tempAdminMax: 6,
    now: () => NOW,
    classes: async () => [{ id: 'c11', status: 'active', version: 1 }],
    tempAdmins: async () => ({}),
    dutyState: async () => structuredClone(state),
    classPreview: async () => ({ review: 'r' }),
    openSubjectRequest: async uid => {
      asked.push(uid);
      if (open === 'fail') throw new Error('unavailable');
      return open;
    },
  };
  const send = change =>
    handleStaffAdmin(
      deps,
      identity,
      staffAdminInput({ action: 'duty-preview', uid: 't1', change }),
    );
  const counselor = { kind: 'counselor', value: true };
  assert.equal((await send(counselor)).openSubjectRequest, true);
  const homeroom = await send({ kind: 'homeroom', classId: 'c11' });
  assert.equal(Object.hasOwn(homeroom, 'openSubjectRequest'), false);
  assert.deepEqual(asked, ['t1']);
  open = false;
  assert.equal(Object.hasOwn(await send(counselor), 'openSubjectRequest'), false);
  open = 'fail';
  assert.equal(Object.hasOwn(await send(counselor), 'openSubjectRequest'), false);
  // The hint is no part of the reviewed plan.
  open = true;
  const a = await send(counselor);
  open = false;
  assert.equal((await send(counselor)).review, a.review);
});

test('the duty menu reads the open request through the account lock', async t => {
  const w = world(t);
  const tc = w.teacher();
  assert.equal(await w.staffDeps.openSubjectRequest(tc.uid), false);
  await w.serve({ action: 'submit', kind: 'teacher-assign', toClassId: 'c22' }, tc.token);
  assert.equal(await w.staffDeps.openSubjectRequest(tc.uid), false);
  await w.serve({ action: 'cancel', id: w.requests(tc.uid)[0].id }, tc.token);
  await w.submit(tc, [{ subject: '수학', add: ['c11'], remove: [] }]);
  assert.equal(await w.staffDeps.openSubjectRequest(tc.uid), true);
});

test('관리 이력 keeps the source and the counts of an approved subject-update', () => {
  const row = {
    id: 'op-1',
    type: 'duty',
    actorUid: 'virtual-admin',
    targetUid: 'teacher-1',
    summary: { kind: 'subjects', source: 'request', added: 2, removed: 1 },
    at: NOW,
  };
  const [shown] = presentHistory(buildHistory('duty', { changes: [row] }), uid => uid);
  assert.deepEqual(shown.summary, { kind: 'subjects', source: 'request', added: 2, removed: 1 });
});
