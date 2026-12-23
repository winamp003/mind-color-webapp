// Account changes (가입·승인 개편 v2, 3C): 정보 고치기, 학급 이동, 승인 취소 and 재신청. The real
// request server, its Firestore dependencies and the real class and account management servers run
// on an in-memory Firestore (transactions retry on a changed read, batches commit all or nothing)
// with a fake Auth: ID tokens keep the claims and sign-in time they were issued with, and a refresh
// token revocation refuses older tokens. Synthetic people, names and numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  CHANGE_STEPS,
  CLOSE_RETRIES,
  handleRequest,
  proposedRequest,
  reapplyCandidate,
  reapplyOpen,
  requestInput,
  rosterEntry,
} from '../server/class-requests-core.mjs';
import {
  changeFields,
  firebaseClassRequestDependencies,
} from '../server/class-requests-firebase.mjs';
import { approvalReference } from '../server/user-approval-firebase.mjs';
import { accountManagementHash } from '../server/account-management-core.mjs';
import { buildHistory, presentHistory } from '../server/staff-history.mjs';
import { studentProfile, teacherProfile } from '../src/school-roster.js';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const year = 2026;
const LOCK = 'adminLocks/account-management';
const reason = '학번과 이름을 확인했어요';
const rid = n => 'abcabcab-1234-4444-abcd-' + String(n).padStart(12, '0');
const LETTERS = '가나다라마바사아자차카타파하';
// Names are letters only: 가상 가가, 가상 나가, ...
const nameOf = n => '가상 ' + LETTERS[n % 14] + LETTERS[Math.floor(n / 14) % 14];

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
// 2학년 class codes 01, 02, 03 (src/school-classes.js, school year 2026).
const rooms = {
  c23: {
    name: '미래자동차과 1반',
    year,
    grade: 11,
    section: '03',
    status: 'active',
    version: 4,
    consentEpoch: 1,
  },
  c21: {
    name: '스마트기계과 1반',
    year,
    grade: 11,
    section: '01',
    status: 'active',
    version: 2,
    consentEpoch: 0,
  },
  c22: {
    name: '스마트용접설비과 1반',
    year,
    grade: 11,
    section: '02',
    status: 'active',
    version: 2,
    consentEpoch: 0,
  },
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
const tempAdminTerm = { startsOn: '2026-12-01', endsOn: '2027-02-26' };

function world(t, { accounts = true } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const hooks = {};
  const fake = memoryFirestore(
    Object.fromEntries(Object.entries(rooms).map(([id, room]) => ['classes/' + id, room])),
    hooks,
  );
  // Auth: accounts, and ID tokens with the claims and sign-in time they were issued with.
  const people = new Map(),
    tokens = new Map();
  let issued = 0;
  const missing = () => Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
  const account = uid => {
    if (!people.has(uid)) throw missing();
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
    setCustomUserClaims: async (uid, claims) => {
      account(uid).customClaims = structuredClone(claims);
    },
    updateUser: async (uid, { disabled }) => {
      account(uid).disabled = disabled;
    },
    revokeRefreshTokens: async uid => {
      account(uid).tokensValidAfterTime = new Date(Date.now()).toUTCString();
    },
    verifyIdToken: async (token, checkRevoked) => {
      const held = tokens.get(token);
      if (!held) throw Object.assign(new Error('invalid'), { code: 'auth/argument-error' });
      const user = account(held.uid);
      if (checkRevoked) {
        if (user.disabled)
          throw Object.assign(new Error('disabled'), { code: 'auth/user-disabled' });
        const after = Date.parse(user.tokensValidAfterTime || '');
        if (Number.isFinite(after) && held.auth_time * 1000 < after)
          throw Object.assign(new Error('revoked'), { code: 'auth/id-token-revoked' });
      }
      return {
        ...structuredClone(held.claims),
        uid: held.uid,
        sub: held.uid,
        auth_time: held.auth_time,
      };
    },
  };
  const signIn = uid => {
    const token = 'token-' + ++issued;
    tokens.set(token, {
      uid,
      claims: structuredClone(account(uid).customClaims || {}),
      auth_time: Math.floor(Date.now() / 1000),
    });
    return token;
  };
  // A sign-in after a role change: a little later than the change, as a real one is.
  const signInLater = uid => {
    t.mock.timers.tick(5000);
    return signIn(uid);
  };
  const env = {
    CLASS_MANAGEMENT_ENABLED: 'true',
    ...(accounts ? { ACCOUNT_MANAGEMENT_ENABLED: 'true' } : {}),
  };
  const deps = firebaseClassRequestDependencies({
    servicesFactory: () => ({ db: fake.db, auth }),
    env,
    serverTime: () => 'SERVER_TIME',
  });
  // First approvals (roleApprovals, approvePendingUser) are never part of these operations.
  const approvalUses = [];
  const refuse = name => async () => {
    approvalUses.push(name);
    throw new Error('roleApprovals is not used here');
  };
  deps.approval = {
    getUser: auth.getUser,
    readApproval: refuse('readApproval'),
    reserveApproval: refuse('reserveApproval'),
    updateApproval: refuse('updateApproval'),
    setClaims: refuse('setClaims'),
  };
  people.set('virtual-admin', person('virtual-admin', { role: 'admin' }));
  people.set('virtual-admin-2', person('virtual-admin-2', { role: 'admin' }));
  const adminToken = signIn('virtual-admin');
  async function serve(body, token = adminToken) {
    const actor = await deps.authorize(token);
    return handleRequest(deps, actor, requestInput(body), token);
  }

  // ── Approved accounts as a first approval left them ──
  let made = 0;
  function enroll(uid, classId, role) {
    const at = new Date(NOW - 86400000);
    fake.write(`classes/${classId}/members/${uid}`, {
      role,
      status: 'active',
      displayName: '',
      updatedAt: at,
    });
    fake.write(`users/${uid}/enrollments/${classId}`, {
      classId,
      className: rooms[classId].name,
      role,
      status: 'active',
      updatedAt: at,
    });
  }
  function approvedRow(uid, kind, profile, n) {
    const row = {
      ...proposedRequest(
        person(uid),
        requestInput({ action: 'submit', kind, profile }),
        { assigned: [], classes: [] },
        NOW - 9000,
        'pending',
      ),
      id: rid(n),
      status: 'approved',
      createdAt: NOW - 9000 + n,
      decidedAt: NOW - 8000 + n,
      decidedBy: 'virtual-admin',
    };
    fake.write('classRequests/' + row.id, row);
    fake.write(approvalReference(fake.db, uid).path, {
      uid,
      role: kind.split('-')[0],
      state: 'approved',
      actorUid: 'virtual-admin',
    });
    return row;
  }
  function student({ classId = 'c23', section = 3, number, name } = {}) {
    const n = ++made,
      uid = 'student-' + n;
    people.set(uid, person(uid, { role: 'student' }));
    const input = { grade: 2, section, number: number ?? n, name: name ?? nameOf(n) };
    const profile = studentProfile(input, NOW);
    fake.write(
      'schoolRoster/' + uid,
      rosterEntry({
        uid,
        role: 'student',
        profile,
        current: null,
        actorUid: 'virtual-admin',
        source: 'approval',
        ms: NOW - 8000,
      }),
    );
    fake.write(`rosterClaims/${year}_${profile.studentNumber}`, {
      uid,
      requestId: rid(n),
      at: NOW - 8000,
    });
    fake.write('profileChecks/' + uid, {
      uid,
      schoolYear: year,
      state: 'confirmed',
      source: 'approval',
      requestId: rid(n),
      confirmedAt: NOW - 8000,
    });
    if (classId) enroll(uid, classId, 'student');
    const row = approvedRow(uid, 'student-role', input, n);
    return { uid, id: row.id, input, profile, token: signIn(uid) };
  }
  function teacher({
    homeroom = 'c21',
    subjects = [{ subject: '수학', classIds: ['c22', 'c23'] }],
    counselor = true,
    tempAdmin = tempAdminTerm,
  } = {}) {
    const n = ++made,
      uid = 'teacher-' + n;
    people.set(uid, person(uid, { role: 'teacher' }));
    const input = {
      name: '가상 교사' + LETTERS[n % 14],
      homeroom: homeroom ? { grade: 2, section: Number(rooms[homeroom].section) } : null,
      subjects: [
        {
          name: '수학',
          classes: [
            { grade: 2, section: 2 },
            { grade: 2, section: 3 },
          ],
        },
      ],
    };
    fake.write(
      'schoolRoster/' + uid,
      rosterEntry({
        uid,
        role: 'teacher',
        profile: teacherProfile(input, NOW),
        current: null,
        actorUid: 'virtual-admin',
        source: 'approval',
        ms: NOW - 8000,
      }),
    );
    if (homeroom) enroll(uid, homeroom, 'teacher');
    fake.write('staffAssignments/' + uid, {
      uid,
      subjects,
      subjectClassIds: [...new Set(subjects.flatMap(item => item.classIds))].sort(),
      counselor,
      tempAdmin,
      version: 3,
      updatedAt: NOW - 8000,
      updatedBy: 'virtual-admin',
    });
    if (tempAdmin)
      fake.write('staffIndex/tempAdmins', {
        entries: { ...(fake.read('staffIndex/tempAdmins')?.entries || {}), [uid]: tempAdmin },
      });
    const row = approvedRow(uid, 'teacher-role', input, n);
    return { uid, id: row.id, input, token: signIn(uid) };
  }

  // ── A student's shares, as the student's own screens make them ──
  const shareIn = (uid, classId, recordId) =>
    fake.write(`classes/${classId}/sharedRecords/${recordId}`, {
      authorUid: uid,
      date: '2026-12-20',
      color: '#88aacc',
    });
  const submitIn = (uid, classId, activity, recordId, active = true) =>
    fake.write(`classes/${classId}/activities/${activity}/submissions/${recordId}`, {
      authorUid: uid,
      active,
      createdAt: NOW - 5000,
    });
  const autoShareIn = (uid, classId) =>
    fake.write('studentConsents/' + uid, {
      version: 1,
      schoolYear: year,
      revision: 3,
      eventId: 'consent-event-3',
      choices: { service: true, teacher: true, statistics: false, learning: false },
      learningGrant: '',
      autoShare: {
        classId,
        teacherEpoch: rooms[classId].consentEpoch,
        grant: 'consent-event-3',
        color: true,
        emotions: true,
        statistics: false,
      },
      updatedAt: NOW - 7000,
    });
  // What no account change may ever touch: records, reflections, feedback and its notes, homeroom
  // comments, paper consent forms, the yearly check and automatic copies.
  function keepsakes(uid, classId) {
    const paths = {
      [`privateRecords/${uid}/records/r1`]: { uid, date: '2026-12-20', diary: '가상 일기' },
      [`studentReflections/${uid}/periods/week_2026-12-14`]: { uid, text: '가상 돌아보기' },
      [`classes/${classId}/feedback/f-${uid}`]: { studentUid: uid, text: '가상 피드백' },
      [`classes/${classId}/feedback/f-${uid}/notes/n1`]: { text: '가상 답글' },
      [`homeroomComments/${uid}/items/h1`]: { text: '가상 소통' },
      [`paperConsents/${uid}`]: {
        uid,
        schoolYear: year,
        receivedOn: '2026-03-04',
        items: {
          homeroomRead: true,
          subjectEmotion: true,
          aiEvaluation: false,
          emotionWorksheet: true,
        },
      },
      [`classes/${classId}/autoRecords/a-${uid}`]: { authorUid: uid, color: '#aabbcc' },
    };
    for (const [path, data] of Object.entries(paths)) fake.write(path, data);
    const now = () => Object.fromEntries(Object.keys(paths).map(path => [path, fake.read(path)]));
    return { before: structuredClone(paths), now };
  }

  // ── The administrator's actions ──
  const preview = (uid, change, token) => serve({ action: 'manage-preview', uid, change }, token);
  async function manage(uid, change, { requestId = randomUUID(), token } = {}) {
    const { review, plan } = await preview(uid, change, token);
    const result = await serve(
      { action: 'manage-apply', uid, change, review, requestId },
      token ?? adminToken,
    );
    return { ...result, review, plan, requestId, change };
  }
  const resume = (done, token) =>
    serve(
      {
        action: 'manage-apply',
        uid: done.operation.uid,
        change: done.change,
        review: done.review,
        requestId: done.requestId,
      },
      token ?? adminToken,
    );
  // Calls of the steps in the order they ran.
  const calls = [];
  for (const name of [
    'closeShares',
    'writeRoster',
    'releaseRoster',
    'replaceSubjects',
    'clearDuties',
    'changeRole',
    'markReapply',
    'addNotice',
  ]) {
    const original = deps[name];
    deps[name] = async (...args) => {
      calls.push(name);
      return original(...args);
    };
  }
  const classApply = deps.classes.apply;
  deps.classes.apply = async (body, ...rest) => {
    calls.push('class:' + body.change.mode);
    return classApply(body, ...rest);
  };
  const shares = uid =>
    fake.paths('classes/').filter(path => {
      const parts = path.split('/');
      return (
        parts[2] === 'sharedRecords' && parts.length === 4 && fake.read(path).authorUid === uid
      );
    });
  const member = (classId, uid) => fake.read(`classes/${classId}/members/${uid}`);
  const enrollment = (uid, classId) => fake.read(`users/${uid}/enrollments/${classId}`);
  const change = id => fake.read('accountChanges/' + id);
  const operations = () => fake.paths('classOperations/').map(path => fake.read(path));
  const history = type =>
    fake
      .paths('staffChanges/')
      .map(path => fake.read(path))
      .filter(row => row.type === type);
  return {
    fake,
    deps,
    hooks,
    people,
    auth,
    adminToken,
    approvalUses,
    calls,
    signIn,
    signInLater,
    serve,
    student,
    teacher,
    enroll,
    shareIn,
    submitIn,
    autoShareIn,
    keepsakes,
    preview,
    manage,
    resume,
    shares,
    member,
    enrollment,
    change,
    operations,
    history,
  };
}
const nameOnly = (s, name = '가상 고친이름') => ({
  kind: 'profile',
  profile: { ...s.input, name },
});
const moveTo21 = s => ({
  kind: 'profile',
  profile: { ...s.input, section: 1 },
  classId: 'c21',
});
const cancel = { kind: 'cancel' };
// The re-application of a cancelled account, from a new sign-in.
async function reapply(w, s, profile = s.input) {
  const token = w.signInLater(s.uid);
  await w.serve(
    {
      action: 'submit',
      kind: s.input.homeroom === undefined ? 'student-role' : 'teacher-role',
      profile,
    },
    token,
  );
  const { requests } = await w.serve({ action: 'mine' }, token);
  return { token, request: requests.find(row => row.status === 'pending') };
}

// ── 정보 고치기 ─────────────────────────────────────────────────────────────────────────────────

test('a name correction changes the roster only: no class change and no share closing', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  w.submitIn(s.uid, 'c23', 'a1', 'r1');
  w.autoShareIn(s.uid, 'c23');
  const consents = w.fake.read('studentConsents/' + s.uid);
  const { plan } = await w.preview(s.uid, nameOnly(s));
  assert.equal(plan.kind, 'profile');
  assert.equal(plan.move, null);
  assert.equal(plan.closes, null);
  assert.equal(plan.needsAccountManagement, false);
  assert.deepEqual(
    plan.roster.changes.map(item => item.field),
    ['name'],
  );
  const done = await w.manage(s.uid, nameOnly(s));
  assert.equal(done.operation.state, 'complete');
  assert.deepEqual(done.operation.steps, { roster: 'done' });
  assert.deepEqual(w.calls, ['writeRoster']);
  const roster = w.fake.read('schoolRoster/' + s.uid);
  assert.equal(roster.name, '가상 고친이름');
  assert.equal(roster.source, 'admin-edit');
  assert.equal(roster.studentNumber, '20305');
  assert.deepEqual(w.fake.read('profileChecks/' + s.uid), {
    uid: s.uid,
    schoolYear: year,
    state: 'confirmed',
    source: 'admin-edit',
    requestId: done.requestId,
    confirmedAt: NOW,
  });
  // The class, the shares and the automatic sharing stay as they were; nothing to tell the student.
  assert.equal(w.member('c23', s.uid).status, 'active');
  assert.equal(w.fake.read('classes/c23').version, 4);
  assert.deepEqual(w.shares(s.uid), ['classes/c23/sharedRecords/r1']);
  assert.equal(w.fake.read('classes/c23/activities/a1/submissions/r1').active, true);
  assert.deepEqual(w.fake.read('studentConsents/' + s.uid), consents);
  assert.deepEqual(w.operations(), []);
  assert.equal(w.fake.read('accountNotices/' + s.uid), undefined);
  // The account's operation and its head, for 이어서 하기 and the list.
  assert.equal(w.change(done.requestId).state, 'complete');
  assert.deepEqual(w.fake.read('accountChangeHeads/' + s.uid), {
    uid: s.uid,
    requestId: done.requestId,
    kind: 'profile',
    state: 'complete',
    createdAt: NOW,
    updatedAt: NOW,
  });
  const status = await w.serve({ action: 'manage-status', uid: s.uid });
  assert.equal(status.operation.id, done.requestId);
  assert.equal(status.operation.state, 'complete');
  assert.deepEqual(status.operation.change, nameOnly(s));
  assert.equal(status.operation.review, done.review);
  assert.equal(Object.hasOwn(status.operation, 'work'), false);
  assert.equal(Object.hasOwn(status.operation, 'fingerprint'), false);
  // Nothing to change is refused.
  await assert.rejects(w.preview(s.uid, nameOnly(s)), { status: 409, code: 'NO_CHANGE' });
});

