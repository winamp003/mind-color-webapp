// Approval results and recovery (가입·승인 개편 v2, 3B). Each approval keeps a job that names the
// steps it needs (계정 승인 / 이름·학번 저장 / 학급 배정 / 교과 등록) and how each went; a step
// refused after the role grant is shown and done again alone, under the ids the job holds, so
// nothing is done twice; an approval without an answer is checked against the real account; a
// bulk approval is found again after a reload. The real request server and its Firestore
// dependencies run on an in-memory Firestore (transactions retry on a changed read), with a fake
// class server and fake Auth around them. Synthetic people, names and numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOB_STALE_MS,
  RUN_MAX,
  createClassRequestsHandler,
  effectiveState,
  handleRequest,
  jobState,
  jobView,
  proposedRequest,
  requestInput,
} from '../server/class-requests-core.mjs';
import { classFail, classHash } from '../server/class-management-core.mjs';
import { ApprovalError } from '../server/user-approval-core.mjs';
import {
  firebaseClassRequestDependencies,
  jobFields,
  runKey,
} from '../server/class-requests-firebase.mjs';
import { firebaseStaffAdminDependencies } from '../server/staff-firebase.mjs';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const year = 2026;
const LOCK = 'adminLocks/account-management';
const reason = '학번과 이름을 확인했어요';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const rid = n => 'abcabcab-1234-4444-abcd-' + String(n).padStart(12, '0');
const LETTERS = '가나다라마바사아자차카타파하';
// Names are letters only: 가상 가가, 가상 나가, ...
const nameOf = n => '가상 ' + LETTERS[n % 14] + LETTERS[Math.floor(n / 14) % 14];
const busy = { status: 409, code: 'ACCOUNT_CHANGE_BUSY' };

// ── An in-memory Firestore ──────────────────────────────────────────────────────────────────────
// Documents by path, a version per path, and transactions that run again when a document they
// read changed before they commit (as Firestore's optimistic transactions do).
function memoryFirestore(seed = {}) {
  const docs = new Map(),
    versions = new Map();
  let auto = 0;
  const copy = value => (value === undefined ? undefined : structuredClone(value));
  const field = (data, name) => name.split('.').reduce((value, key) => value?.[key], data);
  const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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
      collection: name => collection(path + '/' + name),
      get: async () => snapshot(path),
      set: async (data, options) => commit([['set', path, data, options]]),
      update: async data => commit([['update', path, data]]),
      create: async data => commit([['create', path, data]]),
      delete: async () => commit([['delete', path]]),
    };
  }
  function query(path, filters = [], max = Infinity, after = null) {
    const self = {
      where: (name, op, value) => query(path, [...filters, [name, op, value]], max, after),
      select: () => self,
      orderBy: () => self,
      startAfter: doc => query(path, filters, max, doc.ref.path),
      limit: count => query(path, filters, count, after),
      get: async () => {
        const depth = path.split('/').length + 1;
        const found = [...docs.keys()]
          .filter(
            key =>
              key.startsWith(path + '/') &&
              key.split('/').length === depth &&
              (!after || key > after),
          )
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
  const collection = path => ({
    ...query(path),
    doc: id => ref(path + '/' + (id ?? 'auto-' + String(++auto).padStart(6, '0'))),
  });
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
        set: (target, data, options) => void writes.push(['set', target.path, copy(data), options]),
        update: (target, data) => void writes.push(['update', target.path, copy(data)]),
        create: (target, data) => void writes.push(['create', target.path, copy(data)]),
        delete: target => void writes.push(['delete', target.path]),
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
      doc: ref,
      getAll: async (...targets) =>
        targets.filter(target => typeof target?.path === 'string').map(t => snapshot(t.path)),
      runTransaction,
    },
    read: path => copy(docs.get(path)),
    write: (path, data) => commit([['set', path, data]]),
    remove: path => commit([['delete', path]]),
    paths: prefix => [...docs.keys()].filter(key => key.startsWith(prefix)),
  };
}

// ── A class server like server/class-management-firebase.mjs ────────────────────────────────────
// A class operation per request id: reserved with the global lock, completed or rejected (a
// rejection is stored and the lock let go), and recoverable by its original administrator only.
function classServer(fake, hooks) {
  const roomPath = id => 'classes/' + id;
  function check(change) {
    const room = fake.read(roomPath(change.classId));
    if (!room) classFail(404, 'CLASS_NOT_FOUND');
    if ((room.version ?? 0) !== change.version) classFail(409, 'CLASS_CHANGED');
    if ((room.status ?? 'active') !== 'active') classFail(409, 'CLASS_INACTIVE');
    for (const uid of change.uids) {
      if (fake.read(roomPath(change.classId) + '/members/' + uid)?.status === 'active')
        classFail(409, 'ALREADY_ASSIGNED');
      const elsewhere = fake
        .paths('classes/')
        .filter(path => path.endsWith('/members/' + uid))
        .some(path => fake.read(path).status === 'active');
      if (change.role === 'student' && elsewhere) classFail(409, 'STUDENT_ALREADY_ASSIGNED');
    }
  }
  const review = (identity, change, reason) =>
    classHash({
      actor: identity.uid,
      change,
      reason,
      version: fake.read(roomPath(change.classId))?.version ?? null,
    });
  const server = {
    reserved: [],
    async preview({ change, reason }, identity) {
      check(change);
      return { review: review(identity, change, reason) };
    },
    async apply(body, identity) {
      const path = 'classOperations/' + body.requestId;
      const fingerprint = classHash({
        actorUid: identity.uid,
        change: body.change,
        reason: body.reason,
        review: body.review,
      });
      const stored = fake.read(path);
      if (stored) {
        if (stored.fingerprint !== fingerprint) classFail(409, 'REQUEST_CONFLICT');
        if (stored.status !== 'processing') return { operation: stored };
      } else {
        if (fake.read(LOCK)) classFail(409, 'ACCOUNT_CHANGE_BUSY');
        fake.write(path, {
          id: body.requestId,
          actorUid: identity.uid,
          fingerprint,
          classId: body.change.classId,
          change: body.change,
          reason: body.reason,
          review: body.review,
          status: 'processing',
        });
        fake.write(LOCK, { id: body.requestId, type: 'class' });
        server.reserved.push(body.requestId);
      }
      await hooks.beforeApply?.(body);
      if (hooks.stall?.(body)) throw new Error('simulated connection loss');
      if (fake.read(LOCK)?.id !== body.requestId) classFail(409, 'REQUEST_CONFLICT');
      try {
        check(body.change);
        if (review(identity, body.change, body.reason) !== body.review)
          classFail(409, 'CLASS_CHANGED');
      } catch (error) {
        fake.write(path, { ...fake.read(path), status: 'rejected', code: error.code });
        fake.remove(LOCK);
        throw error;
      }
      const room = fake.read(roomPath(body.change.classId));
      fake.write(roomPath(body.change.classId), { ...room, version: room.version + 1 });
      for (const uid of body.change.uids) {
        fake.write(roomPath(body.change.classId) + '/members/' + uid, {
          role: body.change.role,
          status: 'active',
        });
        fake.write('users/' + uid + '/enrollments/' + body.change.classId, {
          classId: body.change.classId,
          role: body.change.role,
          status: 'active',
        });
      }
      const done = { ...fake.read(path), status: 'completed' };
      fake.write(path, done);
      fake.remove(LOCK);
      return { operation: done };
    },
    async recover({ operationId }, identity, token) {
      const stored = fake.read('classOperations/' + operationId);
      if (!stored) classFail(404, 'OPERATION_NOT_FOUND');
      if (stored.actorUid !== identity.uid) classFail(409, 'ORIGINAL_ACTOR_REQUIRED');
      return server.apply(
        {
          change: stored.change,
          reason: stored.reason,
          review: stored.review,
          requestId: stored.id,
        },
        identity,
        token,
      );
    },
  };
  return server;
}

