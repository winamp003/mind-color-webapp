// 정보 고치기·학급 이동·승인 취소·재신청 (가입·승인 개편 v2, 3C) on loopback emulators: a name fix
// that closes nothing; a student moved on the administrator's card, with the old class shares
// closed first and one notice at the next sign-in; a move stopped by the global lock and continued
// under the same request id; a student whose approval is cancelled (the old sign-in blocked) who
// applies again and is approved again; a teacher cancelled with every duty cleared; accounts that
// may not apply again. Synthetic accounts only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { approvalReference } from '../../server/user-approval-firebase.mjs';
import { userReview } from '../../server/user-approval-core.mjs';
import { schoolYearOf } from '../../src/school-roster.js';
import { studentConsentFixture } from '../fixtures/student-consent.js';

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

const app = initializeApp({ projectId }, 'account-changes-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const year = schoolYearOf();
const email = uid => uid + '@example.test';
const pad = (value, size = 2) => String(value).padStart(size, '0');
const LETTERS = '가나다라마바사아자차카타파하';
const tagOf = () =>
  Array.from({ length: 3 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const reason = '가상 학교 정보 확인';
let prefix, admin, users, classId, otherId, number;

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
async function post(bearer, body) {
  const response = await fetch(origin + endpoint, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + bearer,
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
// Rules decide a read with this token (the Firestore emulator REST API honours the bearer).
async function readStatus(bearer, path) {
  const response = await fetch(
    'http://' +
      process.env.FIRESTORE_EMULATOR_HOST +
      '/v1/projects/' +
      projectId +
      '/databases/(default)/documents/' +
      path,
    { headers: { Authorization: 'Bearer ' + bearer } },
  );
  return response.status;
}
// auth_time has whole seconds and must be after the gate's minAuthTime.
const nextSecond = () => new Promise(resolve => setTimeout(resolve, 1200));

// A waiting signup as the first-login form leaves it. A student of 1학년 13 (113xx) by default.
async function pending(kind, name, profile) {
  number += 1;
  const uid = await account(prefix + '-' + kind[0] + pad(number), name, {
    fixturePermission: true,
  });
  const user = await auth.getUser(uid);
  const id = randomUUID();
  await db.doc('classRequestLocks/' + ownerKey(user)).set({ id });
  await db.doc('classRequests/' + id).set({
    id,
    uid,
    ownerKey: ownerKey(user),
    accountReview: userReview(user),
    kind,
    fromClass: null,
    toClass: null,
    currentRole: 'pending',
    currentClasses: [],
    profile,
    status: 'pending',
    createdAt: Date.now() - 60000 + number,
  });
  return { uid, id };
}
const studentProfile = (name, section = 13, at = number + 1) => ({
  schoolYear: year,
  entryYear: year,
  studentNumber: '1' + pad(section) + pad(at),
  grade: 1,
  section,
  number: at,
  name,
});
// Preview and approve one request through the server, as the card does (reviewed extras).
async function approve(bearer, id, extras) {
  const preview = await post(bearer, { action: 'preview', id, ...extras });
  expect(preview.status).toBe(200);
  const approved = await post(bearer, {
    action: 'approve',
    id,
    review: preview.data.review,
    reason,
    ...extras,
  });
  expect(approved.status).toBe(200);
  return approved.data;
}
async function approvedStudent(bearer, name) {
  const at = number + 1;
  const { uid, id } = await pending('student-role', name, studentProfile(name, 13, at));
  await approve(bearer, id, { classId, profile: { grade: 1, section: 13, number: at, name } });
  expect((await auth.getUser(uid)).customClaims.role).toBe('student');
  return { uid, id, at, name };
}
// What a student had shared with the class: two copies, one active and one withdrawn submission,
// automatic sharing on; a private record and a feedback note that must stay.
async function seedShares(uid, room) {
  const batch = db.batch();
  for (const rid of ['r1', 'r2'])
    batch.set(db.doc(`classes/${room}/sharedRecords/${uid}_${rid}`), {
      authorUid: uid,
      recordId: rid,
      date: '2026-12-01',
      color: '#88aacc',
      emotions: ['기쁨'],
    });
  batch.set(db.doc(`classes/${room}/activities/a1/submissions/${uid}`), {
    authorUid: uid,
    active: true,
    createdAt: Date.now() - 5000,
  });
  batch.set(db.doc(`classes/${room}/activities/a2/submissions/${uid}`), {
    authorUid: uid,
    active: false,
    createdAt: Date.now() - 6000,
  });
  batch.set(db.doc('studentConsents/' + uid), {
    ...studentConsentFixture({ teacher: true }),
    autoShare: { classId: room, epoch: 0, grant: randomUUID() },
  });
  batch.set(db.doc(`privateRecords/${uid}/records/keep`), {
    authorUid: uid,
    date: '2026-12-01',
    note: '가상 기록',
  });
  batch.set(db.doc(`classes/${room}/feedback/fb_${uid}`), {
    studentUid: uid,
    teacherUid: admin,
    text: '가상 피드백',
  });
  await batch.commit();
}
async function keepsakes(uid, room) {
  return Promise.all(
    [`privateRecords/${uid}/records/keep`, `classes/${room}/feedback/fb_${uid}`].map(async path =>
      (await db.doc(path).get()).data(),
    ),
  );
}
async function sharesLeft(uid) {
  return (await db.collectionGroup('sharedRecords').where('authorUid', '==', uid).get()).size;
}
async function member(uid, room) {
  return (await db.doc('classes/' + room + '/members/' + uid).get()).data();
}
async function login(page, uid, width = 1440) {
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
// This test's approved requests, found by the prefix in their emails, as full cards.
async function adminList(page, tab = 'approved') {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  if ((await query.inputValue()) !== prefix) {
    await query.fill(prefix);
    const loaded = answered(page, 'list');
    await query.press('Enter');
    expect((await loaded).status()).toBe(200);
  }
  const tabButton = page.locator('#class-request-tab-' + tab);
  if ((await tabButton.getAttribute('aria-pressed')) !== 'true') {
    const loaded = answered(page, 'list');
    await tabButton.press('Enter');
    expect((await loaded).status()).toBe(200);
  }
  await expect(tabButton).toHaveAttribute('aria-pressed', 'true');
  const full = page.locator('#class-request-view-full');
  if ((await full.getAttribute('aria-pressed')) !== 'true') await full.press('Enter');
  await expect(full).toHaveAttribute('aria-pressed', 'true');
}
const card = (page, id) => page.locator('article[data-request-id="' + id + '"]');
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
async function manage(bearer, uid, change) {
  const preview = await post(bearer, { action: 'manage-preview', uid, change });
  expect(preview.status).toBe(200);
  const body = {
    action: 'manage-apply',
    uid,
    change,
    review: preview.data.review,
    requestId: randomUUID(),
  };
  return { preview: preview.data, body, applied: await post(bearer, body) };
}

test.beforeEach(async () => {
  prefix = 'acct-' + randomUUID().slice(0, 8);
  users = [];
  number = 0;
  admin = await account(prefix + '-admin', '가상 관리자', { role: 'admin' });
  classId = prefix + '-class';
  otherId = prefix + '-other';
  await db.doc('classes/' + classId).set({
    name: '가상 1학년 그래픽',
    grade: 10,
    section: '13',
    year,
    status: 'active',
    version: 1,
    consentEpoch: 0,
  });
  await db.doc('classes/' + otherId).set({
    name: '가상 1학년 다른 반',
    grade: 10,
    section: '12',
    year,
    status: 'active',
    version: 1,
    consentEpoch: 0,
  });
});
test.afterEach(async () => {
  const lock = await db.doc('adminLocks/account-management').get();
  const operations = users.length
    ? await db.collection('accountOperations').where('uid', 'in', users.slice(0, 30)).get()
    : { docs: [] };
  const batch = db.batch();
  if (operations.docs.some(doc => doc.id === lock.data()?.id)) batch.delete(lock.ref);
  for (const doc of operations.docs) batch.delete(doc.ref);
  for (const [collection, field, values] of [
    ['classRequests', 'uid', users],
    ['approvalJobs', 'uid', users],
    ['accountChanges', 'uid', users],
    ['classOperations', 'actorUid', [admin]],
    ['staffChanges', 'actorUid', [admin]],
  ])
    for (const value of values) {
      const rows = await db.collection(collection).where(field, '==', value).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
  for (const uid of users) {
    batch.delete(approvalReference(db, uid));
    for (const path of [
      'schoolRoster/',
      'profileChecks/',
      'staffAssignments/',
      'paperConsents/',
      'accountAccess/',
      'accountChangeHeads/',
      'accountNotices/',
      'reapplyAccounts/',
      'rosterChecks/',
    ])
      batch.delete(db.doc(path + uid));
    batch.delete(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(uid))));
  }
  for (let index = 1; index <= number + 2; index++)
    for (const section of [12, 13])
      batch.delete(db.doc('rosterClaims/' + year + '_1' + section + pad(index)));
  const index = await db.doc('staffIndex/tempAdmins').get();
  if (index.exists)
    batch.update(
      index.ref,
      Object.fromEntries(users.map(uid => ['entries.' + uid, FieldValue.delete()])),
    );
  await batch.commit();
  await db.recursiveDelete(db.doc('classes/' + classId));
  await db.recursiveDelete(db.doc('classes/' + otherId));
  for (const uid of users) {
    await db.recursiveDelete(db.doc('users/' + uid));
    await db.recursiveDelete(db.doc('studentConsents/' + uid));
    await db.recursiveDelete(db.doc('privateRecords/' + uid));
  }
  await Promise.all(users.map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

// A name fix changes the roster only: no class move, nothing closed, no notice. Then a move on the
// administrator's card closes the old class shares first, moves the student, keeps records and
// feedback, opens nothing in the new class, and tells the student once at the next sign-in.
test('a name fix closes nothing; a move on the card closes the old shares first and tells the student once', async ({
  browser,
  page,
}) => {
  test.setTimeout(180000);
  const adminToken = await signIn(admin);
  const student = await approvedStudent(adminToken, '이동' + tagOf());
  await seedShares(student.uid, classId);
  const before = await keepsakes(student.uid, classId);

  // 정보 고치기 · 이름만: nothing to close, the class stays, no notice.
  const renamed = '고침' + tagOf();
  const name = await manage(adminToken, student.uid, {
    kind: 'profile',
    profile: { grade: 1, section: 13, number: student.at, name: renamed },
  });
  expect(name.preview.plan.move).toBeNull();
  expect(name.preview.plan.closes).toBeNull();
  expect(name.applied.status).toBe(200);
  expect(name.applied.data.operation.state).toBe('complete');
  expect((await db.doc('schoolRoster/' + student.uid).get()).data().name).toBe(renamed);
  expect(await sharesLeft(student.uid)).toBe(2);
  expect((await member(student.uid, classId)).status).toBe('active');
  expect((await db.doc('accountNotices/' + student.uid).get()).exists).toBe(false);

  // The move, on the card at 768px.
  await login(page, admin, 768);
  await expect(page.locator('#class-requests')).toBeVisible();
  await adminList(page);
  const row = card(page, student.id);
  await row.locator('#request-manage-edit-' + student.id).press('Enter');
  const box = page.locator('#request-manage-box-' + student.id);
  await expect(box).toBeVisible();
  await box.locator('#request-manage-section-' + student.id).selectOption('12');
  await box.locator('#request-manage-class-' + student.id).selectOption(otherId);
  const previewed = answered(page, 'manage-preview');
  await box.locator('#request-manage-preview-' + student.id).press('Enter');
  expect((await previewed).status()).toBe(200);
  const preview = page.locator('#request-manage-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('학급 이동');
  await expect(preview).toContainText('개별 공유 2건');
  await expect(preview).toContainText('제출 1건');
  await expect(preview).toContainText('자동 공유 켜짐');
  await fits(page);
  const applied = answered(page, 'manage-apply');
  await page.locator('#request-manage-apply').press('Enter');
  expect((await applied).status()).toBe(200);
  // Finished: the box closes and the list says what was done, counts only.
  const message = page.locator('#class-request-message');
  await expect(message).toContainText('정보를 고쳤어요.');
  await expect(message).toContainText('개별 공유 2건 · 제출 1건 · 자동 공유 끔');
  await expect(page.locator('#request-manage-box-' + student.id)).toHaveCount(0);
  await fits(page);

  // Closed exactly as the student's own withdrawal, then moved; nothing opens in the new class.
  expect(await sharesLeft(student.uid)).toBe(0);
  expect(
    (await db.doc(`classes/${classId}/activities/a1/submissions/${student.uid}`).get()).data()
      .active,
  ).toBe(false);
  const consent = (await db.doc('studentConsents/' + student.uid).get()).data();
  expect(Object.hasOwn(consent, 'autoShare')).toBe(false);
  expect((await db.doc(`classes/${classId}/autoFeed/status`).get()).exists).toBe(true);
  expect((await member(student.uid, classId)).status).toBe('inactive');
  expect((await member(student.uid, otherId)).status).toBe('active');
  expect((await db.doc(`users/${student.uid}/enrollments/${otherId}`).get()).data()).toMatchObject({
    status: 'active',
    classId: otherId,
  });
  expect((await db.collection(`classes/${otherId}/sharedRecords`).get()).size).toBe(0);
  expect((await db.doc(`classes/${otherId}/autoFeed/status`).get()).exists).toBe(false);
  expect(await keepsakes(student.uid, classId)).toEqual(before);
  const roster = (await db.doc('schoolRoster/' + student.uid).get()).data();
  expect([roster.section, roster.name]).toEqual([12, renamed]);

  // The student's next sign-in (360px): the notice once, counts only; gone after 확인했어요.
  const own = await browser.newPage();
  try {
    await login(own, student.uid, 360);
    const notice = own.locator('#account-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('학급이 바뀌었어요');
    await expect(notice).toContainText('공유 2건과 제출 1건');
    await expect(notice).not.toContainText(renamed);
    await fits(own);
    const acked = answered(own, 'notice-ack');
    await own.locator('#account-notice-ack').press('Enter');
    expect((await acked).status()).toBe(200);
    await expect(notice).toHaveCount(0);
    await own.reload();
    await expect(own.locator('#class-requests')).toBeVisible();
    await expect(own.locator('#account-notice')).toHaveCount(0);
  } finally {
    await own.close();
  }
  expect((await db.doc('users/' + student.uid).get()).data().noticePending).toBe(false);
});

// The global lock held by another change stops the move after the shares were closed: the class
// stays, shares stay closed, and the same request id continues once the lock is gone. Another body
// under that id is refused.
test('a move stopped by the global lock continues under the same request id and reopens nothing', async ({
  page,
}) => {
  test.setTimeout(150000);
  const adminToken = await signIn(admin);
  const student = await approvedStudent(adminToken, '잠금' + tagOf());
  await seedShares(student.uid, classId);
  const change = {
    kind: 'profile',
    profile: { grade: 1, section: 12, number: student.at, name: student.name },
    classId: otherId,
  };
  const lock = db.doc('adminLocks/account-management');
  await lock.create({ id: prefix + '-held', type: 'class' });
  let first;
  try {
    first = await manage(adminToken, student.uid, change);
    expect(first.preview.plan.closes).toEqual({ shares: 2, submissions: 1, auto: 1 });
    expect(first.applied.status).toBe(200);
    const operation = first.applied.data.operation;
    expect(operation.state).not.toBe('complete');
    expect(operation.steps.close).toBe('done');
    expect(String(operation.steps.move)).toContain('ACCOUNT_CHANGE_BUSY');
    expect(await sharesLeft(student.uid)).toBe(0);
    expect((await member(student.uid, classId)).status).toBe('active');
    expect(await member(student.uid, otherId)).toBeUndefined();
    expect((await lock.get()).data().id).toBe(prefix + '-held');
  } finally {
    await lock.delete();
  }
  // Another body under the same request id is refused.
  const other = await post(adminToken, {
    ...first.body,
    change: { ...change, profile: { ...change.profile, name: '다른' + tagOf() } },
  });
  expect(other).toMatchObject({ status: 409, data: { code: 'REQUEST_CONFLICT' } });
  // Continued on the card: 관리 작업 미완료 → 이어서 하기 (same request id).
  await login(page, admin);
  await expect(page.locator('#class-requests')).toBeVisible();
  await adminList(page);
  const left = page.locator('#request-manage-left-' + student.id);
  await expect(left).toContainText('관리 작업 미완료');
  const resumed = answered(page, 'manage-apply');
  await page.locator('#request-manage-resume-' + student.id).press('Enter');
  const response = await resumed;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().requestId).toBe(first.body.requestId);
  await expect(page.locator('#class-request-message')).toContainText('정보를 고쳤어요.');
  await expect(page.locator('#request-manage-left-' + student.id)).toHaveCount(0);
  expect((await member(student.uid, otherId)).status).toBe('active');
  expect((await member(student.uid, classId)).status).toBe('inactive');
  expect(await sharesLeft(student.uid)).toBe(0);
  const stored = (await db.doc('accountChanges/' + first.body.requestId).get()).data();
  expect(stored.state).toBe('complete');
  expect(stored.closed).toEqual({ shares: 2, submissions: 1, auto: 1 });
  // One notice for the one operation.
  const notices = (await db.doc('accountNotices/' + student.uid).get()).data().items;
  expect(Object.keys(notices)).toEqual([first.body.requestId]);
});

// 승인 취소 on the card: the shares close, the class is left, the roster is freed and the role is
// taken back. The old sign-in is refused by the server and by Rules. A new sign-in shows the
// notice and may send one signup, approved again through account management; earlier shares stay
// closed and each step has its own history.
test('a cancelled student is blocked at the old sign-in, applies again and is approved again', async ({
  browser,
  page,
}) => {
  test.setTimeout(200000);
  const adminToken = await signIn(admin);
  const student = await approvedStudent(adminToken, '취소' + tagOf());
  await seedShares(student.uid, classId);
  const before = await keepsakes(student.uid, classId);
  const oldToken = await signIn(student.uid);
  expect(await readStatus(oldToken, 'users/' + student.uid)).toBe(200);

  await login(page, admin);
  await expect(page.locator('#class-requests')).toBeVisible();
  await adminList(page);
  const previewed = answered(page, 'manage-preview');
  await card(page, student.id)
    .locator('#request-manage-cancel-' + student.id)
    .press('Enter');
  expect((await previewed).status()).toBe(200);
  // 승인 취소 opens its preview at once (there is nothing to fill in).
  const preview = page.locator('#request-manage-preview');
  await expect(preview).toContainText('승인 취소 미리보기');
  await expect(preview).toContainText('개별 공유 2건');
  await expect(preview).toContainText('역할을 회수해요');
  await expect(page.locator('#request-manage-apply')).toHaveText('승인 취소 확정');
  await fits(page);
  const applied = answered(page, 'manage-apply');
  await page.locator('#request-manage-apply').press('Enter');
  expect((await applied).status()).toBe(200);
  await expect(page.locator('#class-request-message')).toContainText('승인을 취소했어요.');

  // Role, class, roster and shares.
  const user = await auth.getUser(student.uid);
  expect(user.customClaims.role).toBeUndefined();
  expect(typeof user.customClaims.accessVersion).toBe('string');
  expect((await member(student.uid, classId)).status).toBe('inactive');
  expect((await db.doc('schoolRoster/' + student.uid).get()).exists).toBe(false);
  expect((await db.doc(`rosterClaims/${year}_113${pad(student.at)}`).get()).data()?.uid).not.toBe(
    student.uid,
  );
  expect(await sharesLeft(student.uid)).toBe(0);
  expect(await keepsakes(student.uid, classId)).toEqual(before);
  expect((await db.doc('classRequests/' + student.id).get()).data().status).toBe('revoked');
  expect((await db.doc('reapplyAccounts/' + student.uid).get()).data().state).toBe('eligible');
  // The old sign-in: refused by the server (revoked) and by Rules (the gate moved on).
  expect((await post(oldToken, { action: 'mine' })).status).toBe(401);
  expect(await readStatus(oldToken, 'users/' + student.uid)).toBe(403);
  expect(await readStatus(oldToken, `privateRecords/${student.uid}/records/keep`)).toBe(403);
  // The cancelled row shows in the closed tab.
  await adminList(page, 'closed');
  await expect(card(page, student.id)).toContainText('승인 취소');

  // A new sign-in: the notice first, then one signup.
  await nextSecond();
  const own = await browser.newPage();
  try {
    await login(own, student.uid, 768);
    const notice = own.locator('#account-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('승인이 취소됐어요');
    await own.locator('#account-notice-ack').press('Enter');
    await expect(notice).toHaveCount(0);
    await expect(own.locator('#class-requests .first-login')).toBeVisible();
  } finally {
    await own.close();
  }
  const fresh = await signIn(student.uid);
  // Normal data stays closed until approved again.
  expect(await readStatus(fresh, `privateRecords/${student.uid}/records/keep`)).toBe(403);
  const profile = { grade: 1, section: 13, number: student.at, name: student.name };
  expect(
    (await post(fresh, { action: 'submit', kind: 'student-assign', toClassId: classId })).status,
  ).toBe(403);
  const submitted = await post(fresh, { action: 'submit', kind: 'student-role', profile });
  expect(submitted.status).toBe(200);
  expect((await post(fresh, { action: 'submit', kind: 'student-role', profile })).data.code).toBe(
    'REQUEST_PENDING',
  );
  const again = (await db.collection('classRequests').where('uid', '==', student.uid).get()).docs
    .map(doc => doc.data())
    .find(row => row.status === 'pending');
  expect(again.reapply?.cancelRequestId).toBeTruthy();

  // Approved again through account management (no first-approval reservation used again).
  const approval = (await approvalReference(db, student.uid).get()).data();
  const result = await approve(adminToken, again.id, { classId, profile });
  expect(result.job.state).toBe('complete');
  const job = (await db.doc('approvalJobs/' + result.job.id).get()).data();
  const granted = (await db.doc('accountOperations/' + job.stepIds.role).get()).data();
  expect(granted).toMatchObject({ status: 'completed', reason: 'account-restored' });
  expect((await auth.getUser(student.uid)).customClaims).toMatchObject({
    role: 'student',
    accessVersion: job.stepIds.role,
  });
  expect((await approvalReference(db, student.uid).get()).data()).toEqual(approval);
  expect((await db.doc('reapplyAccounts/' + student.uid).get()).data().state).toBe('used');
  expect((await member(student.uid, classId)).status).toBe('active');
  // Nothing of before opens again.
  expect(await sharesLeft(student.uid)).toBe(0);
  expect(
    (await db.doc(`classes/${classId}/activities/a1/submissions/${student.uid}`).get()).data()
      .active,
  ).toBe(false);
  expect(
    Object.hasOwn((await db.doc('studentConsents/' + student.uid).get()).data(), 'autoShare'),
  ).toBe(false);
  // Approval, cancellation and re-approval each have their history.
  const history = (
    await db.collection('staffChanges').where('targetUid', '==', student.uid).get()
  ).docs
    .map(doc => doc.data())
    .filter(row => ['approval', 'approval-cancel'].includes(row.type));
  expect(history.filter(row => row.type === 'approval-cancel')).toHaveLength(1);
  expect(history.filter(row => row.type === 'approval' && row.summary.reapply)).toHaveLength(1);
  expect(history.filter(row => row.type === 'approval' && !row.summary.reapply)).toHaveLength(1);
  // The re-application sign-in is over; a new one reads the student's own record again.
  await nextSecond();
  const restored = await signIn(student.uid);
  expect(await readStatus(restored, `privateRecords/${student.uid}/records/keep`)).toBe(200);
});

// A teacher's cancellation leaves the homeroom class (consent epoch up), clears subjects,
// counselor and the temporary administrator period with its index entry, and takes the role
// back. Approved again, none of the earlier duties come back.
test('a cancelled teacher loses every duty and is approved again without them', async () => {
  test.setTimeout(150000);
  const adminToken = await signIn(admin);
  const name = '교사' + tagOf();
  const profile = {
    schoolYear: year,
    name,
    homeroom: { grade: 1, section: 13 },
    subjects: [{ name: '수학', classes: [{ grade: 1, section: 12 }] }],
  };
  const { uid, id } = await pending('teacher-role', name, profile);
  const reviewed = {
    name,
    homeroom: { grade: 1, section: 13 },
    subjects: [{ name: '수학', classes: [{ grade: 1, section: 12 }] }],
  };
  await approve(adminToken, id, {
    classId,
    profile: reviewed,
    subjects: [{ name: '수학', classIds: [otherId] }],
  });
  expect((await member(uid, classId)).role).toBe('teacher');
  const duties = db.doc('staffAssignments/' + uid);
  const current = (await duties.get()).data();
  expect(current.subjectClassIds).toEqual([otherId]);
  const period = { startsOn: '2026-12-20', endsOn: '2027-01-31' };
  await duties.set({ ...current, counselor: true, tempAdmin: period }, { merge: true });
  await db.doc('staffIndex/tempAdmins').set({ entries: { [uid]: period } }, { merge: true });
  const epoch = (await db.doc('classes/' + classId).get()).data().consentEpoch;

  const cancelled = await manage(adminToken, uid, { kind: 'cancel' });
  expect(cancelled.preview.plan.duties).toBeTruthy();
  expect(cancelled.applied.status).toBe(200);
  expect(cancelled.applied.data.operation.state).toBe('complete');
  expect((await auth.getUser(uid)).customClaims.role).toBeUndefined();
  expect((await member(uid, classId)).status).toBe('inactive');
  expect((await db.doc('classes/' + classId).get()).data().consentEpoch).toBeGreaterThan(epoch);
  expect((await duties.get()).data()).toMatchObject({
    subjects: [],
    subjectClassIds: [],
    counselor: false,
    tempAdmin: null,
  });
  expect((await db.doc('staffIndex/tempAdmins').get()).data()?.entries?.[uid]).toBeUndefined();
  // Teachers get no notice.
  expect((await db.doc('accountNotices/' + uid).get()).exists).toBe(false);

  await nextSecond();
  const fresh = await signIn(uid);
  const submitted = await post(fresh, {
    action: 'submit',
    kind: 'teacher-role',
    profile: { name, homeroom: null, subjects: [] },
  });
  expect(submitted.status).toBe(200);
  const again = (await db.collection('classRequests').where('uid', '==', uid).get()).docs
    .map(doc => doc.data())
    .find(row => row.status === 'pending');
  const result = await approve(adminToken, again.id, {
    profile: { name, homeroom: null, subjects: [] },
  });
  expect(result.job.state).toBe('complete');
  expect((await auth.getUser(uid)).customClaims.role).toBe('teacher');
  expect((await duties.get()).data()).toMatchObject({
    subjects: [],
    counselor: false,
    tempAdmin: null,
  });
  expect((await member(uid, classId)).status).toBe('inactive');
});

// Only a completed cancellation opens a re-application: a role taken back in account management
// alone, a blocked account and an administrator are refused; an account in an unfinished change
// cannot be changed again.
test('accounts other than a completed cancellation cannot apply again', async () => {
  test.setTimeout(120000);
  const adminToken = await signIn(admin);
  // A role taken back by a plain account change (no cancellation mark).
  const plain = await approvedStudent(adminToken, '일반' + tagOf());
  const version = randomUUID();
  await auth.setCustomUserClaims(plain.uid, { fixturePermission: true, accessVersion: version });
  await db.doc('accountAccess/' + plain.uid).set({
    blocked: false,
    version,
    role: null,
    minAuthTime: Math.floor(Date.now() / 1000) - 5,
  });
  await auth.revokeRefreshTokens(plain.uid);
  await nextSecond();
  const plainToken = await signIn(plain.uid);
  for (const body of [
    { action: 'mine' },
    {
      action: 'submit',
      kind: 'student-role',
      profile: { grade: 1, section: 13, number: plain.at, name: plain.name },
    },
  ])
    expect((await post(plainToken, body)).data.code).toBe('NOT_ALLOWED');

  // A cancelled account that is blocked afterwards.
  const blocked = await approvedStudent(adminToken, '차단' + tagOf());
  expect((await manage(adminToken, blocked.uid, { kind: 'cancel' })).applied.status).toBe(200);
  await nextSecond();
  const blockedToken = await signIn(blocked.uid);
  await auth.updateUser(blocked.uid, { disabled: true });
  expect(
    (
      await post(blockedToken, {
        action: 'submit',
        kind: 'student-role',
        profile: { grade: 1, section: 13, number: blocked.at, name: blocked.name },
      })
    ).status,
  ).toBe(401);
  await auth.updateUser(blocked.uid, { disabled: false });

  // Administrators and the administrator themselves cannot be changed here.
  expect(
    (await post(adminToken, { action: 'manage-preview', uid: admin, change: { kind: 'cancel' } }))
      .data.code,
  ).toBe('NOT_ALLOWED');
  // A newer change replaces an unfinished one: the old request id can no longer continue, and
  // the student is not moved by it.
  const busy = await approvedStudent(adminToken, '진행' + tagOf());
  await seedShares(busy.uid, classId);
  const lock = db.doc('adminLocks/account-management');
  await lock.create({ id: prefix + '-held', type: 'class' });
  let stopped;
  try {
    stopped = await manage(adminToken, busy.uid, {
      kind: 'profile',
      profile: { grade: 1, section: 12, number: busy.at, name: busy.name },
      classId: otherId,
    });
    expect(stopped.applied.data.operation.state).not.toBe('complete');
  } finally {
    await lock.delete();
  }
  const renamed = await manage(adminToken, busy.uid, {
    kind: 'profile',
    profile: { grade: 1, section: 13, number: busy.at, name: '새' + tagOf() },
  });
  expect(renamed.applied.data.operation.state).toBe('complete');
  expect((await post(adminToken, stopped.body)).data.code).toBe('STALE_REQUEST');
  expect((await member(busy.uid, classId)).status).toBe('active');
  expect(await member(busy.uid, otherId)).toBeUndefined();
  expect(await sharesLeft(busy.uid)).toBe(0);
  // A change still running blocks any other change of the account.
  const at = Date.now();
  await db.doc('accountChangeHeads/' + busy.uid).set({
    uid: busy.uid,
    requestId: randomUUID(),
    kind: 'profile',
    state: 'running',
    createdAt: at,
    updatedAt: at,
  });
  expect(
    (
      await post(adminToken, {
        action: 'manage-preview',
        uid: busy.uid,
        change: { kind: 'cancel' },
      })
    ).data.code,
  ).toBe('REQUEST_PENDING');
});
