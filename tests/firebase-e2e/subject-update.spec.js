// 교사 수업 학급 더하기·빼기 (가입·승인 개편 v2, 4단계) on loopback emulators: a teacher asks for
// a subject-update; nothing changes before an administrator approves it; the approval writes the
// subject duties, the deduplicated subjectClassIds, the version and one history entry in one
// transaction. A class two subjects share stays when one subject drops it; a class the last
// subject drops loses subject access (staff-access, group worksheets). Homeroom and counselling
// stay. A duty saved by an administrator after the request is never overwritten. Synthetic only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { schoolYearOf } from '../../src/school-roster.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/class-requests';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'subject-update-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const year = schoolYearOf();
const email = uid => uid + '@example.test';
const reason = '가상 수업 학급 확인';
let prefix, admin, teacher, users, rooms;

async function account(uid, displayName, claims) {
  await auth.createUser({
    uid,
    email: email(uid),
    displayName,
    password: process.env.MIND_COLOR_TEST_PASSWORD,
    emailVerified: true,
  });
  await auth.setCustomUserClaims(uid, claims);
  users.push(uid);
  return uid;
}
// A fresh sign-in of a synthetic account (Auth emulator REST): its own ID token, never printed.
async function signIn(uid) {
  const response = await fetch(
    'http://' +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email(uid),
        password: process.env.MIND_COLOR_TEST_PASSWORD,
        returnSecureToken: true,
      }),
    },
  );
  const data = await response.json();
  if (!response.ok || typeof data.idToken !== 'string') throw Error('Synthetic sign-in failed.');
  return data.idToken;
}
async function post(bearer, body, path = endpoint) {
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + bearer,
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
const codeOf = result => ({ status: result.status, code: result.data.code });
// What the staff servers answer for this teacher's subject access to a class, read again per call.
async function subjectAccess(bearer, classId) {
  const mood = await post(
    bearer,
    { action: 'subject-mood', classId, days: 7 },
    '/.netlify/functions/staff-access',
  );
  return mood.status === 200 ? 'open' : mood.data.code;
}
async function cohortRooms(bearer) {
  const answer = await post(
    bearer,
    { action: 'cohort-rooms' },
    '/.netlify/functions/learning-worksheets',
  );
  expect(answer.status).toBe(200);
  return answer.data.rooms
    .filter(room => room.duties.includes('subject'))
    .map(room => room.id)
    .sort();
}
const duty = async uid => (await db.doc('staffAssignments/' + uid).get()).data();
async function setDuty(uid, subjects, extra = {}) {
  await db.doc('staffAssignments/' + uid).set({
    uid,
    subjects,
    subjectClassIds: [...new Set(subjects.flatMap(item => item.classIds))].sort(),
    counselor: false,
    tempAdmin: null,
    version: 1,
    updatedAt: Date.now(),
    updatedBy: 'fixture',
    ...extra,
  });
}
// The teacher's homeroom: an active teacher membership with its enrollment mirror.
async function homeroom(uid, classId) {
  const now = Date.now();
  await db.doc('classes/' + classId + '/members/' + uid).set({
    role: 'teacher',
    status: 'active',
    displayName: '가상 담임',
    updatedAt: now,
  });
  await db.doc('users/' + uid + '/enrollments/' + classId).set({
    classId,
    className: '가상 담임 반',
    role: 'teacher',
    status: 'active',
    updatedAt: now,
  });
}
async function submit(bearer, changes, baseVersion = 1) {
  return post(bearer, { action: 'submit', kind: 'subject-update', changes, baseVersion });
}
async function openRequest(uid) {
  const rows = await db
    .collection('classRequests')
    .where('uid', '==', uid)
    .where('status', '==', 'pending')
    .get();
  expect(rows.size).toBe(1);
  return rows.docs[0].data();
}
async function preview(bearer, id) {
  const answer = await post(bearer, { action: 'preview', id });
  return answer;
}
async function approve(bearer, id, extras = {}) {
  const shown = await preview(bearer, id);
  expect(shown.status).toBe(200);
  const approved = await post(bearer, {
    action: 'approve',
    id,
    review: shown.data.review,
    reason,
    ...extras,
  });
  return { plan: shown.data.plan, approved };
}
async function login(page, uid, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: email(uid), password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
}
const answered = (page, action) =>
  page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.action === action,
  );
