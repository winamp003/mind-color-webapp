import { test, expect } from '@playwright/test';
import { openAdminPage } from './helpers/admin-pages.js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { createClassManagementHandler } from '../../server/class-management-core.mjs';
import { firebaseClassManagementDependencies } from '../../server/class-management-firebase.mjs';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color';
const origin = 'http://127.0.0.1:5174';
const endpoint = '/.netlify/functions/class-management';
const prefix = 'class-mgmt-e2e-';
const privateCanary = 'CLASS_MANAGEMENT_PRIVATE_CANARY';
const classIds = {
  source: prefix + 'source',
  destination: prefix + 'destination',
  teachers: prefix + 'teachers',
  ui: prefix + 'ui',
};
const accounts = [
  ['admin', 'admin'],
  ['other-admin', 'admin'],
  ['student-a', 'student'],
  ['student-b', 'student'],
  ['student-consent', 'student'],
  ['student-ui-move', 'student'],
  ['student-disabled', 'student'],
  ['teacher-old', 'teacher'],
  ['teacher-new', 'teacher'],
  ['teacher-invalid', 'student'],
].map(([key, role]) => ({
  key,
  uid: prefix + key,
  email: prefix + key + '@example.test',
  displayName: 'Synthetic ' + key,
  role,
}));
const account = key => accounts.find(item => item.key === key);
const seededPaths = new Set();
const generatedClasses = new Set();
let app, auth, db;

test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit loopback demo emulator required.');
  app = initializeApp({ projectId: project }, 'class-management-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const item of accounts) {
    try {
      await auth.deleteUser(item.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid: item.uid,
      email: item.email,
      displayName: item.displayName,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
      disabled: item.key === 'student-disabled',
    });
    await auth.setCustomUserClaims(item.uid, { role: item.role, fixturePermission: 'preserve' });
  }
  const now = Timestamp.now(),
    batch = db.batch();
  const seed = (path, value) => {
    seededPaths.add(path);
    batch.set(db.doc(path), value);
  };
  for (const item of accounts)
    seed('users/' + item.uid, { displayName: item.displayName, createdAt: now, updatedAt: now });
  for (const [index, [key, id]] of Object.entries(classIds).entries())
    seed('classes/' + id, {
      name: prefix + key,
      year: 2026,
      grade: 5,
      section: String(index + 1),
      status: 'active',
      version: 1,
      consentEpoch: 0,
      createdAt: now,
      updatedAt: now,
    });
  for (const [key, classId] of [
    ['student-a', classIds.source],
    ['student-consent', classIds.source],
    ['teacher-old', classIds.teachers],
  ]) {
    const item = account(key);
    seed('classes/' + classId + '/members/' + item.uid, {
      role: item.role,
      status: 'active',
      displayName: item.displayName,
      createdAt: now,
      updatedAt: now,
    });
    seed('users/' + item.uid + '/enrollments/' + classId, {
      classId,
      className: prefix + key,
      role: item.role,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
  }
  for (const key of ['student-a', 'student-consent']) {
    const value = record(account(key).uid, privateCanary);
    seed('privateRecords/' + account(key).uid + '/records/' + prefix + key, value);
  }
  const sourceRecord = record(account('student-a').uid, 'Retained submission');
  seed('classes/' + classIds.source + '/activities/retention', {
    title: 'Synthetic retention activity',
    createdAt: now,
    updatedAt: now,
  });
  seed('classes/' + classIds.source + '/activities/retention/submissions/' + prefix + 'retained', {
    ...sourceRecord,
    recordId: prefix + 'student-a',
    active: false,
  });
  seed('classes/' + classIds.source + '/feedback/submission_retention_' + prefix + 'retained', {
    authorUid: account('teacher-old').uid,
    studentUid: account('student-a').uid,
    targetType: 'submission',
    recordId: prefix + 'retained',
    activityId: 'retention',
    text: 'Retained synthetic teacher feedback',
    createdAt: now,
    updatedAt: now,
  });
  seed('classes/' + classIds.source + '/sharedRecords/' + prefix + 'consent', {
    ...record(account('student-consent').uid, 'Synthetic active consent'),
    recordId: prefix + 'student-consent',
  });
  seed('classes/' + classIds.teachers + '/sharedRecords/' + prefix + 'old-copy', {
    ...record(account('student-a').uid, 'OLD_TEACHER_CONSENT_CANARY'),
    recordId: prefix + 'student-a',
  });
  await batch.commit();
});

