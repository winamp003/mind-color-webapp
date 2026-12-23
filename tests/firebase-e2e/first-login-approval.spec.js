// First-login self-report, one-step and bulk approval, teacher duties and the paper consent
// registry (docs/ROLES_AND_FIRST_LOGIN_20261220.md). Synthetic accounts on loopback emulators only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { approvalReference } from '../../server/user-approval-firebase.mjs';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';
import { composeKorean } from './helpers/korean-ime.js';
import { openAdminPage } from './helpers/admin-pages.js';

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

const app = initializeApp({ projectId }, 'first-login-approval-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const year = schoolYearOf();
const email = uid => uid + '@example.test';
// 고등학교 2학년 3반 of this school year: the class 2학년 03 (미래자동차과 1반 in the 2026 school
// class table, student numbers 203xx) is matched to.
const room = { name: '가상 2학년 3반', grade: 11, section: '3' };
const tableRoom = '2학년 미래자동차과 1반';
const roomLabel = '고등학교 2학년 · ' + room.name;
let prefix, admin, classId, users;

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
// A pending applicant has no role. The extra claim proves the approval keeps existing claims.
const applicant = (name, displayName) =>
  account(prefix + '-' + name, displayName, { fixturePermission: true });

test.beforeEach(async () => {
  prefix = 'firstlogin-' + randomUUID().slice(0, 8);
  users = [];
  admin = await account(prefix + '-admin', '가상 관리자', { role: 'admin' });
  classId = prefix + '-class';
  await db.doc('classes/' + classId).set({
    ...room,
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
    ['classOperations', 'actorUid', [admin]],
    ['staffChanges', 'actorUid', [admin]],
  ])
    for (const value of values) {
      const rows = await db.collection(collection).where(field, '==', value).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
  for (const uid of users) {
    batch.delete(approvalReference(db, uid));
    for (const path of ['schoolRoster/', 'paperConsents/', 'staffAssignments/'])
      batch.delete(db.doc(path + uid));
    batch.delete(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(uid))));
  }
  // C34 fixture of the paper consent test (no other test writes these).
  batch.delete(db.doc('learningCohorts/' + prefix + '-cohort'));
  batch.delete(db.doc('learningWorksheets/' + prefix + '-group-sheet'));
  await batch.commit();
  await db.recursiveDelete(db.doc('classes/' + classId));
  for (const uid of users) await db.recursiveDelete(db.doc('users/' + uid));
  await Promise.all(users.map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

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
}
// The pending applicant and the administrator both land on the request panel.
async function loginToRequests(page, uid, width) {
  await login(page, uid, width);
  await expect(page.locator('#class-requests')).toBeVisible();
}
const button = (scope, action) => scope.locator('[data-request-action="' + action + '"]');
const card = (page, id) => page.locator('article[data-request-id="' + id + '"]');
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
// The administrator's list shows one page of one tab (가입·승인 개편 v2, 3A): this test's
// applicants are found by searching the test prefix (in their emails), in the full card view.
const listed = page =>
  page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.action === 'list',
  );
async function adminList(page, tab = 'pending') {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  if ((await query.inputValue()) !== prefix) {
    await query.fill(prefix);
    const loaded = listed(page);
    await query.press('Enter');
    expect((await loaded).status()).toBe(200);
  }
  const tabButton = page.locator('#class-request-tab-' + tab);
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
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
async function shown(locator) {
  await expect(locator).toBeVisible();
  await expect(locator).toBeInViewport();
}
// The applicant's own token stays in the tab; only status and the server code come back.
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
      return { status: res.status, ok: data.ok === true, code: data.code || '' };
    },
    { body, endpoint },
  );
}
// Each applicant signs in in its own browser context and sends the same body the form sends.
async function applyByApi(browser, uid, profile) {
  const page = await browser.newPage();
  try {
    await loginToRequests(page, uid, 768);
    await expect(page.locator('#class-requests .first-login')).toBeVisible();
    const kind = 'grade' in profile ? 'student-role' : 'teacher-role';
    expect(await api(page, { action: 'submit', kind, profile })).toMatchObject({
      status: 200,
      ok: true,
    });
  } finally {
    await page.close();
  }
  const rows = await db.collection('classRequests').where('uid', '==', uid).get();
  expect(rows.size).toBe(1);
  return rows.docs[0].id;
}
async function expectStudentIn(uid, room) {
  const entry = { role: 'student', status: 'active' };
  expect((await db.doc('classes/' + room + '/members/' + uid).get()).data()).toMatchObject(entry);
  expect((await db.doc('users/' + uid + '/enrollments/' + room).get()).data()).toMatchObject({
    ...entry,
    classId: room,
  });
}
async function expectRoster(uid, profile) {
  expect((await db.doc('schoolRoster/' + uid).get()).data()).toMatchObject({
    uid,
    role: 'student',
    source: 'approval',
    updatedBy: admin,
    ...profile,
  });
}