test('a student number correction moves the number claim and refuses a number another account holds', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  const other = w.student({ number: 7 });
  const taken = { kind: 'profile', profile: { ...s.input, number: 7 } };
  await assert.rejects(w.preview(s.uid, taken), { status: 409, code: 'ROSTER_TAKEN' });
  const corrected = { kind: 'profile', profile: { ...s.input, number: 8 } };
  const { plan } = await w.preview(s.uid, corrected);
  assert.equal(plan.move, null);
  assert.equal(plan.closes, null);
  assert.deepEqual(plan.roster.changes.map(item => item.field).sort(), ['number', 'studentNumber']);
  const done = await w.manage(s.uid, corrected);
  assert.equal(done.operation.state, 'complete');
  assert.equal(w.fake.read('schoolRoster/' + s.uid).studentNumber, '20308');
  assert.equal(w.fake.read(`rosterClaims/${year}_20308`).uid, s.uid);
  assert.equal(w.fake.read(`rosterClaims/${year}_20305`), undefined);
  // The other student's number is theirs still.
  assert.equal(w.fake.read(`rosterClaims/${year}_20307`).uid, other.uid);
  assert.equal(w.member('c23', s.uid).status, 'active');
  assert.deepEqual(w.operations(), []);
});

test('a correction checked against a roster that changed meanwhile is refused', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  const { review } = await w.preview(s.uid, nameOnly(s));
  const roster = w.fake.read('schoolRoster/' + s.uid);
  w.fake.write('schoolRoster/' + s.uid, { ...roster, name: '가상 다른이름' });
  await assert.rejects(
    w.serve({
      action: 'manage-apply',
      uid: s.uid,
      change: nameOnly(s),
      review,
      requestId: randomUUID(),
    }),
    { status: 409, code: 'STALE_REQUEST' },
  );
  assert.deepEqual(w.fake.paths('accountChanges/'), []);
});

