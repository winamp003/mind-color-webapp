import { test, expect } from '@playwright/test';
import { openAdminPage } from './helpers/admin-pages.js';
import { addAdminBadge, expectVisibleAdminFocus } from './helpers/admin-action-focus.js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { verifyFirebaseToken } from '../../server/firebase-admin.mjs';
import { createAccountManagementHandler } from '../../server/account-management-core.mjs';
import { firebaseAccountManagementDependencies } from '../../server/account-management-firebase.mjs';
import { createApprovalHandler, userReview } from '../../server/user-approval-core.mjs';
import {
  approvalReference,
  firebaseApprovalDependencies,
} from '../../server/user-approval-firebase.mjs';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/account-management';
const prefix = 'account-mgmt-e2e-',
  classId = prefix + 'class',
  recordId = prefix + 'retained';
const accounts = [
  ['admin-a', 'admin'],
  ['admin-b', 'admin'],
  ['role', 'student'],
  ['security', 'student'],
  ['assigned', 'student'],
  ['consent', 'student'],
  ['ui', 'teacher'],
  ['live', 'student'],
  ['recovery', 'student'],
].map(([key, role]) => ({
  key,
  uid: prefix + key,
  email: prefix + key + '@example.test',
  displayName: '계정 관리 가상 ' + key,
  claims: { role, fixturePermission: 'preserve' },
}));
const user = key => accounts.find(account => account.key === key);
const seededPaths = [];
let app, auth, db;
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit local demo emulator runner required.');
  app = initializeApp({ projectId: project }, 'account-management-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const account of accounts) {
    try {
      await auth.deleteUser(account.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid: account.uid,
      email: account.email,
      displayName: account.displayName,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(account.uid, account.claims);
    await db.doc('accountAccess/' + account.uid).delete();
  }
  const now = Timestamp.now(),
    batch = db.batch();
  const seed = (path, value) => {
    seededPaths.push(path);
    batch.set(db.doc(path), value);
  };
  for (const account of accounts)
    seed('users/' + account.uid, {
      displayName: account.displayName,
      createdAt: now,
      updatedAt: now,
    });
  seed('classes/' + classId, { name: '계정 관리 보존 검증 학급', createdAt: now, updatedAt: now });
  seed('classes/' + classId + '/activities/retention', {
    title: '가상 보존 활동',
    createdAt: now,
    updatedAt: now,
  });
  for (const key of ['assigned', 'consent']) {
    const account = user(key),
      status = key === 'assigned' ? 'active' : 'inactive';
    seed('users/' + account.uid + '/enrollments/' + classId, {
      classId,
      className: '계정 관리 보존 검증 학급',
      role: 'student',
      status,
    });
    seed('classes/' + classId + '/members/' + account.uid, {
      role: 'student',
      status,
      displayName: account.displayName,
      createdAt: now,
      updatedAt: now,
    });
  }
  for (const key of ['role', 'security', 'assigned', 'consent', 'live']) {
    const uid = user(key).uid,
      value = {
        authorUid: uid,
        title: '계정 변경 뒤에도 보존할 가상 기록',
        body: '실제 학생 데이터가 아닌 보존 회귀 자료입니다.',
        color: '#A8BFCF',
        colorName: '안개 파랑',
        emotions: ['편안해요'],
        date: '2026-12-03',
        createdAt: now,
        updatedAt: now,
      };
    seed('privateRecords/' + uid + '/records/' + recordId, value);
    if (key === 'role' || key === 'security') {
      seed('classes/' + classId + '/activities/retention/submissions/' + uid, {
        ...value,
        recordId,
        active: false,
      });
      seed('classes/' + classId + '/feedback/submission_retention_' + uid, {
        authorUid: prefix + 'ui',
        studentUid: uid,
        targetType: 'submission',
        recordId: uid,
        activityId: 'retention',
        text: '보존 검증용 가상 교사 피드백',
        createdAt: now,
        updatedAt: now,
      });
    }
    if (key === 'consent')
      seed('classes/' + classId + '/sharedRecords/' + recordId, { ...value, recordId });
  }
  await batch.commit();
});
test.afterAll(async () => {
  if (db) {
    const operations = await db
      .collection('accountOperations')
      .where(
        'uid',
        'in',
        accounts.map(account => account.uid),
      )
      .get();
    const ids = new Set(operations.docs.map(document => document.id)),
      lock = await db.doc('adminLocks/account-management').get(),
      batch = db.batch();
    if (ids.has(lock.data()?.id)) batch.delete(lock.ref);
    for (const document of operations.docs) batch.delete(document.ref);
    for (const path of seededPaths) batch.delete(db.doc(path));
    for (const account of accounts) batch.delete(db.doc('accountAccess/' + account.uid));
    await batch.commit();
  }
  if (auth)
    for (const account of accounts)
      try {
        await auth.deleteUser(account.uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
  if (app) await deleteApp(app);
});
async function token(key) {
  const account = user(key),
    response = await fetch(
      'http://' +
        process.env.FIREBASE_AUTH_EMULATOR_HOST +
        '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: account.email,
          password: process.env.MIND_COLOR_TEST_PASSWORD,
          returnSecureToken: true,
        }),
      },
    );
  const data = await response.json();
  if (!response.ok || typeof data.idToken !== 'string')
    throw Error('Synthetic account-management sign-in failed.');
  return data.idToken;
}
async function freshToken(key) {
  const account = user(key),
    [gate, record] = await Promise.all([
      db.doc('accountAccess/' + account.uid).get(),
      auth.getUser(account.uid),
    ]);
  const cutoff = Math.max(
    gate.data()?.minAuthTime || 0,
    Math.floor(Date.parse(record.tokensValidAfterTime || '1970-01-01') / 1000),
  );
  const delay = (cutoff + 1) * 1000 - Date.now() + 20;
  if (delay > 3000) throw Error('Synthetic login cutoff is unexpectedly distant.');
  if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
  return token(key);
}
async function post(bearer, body, path = endpoint) {
  const response = await fetch(origin + path, {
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
async function preview(bearer, key, change, reason = 'role-correction') {
  return post(bearer, { action: 'preview', uid: user(key).uid, change, reason });
}
async function apply(bearer, key, change, reason = 'role-correction') {
  const reviewed = await preview(bearer, key, change, reason);
  expect(reviewed.status).toBe(200);
  expect(reviewed.data.review).toMatch(/^[a-f0-9]{64}$/);
  const body = {
    action: 'apply',
    uid: user(key).uid,
    change,
    reason,
    review: reviewed.data.review,
    requestId: randomUUID(),
    confirmedUid: user(key).uid,
  };
  const result = await post(bearer, body);
  expect(result.status).toBe(200);
  expect(result.data.operation.status).toBe('completed');
  return { ...result, body };
}
async function readPrivate(bearer, key) {
  const url =
    'http://' +
    process.env.FIRESTORE_EMULATOR_HOST +
    '/v1/projects/' +
    project +
    '/databases/(default)/documents/privateRecords/' +
    user(key).uid +
    '/records/' +
    recordId;
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + bearer } });
  return response.status;
}
async function retained(key) {
  const paths = [
    'privateRecords/' + user(key).uid + '/records/' + recordId,
    'classes/' + classId + '/activities/retention/submissions/' + user(key).uid,
    'classes/' + classId + '/feedback/submission_retention_' + user(key).uid,
  ];
  return Promise.all(paths.map(async path => ({ path, data: (await db.doc(path).get()).data() })));
}
async function login(page, key = 'admin-a') {
  await page.route('https://**/*', route => route.abort('blockedbyclient'));
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: user(key).email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  const role = user(key).claims.role;
  await expect(page.locator('.account-role')).toHaveText(
    role === 'admin' ? '운영자' : role === 'student' ? '학생' : '교사',
  );
  if (role === 'admin') {
    await openAdminPage(page, 'users');
    await expect(page.locator('#admin-directory-search-submit')).toBeEnabled();
  }
}
async function findUser(page, key) {
  await expect(page.locator('#admin-directory-search-submit')).toBeEnabled();
  await page.locator('#admin-directory-search').fill(user(key).email);
  const response = page.waitForResponse(
    result => result.url().endsWith('/admin-directory') && result.request().method() === 'POST',
  );
  await page.locator('#admin-directory-search-form').evaluate(form => form.requestSubmit());
  await response;
  const row = page.locator('[data-directory-user="' + user(key).uid + '"]');
  await expect(row).toBeVisible();
  await row.locator('[data-action="account-management-open"]').click();
  await expect(page.locator('#account-change-target')).toContainText(user(key).uid);
}