test('a student fills the first-login form and the administrator approves it in two presses', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const student = await applicant('student', '가상 학생');
  // Paper consent is only shown to the administrator; it never blocks the approval (decision).
  await db.doc('paperConsents/' + student).set({
    uid: student,
    schoolYear: year,
    receivedOn: kstDateKey(),
    items: {
      homeroomRead: true,
      subjectEmotion: false,
      aiEvaluation: false,
      emotionWorksheet: false,
    },
    version: 1,
  });
  await loginToRequests(page, student, 360);
  const form = page.locator('#class-requests .first-login');
  await expect(form).toBeVisible();
  await expect(form.locator('#first-login-title')).toHaveText('처음 오셨네요');
  const preview = page.locator('#first-login-number-preview');
  await expect(preview).toHaveText('학년과 학과·반을 고르고 출석번호를 적으면 학번이 만들어져요.');
  await expect(preview).toHaveAttribute('aria-live', 'polite');
  // No entry year is asked: the server derives it from 학년.
  await expect(page.locator('#first-login-entryYear')).toHaveCount(0);
  const send = page.locator('[data-request-action="submit"][data-kind="student-role"]');
  await expect(send).toHaveText('승인 요청');

  // An empty form is not sent: the first wrong field takes the focus and the note explains it.
  await send.press('Enter');
  const grade = page.locator('#first-login-grade');
  await expect(page.locator('#first-login-error')).toHaveText('학년을 골라 주세요.');
  await expect(grade).toBeFocused();
  await expect(grade).toHaveAttribute('aria-invalid', 'true');
  await expect(grade).toHaveAttribute('aria-describedby', 'first-login-error');
  expect((await db.collection('classRequests').where('uid', '==', student).get()).empty).toBe(true);

  // 학년 → 학과·반 from this school year's class table (2학년 has 13 classes).
  const section = page.locator('#first-login-section');
  await expect(section).toBeDisabled();
  await grade.selectOption('2');
  await expect(section).toBeEnabled();
  await expect(section.locator('option')).toHaveCount(14);
  await section.selectOption('3');
  await expect(preview).toHaveText(tableRoom + ' · 출석번호를 적어 주세요.');

  // The student number is read back on its own line while typing; the field keeps its focus.
  const number = page.locator('#first-login-number');
  await number.focus();
  await page.keyboard.type('1');
  await expect(preview).toHaveText('학번 20301 · ' + tableRoom + ' 1번');
  await page.keyboard.type('2');
  await expect(preview).toHaveText('학번 20312 · ' + tableRoom + ' 12번');
  await expect(preview).toHaveAttribute('data-state', 'ok');
  await expect(number).toBeFocused();

  await send.press('Enter');
  const name = page.locator('#first-login-name');
  await expect(page.locator('#first-login-error')).toHaveText('이름을 적어 주세요.');
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await composeKorean(page, name, '김하늘');
  await expect(preview).toHaveText('학번 20312 · ' + tableRoom + ' 12번');
  await expect(name).toHaveValue('김하늘');
  await fits(page);
  await send.press('Enter');
  const pending = page.locator('article[data-status="pending"][data-kind="student-role"]');
  await expect(button(pending, 'cancel')).toBeEnabled();
  await expect(pending.locator('.request-profile')).toHaveText(
    '보낸 내용 · 김하늘 · 학번 20312 · ' + tableRoom + ' 12번',
  );
  await shown(page.locator('#class-request-message'));
  await fits(page);
  const id = await pending.getAttribute('data-request-id');
  const stored = (await db.doc('classRequests/' + id).get()).data();
  expect(stored).toMatchObject({ uid: student, kind: 'student-role', status: 'pending' });
  expect(stored.profile).toEqual({
    schoolYear: year,
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '김하늘',
  });
  // The self-report is request data only: no role, no class until the administrator confirms.
  expect((await auth.getUser(student)).customClaims).toEqual({ fixturePermission: true });
  expect((await db.doc('classes/' + classId + '/members/' + student).get()).exists).toBe(false);

  const manager = await browser.newPage();
  try {
    await loginToRequests(manager, admin, 1440);
    await expect(manager.locator('main h1')).toHaveText('오늘 할 일');
    await refresh(manager);
    await adminList(manager);
    const row = card(manager, id);
    await expect(row.locator('.request-profile')).toHaveText(
      '김하늘 · 학번 20312 · ' + tableRoom + ' 12번',
    );
    await expect(row.locator('#request-label-' + id)).toHaveText(
      '학번 20312 · ' + tableRoom + ' 12번',
    );
    await expect(row).toContainText('입학년도 ' + (year - 1));
    await expect(row).toContainText(email(student));
    // The matching class of this school year is chosen for the administrator, marked 추천.
    await expect(row.locator('#request-class-' + id)).toHaveValue(classId);
    await expect(row.locator('#request-class-' + id + ' option:checked')).toContainText('(추천)');
    await expect(row).toContainText('학번의 학년·학과·반과 맞는 올해 학급을 골라 두었어요.');
    // The one exact match needs no extra confirmation.
    await expect(row.locator('#request-confirm-' + id)).toHaveCount(0);
    await expect(row).not.toContainText('입학년도와 학년이 맞지 않아요.');
    await expect(row.locator('.request-paper')).toHaveText(
      '종이 동의서 · ' + kstDateKey() + ' 받음 · 담임 열람',
    );
    await expect(row.locator('#request-reason-' + id)).toHaveAttribute(
      'placeholder',
      '비워 두면 ‘입력한 학교 정보 확인’으로 보내요',
    );

    // Keyboard only: 확인하고 승인 → (focus moves to the preview) → reason → 승인 확정.
    const confirm = button(row, 'preview');
    await expect(confirm).toHaveText('확인하고 승인');
    await confirm.press('Enter');
    const opened = manager.locator('#class-request-preview');
    await expect(opened).toHaveAttribute('data-request-id', id);
    await expect(opened).toBeFocused();
    await shown(opened);
    await expect(opened).toContainText('현재 상태');
    await expect(opened).toContainText('승인 대기');
    await expect(opened).toContainText('승인 후');
    await expect(opened).toContainText('학생 · ' + year + '학년도 · ' + roomLabel);
    await expect(opened).toContainText('학번 20312 · ' + tableRoom);
    await expect(opened).toContainText('함께 처리돼요 · 이름·학번 저장 / 학급 배정');
    await manager.keyboard.press('Tab');
    await expect(manager.locator('#request-reason-' + id)).toBeFocused();
    await manager.keyboard.press('Tab');
    const approve = button(opened, 'approve');
    await expect(approve).toHaveText('승인 확정');
    await expect(approve).toBeFocused();
    await manager.keyboard.press('Enter');
    const done = manager.locator('#class-request-message');
    await expect(done).toContainText('승인을 완료했어요.');
    await expect(done).toContainText('이름·학번 저장·학급 배정까지 마쳤어요.');
    await shown(done);
    await fits(manager);
    // The approved request leaves 승인 대기 for 승인됨.
    await expect(row).toHaveCount(0);
    await adminList(manager, 'approved');
    await expect(row).toHaveAttribute('data-status', 'approved');
    await expect(row).toContainText('입력한 학교 정보 확인');
  } finally {
    await manager.close();
  }

  expect((await auth.getUser(student)).customClaims).toEqual({
    fixturePermission: true,
    role: 'student',
  });
  expect((await db.doc('classRequests/' + id).get()).data()).toMatchObject({
    status: 'approved',
    reason: '입력한 학교 정보 확인',
    followUps: { roster: 'done', classroom: 'done' },
  });
  await expectRoster(student, {
    name: '김하늘',
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
  });
  await expectStudentIn(student, classId);
  const history = await db
    .collection('staffChanges')
    .where('actorUid', '==', admin)
    .where('targetUid', '==', student)
    .get();
  expect(history.docs.map(doc => doc.data().type)).toEqual(['approval']);
  expect(JSON.stringify(history.docs[0].data())).not.toContain('김하늘');

  // The student sees the new role and class after 권한 다시 확인.
  await page.locator('[data-action="refresh-role"]').click();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.footer-status')).toContainText(room.name);
  await fits(page);
});