// ── 학급 이동 ──────────────────────────────────────────────────────────────────────────────────

test('a student move closes the old class shares first, then moves, and tells the student once', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  const keep = w.keepsakes(s.uid, 'c23');
  w.shareIn(s.uid, 'c23', 'r1');
  w.shareIn(s.uid, 'c23', 'r2');
  w.shareIn(s.uid, 'c22', 'r9'); // a copy left in an earlier class: not this move's
  w.submitIn(s.uid, 'c23', 'a1', 'r1');
  w.submitIn(s.uid, 'c23', 'a1', 'r2', false);
  w.submitIn(s.uid, 'c22', 'a7', 'r9');
  w.autoShareIn(s.uid, 'c23');
  const { plan } = await w.preview(s.uid, moveTo21(s));
  assert.equal(plan.move.from.id, 'c23');
  assert.equal(plan.move.to.id, 'c21');
  assert.equal(plan.connection, 'matched');
  assert.deepEqual(plan.closes, { shares: 2, submissions: 1, auto: 1 });
  assert.equal(plan.needsAccountManagement, false);
  const done = await w.manage(s.uid, moveTo21(s));
  assert.equal(done.operation.state, 'complete');
  assert.deepEqual(done.operation.steps, {
    close: 'done',
    move: 'done',
    roster: 'done',
    notice: 'done',
  });
  assert.deepEqual(done.operation.closed, { shares: 2, submissions: 1, auto: 1 });
  // Shares closed before the class changed.
  assert.deepEqual(w.calls, ['closeShares', 'class:move', 'writeRoster', 'addNotice']);
  // Exactly the student's own withdrawal: copies deleted, submissions inactive, automatic sharing
  // removed by a new revision with its event and the class's signal.
  assert.deepEqual(w.shares(s.uid), ['classes/c22/sharedRecords/r9']);
  assert.deepEqual(w.fake.read('classes/c23/activities/a1/submissions/r1'), {
    authorUid: s.uid,
    active: false,
    createdAt: NOW - 5000,
    updatedAt: 'SERVER_TIME',
  });
  assert.equal(w.fake.read('classes/c23/activities/a1/submissions/r2').active, false);
  assert.equal(w.fake.read('classes/c22/activities/a7/submissions/r9').active, true);
  const consents = w.fake.read('studentConsents/' + s.uid);
  assert.equal(consents.revision, 4);
  assert.equal(Object.hasOwn(consents, 'autoShare'), false);
  assert.deepEqual(consents.choices, {
    service: true,
    teacher: true,
    statistics: false,
    learning: false,
  });
  assert.equal(consents.updatedAt, 'SERVER_TIME');
  assert.deepEqual(w.fake.read(`studentConsents/${s.uid}/events/${consents.eventId}`), consents);
  assert.deepEqual(w.fake.read('classes/c23/autoFeed/status'), { updatedAt: 'SERVER_TIME' });
  // The move: the new class active, the old one kept inactive, through the class server.
  assert.equal(w.member('c21', s.uid).status, 'active');
  assert.equal(w.member('c23', s.uid).status, 'inactive');
  assert.equal(w.enrollment(s.uid, 'c21').status, 'active');
  assert.equal(w.enrollment(s.uid, 'c23').status, 'inactive');
  const [operation] = w.operations();
  assert.equal(operation.status, 'completed');
  assert.equal(operation.reason, 'student-transfer');
  assert.equal(operation.change.fromClassId, 'c23');
  assert.equal(operation.id, w.change(done.requestId).stepIds.move);
  // Nothing opens in the new class.
  assert.deepEqual(w.fake.paths('classes/c21/sharedRecords/'), []);
  assert.equal(w.fake.read('classes/c21/autoFeed/status'), undefined);
  // The roster follows the class; the number claim moves with it.
  const roster = w.fake.read('schoolRoster/' + s.uid);
  assert.deepEqual([roster.grade, roster.section, roster.number], [2, 1, 5]);
  assert.equal(w.fake.read(`rosterClaims/${year}_20105`).uid, s.uid);
  assert.equal(w.fake.read(`rosterClaims/${year}_20305`), undefined);
  // One notice, shown at the next sign-in.
  assert.deepEqual(w.fake.read('accountNotices/' + s.uid).items, {
    [done.requestId]: {
      kind: 'moved',
      closed: { shares: 2, submissions: 1, auto: 1 },
      at: NOW,
      seen: false,
    },
  });
  assert.equal(w.fake.read('users/' + s.uid).noticePending, true);
  // Records, feedback, reflections, homeroom comments and paper consents stay as they were.
  assert.deepEqual(keep.now(), keep.before);
});

