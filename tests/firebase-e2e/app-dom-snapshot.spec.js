// Real-app screen HTML for splitting src/main.js (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 0).
// Signs in to fixed synthetic accounts in the loopback emulators with a fixed browser clock, visits
// the main student, teacher and administrator screens, and records #app innerHTML of each. API
// requests are blocked, so administrator and worksheet screens show their offline state. The test
// itself only checks that two full passes give identical HTML (the capture is repeatable); it then
// writes the capture to output/readability/app-dom-latest.json (ignored by Git) so a split stage
// can be compared with: node scripts/readability/compare-dom-snapshots.mjs <before.json> <after.json>
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  prefix = 'app-dom-snapshot',
  password = process.env.MIND_COLOR_TEST_PASSWORD;
if (
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
  !password
)
  throw Error('Loopback demo Auth and Firestore emulators required.');
const FIXED_TIME = new Date('2026-12-10T00:30:00Z');
const app = initializeApp({ projectId: project }, prefix),
  auth = getAuth(app),
  db = getFirestore(app);
// Fixed ids and names: they appear in the captured HTML, so they must not change between runs.
const account = Object.fromEntries(
  [
    ['student', 'student', '화면 비교 가상 학생'],
    ['classmate', 'student', '화면 비교 가상 친구'],
    ['teacher', 'teacher', '화면 비교 가상 교사'],
    ['admin', 'admin', '화면 비교 가상 운영자'],
  ].map(([key, role, name]) => [
    key,
    { uid: prefix + '-' + key, email: prefix + '-' + key + '@example.test', role, name },
  ]),
);
const classId = prefix + '-class',
  className = '화면 비교 가상 학급',
  activityId = prefix + '-activity';
const record = (uid, title, date, overrides = {}) => ({
  authorUid: uid,
  title,
  body: title + '에 담은 가상 이야기',
  color: '#A8BFCF',
  colorName: '가상으로 고른 색',
  emotions: ['편안해요'],
  date,
  createdAt: Timestamp.fromMillis(Date.parse(date + 'T00:00:00Z')),
  updatedAt: Timestamp.fromMillis(Date.parse(date + 'T00:00:00Z')),
  ...overrides,
});
const ids = { private: prefix + '-private', shared: prefix + '-shared', other: prefix + '-other' };
const paths = new Set();

