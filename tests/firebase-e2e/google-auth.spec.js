import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color';
const users = [
  { uid: 'google-owner-ui', email: 'google-owner@example.test', role: 'admin' },
  { uid: 'google-collision-ui', email: 'google-collision@example.test', role: 'admin' },
  { uid: 'google-draft-ui', email: 'google-draft@example.test', role: 'student' },
];
const newcomer = 'google-newcomer@example.test';
const occupiedGoogle = 'google-existing-idp@example.test';
let app, auth, db;
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== projectId ||
    !/^127\.0\.0\.1:9099$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
    !/^127\.0\.0\.1:8080$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit local demo emulators required.');
  app = initializeApp({ projectId }, 'google-auth-ui');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const uid of [...users.map(user => user.uid), 'google-occupied-ui']) {
    try {
      await auth.deleteUser(uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
  }
  const imported = await auth.importUsers([
    {
      uid: 'google-occupied-ui',
      email: occupiedGoogle,
      emailVerified: true,
      providerData: [
        {
          uid: 'google-occupied-provider',
          providerId: 'google.com',
          email: occupiedGoogle,
          displayName: 'Synthetic Google account',
        },
      ],
    },
  ]);
  if (imported.failureCount) throw Error('Synthetic provider seed failed.');
  for (const user of users) {
    await auth.createUser({
      uid: user.uid,
      email: user.email,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
    });
    await auth.setCustomUserClaims(user.uid, {
      role: user.role,
      existingPermission: 'preserve-this',
    });
  }
});
test.afterAll(async () => {
  if (app) await deleteApp(app);
});
async function passwordLogin(page, user) {
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: user.email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText(user.role === 'admin' ? '운영자' : '학생');
}
async function openAccountMenu(page) {
  const menu = page.locator('.account-menu');
  if (!(await menu.evaluate(node => node.open))) await menu.locator('summary').click();
  await expect(menu).toHaveJSProperty('open', true);
}
async function openGoogle(page, button) {
  if (button === 'Google 계정 연결') await openAccountMenu(page);
  const opening = page.waitForEvent('popup');
  await page.getByRole('button', { name: button, exact: true }).click();
  const popup = await opening;
  await popup.waitForLoadState('domcontentloaded');
  expect(new URL(popup.url()).origin).toBe('http://127.0.0.1:9099');
  return popup;
}
async function chooseGoogle(popup, email) {
  const existing = popup.locator('.js-reuse-account').filter({ hasText: email });
  if (await existing.count()) {
    await existing.first().click();
    return;
  }
  await popup.locator('#add-account-button').click();
  await popup.locator('#email-input').fill(email);
  await popup.locator('#display-name-input').fill('가상 Google 사용자');
  await popup.locator('#sign-in').click();
}
test('기존 관리자 계정에 Google을 연결하고 같은 UID와 권한으로 다시 로그인한다', async ({
  page,
}) => {
  await passwordLogin(page, users[0]);
  await chooseGoogle(await openGoogle(page, 'Google 계정 연결'), users[0].email);
  await expect(page.locator('[data-action=google-link]')).toHaveText('Google 연결됨');
  await openAccountMenu(page);
  await expect(page.getByRole('button', { name: 'Google 연결됨', exact: true })).toBeVisible();
  const linked = await auth.getUser(users[0].uid);
  expect(linked.providerData.some(provider => provider.providerId === 'google.com')).toBe(true);
  expect(linked.customClaims).toEqual({ role: 'admin', existingPermission: 'preserve-this' });
  expect((await auth.getUserByEmail(users[0].email)).uid).toBe(users[0].uid);
  await openAccountMenu(page);
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(page.locator('#login-form')).toBeVisible();
  await chooseGoogle(await openGoogle(page, 'Google로 로그인'), users[0].email);
  await expect(page.getByRole('heading', { name: '오늘 할 일', exact: true })).toBeVisible();
  await openAccountMenu(page);
  await expect(page.locator('.account-identity')).toHaveText(users[0].email);
  expect((await auth.getUserByEmail(users[0].email)).uid).toBe(users[0].uid);
});
test('새 Google 계정에 역할을 자동 부여하지 않는다', async ({ page }) => {
  await page.goto('/#/login');
  await chooseGoogle(await openGoogle(page, 'Google로 로그인'), newcomer);
  await expect(page.getByRole('heading', { name: '학생 승인을 확인해 주세요' })).toBeVisible();
  const user = await auth.getUserByEmail(newcomer);
  expect(user.customClaims?.role).toBeUndefined();
  expect((await db.doc('users/' + user.uid).get()).exists).toBe(false);
  await expect(page.getByRole('heading', { name: '오늘 할 일', exact: true })).toHaveCount(0);
  await expect(page.locator('.main-nav a[href^="#/admin/"]')).toHaveCount(0);
});
test('다른 UID에 연결된 Google 계정은 병합하거나 권한을 옮기지 않는다', async ({ page }) => {
  await passwordLogin(page, users[1]);
  const other = await auth.getUserByEmail(occupiedGoogle);
  await chooseGoogle(await openGoogle(page, 'Google 계정 연결'), occupiedGoogle);
  await expect(page.getByRole('alert')).toContainText('다른 계정에 연결');
  await openAccountMenu(page);
  await expect(page.locator('.account-identity')).toHaveText(users[1].email);
  expect((await auth.getUserByEmail(occupiedGoogle)).uid).toBe(other.uid);
  expect((await auth.getUser(users[1].uid)).customClaims).toEqual({
    role: 'admin',
    existingPermission: 'preserve-this',
  });
  expect(
    (await auth.getUser(users[1].uid)).providerData.some(
      provider => provider.providerId === 'google.com',
    ),
  ).toBe(false);
});
test('계정 연결 후에도 작성 중인 학생 초안은 유지한다', async ({ page }) => {
  await passwordLogin(page, users[2]);
  await page.goto('/#/student/write');
  await page.getByLabel('오늘 기록의 제목').fill('Google 연결 후에도 유지하는 초안');
  await page
    .getByRole('textbox', { name: '나의 이야기', exact: true })
    .fill('아직 저장하지 않은 가상 이야기입니다.');
  await chooseGoogle(await openGoogle(page, 'Google 계정 연결'), users[2].email);
  await expect(page.locator('[data-action=google-link]')).toHaveText('Google 연결됨');
  await openAccountMenu(page);
  await expect(page.getByRole('button', { name: 'Google 연결됨', exact: true })).toBeVisible();
  await expect(page.getByLabel('오늘 기록의 제목')).toHaveValue('Google 연결 후에도 유지하는 초안');
  await expect(page.getByRole('textbox', { name: '나의 이야기', exact: true })).toHaveValue(
    '아직 저장하지 않은 가상 이야기입니다.',
  );
  expect((await db.collection('privateRecords/' + users[2].uid + '/records').get()).size).toBe(0);
});
test('Google 팝업을 닫으면 안전하게 취소하고 다시 시도할 수 있다', async ({ page }) => {
  await page.goto('/#/login');
  const popup = await openGoogle(page, 'Google로 로그인');
  await popup.close();
  await expect(page.locator('#auth-error')).toContainText('취소', { timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Google로 로그인', exact: true })).toBeEnabled();
});