test('a share made during a move is closed again before the move; the step count adds it', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  const close = w.deps.closeShares;
  let closings = 0;
  w.deps.closeShares = async (...args) => {
    await close(...args);
    // The student shares again on another tab right after the first closing.
    if (!closings++) w.shareIn(s.uid, 'c23', 'late');
  };
  const done = await w.manage(s.uid, moveTo21(s));
  assert.equal(done.operation.state, 'complete');
  assert.equal(closings, 2);
  assert.deepEqual(done.operation.closed, { shares: 2, submissions: 0, auto: 0 });
  assert.deepEqual(w.shares(s.uid), []);
  assert.equal(w.member('c21', s.uid).status, 'active');
  assert.equal(w.member('c23', s.uid).status, 'inactive');
  assert.deepEqual(w.fake.read('accountNotices/' + s.uid).items[done.requestId].closed, {
    shares: 2,
    submissions: 0,
    auto: 0,
  });
});

test('while shares keep coming back the student is never moved; the same request continues later', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  const close = w.deps.closeShares;
  let closings = 0;
  w.deps.closeShares = async (...args) => {
    await close(...args);
    w.shareIn(s.uid, 'c23', 'late-' + ++closings);
  };
  const done = await w.manage(s.uid, moveTo21(s));
  assert.equal(closings, 1 + CLOSE_RETRIES);
  assert.equal(done.operation.state, 'partial');
  assert.equal(done.operation.code, 'CONSENT_WITHDRAWAL_REQUIRED');
  assert.deepEqual(done.operation.steps, {
    close: 'done',
    move: 'failed:CONSENT_WITHDRAWAL_REQUIRED',
    roster: 'pending',
    notice: 'pending',
  });
  // Not moved, the roster as it was, no notice.
  assert.equal(w.member('c23', s.uid).status, 'active');
  assert.equal(w.member('c21', s.uid), undefined);
  assert.equal(w.fake.read('schoolRoster/' + s.uid).section, 3);
  assert.equal(w.fake.read('accountNotices/' + s.uid), undefined);
  assert.equal(w.fake.read(LOCK), undefined);
  // Later, with the same request id and body: the shares are closed again and the move goes on.
  w.deps.closeShares = close;
  const again = await w.resume(done);
  assert.equal(again.operation.state, 'complete');
  assert.deepEqual(again.operation.steps, {
    close: 'done',
    move: 'done',
    roster: 'done',
    notice: 'done',
  });
  assert.deepEqual(w.shares(s.uid), []);
  assert.equal(w.member('c21', s.uid).status, 'active');
  assert.equal(w.member('c23', s.uid).status, 'inactive');
  assert.equal(again.operation.closed.shares, 1 + CLOSE_RETRIES + 1);
});

test('a share closing cut off midway reopens nothing and continues under the same request id', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  w.shareIn(s.uid, 'c23', 'r2');
  w.submitIn(s.uid, 'c23', 'a1', 'r1');
  w.autoShareIn(s.uid, 'c23');
  // The connection drops when the submissions are written: the copies are already deleted.
  w.hooks.batch = writes => {
    if (writes.some(([kind]) => kind === 'update')) {
      w.hooks.batch = null;
      throw new Error('connection lost');
    }
  };
  const done = await w.manage(s.uid, moveTo21(s));
  assert.equal(done.operation.state, 'verify');
  assert.match(done.operation.steps.close, /^unknown:/);
  assert.equal(done.operation.steps.move, 'pending');
  assert.deepEqual(done.operation.closed, { shares: 2, submissions: 0, auto: 0 });
  assert.deepEqual(w.shares(s.uid), []);
  assert.equal(w.fake.read('classes/c23/activities/a1/submissions/r1').active, true);
  assert.equal(w.member('c23', s.uid).status, 'active');
  assert.equal(w.member('c21', s.uid), undefined);
  assert.equal(w.fake.read('accountNotices/' + s.uid), undefined);
  // An unfinished operation of the account: no second change of it meanwhile.
  await assert.rejects(w.preview(s.uid, nameOnly(s)), { status: 409, code: 'REQUEST_PENDING' });
  const continued = await w.resume(done);
  assert.equal(continued.operation.state, 'complete');
  assert.deepEqual(continued.operation.closed, { shares: 2, submissions: 1, auto: 1 });
  assert.deepEqual(w.shares(s.uid), []);
  assert.equal(w.fake.read('classes/c23/activities/a1/submissions/r1').active, false);
  const consents = w.fake.read('studentConsents/' + s.uid);
  assert.equal(consents.revision, 4);
  assert.equal(Object.hasOwn(consents, 'autoShare'), false);
  assert.equal(w.member('c21', s.uid).status, 'active');
  // Sent once more, a finished operation runs nothing and adds no second notice.
  const calls = w.calls.length;
  const finished = await w.resume(done);
  assert.equal(finished.operation.state, 'complete');
  assert.equal(w.calls.length, calls);
  assert.equal(w.fake.read('studentConsents/' + s.uid).revision, 4);
  assert.deepEqual(Object.keys(w.fake.read('accountNotices/' + s.uid).items), [done.requestId]);
});

test('the same request id with another body, a second run at once and a busy account are refused', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  const close = w.deps.closeShares;
  let during = null;
  let body = null;
  w.deps.closeShares = async (...args) => {
    // While the first run holds the operation: the same request again, and another change.
    during = await Promise.allSettled([
      w.serve(body),
      w.preview(s.uid, nameOnly(s)),
      w.serve({ ...body, requestId: randomUUID() }),
    ]);
    return close(...args);
  };
  const { review } = await w.preview(s.uid, moveTo21(s));
  body = {
    action: 'manage-apply',
    uid: s.uid,
    change: moveTo21(s),
    review,
    requestId: randomUUID(),
  };
  const first = await w.serve(body);
  assert.equal(first.operation.state, 'complete');
  assert.deepEqual(
    during.map(item => item.reason?.code),
    ['RETRY_BUSY', 'REQUEST_PENDING', 'REQUEST_PENDING'],
  );
  w.deps.closeShares = close;
  // Another body under the same request id is another request.
  await assert.rejects(w.serve({ ...body, change: nameOnly(s, '가상 바꾼이름') }), {
    status: 409,
    code: 'REQUEST_CONFLICT',
  });
  // An open request of the account (a correction the student asked for) waits first.
  const t2 = w.student({ number: 9 });
  await w.serve(
    { action: 'submit', kind: 'profile-update', profile: { ...t2.input, name: '가상 새이름' } },
    t2.token,
  );
  await assert.rejects(w.preview(t2.uid, nameOnly(t2)), { status: 409, code: 'REQUEST_PENDING' });
});