// ── The school around the request server ────────────────────────────────────────────────────────
// 2학년 class codes 01, 02, 03 (src/school-classes.js, school year 2026).
const rooms = {
  c23: { name: '미래자동차과 1반', year, grade: 11, section: '03', status: 'active', version: 4 },
  c21: { name: '스마트기계과 1반', year, grade: 11, section: '01', status: 'active', version: 2 },
  c22: {
    name: '스마트용접설비과 1반',
    year,
    grade: 11,
    section: '02',
    status: 'active',
    version: 2,
  },
};
const teacherSelf = {
  name: '가상 교사',
  homeroom: { grade: 2, section: 1 },
  subjects: [
    {
      name: '수학',
      classes: [
        { grade: 2, section: 1 },
        { grade: 2, section: 2 },
      ],
    },
    { name: '전기전자', classes: [{ grade: 2, section: 3 }] },
  ],
};
const teacherChoice = {
  profile: teacherSelf,
  classId: 'c21',
  subjects: [
    { name: '전기전자', classIds: ['c23'] },
    { name: '수학', classIds: ['c21', 'c22'] },
  ],
};
const plainTeacher = { name: '가상 교사', homeroom: null, subjects: [] };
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
const admin = {
  role: 'admin',
  identity: { uid: 'virtual-admin', role: 'admin' },
  user: person('virtual-admin', { role: 'admin' }),
};
const otherAdmin = {
  role: 'admin',
  identity: { uid: 'virtual-admin-2', role: 'admin' },
  user: person('virtual-admin-2', { role: 'admin' }),
};

function world(t) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const fake = memoryFirestore(
    Object.fromEntries(Object.entries(rooms).map(([id, room]) => ['classes/' + id, room])),
  );
  const people = new Map(
    [admin, otherAdmin].map(who => [who.identity.uid, structuredClone(who.user)]),
  );
  const approvals = new Map();
  const hooks = {};
  const auth = {
    getUsers: async list => ({
      users: list
        .map(item => people.get(item.uid))
        .filter(Boolean)
        .map(user => structuredClone(user)),
    }),
    listUsers: async () => ({ users: [...people.values()].map(user => structuredClone(user)) }),
  };
  const deps = firebaseClassRequestDependencies({
    servicesFactory: () => ({ db: fake.db, auth }),
    env: { CLASS_MANAGEMENT_ENABLED: 'true' },
  });
  // Like server/user-approval-firebase.mjs: one role reservation per account, refused while the
  // global lock is held, and the Auth claims as the readback sees them.
  deps.approval = {
    getUser: async uid => {
      hooks.getUser?.(uid);
      const user = people.get(uid);
      if (!user) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
      return structuredClone(user);
    },
    readApproval: async uid => (approvals.has(uid) ? { ...approvals.get(uid) } : null),
    reserveApproval: async (uid, data) => {
      if (hooks.reserveDown) throw new Error('store unavailable');
      if (fake.read(LOCK)) throw new ApprovalError(409, 'APPROVAL_LOCKED');
      if (approvals.has(uid)) throw Object.assign(new Error('exists'), { code: 6 });
      approvals.set(uid, { ...data });
    },
    updateApproval: async (uid, data) => {
      Object.assign(approvals.get(uid), data);
    },
    setClaims: async (uid, claims) => {
      if (hooks.claimsDown) throw new Error('auth unavailable');
      people.get(uid).customClaims = claims;
      await hooks.afterGrant?.(uid);
    },
  };
  deps.classes = classServer(fake, hooks);
  const serve = (body, who = admin) => handleRequest(deps, who, requestInput(body), 'token');
  let made = 0;
  function signup({ kind = 'student-role', profile, number } = {}) {
    const n = ++made;
    const user = person('applicant-' + n);
    people.set(user.uid, user);
    const id = rid(n);
    const self =
      profile ??
      (kind === 'student-role'
        ? { grade: 2, section: 3, number: number ?? n, name: nameOf(n) }
        : teacherSelf);
    const row = {
      ...proposedRequest(
        user,
        requestInput({ action: 'submit', kind, profile: self }),
        { assigned: [], classes: [] },
        NOW,
      ),
      id,
      status: 'pending',
      createdAt: NOW + n,
    };
    fake.write('classRequests/' + id, row);
    fake.write('classRequestLocks/' + row.ownerKey, { id });
    return { id, uid: user.uid, row };
  }
  const extrasOf = item =>
    item.row.kind === 'student-role'
      ? {
          classId: 'c23',
          profile: {
            grade: item.row.profile.grade,
            section: item.row.profile.section,
            number: item.row.profile.number,
            name: item.row.profile.name,
          },
        }
      : teacherChoice;
  async function approve(item, { extras = extrasOf(item), runId, who = admin } = {}) {
    const preview = await serve({ action: 'preview', id: item.id, ...extras }, who);
    return serve(
      {
        action: 'approve',
        id: item.id,
        review: preview.review,
        reason,
        ...extras,
        ...(runId ? { runId } : {}),
      },
      who,
    );
  }
  async function retry(item, who = admin) {
    const preview = await serve({ action: 'retry-preview', id: item.id }, who);
    return serve({ action: 'retry', id: item.id, review: preview.review }, who);
  }
  const request = id => fake.read('classRequests/' + id);
  const jobOf = id => {
    const row = request(id);
    return row?.operationId ? fake.read('approvalJobs/' + row.operationId) : null;
  };
  const jobsOf = uid =>
    fake
      .paths('approvalJobs/')
      .map(path => fake.read(path))
      .filter(job => job.uid === uid);
  const operations = () => fake.paths('classOperations/').map(path => fake.read(path));
  const tick = ms => t.mock.timers.tick(ms);
  return {
    fake,
    deps,
    hooks,
    people,
    approvals,
    serve,
    signup,
    approve,
    retry,
    request,
    jobOf,
    jobsOf,
    operations,
    tick,
  };
}
// Another administrator's class change between the review and the class step.
const bumpClass = (w, id = 'c23') => {
  const room = w.fake.read('classes/' + id);
  w.fake.write('classes/' + id, { ...room, version: room.version + 1 });
};

// ── The approval and its job ────────────────────────────────────────────────────────────────────

