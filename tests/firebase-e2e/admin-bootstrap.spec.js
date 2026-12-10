import { test, expect } from '@playwright/test';
import { openAdminPage } from './helpers/admin-pages.js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { inspectAdminTarget, applyAdminTarget } from '../../scripts/lib/admin-bootstrap.mjs';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const target = {
  projectId: 'demo-mind-color',
  uid: 'bootstrap-owner-ui',
  email: 'bootstrap-owner@example.test',
};
let app, auth, db;
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== target.projectId ||
    !/^(127\.0\.0\.1|localhost):9099$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
    !/^(127\.0\.0\.1|localhost):8080$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Local Firebase test runner required.');
  app = initializeApp({ projectId: target.projectId }, 'admin-bootstrap-ui');
  auth = getAuth(app);
  db = getFirestore(app);
  await auth.createUser({
    uid: target.uid,
    email: target.email,
    password: process.env.MIND_COLOR_TEST_PASSWORD,
  });
});
test.afterAll(async () => {
  if (auth) await auth.deleteUser(target.uid);
  if (app) await deleteApp(app);
});
async function openAccountMenu(page) {
  const menu = page.locator('.account-menu');
  if (!(await menu.evaluate(node => node.open))) await menu.locator('summary').click();
  await expect(menu).toHaveJSProperty('open', true);
}
async function signIn(page) {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
  // No password in Playwright call logs, trace, screenshots or saved fixtures.
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: target.email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
}
test('단일 계정 claim 등록 후 재로그인하면 프로필 문서 없이 운영자 화면에 진입한다', async ({
  page,
}) => {
  await page.route('https://**/*', route => route.abort());
  await signIn(page);
  await expect(page.getByRole('heading', { name: '학생 승인을 확인해 주세요' })).toBeVisible();
  const review = await inspectAdminTarget({ auth, target });
  expect(review.adminRegistered).toBe(false);
  expect((await db.doc('users/' + target.uid).get()).exists).toBe(false);
  const outcome = await applyAdminTarget({
    auth,
    target,
    review,
    confirmation: {
      projectId: target.projectId,
      uid: target.uid,
      reviewId: review.reviewId,
    },
  });
  expect(outcome.adminRegistered).toBe(true);
  expect((await auth.getUser(target.uid)).customClaims.role).toBe('admin');
  await page.getByRole('button', { name: '권한 다시 확인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await openAccountMenu(page);
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await signIn(page);
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await expect(page.getByRole('heading', { name: '오늘 할 일', exact: true })).toBeVisible();
  await openAdminPage(page, 'users');
  await expect(page.getByRole('heading', { name: '계정과 학급 권한 관리' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await expect(page.getByRole('heading', { name: '계정과 학급 권한 관리' })).toBeVisible();
  expect((await db.doc('users/' + target.uid).get()).exists).toBe(false);
});

test('토큰 갱신 실패는 미승인 역할과 구분하고 재시도할 수 있다', async ({ page }) => {
  await auth.setCustomUserClaims(target.uid, {});
  await page.route('https://**/*', route => route.abort());
  await signIn(page);
  await expect(page.getByRole('heading', { name: '학생 승인을 확인해 주세요' })).toBeVisible();
  const refreshEndpoint = 'http://127.0.0.1:9099/securetoken.googleapis.com/**';
  let intercepted = 0;
  await page.route(refreshEndpoint, route => {
    intercepted++;
    return route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 400, message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } }),
    });
  });
  await page.getByRole('button', { name: '권한 다시 확인', exact: true }).click();
  await expect(page.getByRole('heading', { name: '계정 권한을 확인하지 못했어요' })).toBeVisible();
  expect(intercepted).toBeGreaterThan(0);
  await expect(page.locator('main')).not.toContainText(
    '이 계정에 승인된 학생·교사·운영자 역할이 없습니다',
  );
  await page.unroute(refreshEndpoint);
  await page.getByRole('button', { name: '권한 다시 확인', exact: true }).click();
  await expect(page.getByRole('heading', { name: '학생 승인을 확인해 주세요' })).toBeVisible();
});