test('the administrator corrects a name and a class and approves two students at once', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  const matched = await applicant('bulk-matched', '가상 학생 하나');
  const unmatched = await applicant('bulk-unmatched', '가상 학생 둘');
  const teacher = await applicant('bulk-teacher', '가상 선생님');
  const first = await applyByApi(browser, matched, {
    grade: 2,
    section: 3,
    number: 1,
    name: '가상 학생 하나',
  });
  // 2학년 04 (스마트자동화과 1반) has no class document: the student cannot be approved yet.
  const second = await applyByApi(browser, unmatched, {
    grade: 2,
    section: 4,
    number: 15,
    name: '가상 학생 셋',
  });
  const teacherRequest = await applyByApi(browser, teacher, {
    name: '가상 선생님',
    homeroom: null,
    subjects: [{ name: '전기전자', classes: [{ grade: 2, section: 3 }] }],
  });

  await loginToRequests(page, admin, 360);
  await refresh(page);
  await adminList(page);
  for (const id of [first, second])
    await expect(card(page, id)).toHaveAttribute('data-status', 'pending');
  // Teacher signups are never approved in bulk; their subject classes are suggested instead.
  await expect(page.locator('#request-select-' + teacherRequest)).toHaveCount(0);
  await expect(
    card(page, teacherRequest).locator('#request-subject-' + teacherRequest + '-0-' + classId),
  ).toBeChecked();
  await expect(card(page, teacherRequest)).toContainText('비담임교사로 신청했어요.');
  // No class for 2학년 04: no class to pick, no bulk selection, one by one after a fix.
  await expect(card(page, second)).toContainText(
    '맞는 학급이 아직 없어요. 학급 메뉴의 학급 확인에서 먼저 만들어 주세요.',
  );
  await expect(page.locator('#request-class-' + second)).toHaveValue('');
  await expect(page.locator('#request-select-' + second)).toHaveCount(0);
  await expect(card(page, second).locator('.request-select-blocked')).toHaveText(
    '학급 확인 필요 · 한 명씩 확인하고 승인해 주세요',
  );

  // 입력 내용 고치기: the corrected name and 학과·반 go with the preview and the approval.
  const edit = page.locator('#request-edit-' + second);
  await expect(edit).toHaveText('입력 내용 고치기');
  await edit.press('Enter');
  await expect(edit).toHaveAttribute('aria-expanded', 'true');
  const corrected = page.locator('#request-edit-name-' + second);
  await expect(corrected).toBeFocused();
  await corrected.fill('');
  await composeKorean(page, corrected, '가상 학생 둘');
  await page.locator('#request-edit-section-' + second).selectOption('3');
  // The corrected 학과·반 is matched to the class of this school year.
  await expect(page.locator('#request-label-' + second)).toHaveText(
    '학번 20315 · ' + tableRoom + ' 15번',
  );
  await expect(page.locator('#request-class-' + second)).toHaveValue(classId);

  // Keyboard only: tick both students, preview them together, then confirm.
  for (const id of [first, second]) {
    const tick = page.locator('#request-select-' + id);
    await tick.focus();
    await page.keyboard.press('Space');
    await expect(tick).toBeChecked();
  }
  await expect(page.locator('.request-bulk-bar')).toContainText('선택 2명');
  const start = page.locator('#class-request-bulk-start');
  await expect(start).toHaveText('선택한 2명 한꺼번에 확인');
  await start.press('Enter');
  const bulk = page.locator('#class-request-bulk');
  await expect(bulk).toBeFocused();
  await shown(bulk);
  await expect(bulk.locator('li[data-state="ready"]')).toHaveCount(2);
  await expect(bulk).toContainText(
    '가상 학생 하나 · 학번 20301 · ' +
      tableRoom +
      ' 1번 · ' +
      year +
      '학년도 · ' +
      roomLabel +
      ' 배정',
  );
  await expect(bulk).toContainText(
    '가상 학생 둘 · 학번 20315 · ' +
      tableRoom +
      ' 15번 · ' +
      year +
      '학년도 · ' +
      roomLabel +
      ' 배정',
  );
  await expect(bulk).not.toContainText('가상 학생 셋');
  await expect(bulk).not.toContainText('가상 선생님');
  await fits(page);
  const confirm = bulk.locator('[data-request-action="bulk-approve"]');
  await expect(confirm).toHaveText('2명 승인 확정');
  await confirm.press('Enter');
  const done = page.locator('#class-request-bulk .request-bulk-counts');
  await expect(done).toHaveText('선택한 2명 중 2명을 승인했어요.');
  await expect(page.locator('#class-request-bulk [data-outcome="complete"]')).toContainText(
    '배정까지 완료 · 2명',
  );
  await shown(done);
  await fits(page);
  // The approved students leave 승인 대기; the teacher stays there.
  for (const id of [first, second]) await expect(card(page, id)).toHaveCount(0);
  await expect(card(page, teacherRequest)).toHaveAttribute('data-status', 'pending');
  await adminList(page, 'approved');
  for (const id of [first, second])
    await expect(card(page, id)).toHaveAttribute('data-status', 'approved');

  for (const uid of [matched, unmatched])
    expect((await auth.getUser(uid)).customClaims).toEqual({
      fixturePermission: true,
      role: 'student',
    });
  expect((await auth.getUser(teacher)).customClaims).toEqual({ fixturePermission: true });
  await expectStudentIn(matched, classId);
  await expectStudentIn(unmatched, classId);
  await expectRoster(matched, { name: '가상 학생 하나', grade: 2, section: 3, number: 1 });
  await expectRoster(unmatched, {
    name: '가상 학생 둘',
    studentNumber: '20315',
    grade: 2,
    section: 3,
    number: 15,
  });
  for (const id of [first, second])
    expect((await db.doc('classRequests/' + id).get()).data()).toMatchObject({
      status: 'approved',
      reason: '입력한 학교 정보 확인',
    });
});