test('actual role changes preserve other claims and records, fence old tokens and retain auditable results', async () => {
  const admin = await token('admin-a'),
    old = await token('role'),
    before = await retained('role');
  expect(await readPrivate(old, 'role')).toBe(200);
  const first = await apply(admin, 'role', { role: 'teacher' });
  const account = await auth.getUser(user('role').uid),
    gate = await db.doc('accountAccess/' + user('role').uid).get();
  expect(account.customClaims).toMatchObject({
    role: 'teacher',
    fixturePermission: 'preserve',
    accessVersion: first.data.operation.id,
  });
  expect(gate.data()).toMatchObject({
    blocked: false,
    version: first.data.operation.id,
    role: 'teacher',
  });
  expect(await readPrivate(old, 'role')).toBe(403);
  let allowed = true;
  try {
    await verifyFirebaseToken(old);
  } catch {
    allowed = false;
  }
  expect(allowed).toBe(false);
  expect([401, 403]).toContain(
    (await post(old, { recordId }, '/.netlify/functions/record-delete')).status,
  );
  expect(await retained('role')).toEqual(before);
  const duplicate = await post(admin, first.body);
  expect(duplicate.status).toBe(200);
  expect(duplicate.data.operation.id).toBe(first.data.operation.id);
  expect((await db.doc('accountAccess/' + user('role').uid).get()).data().version).toBe(
    first.data.operation.id,
  );
  await apply(admin, 'role', { role: 'admin' });
  expect((await auth.getUser(user('role').uid)).customClaims.role).toBe('admin');
  await apply(admin, 'role', { role: null });
  expect(Object.hasOwn((await auth.getUser(user('role').uid)).customClaims, 'role')).toBe(false);
  await apply(admin, 'role', { role: 'student' });
  const fresh = await freshToken('role');
  expect(await readPrivate(fresh, 'role')).toBe(200);
  expect((await verifyFirebaseToken(fresh)).role).toBe('student');
  expect(await retained('role')).toEqual(before);
  const history = await post(admin, { action: 'history' });
  expect(history.status).toBe(200);
  const own = history.data.operations.filter(operation => operation.uid === user('role').uid);
  expect(own).toHaveLength(4);
  for (const operation of own) {
    expect(operation.status).toBe('completed');
    expect(operation.actorUid).toBe(user('admin-a').uid);
    expect(JSON.stringify(operation)).not.toContain('실제 학생 데이터');
    expect(operation).not.toHaveProperty('claims');
  }
  expect((await post(await freshToken('role'), { action: 'history' })).status).toBe(403);
});

