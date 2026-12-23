// Approval results and recovery (가입·승인 개편 v2, 3B): a student whose class assignment failed
// after the role grant is shown as 계정 승인 완료 · 학급 배정 실패 and only that step is redone; an
// approval whose answer was lost; two approvals of one request at once (the old tab's body); a
// bulk approval stopped part-way and resumed after signing in again; the result check of an
// unclear approval; a result record that missed a finished class assignment; a request whose
// account was approved in another menu. Synthetic accounts on loopback emulators only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash, randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { approvalReference } from '../../server/user-approval-firebase.mjs';
import { userReview } from '../../server/user-approval-core.mjs';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';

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

const app = initializeApp({ projectId }, 'approval-jobs-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const year = schoolYearOf();
const email = uid => uid + '@example.test';
const pad = (value, size = 2) => String(value).padStart(size, '0');
// Names are letters only (the profile check refuses digits).
const DIGITS = '공일이삼사오육칠팔구';
const spelled = index =>
  pad(index)
    .split('')
    .map(digit => DIGITS[digit])
    .join('');
const LETTERS = '가나다라마바사아자차카타파하';
const tagOf = () =>
  Array.from({ length: 3 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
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
// A waiting student signup of 1학년 13 (그래픽아트과 1반, student numbers 113xx), written as the
// first-login form leaves it. The pending account has no role.
async function applicant(name, withProfile = true) {
  number += 1;
  const uid = await account(prefix + '-s' + pad(number), name, { fixturePermission: true });
  const user = await auth.getUser(uid);
  const id = randomUUID();
  await db.doc('classRequestLocks/' + ownerKey(user)).set({ id });
  await db.doc('classRequests/' + id).set({
    id,
    uid,
    ownerKey: ownerKey(user),
    accountReview: userReview(user),
    kind: 'student-role',
    fromClass: null,
    toClass: null,
    currentRole: 'pending',
    currentClasses: [],
    ...(withProfile
      ? {
          profile: {
            schoolYear: year,
            entryYear: year,
            studentNumber: '113' + pad(number),
            grade: 1,
            section: 13,
            number,
            name,
          },
        }
      : {}),
    status: 'pending',
    createdAt: Date.now() - 60000 + number,
  });
  return { uid, id };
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
  await expect(page.locator('#class-requests')).toBeVisible();
}
const answered = (page, action) =>
  page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.action === action,
  );
async function load(page, change) {
  const loaded = answered(page, 'list');
  await change();
  expect((await loaded).status()).toBe(200);
  await expect(page.locator('#class-request-refresh')).toBeEnabled();
}
// This test's requests, found by the prefix in their emails, as full cards of one tab.
async function adminList(page, tab = 'pending') {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  if ((await query.inputValue()) !== prefix) {
    await query.fill(prefix);
    await load(page, () => query.press('Enter'));
  }
  const tabButton = page.locator('#class-request-tab-' + tab);
  if ((await tabButton.getAttribute('aria-pressed')) !== 'true')
    await load(page, () => tabButton.press('Enter'));
  await expect(tabButton).toHaveAttribute('aria-pressed', 'true');
  const full = page.locator('#class-request-view-full');
  if ((await full.getAttribute('aria-pressed')) !== 'true') await full.press('Enter');
  await expect(full).toHaveAttribute('aria-pressed', 'true');
}
const card = (page, id) => page.locator('article[data-request-id="' + id + '"]');
const button = (scope, action) => scope.locator('[data-request-action="' + action + '"]');
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// The signed-in administrator's own token stays in the tab; status and body come back.
async function api(page, body, path = endpoint) {
  return page.evaluate(
    async ({ body, endpoint }) => {
      const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, data: await res.json() };
    },
    { body, endpoint: path },
  );
}
// The reviewed profile the card sends with a preview or an approval (approvalExtras): 학년, 학급
// 코드, 출석번호 and 이름; the server derives the rest.
async function reviewed(id) {
  const { grade, section, number, name } = (await db.doc('classRequests/' + id).get()).data()
    .profile;
  return { grade, section, number, name };
}
// Preview and confirm one request in its card (확인하고 승인 → 승인 확정).
async function approveInCard(page, id) {
  const row = card(page, id);
  await expect(row.locator('#request-class-' + id)).toHaveValue(classId);
  await button(row, 'preview').press('Enter');
  const opened = page.locator('#class-request-preview');
  await expect(opened).toHaveAttribute('data-request-id', id);
  await button(opened, 'approve').press('Enter');
}
const jobOf = async id => {
  const request = (await db.doc('classRequests/' + id).get()).data();
  const job = request.operationId
    ? (await db.doc('approvalJobs/' + request.operationId).get()).data()
    : null;
  return { request, job };
};
async function expectMember(uid, room, status = 'active') {
  expect((await db.doc('classes/' + room + '/members/' + uid).get()).data()).toMatchObject({
    role: 'student',
    status,
  });
}
// The class assignments of one student in one class.
const assignments = async (uid, room) =>
  (await db.collection('classOperations').where('actorUid', '==', admin).get()).docs
    .map(doc => doc.data())
    .filter(row => row.change?.classId === room && row.change?.uids?.includes(uid));

test.beforeEach(async () => {
  prefix = 'jobs-' + randomUUID().slice(0, 8);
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
  const batch = db.batch();
  for (const [collection, field, values] of [
    ['classRequests', 'uid', users],
    ['approvalJobs', 'uid', users],
    ['classOperations', 'actorUid', [admin]],
    ['staffChanges', 'actorUid', [admin]],
  ])
    for (const value of values) {
      const rows = await db.collection(collection).where(field, '==', value).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
  batch.delete(db.doc('approvalRuns/' + createHash('sha256').update(admin).digest('hex')));
  for (const uid of users) {
    batch.delete(approvalReference(db, uid));
    for (const path of ['schoolRoster/', 'profileChecks/', 'staffAssignments/', 'paperConsents/'])
      batch.delete(db.doc(path + uid));
    batch.delete(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(uid))));
  }
  for (let index = 1; index <= number; index++)
    batch.delete(db.doc('rosterClaims/' + year + '_113' + pad(index)));
  await batch.commit();
  await db.recursiveDelete(db.doc('classes/' + classId));
  await db.recursiveDelete(db.doc('classes/' + otherId));
  for (const uid of users) await db.recursiveDelete(db.doc('users/' + uid));
  await Promise.all(users.map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

// The role is granted, the class assignment is refused (the student is still active in another
// class), and the request says so. After the other class is fixed, only the class step runs again,
// once, even with two quick presses.
test('a failed class assignment after the role grant is shown and only that step is redone', async ({
  page,
}) => {
  test.setTimeout(180000);
  const { uid, id } = await applicant('배정' + tagOf());
  // A leftover active membership of another class (as if never closed on the class page).
  await db.doc('classes/' + otherId + '/members/' + uid).set({ role: 'student', status: 'active' });
  await db
    .doc('users/' + uid + '/enrollments/' + otherId)
    .set({ role: 'student', status: 'active', classId: otherId });
  await login(page, admin, 768);
  await adminList(page);
  await approveInCard(page, id);
  await expect(page.locator('#class-request-message')).toBeVisible();

  const first = await jobOf(id);
  expect(first.request).toMatchObject({ status: 'approved', jobState: 'partial' });
  expect(first.job).toMatchObject({
    requestId: id,
    uid,
    main: 'role',
    state: 'partial',
    steps: { role: 'done', roster: 'done', classroom: 'failed:STUDENT_ALREADY_ASSIGNED' },
  });
  expect(JSON.stringify(first.job.steps)).not.toContain('subjects');
  expect((await auth.getUser(uid)).customClaims).toEqual({
    fixturePermission: true,
    role: 'student',
  });

  await adminList(page, 'approved');
  const row = card(page, id);
  await expect(row).toContainText('계정 승인 완료 · 학급 배정 실패');
  // While the other class is still active the step cannot run: no confirm button.
  await page.locator('#request-retry-' + id).press('Enter');
  await expect(row).toContainText('학급 배정');
  await expect(page.locator('#request-retry-confirm-' + id)).toHaveCount(0);

  // Fixed on the class page: the old membership is closed.
  await db
    .doc('classes/' + otherId + '/members/' + uid)
    .set({ role: 'student', status: 'inactive' });
  await db
    .doc('users/' + uid + '/enrollments/' + otherId)
    .set({ role: 'student', status: 'inactive', classId: otherId });
  await page.locator('#request-retry-' + id).press('Enter');
  const confirm = page.locator('#request-retry-confirm-' + id);
  await expect(confirm).toBeEnabled();
  await expect(page.locator('#request-retry-box-' + id)).toBeVisible();
  await fits(page);
  let retries = 0;
  page.on('request', request => {
    if (request.url() === origin + endpoint && request.postDataJSON()?.action === 'retry')
      retries += 1;
  });
  const done = answered(page, 'retry');
  // Two presses in a row send one retry.
  await confirm.evaluate(node => {
    node.click();
    node.click();
  });
  expect((await done).status()).toBe(200);
  await expect(row).not.toContainText('학급 배정 실패');
  expect(retries).toBe(1);

  const after = await jobOf(id);
  expect(after.request.jobState).toBe('complete');
  expect(after.job).toMatchObject({
    state: 'complete',
    steps: { role: 'done', roster: 'done', classroom: 'done' },
  });
  await expectMember(uid, classId);
  const ops = await assignments(uid, classId);
  expect(ops.map(op => op.status)).toEqual(['completed']);
  // A second retry has nothing left to do.
  expect((await api(page, { action: 'retry-preview', id })).data.code).toBe('NOTHING_TO_RETRY');
  await fits(page);
});

// The server finished the approval but the answer never reached the page. The list then shows it
// approved, with one job, and nothing is approved twice.
test('an approval whose answer was lost is found approved, once', async ({ page }) => {
  test.setTimeout(120000);
  const { uid, id } = await applicant('유실' + tagOf());
  await login(page, admin);
  await adminList(page);
  await page.route(origin + endpoint, async route => {
    if (route.request().postDataJSON()?.action !== 'approve') return route.continue();
    await route.fetch();
    await route.abort('failed');
  });
  await approveInCard(page, id);
  await expect(page.locator('#class-request-message')).toBeVisible();
  await page.unroute(origin + endpoint);
  await load(page, () => page.locator('#class-request-refresh').press('Enter'));
  await expect(card(page, id)).toHaveCount(0);
  await adminList(page, 'approved');
  await expect(card(page, id)).toHaveAttribute('data-status', 'approved');
  const { request, job } = await jobOf(id);
  expect(request.jobState).toBe('complete');
  expect(job.state).toBe('complete');
  expect((await db.collection('approvalJobs').where('uid', '==', uid).get()).size).toBe(1);
  await expectMember(uid, classId);
});

// The same reviewed approval sent twice at once, with the old tab's body (no runId): one wins,
// the other loses the request's reservation and nothing runs twice.
test('two approvals of one request at once: one is applied, the other is refused', async ({
  page,
}) => {
  test.setTimeout(120000);
  const { uid, id } = await applicant('동시' + tagOf());
  await login(page, admin);
  // The card sends the self-report the administrator reviewed, with the chosen class.
  const profile = await reviewed(id);
  const preview = await api(page, { action: 'preview', id, classId, profile });
  expect(preview.data.code || '').toBe('');
  const body = {
    action: 'approve',
    id,
    classId,
    profile,
    review: preview.data.review,
    reason: '입력한 학교 정보 확인',
  };
  const results = await page.evaluate(
    async ({ body, endpoint }) => {
      const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
      const send = () =>
        fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }).then(async res => ({ status: res.status, data: await res.json() }));
      return Promise.all([send(), send()]);
    },
    { body, endpoint },
  );
  results.sort((a, b) => a.status - b.status);
  expect(results.map(result => result.status)).toEqual([200, 409]);
  expect(results[1].data.code).toBe('REQUEST_CLOSED');
  // The old tab still gets followUps; the new answer adds the job.
  expect(results[0].data).toMatchObject({
    ok: true,
    followUps: { roster: 'done', classroom: 'done' },
    job: { state: 'complete', main: 'role' },
  });
  expect((await db.collection('approvalJobs').where('uid', '==', uid).get()).size).toBe(1);
  expect((await assignments(uid, classId)).map(op => op.status)).toEqual(['completed']);
});

// Six students at once: the answer of the fourth approval is lost and the run stops. After signing
// in again the page says how far it got; the resumed run previews only the two left, keeps the
// same run, and the totals add up to six.
test('a bulk approval stopped part-way is resumed after signing in again', async ({
  page,
  browser,
}) => {
  test.setTimeout(300000);
  const tag = '이어' + tagOf();
  const made = [];
  for (let index = 0; index < 6; index++) made.push(await applicant(tag + ' ' + spelled(index)));
  const bodies = [];
  const watch = target =>
    target.on('request', request => {
      if (request.url() === origin + endpoint) bodies.push(request.postDataJSON());
    });
  watch(page);
  await login(page, admin);
  await adminList(page);
  await page.locator('#class-request-view-compact').press('Enter');
  await page.locator('#class-request-select-all').press('Enter');
  await page.locator('#class-request-bulk-start').press('Enter');
  const bulk = page.locator('#class-request-bulk');
  await expect(bulk.locator('li[data-state="ready"]')).toHaveCount(6);
  let approvals = 0;
  await page.route(origin + endpoint, async route => {
    if (route.request().postDataJSON()?.action !== 'approve') return route.continue();
    approvals += 1;
    if (approvals !== 4) return route.continue();
    await route.fetch();
    await route.abort('failed');
  });
  await button(bulk, 'bulk-approve').press('Enter');
  await expect(bulk.locator('.request-bulk-counts')).toHaveText('선택한 6명 중 3명을 승인했어요.', {
    timeout: 120000,
  });
  await expect(bulk.locator('[data-outcome="not-run"]')).toContainText('2명');
  await page.unroute(origin + endpoint);
  const runId = bodies.find(body => body.action === 'approve').runId;
  expect(runId).toMatch(/^[0-9a-f-]{36}$/);
  expect(bodies.filter(body => body.action === 'run-start')).toHaveLength(1);
  await page.close();

  // Signed in again in a fresh browser.
  const context = await browser.newContext();
  const again = await context.newPage();
  watch(again);
  try {
    const before = bodies.length;
    // A phone: the banner and the resumed preview fit 360px.
    await login(again, admin, 360);
    const run = again.locator('#class-request-run');
    await expect(run).toContainText('6명 중 완료 4');
    await expect(run).toContainText('남은 2');
    await fits(again);
    await again.locator('#class-request-run-resume').press('Enter');
    const resumed = again.locator('#class-request-bulk');
    await expect(resumed.locator('li[data-state="ready"]')).toHaveCount(2);
    await button(resumed, 'bulk-approve').press('Enter');
    await expect(resumed.locator('.request-bulk-counts')).toContainText('2명을 승인했어요.', {
      timeout: 120000,
    });
    await expect(run).toHaveCount(0);
    const later = bodies.slice(before);
    expect(later.filter(body => body.action === 'run-start')).toHaveLength(0);
    const approved = later.filter(body => body.action === 'approve');
    expect(approved).toHaveLength(2);
    expect(new Set(approved.map(body => body.runId))).toEqual(new Set([runId]));
    expect(approved.map(body => body.id).sort()).toEqual(
      made
        .slice(4)
        .map(item => item.id)
        .sort(),
    );
    await fits(again);
  } finally {
    await context.close();
  }
  for (const { uid, id } of made) {
    const { request, job } = await jobOf(id);
    expect(request.status).toBe('approved');
    expect(job).toMatchObject({ runId, state: 'complete' });
    await expectMember(uid, classId);
  }
});

// An approval left 결과 확인 필요: the check reads the real account. A granted role closes it as
// approved; a role that was never reserved sends it back to the waiting list.
test('the result check of unclear approvals reads the account: approved or back to waiting', async ({
  page,
}) => {
  test.setTimeout(150000);
  // A signup without a self-report (the older request API), approved with no class.
  const granted = await applicant('확인' + tagOf(), false);
  const waiting = await applicant('대기' + tagOf());
  await login(page, admin);
  const preview = await api(page, { action: 'preview', id: granted.id });
  expect(preview.status).toBe(200);
  const approved = await api(page, {
    action: 'approve',
    id: granted.id,
    review: preview.data.review,
    reason: '확인',
  });
  expect(approved.data.job).toMatchObject({ state: 'complete', steps: { role: 'done' } });
  // As if the answer of the role write had not been confirmed.
  const unclear = async ({ uid, id }, operationId) => {
    const user = await auth.getUser(uid);
    await db.doc('classRequestLocks/' + ownerKey(user)).set({ id });
    await db.doc('classRequests/' + id).update({
      status: 'needs-verification',
      jobState: 'verify',
      operationId,
      actorUid: admin,
    });
    await db.doc('approvalJobs/' + operationId).set(
      {
        id: operationId,
        requestId: id,
        uid,
        ownerKey: ownerKey(user),
        kind: 'student-role',
        actorUid: admin,
        runId: null,
        main: 'role',
        state: 'verify',
        steps: { role: 'unknown:VERIFY_REQUIRED' },
        stepIds: { classroom: null, subjects: null },
        createdAt: Date.now() - 120000,
        updatedAt: Date.now() - 120000,
      },
      { merge: true },
    );
  };
  const grantedJob = (await jobOf(granted.id)).request.operationId;
  await unclear(granted, grantedJob);
  await unclear(waiting, randomUUID());

  await adminList(page);
  for (const item of [granted, waiting])
    await expect(card(page, item.id)).toContainText('결과 확인 필요');
  await page.locator('#request-verify-' + granted.id).press('Enter');
  await expect(page.locator('#class-request-message')).toContainText('계정 승인이 확인됐어요');
  await page.locator('#request-verify-' + waiting.id).press('Enter');
  await expect(page.locator('#class-request-message')).toContainText(
    '승인되지 않은 것을 확인했어요',
  );

  const one = await jobOf(granted.id);
  expect(one.request.status).toBe('approved');
  expect(one.job).toMatchObject({ state: 'complete', steps: { role: 'done' } });
  const two = (await db.doc('classRequests/' + waiting.id).get()).data();
  expect(two.status).toBe('pending');
  expect((await auth.getUser(waiting.uid)).customClaims).toEqual({ fixturePermission: true });
  const returned = (await db.collection('approvalJobs').where('uid', '==', waiting.uid).get()).docs;
  expect(returned.map(doc => doc.data().state)).toEqual(['returned']);
  // The waiting signup can be approved again.
  await adminList(page);
  await approveInCard(page, waiting.id);
  await expect(page.locator('#class-request-message')).toContainText('승인을 완료했어요.');
  await expectMember(waiting.uid, classId);
});

// The class assignment finished but its result was never written to the job. The retry finds the
// finished class operation and only fixes the record: no second assignment.
test('a missed result record is fixed from the finished class operation without assigning twice', async ({
  page,
}) => {
  test.setTimeout(120000);
  const { uid, id } = await applicant('기록' + tagOf());
  await login(page, admin);
  await adminList(page);
  await approveInCard(page, id);
  await expect(page.locator('#class-request-message')).toContainText('승인을 완료했어요.');
  const { request, job } = await jobOf(id);
  expect(job.state).toBe('complete');
  await db.doc('approvalJobs/' + request.operationId).update({
    'steps.classroom': 'pending',
    state: 'partial',
  });
  await db.doc('classRequests/' + id).update({ jobState: 'partial' });

  await adminList(page, 'approved');
  await expect(card(page, id)).toContainText('계정 승인 완료');
  await page.locator('#request-retry-' + id).press('Enter');
  const confirm = page.locator('#request-retry-confirm-' + id);
  await expect(confirm).toBeEnabled();
  const done = answered(page, 'retry');
  await confirm.press('Enter');
  expect((await done).status()).toBe(200);
  const after = await jobOf(id);
  expect(after.job).toMatchObject({ state: 'complete', steps: { classroom: 'done' } });
  expect((await assignments(uid, classId)).map(op => op.status)).toEqual(['completed']);
});

// An account approved in another menu (the account list) while its signup was waiting: the signup
// is not approved again, and the page says what to do.
test('a signup whose account was approved in another menu is not approved again', async ({
  page,
}) => {
  test.setTimeout(90000);
  const { uid, id } = await applicant('다른' + tagOf());
  await auth.setCustomUserClaims(uid, { fixturePermission: true, role: 'student' });
  await login(page, admin);
  const profile = await reviewed(id);
  expect((await api(page, { action: 'preview', id, classId, profile })).data.code).toBe(
    'ALREADY_APPROVED',
  );
  await adminList(page);
  await button(card(page, id), 'preview').press('Enter');
  await expect(page.locator('#class-request-message')).toContainText(
    '다른 메뉴에서 이미 승인됐어요',
  );
  expect((await db.doc('classRequests/' + id).get()).data().status).toBe('pending');
});

// Teacher duty and paper consent saves read the global account-change lock like every other
// account change (AGENTS §10): while another change holds it they are refused and write nothing,
// and they never take the lock themselves.
test('teacher duty and paper consent saves wait for the global account-change lock', async ({
  page,
}) => {
  test.setTimeout(90000);
  const staff = '/.netlify/functions/staff-admin';
  const teacher = await account(prefix + '-teacher', '가상 선생님', { role: 'teacher' });
  const { uid: student } = await applicant('잠금' + tagOf());
  await login(page, admin);
  const change = { kind: 'counselor', value: true };
  const preview = await api(page, { action: 'duty-preview', uid: teacher, change }, staff);
  expect(preview.status).toBe(200);
  const requestId = randomUUID();
  const apply = {
    action: 'duty-apply',
    uid: teacher,
    change,
    review: preview.data.review,
    requestId,
  };
  const consent = {
    action: 'consent-save',
    entries: [
      {
        uid: student,
        receivedOn: kstDateKey(),
        items: {
          homeroomRead: true,
          subjectEmotion: false,
          aiEvaluation: false,
          emotionWorksheet: false,
        },
      },
    ],
  };
  const lock = db.doc('adminLocks/account-management');
  expect((await lock.get()).exists).toBe(false);
  await lock.create({ id: prefix + '-held', type: 'class' });
  try {
    for (const body of [apply, consent]) {
      const refused = await api(page, body, staff);
      expect(refused).toMatchObject({ status: 409, data: { code: 'ACCOUNT_CHANGE_BUSY' } });
    }
    expect((await db.doc('staffAssignments/' + teacher).get()).exists).toBe(false);
    expect((await db.doc('paperConsents/' + student).get()).exists).toBe(false);
    expect((await db.doc('staffChanges/' + requestId).get()).exists).toBe(false);
    // The other change still holds the lock: nothing took it over.
    expect((await lock.get()).data().id).toBe(prefix + '-held');
  } finally {
    await lock.delete();
  }
  // Once the other change is done, the same reviewed save goes through.
  expect((await api(page, apply, staff)).status).toBe(200);
  expect((await api(page, consent, staff)).status).toBe(200);
  expect((await db.doc('staffAssignments/' + teacher).get()).data()).toMatchObject({
    counselor: true,
  });
  expect((await db.doc('paperConsents/' + student).get()).data().items.homeroomRead).toBe(true);
  expect((await lock.get()).exists).toBe(false);
});