// The common case: a whole class signs up and the administrator approves it in one go. Each
// approval assigns the suggested class, so every approval after the first sees a newer class
// version than the bulk preview did. The documented behaviour is that all of them are approved.
test('two students of the same class are approved at once into the suggested class', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  const one = await applicant('same-one', '가상 같은 반 하나');
  const two = await applicant('same-two', '가상 같은 반 둘');
  const ids = [
    await applyByApi(browser, one, { grade: 2, section: 3, number: 5, name: '가상 같은 반 하나' }),
    await applyByApi(browser, two, { grade: 2, section: 3, number: 6, name: '가상 같은 반 둘' }),
  ];
  await loginToRequests(page, admin, 1440);
  await refresh(page);
  await adminList(page);
  for (const id of ids) {
    await expect(page.locator('#request-class-' + id)).toHaveValue(classId);
    await page.locator('#request-select-' + id).check();
  }
  await page.locator('#class-request-bulk-start').press('Enter');
  const bulk = page.locator('#class-request-bulk');
  await expect(bulk.locator('li[data-state="ready"]')).toHaveCount(2);
  await expect(bulk.locator('[data-request-action="bulk-approve"]')).toHaveText('2명 승인 확정');
  await bulk.locator('[data-request-action="bulk-approve"]').press('Enter');
  await expect(page.locator('#class-request-bulk .request-bulk-counts')).toHaveText(
    '선택한 2명 중 2명을 승인했어요.',
  );
  for (const uid of [one, two]) {
    expect((await auth.getUser(uid)).customClaims.role).toBe('student');
    await expectStudentIn(uid, classId);
  }
});