test('disable and reactivation keep records and require a new login without reviving the old token', async () => {
  const admin = await token('admin-a'),
    old = await token('security'),
    before = await retained('security');
  await apply(admin, 'security', { disabled: true }, 'account-security');
  expect((await auth.getUser(user('security').uid)).disabled).toBe(true);
  expect((await db.doc('accountAccess/' + user('security').uid).get()).data().blocked).toBe(true);
  expect(await readPrivate(old, 'security')).toBe(403);
  expect(await retained('security')).toEqual(before);
  await expect(token('security')).rejects.toThrow('Synthetic account-management sign-in failed.');
  await apply(admin, 'security', { disabled: false }, 'account-restored');
  expect((await auth.getUser(user('security').uid)).disabled).toBe(false);
  expect(await readPrivate(old, 'security')).toBe(403);
  const fresh = await freshToken('security');
  expect(await readPrivate(fresh, 'security')).toBe(200);
  expect(await retained('security')).toEqual(before);
  const direct = await fetch(
    'http://' +
      process.env.FIRESTORE_EMULATOR_HOST +
      '/v1/projects/' +
      project +
      '/databases/(default)/documents/accountOperations',
    { headers: { Authorization: 'Bearer ' + fresh } },
  );
  expect(direct.status).toBe(403);
});