test.afterAll(async () => {
  if (db) {
    const operations = await db
      .collection('classOperations')
      .where('actorUid', '==', account('admin').uid)
      .get();
    const otherOperations = await db
      .collection('classOperations')
      .where('actorUid', '==', account('other-admin').uid)
      .get();
    const batch = db.batch();
    for (const document of [...operations.docs, ...otherOperations.docs])
      batch.delete(document.ref);
    for (const path of seededPaths) batch.delete(db.doc(path));
    for (const item of accounts) {
      batch.delete(db.doc('accountAccess/' + item.uid));
      for (const id of [...Object.values(classIds), ...generatedClasses]) {
        batch.delete(db.doc('classes/' + id + '/members/' + item.uid));
        batch.delete(db.doc('users/' + item.uid + '/enrollments/' + id));
      }
    }
    for (const id of generatedClasses) batch.delete(db.doc('classes/' + id));
    await batch.commit();
  }
  if (auth)
    for (const item of accounts)
      try {
        await auth.deleteUser(item.uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
  if (app) await deleteApp(app);
});

function record(uid, title) {
  const now = Timestamp.now();
  return {
    authorUid: uid,
    title,
    body: 'Synthetic preservation fixture',
    color: '#A8BFCF',
    colorName: 'Blue',
    emotions: ['calm'],
    date: '2026-12-04',
    createdAt: now,
    updatedAt: now,
  };
}
async function token(key) {
  const item = account(key);
  const response = await fetch(
    'http://' +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: item.email,
        password: process.env.MIND_COLOR_TEST_PASSWORD,
        returnSecureToken: true,
      }),
    },
  );
  const data = await response.json();
  if (!response.ok || typeof data.idToken !== 'string')
    throw Error('Synthetic class-management sign-in failed.');
  return data.idToken;
}
async function post(bearer, body) {
  const response = await fetch(origin + endpoint, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
async function detail(bearer, classId) {
  const result = await post(bearer, { action: 'detail', classId });
  expect(result.status).toBe(200);
  return result.data;
}
async function changeFor(bearer, classId, values) {
  const current = await detail(bearer, classId);
  return { classId, version: current.classroom.version, ...values };
}
async function review(bearer, change, reason = 'class-correction') {
  const result = await post(bearer, { action: 'preview', change, reason });
  expect(result.status).toBe(200);
  expect(result.data.review).toMatch(/^[a-f0-9]{64}$/);
  return result.data.review;
}
async function apply(bearer, change, reason = 'class-correction') {
  const body = {
    action: 'apply',
    change,
    reason,
    review: await review(bearer, change, reason),
    requestId: randomUUID(),
  };
  const result = await post(bearer, body);
  expect(result.status).toBe(200);
  expect(result.data.operation.status).toBe('completed');
  return { ...result, body };
}
async function readAs(bearer, path) {
  return fetch(
    'http://' +
      process.env.FIRESTORE_EMULATOR_HOST +
      '/v1/projects/' +
      project +
      '/databases/(default)/documents/' +
      path,
    { headers: { Authorization: 'Bearer ' + bearer } },
  );
}

test('class directory searches and filters metadata without returning private records', async () => {
  const bearer = await token('admin');
  const listed = await post(bearer, {
    action: 'list',
    query: prefix,
    year: 2026,
    grade: 5,
    status: 'active',
    page: 1,
  });
  expect(listed.status).toBe(200);
  expect(listed.data.total).toBe(4);
  expect(new Set(listed.data.classes.map(item => item.id))).toEqual(
    new Set(Object.values(classIds)),
  );
  const selected = await post(bearer, { action: 'list', query: prefix + 'source', section: '1' });
  expect(selected.status).toBe(200);
  expect(selected.data.classes.map(item => item.id)).toEqual([classIds.source]);
  const empty = await post(bearer, { action: 'list', query: prefix + 'does-not-exist' });
  expect(empty.status).toBe(200);
  expect(empty.data.classes).toEqual([]);
  expect(empty.data.total).toBe(0);
  expect(JSON.stringify(listed.data)).not.toContain(privateCanary);
  const source = await detail(bearer, classIds.source);
  expect(source.members.map(item => item.uid)).toContain(account('student-a').uid);
  expect(JSON.stringify(source)).not.toContain(privateCanary);
});

test('only a fresh enabled administrator can call class management and browser writes stay denied', async () => {
  const body = { action: 'list' };
  expect((await post(null, body)).status).toBe(401);
  expect((await post(await token('student-a'), body)).status).toBe(403);
  expect((await post(await token('teacher-old'), body)).status).toBe(403);
  const stale = await token('other-admin');
  await auth.setCustomUserClaims(account('other-admin').uid, { role: 'student' });
  try {
    expect((await post(stale, body)).status).toBe(403);
  } finally {
    await auth.setCustomUserClaims(account('other-admin').uid, {
      role: 'admin',
      fixturePermission: 'preserve',
    });
  }
  const bearer = await token('admin');
  const direct = await fetch(
    'http://' +
      process.env.FIRESTORE_EMULATOR_HOST +
      '/v1/projects/' +
      project +
      '/databases/(default)/documents/classes/' +
      classIds.source,
    {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { name: { stringValue: 'Forged browser class' } } }),
    },
  );
  expect(direct.status).toBe(403);
  expect(
    (
      await readAs(
        bearer,
        'privateRecords/' + account('student-a').uid + '/records/' + prefix + 'student-a',
      )
    ).status,
  ).toBe(403);
});

test('class create is idempotent and prevents a second class with the same academic identity', async () => {
  const bearer = await token('admin');
  const change = { kind: 'create', name: prefix + 'created', year: 2026, grade: 6, section: '9' };
  const first = await apply(bearer, change, 'class-setup');
  const listed = await post(bearer, { action: 'list', query: change.name });
  expect(listed.status).toBe(200);
  expect(listed.data.total).toBe(1);
  generatedClasses.add(listed.data.classes[0].id);
  const duplicate = await post(bearer, first.body);
  expect(duplicate.status).toBe(200);
  expect(duplicate.data.operation.id).toBe(first.data.operation.id);
  const conflicting = await post(bearer, {
    action: 'preview',
    change: { ...change, name: prefix + 'duplicate' },
    reason: 'class-setup',
  });
  expect(conflicting.status).toBe(409);
  expect(
    (await post(bearer, { action: 'list', year: 2026, grade: 6, section: '9' })).data.total,
  ).toBe(1);
});

