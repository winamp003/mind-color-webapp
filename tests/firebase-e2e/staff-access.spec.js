// Teacher duty reads through the staff-access server (docs/ROLES_AND_FIRST_LOGIN_20261220.md §4–§6):
// 담임 (paper consent 담임 열람), 교과담임 (교과담임 감정 열람, emotions only) and the temporary
// administrator (inside the appointed period, every active student, decision D5). Every read writes
// a content-free staffAccessLogs entry, and Firestore Rules still keep privateRecords owner-only.
// Synthetic loopback accounts only; duties and consents are written with the Admin SDK the same way
// the staff-admin server stores them (server/staff-firebase.mjs).
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { dateKey } from '../../src/data.js';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/staff-access';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'staff-access-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
test.afterAll(async () => deleteApp(app));

const DAY = 86400000;
const CLASS_NAME = '가상 담임 열람 학급';
const NAMES = { consenting: '가상 동의 학생', unconsented: '가상 미동의 학생' };
const CONSENTING_RECORD = {
  title: '동의서로만 열리는 가상 비공개 기록',
  body: '담임 열람 동의가 있을 때만 서버가 보여 주는 가상 글이에요.',
  color: '#EACF88',
  colorName: '햇살 노랑',
  emotions: ['기뻐요', '편안해요'],
};
const UNCONSENTED_RECORD = {
  title: '동의서가 없는 학생의 가상 비공개 기록',
  body: '임시 관리자 기간에만 서버가 보여 주는 가상 글이에요.',
  color: '#B5C5A2',
  colorName: '풀잎 초록',
  emotions: ['속상해요'],
};
// An access log keeps who, when, which duty, class and student, and how many. Nothing else.
const LOG_KEYS = ['id', 'at', 'actorUid', 'duty', 'action', 'classId', 'targetUid', 'count'];
const email = uid => uid + '@example.test';
const month = () => kstDateKey().slice(0, 7);
let ids;

const paperConsent = (uid, items) => ({
  uid,
  schoolYear: schoolYearOf(),
  receivedOn: kstDateKey(),
  items: {
    homeroomRead: false,
    subjectEmotion: false,
    aiEvaluation: false,
    emotionWorksheet: false,
    ...items,
  },
  version: 1,
  updatedAt: Date.now(),
  updatedBy: 'fixture',
});
const assignment = (uid, extra) => ({
  uid,
  subjects: [],
  subjectClassIds: [],
  counselor: false,
  tempAdmin: null,
  version: 1,
  updatedAt: Date.now(),
  updatedBy: 'fixture',
  ...extra,
});