test('self changes, active assignments, active consent and a forged review are rejected without writes', async () => {
  const admin = await token('admin-a');
  expect((await post(null, { action: 'history' })).status).toBe(401);
  expect((await post(await freshToken('security'), { action: 'history' })).status).toBe(403);
  expect(
    (await preview(await token('ui'), 'security', { disabled: true }, 'account-security')).status,
  ).toBe(403);
  for (const change of [{ role: 'student' }, { disabled: true }, { disabled: false }]) {
    const denied = await preview(admin, 'admin-a', change);
    expect(denied.status).toBe(409);
    expect(denied.data.code).toBe('SELF_MANAGEMENT_FORBIDDEN');
  }
  const enrollment = await db
      .doc('users/' + user('assigned').uid + '/enrollments/' + classId)
      .get(),
    membership = await db.doc('classes/' + classId + '/members/' + user('assigned').uid).get();
  const assigned = await preview(admin, 'assigned', { role: 'teacher' });
  expect(assigned.status).toBe(409);
  expect(assigned.data.code).toBe('CLASS_CONFLICT');
  const consent = await preview(admin, 'consent', { role: 'teacher' });
  expect(consent.status).toBe(409);
  expect(consent.data.code).toBe('CONSENT_WITHDRAWAL_REQUIRED');
  expect((await db.doc(enrollment.ref.path).get()).data()).toEqual(enrollment.data());
  expect((await db.doc(membership.ref.path).get()).data()).toEqual(membership.data());
  const reviewed = await preview(admin, 'ui', { role: 'student' });
  expect(reviewed.status).toBe(200);
  const forged = await post(admin, {
    action: 'apply',
    uid: user('ui').uid,
    change: { role: 'admin' },
    reason: 'role-correction',
    review: reviewed.data.review,
    requestId: randomUUID(),
    confirmedUid: user('ui').uid,
  });
  expect(forged.status).toBe(409);
  expect((await auth.getUser(user('ui').uid)).customClaims).toEqual(user('ui').claims);
  expect((await db.doc('accountAccess/' + user('ui').uid).get()).exists).toBe(false);
});

test('opposite administrator demotions allow one verified actor and preserve an active administrator', async () => {
  const [a, b] = await Promise.all([token('admin-a'), token('admin-b')]),
    change = { role: 'student' },
    reason = 'staff-change';
  const [pa, pb] = await Promise.all([
    preview(a, 'admin-b', change, reason),
    preview(b, 'admin-a', change, reason),
  ]);
  expect(pa.status).toBe(200);
  expect(pb.status).toBe(200);
  const body = (key, review) => ({
    action: 'apply',
    uid: user(key).uid,
    change,
    reason,
    review,
    requestId: randomUUID(),
    confirmedUid: user(key).uid,
  });
  try {
    const results = await Promise.all([
      post(a, body('admin-b', pa.data.review)),
      post(b, body('admin-a', pb.data.review)),
    ]);
    const completed = results.filter(
      result => result.status === 200 && result.data.operation.status === 'completed',
    );
    expect(completed).toHaveLength(1);
    for (const result of results.filter(result => !completed.includes(result)))
      expect([401, 403, 409]).toContain(result.status);
    const roles = await Promise.all(
      ['admin-a', 'admin-b'].map(
        async key => (await auth.getUser(user(key).uid)).customClaims.role,
      ),
    );
    expect(roles.filter(role => role === 'admin')).toHaveLength(1);
    expect(roles.filter(role => role === 'student')).toHaveLength(1);
  } finally {
    // Restore only this test's two synthetic actors; never touch seeded app admins.
    for (const key of ['admin-a', 'admin-b']) {
      await auth.setCustomUserClaims(user(key).uid, user(key).claims);
      await db.doc('accountAccess/' + user(key).uid).delete();
    }
  }
});