const button = (scope, action) => scope.locator('[data-request-action="' + action + '"]');
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// This test's waiting requests, found by the prefix in the teacher's email, as full cards.
async function adminList(page) {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  await query.fill(prefix);
  const loaded = answered(page, 'list');
  await query.press('Enter');
  expect((await loaded).status()).toBe(200);
  const tab = page.locator('#class-request-tab-pending');
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  const full = page.locator('#class-request-view-full');
  if ((await full.getAttribute('aria-pressed')) !== 'true') await full.press('Enter');
  await expect(full).toHaveAttribute('aria-pressed', 'true');
}
async function history(operationId) {
  return (await db.doc('staffChanges/' + operationId).get()).data();
}

test.beforeEach(async () => {
  prefix = 'subj-' + randomUUID().slice(0, 8);
  users = [];
  admin = await account(prefix + '-admin', '가상 관리자', { role: 'admin' });
  teacher = await account(prefix + '-teacher', '가상 교과 선생님', { role: 'teacher' });
  rooms = {};
  for (const [key, section] of [
    ['a', '03'],
    ['b', '05'],
    ['c', '07'],
    ['d', '09'],
    ['h', '11'],
  ]) {
    rooms[key] = prefix + '-' + key;
    await db.doc('classes/' + rooms[key]).set({
      name: '가상 1학년 ' + section + '반',
      grade: 10,
      section,
      year,
      status: 'active',
      version: 1,
      consentEpoch: 0,
    });
  }
});
test.afterEach(async () => {
  const batch = db.batch();
  for (const [collection, field, values] of [
    ['classRequests', 'uid', users],
    ['staffChanges', 'targetUid', users],
    ['staffAccessLogs', 'actorUid', users],
    ['learningCohortLogs', 'actorUid', users],
  ])
    for (const value of values) {
      const rows = await db.collection(collection).where(field, '==', value).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
  for (const uid of users) {
    batch.delete(db.doc('staffAssignments/' + uid));
    batch.delete(db.doc('accountAccess/' + uid));
    batch.delete(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(uid))));
  }
  const lock = await db.doc('adminLocks/account-management').get();
  if (lock.data()?.id?.startsWith?.(prefix)) batch.delete(lock.ref);
  await batch.commit();
  for (const id of Object.values(rooms)) await db.recursiveDelete(db.doc('classes/' + id));
  for (const uid of users) await db.recursiveDelete(db.doc('users/' + uid));
  await Promise.all(users.map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

// 두 과목이 같은 반: 과학 drops class A, 수학 still teaches it, so subject access to A stays.
// Nothing changes before the approval; homeroom and counselling never change.
test('a class two subjects share stays after one subject drops it; nothing changes before approval', async () => {
  test.setTimeout(120000);
  await homeroom(teacher, rooms.h);
  await setDuty(
    teacher,
    [
      { subject: '가상 수학', classIds: [rooms.a, rooms.b] },
      { subject: '가상 과학', classIds: [rooms.a] },
    ],
    { counselor: true },
  );
  const teacherToken = await signIn(teacher),
    adminToken = await signIn(admin);

  // The teacher's own view of the duties.
  const state = await post(teacherToken, { action: 'subject-state' });
  expect(state.status).toBe(200);
  expect(state.data.version).toBe(1);
  expect(state.data.subjects).toEqual([
    { subject: '가상 과학', classIds: [rooms.a] },
    { subject: '가상 수학', classIds: [rooms.a, rooms.b].sort() },
  ]);
  expect(state.data.classes.map(room => room.id)).toEqual(
    expect.arrayContaining(Object.values(rooms)),
  );
  expect(state.data.open).toBeNull();

  const sent = await submit(teacherToken, [{ subject: '가상 과학', add: [], remove: [rooms.a] }]);
  expect(sent.status).toBe(200);
  const row = await openRequest(teacher);
  expect(row).toMatchObject({ kind: 'subject-update', baseVersion: 1, currentRole: 'teacher' });
  expect(JSON.stringify(row)).not.toContain('@example.test');
  // Before the approval: the same duties, the same access.
  expect((await duty(teacher)).version).toBe(1);
  expect(await subjectAccess(teacherToken, rooms.a)).toBe('open');
  expect((await post(teacherToken, { action: 'subject-state' })).data.open).toMatchObject({
    id: row.id,
    kind: 'subject-update',
  });

  const { plan, approved } = await approve(adminToken, row.id);
  expect(plan).toMatchObject({ kind: 'subject-update', changedSince: false, version: 1 });
  expect(plan.removed).toEqual([
    expect.objectContaining({ subject: '가상 과학', id: rooms.a, keeps: true, already: false }),
  ]);
  expect(plan.added).toEqual([]);
  expect(plan.lostAccess).toEqual([]);
  expect(approved.status).toBe(200);

  const after = await duty(teacher);
  expect(after).toMatchObject({
    subjects: [{ subject: '가상 수학', classIds: [rooms.a, rooms.b].sort() }],
    subjectClassIds: [rooms.a, rooms.b].sort(),
    counselor: true,
    tempAdmin: null,
    version: 2,
    updatedBy: admin,
  });
  const closed = (await db.doc('classRequests/' + row.id).get()).data();
  expect(closed).toMatchObject({ status: 'approved', actorUid: admin });
  // One history entry with counts only: no class ids or names.
  const entry = await history(closed.operationId);
  expect(entry).toMatchObject({
    type: 'duty',
    actorUid: admin,
    targetUid: teacher,
    summary: { kind: 'subjects', source: 'request', added: 0, removed: 1 },
  });
  expect(Object.keys(entry.summary).sort()).toEqual(['added', 'kind', 'removed', 'source']);
  expect(JSON.stringify(entry.summary)).not.toContain(prefix);
  expect(await subjectAccess(teacherToken, rooms.a)).toBe('open');
  // Homeroom membership and the request lock.
  expect((await db.doc('classes/' + rooms.h + '/members/' + teacher).get()).data()).toMatchObject({
    role: 'teacher',
    status: 'active',
  });
  expect(
    (await db.doc('classRequestLocks/' + ownerKey(await auth.getUser(teacher))).get()).exists,
  ).toBe(false);
  // Approving again changes nothing.
  expect(
    codeOf(
      await post(adminToken, { action: 'approve', id: row.id, review: 'a'.repeat(64), reason }),
    ),
  ).toEqual({ status: 409, code: 'REQUEST_CLOSED' });
  expect((await duty(teacher)).version).toBe(2);
});

// The last subject drops class B: subject access to B ends on both staff servers; A stays. Then
// every class is dropped and no subject duty is left.
test('a class the last subject drops loses subject access; dropping every class leaves no subject duty', async () => {
  test.setTimeout(120000);
  await setDuty(teacher, [{ subject: '가상 수학', classIds: [rooms.a, rooms.b] }]);
  const teacherToken = await signIn(teacher),
    adminToken = await signIn(admin);
  expect(await subjectAccess(teacherToken, rooms.b)).toBe('open');
  expect(await cohortRooms(teacherToken)).toEqual([rooms.a, rooms.b].sort());

  expect(
    (await submit(teacherToken, [{ subject: '가상 수학', add: [], remove: [rooms.b] }])).status,
  ).toBe(200);
  const first = await approve(adminToken, (await openRequest(teacher)).id);
  expect(first.plan.lostAccess).toEqual([expect.objectContaining({ id: rooms.b })]);
  expect(first.approved.status).toBe(200);
  expect(await subjectAccess(teacherToken, rooms.b)).toBe('NOT_SUBJECT_TEACHER');
  expect(await subjectAccess(teacherToken, rooms.a)).toBe('open');
  expect(await cohortRooms(teacherToken)).toEqual([rooms.a]);

  expect(
    (await submit(teacherToken, [{ subject: '가상 수학', add: [], remove: [rooms.a] }], 2)).status,
  ).toBe(200);
  const second = await approve(adminToken, (await openRequest(teacher)).id);
  expect(second.approved.status).toBe(200);
  expect(await duty(teacher)).toMatchObject({ subjects: [], subjectClassIds: [], version: 3 });
  expect(await subjectAccess(teacherToken, rooms.a)).toBe('NOT_SUBJECT_TEACHER');
  expect(await cohortRooms(teacherToken)).toEqual([]);
  const mine = await post(teacherToken, { action: 'mine' }, '/.netlify/functions/staff-access');
  expect(mine.status).toBe(200);
  expect(mine.data.duties.subjects).toEqual([]);
});

// An administrator saves the duties in the duty menu after the request: the preview says so, the
// approval needs the confirmation, and only the requested difference is applied on top.
test('a duty saved by an administrator after the request is rechecked and never overwritten', async () => {
  test.setTimeout(120000);
  await setDuty(teacher, [{ subject: '가상 수학', classIds: [rooms.a] }]);
  const teacherToken = await signIn(teacher),
    adminToken = await signIn(admin);
  expect(
    (await submit(teacherToken, [{ subject: '가상 수학', add: [rooms.b], remove: [] }])).status,
  ).toBe(200);
  const row = await openRequest(teacher);

  // The duty menu: the administrator adds class C to 수학 and sees the open request mentioned.
  const staff = '/.netlify/functions/staff-admin';
  const change = {
    kind: 'subjects',
    subjects: [{ subject: '가상 수학', classIds: [rooms.a, rooms.c] }],
  };
  const dutyPreview = await post(
    adminToken,
    { action: 'duty-preview', uid: teacher, change },
    staff,
  );
  expect(dutyPreview.status).toBe(200);
  expect(dutyPreview.data.openSubjectRequest).toBe(true);
  const saved = await post(
    adminToken,
    {
      action: 'duty-apply',
      uid: teacher,
      change,
      review: dutyPreview.data.review,
      requestId: randomUUID(),
    },
    staff,
  );
  expect(saved.status).toBe(200);
  expect((await duty(teacher)).version).toBe(2);
  // Saving the duty menu never closes the request.
  expect((await db.doc('classRequests/' + row.id).get()).data().status).toBe('pending');

  const shown = await preview(adminToken, row.id);
  expect(shown.status).toBe(200);
  expect(shown.data.plan).toMatchObject({ changedSince: true, version: 2 });
  expect(shown.data.plan.added).toEqual([
    expect.objectContaining({ subject: '가상 수학', id: rooms.b, already: false }),
  ]);
  const body = { action: 'approve', id: row.id, review: shown.data.review, reason };
  expect(codeOf(await post(adminToken, body))).toEqual({ status: 409, code: 'DUTY_CHANGED' });
  expect((await duty(teacher)).version).toBe(2);
  const approved = await post(adminToken, { ...body, dutyConfirmed: true });
  expect(approved.status).toBe(200);
  // C from the duty menu stays; B from the request is added.
  expect(await duty(teacher)).toMatchObject({
    subjects: [{ subject: '가상 수학', classIds: [rooms.a, rooms.b, rooms.c].sort() }],
    subjectClassIds: [rooms.a, rooms.b, rooms.c].sort(),
    version: 3,
  });
});

// One open request per account, a stale view, the global lock, a class that closed after the
// request, the limits and a change that changes nothing.
test('duplicate, stale, locked, closed-class and no-change requests are refused without writing', async () => {
  test.setTimeout(120000);
  await setDuty(teacher, [{ subject: '가상 수학', classIds: [rooms.a] }]);
  const teacherToken = await signIn(teacher),
    adminToken = await signIn(admin);

  // A stale view of the duties, a removal of a class the subject does not teach, no change.
  expect(
    codeOf(await submit(teacherToken, [{ subject: '가상 수학', add: [rooms.b], remove: [] }], 0)),
  ).toEqual({ status: 409, code: 'STALE_REQUEST' });
  expect(
    codeOf(await submit(teacherToken, [{ subject: '가상 수학', add: [], remove: [rooms.b] }])),
  ).toEqual({ status: 409, code: 'STALE_REQUEST' });
  expect(
    codeOf(await submit(teacherToken, [{ subject: '가상 수학', add: [rooms.a], remove: [] }])),
  ).toEqual({ status: 409, code: 'STALE_REQUEST' });
  // A class that does not run is never offered and never accepted.
  await db.doc('classes/' + rooms.d).update({ status: 'inactive' });
  expect(
    codeOf(await submit(teacherToken, [{ subject: '가상 수학', add: [rooms.d], remove: [] }])),
  ).toEqual({ status: 409, code: 'CLASS_NOT_FOUND' });
  // Six subjects are more than five.
  expect(
    codeOf(
      await submit(
        teacherToken,
        ['가', '나', '다', '라', '마'].map(name => ({
          subject: '가상 ' + name,
          add: [rooms.b],
          remove: [],
        })),
      ),
    ),
  ).toEqual({ status: 409, code: 'SUBJECT_LIMIT' });
  // Shape errors are refused before anything is read.
  expect(
    codeOf(
      await post(teacherToken, {
        action: 'submit',
        kind: 'subject-update',
        changes: [{ subject: '가상 수학', add: [rooms.b], remove: [rooms.b] }],
        baseVersion: 1,
      }),
    ),
  ).toEqual({ status: 400, code: 'INVALID_REQUEST' });
  expect(await db.collection('classRequests').where('uid', '==', teacher).get()).toHaveProperty(
    'size',
    0,
  );

  // One open request per account.
  expect(
    (await submit(teacherToken, [{ subject: '가상 수학', add: [rooms.c], remove: [] }])).status,
  ).toBe(200);
  expect(
    codeOf(await submit(teacherToken, [{ subject: '가상 과학', add: [rooms.b], remove: [] }])),
  ).toEqual({ status: 409, code: 'REQUEST_PENDING' });
  const row = await openRequest(teacher);

  // The global lock held by another account change: refused, nothing written.
  const shown = await preview(adminToken, row.id);
  expect(shown.status).toBe(200);
  const lock = db.doc('adminLocks/account-management');
  await lock.create({ id: prefix + '-held', at: Date.now() });
  try {
    expect(
      codeOf(
        await post(adminToken, {
          action: 'approve',
          id: row.id,
          review: shown.data.review,
          reason,
        }),
      ),
    ).toEqual({ status: 409, code: 'ACCOUNT_CHANGE_BUSY' });
  } finally {
    await lock.delete();
  }
  expect((await duty(teacher)).version).toBe(1);
  expect((await db.doc('classRequests/' + row.id).get()).data().status).toBe('pending');

  // The class closed after the request: the preview refuses it.
  await db.doc('classes/' + rooms.c).update({ status: 'inactive' });
  expect(codeOf(await preview(adminToken, row.id))).toEqual({
    status: 409,
    code: 'CLASS_NOT_FOUND',
  });
  // The teacher cancels; the account may ask again.
  expect((await post(teacherToken, { action: 'cancel', id: row.id })).status).toBe(200);
  expect((await duty(teacher)).version).toBe(1);

  // Only teachers ask; administrators and students do not.
  expect(codeOf(await post(adminToken, { action: 'subject-state' }))).toEqual({
    status: 403,
    code: 'NOT_ALLOWED',
  });
});

// The screens, by keyboard: the teacher marks a class to drop (another subject keeps it) and one to
// add at 360px, sees only the differences and sends them. An administrator changes the duty menu
// first, then at 768px sees the warning, is refused without the check and approves with it.
test('the teacher card at 360px and the administrator card at 768px, by keyboard', async ({
  browser,
  page,
}) => {
  test.setTimeout(180000);
  await homeroom(teacher, rooms.h);
  await setDuty(teacher, [
    { subject: '가상 수학', classIds: [rooms.a, rooms.b] },
    { subject: '가상 과학', classIds: [rooms.a] },
  ]);
  await login(page, teacher, 360);
  await expect(page.locator('.account-role')).toHaveText('교사');
  await page.evaluate(() => (location.hash = '#/teacher/overview'));
  const refresh = page.locator('#class-request-refresh');
  await expect(refresh).toBeVisible();
  await refresh.press('Enter');
  const subjectCard = page.locator('#subject-update-card');
  await expect(subjectCard.locator('#subject-update-title')).toHaveText('내 수업 학급');
  // Subjects in name order: 0 가상 과학, 1 가상 수학.
  const drop = page.locator('#subject-update-remove-0-' + rooms.a);
  await expect(drop).toHaveAttribute('aria-pressed', 'false');
  await drop.press('Enter');
  await expect(page.locator('#subject-update-remove-0-' + rooms.a)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('#subject-update-add-1').selectOption(rooms.c);
  await page.locator('#subject-update-add-button-1').press('Enter');
  await expect(page.locator('#subject-update-undo-1-' + rooms.c)).toBeVisible();
  await page.locator('#subject-update-preview').press('Enter');
  const review = page.locator('#subject-update-review');
  await expect(review).toContainText('더하는 학급');
  await expect(review).toContainText('가상 수학 · 가상 1학년 07반');
  await expect(review).toContainText('빼는 학급');
  await expect(review).toContainText('가상 과학 · 가상 1학년 03반 다른 과목에 남아요');
  await expect(review).not.toContainText('교과 조회가 끝나는 학급');
  await expect(review).toContainText('관리자가 승인하면 바뀌어요. 그 전에는 지금 학급 그대로예요.');
  await fits(page);
  const sent = answered(page, 'submit');
  await page.locator('#subject-update-submit').press('Enter');
  expect((await sent).status()).toBe(200);
  await expect(page.locator('#subject-update-message')).toContainText('변경 신청을 보냈어요.');
  await expect(page.locator('#subject-update-cancel')).toBeVisible();
  await expect(page.locator('#subject-update-preview')).toHaveCount(0);
  await fits(page);
  const row = await openRequest(teacher);
  expect(row.changes).toEqual([
    { subject: '가상 과학', add: [], remove: [rooms.a] },
    { subject: '가상 수학', add: [rooms.c], remove: [] },
  ]);
  expect((await duty(teacher)).version).toBe(1);

  // The duty menu first: 수학 also gets class D.
  const adminToken = await signIn(admin);
  const staff = '/.netlify/functions/staff-admin';
  const change = {
    kind: 'subjects',
    subjects: [
      { subject: '가상 수학', classIds: [rooms.a, rooms.b, rooms.d] },
      { subject: '가상 과학', classIds: [rooms.a] },
    ],
  };
  const dutyPreview = await post(
    adminToken,
    { action: 'duty-preview', uid: teacher, change },
    staff,
  );
  expect(dutyPreview.status).toBe(200);
  expect(
    (
      await post(
        adminToken,
        {
          action: 'duty-apply',
          uid: teacher,
          change,
          review: dutyPreview.data.review,
          requestId: randomUUID(),
        },
        staff,
      )
    ).status,
  ).toBe(200);

  const context = await browser.newContext();
  const manager = await context.newPage();
  try {
    await login(manager, admin, 768);
    await expect(manager.locator('#class-requests')).toBeVisible();
    await adminList(manager);
    const item = manager.locator('article[data-request-id="' + row.id + '"]');
    await expect(item).toContainText('교과 학급 변경');
    // Before the preview: the request as sent.
    await expect(item).toContainText('신청 당시 교과');
    await button(item, 'preview').press('Enter');
    const opened = manager.locator('#class-request-preview');
    await expect(opened).toHaveAttribute('data-request-id', row.id);
    await expect(opened).toContainText('신청 뒤 이 교사의 업무가 바뀌었어요.');
    await expect(opened).toContainText('가상 과학 · 가상 1학년 03반 다른 과목에 남아요');
    await expect(opened).toContainText('가상 수학 · 가상 1학년 07반');
    await fits(manager);
    // Like every class request, an approval carries a reason for the teacher.
    await manager.locator('#request-reason-' + row.id).fill(reason);
    const refused = answered(manager, 'approve');
    await button(opened, 'approve').press('Enter');
    expect((await refused).status()).toBe(409);
    await expect(manager.locator('#class-requests')).toContainText(
      '신청 뒤 이 교사의 업무가 바뀌었어요. 바뀐 내용을 보고 확인란을 체크해 주세요.',
    );
    expect((await duty(teacher)).version).toBe(2);
    const check = manager.locator('#request-duty-confirm-' + row.id);
    await check.press('Space');
    await expect(check).toBeChecked();
    const approved = answered(manager, 'approve');
    await button(manager.locator('#class-request-preview'), 'approve').press('Enter');
    expect((await approved).status()).toBe(200);
    expect((await approved).request().postDataJSON().dutyConfirmed).toBe(true);
    await expect(manager.locator('#class-request-message')).toContainText('승인을 완료했어요.');
    await fits(manager);
  } finally {
    await context.close();
  }
  // D from the duty menu stays, C is added, 과학 is gone; 수학 still teaches A.
  expect(await duty(teacher)).toMatchObject({
    subjects: [{ subject: '가상 수학', classIds: [rooms.a, rooms.b, rooms.c, rooms.d].sort() }],
    version: 3,
  });

  // The teacher reloads the card at 768px: no open request, the new classes.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.locator('#subject-update-reload').press('Enter');
  await expect(page.locator('#subject-update-cancel')).toHaveCount(0);
  await expect(subjectCard).not.toContainText('가상 과학');
  await expect(subjectCard).toContainText('가상 1학년 07반');
  await fits(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('#subject-update-preview')).toBeVisible();
  await fits(page);
});
