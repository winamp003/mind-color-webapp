import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { openAdminPage } from './helpers/admin-pages.js';
import { addAdminBadge, expectVisibleAdminFocus } from './helpers/admin-action-focus.js';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { createApprovalHandler, userReview } from '../../server/user-approval-core.mjs';
import { firebaseApprovalDependencies } from '../../server/user-approval-firebase.mjs';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  adminUid = 'approval-ui-admin',
  pendingUid = 'approval-ui-pending',
  teacherUid = 'approval-ui-teacher',
  raceUid = 'approval-ui-race';
const email = uid => `${uid}@example.test`;
const auditId = uid => createHash('sha256').update(uid).digest('hex');
let app, auth, db;
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== projectId ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit local demo environment required.');
  app = initializeApp({ projectId }, 'approval-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const uid of [adminUid, pendingUid, teacherUid, raceUid]) {
    try {
      await auth.deleteUser(uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await db.doc('roleApprovals/' + auditId(uid)).delete();
    await auth.createUser({
      uid,
      email: email(uid),
      password: process.env.MIND_COLOR_TEST_PASSWORD,
    });
    await auth.setCustomUserClaims(
      uid,
      uid === adminUid ? { role: 'admin' } : { existingPermission: 'preserve-this' },
    );
  }
});
test.afterAll(async () => {
  if (app) await deleteApp(app);
});
async function login(page, uid) {
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: email(uid), password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  // Approvals are on the 사용자 page; other accounts keep the original login without waiting here.
  if (uid === adminUid) {
    await expect(page.locator('.account-role')).toHaveText('운영자');
    await openAdminPage(page, 'users');
  }
}
async function api(page, body) {
  return page.evaluate(async body => {
    const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
    const { getApps } = await import('/node_modules/.vite/deps/firebase_app.js');
    const auth = getAuth(getApps().find(app => app.name === 'mind-color-webapp'));
    const token = await auth.currentUser.getIdToken(true);
    const response = await fetch('/.netlify/functions/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }, body);
}
async function expectApprovalHistory(page, uid, role) {
  await expect(page.locator('#admin-directory-search-submit')).toBeEnabled();
  await expectVisibleAdminFocus(page, '#approval-notice');
  await expect(page.locator('#approval-notice')).toContainText(role + ' 역할 승인');
  const search = page.locator('#admin-directory-search');
  await search.fill(email(uid));
  await search.press('Enter');
  const row = page.locator('[data-directory-user="' + uid + '"]');
  await expect(row).toContainText(role + ' 승인');
  const record = (await db.doc('roleApprovals/' + auditId(uid)).get()).data();
  await expect(row.locator('time')).toHaveAttribute(
    'datetime',
    new Date(record.verifiedAt).toISOString(),
  );
  await expect(row.locator('time')).toContainText(/\d{2}:\d{2}/);
  await expect(row.locator('[data-action="directory-approval"]')).toHaveCount(0);
}

for (const width of [360, 768, 1440]) {
  test(
    'approval form opens beside the selected row and keeps keyboard focus at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await login(page, adminUid);
      await addAdminBadge(page);
      const row = page.locator('[data-approval-user="' + raceUid + '"]');
      await row.getByRole('button', { name: '승인 대상 선택' }).press('Enter');
      await expectVisibleAdminFocus(page, '#approval-role');
      expect(await row.evaluate(node => node.nextElementSibling?.id)).toBe('approval-form');
      await expect(page.locator('#approval-form')).toContainText(raceUid);
      await page.keyboard.press('Tab');
      await expectVisibleAdminFocus(page, '#approval-confirm');
      await page.keyboard.press('Space');
      await expect(page.locator('#approval-confirm')).toBeChecked();
      await page.keyboard.press('Tab');
      await expectVisibleAdminFocus(page, '#approval-form button[type="submit"]');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      expect((await auth.getUser(raceUid)).customClaims.role).toBeUndefined();
    },
  );
}
test('administrator approves one UID; forced refresh opens student UI and preserves other claims', async ({
  page,
  browser,
}) => {
  const student = await browser.newPage();
  try {
    await login(student, pendingUid);
    await expect(student.locator('[data-action="refresh-role"]')).toBeVisible();
    await login(page, adminUid);
    const row = page.locator(`[data-approval-user="${pendingUid}"]`);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: '승인 대상 선택' }).click();
    await expect(page.locator('#approval-form')).toContainText(pendingUid);
    const submit = page.locator('#approval-form button[type="submit"]');
    await expect(submit).toBeDisabled();
    await page.locator('#approval-confirm').check();
    await submit.click();
    await expect(row).toHaveCount(0);
    await expectApprovalHistory(page, pendingUid, '학생');
    expect((await auth.getUser(pendingUid)).customClaims).toEqual({
      existingPermission: 'preserve-this',
      role: 'student',
    });
    expect((await auth.getUser(teacherUid)).customClaims.role).toBeUndefined();
    expect((await db.doc('roleApprovals/' + auditId(pendingUid)).get()).data().state).toBe(
      'approved',
    );
    expect((await db.doc('users/' + pendingUid).get()).exists).toBe(false);
    await student.locator('[data-action="refresh-role"]').click();
    await expect(student.locator('.account-role')).toHaveText('학생');
    await expect(student.locator('.access-error')).toHaveCount(0);
    await student.goto('/#/student/write');
    await expect(student.locator('#journal-save-form[data-activity="write"]')).toBeVisible();
    await expect(student.locator('#journal-form')).toHaveCount(0);
    const denied = await api(student, { action: 'list' });
    expect(denied.status).toBe(403);
  } finally {
    await student.close();
  }
});
test('teacher approval grants no class membership or private record access', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await login(page, adminUid);
  await addAdminBadge(page);
  const row = page.locator(`[data-approval-user="${teacherUid}"]`);
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '승인 대상 선택' }).click();
  await page.locator('#approval-confirm').check();
  await page.locator('#approval-role').selectOption('teacher');
  await expect(page.locator('#approval-confirm')).not.toBeChecked();
  await page.locator('#approval-confirm').check();
  await page.locator('#approval-form button[type="submit"]').click();
  await expect(row).toHaveCount(0);
  await expectApprovalHistory(page, teacherUid, '교사');
  expect((await auth.getUser(teacherUid)).customClaims).toEqual({
    existingPermission: 'preserve-this',
    role: 'teacher',
  });
  expect((await db.collection('users/' + teacherUid + '/enrollments').get()).size).toBe(0);
  const teacher = await browser.newPage();
  try {
    await login(teacher, teacherUid);
    await expect(teacher.locator('.account-role')).toHaveText('교사');
    await expect(teacher.locator('main h1')).toHaveText('승인된 학급이 없어요');
    await expect(teacher.locator('.access-error')).toHaveCount(0);
  } finally {
    await teacher.close();
  }
});
test('actual endpoint rejects admin role payload and a server-demoted administrator', async ({
  page,
}) => {
  await login(page, adminUid);
  await expect(page.locator('.account-role')).toHaveText('운영자');
  const before = await auth.getUser(raceUid);
  const payload = {
    action: 'approve',
    uid: raceUid,
    email: before.email,
    confirmedUid: raceUid,
    review: userReview(before),
    role: 'admin',
  };
  expect((await api(page, payload)).status).toBe(400);
  expect((await auth.getUser(raceUid)).customClaims.role).toBeUndefined();
  await auth.setCustomUserClaims(adminUid, { role: 'student' });
  try {
    expect((await api(page, { action: 'list' })).status).toBe(403);
    expect((await auth.getUser(raceUid)).customClaims.role).toBeUndefined();
  } finally {
    await auth.setCustomUserClaims(adminUid, { role: 'admin' });
  }
});
test('real Firestore atomic reservation permits one concurrent grant only', async () => {
  const deps = firebaseApprovalDependencies(),
    base = await auth.getUser(raceUid),
    identity = { uid: adminUid, role: 'admin' };
  let writes = 0;
  const handler = createApprovalHandler({
    ...deps,
    verifyToken: async () => identity,
    setClaims: async (uid, claims) => {
      writes++;
      await deps.setClaims(uid, claims);
    },
  });
  const payload = {
    action: 'approve',
    uid: raceUid,
    email: base.email,
    confirmedUid: raceUid,
    review: userReview(base),
  };
  const send = role =>
    handler(
      new Request('http://127.0.0.1:5174/.netlify/functions/admin-users', {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:5174',
          'Content-Type': 'application/json',
          Authorization: 'Bearer emulator-test',
        },
        body: JSON.stringify({ ...payload, role }),
      }),
    );
  const results = await Promise.all([send('student'), send('teacher')]);
  expect(results.filter(result => result.status === 200)).toHaveLength(1);
  expect(writes).toBe(1);
  expect((await auth.getUser(raceUid)).customClaims.existingPermission).toBe('preserve-this');
  expect((await db.doc('roleApprovals/' + auditId(raceUid)).get()).data().state).toBe('approved');
});
test('Vite never serves local administrator or environment files', async ({ request }) => {
  for (const path of [
    '/.env.local',
    '/.admin-target.local.json',
    '/.admin-credential-path.local',
    '/.tools/connect-user-approval-ui.mjs',
  ]) {
    const response = await request.get(path);
    expect([403, 404]).toContain(response.status());
  }
});
test('new Google signup can be approved by UID and refresh into student UI', async ({
  page,
  browser,
}) => {
  const googleEmail = 'approval-ui-google@example.test';
  try {
    const old = await auth.getUserByEmail(googleEmail);
    await db.doc('roleApprovals/' + auditId(old.uid)).delete();
    await auth.deleteUser(old.uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }
  const newcomer = await browser.newPage();
  try {
    await newcomer.goto('/#/login');
    const opening = newcomer.waitForEvent('popup');
    await newcomer.getByRole('button', { name: 'Google로 로그인', exact: true }).click();
    const popup = await opening;
    await popup.waitForLoadState('domcontentloaded');
    expect(new URL(popup.url()).origin).toBe('http://127.0.0.1:9099');
    await popup.locator('#add-account-button').click();
    await popup.locator('#email-input').fill(googleEmail);
    await popup.locator('#display-name-input').fill('테스트 Google 승인');
    await popup.locator('#sign-in').click();
    await expect(newcomer.locator('[data-action="refresh-role"]')).toBeVisible();
    const target = await auth.getUserByEmail(googleEmail);
    expect(target.customClaims?.role).toBeUndefined();
    expect(target.providerData.some(item => item.providerId === 'google.com')).toBe(true);
    await login(page, adminUid);
    const row = page.locator(`[data-approval-user="${target.uid}"]`);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: '승인 대상 선택' }).click();
    await expect(page.locator('#approval-form')).toContainText(target.uid);
    await expect(page.locator('#approval-form')).toContainText(googleEmail);
    await page.locator('#approval-confirm').check();
    await page.locator('#approval-form button[type="submit"]').click();
    await expect(row).toHaveCount(0);
    expect((await auth.getUser(target.uid)).customClaims.role).toBe('student');
    await newcomer.locator('[data-action="refresh-role"]').click();
    await expect(newcomer.locator('.account-role')).toHaveText('학생');
    await expect(newcomer.locator('.access-error')).toHaveCount(0);
  } finally {
    await newcomer.close();
  }
});