// ── 교사 정보 고치기 ────────────────────────────────────────────────────────────────────────────

test('a teacher homeroom change goes through the class server and subject classes are replaced', async t => {
  const w = world(t);
  const other = w.teacher({ homeroom: 'c22', tempAdmin: null, counselor: false });
  const tch = w.teacher({ homeroom: 'c21' });
  const edit = {
    kind: 'profile',
    profile: { ...tch.input, homeroom: { grade: 2, section: 2 } },
    classId: 'c22',
    subjects: [
      { name: '전기전자', classIds: ['c21'] },
      { name: '수학', classIds: ['c23'] },
    ],
  };
  const { plan } = await w.preview(tch.uid, edit);
  assert.equal(plan.role, 'teacher');
  assert.equal(plan.homeroom.from.id, 'c21');
  assert.equal(plan.homeroom.to.id, 'c22');
  // Another active teacher of the new class is a warning only.
  assert.equal(plan.homeroom.taken, 1);
  assert.deepEqual(plan.subjects, {
    before: [{ name: '수학', classIds: ['c22', 'c23'] }],
    after: [
      { name: '수학', classIds: ['c23'] },
      { name: '전기전자', classIds: ['c21'] },
    ],
  });
  assert.equal(plan.roster, null);
  assert.equal(plan.closes, null);
  const done = await w.manage(tch.uid, edit);
  assert.equal(done.operation.state, 'complete');
  assert.deepEqual(done.operation.steps, { homeroom: 'done', subjects: 'done' });
  assert.deepEqual(w.calls, ['class:move', 'replaceSubjects']);
  // The class server raised both classes' consent epochs; the other teacher stays.
  assert.equal(w.member('c21', tch.uid).status, 'inactive');
  assert.equal(w.member('c22', tch.uid).status, 'active');
  assert.equal(w.member('c22', other.uid).status, 'active');
  assert.equal(w.fake.read('classes/c21').consentEpoch, 1);
  assert.equal(w.fake.read('classes/c22').consentEpoch, 1);
  const [operation] = w.operations();
  assert.equal(operation.reason, 'staff-change');
  assert.equal(operation.change.role, 'teacher');
  // Subjects replaced; counselling and temporary administration as they were.
  const duty = w.fake.read('staffAssignments/' + tch.uid);
  assert.deepEqual(duty.subjects, [
    { subject: '수학', classIds: ['c23'] },
    { subject: '전기전자', classIds: ['c21'] },
  ]);
  assert.deepEqual(duty.subjectClassIds, ['c21', 'c23']);
  assert.equal(duty.counselor, true);
  assert.deepEqual(duty.tempAdmin, tempAdminTerm);
  assert.equal(duty.version, 4);
  const stepId = w.change(done.requestId).stepIds.subjects;
  const log = w.fake.read('staffChanges/' + stepId);
  assert.equal(log.type, 'duty');
  assert.equal(log.summary.kind, 'subjects');
  assert.equal(log.summary.source, 'admin-edit');
  assert.deepEqual(w.fake.read('staffIndex/tempAdmins').entries[tch.uid], tempAdminTerm);
  // A teacher is never sent a notice.
  assert.equal(w.fake.read('accountNotices/' + tch.uid), undefined);
  // A teacher name correction alone is the roster only.
  const renamed = await w.manage(tch.uid, {
    kind: 'profile',
    profile: { ...edit.profile, name: '가상 교사새' },
  });
  assert.deepEqual(renamed.operation.steps, { roster: 'done' });
  assert.equal(w.fake.read('schoolRoster/' + tch.uid).name, '가상 교사새');
});

// ── 승인 취소 ──────────────────────────────────────────────────────────────────────────────────

test('cancelling a student approval closes every share, leaves the class, frees the roster and takes the role back', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  const keep = w.keepsakes(s.uid, 'c23');
  w.shareIn(s.uid, 'c23', 'r1');
  w.shareIn(s.uid, 'c22', 'r9');
  w.submitIn(s.uid, 'c23', 'a1', 'r1');
  w.autoShareIn(s.uid, 'c23');
  const approval = w.fake.read(approvalReference(w.fake.db, s.uid).path);
  const { plan } = await w.preview(s.uid, cancel);
  assert.equal(plan.kind, 'cancel');
  assert.deepEqual(plan.closes, { shares: 2, submissions: 1, auto: 1 });
  assert.deepEqual(
    plan.memberships.map(room => room.id),
    ['c23'],
  );
  assert.deepEqual(plan.roster, { changes: [], release: true });
  assert.deepEqual(plan.roleChange, { from: 'student', to: null });
  assert.equal(plan.duties, null);
  assert.equal(plan.needsAccountManagement, true);
  const done = await w.manage(s.uid, cancel);
  assert.equal(done.operation.state, 'complete');
  assert.deepEqual(done.operation.steps, {
    close: 'done',
    memberships: 'done',
    roster: 'done',
    role: 'done',
    reapply: 'done',
    notice: 'done',
  });
  // Shares, then the class, then the roster, then the role.
  assert.deepEqual(w.calls, [
    'closeShares',
    'class:remove',
    'releaseRoster',
    'changeRole',
    'markReapply',
    'addNotice',
  ]);
  assert.deepEqual(w.shares(s.uid), []);
  assert.equal(w.fake.read('classes/c23/activities/a1/submissions/r1').active, false);
  assert.equal(Object.hasOwn(w.fake.read('studentConsents/' + s.uid), 'autoShare'), false);
  assert.equal(w.member('c23', s.uid).status, 'inactive');
  assert.equal(w.enrollment(s.uid, 'c23').status, 'inactive');
  assert.equal(w.operations()[0].reason, 'access-review');
  // The roster entry and the number claim are let go; the yearly check stays.
  assert.equal(w.fake.read('schoolRoster/' + s.uid), undefined);
  assert.deepEqual(w.fake.paths('rosterClaims/'), []);
  assert.equal(w.fake.read('profileChecks/' + s.uid).source, 'approval');
  // The role taken back through account management under the id the operation named.
  const record = w.change(done.requestId);
  const roleId = record.stepIds.role;
  const claims = w.people.get(s.uid).customClaims;
  assert.deepEqual(claims, { accessVersion: roleId });
  const taken = w.fake.read('accountOperations/' + roleId);
  assert.equal(taken.status, 'completed');
  assert.equal(taken.reason, 'access-review');
  assert.deepEqual(taken.after, { role: null, disabled: false });
  assert.equal(taken.actorUid, 'virtual-admin');
  const gate = w.fake.read('accountAccess/' + s.uid);
  assert.deepEqual([gate.blocked, gate.version, gate.role], [false, roleId, null]);
  assert.equal(w.fake.read(LOCK), undefined);
  // The earlier sign-in can no longer use anything.
  await assert.rejects(w.serve({ action: 'mine' }, s.token), { status: 401 });
  // The account may apply again: this cancellation, this access version, this account.
  assert.deepEqual(w.fake.read('reapplyAccounts/' + s.uid), {
    uid: s.uid,
    state: 'eligible',
    cancelRequestId: done.requestId,
    accessVersion: roleId,
    accountCreatedHash: accountManagementHash('2026-12-20T00:00:00Z'),
    role: 'student',
    cancelledAt: NOW,
  });
  // The approved request is now 승인 취소, apart from a cancellation or a rejection.
  const row = w.fake.read('classRequests/' + s.id);
  assert.equal(row.status, 'revoked');
  assert.equal(row.revokedBy, 'virtual-admin');
  assert.equal(row.revokeRequestId, done.requestId);
  assert.equal(row.revokedAt, NOW);
  // History without names or numbers, listed with approvals and labelled 승인 취소.
  const [log] = w.history('approval-cancel');
  assert.deepEqual(log, {
    id: record.stepIds.reapply,
    type: 'approval-cancel',
    actorUid: 'virtual-admin',
    targetUid: s.uid,
    summary: { role: 'student', closes: { shares: 2, submissions: 1, auto: 1 }, classes: 1 },
    at: NOW,
  });
  assert.equal(buildHistory('approval', { changes: [log] }).length, 1);
  assert.equal(presentHistory([log], () => '')[0].label, '승인 취소');
  // The notice for the next sign-in.
  assert.equal(w.fake.read('accountNotices/' + s.uid).items[done.requestId].kind, 'cancelled');
  // First approvals' records and the student's own records stay.
  assert.deepEqual(w.fake.read(approvalReference(w.fake.db, s.uid).path), approval);
  assert.deepEqual(w.approvalUses, []);
  assert.deepEqual(keep.now(), keep.before);
  // The closed tab shows it; the approved tab no longer does.
  const closed = await w.serve({ action: 'list', tab: 'closed', size: 10 });
  const shown = closed.requests.find(item => item.id === s.id);
  assert.equal(shown.status, 'revoked');
  assert.equal(shown.revokedAt, NOW);
});

