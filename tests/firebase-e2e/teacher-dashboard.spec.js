import { test, expect } from '@playwright/test';
import { schoolInfoDone } from '../fixtures/school-info.js';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp as initializeClientApp, deleteApp as deleteClientApp } from 'firebase/app';
import {
  getAuth as getClientAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  getFirestore as getClientFirestore,
  connectFirestoreEmulator,
  doc,
  getDoc,
  deleteDoc,
  updateDoc,
  serverTimestamp,
  setLogLevel,
} from 'firebase/firestore';
import { isTeacherDutyRead } from './helpers/teacher-duty-read.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  anchor = '2026-12-06',
  prefix = 'teacher-dashboard-' + randomUUID().slice(0, 8);
if (
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
  !process.env.MIND_COLOR_TEST_PASSWORD ||
  process.env.FIREBASE_PROJECT_ID !== project
)
  throw Error('Explicit loopback demo Auth and Firestore emulators required.');
setLogLevel('silent');
const app = initializeApp({ projectId: project }, prefix),
  auth = getAuth(app),
  db = getFirestore(app);
const account = Object.fromEntries(
  [
    ['a', 'student'],
    ['b', 'student'],
    ['c', 'student'],
    ['teacher', 'teacher'],
    ['other', 'teacher'],
    ['admin', 'admin'],
  ].map(([key, role]) => [
    key,
    {
      uid: prefix + '-' + key,
      email: prefix + '-' + key + '@example.test',
      role,
      name: '대시보드 가상 ' + key,
    },
  ]),
);
const classes = { main: prefix + '-main', second: prefix + '-second', other: prefix + '-other' },
  activity = 'reflection';
const ids = {
  today: prefix + '-today',
  middle: prefix + '-middle',
  monday: prefix + '-monday',
  month: prefix + '-month',
  outside: prefix + '-outside',
  inactive: prefix + '-inactive',
  private: prefix + '-private',
  second: prefix + '-second-copy',
  other: prefix + '-other-copy',
};
const paths = new Set(),
  clients = [];
const shared = (cid, id) => 'classes/' + cid + '/sharedRecords/' + id;
const submitted = id =>
  'classes/' + classes.main + '/activities/' + activity + '/submissions/' + id;
const original = 'privateRecords/' + account.a.uid + '/records/' + ids.today;
const feedback = 'classes/' + classes.main + '/feedback/shared_' + ids.today;
const content = (uid, title, date = anchor, overrides = {}) => ({
  authorUid: uid,
  title,
  body: '동의한 가상 사본 ' + title,
  color: '#A8BFCF',
  colorName: '학생이 고른 색',
  emotions: ['편안해요'],
  date,
  createdAt: Timestamp.fromMillis(1000),
  updatedAt: Timestamp.fromMillis(1000),
  ...overrides,
});

