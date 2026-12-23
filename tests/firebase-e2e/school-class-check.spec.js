// "2026학년도 학급 확인" on the administrator's class page (가입·승인 개편 v2 1단계,
// docs/SIGNUP_V2_STAGE1_20261223.md §6). The check lists the school class table against the class
// documents, opens existing classes only, and creates a missing class through the class
// management server after the administrator confirms it. Synthetic accounts and classes only.
// The codes used here (1학년 14, 2학년 12·13, 3학년 12·13) are not seeded by any other spec.
import { test, expect } from '@playwright/test';
import { openAdminPage } from './helpers/admin-pages.js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { schoolYearOf } from '../../src/school-roster.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color';
const prefix = 'class-check-e2e-';
const year = schoolYearOf();
const admin = {
  uid: prefix + 'admin',
  email: prefix + 'admin@example.test',
  displayName: 'Synthetic class check admin',
};
// One class document per state the check shows.
const classes = {
  // 2학년 12 = 그래픽아트과 1반, this school year: 연결됨.
  connected: { name: prefix + 'connected', year, grade: 11, section: '12', status: 'active' },
  // 2학년 13 without a school year: 연도 확인 필요.
  yearless: { name: prefix + 'yearless', grade: 11, section: '13', status: 'active' },
  // 1학년 14 twice in this school year: 중복.
  twinA: { name: prefix + 'twin-a', year, grade: 10, section: '14', status: 'active' },
  twinB: { name: prefix + 'twin-b', year, grade: 10, section: '14', status: 'active' },
  // 3학년 13 only as a closed class: 운영 종료.
  closed: { name: prefix + 'closed', year, grade: 12, section: '13', status: 'inactive' },
};
const createdName = '3학년 그래픽아트과 1반';
let app, auth, db;

async function createdClasses() {
  const snapshot = await db.collection('classes').where('name', '==', createdName).get();
  return snapshot.docs.filter(doc => doc.data().year === year && doc.data().section === '12');
}
async function cleanup() {
  const batch = db.batch();
  for (const key of Object.keys(classes)) batch.delete(db.doc('classes/' + prefix + key));
  for (const doc of await createdClasses()) batch.delete(doc.ref);
  const operations = await db
    .collection('classOperations')
    .where('actorUid', '==', admin.uid)
    .get();
  for (const doc of operations.docs) batch.delete(doc.ref);
  batch.delete(db.doc('users/' + admin.uid));
  batch.delete(db.doc('accountAccess/' + admin.uid));
  await batch.commit();
}

test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit loopback demo emulator required.');
  app = initializeApp({ projectId: project }, 'school-class-check-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  try {
    await auth.deleteUser(admin.uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }
  await auth.createUser({
    ...admin,
    password: process.env.MIND_COLOR_TEST_PASSWORD,
    emailVerified: true,
  });
  await auth.setCustomUserClaims(admin.uid, { role: 'admin' });
});
test.beforeEach(async () => {
  await cleanup();
  const now = Timestamp.now(),
    batch = db.batch();
  batch.set(db.doc('users/' + admin.uid), { displayName: admin.displayName });
  for (const [key, value] of Object.entries(classes))
    batch.set(db.doc('classes/' + prefix + key), {
      ...value,
      version: 1,
      consentEpoch: 0,
      createdAt: now,
      updatedAt: now,
    });
  await batch.commit();
});
test.afterAll(async () => {
  if (db) await cleanup();
  if (auth) await auth.deleteUser(admin.uid).catch(() => {});
  if (app) await deleteApp(app);
});

async function openCheck(page, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('https://**/*', route => route.abort('blockedbyclient'));
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: admin.email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await openAdminPage(page, 'classes');
  await expect(page.locator('#class-check-title')).toHaveText(year + '학년도 학급 확인');
  // Nothing is read until the administrator asks for the check.
  await expect(page.locator('#class-check-summary')).toHaveCount(0);
  await page.locator('#class-check-load').click();
  await expect(page.locator('#class-check-summary')).toBeVisible();
}
const row = (page, key) => page.locator('#class-check-row-' + key);
async function noSideScroll(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [360, 768, 1440])
  test(
    'the class check shows each state without side scrolling at ' + width + 'px',
    async ({ page }) => {
      await openCheck(page, width);
      await expect(row(page, '2-12')).toContainText('그래픽아트과 1반');
      await expect(row(page, '2-12')).toContainText('연결됨');
      await expect(row(page, '2-12')).toContainText(prefix + 'connected');
      await expect(row(page, '2-13')).toContainText('연도 확인 필요');
      await expect(
        row(page, '2-13').getByRole('button', {
          name: prefix + 'yearless · 학년도 없음 학급 열기',
        }),
      ).toBeVisible();
      await expect(row(page, '1-14')).toContainText('중복');
      await expect(row(page, '1-14').getByRole('button')).toHaveCount(2);
      await expect(row(page, '3-13')).toContainText('운영 종료');
      await expect(row(page, '3-12')).toContainText('없음');
      await expect(page.locator('#class-check-create-3-12')).toBeVisible();
      await noSideScroll(page);
    },
  );

test('a missing class is created only after the administrator confirms it, by keyboard', async ({
  page,
}) => {
  const before = Object.fromEntries(
    await Promise.all(
      Object.keys(classes).map(async key => [
        key,
        (await db.doc('classes/' + prefix + key).get()).data(),
      ]),
    ),
  );
  await openCheck(page, 1440);
  const create = page.locator('#class-check-create-3-12');
  await create.focus();
  await page.keyboard.press('Enter');
  // The plan is shown first; nothing exists yet.
  await expect(page.locator('#class-check-confirm-title')).toHaveText('학급 1개를 만들까요?');
  await expect(page.locator('#class-check-panel')).toContainText(`학급명 ‘${createdName}’`);
  await expect(page.locator('#class-check-panel')).toContainText(year + '학년도');
  expect(await createdClasses()).toHaveLength(0);
  // 취소 sends nothing.
  await page.locator('#class-check-cancel').click();
  await expect(page.locator('#class-check-confirm-title')).toHaveCount(0);
  expect(await createdClasses()).toHaveLength(0);
  await page.locator('#class-check-create-3-12').click();
  await page.locator('#class-check-confirm').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#class-check-result')).toBeVisible();
  await expect(page.locator('#class-check-panel')).toContainText('만들었어요');
  await expect(row(page, '3-12')).toContainText('연결됨');
  const made = await createdClasses();
  expect(made).toHaveLength(1);
  expect(made[0].data()).toMatchObject({
    name: createdName,
    year,
    grade: 12,
    section: '12',
    status: 'active',
  });
  // The check never changes a class that already exists.
  for (const key of Object.keys(classes))
    expect((await db.doc('classes/' + prefix + key).get()).data()).toEqual(before[key]);
  await noSideScroll(page);
});