test('cancelling a teacher approval leaves the homeroom class, clears every duty and its index entry', async t => {
  const w = world(t);
  const other = w.teacher({ homeroom: null, subjects: [], counselor: false });
  const tch = w.teacher({ homeroom: 'c21' });
  const { plan } = await w.preview(tch.uid, cancel);
  assert.equal(plan.closes, null);
  assert.deepEqual(
    plan.memberships.map(room => room.id),
    ['c21'],
  );
  assert.deepEqual(plan.duties, {
    subjects: [{ name: '수학', classIds: ['c22', 'c23'] }],
    counselor: true,
    tempAdmin: tempAdminTerm,
  });
  const done = await w.manage(tch.uid, cancel);
  assert.equal(done.operation.state, 'complete');
  assert.deepEqual(done.operation.steps, {
    memberships: 'done',
    duties: 'done',
    roster: 'done',
    role: 'done',
    reapply: 'done',
  });
  assert.deepEqual(w.calls, [
    'class:remove',
    'clearDuties',
    'releaseRoster',
    'changeRole',
    'markReapply',
  ]);
  // The class server raised the class's consent epoch for its changed teachers.
  assert.equal(w.member('c21', tch.uid).status, 'inactive');
  assert.equal(w.fake.read('classes/c21').consentEpoch, 1);
  const duty = w.fake.read('staffAssignments/' + tch.uid);
  assert.deepEqual(
    [duty.subjects, duty.subjectClassIds, duty.counselor, duty.tempAdmin, duty.version],
    [[], [], false, null, 4],
  );
  const index = w.fake.read('staffIndex/tempAdmins').entries;
  assert.equal(Object.hasOwn(index, tch.uid), false);
  assert.deepEqual(index[other.uid], tempAdminTerm);
  const record = w.change(done.requestId);
  const cleared = w.fake.read('staffChanges/' + record.stepIds.duties);
  assert.equal(cleared.type, 'duty');
  assert.equal(cleared.summary.kind, 'clear');
  assert.equal(cleared.summary.source, 'approval-cancel');
  assert.equal(w.fake.read('schoolRoster/' + tch.uid), undefined);
  assert.deepEqual(w.people.get(tch.uid).customClaims, { accessVersion: record.stepIds.role });
  assert.equal(w.fake.read('reapplyAccounts/' + tch.uid).role, 'teacher');
  assert.equal(w.fake.read('classRequests/' + tch.id).status, 'revoked');
  assert.equal(w.history('approval-cancel')[0].summary.classes, 1);
  assert.equal(w.fake.read('accountNotices/' + tch.uid), undefined);
  await assert.rejects(w.serve({ action: 'mine' }, tch.token), { status: 401 });
});

test('a role change that does not finish stops the cancellation before the account may apply again', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  // The global lock is held by another administrator's change when the role is to be taken back.
  const changeRole = w.deps.changeRole;
  let held = false;
  w.deps.changeRole = async (...args) => {
    if (!held) {
      held = true;
      w.fake.write(LOCK, { id: 'other-change', type: 'class' });
    }
    return changeRole(...args);
  };
  const done = await w.manage(s.uid, cancel);
  assert.equal(done.operation.state, 'partial');
  assert.equal(done.operation.steps.role, 'failed:ACCOUNT_CHANGE_BUSY');
  assert.equal(done.operation.steps.reapply, 'pending');
  assert.equal(w.people.get(s.uid).customClaims.role, 'student');
  assert.equal(w.fake.read('reapplyAccounts/' + s.uid), undefined);
  assert.equal(w.fake.read('classRequests/' + s.id).status, 'approved');
  const firstId = w.change(done.requestId).stepIds.role;
  // Refused before it was reserved: the id was never used and is used again.
  assert.equal(w.fake.read('accountOperations/' + firstId), undefined);
  const busy = await w.resume(done);
  assert.equal(busy.operation.steps.role, 'failed:ACCOUNT_CHANGE_BUSY');
  assert.deepEqual(
    [busy.operation.steps.close, busy.operation.steps.memberships, busy.operation.steps.roster],
    ['done', 'done', 'done'],
  );
  assert.equal(w.change(done.requestId).stepIds.role, firstId);
  // An operation refused after its reservation is never used again: the next one has a new id.
  w.fake.write('accountOperations/' + firstId, {
    id: firstId,
    uid: s.uid,
    actorUid: 'virtual-admin',
    status: 'rejected',
    code: 'TARGET_CHANGED',
  });
  w.fake.remove(LOCK);
  const again = await w.resume(done);
  assert.equal(again.operation.state, 'complete');
  const secondId = w.change(done.requestId).stepIds.role;
  assert.notEqual(secondId, firstId);
  assert.deepEqual(w.people.get(s.uid).customClaims, { accessVersion: secondId });
  assert.equal(w.fake.read('reapplyAccounts/' + s.uid).accessVersion, secondId);
  assert.equal(w.fake.read('accountOperations/' + firstId).status, 'rejected');
});

test('cancel needs account management; corrections and moves need class management only', async t => {
  const w = world(t, { accounts: false });
  const s = w.student({ number: 5 });
  await assert.rejects(w.preview(s.uid, cancel), { status: 409, code: 'ACCOUNT_MANAGEMENT_OFF' });
  const renamed = await w.manage(s.uid, nameOnly(s));
  assert.equal(renamed.operation.state, 'complete');
  w.shareIn(s.uid, 'c23', 'r1');
  const moved = await w.manage(s.uid, {
    kind: 'profile',
    profile: { ...s.input, name: '가상 고친이름', section: 1 },
    classId: 'c21',
  });
  assert.equal(moved.operation.state, 'complete');
  assert.equal(w.member('c21', s.uid).status, 'active');
  assert.deepEqual(w.fake.paths('accountOperations/'), []);
});