test('a student approval keeps one job of the needed steps and finishes complete', async t => {
  const w = world(t);
  const s = w.signup();
  const { run } = await w.serve({ action: 'run-start', ids: [s.id] });
  const result = await w.approve(s, { runId: run.id });
  // Older tabs still read followUps; the new answer adds the job, without uid, profile or plan.
  assert.deepEqual(result.followUps, { roster: 'done', classroom: 'done' });
  assert.deepEqual(Object.keys(result.job).sort(), ['id', 'main', 'state', 'steps']);
  assert.deepEqual(result.job, {
    id: w.request(s.id).operationId,
    state: 'complete',
    main: 'role',
    steps: { role: 'done', roster: 'done', classroom: 'done' },
  });
  const row = w.request(s.id),
    job = w.jobOf(s.id);
  assert.equal(row.status, 'approved');
  assert.equal(row.jobState, 'complete');
  assert.deepEqual(row.followUps, { roster: 'done', classroom: 'done' });
  assert.equal(w.fake.read('classRequestLocks/' + s.row.ownerKey), undefined);
  assert.deepEqual(Object.keys(job).sort(), [
    'actorUid',
    'attempt',
    'attemptAt',
    'code',
    'createdAt',
    'id',
    'kind',
    'main',
    'ownerKey',
    'plan',
    'requestId',
    'review',
    'rosterBefore',
    'runId',
    'state',
    'stepIds',
    'steps',
    'uid',
    'updatedAt',
  ]);
  assert.equal(job.id, row.operationId);
  assert.match(job.id, UUID);
  assert.equal(job.requestId, s.id);
  assert.equal(job.uid, s.uid);
  assert.equal(job.ownerKey, s.row.ownerKey);
  assert.equal(job.kind, 'student-role');
  assert.equal(job.actorUid, admin.identity.uid);
  assert.equal(job.runId, run.id);
  assert.match(job.review, /^[a-f0-9]{64}$/);
  assert.equal(job.main, 'role');
  assert.equal(job.state, 'complete');
  assert.equal(job.rosterBefore, null);
  assert.deepEqual(job.plan.classroom, {
    id: 'c23',
    name: '미래자동차과 1반',
    year,
    grade: 11,
    section: '03',
    version: 4,
  });
  assert.equal(job.plan.role, 'student');
  assert.equal(job.plan.subjects, null);
  assert.equal(job.plan.profile.studentNumber, '20301');
  assert.equal(job.stepIds.subjects, null);
  assert.match(job.stepIds.classroom, UUID);
  // The class step ran under the class operation id the job held before it ran.
  assert.deepEqual(
    w.operations().map(op => [op.id, op.status]),
    [[job.stepIds.classroom, 'completed']],
  );
  assert.equal(w.fake.read('classes/c23/members/' + s.uid).status, 'active');
  assert.equal(w.fake.read('profileChecks/' + s.uid).requestId, s.id);
  assert.equal(w.people.get(s.uid).customClaims.role, 'student');
  // A second approval of the same request is refused and leaves no second job.
  await assert.rejects(w.approve(s), { status: 409, code: 'REQUEST_CLOSED' });
  assert.equal(w.jobsOf(s.uid).length, 1);
  // Nothing is left to check or redo.
  await assert.rejects(w.serve({ action: 'verify', id: s.id }), {
    status: 409,
    code: 'NOTHING_TO_VERIFY',
  });
  await assert.rejects(w.serve({ action: 'retry-preview', id: s.id }), {
    status: 409,
    code: 'NOTHING_TO_RETRY',
  });
});

test('a teacher without a homeroom or classes is complete with the role and the name only', async t => {
  const w = world(t);
  const s = w.signup({ kind: 'teacher-role', profile: plainTeacher });
  const result = await w.approve(s, { extras: { profile: plainTeacher } });
  assert.deepEqual(result.followUps, { roster: 'done' });
  assert.deepEqual(result.job.steps, { role: 'done', roster: 'done' });
  assert.equal(result.job.state, 'complete');
  const job = w.jobOf(s.id);
  // No class and no subject: those steps are not part of this approval at all.
  assert.deepEqual(job.steps, { role: 'done', roster: 'done' });
  assert.deepEqual(job.stepIds, { classroom: null, subjects: null });
  assert.deepEqual(job.plan, {
    role: 'teacher',
    classroom: null,
    subjects: null,
    profile: job.plan.profile,
  });
  assert.equal(w.request(s.id).jobState, 'complete');
  assert.deepEqual(w.operations(), []);
  assert.equal(w.fake.read('staffAssignments/' + s.uid), undefined);
});

test('a class changed after the role grant: 학급 배정 실패, then only that step runs again', async t => {
  const w = world(t);
  const s = w.signup();
  w.hooks.afterGrant = () => bumpClass(w);
  const result = await w.approve(s);
  assert.deepEqual(result.job.steps, {
    role: 'done',
    roster: 'done',
    classroom: 'failed:CLASS_CHANGED',
  });
  assert.equal(result.job.state, 'partial');
  assert.deepEqual(result.followUps, { roster: 'done', classroom: 'failed:CLASS_CHANGED' });
  const row = w.request(s.id);
  // The role stays granted: the request is approved, its job says what is left.
  assert.equal(row.status, 'approved');
  assert.equal(row.jobState, 'partial');
  assert.equal(w.people.get(s.uid).customClaims.role, 'student');
  const first = w.jobOf(s.id);
  assert.equal(first.state, 'partial');
  assert.deepEqual(w.operations(), []);

  w.hooks.afterGrant = null;
  const preview = await w.serve({ action: 'retry-preview', id: s.id });
  assert.deepEqual(preview.steps, { classroom: 'ready' });
  assert.deepEqual(preview.targets.classroom, {
    id: 'c23',
    name: '미래자동차과 1반',
    year,
    grade: 11,
    section: '03',
  });
  assert.deepEqual(preview.job, jobView(first, NOW));
  // The class changed again since that preview: the redo is refused and nothing runs.
  bumpClass(w);
  await assert.rejects(w.serve({ action: 'retry', id: s.id, review: preview.review }), {
    status: 409,
    code: 'STALE_REQUEST',
  });
  assert.deepEqual(w.operations(), []);
  const done = await w.retry(s);
  assert.deepEqual(done.job.steps, { role: 'done', roster: 'done', classroom: 'done' });
  assert.equal(done.job.state, 'complete');
  const job = w.jobOf(s.id);
  assert.equal(job.state, 'complete');
  assert.equal(job.attempt, null);
  assert.notEqual(job.stepIds.classroom, first.stepIds.classroom);
  assert.deepEqual(
    w.operations().map(op => [op.id, op.status]),
    [[job.stepIds.classroom, 'completed']],
  );
  assert.equal(w.fake.read('classes/c23/members/' + s.uid).status, 'active');
  assert.equal(w.request(s.id).jobState, 'complete');
  assert.deepEqual(w.request(s.id).followUps, { roster: 'done', classroom: 'done' });
  await assert.rejects(w.serve({ action: 'retry-preview', id: s.id }), {
    code: 'NOTHING_TO_RETRY',
  });
});

test('a name that could not be saved stays failed until it can, then is saved once', async t => {
  const w = world(t);
  const s = w.signup();
  // Another administrator's account change holds the global lock right after the role grant.
  w.hooks.afterGrant = () => w.fake.write(LOCK, { id: 'other-work', type: 'account' });
  const result = await w.approve(s);
  assert.deepEqual(result.job.steps, {
    role: 'done',
    roster: 'failed:ACCOUNT_CHANGE_BUSY',
    classroom: 'failed:ACCOUNT_CHANGE_BUSY',
  });
  assert.equal(result.job.state, 'partial');
  assert.equal(w.fake.read('schoolRoster/' + s.uid), undefined);
  assert.equal(w.fake.read('profileChecks/' + s.uid), undefined);
  // Still held: both steps are tried and refused again, the mark of the redo is let go.
  const held = await w.retry(s);
  assert.deepEqual(held.job.steps, result.job.steps);
  assert.equal(w.jobOf(s.id).attempt, null);
  assert.equal(w.fake.read('schoolRoster/' + s.uid), undefined);
  // The lock is gone, but another account now holds the student number.
  w.fake.remove(LOCK);
  const claim = 'rosterClaims/' + year + '_20301';
  assert.equal(w.fake.read(claim).uid, s.uid);
  w.fake.write(claim, { uid: 'applicant-99', requestId: rid(99) });
  const taken = await w.serve({ action: 'retry-preview', id: s.id });
  assert.deepEqual(taken.steps, { roster: 'failed:ROSTER_TAKEN', classroom: 'ready' });
  const partly = await w.serve({ action: 'retry', id: s.id, review: taken.review });
  assert.deepEqual(partly.job.steps, {
    role: 'done',
    roster: 'failed:ROSTER_TAKEN',
    classroom: 'done',
  });
  assert.equal(partly.job.state, 'partial');
  // Only refusals are left: nothing to redo.
  const only = await w.serve({ action: 'retry-preview', id: s.id });
  assert.deepEqual(only.steps, { roster: 'failed:ROSTER_TAKEN' });
  await assert.rejects(w.serve({ action: 'retry', id: s.id, review: only.review }), {
    status: 409,
    code: 'NOTHING_TO_RETRY',
  });
  w.fake.write(claim, { uid: s.uid, requestId: s.id });
  const done = await w.retry(s);
  assert.equal(done.job.state, 'complete');
  assert.equal(w.fake.read('schoolRoster/' + s.uid).studentNumber, '20301');
  assert.equal(w.fake.read('profileChecks/' + s.uid).requestId, s.id);
  assert.equal(w.operations().filter(op => op.status === 'completed').length, 1);
});