test.beforeAll(async () => {
  for (const item of Object.values(account)) {
    await auth.createUser({
      uid: item.uid,
      email: item.email,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      displayName: item.name,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(item.uid, { role: item.role });
  }
});
test.beforeEach(async () => {
  const batch = db.batch(),
    put = (path, value) => {
      paths.add(path);
      batch.set(db.doc(path), value);
    };
  for (const item of Object.values(account))
    put('users/' + item.uid, {
      displayName: item.name,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      ...schoolInfoDone(),
    });
  for (const [key, id] of Object.entries(classes)) {
    put('classes/' + id, { name: '가상 대시보드 ' + key, status: 'active', consentEpoch: 0 });
    put('classes/' + id + '/activities/' + activity, { title: '가상 성찰 과제', dueDate: anchor });
  }
  for (const [key, cid] of [
    ['a', classes.main],
    ['b', classes.main],
    ['c', classes.second],
    ['teacher', classes.main],
    ['teacher', classes.second],
    ['other', classes.other],
  ]) {
    const user = account[key];
    put('classes/' + cid + '/members/' + user.uid, {
      role: user.role,
      status: 'active',
      displayName: user.name,
    });
    put('users/' + user.uid + '/enrollments/' + cid, {
      classId: cid,
      className: '가상 대시보드 ' + Object.entries(classes).find(([, id]) => id === cid)[0],
      role: user.role,
      status: 'active',
    });
  }
  const today = content(account.a.uid, '오늘 공유한 가상 표현', anchor, {
    emotions: ['편안해요', '복잡해요'],
  });
  put(original, today);
  put(
    'privateRecords/' + account.a.uid + '/records/' + ids.private,
    content(account.a.uid, 'PRIVATE_DASHBOARD_CANARY'),
  );
  put(shared(classes.main, ids.today), { ...today, recordId: ids.today });
  put(submitted(ids.today), { ...today, recordId: ids.today, active: true });
  for (const [id, key, title, date] of [
    [ids.monday, 'a', '월요일 공유 표현', '2026-11-30'],
    [ids.month, 'b', '월초 공유 표현', '2026-12-01'],
    [ids.outside, 'a', '기간 밖 가상 표현', '2026-11-29'],
  ])
    put(shared(classes.main, id), { ...content(account[key].uid, title, date), recordId: id });
  put(submitted(ids.middle), {
    ...content(account.b.uid, '피드백 받은 제출 표현', '2026-12-03', { emotions: ['뿌듯해요'] }),
    recordId: ids.middle,
    active: true,
  });
  put(submitted(ids.inactive), {
    ...content(account.a.uid, 'WITHDRAWN_SUBMISSION_CANARY'),
    recordId: ids.inactive,
    active: false,
  });
  put('classes/' + classes.main + '/feedback/submission_' + activity + '_' + ids.middle, {
    authorUid: account.teacher.uid,
    studentUid: account.b.uid,
    targetType: 'submission',
    recordId: ids.middle,
    activityId: activity,
    text: '학생의 표현 과정을 확인한 가상 피드백',
    createdAt: Timestamp.fromMillis(1000),
    updatedAt: Timestamp.fromMillis(1000),
  });
  put(shared(classes.second, ids.second), {
    ...content(account.c.uid, '두 번째 담당 학급의 표현'),
    recordId: ids.second,
  });
  put(shared(classes.other, ids.other), {
    ...content(account.c.uid, 'UNASSIGNED_CLASS_CANARY'),
    recordId: ids.other,
  });
  paths.add(feedback);
  batch.delete(db.doc(feedback));
  await batch.commit();
});
test.afterAll(async () => {
  await Promise.all(clients.map(deleteClientApp));
  const batch = db.batch();
  for (const path of paths) batch.delete(db.doc(path));
  await batch.commit();
  for (const item of Object.values(account)) await auth.deleteUser(item.uid);
  await deleteApp(app);
});

async function client(key) {
  const application = initializeClientApp(
    {
      projectId: project,
      apiKey: 'emulator-only-not-a-real-key',
      authDomain: project + '.firebaseapp.com',
    },
    prefix + '-' + key + '-' + randomUUID(),
  );
  clients.push(application);
  const session = getClientAuth(application);
  connectAuthEmulator(session, 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST, {
    disableWarnings: true,
  });
  const store = getClientFirestore(application),
    [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(store, host, Number(port));
  await signInWithEmailAndPassword(
    session,
    account[key].email,
    process.env.MIND_COLOR_TEST_PASSWORD,
  );
  return store;
}
async function denied(store, path) {
  let code = '';
  try {
    await getDoc(doc(store, path));
  } catch (error) {
    code = error.code;
  }
  expect(code).toBe('permission-denied');
}
// Every page here is a teacher's page.
async function guard(page) {
  const forbidden = [],
    errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    // A teacher's page reads the duties it may show (stages 7–10); nothing else is allowed.
    if (isTeacherDutyRead(route.request())) return route.continue();
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
    ) {
      forbidden.push('EXTERNAL_OR_API_REQUEST');
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return () => {
    expect(forbidden).toEqual([]);
    expect(errors).toEqual([]);
  };
}
async function login(page) {
  await page.goto('/#/login');
  await page.getByLabel('이메일', { exact: true }).fill(account.teacher.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(process.env.MIND_COLOR_TEST_PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('교사');
  await page.locator('#class-selector').selectOption(classes.main);
  await page.goto('/#/teacher/overview');
  await expect(page.locator('#teacher-dashboard')).toBeVisible();
}
async function period(page, value, date = anchor) {
  await page.locator('#teacher-date').fill(date);
  await page.locator('#teacher-date').press('Tab');
  await page.locator('#teacher-period').selectOption(value);
}
async function count(page, name, value) {
  await expect(
    page.locator('.teacher-dashboard-summary [data-metric="' + name + '"] [data-count]'),
  ).toHaveAttribute('data-count', String(value));
}
async function noPrivate(page) {
  await expect(page.locator('main')).not.toContainText('PRIVATE_DASHBOARD_CANARY');
  await expect(page.locator('main')).not.toContainText('WITHDRAWN_SUBMISSION_CANARY');
  await expect(page.locator('main')).not.toContainText('UNASSIGNED_CLASS_CANARY');
}

test('live dashboard aggregates only current authorized copies by day, calendar week and month', async ({
  page,
}) => {
  const safe = await guard(page);
  await login(page);
  await period(page, 'day');
  await count(page, 'students', 2);
  await count(page, 'participants', 1);
  await count(page, 'records', 1);
  await count(page, 'pending-feedback', 1);
  await period(page, 'week');
  await count(page, 'participants', 2);
  await count(page, 'records', 4);
  await count(page, 'pending-feedback', 3);
  await period(page, 'month');
  await count(page, 'participants', 2);
  await count(page, 'records', 3);
  await count(page, 'pending-feedback', 2);
  const help = page.locator('[data-metric="help-requests"]');
  await expect(help).toContainText('미활성');
  await expect(help.locator('[data-count]')).toHaveCount(0);
  await period(page, 'day', '2020-01-01');
  await count(page, 'students', 2);
  await count(page, 'participants', 0);
  await count(page, 'records', 0);
  await count(page, 'pending-feedback', 0);
  await noPrivate(page);
  safe();
});

test('student detail keeps shared and submitted consent separate and preserves records and feedback after withdrawal', async ({
  page,
}) => {
  const safe = await guard(page),
    student = await client('a'),
    teacher = await client('teacher'),
    before = (await db.doc(original).get()).data();
  await login(page);
  await period(page, 'week');
  await page
    .locator('[data-action="teacher-select-student"][data-student-id="' + account.a.uid + '"]')
    .click();
  await expect(page.locator('#teacher-student-detail')).toBeVisible();
  const sharedRow = page.locator(
      '[data-action="select-record"][data-id="shared:' + ids.today + '"]',
    ),
    submissionRow = page.locator(
      '[data-action="select-record"][data-id="submission:' + activity + ':' + ids.today + '"]',
    );
  await expect(sharedRow).toBeVisible();
  await expect(submissionRow).toBeVisible();
  await sharedRow.click();
  await expect(page.locator('#feedback-form')).toHaveAttribute('data-id', 'shared:' + ids.today);
  const note = '학생이 직접 고른 표현을 확인한 가상 피드백입니다.';
  await page.locator('#teacher-feedback').fill(note);
  await page.locator('#feedback-form button[type="submit"]').click();
  await expect.poll(async () => (await db.doc(feedback).get()).data()?.text).toBe(note);
  await deleteDoc(doc(student, shared(classes.main, ids.today)));
  await expect(sharedRow).toHaveCount(0);
  await expect(submissionRow).toBeVisible();
  await updateDoc(doc(student, submitted(ids.today)), {
    active: false,
    updatedAt: serverTimestamp(),
  });
  await expect(submissionRow).toHaveCount(0);
  await expect(page.locator('#teacher-student-detail')).not.toContainText('오늘 공유한 가상 표현');
  await denied(teacher, submitted(ids.today));
  await denied(teacher, feedback);
  expect((await db.doc(original).get()).data()).toEqual(before);
  expect((await db.doc(submitted(ids.today)).get()).data()).toMatchObject({
    active: false,
    body: before.body,
  });
  expect((await db.doc(feedback).get()).data()?.text).toBe(note);
  await noPrivate(page);
  safe();
});

test('class switching clears the previous student detail and real Rules deny other classes and private originals', async ({
  page,
}) => {
  const safe = await guard(page),
    teacher = await client('teacher'),
    other = await client('other'),
    admin = await client('admin');
  expect((await getDoc(doc(teacher, shared(classes.main, ids.today)))).exists()).toBe(true);
  await denied(other, shared(classes.main, ids.today));
  await denied(other, submitted(ids.today));
  await denied(teacher, shared(classes.other, ids.other));
  await denied(teacher, original);
  await denied(admin, original);
  await denied(admin, shared(classes.main, ids.today));
  await login(page);
  await period(page, 'week');
  await page
    .locator('[data-action="teacher-select-student"][data-student-id="' + account.a.uid + '"]')
    .click();
  await expect(page.locator('#teacher-student-detail')).toContainText(account.a.name);
  await page.locator('#class-selector').selectOption(classes.second);
  await expect(page.locator('main')).not.toContainText('오늘 공유한 가상 표현');
  await expect(page.locator('main')).not.toContainText(account.a.name);
  await page.goto('/#/teacher/overview');
  await period(page, 'week');
  await count(page, 'students', 1);
  await count(page, 'participants', 1);
  await count(page, 'records', 1);
  await expect(page.locator('#teacher-student-list')).toContainText(account.c.name);
  await noPrivate(page);
  safe();
});

test('membership withdrawal hides selected dashboard data and denies reads from an already authenticated teacher', async ({
  page,
}) => {
  const safe = await guard(page),
    teacher = await client('teacher');
  await login(page);
  await period(page, 'week');
  await page
    .locator('[data-action="teacher-select-student"][data-student-id="' + account.a.uid + '"]')
    .click();
  await expect(page.locator('#teacher-student-detail')).toContainText('오늘 공유한 가상 표현');
  await db
    .doc('classes/' + classes.main + '/members/' + account.teacher.uid)
    .update({ status: 'inactive' });
  await expect(page.locator('#teacher-student-detail')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('오늘 공유한 가상 표현');
  await expect(page.locator('#feedback-form')).toHaveCount(0);
  await denied(teacher, shared(classes.main, ids.today));
  await denied(teacher, submitted(ids.today));
  expect((await db.doc(original).get()).exists).toBe(true);
  await noPrivate(page);
  safe();
});
