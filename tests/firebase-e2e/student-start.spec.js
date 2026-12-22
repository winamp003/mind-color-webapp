import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { decodeRecordContent } from '../../src/domain.js';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color';
let app, auth, db;
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== projectId ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080'
  )
    throw Error('Local demo emulators required.');
  app = initializeApp({ projectId }, 'student-entry-tests');
  auth = getAuth(app);
  db = getFirestore(app);
});
test.afterAll(async () => {
  if (app) await deleteApp(app);
});
async function googleLogin(page, suffix) {
  const email = `entry-${suffix}@example.test`;
  try {
    const previous = await auth.getUserByEmail(email);
    await auth.deleteUser(previous.uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }
  await page.goto('/#/login');
  const opening = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Google로 로그인', exact: true }).click();
  const popup = await opening;
  await popup.waitForLoadState('domcontentloaded');
  expect(new URL(popup.url()).origin).toBe('http://127.0.0.1:9099');
  await popup.locator('#add-account-button').click();
  await popup.locator('#email-input').fill(email);
  await popup.locator('#display-name-input').fill('가상 승인 학생');
  await popup.locator('#sign-in').click();
  await expect(page.getByRole('button', { name: '학생으로 시작', exact: true })).toBeVisible();
  return auth.getUserByEmail(email);
}
async function entryApi(page, body = { action: 'start' }) {
  return page.evaluate(async body => {
    const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js'),
      { getApps } = await import('/node_modules/.vite/deps/firebase_app.js');
    const auth = getAuth(getApps().find(app => app.name === 'mind-color-webapp'));
    const token = await auth.currentUser.getIdToken(true);
    const response = await fetch('/.netlify/functions/student-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }, body);
}
test('student button gives approval feedback and cannot self-assign claims through UI or HTTP', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const target = await googleLogin(page, 'pending');
  let apiCalls = 0;
  await page.route('**/.netlify/functions/student-start', route => {
    apiCalls++;
    return route.continue();
  });
  await page.getByRole('button', { name: '학생으로 시작', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('승인');
  await expect(page.locator('.account-role')).toHaveCount(0);
  expect(apiCalls).toBe(0);
  expect((await auth.getUser(target.uid)).customClaims?.role).toBeUndefined();
  expect((await entryApi(page)).status).toBe(403);
  expect((await entryApi(page, { action: 'start', role: 'student' })).status).toBe(400);
  expect((await auth.getUser(target.uid)).customClaims?.role).toBeUndefined();
  expect(
    (await db.doc('roleApprovals/' + createHash('sha256').update(target.uid).digest('hex')).get())
      .exists,
  ).toBe(false);
  expect(errors).toEqual([]);
});
test('approved student button opens main screen without admin function then completes private activity', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const target = await googleLogin(page, 'approved');
  await auth.setCustomUserClaims(target.uid, { role: 'student', keep: true });
  let entryCalls = 0;
  await page.route('**/.netlify/functions/student-start', route => {
    entryCalls++;
    return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
  });
  await page.getByRole('button', { name: '학생으로 시작', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page).toHaveURL(/student\/home/);
  await expect(page.locator('.access-error')).toHaveCount(0);
  expect(entryCalls).toBe(0);
  await page.locator('[data-consent-action="accept"]').click();
  await expect(page.locator('.consent-start')).toHaveCount(0);
  await expect(page.locator('.activity-card')).toHaveCount(5);
  await page.locator('.activity-card[data-activity="write"]').click();
  await expect(page.locator('#journal-save-form[data-activity="write"]')).toBeVisible();
  await expect(page.locator('#journal-form')).toHaveCount(0);
  await page
    .getByRole('textbox', { name: '나의 이야기', exact: true })
    .fill('가상 학생의 개인 기록입니다.');
  expect((await db.collection('privateRecords/' + target.uid + '/records').get()).size).toBe(0);
  await expect(
    page.locator(
      '#journal-save-form input[name="shared"], #journal-save-form input[name="submitted"]',
    ),
  ).toHaveCount(0);
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp('student/home$'));
  const savedActivity = page.locator('.activity-card[data-activity="write"]');
  await expect(savedActivity).toHaveClass(/is-complete/);
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(1);
  const href = await savedActivity.getAttribute('href'),
    id = decodeURIComponent(href.split('/').at(-1));
  expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  await page.goto('/#/student/record/' + encodeURIComponent(id));
  await expect(page.locator('main h1')).toHaveText('오늘의 마음 기록');
  await expect(page.locator('.record-body')).toHaveText('가상 학생의 개인 기록입니다.');
  const stored = (await db.doc('privateRecords/' + target.uid + '/records/' + id).get()).data();
  expect(stored.authorUid).toBe(target.uid);
  expect(stored.body).toBe('가상 학생의 개인 기록입니다.');
  const decoded = decodeRecordContent(stored);
  expect(decoded.color).toBe('');
  expect(decoded.emotions).toEqual([]);
  expect(decoded.title).toBe('');
  expect(stored.photo).toBeUndefined();
  expect(stored.photoName).toBeUndefined();
  expect(stored.shared).toBeUndefined();
  expect(stored.submitted).toBeUndefined();
  await page.getByRole('link', { name: '공유·제출 관리' }).click();
  await expect(page.locator('#sharing-form input[name="shared"]')).toBeDisabled();
  await expect(page.locator('#sharing-form input[name="submitted"]')).toBeDisabled();
  await page.getByRole('link', { name: '기록으로 돌아가기' }).click();
  await page.reload();
  await expect(page.locator('main h1')).toHaveText('오늘의 마음 기록');
  await expect(page.locator('.record-body')).toHaveText('가상 학생의 개인 기록입니다.');
  expect((await auth.getUser(target.uid)).customClaims).toEqual({ role: 'student', keep: true });
  expect(errors).toEqual([]);
});
test('staff roles are preserved and cannot be rewritten by the student entry endpoint', async ({
  page,
}) => {
  const target = await googleLogin(page, 'admin');
  await auth.setCustomUserClaims(target.uid, { role: 'admin', keep: true });
  const result = await entryApi(page);
  expect(result.status).toBe(403);
  await expect(page.locator('.account-role')).toHaveText('운영자');
  expect((await auth.getUser(target.uid)).customClaims).toEqual({ role: 'admin', keep: true });
});
