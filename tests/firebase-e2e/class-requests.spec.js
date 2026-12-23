import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { dateKey } from '../../src/data.js';
import { randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { approvalReference } from '../../server/user-approval-firebase.mjs';
import { composeKorean } from './helpers/korean-ime.js';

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

const app = initializeApp({ projectId }, 'class-requests-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
// 가입·승인 개편 v2 1단계: a self-reported student is approved into the class of the school class
// table that fits (1학년 03 = 미래자동차과 1반 here). The second class never fits a table code.
const classes = [
  { id: 'requests-first', name: '가상 전기과', grade: 10, section: '3' },
  { id: 'requests-second', name: '가상 전자과', grade: 11 },
];
const [first, second] = classes;
const classroom = id => db.doc('classes/' + id);
const mirror = (uid, id) => db.doc('users/' + uid + '/enrollments/' + id);
const member = (uid, id) => classroom(id).collection('members').doc(uid);
const email = uid => uid + '@example.test';
let admin, applicant;
test.beforeEach(async () => {
  const prefix = 'requests-' + randomUUID().slice(0, 8);
  admin = prefix + '-admin';
  applicant = prefix + '-applicant';
  for (const uid of [admin, applicant]) {
    await auth.createUser({
      uid,
      email: email(uid),
      displayName: uid === admin ? '가상 관리자' : '가상 신청자',
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(
      uid,
      uid === admin ? { role: 'admin' } : { fixturePermission: true },
    );
  }
  for (const { id, name, grade, section } of classes)
    await classroom(id).set({
      name,
      grade,
      year: 2026,
      section: section ?? id,
      status: 'active',
      version: 1,
      consentEpoch: 0,
    });
});
test.afterEach(async () => {
  const batch = db.batch();
  for (const [collection, field, uid] of [
    ['classRequests', 'uid', applicant],
    ['classOperations', 'actorUid', admin],
    // Approval history written after a self-reported signup (docs/ROLES_AND_FIRST_LOGIN_20261220.md).
    ['staffChanges', 'actorUid', admin],
  ]) {
    const rows = await db.collection(collection).where(field, '==', uid).get();
    for (const doc of rows.docs) batch.delete(doc.ref);
  }
  for (const { id } of classes) {
    batch.delete(member(applicant, id));
    batch.delete(mirror(applicant, id));
    batch.delete(classroom(id));
  }
  batch.delete(approvalReference(db, applicant));
  batch.delete(db.doc('schoolRoster/' + applicant));
  batch.delete(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(applicant))));
  await batch.commit();
  await Promise.all([admin, applicant].map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

const button = (scope, action) => scope.locator('[data-request-action="' + action + '"]');
const field = (scope, name) => scope.locator('[data-request-field="' + name + '"]');
const request = (page, id) => page.locator('article[data-request-id="' + id + '"]');
async function login(page, uid, width) {
  await page.setViewportSize({ width, height: 850 });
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
async function refresh(page) {
  const control = button(page, 'refresh');
  await expect(control).toBeEnabled();
  const loaded = page.waitForResponse(
    response =>
      response.url() === origin + endpoint &&
      ['list', 'mine'].includes(response.request().postDataJSON()?.action),
  );
  await control.press('Enter');
  expect((await loaded).status()).toBe(200);
  await expect(control).toBeEnabled();
}
// The administrator's list shows one page of one tab (가입·승인 개편 v2, 3A). The applicant's rows
// are found by searching their email, in the full card view; a decided request leaves the
// 승인 대기 tab for 승인됨 or 취소·반려.
const listed = page =>
  page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.action === 'list',
  );
async function adminList(page, tab = 'pending') {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  if ((await query.inputValue()) !== email(applicant)) {
    await query.fill(email(applicant));
    const loaded = listed(page);
    await query.press('Enter');
    expect((await loaded).status()).toBe(200);
  }
  const tabButton = page.locator('#class-request-tab-' + tab);
  await expect(tabButton).toBeEnabled();
  if ((await tabButton.getAttribute('aria-pressed')) !== 'true') {
    const loaded = listed(page);
    await tabButton.press('Enter');
    expect((await loaded).status()).toBe(200);
    await expect(tabButton).toHaveAttribute('aria-pressed', 'true');
  }
  const full = page.locator('#class-request-view-full');
  if ((await full.getAttribute('aria-pressed')) !== 'true') await full.press('Enter');
  await expect(full).toHaveAttribute('aria-pressed', 'true');
}
// A signup goes with the first-login self-report (src/views/first-login.js). A student picks
// 학년 → 학과·반 → 출석번호 and is matched to the first class; the teacher applies as 비담임교사
// without subject classes, so no class is suggested or assigned for the teacher.
const applicantName = '가상 신청자';
const studentNumber = '10312';
const studentLine = '학번 10312 · 1학년 미래자동차과 1반 12번';
async function fillFirstLogin(page, kind) {
  const form = page.locator('#class-requests .first-login');
  await expect(form).toBeVisible();
  await expect(form.locator('#first-login-title')).toHaveText('처음 오셨네요');
  if (kind === 'teacher-role') {
    await page.locator('#first-login-who-teacher').check();
    await expect(page.locator('#first-login-homeroomTeacher')).toBeVisible();
    await expect(page.locator('#first-login-number')).toHaveCount(0);
  }
  await page.locator('#first-login-name').fill(applicantName);
  if (kind === 'teacher-role') {
    await page.locator('#first-login-homeroomTeacher-no').check();
    await page.locator('#first-login-noSubjects').check();
    await expect(page.locator('#first-login-subject-add')).toHaveCount(0);
  }
  if (kind === 'student-role') {
    // No entry year is asked: the server derives it from 학년.
    await expect(page.locator('#first-login-entryYear')).toHaveCount(0);
    await page.locator('#first-login-grade').selectOption('1');
    await page.locator('#first-login-section').selectOption('3');
    await page.locator('#first-login-number').fill('12');
    await expect(page.locator('#first-login-number-preview')).toHaveText(studentLine);
    await expect(page.locator('#first-login-number-preview')).toHaveAttribute('data-state', 'ok');
  }
  await expect(page.locator('#first-login-name')).toHaveValue(applicantName);
}
async function submit(page, kind, target) {
  if (kind.endsWith('-role')) await fillFirstLogin(page, kind);
  if (target) {
    if (kind === 'teacher-move') await field(page, 'fromClassId').selectOption(first.id);
    await field(page, 'grade').selectOption(String(target.grade));
    await expect(field(page, 'grade').locator('option:checked')).toContainText(
      '고등학교 ' + (target.grade - 9) + '학년',
    );
    await field(page, 'toClassId').selectOption(target.id);
  }
  const send = page.locator('[data-request-action="submit"][data-kind="' + kind + '"]');
  await expect(send).toBeEnabled();
  await send.press('Enter');
  const pending = page.locator('article[data-status="pending"][data-kind="' + kind + '"]');
  await expect(button(pending, 'cancel')).toBeEnabled();
  if (target) await expect(pending).toContainText(target.name);
  if (kind === 'student-role')
    await expect(pending.locator('.request-profile')).toContainText(
      '보낸 내용 · ' + applicantName + ' · ' + studentLine,
    );
  if (kind === 'teacher-role')
    await expect(pending.locator('.request-profile')).toContainText(
      applicantName + ' · 비담임 · 수업 학급 없음',
    );
  return await pending.getAttribute('data-request-id');
}
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
async function decide(page, id, reason, approve = true) {
  await refresh(page);
  await adminList(page);
  const article = request(page, id);
  await expect(article).toHaveAttribute('data-status', 'pending');
  await expect(article).toContainText(email(applicant));
  if (approve) {
    // A self-reported signup gets the one-step label; API-made legacy requests keep the old one.
    const selfReported = (await article.locator('.request-profile').count()) > 0;
    await expect(button(article, 'preview')).toHaveText(
      selfReported ? '확인하고 승인' : '승인 미리보기',
    );
    await button(article, 'preview').press('Enter');
    await expect(article).toHaveAttribute('id', 'class-request-preview');
    await expect(article).toContainText('현재 상태');
    await expect(article).toContainText('승인 후');
  }
  await field(article, 'reason').fill('');
  await composeKorean(page, field(article, 'reason'), reason);
  await fits(page);
  const confirm = button(article, approve ? 'approve' : 'reject');
  await expect(confirm).toBeEnabled();
  await confirm.press('Enter');
  await expect(page.locator('#class-request-message')).toBeVisible();
  await expect(article).toHaveCount(0);
  await adminList(page, approve ? 'approved' : 'closed');
  await expect(article).toHaveAttribute('data-status', approve ? 'approved' : 'rejected');
  await expect(article).toContainText(reason);
}
async function result(page, id, status, reason) {
  await refresh(page);
  const history = page.locator('#class-request-history');
  await expect(history).toBeAttached();
  if (!(await history.evaluate(node => node.open))) await history.locator('summary').press('Enter');
  const article = request(page, id);
  await expect(article).toBeVisible();
  await expect(article).toHaveAttribute('data-status', status);
  await expect(article).toContainText(reason);
  await expect(button(article, 'cancel')).toHaveCount(0);
}
async function checkAssignment(page, role, target) {
  const entry = { status: 'active', role };
  expect((await member(applicant, target.id).get()).data()).toMatchObject(entry);
  expect((await mirror(applicant, target.id).get()).data()).toMatchObject({
    ...entry,
    classId: target.id,
  });
  await expect(page.locator('#class-selector')).toHaveValue(target.id);
  await expect(page.locator('.footer-status')).toContainText(target.name);
  await expect(page.locator('#class-pending-note')).toHaveCount(0);
  await expect(page.locator('.access-error')).toHaveCount(0);
}

for (const role of ['student', 'teacher']) {
  test(
    role + ' applies, is approved, gets a class and corrects the assigned class',
    async ({ page, browser }) => {
      const student = role === 'student';
      const manager = await browser.newPage();
      try {
        await login(page, applicant, student ? 360 : 768);
        await refresh(page);
        await fits(page);
        const signup = await submit(page, role + '-role');
        expect((await auth.getUser(applicant)).customClaims).toEqual({ fixturePermission: true });
        await login(manager, admin, student ? 1440 : 360);
        await expect(manager.locator('main h1')).toHaveText('오늘 할 일');
        await decide(manager, signup, '이용 자격 확인');
        expect((await auth.getUser(applicant)).customClaims).toEqual({
          fixturePermission: true,
          role,
        });
        expect((await approvalReference(db, applicant).get()).data().state).toBe('approved');
        // The student goes into the matched class with the approval; the teacher gets no class.
        if (student) {
          const entry = { status: 'active', role };
          expect((await member(applicant, first.id).get()).data()).toMatchObject(entry);
          expect((await mirror(applicant, first.id).get()).data()).toMatchObject({
            ...entry,
            classId: first.id,
          });
        } else
          expect((await db.collection('users/' + applicant + '/enrollments').get()).empty).toBe(
            true,
          );
        // The confirmed self-report becomes the server-only roster entry; it grants nothing.
        expect((await db.doc('schoolRoster/' + applicant).get()).data()).toMatchObject({
          uid: applicant,
          role,
          name: applicantName,
          source: 'approval',
          updatedBy: admin,
          ...(student ? { studentNumber, grade: 1, section: 3, number: 12 } : {}),
        });
        await page.locator('[data-action="refresh-role"]').click();
        await expect(page.locator('.account-role')).toHaveText(student ? '학생' : '교사');
        if (!student) await expect(page.locator('main h1')).toHaveText('승인된 학급이 없어요');
        // A role approval records this year's 내 학교 정보 check: no check card right after.
        await expect(page.locator('#school-info')).toHaveCount(0);
        await result(page, signup, 'approved', '이용 자격 확인');
        if (!student) {
          const assignment = await submit(page, role + '-assign', first);
          expect((await member(applicant, first.id).get()).exists).toBe(false);
          await decide(manager, assignment, '소속 확인');
          await result(page, assignment, 'approved', '소속 확인');
        }
        await checkAssignment(page, role, first);

        if (student) {
          const cancelled = await submit(page, 'student-move', second);
          await button(request(page, cancelled), 'cancel').press('Enter');
          await expect(request(page, cancelled)).toHaveAttribute('data-status', 'cancelled');
          await refresh(manager);
          await adminList(manager);
          await expect(request(manager, cancelled)).toHaveCount(0);
          await adminList(manager, 'closed');
          await expect(request(manager, cancelled)).toHaveAttribute('data-status', 'cancelled');
          await expect(button(request(manager, cancelled), 'preview')).toHaveCount(0);
          const rejected = await submit(page, 'student-move', second);
          await decide(manager, rejected, '신청 학급 재확인 필요', false);
          await result(page, rejected, 'rejected', '신청 학급 재확인 필요');
          await checkAssignment(page, role, first);
          expect((await member(applicant, second.id).get()).exists).toBe(false);
        }
        const correction = await submit(page, role + '-move', second);
        await expect(request(page, correction)).toContainText(first.name);
        await decide(manager, correction, '학급 정정 확인');
        await result(page, correction, 'approved', '학급 정정 확인');
        await checkAssignment(page, role, second);
        for (const ref of [member(applicant, first.id), mirror(applicant, first.id)]) {
          expect((await ref.get()).data()).toMatchObject({ status: 'inactive', role });
        }
        expect((await classroom(first.id).get()).data().consentEpoch).toBe(student ? 0 : 2);
        expect((await classroom(second.id).get()).data().consentEpoch).toBe(student ? 0 : 1);
        if (!student) {
          const additional = await submit(page, 'teacher-assign', first);
          await decide(manager, additional, '추가 담당 확인');
          await result(page, additional, 'approved', '추가 담당 확인');
          await checkAssignment(page, role, second);
          await expect(page.locator('#class-selector option')).toHaveCount(2);
          for (const id of [first.id, second.id]) {
            expect((await member(applicant, id).get()).data()).toMatchObject({
              role,
              status: 'active',
            });
            expect((await mirror(applicant, id).get()).data()).toMatchObject({
              role,
              status: 'active',
            });
          }
        }
        await fits(page);
      } finally {
        await manager.close();
      }
    },
  );
}

// Return only status and data-shape checks. The emulator token stays in this browser tab.
async function api(page, body) {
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
      const data = await res.json();
      return {
        status: res.status,
        count: data.requests?.length,
        ownOnly: data.requests?.every(row => !('requester' in row) && !('actorUid' in row)),
        publicClasses: data.classes?.every(item =>
          Object.keys(item).every(key => ['id', 'grade', 'section', 'year', 'name'].includes(key)),
        ),
      };
    },
    { body, endpoint },
  );
}
test('only the requester can inspect or cancel a pending request and only an administrator can review', async ({
  page,
  browser,
}) => {
  const other = await browser.newPage();
  const uid = applicant + '-other';
  await auth.createUser({
    uid,
    email: email(uid),
    password: process.env.MIND_COLOR_TEST_PASSWORD,
    emailVerified: true,
  });
  try {
    await auth.setCustomUserClaims(uid, { role: 'student' });
    await login(page, applicant, 360);
    await refresh(page);
    const id = await submit(page, 'teacher-role');
    expect((await api(page, { action: 'list' })).status).toBe(403);
    expect((await api(page, { action: 'submit', kind: 'student-role' })).status).toBe(409);
    expect(await api(page, { action: 'mine' })).toMatchObject({
      status: 200,
      count: 1,
      ownOnly: true,
    });
    await login(other, uid, 768);
    expect(await api(other, { action: 'mine' })).toMatchObject({
      status: 200,
      count: 0,
      publicClasses: true,
    });
    expect((await api(other, { action: 'mine', uid: applicant })).status).toBe(400);
    expect((await api(other, { action: 'cancel', id })).status).toBe(404);
    expect((await api(other, { action: 'preview', id })).status).toBe(403);
    expect((await api(other, { action: 'reject', id, reason: '확인' })).status).toBe(403);
    expect((await api(other, { action: 'list' })).status).toBe(403);
    expect((await db.doc('classRequests/' + id).get()).data().status).toBe('pending');
    expect((await auth.getUser(applicant)).customClaims.role).toBeUndefined();
    await button(request(page, id), 'cancel').press('Enter');
    await expect(request(page, id)).toHaveAttribute('data-status', 'cancelled');
  } finally {
    await other.close();
    await auth.deleteUser(uid);
  }
});

test('a share after preview blocks a move, and an active submission still blocks it until withdrawn', async ({
  page,
  browser,
}) => {
  const recordId = 'requests-original';
  const original = db.doc('privateRecords/' + applicant + '/records/' + recordId);
  const policy = db.doc('studentConsents/' + applicant);
  const shared = classroom(first.id).collection('sharedRecords').doc(recordId);
  const activity = classroom(first.id).collection('activities').doc('requests-lesson');
  const submission = activity.collection('submissions').doc(recordId);
  const manager = await browser.newPage();
  try {
    await auth.setCustomUserClaims(applicant, { role: 'student' });
    const membership = { role: 'student', status: 'active', updatedAt: Timestamp.now() };
    const record = {
      authorUid: applicant,
      title: '가상 비공개 기록',
      body: '동의 검증용 가상 내용',
      date: dateKey(),
      color: '#A8BFCF',
      colorName: '안개 파랑',
      emotions: ['편안해요'],
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    const setup = db.batch();
    setup.set(member(applicant, first.id), membership);
    setup.set(mirror(applicant, first.id), {
      ...membership,
      classId: first.id,
      className: first.name,
    });
    setup.set(original, record);
    setup.set(policy, studentConsentFixture({ teacher: true }));
    setup.set(activity, { title: '가상 활동' });
    await setup.commit();
    await login(page, applicant, 768);
    await checkAssignment(page, 'student', first);
    await refresh(page);
    const id = await submit(page, 'student-move', second);
    await login(manager, admin, 1440);
    await refresh(manager);
    await adminList(manager);
    const article = request(manager, id);
    await button(article, 'preview').press('Enter');
    await expect(button(article, 'approve')).toBeEnabled();
    await page.evaluate(id => {
      location.hash = '#/student/sharing/' + id;
    }, recordId);
    const share = page.locator('#sharing-form [name=shared]');
    const submitCopy = page.locator('#sharing-form [name=submitted]');
    const save = page.getByRole('button', { name: '공유 범위 저장' });
    await share.check();
    await submitCopy.check();
    await save.click();
    await expect.poll(async () => (await shared.get()).exists).toBe(true);
    await expect.poll(async () => (await submission.get()).data()?.active).toBe(true);
    await field(article, 'reason').fill('학급 정정 검토');
    await button(article, 'approve').press('Enter');
    await expect(manager.locator('#class-request-error')).toContainText('철회');
    await expect(article).not.toContainText(record.title);
    await expect(article).not.toContainText(record.body);
    await checkAssignment(page, 'student', first);
    expect((await db.doc('classRequests/' + id).get()).data().status).toBe('pending');
    expect((await member(applicant, second.id).get()).exists).toBe(false);

    await share.uncheck();
    await save.click();
    await expect.poll(async () => (await shared.get()).exists).toBe(false);
    await refresh(manager);
    await button(article, 'preview').press('Enter');
    await expect(manager.locator('#class-request-error')).toContainText('철회');
    await checkAssignment(page, 'student', first);
    await submitCopy.uncheck();
    await save.click();
    await expect.poll(async () => (await submission.get()).data()?.active).toBe(false);
    await page.locator('.main-nav a[href="#/student/home"]').click();
    await decide(manager, id, '철회 후 학급 정정 확인');
    await result(page, id, 'approved', '철회 후 학급 정정 확인');
    await checkAssignment(page, 'student', second);
    expect((await original.get()).data()).toEqual(record);
    expect((await submission.get()).data()).toMatchObject({ active: false, body: record.body });
  } finally {
    await manager.close();
    const cleanup = db.batch();
    for (const ref of [shared, submission, activity, original, policy]) cleanup.delete(ref);
    await cleanup.commit();
  }
});

test('the open account menu survives a late class request list', async ({ page }) => {
  const delayed = Promise.withResolvers();
  const started = Promise.withResolvers();
  await page.route(
    '**/.netlify/functions/class-requests',
    async route => {
      const response = await route.fetch();
      started.resolve();
      await delayed.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  try {
    await login(page, admin, 768);
    await started.promise;
    const menu = page.locator('details.account-menu');
    await menu.locator('summary').press('Enter');
    await expect(menu).toHaveJSProperty('open', true);
    const logout = menu.locator('[data-action="logout"]');
    await logout.focus();
    delayed.resolve();
    await expect(button(page, 'refresh')).toBeEnabled();
    await expect(menu).toHaveJSProperty('open', true);
    await expect(menu.locator('[data-action=google-link]')).toBeVisible();
    await expect(logout).toBeFocused();
  } finally {
    delayed.resolve();
  }
});
test('simultaneous applications reserve one slot and a cancellation invalidates an open administrator preview', async ({
  page,
  browser,
}) => {
  const manager = await browser.newPage();
  try {
    await login(page, applicant, 360);
    const replies = await Promise.all(
      ['teacher-role', 'student-role'].map(kind => api(page, { action: 'submit', kind })),
    );
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    const rows = await db.collection('classRequests').where('uid', '==', applicant).get();
    expect(rows.size).toBe(1);
    const id = rows.docs[0].id;
    await login(manager, admin, 1440);
    await refresh(manager);
    await adminList(manager);
    const card = request(manager, id);
    await button(card, 'preview').click();
    await expect(card).toHaveAttribute('id', 'class-request-preview');
    await field(card, 'reason').fill('신규 확인');
    expect(
      (await api(manager, { action: 'approve', review: '0'.repeat(64), reason: '신규 확인', id }))
        .status,
    ).toBe(409);
    await refresh(page);
    await button(request(page, id), 'cancel').click();
    await expect(request(page, id)).toHaveAttribute('data-status', 'cancelled');
    await button(card, 'approve').click();
    await expect(manager.locator('#class-request-error')).toContainText('취소');
    expect((await auth.getUser(applicant)).customClaims.role).toBeUndefined();
    expect((await approvalReference(db, applicant).get()).exists).toBe(false);
  } finally {
    await manager.close();
  }
});