test('a subject step refused by the subject limit runs again once, under its own step id', async t => {
  const w = world(t);
  const s = w.signup({ kind: 'teacher-role' });
  // Four subjects already recorded: two more would pass the limit of five.
  const four = ['국어', '영어', '과학', '역사'].map(subject => ({ subject, classIds: ['c22'] }));
  w.fake.write('staffAssignments/' + s.uid, { uid: s.uid, subjects: four, version: 3 });
  const result = await w.approve(s);
  assert.deepEqual(result.job.steps, {
    role: 'done',
    roster: 'done',
    classroom: 'done',
    subjects: 'failed:SUBJECT_LIMIT',
  });
  assert.equal(result.job.state, 'partial');
  const job = w.jobOf(s.id);
  assert.match(job.stepIds.subjects, UUID);
  assert.equal(w.fake.read('staffChanges/' + job.stepIds.subjects), undefined);
  assert.equal(w.fake.read('staffAssignments/' + s.uid).version, 3);
  assert.equal(w.fake.read('classes/c21/members/' + s.uid).role, 'teacher');

  w.fake.write('staffAssignments/' + s.uid, { uid: s.uid, subjects: four.slice(0, 1), version: 4 });
  const preview = await w.serve({ action: 'retry-preview', id: s.id });
  assert.deepEqual(preview.steps, { subjects: 'ready' });
  assert.deepEqual(preview.targets.subjects, [
    { name: '수학', classIds: ['c21', 'c22'] },
    { name: '전기전자', classIds: ['c23'] },
  ]);
  const done = await w.serve({ action: 'retry', id: s.id, review: preview.review });
  assert.equal(done.job.state, 'complete');
  const stored = w.fake.read('staffAssignments/' + s.uid);
  assert.equal(stored.version, 5);
  assert.deepEqual(
    stored.subjects.map(item => item.subject),
    ['국어', '수학', '전기전자'],
  );
  const log = w.fake.read('staffChanges/' + job.stepIds.subjects);
  assert.equal(log.type, 'duty');
  assert.equal(log.id, job.stepIds.subjects);
  // The same step id once more writes nothing: no second duty, no second history entry.
  const logs = w.fake.paths('staffChanges/').length;
  await w.deps.addSubjects(s.uid, [{ subject: '수학', classIds: ['c21', 'c22'] }], admin.identity, {
    stepId: job.stepIds.subjects,
  });
  assert.equal(w.fake.read('staffAssignments/' + s.uid).version, 5);
  assert.equal(w.fake.paths('staffChanges/').length, logs);
});

// ── Unclear results ─────────────────────────────────────────────────────────────────────────────

test('an approval without an answer is checked: approved, back to waiting, or still unclear', async t => {
  const w = world(t);
  // 1. The role was granted but its readback failed.
  const granted = w.signup();
  w.hooks.getUser = uid => {
    if (uid === granted.uid && w.people.get(uid).customClaims.role) {
      w.hooks.getUser = null;
      throw new Error('readback lost');
    }
  };
  await assert.rejects(w.approve(granted), { status: 503, code: 'VERIFY_REQUIRED' });
  assert.equal(w.request(granted.id).status, 'needs-verification');
  assert.equal(w.request(granted.id).jobState, 'verify');
  assert.deepEqual(w.jobOf(granted.id).steps, {
    role: 'unknown:VERIFY_REQUIRED',
    roster: 'pending',
    classroom: 'pending',
  });
  // 2. The role reservation was never stored.
  const never = w.signup();
  w.hooks.reserveDown = true;
  await assert.rejects(w.approve(never), { code: 'VERIFY_REQUIRED' });
  w.hooks.reserveDown = false;
  const claim = 'rosterClaims/' + year + '_20302';
  assert.equal(w.fake.read(claim).uid, never.uid);
  // 3. Reserved, but the Auth write did not happen.
  const unclear = w.signup();
  w.hooks.claimsDown = true;
  await assert.rejects(w.approve(unclear), { code: 'VERIFY_REQUIRED' });
  w.hooks.claimsDown = false;

  // Any administrator may check.
  const one = await w.serve({ action: 'verify', id: granted.id }, otherAdmin);
  assert.equal(one.status, 'approved');
  assert.deepEqual(one.job.steps, { role: 'done', roster: 'pending', classroom: 'pending' });
  assert.equal(one.job.state, 'partial');
  const row = w.request(granted.id);
  assert.equal(row.status, 'approved');
  assert.equal(row.jobState, 'partial');
  assert.equal(row.actorUid, admin.identity.uid);
  assert.equal(row.verifiedBy, otherAdmin.identity.uid);
  assert.equal(w.fake.read('classRequestLocks/' + granted.row.ownerKey), undefined);
  // The steps after the grant never run by themselves: 남은 처리 다시 하기 runs them.
  assert.equal(w.fake.read('schoolRoster/' + granted.uid), undefined);
  const rest = await w.retry(granted);
  assert.equal(rest.job.state, 'complete');
  assert.equal(w.fake.read('classes/c23/members/' + granted.uid).status, 'active');

  const two = await w.serve({ action: 'verify', id: never.id });
  assert.deepEqual([two.status, two.code, two.job.state], ['pending', 'NOT_APPLIED', 'returned']);
  const back = w.request(never.id);
  assert.deepEqual([back.status, back.operationId, back.actorUid], ['pending', null, '']);
  // The waiting request keeps its reservation; the number it held is let go.
  assert.deepEqual(w.fake.read('classRequestLocks/' + never.row.ownerKey), { id: never.id });
  assert.equal(w.fake.read(claim), undefined);
  assert.deepEqual(w.people.get(never.uid).customClaims, {});
  // It can be approved again, with a new job.
  assert.equal((await w.approve(never)).job.state, 'complete');
  assert.deepEqual(
    w
      .jobsOf(never.uid)
      .map(job => job.state)
      .sort(),
    ['complete', 'returned'],
  );

  const three = await w.serve({ action: 'verify', id: unclear.id });
  assert.deepEqual([three.status, three.code], ['needs-verification', 'ROLE_UNCONFIRMED']);
  assert.equal(three.job.steps.role, 'unknown:ROLE_UNCONFIRMED');
  assert.equal(w.request(unclear.id).status, 'needs-verification');
  assert.deepEqual(w.fake.read('classRequestLocks/' + unclear.row.ownerKey), { id: unclear.id });
  assert.deepEqual(w.people.get(unclear.uid).customClaims, {});
  // Nothing to check on a waiting or settled request.
  await assert.rejects(w.serve({ action: 'verify', id: never.id }), {
    code: 'NOTHING_TO_VERIFY',
  });
});

test('a request still processing is checked only after a minute', async t => {
  const w = world(t);
  const s = w.signup();
  // The process stopped right after the role grant, before the request was marked approved.
  const transition = w.deps.transition;
  w.deps.transition = async (actor, row, status, ...rest) => {
    if (status === 'approved') throw new Error('connection lost');
    return transition(actor, row, status, ...rest);
  };
  await assert.rejects(w.approve(s), /connection lost/);
  w.deps.transition = transition;
  assert.equal(w.request(s.id).status, 'processing');
  assert.equal(w.jobOf(s.id).state, 'running');
  await assert.rejects(w.serve({ action: 'verify', id: s.id }), {
    status: 409,
    code: 'STILL_PROCESSING',
  });
  assert.equal(effectiveState(w.jobOf(s.id), Date.now()), 'running');
  w.tick(JOB_STALE_MS + 1000);
  assert.equal(effectiveState(w.jobOf(s.id), Date.now()), 'verify');
  const checked = await w.serve({ action: 'verify', id: s.id });
  assert.equal(checked.status, 'approved');
  assert.equal(checked.job.state, 'partial');
  assert.equal((await w.retry(s)).job.state, 'complete');
});

