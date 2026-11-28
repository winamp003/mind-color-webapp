import {test, expect} from '@playwright/test';
import {initializeApp, deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {inspectAdminTarget, applyAdminTarget} from '../../scripts/lib/admin-bootstrap.mjs';

test.use({trace: 'off', video: 'off', screenshot: 'off'});
const target = {projectId: 'demo-mind-color', uid: 'bootstrap-owner-ui', email: 'bootstrap-owner@example.test'};
let app, auth, db;
test.beforeAll(async () => {
  if (process.env.FIREBASE_PROJECT_ID !== target.projectId ||
      !/^(127\.0\.0\.1|localhost):9099$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
      !/^(127\.0\.0\.1|localhost):8080$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
      !process.env.MIND_COLOR_TEST_PASSWORD) throw Error('Local Firebase test runner required.');
  app = initializeApp({projectId: target.projectId}, 'admin-bootstrap-ui');
  auth = getAuth(app); db = getFirestore(app);
  await auth.createUser({uid: target.uid, email: target.email, password: process.env.MIND_COLOR_TEST_PASSWORD});
});
test.afterAll(async () => {
  if (auth) await auth.deleteUser(target.uid);
  if (app) await deleteApp(app);
});
async function signIn(page) {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', {name: '오늘의 마음색에 로그인'})).toBeVisible();
  // No password in Playwright call logs, trace, screenshots or saved fixtures.
  await page.evaluate(({email, password}) => {
    document.querySelector('#login-email').value = email;
    document.querySelector('#login-password').value = password;
    document.querySelector('#login-form').requestSubmit();
  }, {email: target.email, password: process.env.MIND_COLOR_TEST_PASSWORD});
}
test('단일 계정 claim 등록 후 재로그인하면 프로필 문서 없이 운영자 화면에 진입한다', async ({page}) => {
  await page.route('https://**/*', route => route.abort());
  await signIn(page);
  await expect(page.getByRole('heading', {name: '계정 권한을 확인해 주세요'})).toBeVisible();
  const review = await inspectAdminTarget({auth, target});
  expect(review.adminRegistered).toBe(false);
  expect((await db.doc('users/' + target.uid).get()).exists).toBe(false);
  const outcome = await applyAdminTarget({auth, target, review, confirmation: {
    projectId: target.projectId, uid: target.uid, reviewId: review.reviewId,
  }});
  expect(outcome.adminRegistered).toBe(true);
  expect((await auth.getUser(target.uid)).customClaims.role).toBe('admin');
  await page.getByRole('button', {name: '로그아웃', exact: true}).click();
  await signIn(page);
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await expect(page.getByRole('heading', {name: '운영자 공간', exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: '계정과 학급 권한 관리'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', {name: '운영자 공간', exact: true})).toBeVisible();
  expect((await db.doc('users/' + target.uid).get()).exists).toBe(false);
});