test.beforeAll(async () => {
  for (const item of Object.values(account)) {
    await auth.deleteUser(item.uid).catch(() => {});
    await auth.createUser({
      uid: item.uid,
      email: item.email,
      password,
      displayName: item.name,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(item.uid, { role: item.role });
  }
  const batch = db.batch(),
    put = (path, value) => {
      paths.add(path);
      batch.set(db.doc(path), value);
    };
  for (const item of Object.values(account))
    put('users/' + item.uid, {
      displayName: item.name,
      createdAt: Timestamp.fromMillis(0),
      updatedAt: Timestamp.fromMillis(0),
    });
  put('classes/' + classId, { name: className, status: 'active', consentEpoch: 0 });
  put('classes/' + classId + '/activities/' + activityId, {
    title: '화면 비교 가상 과제',
    description: '가상 테스트 과제입니다.',
    dueDate: '2026-12-11',
  });
  for (const key of ['student', 'classmate', 'teacher']) {
    const user = account[key];
    put('classes/' + classId + '/members/' + user.uid, {
      role: user.role,
      status: 'active',
      displayName: user.name,
    });
    put('users/' + user.uid + '/enrollments/' + classId, {
      classId,
      className,
      role: user.role,
      status: 'active',
    });
  }
  const own = record(account.student.uid, '비공개 가상 기록', '2026-12-08', {
    emotions: ['설레요', '복잡해요'],
  });
  const shared = record(account.student.uid, '공유한 가상 기록', '2026-12-09');
  const other = record(account.classmate.uid, '친구가 공유한 가상 기록', '2026-12-07');
  put('privateRecords/' + account.student.uid + '/records/' + ids.private, own);
  put('privateRecords/' + account.student.uid + '/records/' + ids.shared, shared);
  put('privateRecords/' + account.classmate.uid + '/records/' + ids.other, other);
  put('classes/' + classId + '/sharedRecords/' + ids.shared, { ...shared, recordId: ids.shared });
  put('classes/' + classId + '/sharedRecords/' + ids.other, { ...other, recordId: ids.other });
  put('classes/' + classId + '/activities/' + activityId + '/submissions/' + ids.shared, {
    ...shared,
    recordId: ids.shared,
    active: true,
  });
  put('classes/' + classId + '/feedback/shared_' + ids.other, {
    authorUid: account.teacher.uid,
    studentUid: account.classmate.uid,
    targetType: 'shared',
    recordId: ids.other,
    activityId: '',
    text: '표현 과정을 확인한 가상 피드백',
    createdAt: Timestamp.fromMillis(0),
    updatedAt: Timestamp.fromMillis(0),
  });
  await batch.commit();
});
test.afterAll(async () => {
  const batch = db.batch();
  for (const path of paths) batch.delete(db.doc(path));
  await batch.commit();
  for (const item of Object.values(account)) await auth.deleteUser(item.uid);
  await deleteApp(app);
});

const screens = {
  login: ['/#/login'],
  student: [
    '#/student/home',
    '#/student/records',
    '#/student/record/' + ids.private,
    '#/student/sharing/' + ids.shared,
    '#/student/settings',
    '#/student/chat',
    '#/student/home',
    '#/student/color',
  ],
  teacher: [
    '#/teacher/overview',
    '#/teacher/shared',
    '#/teacher/submissions',
    '#/teacher/feedback',
    '#/teacher/student/' + account.classmate.uid,
    '#/teacher/alerts',
  ],
  admin: ['#/admin', '#/admin/users', '#/admin/classes', '#/admin/research'],
};

// Waits until #app has stopped changing for half a second.
async function settledHtml(page) {
  await page.waitForFunction(() => (document.querySelector('#app')?.innerHTML || '').length > 0);
  let last = '',
    stableSince = Date.now();
  for (let tries = 0; tries < 100; tries++) {
    const html = await page.evaluate(() => document.querySelector('#app').innerHTML);
    if (html !== last) {
      last = html;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= 500) return html;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('The screen did not settle.');
}
async function capturePass(browser) {
  const result = {};
  let blocked = 0;
  for (const [role, hashes] of Object.entries(screens)) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      timezoneId: 'Asia/Seoul',
      locale: 'ko-KR',
    });
    await context.clock.setFixedTime(FIXED_TIME);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (
        !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
      ) {
        blocked++;
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    const page = await context.newPage(),
      errors = [];
    page.on('pageerror', () => errors.push('PAGE_ERROR'));
    await page.goto('/#/login');
    await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
    if (role === 'login') result['login'] = await settledHtml(page);
    else {
      await page.getByLabel('이메일', { exact: true }).fill(account[role].email);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);
      await page.getByRole('button', { name: '로그인', exact: true }).click();
      await expect(page.locator('.account-role')).toBeVisible();
      await expect(page.locator('main')).not.toContainText('승인된 기록을 불러오고 있어요.');
      for (const [index, hash] of hashes.entries()) {
        await page.evaluate(next => {
          if (location.hash !== next) location.hash = next;
        }, hash);
        result[role + ' ' + String(index).padStart(2, '0') + ' ' + hash] = await settledHtml(page);
      }
    }
    expect(errors).toEqual([]);
    await context.close();
  }
  return { screens: result, blockedRequests: blocked };
}

test('real-app screens render the same HTML on two passes and are recorded for comparison', async ({
  browser,
}) => {
  test.setTimeout(180000);
  const first = await capturePass(browser);
  const second = await capturePass(browser);
  const changed = Object.keys(first.screens).filter(
    key => first.screens[key] !== second.screens[key],
  );
  expect(changed).toEqual([]);
  expect(Object.keys(second.screens)).toEqual(Object.keys(first.screens));
  const out = new URL('../../output/readability/app-dom-latest.json', import.meta.url);
  mkdirSync(new URL('.', out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      { fixedTime: FIXED_TIME.toISOString(), viewport: '1440x900', ...first },
      null,
      2,
    ) + '\n',
  );
});