test('legacy approval and revocation of its acting administrator cannot cross authorization', async () => {
  const [manager, actor] = await Promise.all([token('admin-a'), token('admin-b')]);
  const actorUid = user('admin-b').uid,
    change = { disabled: true },
    reason = 'account-security';
  const real = firebaseApprovalDependencies();
  const firstUid = prefix + 'legacy-first',
    secondUid = prefix + 'legacy-second';
  async function startApproval(uid, override) {
    const email = uid + '@example.test';
    const target = await auth.createUser({ uid, email, emailVerified: true });
    const handler = createApprovalHandler({ ...real, ...override });
    return {
      response: handler(
        new Request(origin + '/.netlify/functions/admin-users', {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + actor,
          },
          body: JSON.stringify({
            action: 'approve',
            uid,
            confirmedUid: uid,
            email,
            role: 'student',
            review: userReview(target),
          }),
        }),
      ),
    };
  }
  const waitForStage = (stage, response) =>
    Promise.race([
      stage,
      response.then(() => {
        throw Error('Approval exited before the fixture checkpoint.');
      }),
    ]);
  const disableActor = async () => {
    const reviewed = await preview(manager, 'admin-b', change, reason);
    expect(reviewed.status).toBe(200);
    return post(manager, {
      action: 'apply',
      uid: actorUid,
      confirmedUid: actorUid,
      change,
      reason,
      review: reviewed.data.review,
      requestId: randomUUID(),
    });
  };
  const claimStarted = Promise.withResolvers(),
    releaseClaim = Promise.withResolvers();
  const reserveStarted = Promise.withResolvers(),
    releaseReserve = Promise.withResolvers();
  let first, second;
  try {
    ({ response: first } = await startApproval(firstUid, {
      setClaims: async (...args) => {
        claimStarted.resolve();
        await releaseClaim.promise;
        return real.setClaims(...args);
      },
    }));
    await waitForStage(claimStarted.promise, first);
    const blocked = await disableActor();
    expect(blocked.status).toBe(409);
    expect(blocked.data.code).toBe('APPROVAL_IN_PROGRESS');
    expect((await db.doc('accountAccess/' + actorUid).get()).exists).toBe(false);
    releaseClaim.resolve();
    expect((await first).status).toBe(200);
    expect((await auth.getUser(firstUid)).customClaims.role).toBe('student');

    ({ response: second } = await startApproval(secondUid, {
      reserveApproval: async (...args) => {
        reserveStarted.resolve();
        await releaseReserve.promise;
        return real.reserveApproval(...args);
      },
    }));
    await waitForStage(reserveStarted.promise, second);
    const changed = await disableActor();
    expect(changed.status).toBe(200);
    expect(changed.data.operation.status).toBe('completed');
    releaseReserve.resolve();
    const denied = await second;
    expect(denied.status).toBe(401);
    expect((await denied.json()).code).toBe('AUTH_REQUIRED');
    expect((await auth.getUser(secondUid)).customClaims?.role).toBeUndefined();
    expect((await approvalReference(db, secondUid).get()).exists).toBe(false);
  } finally {
    releaseClaim.resolve();
    releaseReserve.resolve();
    await Promise.allSettled([first, second]);
    await auth.updateUser(actorUid, { disabled: false });
    await auth.setCustomUserClaims(actorUid, user('admin-b').claims);
    await db.doc('accountAccess/' + actorUid).delete();
    for (const uid of [firstUid, secondUid]) {
      await approvalReference(db, uid).delete();
      try {
        await auth.deleteUser(uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
    }
  }
});

test('an open student session clears its private view when the administrator disables the account', async ({
  page,
}) => {
  await login(page, 'live');
  await page.goto('/#/student/record/' + recordId);
  await expect(page.locator('main')).toContainText('계정 변경 뒤에도 보존할 가상 기록');
  const original = await retained('live');
  const admin = await token('admin-a');
  await apply(admin, 'live', { disabled: true }, 'account-security');
  await expect(page.locator('.account-role')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('계정 변경 뒤에도 보존할 가상 기록');
  expect(await retained('live')).toEqual(original);
});

test('a committed Auth change can complete its Firestore audit and gate after a failed final write', async () => {
  const admin = await token('admin-a'),
    old = await token('recovery'),
    uid = user('recovery').uid;
  const real = firebaseAccountManagementDependencies();
  let failFinish = true,
    claimsWrites = 0,
    revokeWrites = 0;
  const handler = createAccountManagementHandler({
    ...real,
    setClaims: async (...args) => {
      claimsWrites++;
      return real.setClaims(...args);
    },
    revokeTokens: async (...args) => {
      revokeWrites++;
      return real.revokeTokens(...args);
    },
    finish: async (...args) => {
      if (failFinish) {
        failFinish = false;
        throw Error('Synthetic Firestore final transaction failure.');
      }
      return real.finish(...args);
    },
  });
  const send = async body => {
    const response = await handler(
      new Request(origin + endpoint, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + admin,
        },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, data: await response.json() };
  };
  const request = { uid, change: { role: 'teacher' }, reason: 'staff-change' };
  const reviewed = await send({ action: 'preview', ...request });
  expect(reviewed.status).toBe(200);
  const requestId = randomUUID();
  const failure = await send({
    action: 'apply',
    ...request,
    review: reviewed.data.review,
    requestId,
    confirmedUid: uid,
  });
  expect(failure.status).toBe(503);
  expect(failure.data.operationId).toBe(requestId);
  expect((await auth.getUser(uid)).customClaims.role).toBe('teacher');
  expect((await db.doc('accountAccess/' + uid).get()).data().blocked).toBe(true);
  await expect(verifyFirebaseToken(old)).rejects.toThrow();
  const fixed = await send({ action: 'recover', operationId: requestId });
  expect(fixed.status).toBe(200);
  expect(fixed.data.operation.status).toBe('completed');
  expect((await db.doc('adminLocks/account-management').get()).exists).toBe(false);
  expect((await db.doc('accountAccess/' + uid).get()).data()).toMatchObject({
    blocked: false,
    version: requestId,
    role: 'teacher',
  });
  expect(claimsWrites).toBe(1);
  expect(revokeWrites).toBe(1);
});

test('the existing administrator UI previews, cancels and explicitly confirms one account change', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await login(page);
  await addAdminBadge(page);
  await findUser(page, 'ui');
  await expectVisibleAdminFocus(page, '#account-change-type');
  await page.locator('#account-change-type').selectOption('role');
  await page.locator('#account-next-role').selectOption('student');
  await page.locator('#account-change-reason').selectOption('role-correction');
  await page.locator('#account-change-preview-form').evaluate(form => form.requestSubmit());
  await expect(page.locator('#account-change-preview')).toBeVisible();
  expect((await auth.getUser(user('ui').uid)).customClaims.role).toBe('teacher');
  await page.locator('[data-action="account-open-confirm"]').click();
  await expect(page.locator('#account-change-confirm-dialog')).toBeVisible();
  await page.locator('[data-action="account-cancel-confirm"]').click();
  await expect(page.locator('#account-change-confirm-dialog')).not.toBeVisible();
  expect((await auth.getUser(user('ui').uid)).customClaims.role).toBe('teacher');
  await page.locator('[data-action="account-open-confirm"]').click();
  await page.locator('#account-change-apply').click();
  await expect
    .poll(async () => (await auth.getUser(user('ui').uid)).customClaims.role)
    .toBe('student');
  await expect(page.locator('#account-change-confirm-dialog')).not.toBeVisible();
  await expect(page.locator('#admin-directory-search-submit')).toBeEnabled();
  await expectVisibleAdminFocus(page, '#account-change-notice');
  await expect(page.locator('#account-change-result')).toContainText('완료');
  await page.locator('[data-action="account-history-reload"]').click();
  await expectVisibleAdminFocus(page, '#account-history-title');
  await expect(page.locator('#account-history-section')).toContainText(user('ui').uid);
  expect((await auth.getUser(user('ui').uid)).customClaims.fixturePermission).toBe('preserve');
});

for (const width of [360, 768, 1440])
  test(
    'account-management confirmation supports keyboard and bounded layout at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await login(page);
      await addAdminBadge(page);
      await findUser(page, 'ui');
      await expectVisibleAdminFocus(page, '#account-change-type');
      await page.locator('#account-change-type').selectOption('disabled');
      // The synthetic account is already active. A no-op must bring the server refusal into view.
      await page.locator('#account-next-disabled').selectOption('enabled');
      await page.locator('#account-change-reason').selectOption('access-review');
      await page.locator('#account-change-preview-submit').press('Enter');
      await expectVisibleAdminFocus(page, '#account-change-error');
      await expect(page.locator('#account-change-error')).toContainText('현재 상태와 같은 변경');
      await expect(page.locator('#account-change-preview')).toHaveCount(0);
      await page.locator('#account-next-disabled').selectOption('disabled');
      await page.locator('#account-change-reason').selectOption('access-review');
      await page.locator('#account-change-preview-form').evaluate(form => form.requestSubmit());
      await expect(page.locator('#account-change-preview')).toBeVisible();
      const open = page.locator('[data-action="account-open-confirm"]');
      await expectVisibleAdminFocus(page, '#account-open-confirm');
      await open.focus();
      await page.keyboard.press('Enter');
      const dialog = page.locator('#account-change-confirm-dialog');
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
      await expectVisibleAdminFocus(page, '#account-open-confirm');
      expect((await auth.getUser(user('ui').uid)).disabled).toBe(false);
    },
  );