test('a lost record of a finished step is fixed from the class operation, never assigned twice', async t => {
  const w = world(t);
  const s = w.signup();
  const record = w.deps.recordJob;
  w.deps.recordJob = async (id, patch) => {
    if (patch.steps?.classroom) throw new Error('record lost');
    return record(id, patch);
  };
  const result = await w.approve(s);
  w.deps.recordJob = record;
  // The class step was done; its record was not, so the job counts it as not done yet.
  assert.deepEqual(result.followUps, { roster: 'done', classroom: 'done' });
  assert.deepEqual(result.job.steps, { role: 'done', roster: 'done', classroom: 'pending' });
  assert.equal(result.job.state, 'partial');
  assert.equal(w.jobOf(s.id).steps.classroom, 'pending');
  assert.equal(w.request(s.id).jobState, 'partial');
  const version = w.fake.read('classes/c23').version;
  const preview = await w.serve({ action: 'retry-preview', id: s.id });
  // Nothing to run: the class operation of the step's id finished.
  assert.deepEqual(preview.steps, { classroom: 'done' });
  const done = await w.serve({ action: 'retry', id: s.id, review: preview.review });
  assert.equal(done.job.state, 'complete');
  assert.equal(w.jobOf(s.id).steps.classroom, 'done');
  assert.equal(w.operations().length, 1);
  assert.equal(w.fake.read('classes/c23').version, version);

  // A subject step whose record was lost: found by its history entry, not added again.
  const teacher = w.signup({ kind: 'teacher-role' });
  let adds = 0;
  const addSubjects = w.deps.addSubjects;
  w.deps.addSubjects = async (...args) => {
    adds++;
    return addSubjects(...args);
  };
  w.deps.recordJob = async (id, patch) => {
    if (patch.steps?.subjects) throw new Error('record lost');
    return record(id, patch);
  };
  assert.equal((await w.approve(teacher)).job.state, 'partial');
  w.deps.recordJob = record;
  assert.equal(adds, 1);
  const again = await w.serve({ action: 'retry-preview', id: teacher.id });
  assert.deepEqual(again.steps, { subjects: 'done' });
  assert.equal(
    (await w.serve({ action: 'retry', id: teacher.id, review: again.review })).job.state,
    'complete',
  );
  assert.equal(adds, 1);
  assert.equal(w.fake.read('staffAssignments/' + teacher.uid).version, 1);
});

test('a lost final record leaves the job unclear until its steps are read back', async t => {
  const w = world(t);
  const s = w.signup();
  w.deps.saveJob = async () => {
    throw new Error('record lost');
  };
  const result = await w.approve(s);
  // Every step was recorded; only the end was not, so the answer asks for a check.
  assert.equal(result.job.state, 'verify');
  assert.equal(w.request(s.id).status, 'approved');
  assert.equal(w.jobOf(s.id).state, 'running');
  delete w.deps.saveJob;
  const deps = firebaseClassRequestDependencies({
    servicesFactory: () => ({ db: w.fake.db, auth: null }),
    env: { CLASS_MANAGEMENT_ENABLED: 'true' },
  });
  w.deps.saveJob = deps.saveJob;
  w.tick(JOB_STALE_MS + 1000);
  const checked = await w.serve({ action: 'verify', id: s.id });
  assert.equal(checked.status, 'approved');
  assert.equal(checked.job.state, 'complete');
  assert.equal(w.jobOf(s.id).state, 'complete');
  assert.equal(w.request(s.id).jobState, 'complete');
  assert.equal(w.operations().length, 1);
});

// ── Two presses ─────────────────────────────────────────────────────────────────────────────────