test.beforeEach(async () => {
  const prefix = 'staff-' + randomUUID().slice(0, 8);
  ids = {
    classId: prefix + '-class',
    homeroom: prefix + '-homeroom',
    subject: prefix + '-subject',
    temp: prefix + '-temp',
    consenting: prefix + '-consenting',
    unconsented: prefix + '-unconsented',
    consentingRecord: prefix + '-consenting-record',
    unconsentedRecord: prefix + '-unconsented-record',
  };
  const people = [
    [ids.homeroom, 'teacher', '가상 담임 선생님'],
    [ids.subject, 'teacher', '가상 교과 선생님'],
    [ids.temp, 'teacher', '가상 심사 선생님'],
    [ids.consenting, 'student', NAMES.consenting],
    [ids.unconsented, 'student', NAMES.unconsented],
  ];
  for (const [uid, role, displayName] of people) {
    await auth.createUser({
      uid,
      email: email(uid),
      displayName,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(uid, { role });
  }
  const now = Timestamp.now();
  const batch = db.batch();
  batch.set(db.doc('classes/' + ids.classId), {
    name: CLASS_NAME,
    grade: 11,
    year: schoolYearOf(),
    section: '3',
    status: 'active',
    version: 1,
    consentEpoch: 0,
  });
  const join = (uid, role, displayName) => {
    batch.set(db.doc('classes/' + ids.classId + '/members/' + uid), {
      role,
      status: 'active',
      displayName,
      updatedAt: now,
    });
    batch.set(db.doc('users/' + uid + '/enrollments/' + ids.classId), {
      classId: ids.classId,
      className: CLASS_NAME,
      role,
      status: 'active',
      updatedAt: now,
    });
  };
  join(ids.homeroom, 'teacher', '가상 담임 선생님');
  for (const [key, number] of [
    ['consenting', 1],
    ['unconsented', 2],
  ]) {
    const uid = ids[key];
    join(uid, 'student', NAMES[key]);
    batch.set(db.doc('users/' + uid), { displayName: NAMES[key], createdAt: now, updatedAt: now });
    batch.set(db.doc('schoolRoster/' + uid), {
      uid,
      role: 'student',
      name: NAMES[key],
      grade: 2,
      section: 3,
      number,
      source: 'fixture',
      updatedAt: Date.now(),
      updatedBy: 'fixture',
    });
  }
  for (const [uid, id, data] of [
    [ids.consenting, ids.consentingRecord, CONSENTING_RECORD],
    [ids.unconsented, ids.unconsentedRecord, UNCONSENTED_RECORD],
  ])
    batch.set(db.doc('privateRecords/' + uid + '/records/' + id), {
      ...data,
      authorUid: uid,
      date: dateKey(),
      createdAt: now,
      updatedAt: now,
    });
  // 담임 열람 and 교과담임 감정 열람 for one student; no paper consent at all for the other.
  batch.set(
    db.doc('paperConsents/' + ids.consenting),
    paperConsent(ids.consenting, { homeroomRead: true, subjectEmotion: true }),
  );
  await batch.commit();
});

test.afterEach(async () => {
  const teachers = [ids.homeroom, ids.subject, ids.temp];
  const everyone = [...teachers, ids.consenting, ids.unconsented];
  const batch = db.batch();
  for (const uid of teachers) {
    const logs = await db.collection('staffAccessLogs').where('actorUid', '==', uid).get();
    for (const doc of logs.docs) batch.delete(doc.ref);
    batch.delete(db.doc('staffAssignments/' + uid));
  }
  for (const uid of everyone)
    for (const path of ['paperConsents/', 'schoolRoster/', 'studentConsents/'])
      batch.delete(db.doc(path + uid));
  await batch.commit();
  await db.recursiveDelete(db.doc('classes/' + ids.classId));
  for (const uid of everyone) {
    await db.recursiveDelete(db.doc('privateRecords/' + uid));
    await db.recursiveDelete(db.doc('users/' + uid));
  }
  await Promise.all(everyone.map(uid => auth.deleteUser(uid)));
});

async function login(page, uid, width, label) {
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
  await expect(page.locator('.account-role')).toHaveText(label);
}
// The duty menu appears once the server confirmed the duty. Opened with the keyboard.
async function openDuty(page, path) {
  const link = page.locator('.main-nav a[href="#/teacher/' + path + '"]');
  await expect(link).toBeVisible();
  await link.press('Enter');
  await expect(link).toHaveAttribute('aria-current', 'page');
}
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// Status and counts only. The emulator token stays in the browser tab.
async function staffApi(page, body) {
  return page.evaluate(
    async ({ body, endpoint }) => {
      const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      return {
        status: response.status,
        code: typeof data.code === 'string' ? data.code : '',
        records: Array.isArray(data.records) ? data.records.length : null,
      };
    },
    { body, endpoint },
  );
}
// A direct Firestore REST read with the signed-in browser's own emulator token, so the deployed
// Rules decide (not the staff-access server). Only the status leaves the browser.
async function firestoreStatus(page, path) {
  return page.evaluate(async path => {
    const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
    const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
    const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
    const response = await fetch(
      'http://127.0.0.1:8080/v1/projects/demo-mind-color/databases/(default)/documents/' + path,
      { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' },
    );
    return response.status;
  }, path);
}
async function accessLogs(uid) {
  const rows = await db.collection('staffAccessLogs').where('actorUid', '==', uid).get();
  return rows.docs.map(doc => doc.data());
}
function expectNoContent(rows) {
  const secrets = [
    ...Object.values(NAMES),
    CONSENTING_RECORD.title,
    CONSENTING_RECORD.body,
    CONSENTING_RECORD.colorName,
    UNCONSENTED_RECORD.title,
    UNCONSENTED_RECORD.body,
    UNCONSENTED_RECORD.colorName,
    '기뻐요',
    '편안해요',
    '속상해요',
  ];
  for (const row of rows) {
    expect(Object.keys(row).filter(key => !LOG_KEYS.includes(key))).toEqual([]);
    const text = JSON.stringify(row);
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
}
async function expectPrivateRecordsClosed(page) {
  for (const path of [
    'privateRecords/' + ids.consenting + '/records/' + ids.consentingRecord,
    'privateRecords/' + ids.consenting + '/records',
    'privateRecords/' + ids.unconsented + '/records/' + ids.unconsentedRecord,
  ])
    expect(await firestoreStatus(page, path)).toBe(403);
}

test('the homeroom teacher reads a consenting student’s private record in 우리 반 기록, never one without paper consent', async ({
  page,
}) => {
  await login(page, ids.homeroom, 360, '교사');
  await openDuty(page, 'homeroom');
  const section = page.locator('#duty-homeroom');
  await expect(section.locator('.duty-class-name')).toContainText(CLASS_NAME);
  await expect(section).toContainText('동의서를 낸 학생 1명 / 전체 2명');
  const open = section.locator(
    'button[data-duty-action="student"][data-uid="' + ids.consenting + '"]',
  );
  await expect(open).toBeEnabled();
  const locked = section.locator('li.duty-student', { hasText: NAMES.unconsented });
  await expect(locked).toContainText('종이 동의서가 없어 볼 수 없어요');
  await expect(locked.locator('button')).toHaveCount(0);
  // 우리 반 한눈에 counts the consenting student's private record and shows no writing.
  await expect(section.locator('.homeroom-stats')).toContainText('동의서 1명 중');
  for (const secret of [CONSENTING_RECORD.title, UNCONSENTED_RECORD.title, UNCONSENTED_RECORD.body])
    await expect(page.locator('#app')).not.toContainText(secret);
  await fits(page);

  await open.press('Enter');
  const detail = page.locator('#duty-detail');
  await expect(detail.locator('h2')).toContainText(NAMES.consenting);
  await expect(detail.locator('h2')).toContainText('2학년 3반 1번');
  const record = detail.locator('li.duty-record');
  await expect(record).toHaveCount(1);
  await expect(record.locator('h3')).toHaveText(CONSENTING_RECORD.title);
  await expect(record.locator('.duty-body')).toHaveText(CONSENTING_RECORD.body);
  await expect(record.locator('.duty-color')).toContainText(CONSENTING_RECORD.colorName);
  await expect(record.locator('.duty-emotions .tag')).toHaveText(CONSENTING_RECORD.emotions);
  await expect(detail.locator('h2')).toBeInViewport();
  for (const secret of [UNCONSENTED_RECORD.title, UNCONSENTED_RECORD.body])
    await expect(page.locator('#app')).not.toContainText(secret);
  await fits(page);
  await detail.locator('[data-duty-action="close"]').press('Enter');
  await expect(open).toBeVisible();

  // The server refuses the student without paper consent, and logs nothing for the refusal.
  expect(
    await staffApi(page, {
      action: 'homeroom-student',
      classId: ids.classId,
      uid: ids.unconsented,
      month: month(),
    }),
  ).toMatchObject({ status: 403, code: 'CONSENT_REQUIRED', records: null });
  const logs = await accessLogs(ids.homeroom);
  expect(logs.map(row => row.action)).toEqual(
    expect.arrayContaining(['homeroom-class', 'homeroom-summary', 'homeroom-student']),
  );
  const reads = logs.filter(row => row.action === 'homeroom-student');
  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({
    duty: 'homeroom',
    classId: ids.classId,
    targetUid: ids.consenting,
    count: 1,
  });
  expect(logs.find(row => row.action === 'homeroom-class')).toMatchObject({
    duty: 'homeroom',
    targetUid: null,
    count: 1,
  });
  expect(logs.some(row => row.targetUid === ids.unconsented)).toBe(false);
  expectNoContent(logs);

  // Rules: the same browser may read its class document, but never a private original.
  expect(await firestoreStatus(page, 'classes/' + ids.classId)).toBe(200);
  await expectPrivateRecordsClosed(page);
});

test('a subject teacher sees only the emotions consenting students chose, with no writing or colour', async ({
  page,
}) => {
  // The 교과담임 duty is an assignment only: no class membership, so no shared copies either.
  await db.doc('staffAssignments/' + ids.subject).set(
    assignment(ids.subject, {
      subjects: [{ subject: '가상 과학', classIds: [ids.classId] }],
      subjectClassIds: [ids.classId],
    }),
  );
  await login(page, ids.subject, 1440, '교사');
  const answer = page.waitForResponse(
    response =>
      response.url() === origin + endpoint &&
      response.request().postDataJSON()?.action === 'subject-mood',
  );
  await openDuty(page, 'mood');
  const reply = await answer;
  expect(reply.status()).toBe(200);
  const payload = await reply.text();
  expect(payload).not.toMatch(/"(title|body|color|colorName|mindSummary|photo|comments)"/);
  for (const secret of [
    CONSENTING_RECORD.title,
    CONSENTING_RECORD.body,
    CONSENTING_RECORD.colorName,
    CONSENTING_RECORD.color,
    UNCONSENTED_RECORD.title,
    NAMES.unconsented,
    '속상해요',
  ])
    expect(payload).not.toContain(secret);

  const mood = page.locator('#duty-mood');
  await expect(mood.locator('.duty-class-name')).toContainText(CLASS_NAME);
  await expect(mood).toContainText('동의서를 낸 학생 1명 / 전체 2명');
  // Fixed card order (src/data.js EMOTIONS), never a ranking.
  await expect(mood.locator('.mood-legend-label')).toHaveText(['편안해요', '기뻐요']);
  await expect(mood.locator('.mood-legend-value')).toHaveText(['1번 · 50%', '1번 · 50%']);
  // 감정 카드 12개: horizontal bars, and what the share is out of (every emotion chosen).
  await expect(mood.locator('.mood-share-fill')).toHaveCount(2);
  await expect(mood.locator('.mood-share-note')).toContainText('고른 감정 2번 전체를 기준으로');
  await expect(mood.locator('.mood-student')).toHaveCount(1);
  await expect(mood.locator('.mood-student')).toContainText(NAMES.consenting);
  await expect(mood.locator('.mood-legend')).toBeInViewport();
  const html = (await page.locator('#app').innerHTML()).toLowerCase();
  for (const secret of [
    CONSENTING_RECORD.title,
    CONSENTING_RECORD.body,
    CONSENTING_RECORD.colorName,
    CONSENTING_RECORD.color,
    UNCONSENTED_RECORD.title,
    UNCONSENTED_RECORD.colorName,
    UNCONSENTED_RECORD.color,
    NAMES.unconsented,
    '속상해요',
  ])
    expect(html).not.toContain(secret.toLowerCase());
  await fits(page);

  // Keyboard: the 30-day view asks the server again and logs again.
  const thirty = mood.locator('button[data-duty-action="days"][data-days="30"]');
  const again = page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.days === 30,
  );
  await thirty.press('Enter');
  expect((await again).status()).toBe(200);
  await expect(mood.locator('button[data-duty-action="days"][data-days="30"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(mood.locator('.mood-legend-label')).toHaveText(['편안해요', '기뻐요']);

  // No other duty follows from the subject assignment.
  expect(await staffApi(page, { action: 'homeroom-class', classId: ids.classId })).toMatchObject({
    status: 403,
    code: 'NOT_HOMEROOM',
  });
  expect(await staffApi(page, { action: 'temp-admin-classes' })).toMatchObject({
    status: 403,
    code: 'NOT_TEMP_ADMIN',
  });
  const logs = await accessLogs(ids.subject);
  expect(logs).toHaveLength(2);
  for (const row of logs)
    expect(row).toMatchObject({
      duty: 'subject',
      action: 'subject-mood',
      classId: ids.classId,
      targetUid: null,
      count: 1,
    });
  expectNoContent(logs);
  await expectPrivateRecordsClosed(page);
});

test('a temporary administrator reads a student without paper consent inside the period and is refused outside it', async ({
  page,
  browser,
}) => {
  const period = {
    startsOn: kstDateKey(Date.now() - DAY),
    endsOn: kstDateKey(Date.now() + 7 * DAY),
  };
  await db.doc('staffAssignments/' + ids.temp).set(assignment(ids.temp, { tempAdmin: period }));
  await login(page, ids.temp, 1440, '교사');
  await openDuty(page, 'browse');
  await expect(page.locator('.duty-period')).toContainText(period.startsOn + ' ~ ' + period.endsOn);
  const picker = page.locator('#duty-class-browse');
  await expect(picker).toBeEnabled();
  // Every active class is offered (seeded and other suites' classes too); pick this suite's class.
  await expect(picker.locator('option[value="' + ids.classId + '"]')).toHaveCount(1);
  await picker.selectOption(ids.classId);
  const section = page.locator('#duty-browse');
  await expect(section).toContainText('학생 2명');
  const open = section.locator(
    'button[data-duty-action="student"][data-uid="' + ids.unconsented + '"]',
  );
  await expect(open).toBeEnabled();
  await fits(page);
  await open.press('Enter');
  const detail = page.locator('#duty-detail');
  await expect(detail.locator('h2')).toContainText(NAMES.unconsented);
  await expect(detail.locator('li.duty-record h3')).toHaveText(UNCONSENTED_RECORD.title);
  await expect(detail.locator('li.duty-record .duty-body')).toHaveText(UNCONSENTED_RECORD.body);
  // Read-only: the temporary administrator cannot write a homeroom comment here.
  await expect(detail.locator('[data-duty-action="comment-open"]')).toHaveCount(0);
  await expect(detail.locator('h2')).toBeInViewport();
  await fits(page);

  let logs = await accessLogs(ids.temp);
  expect(logs.find(row => row.action === 'temp-admin-class')).toMatchObject({
    duty: 'temp-admin',
    classId: ids.classId,
    targetUid: null,
    count: 2,
  });
  expect(logs.filter(row => row.action === 'temp-admin-student')).toEqual([
    expect.objectContaining({
      duty: 'temp-admin',
      classId: ids.classId,
      targetUid: ids.unconsented,
      count: 1,
    }),
  ]);
  expectNoContent(logs);
  const before = logs.length;

  // The period ended: the next read in the same open page is refused by the server.
  await db.doc('staffAssignments/' + ids.temp).update({
    tempAdmin: {
      startsOn: kstDateKey(Date.now() - 10 * DAY),
      endsOn: kstDateKey(Date.now() - DAY),
    },
  });
  await detail.locator('[data-duty-action="close"]').press('Enter');
  await open.press('Enter');
  await expect(page.locator('#duty-detail [role="alert"]')).toHaveText(
    '임시 관리자 기간이 아니에요.',
  );
  await expect(page.locator('#app')).not.toContainText(UNCONSENTED_RECORD.title);
  expect(await staffApi(page, { action: 'temp-admin-classes' })).toMatchObject({
    status: 403,
    code: 'PERIOD_CLOSED',
  });
  // A period that has not started yet is closed too.
  const later = {
    startsOn: kstDateKey(Date.now() + 3 * DAY),
    endsOn: kstDateKey(Date.now() + 10 * DAY),
  };
  await db.doc('staffAssignments/' + ids.temp).update({ tempAdmin: later });
  expect(
    await staffApi(page, {
      action: 'temp-admin-student',
      classId: ids.classId,
      uid: ids.unconsented,
      month: month(),
    }),
  ).toMatchObject({ status: 403, code: 'PERIOD_CLOSED', records: null });
  logs = await accessLogs(ids.temp);
  expect(logs).toHaveLength(before);
  await expectPrivateRecordsClosed(page);

  // A new session outside the period has no 기록 둘러보기 menu and explains why on the page.
  const context = await browser.newContext();
  try {
    const fresh = await context.newPage();
    await login(fresh, ids.temp, 360, '교사');
    await fresh.evaluate(() => {
      location.hash = '#/teacher/browse';
    });
    await expect(fresh.locator('.duty-page .access-note')).toContainText(
      '임시 관리자 기간이 아니에요. 기간: ' + later.startsOn + ' ~ ' + later.endsOn,
    );
    await expect(fresh.locator('.main-nav a[href="#/teacher/browse"]')).toHaveCount(0);
    await expect(fresh.locator('#duty-class-browse')).toHaveCount(0);
    await fits(fresh);
  } finally {
    await context.close();
  }
});