test('only an empty class can be deleted, with its name retyped, and the deletion stays in history', async () => {
  const bearer = await token('admin');
  const createClass = async section => {
    const change = {
      kind: 'create',
      name: prefix + 'delete-' + section,
      year: 2026,
      grade: 3,
      section,
    };
    await apply(bearer, change, 'class-setup');
    const listed = await post(bearer, { action: 'list', query: change.name });
    expect(listed.status).toBe(200);
    expect(listed.data.total).toBe(1);
    const id = listed.data.classes[0].id;
    generatedClasses.add(id);
    return id;
  };
  const deletion = async classId => {
    const current = (await detail(bearer, classId)).classroom;
    return { kind: 'delete', classId, version: current.version, name: current.name };
  };
  const refused = async (change, reason, status, code) => {
    const result = await post(bearer, { action: 'preview', change, reason });
    expect(result.status).toBe(status);
    expect(result.data.code).toBe(code);
  };
  const emptyId = await createClass('empty'),
    busyId = await createClass('busy');

  // A deletion needs a deletion reason and the exact current name; neither unlocks other changes.
  const change = await deletion(emptyId);
  await refused(change, 'class-correction', 400, 'INVALID_REASON');
  await refused(
    { ...change, name: prefix + 'delete-other' },
    'created-by-mistake',
    409,
    'CLASS_NAME_MISMATCH',
  );
  await refused(
    { ...change, version: change.version + 1 },
    'created-by-mistake',
    409,
    'CLASS_CHANGED',
  );
  const current = (await detail(bearer, emptyId)).classroom;
  await refused(
    {
      kind: 'update',
      classId: emptyId,
      version: current.version,
      name: current.name,
      year: current.year,
      grade: current.grade,
      section: current.section,
      status: current.status,
    },
    'created-by-mistake',
    400,
    'INVALID_REASON',
  );
  // Browsers still cannot delete a class directly.
  const direct = await fetch(
    'http://' +
      process.env.FIRESTORE_EMULATOR_HOST +
      '/v1/projects/' +
      project +
      '/databases/(default)/documents/classes/' +
      emptyId,
    { method: 'DELETE', headers: { Authorization: 'Bearer ' + bearer } },
  );
  expect(direct.status).toBe(403);
  expect((await db.doc('classes/' + emptyId).get()).exists).toBe(true);

  const deleted = await apply(bearer, change, 'created-by-mistake');
  expect(deleted.data.operation.type).toBe('delete');
  expect(deleted.data.operation.after).toBeNull();
  const replay = await post(bearer, deleted.body);
  expect(replay.status).toBe(200);
  expect(replay.data.operation.id).toBe(deleted.data.operation.id);
  expect((await db.doc('classes/' + emptyId).get()).exists).toBe(false);
  const missing = await post(bearer, { action: 'detail', classId: emptyId });
  expect(missing.status).toBe(404);
  expect(missing.data.code).toBe('CLASS_NOT_FOUND');
  expect((await post(bearer, { action: 'list', query: prefix + 'delete-empty' })).data.total).toBe(
    0,
  );
  const history = await post(bearer, { action: 'history', classId: emptyId });
  expect(history.status).toBe(200);
  expect(
    history.data.operations.some(
      operation =>
        operation.type === 'delete' &&
        operation.status === 'completed' &&
        operation.after === null &&
        operation.reason === 'created-by-mistake',
    ),
  ).toBe(true);

  // Any past member or class data keeps the class; deletion is refused and 운영 종료 remains the option.
  const memberPath = 'classes/' + busyId + '/members/' + account('student-b').uid;
  seededPaths.add(memberPath);
  await db.doc(memberPath).set({
    role: 'student',
    status: 'inactive',
    displayName: account('student-b').displayName,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  await refused(await deletion(busyId), 'duplicate-class', 409, 'CLASS_NOT_EMPTY');
  await db.doc(memberPath).delete();
  const sheetPath = 'learningWorksheets/' + prefix + 'delete-guard';
  seededPaths.add(sheetPath);
  await db.doc(sheetPath).set({ classId: busyId, createdAt: Timestamp.now() });
  await refused(await deletion(busyId), 'duplicate-class', 409, 'CLASS_NOT_EMPTY');
  await db.doc(sheetPath).delete();
  // Data added after the review is caught inside the commit transaction.
  const busyChange = await deletion(busyId),
    body = {
      action: 'apply',
      change: busyChange,
      reason: 'duplicate-class',
      review: await review(bearer, busyChange, 'duplicate-class'),
      requestId: randomUUID(),
    };
  const sharedPath = 'classes/' + busyId + '/sharedRecords/' + prefix + 'delete-guard';
  seededPaths.add(sharedPath);
  await db.doc(sharedPath).set({
    ...record(account('student-b').uid, 'Synthetic delete guard'),
    recordId: prefix + 'delete-guard',
  });
  const late = await post(bearer, body);
  expect(late.status).toBe(409);
  expect(late.data.code).toBe('CLASS_NOT_EMPTY');
  expect((await db.doc('classes/' + busyId).get()).exists).toBe(true);
  expect((await db.doc(sharedPath).get()).exists).toBe(true);
  const busyHistory = await post(bearer, { action: 'history', classId: busyId });
  expect(
    busyHistory.data.operations.some(
      operation => operation.status === 'rejected' && operation.code === 'CLASS_NOT_EMPTY',
    ),
  ).toBe(true);
});

test('concurrent class edits accept one version and preserve the conflicting proposal', async () => {
  const bearer = await token('admin'),
    current = (await detail(bearer, classIds.destination)).classroom;
  const original = {
    kind: 'update',
    classId: classIds.destination,
    version: current.version,
    name: current.name,
    year: current.year,
    grade: current.grade,
    section: current.section,
    status: current.status,
  };
  const proposals = [
    { ...original, name: prefix + 'destination-first' },
    { ...original, name: prefix + 'destination-second' },
  ];
  const bodies = await Promise.all(
    proposals.map(async change => ({
      action: 'apply',
      change,
      reason: 'class-correction',
      review: await review(bearer, change),
      requestId: randomUUID(),
    })),
  );
  const results = await Promise.all(bodies.map(body => post(bearer, body)));
  expect(results.filter(result => result.status === 200)).toHaveLength(1);
  expect(results.filter(result => result.status === 409)).toHaveLength(1);
  const after = (await detail(bearer, classIds.destination)).classroom;
  expect(after.version).toBe(current.version + 1);
  expect(proposals.map(item => item.name)).toContain(after.name);
  expect(
    (await post(bearer, { action: 'preview', change: original, reason: 'class-correction' }))
      .status,
  ).toBe(409);
});

test('bulk student assignment rejects invalid accounts atomically and prevents duplicate enrollment', async () => {
  const bearer = await token('admin');
  const invalid = await changeFor(bearer, classIds.destination, {
    kind: 'membership',
    role: 'student',
    mode: 'assign',
    uids: [account('student-b').uid, account('student-disabled').uid],
  });
  expect(
    (await post(bearer, { action: 'preview', change: invalid, reason: 'class-setup' })).status,
  ).toBe(409);
  expect(
    (await db.doc('classes/' + classIds.destination + '/members/' + account('student-b').uid).get())
      .exists,
  ).toBe(false);
  const valid = await changeFor(bearer, classIds.destination, {
    kind: 'membership',
    role: 'student',
    mode: 'assign',
    uids: [account('student-b').uid],
  });
  await apply(bearer, valid, 'class-setup');
  expect(
    (
      await db.doc('classes/' + classIds.destination + '/members/' + account('student-b').uid).get()
    ).data(),
  ).toMatchObject({ role: 'student', status: 'active' });
  expect(
    (
      await db
        .doc('users/' + account('student-b').uid + '/enrollments/' + classIds.destination)
        .get()
    ).data(),
  ).toMatchObject({ role: 'student', status: 'active' });
  const repeated = await changeFor(bearer, classIds.destination, {
    kind: 'membership',
    role: 'student',
    mode: 'assign',
    uids: [account('student-b').uid],
  });
  expect(
    (await post(bearer, { action: 'preview', change: repeated, reason: 'class-setup' })).status,
  ).toBe(409);
});

test('moving a student preserves records and feedback while retaining an inactive old enrollment', async () => {
  const bearer = await token('admin'),
    uid = account('student-a').uid;
  const paths = [
    'privateRecords/' + uid + '/records/' + prefix + 'student-a',
    'classes/' + classIds.source + '/activities/retention/submissions/' + prefix + 'retained',
    'classes/' + classIds.source + '/feedback/submission_retention_' + prefix + 'retained',
  ];
  const before = await Promise.all(paths.map(async path => (await db.doc(path).get()).data()));
  const change = await changeFor(bearer, classIds.destination, {
    kind: 'membership',
    role: 'student',
    mode: 'move',
    uids: [uid],
    fromClassId: classIds.source,
  });
  await apply(bearer, change, 'student-transfer');
  expect((await db.doc('classes/' + classIds.source + '/members/' + uid).get()).data().status).toBe(
    'inactive',
  );
  expect(
    (await db.doc('users/' + uid + '/enrollments/' + classIds.source).get()).data(),
  ).toMatchObject({ role: 'student', status: 'inactive' });
  expect(
    (await db.doc('classes/' + classIds.destination + '/members/' + uid).get()).data().status,
  ).toBe('active');
  expect(
    (await db.doc('users/' + uid + '/enrollments/' + classIds.destination).get()).data().status,
  ).toBe('active');
  expect(await Promise.all(paths.map(async path => (await db.doc(path).get()).data()))).toEqual(
    before,
  );
  const activeConflict = await changeFor(bearer, classIds.source, {
    kind: 'membership',
    role: 'student',
    mode: 'assign',
    uids: [uid],
  });
  expect(
    (await post(bearer, { action: 'preview', change: activeConflict, reason: 'class-setup' }))
      .status,
  ).toBe(409);
});

test('active consent blocks a transfer without modifying either enrollment or the original record', async () => {
  const bearer = await token('admin'),
    uid = account('student-consent').uid;
  const before = (await db.doc('users/' + uid + '/enrollments/' + classIds.source).get()).data();
  const change = await changeFor(bearer, classIds.destination, {
    kind: 'membership',
    role: 'student',
    mode: 'move',
    uids: [uid],
    fromClassId: classIds.source,
  });
  const result = await post(bearer, { action: 'preview', change, reason: 'student-transfer' });
  expect(result.status).toBe(409);
  expect(result.data.code).toBe('CONSENT_WITHDRAWAL_REQUIRED');
  expect((await db.doc('users/' + uid + '/enrollments/' + classIds.source).get()).data()).toEqual(
    before,
  );
  expect((await db.doc('classes/' + classIds.destination + '/members/' + uid).get()).exists).toBe(
    false,
  );
  expect(
    (await db.doc('privateRecords/' + uid + '/records/' + prefix + 'student-consent').get()).data()
      .title,
  ).toBe(privateCanary);
});

test('a role or disabled-state change after preview invalidates assignment before any membership write', async () => {
  const bearer = await token('admin'),
    uid = account('teacher-invalid').uid;
  const change = await changeFor(bearer, classIds.ui, {
    kind: 'membership',
    role: 'student',
    mode: 'assign',
    uids: [uid],
  });
  const reviewed = await review(bearer, change, 'class-setup');
  await auth.updateUser(uid, { disabled: true });
  try {
    const result = await post(bearer, {
      action: 'apply',
      change,
      reason: 'class-setup',
      review: reviewed,
      requestId: randomUUID(),
    });
    expect(result.status).toBe(409);
    expect((await db.doc('classes/' + classIds.ui + '/members/' + uid).get()).exists).toBe(false);
    expect((await db.doc('users/' + uid + '/enrollments/' + classIds.ui).get()).exists).toBe(false);
  } finally {
    await auth.updateUser(uid, { disabled: false });
  }
});

test('new teacher assignment fences historical copies and removed teachers lose access with their old token', async () => {
  const bearer = await token('admin'),
    oldToken = await token('teacher-old'),
    newToken = await token('teacher-new');
  const copy = 'classes/' + classIds.teachers + '/sharedRecords/' + prefix + 'old-copy';
  expect((await readAs(oldToken, copy)).status).toBe(200);
  const invalid = await changeFor(bearer, classIds.teachers, {
    kind: 'membership',
    role: 'teacher',
    mode: 'assign',
    uids: [account('teacher-invalid').uid],
  });
  expect(
    (await post(bearer, { action: 'preview', change: invalid, reason: 'staff-change' })).status,
  ).toBe(409);
  await apply(
    bearer,
    await changeFor(bearer, classIds.teachers, {
      kind: 'membership',
      role: 'teacher',
      mode: 'assign',
      uids: [account('teacher-new').uid],
    }),
    'staff-change',
  );
  expect((await readAs(newToken, copy)).status).toBe(403);
  expect((await readAs(oldToken, copy)).status).toBe(403);
  const after = (await detail(bearer, classIds.teachers)).classroom;
  expect(after.consentEpoch).toBeGreaterThan(0);
  const freshPath = 'classes/' + classIds.teachers + '/sharedRecords/' + prefix + 'fresh-copy';
  seededPaths.add(freshPath);
  await db.doc(freshPath).set({
    ...record(account('student-a').uid, 'Explicit renewed synthetic consent'),
    recordId: prefix + 'student-a',
    teacherEpoch: after.consentEpoch,
  });
  expect((await readAs(newToken, freshPath)).status).toBe(200);
  await apply(
    bearer,
    await changeFor(bearer, classIds.teachers, {
      kind: 'membership',
      role: 'teacher',
      mode: 'remove',
      uids: [account('teacher-new').uid],
    }),
    'staff-change',
  );
  expect((await readAs(newToken, freshPath)).status).toBe(403);
  expect(
    (
      await db
        .doc('users/' + account('teacher-new').uid + '/enrollments/' + classIds.teachers)
        .get()
    ).data().status,
  ).toBe('inactive');
  expect((await db.doc(copy).get()).exists).toBe(true);
});

test('class deactivation blocks service membership access and preserves private records', async () => {
  const bearer = await token('admin'),
    student = await token('student-a');
  const current = (await detail(bearer, classIds.destination)).classroom;
  await apply(
    bearer,
    {
      kind: 'update',
      classId: classIds.destination,
      version: current.version,
      name: current.name,
      year: current.year,
      grade: current.grade,
      section: current.section,
      status: 'inactive',
    },
    'term-ended',
  );
  const privatePath =
    'privateRecords/' + account('student-a').uid + '/records/' + prefix + 'student-a';
  expect((await readAs(student, privatePath)).status).toBe(200);
  const assignment = await changeFor(bearer, classIds.destination, {
    kind: 'membership',
    role: 'student',
    mode: 'assign',
    uids: [account('student-disabled').uid],
  });
  expect(
    (await post(bearer, { action: 'preview', change: assignment, reason: 'class-setup' })).status,
  ).toBe(409);
  expect(
    (
      await post(bearer, {
        action: 'preview',
        change: { kind: 'delete', classId: classIds.destination },
        reason: 'term-ended',
      })
    ).status,
  ).toBe(400);
});

test('management history contains only administrative metadata and remains unavailable to browser queries', async () => {
  const bearer = await token('admin');
  const history = await post(bearer, { action: 'history', classId: classIds.destination });
  expect(history.status).toBe(200);
  expect(history.data.operations.length).toBeGreaterThan(0);
  expect(history.data.operations.some(operation => operation.status === 'completed')).toBe(true);
  for (const operation of history.data.operations) {
    expect(operation.actorUid).toBe(account('admin').uid);
    if (operation.status === 'rejected') expect(operation.code).toBe('CLASS_CHANGED');
    else expect(operation.status).toBe('completed');
    expect(operation).not.toHaveProperty('token');
    expect(operation).not.toHaveProperty('claims');
    expect(operation).not.toHaveProperty('body');
  }
  expect(JSON.stringify(history.data)).not.toContain(privateCanary);
  const direct = await readAs(bearer, 'classOperations');
  expect(direct.status).toBe(403);
  const candidates = await post(bearer, { action: 'candidates', query: prefix, role: 'teacher' });
  expect(candidates.status).toBe(200);
  expect(candidates.data.users.some(item => item.uid === account('teacher-new').uid)).toBe(true);
  expect(candidates.data.users.some(item => item.uid === account('teacher-invalid').uid)).toBe(
    false,
  );
  expect(JSON.stringify(candidates.data)).not.toContain(privateCanary);
});

test('an interrupted class commit retries atomically with the same request and blocks concurrent account changes', async () => {
  const bearer = await token('admin'),
    current = (await detail(bearer, classIds.ui)).classroom;
  const change = {
    kind: 'update',
    classId: current.id,
    version: current.version,
    name: current.name,
    year: current.year,
    grade: current.grade,
    section: current.section,
    status: current.status,
  };
  const body = {
    action: 'apply',
    change,
    reason: 'class-correction',
    review: await review(bearer, change),
    requestId: randomUUID(),
  };
  let calls = 0;
  const wrapped = new Proxy(db, {
    get(target, key) {
      if (key === 'runTransaction')
        return async callback => {
          if (++calls === 2) throw Error('Synthetic pre-commit transport failure');
          return target.runTransaction(callback);
        };
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const handler = createClassManagementHandler(
    firebaseClassManagementDependencies({ servicesFactory: () => ({ auth, db: wrapped }) }),
  );
  const failed = await handler(
    new Request(origin + endpoint, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + bearer,
      },
      body: JSON.stringify(body),
    }),
  );
  expect(failed.status).toBe(503);
  expect((await db.doc('classes/' + current.id).get()).data().version).toBe(current.version);
  expect((await db.doc('adminLocks/account-management').get()).data().id).toBe(body.requestId);
  const target = account('teacher-invalid').uid;
  const management = async data => {
    const response = await fetch(origin + '/.netlify/functions/account-management', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + bearer,
      },
      body: JSON.stringify(data),
    });
    return { status: response.status, data: await response.json() };
  };
  const roleRequest = { uid: target, change: { role: 'teacher' }, reason: 'staff-change' };
  const reviewed = await management({ action: 'preview', ...roleRequest });
  expect(reviewed.status).toBe(200);
  const blocked = await management({
    action: 'apply',
    ...roleRequest,
    review: reviewed.data.review,
    requestId: randomUUID(),
    confirmedUid: target,
  });
  expect(blocked.status).toBe(409);
  expect(blocked.data.code).toBe('ACCOUNT_CHANGE_BUSY');
  expect((await auth.getUser(target)).customClaims.role).toBe('student');
  const recovered = await post(bearer, { action: 'recover', operationId: body.requestId });
  expect(recovered.status).toBe(200);
  expect(recovered.data.operation.status).toBe('completed');
  expect((await db.doc('classes/' + current.id).get()).data().version).toBe(current.version + 1);
  expect((await db.doc('adminLocks/account-management').get()).exists).toBe(false);
  const duplicate = await post(bearer, body);
  expect(duplicate.data.operation.id).toBe(body.requestId);
  expect((await db.doc('classes/' + current.id).get()).data().version).toBe(current.version + 1);
});

async function login(page) {
  await page.route('https://**/*', route => route.abort('blockedbyclient'));
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: account('admin').email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await openAdminPage(page, 'classes');
  await expect(page.locator('#class-management-section')).toBeVisible();
  await expect(page.locator('#class-list-search-form button[type="submit"]')).toBeEnabled();
}

for (const width of [360, 768, 1440])
  test(
    'class edit confirmation supports keyboard and bounded layout at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await login(page);
      await page.locator('#class-list-query').fill(prefix + 'ui');
      await page.locator('#class-list-search-form').evaluate(form => form.requestSubmit());
      const select = page.locator(
        '[data-action="class-select"][data-class-id="' + classIds.ui + '"]',
      );
      await expect(select).toBeVisible();
      await select.click();
      await expect(page.locator('#class-detail')).toContainText(prefix + 'ui');
      await page.locator('[data-action="class-edit"]').click();
      const original = (await db.doc('classes/' + classIds.ui).get()).data().name;
      await page.locator('#class-editor-name').fill(prefix + 'ui-' + width);
      await page.locator('#class-change-reason').selectOption('class-correction');
      await page.locator('#class-editor-form').evaluate(form => form.requestSubmit());
      await expect(page.locator('#class-change-preview')).toBeVisible();
      expect((await db.doc('classes/' + classIds.ui).get()).data().name).toBe(original);
      const open = page.locator('#class-open-confirm');
      await open.focus();
      await page.keyboard.press('Enter');
      const dialog = page.locator('#class-change-confirm-dialog');
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      const bounds = await dialog.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(-1);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      expect((await db.doc('classes/' + classIds.ui).get()).data().name).toBe(original);
      if (width === 1440) {
        await open.click();
        await page.locator('#class-change-apply').click();
        await expect
          .poll(async () => (await db.doc('classes/' + classIds.ui).get()).data().name)
          .toBe(prefix + 'ui-' + width);
        await expect(dialog).not.toBeVisible();
      }
    },
  );