test('administrators, the administrator themselves and accounts that are not approved are refused', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  for (const uid of ['virtual-admin', 'virtual-admin-2'])
    await assert.rejects(w.preview(uid, cancel), { status: 403, code: 'NOT_ALLOWED' });
  await assert.rejects(w.serve({ action: 'manage-status', uid: 'virtual-admin' }), {
    status: 403,
    code: 'NOT_ALLOWED',
  });
  // A student or teacher never manages accounts.
  await assert.rejects(w.preview(s.uid, nameOnly(s), s.token), {
    status: 403,
    code: 'NOT_ALLOWED',
  });
  // An account waiting for approval, a blocked one, an unknown one.
  w.people.set('pending-1', person('pending-1'));
  await assert.rejects(w.preview('pending-1', cancel), { status: 403, code: 'NOT_ALLOWED' });
  w.people.get(s.uid).disabled = true;
  await assert.rejects(w.preview(s.uid, cancel), { status: 403, code: 'NOT_ALLOWED' });
  await assert.rejects(w.preview('nobody', cancel), { status: 404, code: 'TARGET_NOT_FOUND' });
  // Only the documented change shapes.
  for (const change of [
    { kind: 'cancel', profile: s.input },
    { kind: 'profile' },
    { kind: 'profile', profile: s.input, rosterConfirmed: true },
    { kind: 'profile', profile: s.input, classConfirmed: true },
    { kind: 'role', role: 'admin' },
  ])
    assert.throws(() => requestInput({ action: 'manage-preview', uid: s.uid, change }), {
      code: 'INVALID_REQUEST',
    });
});

// ── 재신청 ─────────────────────────────────────────────────────────────────────────────────────

test('only an account a completed cancellation marked may apply again, from a new sign-in', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  await w.manage(s.uid, cancel);
  const token = w.signInLater(s.uid);
  const actor = await w.deps.authorize(token);
  assert.equal(actor.role, 'pending');
  assert.equal(actor.reapply, true);
  // Until approved again: its own requests, a signup and its notices; never anything else.
  for (const body of [
    { action: 'profile-status' },
    { action: 'submit', kind: 'student-assign', toClassId: 'c23' },
    { action: 'list', tab: 'approved', size: 10 },
  ])
    await assert.rejects(w.serve(body, token), { status: 403, code: 'NOT_ALLOWED' });
  // The browser cannot say it is a re-application.
  assert.throws(
    () =>
      requestInput({
        action: 'submit',
        kind: 'student-role',
        profile: s.input,
        reapply: { cancelRequestId: randomUUID() },
      }),
    { code: 'INVALID_REQUEST' },
  );
  // A role taken back in account management alone is not a cancellation.
  const plain = w.student({ classId: null, number: 11 });
  await w.deps.changeRole(w.adminToken, {
    uid: plain.uid,
    role: null,
    reason: 'access-review',
    requestId: randomUUID(),
  });
  assert.equal(reapplyCandidate(w.people.get(plain.uid)), true);
  await assert.rejects(w.deps.authorize(w.signInLater(plain.uid)), {
    status: 403,
    code: 'NOT_ALLOWED',
  });
  // A later access version (another account change) no longer matches the mark.
  const moved = w.student({ number: 12 });
  await w.manage(moved.uid, cancel);
  const other = randomUUID();
  w.people.get(moved.uid).customClaims = { accessVersion: other };
  w.fake.write('accountAccess/' + moved.uid, {
    ...w.fake.read('accountAccess/' + moved.uid),
    version: other,
  });
  await assert.rejects(w.deps.authorize(w.signInLater(moved.uid)), {
    status: 403,
    code: 'NOT_ALLOWED',
  });
  // A blocked account and an account made again under the same uid.
  w.people.get(s.uid).disabled = true;
  await assert.rejects(w.deps.authorize(w.signInLater(s.uid)), { status: 401 });
  w.people.get(s.uid).disabled = false;
  const mark = w.fake.read('reapplyAccounts/' + s.uid);
  const user = w.people.get(s.uid);
  assert.equal(reapplyOpen(user, mark), true);
  assert.equal(
    reapplyOpen({ ...user, metadata: { creationTime: '2026-12-22T00:00:00Z' } }, mark),
    false,
  );
  assert.equal(reapplyOpen(user, { ...mark, state: 'used' }), false);
  assert.equal(
    reapplyOpen({ ...user, customClaims: { ...user.customClaims, role: 'student' } }, mark),
    false,
  );
});

test('a re-application is one request at a time and approved through account management', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  w.submitIn(s.uid, 'c23', 'a1', 'r1');
  w.autoShareIn(s.uid, 'c23');
  const approval = w.fake.read(approvalReference(w.fake.db, s.uid).path);
  const cancelled = await w.manage(s.uid, cancel);
  const { token, request } = await reapply(w, s);
  assert.equal(request.reapply, true);
  assert.equal(request.kind, 'student-role');
  const stored = w.fake.read('classRequests/' + request.id);
  assert.deepEqual(stored.reapply, { cancelRequestId: cancelled.requestId });
  // One open request only.
  await assert.rejects(
    w.serve({ action: 'submit', kind: 'student-role', profile: s.input }, token),
    { status: 409, code: 'REQUEST_PENDING' },
  );
  // The administrator approves it as any signup (class and profile reviewed).
  const extras = { classId: 'c23', profile: s.input };
  const previewed = await w.serve({ action: 'preview', id: request.id, ...extras });
  const approved = await w.serve({
    action: 'approve',
    id: request.id,
    review: previewed.review,
    reason,
    ...extras,
  });
  assert.equal(approved.job.state, 'complete');
  const row = w.fake.read('classRequests/' + request.id);
  assert.equal(row.status, 'approved');
  const job = w.fake.read('approvalJobs/' + row.operationId);
  // The role came from account management under the job's own operation id ('account-restored').
  const roleId = job.stepIds.role;
  const granted = w.fake.read('accountOperations/' + roleId);
  assert.equal(granted.status, 'completed');
  assert.equal(granted.reason, 'account-restored');
  assert.deepEqual(granted.after, { role: 'student', disabled: false });
  assert.deepEqual(w.people.get(s.uid).customClaims, { role: 'student', accessVersion: roleId });
  const gate = w.fake.read('accountAccess/' + s.uid);
  assert.deepEqual([gate.version, gate.role], [roleId, 'student']);
  // First approvals' records were neither used nor changed.
  assert.deepEqual(w.approvalUses, []);
  assert.deepEqual(w.fake.read(approvalReference(w.fake.db, s.uid).path), approval);
  // The mark is used: never a second re-application from it.
  const mark = w.fake.read('reapplyAccounts/' + s.uid);
  assert.equal(mark.state, 'used');
  assert.equal(mark.usedBy, request.id);
  // Roster, number and class again, as after any approval.
  assert.equal(w.fake.read('schoolRoster/' + s.uid).source, 'approval');
  assert.equal(w.fake.read(`rosterClaims/${year}_20305`).uid, s.uid);
  assert.equal(w.member('c23', s.uid).status, 'active');
  assert.equal(w.enrollment(s.uid, 'c23').status, 'active');
  // Nothing of before opens again: no copies, submissions inactive, automatic sharing off.
  assert.deepEqual(w.shares(s.uid), []);
  assert.equal(w.fake.read('classes/c23/activities/a1/submissions/r1').active, false);
  assert.equal(Object.hasOwn(w.fake.read('studentConsents/' + s.uid), 'autoShare'), false);
  // First approval, cancellation and re-approval each have their history.
  const approvals = w.history('approval');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].summary.reapply, true);
  assert.equal(w.history('approval-cancel').length, 1);
  // The re-application sign-in is over; a new one is a student again.
  await assert.rejects(w.deps.authorize(token), { status: 401 });
  const actor = await w.deps.authorize(w.signInLater(s.uid));
  assert.equal(actor.role, 'student');
  assert.equal(actor.reapply, undefined);
});