test('관리자 화면에서 가상 학생의 이용 중지와 복구를 확인하고 기존 기록을 보존한다', async ({
  page,
}) => {
  test.setTimeout(60000);
  const key = 'security',
    uid = user(key).uid;
  const before = await retained(key);
  await page.setViewportSize({ width: 360, height: 920 });
  await login(page);
  await addAdminBadge(page);
  for (const disabled of [true, false]) {
    await findUser(page, key);
    await expectVisibleAdminFocus(page, '#account-change-type');
    await page.locator('#account-change-type').selectOption('disabled');
    await page.locator('#account-next-disabled').selectOption(disabled ? 'disabled' : 'enabled');
    await page.locator('#account-change-reason').selectOption('access-review');
    await page.locator('#account-change-preview-submit').press('Enter');
    await expectVisibleAdminFocus(page, '#account-open-confirm');
    expect((await auth.getUser(uid)).disabled).toBe(!disabled);
    await page.keyboard.press('Enter');
    await expect(page.locator('#account-change-confirm-dialog')).toBeVisible();
    await page.locator('#account-change-apply').click();
    await expectVisibleAdminFocus(page, '#account-change-notice');
    await expect(page.locator('#account-change-result')).toContainText('완료');
    expect((await auth.getUser(uid)).disabled).toBe(disabled);
    expect((await db.doc('accountAccess/' + uid).get()).data().blocked).toBe(disabled);
    expect(await retained(key)).toEqual(before);
    const row = page.locator('[data-directory-user="' + uid + '"]');
    await expect(row.locator('.tag').last()).toHaveText(disabled ? '비활성' : '활성');
  }
  await page.locator('[data-action="account-history-reload"]').click();
  await expectVisibleAdminFocus(page, '#account-history-title');
  await expect(page.locator('#account-history-section')).toContainText(uid);
});