async function enterKoreanComposition(page, field, value, { interrupt = false } = {}) {
  await field.focus();
  await field.evaluate(node => {
    window.__classImeInput = node;
  });
  const cdp = await page.context().newCDPSession(page);
  for (const text of ['ㅎ', '하', '한', value])
    await cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  if (interrupt) {
    const response = page.waitForResponse(
      r => r.url().endsWith(endpoint) && r.request().postDataJSON()?.action === 'history',
    );
    await page.locator('#class-history-reload').evaluate(button => button.click());
    await response;
  }
  expect(
    await page.evaluate(
      () => window.__classImeInput.isConnected && window.__classImeInput === document.activeElement,
    ),
  ).toBe(true);
  await cdp.send('Input.insertText', { text: value });
  await expect(field).toHaveValue(value);
  await cdp.detach();
}

for (const width of [360, 768, 1440])
  test(
    'new class inline Korean IME registration and teacher assignment at ' + width + 'px',
    async ({ page, browser }) => {
      await page.setViewportSize({ width, height: 1000 });
      await login(page);
      await page.locator('#class-create').focus();
      await page.keyboard.press('Enter');
      const form = page.locator('#class-editor-form'),
        name = page.locator('#class-editor-name');
      await expect(form).toBeVisible();
      await expect(name).toBeFocused();
      expect(
        await form.evaluate(node =>
          Boolean(
            node.compareDocumentPosition(document.querySelector('#class-list-search-form')) &
            Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        ),
      ).toBe(true);
      await expect(page.locator('#class-change-reason')).toHaveValue('class-setup');
      const title = '신재생에너지 한글 학급 ' + width;
      await enterKoreanComposition(page, name, title, { interrupt: true });
      await page.locator('#class-editor-grade').selectOption({ label: '고등학교 1학년' });
      await expect(page.locator('#class-editor-grade')).toHaveValue('10');
      await enterKoreanComposition(page, page.locator('#class-editor-section'), '한글-' + width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await page.locator('#class-editor-preview').click();
      await expect(page.locator('#class-change-preview')).toBeVisible();
      expect(
        await page
          .locator('#class-change-preview')
          .evaluate(node =>
            Boolean(
              node.compareDocumentPosition(document.querySelector('#class-list-search-form')) &
              Node.DOCUMENT_POSITION_FOLLOWING,
            ),
          ),
      ).toBe(true);
      await name.fill(title + ' 수정');
      await expect(page.locator('#class-change-preview')).toHaveCount(0);
      await page.locator('#class-editor-preview').click();
      await expect(page.locator('#class-open-confirm')).toBeEnabled();
      await page.locator('#class-open-confirm').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#class-change-confirm-dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#class-change-confirm-dialog')).toHaveCount(0);
      await page.locator('#class-open-confirm').click();
      const pending = page.waitForResponse(
        r => r.url().endsWith(endpoint) && r.request().postDataJSON()?.action === 'apply',
      );
      await page.locator('#class-change-apply').click();
      const applied = await pending;
      expect(applied.status()).toBe(200);
      const data = await applied.json(),
        classId = data.operation.classId;
      generatedClasses.add(classId);
      await expect(page.locator('#class-detail')).toContainText(title + ' 수정');
      expect((await db.doc('classes/' + classId).get()).data().name).toBe(title + ' 수정');
      await expect(page.locator('#class-detail')).toContainText('고등학교 1학년');
      expect((await db.doc('classes/' + classId).get()).data().grade).toBe(10);
      if (width !== 1440) return;
      const context = await browser.newContext(),
        teacher = await context.newPage();
      try {
        await teacher.route('https://**/*', route => route.abort('blockedbyclient'));
        await teacher.goto('/#/login');
        await teacher.locator('#login-email').fill(account('teacher-new').email);
        await teacher.locator('#login-password').fill(process.env.MIND_COLOR_TEST_PASSWORD);
        await teacher.locator('#login-form button[type="submit"]').click();
        await expect(teacher.locator('#main-content')).toContainText('승인된 학급이 없어요');
        for (const [role, key] of [
          ['teacher', 'teacher-new'],
          ['student', 'teacher-invalid'],
        ]) {
          const who = account(key);
          await page.locator('[data-action="class-assign-' + role + '"]').click();
          await expect(page.locator('#class-candidate-role')).toHaveValue(role);
          await page.locator('#class-candidate-query').fill(who.email);
          await expect(page.locator('#class-candidate-search')).toBeEnabled();
          await page.locator('#class-candidate-search').click();
          await page.locator('[data-class-candidate="' + who.uid + '"]').check();
          await page.locator('#class-membership-preview').click();
          await expect(page.locator('#class-open-confirm')).toBeEnabled();
          await page.locator('#class-open-confirm').click();
          const saved = page.waitForResponse(
            r => r.url().endsWith(endpoint) && r.request().postDataJSON()?.action === 'apply',
          );
          await page.locator('#class-change-apply').click();
          expect((await saved).status()).toBe(200);
          await expect
            .poll(
              async () =>
                (await db.doc('users/' + who.uid + '/enrollments/' + classId).get()).data()?.status,
            )
            .toBe('active');
          await expect(page.locator('#class-roster')).toContainText(who.displayName);
          expect(
            (await db.doc('users/' + who.uid + '/enrollments/' + classId).get()).data().classId,
          ).toBe(classId);
          const directory = await fetch(origin + '/.netlify/functions/admin-directory', {
            method: 'POST',
            headers: {
              Origin: origin,
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + (await token('admin')),
            },
            body: JSON.stringify({ action: 'list', query: who.email, refresh: true }),
          });
          expect(directory.status).toBe(200);
          const row = (await directory.json()).users.find(user => user.uid === who.uid);
          expect(row.membershipStatus).toBe('verified');
          expect(row.classes.some(item => item.id === classId)).toBe(true);
        }
        await expect(teacher.locator('#class-selector')).toHaveValue(classId);
        await expect(
          teacher.locator(
            '#teacher-student-list tr[data-student-id="' + account('teacher-invalid').uid + '"]',
          ),
        ).toBeVisible();
        await teacher
          .locator(
            '[data-action="teacher-select-student"][data-student-id="' +
              account('teacher-invalid').uid +
              '"]',
          )
          .click();
        await expect(teacher.locator('#teacher-student-detail')).toContainText('공유 기록 없음');
        await expect(teacher.locator('#class-management-section')).toHaveCount(0);
      } finally {
        await context.close();
      }
    },
  );

// 2026-12-12: in production an administrator could not tell that an assignment worked. The
// preview and its confirm button appeared below the fold and refusals and the saved notice at
// the top of the long page, all off-screen. Each result must now be in sight, focused and not
// under the phone tab bar or the live Netlify badge (recreated here; it exists only in production).
async function addNetlifyBadge(page) {
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'nl-badge-frame';
    frame.title = 'Powered by Netlify';
    frame.setAttribute(
      'style',
      'position: fixed; bottom: 0px; right: 0px; border: 0px; margin: 0px; padding: 0px; background: none; ' +
        'z-index: 2147483645; width: 197px; height: 64px; clip-path: path("M 3 3 H 184 V 51 H 3 Z");',
    );
    document.body.append(frame);
  });
}
async function expectInSight(page, selector) {
  const target = page.locator(selector);
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(target).toBeFocused();
  expect(
    await target.evaluate(node => {
      const box = node.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + Math.min(box.width / 2, 40),
        box.y + box.height / 2,
      );
      return node === hit || node.contains(hit);
    }),
  ).toBe(true);
}
for (const width of [390, 1440])
  test(
    'assignment results stay in sight next to the assignment form at ' + width + 'px',
    async ({ page }) => {
      const classId = prefix + 'visible-' + width,
        now = Timestamp.now();
      generatedClasses.add(classId);
      await db.doc('classes/' + classId).set({
        name: prefix + 'visible-' + width,
        year: 2027,
        grade: 3,
        section: 'V' + width,
        status: 'active',
        version: 1,
        consentEpoch: 0,
        createdAt: now,
        updatedAt: now,
      });
      await page.setViewportSize({ width, height: 900 });
      await login(page);
      await addNetlifyBadge(page);
      await page.locator('#class-list-query').fill(prefix + 'visible-' + width);
      await page.locator('#class-list-search-form').evaluate(form => form.requestSubmit());
      await page.locator('[data-action="class-select"][data-class-id="' + classId + '"]').click();
      await expect(page.locator('#class-detail')).toBeVisible();
      const search = async (role, query) => {
        await page.locator('[data-action="class-assign-' + role + '"]').click();
        await page.locator('#class-candidate-query').fill(query);
        await page.locator('#class-candidate-search').click();
        await expect(page.locator('#class-candidate-search')).toBeEnabled();
      };
      // Pending or unknown accounts are not offered; the list says so instead of staying silent.
      await search('student', prefix + 'no-such-account');
      await expect(page.locator('.class-candidates')).toContainText(
        '조건에 맞는 승인된 학생 계정이 없어요',
      );
      // A refusal (the student already has a class) appears beside the button that was pressed.
      await search('student', account('student-a').email);
      await page.locator('[data-class-candidate="' + account('student-a').uid + '"]').check();
      await expect(page.locator('#class-candidate-' + account('student-a').uid)).toBeFocused();
      await page.locator('#class-membership-preview').click();
      await expect(page.locator('#class-change-error')).toContainText('학급 이동');
      await expectInSight(page, '#class-change-error');
      // A preview brings its confirm button into sight; applying shows the saved notice there.
      await search('teacher', account('teacher-old').email);
      await page.locator('[data-class-candidate="' + account('teacher-old').uid + '"]').check();
      await page.locator('#class-membership-preview').click();
      await expectInSight(page, '#class-open-confirm');
      await page.keyboard.press('Enter');
      await expect(page.locator('#class-change-confirm-dialog')).toBeVisible();
      const saved = page.waitForResponse(
        r => r.url().endsWith(endpoint) && r.request().postDataJSON()?.action === 'apply',
      );
      await page.locator('#class-change-apply').click();
      expect((await saved).status()).toBe(200);
      await expect(page.locator('#class-change-notice')).toContainText('배정 변경을 적용했습니다');
      await expectInSight(page, '#class-change-notice');
      await expect(page.locator('#class-roster')).toContainText(account('teacher-old').displayName);
      expect(
        (
          await db.doc('users/' + account('teacher-old').uid + '/enrollments/' + classId).get()
        ).data()?.status,
      ).toBe('active');
    },
  );