test('the administrator assigns a subject duty and records paper consent for a class', async ({
  page,
}) => {
  test.setTimeout(120000);
  const teacher = await account(prefix + '-teacher', '가상 교과 선생님', { role: 'teacher' });
  const students = [];
  for (const [index, name] of ['가상 동의 학생 하나', '가상 동의 학생 둘'].entries()) {
    const uid = await account(prefix + '-consent-' + index, name, { role: 'student' });
    const membership = { role: 'student', status: 'active', updatedAt: Timestamp.now() };
    await db
      .doc('classes/' + classId + '/members/' + uid)
      .set({ ...membership, displayName: name });
    await db.doc('users/' + uid + '/enrollments/' + classId).set({
      ...membership,
      classId,
      className: room.name,
    });
    await db.doc('schoolRoster/' + uid).set({
      uid,
      role: 'student',
      name,
      grade: 2,
      section: 3,
      number: index + 1,
      source: 'approval',
      updatedAt: Date.now(),
    });
    students.push(uid);
  }
  // C34: a group run that links both students to one emotion group. Saving the second form
  // without 감정 학습지 활용 takes that student out of it in the same transaction
  // (server/staff-firebase.mjs cohortWithdrawals); the first form keeps the item and its link.
  const runId = prefix + '-cohort',
    sheetId = prefix + '-group-sheet';
  await db.doc('learningCohorts/' + runId).set({
    id: runId,
    kind: 'group',
    classId,
    ownerUid: teacher,
    revision: 2,
    counts: { total: 2, consented: 2, included: 2, basic: 0 },
    memberUids: [...students],
    members: { included: [...students], basic: [] },
    proposal: {
      origin: 'mock',
      groups: [
        { id: 'g1', members: [...students], preset: 'gentle', moodLabel: '차분한 편', common: [] },
      ],
    },
    decision: {
      groups: [{ id: 'g1', name: '그룹 1', members: [...students], preset: 'gentle' }],
      basic: [],
    },
    worksheets: [{ id: sheetId, groupId: 'g1', name: '그룹 1', preset: 'gentle', members: 2 }],
  });
  await db.doc('learningWorksheets/' + sheetId).set({
    id: sheetId,
    classId,
    cohort: { kind: 'group', runId, groupId: 'g1', members: [...students] },
  });

  await login(page, admin, 1440);
  await expect(page.locator('main h1')).toHaveText('오늘 할 일');
  await openAdminPage(page, 'staff');
  await expect(page.locator('main h1')).toHaveText('교사 업무');
  const query = page.locator('#staff-query');
  await expect(query).toBeVisible();
  await query.fill(teacher);
  const row = page.locator('li.staff-teacher[data-uid="' + teacher + '"]');
  await expect(page.locator('li.staff-teacher')).toHaveCount(1);
  await expect(row).toContainText('가상 교과 선생님');
  await expect(row.locator('.staff-duty-tags')).toContainText('교과없음');

  // Keyboard only: 교과 → subject name (Korean IME) → class → 미리보기 → 바꾸기 확정.
  await page.locator('#staff-edit-' + teacher + '-subjects').press('Enter');
  const subject = page.locator('#staff-subject-name-0');
  await expect(subject).toBeFocused();
  await composeKorean(page, subject, '전기전자');
  const pick = page.locator('#staff-subject-class-0-' + classId);
  await pick.focus();
  await page.keyboard.press('Space');
  await expect(pick).toBeChecked();
  await page.locator('#staff-preview-button').press('Enter');
  const preview = page.locator('#staff-preview');
  await expect(preview).toContainText('교과 · 지금');
  await expect(preview).toContainText('교과 · 바꾼 뒤');
  await expect(preview).toContainText('전기전자 (' + roomLabel + ')');
  const apply = page.locator('#staff-apply');
  await expect(apply).toHaveText('바꾸기 확정');
  await expect(apply).toBeFocused();
  await shown(apply);
  // The preview grants nothing yet.
  expect((await db.doc('staffAssignments/' + teacher).get()).exists).toBe(false);
  await page.keyboard.press('Enter');
  const message = page.locator('#staff-message');
  await expect(message).toHaveText('업무를 바꿨어요. 관리 이력에 기록했어요.');
  await expect(message).toBeFocused();
  await shown(message);
  await expect(row.locator('.staff-duty-tags')).toContainText('전기전자 (' + roomLabel + ')');
  await fits(page);
  expect((await db.doc('staffAssignments/' + teacher).get()).data()).toMatchObject({
    uid: teacher,
    subjects: [{ subject: '전기전자', classIds: [classId] }],
    subjectClassIds: [classId],
    counselor: false,
    tempAdmin: null,
    version: 1,
    updatedBy: admin,
  });
  // A subject duty never creates a class teacher membership (it reads emotions through the server).
  expect((await db.doc('classes/' + classId + '/members/' + teacher).get()).exists).toBe(false);
  expect((await db.collection('users/' + teacher + '/enrollments').get()).empty).toBe(true);
  const duty = await db
    .collection('staffChanges')
    .where('actorUid', '==', admin)
    .where('targetUid', '==', teacher)
    .get();
  expect(duty.docs.map(doc => doc.data().type)).toEqual(['duty']);
  expect(duty.docs[0].data().summary.kind).toBe('subjects');

  // The same duty again is refused by the server before anything is written.
  await page.locator('#staff-edit-' + teacher + '-subjects').press('Enter');
  await page.locator('#staff-preview-button').press('Enter');
  const refused = page.locator('#staff-editor-error');
  await expect(refused).toHaveText('지금과 같은 내용이에요. 바꿀 내용을 골라 주세요.');
  await expect(refused).toBeFocused();
  await expect(page.locator('#staff-apply')).toHaveCount(0);
  expect((await db.doc('staffAssignments/' + teacher).get()).data().version).toBe(1);

  // Paper consent registry on a phone: row "모두" for one student, one item for the other.
  await page.setViewportSize({ width: 360, height: 800 });
  await openAdminPage(page, 'consents');
  await expect(page.locator('main h1')).toHaveText('동의서');
  const picker = page.locator('#paper-consent-class');
  await expect(picker.locator('option[value="' + classId + '"]')).toHaveCount(1);
  await picker.selectOption(classId);
  const [full, partial] = students;
  for (const uid of students) {
    await expect(page.locator('tr[data-uid="' + uid + '"]')).toBeVisible();
    await expect(page.locator('tr[data-uid="' + uid + '"] td.record-meta')).toHaveText('기록 없음');
  }
  await expect(page.locator('tr[data-uid="' + full + '"] th')).toContainText('2학년 3반 1번');
  await expect(page.locator('#paper-consent-date')).toHaveValue(kstDateKey());
  await page.locator('#paper-row-' + full).press('Enter');
  for (const key of ['homeroomRead', 'subjectEmotion', 'aiEvaluation', 'emotionWorksheet'])
    await expect(page.locator('#paper-' + full + '-' + key)).toBeChecked();
  const single = page.locator('#paper-' + partial + '-homeroomRead');
  await single.focus();
  await page.keyboard.press('Space');
  await expect(single).toBeChecked();
  await expect(page.locator('#paper-' + partial + '-aiEvaluation')).not.toBeChecked();
  const save = page.locator('#paper-consent-save');
  await expect(save).toHaveText('표시한 2명 저장');
  await save.press('Enter');
  const saved = page.locator('#paper-consent-message');
  await expect(saved).toHaveText('2명의 동의서를 저장했어요.');
  await expect(saved).toBeFocused();
  await shown(saved);
  for (const uid of students)
    await expect(page.locator('tr[data-uid="' + uid + '"] td.record-meta')).toHaveText(
      kstDateKey() + ' 받음',
    );
  // The wide table scrolls inside its own region, never the page.
  await fits(page);
  const stored = uid => db.doc('paperConsents/' + uid).get();
  expect((await stored(full)).data()).toMatchObject({
    uid: full,
    schoolYear: year,
    receivedOn: kstDateKey(),
    items: { homeroomRead: true, subjectEmotion: true, aiEvaluation: true, emotionWorksheet: true },
    version: 1,
    updatedBy: admin,
  });
  expect((await stored(partial)).data()).toMatchObject({
    items: {
      homeroomRead: true,
      subjectEmotion: false,
      aiEvaluation: false,
      emotionWorksheet: false,
    },
  });
  // The run and the group worksheet no longer link the withdrawn student; the other stays.
  const run = (await db.doc('learningCohorts/' + runId).get()).data();
  expect(run.memberUids).toEqual([full]);
  expect(run.members).toEqual({ included: [full], basic: [partial] });
  expect(run.proposal.groups[0].members).toEqual([full]);
  expect(run.decision.groups[0].members).toEqual([full]);
  expect(run.decision.basic).toEqual([partial]);
  expect(run.late).toEqual([partial]);
  expect(run.worksheets[0].members).toBe(1);
  expect((await db.doc('learningWorksheets/' + sheetId).get()).data().cohort.members).toEqual([
    full,
  ]);
  const consentLog = await db
    .collection('staffChanges')
    .where('actorUid', '==', admin)
    .where('type', '==', 'consent')
    .get();
  expect(consentLog.docs.map(doc => doc.data().targetUid).sort()).toEqual([...students].sort());

  // 관리 이력 lists both changes by name, without any record content.
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdminPage(page, 'history');
  const list = page.locator('#staff-history .staff-history-list');
  await expect(list.locator('li', { hasText: '가상 교과 선생님' }).first()).toContainText(
    '교과 · 전기전자',
  );
  await expect(list.locator('li', { hasText: '가상 동의 학생 하나' }).first()).toContainText(
    '동의서 ' + kstDateKey() + ' · 담임 열람, 교과담임 감정 열람, AI 평가 활용, 감정 학습지 활용',
  );
  await expect(list.locator('li', { hasText: '가상 동의 학생 둘' }).first()).toContainText(
    '동의서 ' + kstDateKey() + ' · 담임 열람',
  );
});