test('a teacher is cancelled, applies again and is approved without the earlier duties', async t => {
  const w = world(t);
  const tch = w.teacher({ homeroom: 'c21' });
  await w.manage(tch.uid, cancel);
  const { request } = await reapply(w, tch);
  assert.equal(request.kind, 'teacher-role');
  const extras = {
    profile: tch.input,
    classId: 'c21',
    subjects: [{ name: '수학', classIds: ['c22'] }],
  };
  const previewed = await w.serve({ action: 'preview', id: request.id, ...extras });
  const approved = await w.serve({
    action: 'approve',
    id: request.id,
    review: previewed.review,
    reason,
    ...extras,
  });
  assert.equal(approved.job.state, 'complete');
  assert.equal(w.people.get(tch.uid).customClaims.role, 'teacher');
  assert.equal(w.member('c21', tch.uid).status, 'active');
  const duty = w.fake.read('staffAssignments/' + tch.uid);
  assert.deepEqual(duty.subjects, [{ subject: '수학', classIds: ['c22'] }]);
  // Counselling and temporary administration were cleared and stay off.
  assert.equal(duty.counselor, false);
  assert.equal(duty.tempAdmin, null);
  assert.equal(Object.hasOwn(w.fake.read('staffIndex/tempAdmins').entries, tch.uid), false);
  assert.equal(w.fake.read('reapplyAccounts/' + tch.uid).state, 'used');
  assert.deepEqual(w.approvalUses, []);
});

test('a re-approval without an answer is settled by its account management operation', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  await w.manage(s.uid, cancel);
  const { request } = await reapply(w, s);
  const extras = { classId: 'c23', profile: s.input };
  const approveOnce = async () => {
    const previewed = await w.serve({ action: 'preview', id: request.id, ...extras });
    return w.serve({
      action: 'approve',
      id: request.id,
      review: previewed.review,
      reason,
      ...extras,
    });
  };
  // The role change never started and its answer was lost: no operation is found.
  const changeRole = w.deps.changeRole,
    readOperation = w.deps.accountOperation;
  w.deps.changeRole = async () => {
    w.deps.changeRole = changeRole;
    throw new Error('connection lost');
  };
  w.deps.accountOperation = async id => {
    w.deps.accountOperation = readOperation;
    throw new Error('connection lost');
  };
  await assert.rejects(approveOnce(), { status: 503, code: 'VERIFY_REQUIRED' });
  assert.equal(w.fake.read('classRequests/' + request.id).status, 'needs-verification');
  const unsettled = await w.serve({ action: 'verify', id: request.id });
  assert.equal(unsettled.status, 'pending');
  assert.equal(w.fake.read('classRequests/' + request.id).status, 'pending');
  assert.equal(w.people.get(s.uid).customClaims.role, undefined);
  assert.equal(w.fake.read('reapplyAccounts/' + s.uid).state, 'eligible');
  assert.equal(w.fake.read(`rosterClaims/${year}_20305`), undefined);
  // The role change went through but its answer was lost: the operation says it is approved.
  w.deps.accountOperation = async id => {
    w.deps.accountOperation = readOperation;
    throw new Error('connection lost');
  };
  await assert.rejects(approveOnce(), { status: 503, code: 'VERIFY_REQUIRED' });
  assert.equal(w.people.get(s.uid).customClaims.role, 'student');
  assert.equal(w.fake.read('reapplyAccounts/' + s.uid).state, 'eligible');
  const settled = await w.serve({ action: 'verify', id: request.id });
  assert.equal(settled.status, 'approved');
  assert.equal(w.fake.read('classRequests/' + request.id).status, 'approved');
  assert.equal(w.fake.read('reapplyAccounts/' + s.uid).state, 'used');
  assert.deepEqual(w.approvalUses, []);
});

// ── 알림 ───────────────────────────────────────────────────────────────────────────────────────

test('a student sees each notice once and acknowledges it; nobody else can', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  const other = w.student({ number: 6 });
  w.shareIn(s.uid, 'c23', 'r1');
  const done = await w.manage(s.uid, moveTo21(s));
  // The same step again never adds a second notice.
  await w.deps.addNotice(s.uid, done.requestId, {
    kind: 'moved',
    closed: { shares: 9, submissions: 9, auto: 1 },
    at: NOW + 1,
  });
  const { items } = await w.serve({ action: 'notices' }, s.token);
  assert.deepEqual(items, [
    {
      id: done.requestId,
      kind: 'moved',
      closed: { shares: 1, submissions: 0, auto: 0 },
      at: NOW,
    },
  ]);
  // Another student neither sees nor acknowledges it; an administrator has no notices.
  assert.deepEqual((await w.serve({ action: 'notices' }, other.token)).items, []);
  assert.deepEqual(await w.serve({ action: 'notice-ack', ids: [done.requestId] }, other.token), {
    ok: true,
    left: 0,
  });
  assert.equal(w.fake.read('accountNotices/' + s.uid).items[done.requestId].seen, false);
  await assert.rejects(w.serve({ action: 'notices' }), { status: 403, code: 'NOT_ALLOWED' });
  assert.deepEqual(await w.serve({ action: 'notice-ack', ids: [done.requestId] }, s.token), {
    ok: true,
    left: 0,
  });
  assert.equal(w.fake.read('users/' + s.uid).noticePending, false);
  assert.deepEqual((await w.serve({ action: 'notices' }, s.token)).items, []);
  // A cancelled account sees its cancellation from its re-application sign-in.
  const c = w.student({ number: 7 });
  const cancelled = await w.manage(c.uid, cancel);
  const token = w.signInLater(c.uid);
  const seen = await w.serve({ action: 'notices' }, token);
  assert.deepEqual(
    seen.items.map(item => [item.id, item.kind]),
    [[cancelled.requestId, 'cancelled']],
  );
  assert.deepEqual(await w.serve({ action: 'notice-ack', ids: [cancelled.requestId] }, token), {
    ok: true,
    left: 0,
  });
});

// ── 목록과 기록 ────────────────────────────────────────────────────────────────────────────────

test('the approved tab shows an unfinished account change on its row', async t => {
  const w = world(t);
  const s = w.student({ number: 5 });
  w.shareIn(s.uid, 'c23', 'r1');
  w.hooks.batch = () => {
    w.hooks.batch = null;
    throw new Error('connection lost');
  };
  const done = await w.manage(s.uid, moveTo21(s));
  assert.equal(done.operation.state, 'verify');
  const list = await w.serve({ action: 'list', tab: 'approved', size: 10 });
  const row = list.requests.find(item => item.id === s.id);
  assert.deepEqual(row.manage, { requestId: done.requestId, kind: 'profile', state: 'verify' });
  const status = await w.serve({ action: 'manage-status', uid: s.uid });
  assert.equal(status.operation.id, done.requestId);
  assert.deepEqual(status.operation.change, moveTo21(s));
});

test('operation patches name only this server’s steps', () => {
  assert.deepEqual(
    changeFields({ steps: { close: 'done' }, stepIds: { role: 'x' }, closed: { shares: 1 } }, 5),
    { updatedAt: 5, 'steps.close': 'done', 'stepIds.role': 'x', closed: { shares: 1 } },
  );
  assert.throws(() => changeFields({ steps: { other: 'done' } }, 5), /INVALID_CHANGE_PATCH/);
  assert.throws(() => changeFields({ uid: 'x' }, 5), /INVALID_CHANGE_PATCH/);
  // Shares are closed before any class change and the role is taken back last but for the marks.
  const order = name => CHANGE_STEPS.indexOf(name);
  assert.ok(order('close') < order('move'));
  assert.ok(order('memberships') < order('roster'));
  assert.ok(order('duties') < order('role'));
  assert.ok(order('roster') < order('role'));
  assert.ok(order('role') < order('reapply'));
});