test('two presses: one redo runs and the other is refused; two approvals reserve once', async t => {
  const w = world(t);
  const s = w.signup();
  w.hooks.afterGrant = () => bumpClass(w);
  await w.approve(s);
  w.hooks.afterGrant = null;
  const preview = await w.serve({ action: 'retry-preview', id: s.id });
  let release, entered;
  const gate = new Promise(resolve => (release = resolve));
  const inside = new Promise(resolve => (entered = resolve));
  w.hooks.beforeApply = async () => {
    w.hooks.beforeApply = null;
    entered();
    await gate;
  };
  const first = w.serve({ action: 'retry', id: s.id, review: preview.review });
  await inside;
  await assert.rejects(w.serve({ action: 'retry', id: s.id, review: preview.review }), {
    status: 409,
    code: 'RETRY_BUSY',
  });
  release();
  assert.equal((await first).job.state, 'complete');
  assert.equal(w.deps.classes.reserved.length, 1);
  // A mark left by a redo that lost its process is taken over after a minute.
  const other = w.signup();
  w.hooks.afterGrant = () => bumpClass(w);
  await w.approve(other);
  w.hooks.afterGrant = null;
  const job = w.jobOf(other.id);
  w.fake.write('approvalJobs/' + job.id, { ...job, attempt: 'lost', attemptAt: Date.now() });
  await assert.rejects(w.retry(other), { code: 'RETRY_BUSY' });
  w.tick(JOB_STALE_MS + 1000);
  assert.equal((await w.retry(other)).job.state, 'complete');

  // The same reviewed approval twice at once (the old tab's body, without runId).
  const twice = w.signup();
  const extras = {
    classId: 'c23',
    profile: {
      grade: 2,
      section: 3,
      number: twice.row.profile.number,
      name: twice.row.profile.name,
    },
  };
  const reviewed = await w.serve({ action: 'preview', id: twice.id, ...extras });
  const body = { action: 'approve', id: twice.id, review: reviewed.review, reason, ...extras };
  const results = await Promise.allSettled([w.serve(body), w.serve(body)]);
  assert.deepEqual(results.map(item => item.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find(item => item.status === 'rejected').reason.code, 'REQUEST_CLOSED');
  const won = results.find(item => item.status === 'fulfilled').value;
  assert.deepEqual(won.followUps, { roster: 'done', classroom: 'done' });
  assert.equal(won.job.state, 'complete');
  assert.equal(w.jobsOf(twice.uid).length, 1);
  assert.equal(w.jobsOf(twice.uid)[0].runId, null);
  assert.equal(w.operations().filter(op => op.change.uids.includes(twice.uid)).length, 1);
});

// ── Bulk approval runs ──────────────────────────────────────────────────────────────────────────

test('run-status accounts for every selected request: the counts add up to the total', async t => {
  const w = world(t);
  const make = () => w.signup();
  const [done, partial, unclear, returned, waiting, elsewhere, rejected] = Array.from(
    { length: 7 },
    make,
  );
  const missing = rid(777);
  const ids = [done, partial, unclear, returned, waiting, elsewhere, rejected].map(s => s.id);
  const { run } = await w.serve({ action: 'run-start', ids: [...ids, missing] });
  assert.equal(run.total, 8);
  assert.match(run.id, UUID);
  assert.equal(run.createdAt, NOW);
  assert.equal(w.fake.read('approvalRuns/' + runKey(admin.identity.uid)).id, run.id);
  await w.approve(done, { runId: run.id });
  w.hooks.afterGrant = () => bumpClass(w);
  await w.approve(partial, { runId: run.id });
  w.hooks.afterGrant = null;
  w.hooks.claimsDown = true;
  await assert.rejects(w.approve(unclear, { runId: run.id }), { code: 'VERIFY_REQUIRED' });
  w.hooks.claimsDown = false;
  // Refused before anything was written: the request waits again.
  w.fake.write(LOCK, { id: 'other-work', type: 'class' });
  await assert.rejects(w.approve(returned, { runId: run.id }), { code: 'APPROVAL_LOCKED' });
  w.fake.remove(LOCK);
  await w.approve(elsewhere);
  await w.serve({ action: 'reject', id: rejected.id, reason });
  const status = (await w.serve({ action: 'run-status' })).run;
  assert.equal(status.id, run.id);
  assert.equal(status.total, 8);
  const outcome = Object.fromEntries(status.items.map(item => [item.id, item]));
  assert.deepEqual(
    [done, partial, unclear, returned, waiting, elsewhere, rejected].map(s => [
      outcome[s.id].outcome,
      outcome[s.id].code ?? '',
    ]),
    [
      ['complete', ''],
      ['partial', ''],
      ['verify', 'VERIFY_REQUIRED'],
      ['failed', 'APPROVAL_LOCKED'],
      ['notRun', ''],
      ['skipped', 'ALREADY_DONE'],
      ['skipped', 'REQUEST_CLOSED'],
    ],
  );
  assert.deepEqual(
    [outcome[missing].outcome, outcome[missing].code],
    ['skipped', 'REQUEST_NOT_FOUND'],
  );
  assert.deepEqual(status.counts, {
    complete: 1,
    partial: 1,
    verify: 1,
    skipped: 3,
    failed: 1,
    notRun: 1,
    running: 0,
  });
  assert.equal(
    Object.values(status.counts).reduce((sum, value) => sum + value, 0),
    status.total,
  );
  // The display of the administrator's list, never contact details.
  assert.deepEqual(outcome[done.id].display, {
    role: 'student',
    grade: 2,
    section: 3,
    number: 1,
    name: nameOf(1),
    studentNumber: '20301',
    source: 'request',
  });
  assert.deepEqual(Object.keys(outcome[missing]).sort(), ['code', 'display', 'id', 'outcome']);
  assert.equal(JSON.stringify(status).includes('@example.test'), false);
  // Another administrator has no run; a closed run is gone.
  assert.deepEqual(await w.serve({ action: 'run-status' }, otherAdmin), { run: null });
  assert.deepEqual(await w.serve({ action: 'run-close' }), { ok: true });
  assert.deepEqual(await w.serve({ action: 'run-status' }), { run: null });
});

test('a bulk approval stopped at the 37th student is found again and resumed in the same run', async t => {
  const w = world(t);
  const students = Array.from({ length: 40 }, (_, index) => w.signup({ number: index + 1 }));
  const { run } = await w.serve({ action: 'run-start', ids: students.map(s => s.id) });
  for (const s of students.slice(0, 36)) await w.approve(s, { runId: run.id });
  // The 37th: the role is granted, then the process stops before anything else is stored.
  const transition = w.deps.transition;
  w.deps.transition = async (actor, row, status, ...rest) => {
    if (status === 'approved') throw new Error('process stopped');
    return transition(actor, row, status, ...rest);
  };
  await assert.rejects(w.approve(students[36], { runId: run.id }), /process stopped/);
  w.deps.transition = transition;
  const counts = async () => (await w.serve({ action: 'run-status' })).run.counts;
  assert.deepEqual(await counts(), {
    complete: 36,
    partial: 0,
    verify: 0,
    skipped: 0,
    failed: 0,
    notRun: 3,
    running: 1,
  });
  // After a reload a minute later: the 37th needs a check, the last three were never run.
  w.tick(JOB_STALE_MS + 1000);
  const status = (await w.serve({ action: 'run-status' })).run;
  assert.deepEqual(status.counts, {
    complete: 36,
    partial: 0,
    verify: 1,
    skipped: 0,
    failed: 0,
    notRun: 3,
    running: 0,
  });
  assert.equal(status.total, 40);
  assert.deepEqual(
    status.items.filter(item => item.outcome === 'notRun').map(item => item.id),
    students.slice(37).map(s => s.id),
  );
  assert.equal(status.items[36].outcome, 'verify');
  assert.equal((await w.serve({ action: 'verify', id: students[36].id })).job.state, 'partial');
  // Resumed with the same run, without a new run-start.
  for (const s of students.slice(37)) await w.approve(s, { runId: run.id });
  assert.deepEqual(await counts(), {
    complete: 39,
    partial: 1,
    verify: 0,
    skipped: 0,
    failed: 0,
    notRun: 0,
    running: 0,
  });
  await w.retry(students[36]);
  const last = (await w.serve({ action: 'run-status' })).run;
  assert.equal(last.counts.complete, 40);
  assert.equal(last.id, run.id);
  assert.ok(w.jobsOf(students[39].uid).every(job => job.runId === run.id));
  assert.equal(new Set(w.operations().map(op => op.change.uids[0])).size, 40);
});

// ── Accounts approved elsewhere, older requests, the global lock ───────────────────────────────

test('a signup whose account was approved in another menu is refused with ALREADY_APPROVED', async t => {
  const w = world(t);
  const s = w.signup();
  const extras = { classId: 'c23', profile: { grade: 2, section: 3, number: 1, name: nameOf(1) } };
  const reviewed = await w.serve({ action: 'preview', id: s.id, ...extras });
  w.people.get(s.uid).customClaims = { role: 'student' };
  const refused = { status: 409, code: 'ALREADY_APPROVED' };
  await assert.rejects(w.serve({ action: 'preview', id: s.id, ...extras }), refused);
  await assert.rejects(
    w.serve({ action: 'approve', id: s.id, review: reviewed.review, reason, ...extras }),
    refused,
  );
  const bulk = await w.serve({ action: 'bulk-preview', items: [{ id: s.id, ...extras }] });
  assert.deepEqual(bulk.items, [{ id: s.id, code: 'ALREADY_APPROVED' }]);
  assert.equal(w.request(s.id).status, 'pending');
  assert.deepEqual(w.jobsOf(s.uid), []);
  assert.equal(w.approvals.has(s.uid), false);
  // A recreated account (another creation time) is a stale request, not an approved one.
  w.people.get(s.uid).metadata.creationTime = '2026-12-21T00:00:00Z';
  await assert.rejects(w.serve({ action: 'preview', id: s.id, ...extras }), {
    code: 'STALE_REQUEST',
  });
  // The signup can still be rejected.
  w.people.get(s.uid).metadata.creationTime = '2026-12-20T00:00:00Z';
  await w.serve({ action: 'reject', id: s.id, reason });
  assert.equal(w.request(s.id).status, 'rejected');
});

test('a signup without a self-report keeps the role step, and an old approval is never redone', async t => {
  const w = world(t);
  const user = person('applicant-old');
  w.people.set(user.uid, user);
  const row = {
    ...proposedRequest(user, { kind: 'student-role' }, { assigned: [], classes: [] }, NOW),
    id: rid(500),
    status: 'pending',
    createdAt: NOW,
  };
  w.fake.write('classRequests/' + row.id, row);
  w.fake.write('classRequestLocks/' + row.ownerKey, { id: row.id });
  const item = { id: row.id, uid: user.uid, row };
  const plain = await w.approve(item, { extras: {} });
  assert.equal(plain.followUps, undefined);
  assert.deepEqual(plain.job.steps, { role: 'done' });
  // With a class chosen (the stage 4 API): the role and the class.
  const user2 = person('applicant-old-2');
  w.people.set(user2.uid, user2);
  const row2 = {
    ...proposedRequest(user2, { kind: 'student-role' }, { assigned: [], classes: [] }, NOW),
    id: rid(501),
    status: 'pending',
    createdAt: NOW,
  };
  w.fake.write('classRequests/' + row2.id, row2);
  w.fake.write('classRequestLocks/' + row2.ownerKey, { id: row2.id });
  const classed = await w.approve({ id: row2.id, row: row2 }, { extras: { classId: 'c23' } });
  assert.deepEqual(classed.job.steps, { role: 'done', classroom: 'done' });
  assert.deepEqual(classed.followUps, { classroom: 'done' });
  // An approval from before jobs, with a failed follow-up: shown, never run again from here.
  const legacy = {
    ...row,
    id: rid(502),
    status: 'approved',
    operationId: rid(503),
    followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' },
  };
  w.fake.write('classRequests/' + legacy.id, legacy);
  await assert.rejects(w.serve({ action: 'retry-preview', id: legacy.id }), {
    code: 'NOTHING_TO_RETRY',
  });
  await assert.rejects(w.serve({ action: 'verify', id: legacy.id }), {
    code: 'NOTHING_TO_VERIFY',
  });
  // An old needs-verification without a job is checked against the account and keeps no job.
  const user3 = person('applicant-old-3');
  w.people.set(user3.uid, user3);
  const old = {
    ...proposedRequest(user3, { kind: 'student-role' }, { assigned: [], classes: [] }, NOW),
    id: rid(504),
    status: 'needs-verification',
    operationId: rid(505),
    actorUid: admin.identity.uid,
    createdAt: NOW,
  };
  w.fake.write('classRequests/' + old.id, old);
  w.fake.write('classRequestLocks/' + old.ownerKey, { id: old.id });
  const checked = await w.serve({ action: 'verify', id: old.id });
  assert.deepEqual(checked, { status: 'pending', code: 'NOT_APPLIED' });
  assert.equal(w.request(old.id).jobState, undefined);
  assert.equal(w.fake.read('approvalJobs/' + rid(505)), undefined);
});

test('a lost answer of a class request is checked by the administrator who started it', async t => {
  const w = world(t);
  const user = person('student-move', { role: 'student' });
  w.people.set(user.uid, user);
  const classes = Object.entries(rooms).map(([id, room]) => ({
    id,
    name: room.name,
    year,
    grade: room.grade,
    section: room.section,
  }));
  const row = {
    ...proposedRequest(
      user,
      { kind: 'student-assign', toClassId: 'c23' },
      { assigned: [], classes },
      NOW,
    ),
    id: rid(600),
    status: 'pending',
    createdAt: NOW,
  };
  w.fake.write('classRequests/' + row.id, row);
  w.fake.write('classRequestLocks/' + row.ownerKey, { id: row.id });
  const reviewed = await w.serve({ action: 'preview', id: row.id });
  w.hooks.stall = () => {
    w.hooks.stall = null;
    return true;
  };
  await assert.rejects(
    w.serve({ action: 'approve', id: row.id, review: reviewed.review, reason }),
    { code: 'VERIFY_REQUIRED' },
  );
  const job = w.jobOf(row.id);
  assert.equal(job.main, 'classroom');
  assert.deepEqual(job.steps, { classroom: 'unknown:VERIFY_REQUIRED' });
  // The class operation of a class request is the job's own id, left processing.
  assert.deepEqual(
    w.operations().map(op => [op.id, op.status]),
    [[job.id, 'processing']],
  );
  const other = await w.serve({ action: 'verify', id: row.id }, otherAdmin);
  assert.deepEqual([other.status, other.code], ['needs-verification', 'ORIGINAL_ACTOR_REQUIRED']);
  const mine = await w.serve({ action: 'verify', id: row.id });
  assert.equal(mine.status, 'approved');
  assert.deepEqual(mine.job.steps, { classroom: 'done' });
  assert.equal(mine.job.state, 'complete');
  assert.equal(w.fake.read('classes/c23/members/' + user.uid).status, 'active');
  assert.equal(w.operations().length, 1);
});

test('a correction waits for the global lock and is checked against the roster it changed', async t => {
  const w = world(t);
  const user = person('teacher-fix', { role: 'teacher' });
  w.people.set(user.uid, user);
  const fresh = { name: '가상 교사 새이름', homeroom: null, subjects: [] };
  const row = {
    ...proposedRequest(
      user,
      requestInput({ action: 'submit', kind: 'profile-update', profile: fresh }),
      { assigned: [], classes: [] },
      NOW,
    ),
    id: rid(700),
    status: 'pending',
    createdAt: NOW,
  };
  w.fake.write('classRequests/' + row.id, row);
  w.fake.write('classRequestLocks/' + row.ownerKey, { id: row.id });
  const item = { id: row.id, row };
  w.fake.write(LOCK, { id: 'other-work', type: 'account' });
  await assert.rejects(w.approve(item, { extras: { profile: fresh } }), busy);
  assert.equal(w.request(row.id).status, 'pending');
  assert.deepEqual(
    w.jobsOf(user.uid).map(job => [job.main, job.state, job.code]),
    [['roster', 'returned', 'ACCOUNT_CHANGE_BUSY']],
  );
  assert.equal(w.fake.read('schoolRoster/' + user.uid), undefined);
  w.fake.remove(LOCK);
  // The answer is lost before the correction is stored: back to waiting.
  const apply = w.deps.applyProfileUpdate;
  w.deps.applyProfileUpdate = async () => {
    throw new Error('lost');
  };
  await assert.rejects(w.approve(item, { extras: { profile: fresh } }), {
    code: 'VERIFY_REQUIRED',
  });
  const unanswered = w.request(row.id).operationId;
  assert.deepEqual(await w.serve({ action: 'verify', id: row.id }), {
    status: 'pending',
    code: 'NOT_APPLIED',
    job: jobView(w.fake.read('approvalJobs/' + unanswered), NOW),
  });
  assert.equal(w.fake.read('approvalJobs/' + unanswered).state, 'returned');
  // The answer is lost after the correction is stored: approved.
  w.deps.applyProfileUpdate = async (...args) => {
    await apply(...args);
    throw new Error('lost');
  };
  await assert.rejects(w.approve(item, { extras: { profile: fresh } }), {
    code: 'VERIFY_REQUIRED',
  });
  w.deps.applyProfileUpdate = apply;
  const checked = await w.serve({ action: 'verify', id: row.id });
  assert.equal(checked.status, 'approved');
  assert.deepEqual(checked.job.steps, { roster: 'done' });
  assert.equal(w.fake.read('schoolRoster/' + user.uid).name, '가상 교사 새이름');
  assert.equal(w.people.get(user.uid).customClaims.role, 'teacher');
});

test('roster, subject, duty and consent writes refuse while the global lock is held', async t => {
  const w = world(t);
  const identity = admin.identity;
  w.fake.write(LOCK, { id: 'other-work', type: 'account' });
  const profile = {
    schoolYear: year,
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '가상 학생',
  };
  await assert.rejects(
    w.deps.saveRoster('student-x', 'student', profile, identity, { requestId: rid(1) }),
    busy,
  );
  await assert.rejects(
    w.deps.addSubjects('teacher-x', [{ subject: '수학', classIds: ['c21'] }], identity, {
      stepId: rid(2),
    }),
    busy,
  );
  await assert.rejects(
    w.deps.applyProfileUpdate(
      { id: rid(3), uid: 'teacher-x' },
      { role: 'teacher', profile: { name: '가상 교사' }, roster: classHash(null) },
      identity,
    ),
    busy,
  );
  for (const prefix of ['schoolRoster/', 'profileChecks/', 'rosterClaims/', 'staffAssignments/'])
    assert.deepEqual(w.fake.paths(prefix), [], prefix);
  assert.deepEqual(w.fake.paths('staffChanges/'), []);
  // An already recorded subject step is done without writing, lock or not.
  w.fake.write('staffChanges/' + rid(4), { id: rid(4), type: 'duty' });
  await w.deps.addSubjects('teacher-x', [{ subject: '수학', classIds: ['c21'] }], identity, {
    stepId: rid(4),
  });
  assert.deepEqual(w.fake.paths('staffAssignments/'), []);

  // Teacher duties and paper consent forms (server/staff-firebase.mjs).
  const auth = {
    getUsers: async list => ({
      users: list.map(item =>
        person(item.uid, { role: item.uid.startsWith('student') ? 'student' : 'teacher' }),
      ),
    }),
  };
  const staff = firebaseStaffAdminDependencies({
    servicesFactory: () => ({ db: w.fake.db, auth }),
    env: { STAFF_DUTIES_ENABLED: 'true' },
  });
  const duty = {
    identity,
    requestId: rid(10),
    version: 0,
    max: 6,
    summary: { kind: 'counselor' },
  };
  await assert.rejects(staff.saveDuty('teacher-y', { counselor: true }, duty), busy);
  const consent = {
    uid: 'student-y',
    receivedOn: '2026-03-02',
    items: { homeroomRead: true },
  };
  await assert.rejects(staff.saveConsents([consent], identity), busy);
  assert.deepEqual(w.fake.paths('staffAssignments/'), []);
  assert.deepEqual(w.fake.paths('paperConsents/'), []);
  assert.deepEqual(w.fake.paths('staffChanges/'), ['staffChanges/' + rid(4)]);
  // A duty change already stored answers as before; with the lock gone both are written.
  w.fake.write('staffChanges/' + rid(11), { id: rid(11), type: 'duty' });
  await staff.saveDuty('teacher-y', { counselor: true }, { ...duty, requestId: rid(11) });
  assert.deepEqual(w.fake.paths('staffAssignments/'), []);
  w.fake.remove(LOCK);
  await staff.saveDuty('teacher-y', { counselor: true }, duty);
  assert.equal(w.fake.read('staffAssignments/teacher-y').counselor, true);
  assert.equal(await staff.saveConsents([consent], identity), 1);
  assert.equal(w.fake.read('paperConsents/student-y').items.homeroomRead, true);
});

// ── The administrator's list ────────────────────────────────────────────────────────────────────

test('처리할 것이 남은 것만: the list filters by the request documents and shows each job', async t => {
  const w = world(t);
  const complete = w.signup();
  const partial = w.signup();
  const unclear = w.signup();
  const waiting = w.signup();
  await w.approve(complete);
  w.hooks.afterGrant = () => bumpClass(w);
  await w.approve(partial);
  w.hooks.afterGrant = null;
  w.hooks.claimsDown = true;
  await assert.rejects(w.approve(unclear), { code: 'VERIFY_REQUIRED' });
  w.hooks.claimsDown = false;
  const list = body => w.serve({ action: 'list', size: 50, ...body });
  const approved = await list({ tab: 'approved' });
  const byId = Object.fromEntries(approved.requests.map(view => [view.id, view]));
  assert.equal(byId[complete.id].jobState, 'complete');
  assert.deepEqual(byId[complete.id].job, jobView(w.jobOf(complete.id), NOW));
  assert.deepEqual(byId[partial.id].job.steps, {
    role: 'done',
    roster: 'done',
    classroom: 'failed:CLASS_CHANGED',
  });
  assert.equal(JSON.stringify(byId[partial.id].job).includes('profile'), false);
  const attention = await list({ tab: 'approved', state: 'attention' });
  assert.deepEqual(
    attention.requests.map(view => view.id),
    [partial.id],
  );
  assert.equal(attention.list.total, 1);
  const pending = await list({ tab: 'pending', state: 'attention' });
  assert.deepEqual(
    pending.requests.map(view => view.id),
    [unclear.id],
  );
  assert.equal(pending.requests[0].job.state, 'verify');
  assert.deepEqual(
    (await list({ tab: 'pending' })).requests.map(view => view.id).sort(),
    [unclear.id, waiting.id].sort(),
  );
  assert.deepEqual((await list({ tab: 'closed', state: 'attention' })).requests, []);
  assert.throws(() => requestInput({ action: 'list', tab: 'approved', size: 50, state: 'done' }), {
    code: 'INVALID_REQUEST',
  });
});

// ── Pure parts and the request shape ───────────────────────────────────────────────────────────

test('job states, stale jobs, job patches and the new request shapes', async () => {
  assert.equal(jobState({ role: 'done', roster: 'done', classroom: 'skip' }), 'complete');
  assert.equal(jobState({ role: 'done', classroom: 'pending' }), 'partial');
  assert.equal(jobState({ role: 'done', classroom: 'failed:CLASS_CHANGED' }), 'partial');
  assert.equal(
    jobState({ role: 'done', roster: 'failed:ROSTER_TAKEN', classroom: 'unknown:UNAVAILABLE' }),
    'verify',
  );
  const job = {
    id: rid(1),
    state: 'running',
    main: 'role',
    steps: {},
    createdAt: NOW,
    updatedAt: NOW,
  };
  assert.equal(effectiveState(job, NOW + JOB_STALE_MS), 'running');
  assert.equal(effectiveState(job, NOW + JOB_STALE_MS + 1), 'verify');
  assert.equal(effectiveState({ ...job, state: 'partial' }, NOW + 10 * JOB_STALE_MS), 'partial');
  assert.deepEqual(
    jobView({ ...job, uid: 'x', plan: { profile: {} }, code: 'VERIFY_REQUIRED' }, NOW),
    { id: rid(1), state: 'running', main: 'role', steps: {}, code: 'VERIFY_REQUIRED' },
  );
  assert.deepEqual(
    jobFields(
      { steps: { classroom: 'done' }, stepIds: { classroom: rid(2) }, state: 'complete' },
      5,
    ),
    {
      updatedAt: 5,
      'steps.classroom': 'done',
      'stepIds.classroom': rid(2),
      state: 'complete',
    },
  );
  for (const patch of [{ steps: { 'role.x': 'done' } }, { stepIds: { role: 'x' } }, { uid: 'x' }])
    assert.throws(() => jobFields(patch, 1), /INVALID_JOB_PATCH/);

  const invalid = { status: 400, code: 'INVALID_REQUEST' };
  const ids = Array.from({ length: RUN_MAX }, (_, index) => rid(index + 1));
  assert.deepEqual(requestInput({ action: 'run-start', ids }).ids.length, 100);
  for (const bad of [[], [...ids, rid(101)], [rid(1), rid(1)], ['not-a-uuid'], 'x'])
    assert.throws(() => requestInput({ action: 'run-start', ids: bad }), invalid);
  for (const action of ['run-status', 'run-close']) {
    requestInput({ action });
    assert.throws(() => requestInput({ action, id: rid(1) }), invalid);
  }
  requestInput({ action: 'verify', id: rid(1) });
  requestInput({ action: 'retry-preview', id: rid(1) });
  requestInput({ action: 'retry', id: rid(1), review: 'a'.repeat(64) });
  assert.throws(() => requestInput({ action: 'retry', id: rid(1) }), invalid);
  assert.throws(
    () => requestInput({ action: 'verify', id: rid(1), review: 'a'.repeat(64) }),
    invalid,
  );
  assert.throws(() => requestInput({ action: 'retry-preview', id: 'x' }), invalid);
  const approve = { action: 'approve', id: rid(1), review: 'a'.repeat(64), reason };
  requestInput(approve);
  requestInput({ ...approve, runId: rid(2) });
  for (const runId of [null, '', 'x'.repeat(36), rid(2) + '0', 7])
    assert.throws(() => requestInput({ ...approve, runId }), invalid);
  assert.throws(() => requestInput({ action: 'preview', id: rid(1), runId: rid(2) }), invalid);

  // Through the endpoint: 100 ids fit the body limit; students and teachers are refused.
  const calls = [];
  const deps = {
    authorize: async token =>
      token === 'admin' ? admin : { role: 'student', identity: { uid: 's' } },
    startRun: async (uid, run) => calls.push(run),
  };
  const handler = createClassRequestsHandler(deps);
  const send = (data, token = 'admin') =>
    handler(
      new Request('https://example.test/api/class-requests', {
        method: 'POST',
        headers: {
          Origin: 'https://example.test',
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      }),
    );
  const started = await send({ action: 'run-start', ids });
  assert.equal(started.status, 200);
  assert.equal((await started.json()).run.total, 100);
  assert.equal(calls[0].ids.length, 100);
  assert.ok(JSON.stringify({ action: 'run-start', ids }).length < 8192);
  for (const data of [
    { action: 'run-start', ids },
    { action: 'run-status' },
    { action: 'run-close' },
    { action: 'verify', id: rid(1) },
    { action: 'retry-preview', id: rid(1) },
    { action: 'retry', id: rid(1), review: 'a'.repeat(64) },
  ])
    assert.equal((await send(data, 'student')).status, 403);
});