// Dedicated emulator fixtures make this independent of the earlier transfer and assignment tests.
test('mobile grade filters, transfer, closure and guarded deletion preserve the selected grades', async ({
  page,
}) => {
  test.setTimeout(90000);
  const admin = await token('admin'),
    learner = account('student-ui-move'),
    ids = new Map();
  const group = prefix + 'grade-ui-';
  for (const grade of [10, 11, 12]) {
    const result = await apply(
      admin,
      {
        kind: 'create',
        name: group + grade,
        year: 2029,
        grade,
        section: 'grade-ui',
      },
      'class-setup',
    );
    const id = result.data.operation.classId;
    generatedClasses.add(id);
    ids.set(grade, id);
  }
  const source = ids.get(10),
    destination = ids.get(11),
    empty = ids.get(12);
  await apply(
    admin,
    await changeFor(admin, source, {
      kind: 'membership',
      role: 'student',
      uids: [learner.uid],
      mode: 'assign',
    }),
    'class-setup',
  );
  await page.setViewportSize({ width: 360, height: 900 });
  await login(page);
  await addNetlifyBadge(page);
  await page.locator('#class-list-query').fill(group);
  const selectGrade = async grade => {
    const label = '고등학교 ' + (grade - 9) + '학년';
    await page.locator('#class-filter-grade').selectOption({ label });
    const row = page.locator(
      '[data-action="class-select"][data-class-id="' + ids.get(grade) + '"]',
    );
    await expect(row).toContainText(label);
    await expect(page.locator('[data-action="class-select"]')).toHaveCount(1);
    await row.click();
    await expect(page.locator('#class-detail')).toContainText(label);
    await expect(page.locator('#class-detail')).toContainText(group + grade);
  };
  const confirm = async (detail, notice) => {
    await expect(page.locator('#class-change-preview')).toContainText(detail);
    await expectInSight(page, '#class-open-confirm');
    await page.keyboard.press('Enter');
    await expect(page.locator('#class-change-confirm-dialog')).toContainText(detail);
    await page.locator('#class-change-apply').click();
    await expect(page.locator('#class-change-notice')).toContainText(notice);
    await expectInSight(page, '#class-change-notice');
  };
  await selectGrade(11);
  await page.locator('[data-action="class-assign-student"]').click();
  await expect(page.locator('#class-candidate-search')).toBeEnabled();
  await page.locator('#class-candidate-query').fill(learner.email);
  await page.locator('#class-candidate-search').click();
  await expect(page.locator('#class-candidate-' + learner.uid)).toBeVisible();
  await page.locator('#class-membership-mode').selectOption('move');
  await page.locator('#class-membership-source').selectOption(source);
  await page.locator('#class-change-reason').selectOption('student-transfer');
  await page.locator('#class-candidate-' + learner.uid).check();
  await page.locator('#class-membership-preview').click();
  await expect(page.locator('#class-change-preview')).toContainText('고등학교 1학년');
  await confirm('고등학교 2학년', '배정 변경을 적용했습니다');
  await expect(page.locator('#class-roster')).toContainText(learner.displayName);
  for (const [classId, status] of [
    [source, 'inactive'],
    [destination, 'active'],
  ]) {
    const [membership, enrollment] = await db.getAll(
      db.doc('classes/' + classId + '/members/' + learner.uid),
      db.doc('users/' + learner.uid + '/enrollments/' + classId),
    );
    for (const row of [membership, enrollment]) expect(row.data()?.status).toBe(status);
  }
  await selectGrade(10);
  await expect(page.locator('#class-delete-start')).toBeDisabled();
  await page.locator('#class-close').click();
  await expect(page.locator('#class-editor-grade')).toHaveValue('10');
  await expect(page.locator('#class-editor-status')).toHaveValue('inactive');
  await page.locator('#class-editor-preview').click();
  await confirm('운영 종료', '학급 변경 결과를 서버에서 확인했습니다');
  expect((await db.doc('classes/' + source).get()).data()).toMatchObject({
    grade: 10,
    status: 'inactive',
  });
  await selectGrade(12);
  await page.locator('#class-delete-start').click();
  await page.locator('#class-delete-reason').selectOption('created-by-mistake');
  await page.locator('#class-delete-name').fill(group + '11');
  await expect(page.locator('#class-delete-preview')).toBeDisabled();
  await page.locator('#class-delete-name').fill(group + '12');
  await page.locator('#class-delete-preview').click();
  await confirm('고등학교 3학년', '빈 학급을 삭제했습니다');
  expect((await db.doc('classes/' + empty).get()).exists).toBe(false);
  expect((await db.doc('classes/' + destination).get()).data()).toMatchObject({
    grade: 11,
    status: 'active',
  });
});
