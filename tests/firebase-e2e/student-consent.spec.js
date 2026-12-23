import { test, expect } from '@playwright/test';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { schoolInfoDone } from '../fixtures/school-info.js';
import { emptyConsent } from '../../src/consent-policy.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
if (
  ![process.env.FIREBASE_AUTH_EMULATOR_HOST, process.env.FIRESTORE_EMULATOR_HOST].every(host =>
    /^127\.0\.0\.1:\d+$/.test(host || ''),
  ) ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Local emulators required');
const app = initializeApp({ projectId: 'demo-mind-color' }, 'privacy-tests');
const auth = getAuth(app),
  db = getFirestore(app);
const action = key => '[data-consent-action="' + key + '"]';
const setting = (page, key) => page.locator('#ai-consent-' + key);
const ledger = uid => db.doc('studentConsents/' + uid);

async function createStudent() {
  const uid = 'consent-' + crypto.randomUUID();
  await auth.createUser({
    uid,
    email: uid + '@example.test',
    password: process.env.MIND_COLOR_TEST_PASSWORD,
  });
  await auth.setCustomUserClaims(uid, { role: 'student' });
  await db.doc('users/' + uid).set({ displayName: '가상 학생', ...schoolInfoDone() });
  return uid;
}
async function login(page, uid) {
  await page.goto('/#/login');
  await page.getByLabel('이메일', { exact: true }).fill(uid + '@example.test');
  await page.getByLabel('비밀번호', { exact: true }).fill(process.env.MIND_COLOR_TEST_PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('학생');
}
async function settings(page) {
  await page.evaluate(() => {
    location.hash = '#/student/settings';
  });
  await expect(setting(page, 'service')).toBeEnabled();
}
async function toggle(page, key, on) {
  const option = setting(page, key);
  await option.setChecked(on);
  await expect(option).toBeEnabled();
  await expect(option).toBeChecked({ checked: on });
}
async function guard(page) {
  const blocked = [];
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (
      !['localhost', '127.0.0.1'].includes(u.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(u.pathname)
    ) {
      blocked.push('external or API');
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  page.on('pageerror', () => blocked.push('browser exception'));
  return () => expect(blocked).toEqual([]);
}
for (const width of [360, 768, 1440]) {
  test('first decision, keyboard settings and withdrawal at ' + width + 'px', async ({ page }) => {
    const checked = await guard(page),
      uid = await createStudent();
    await page.setViewportSize({ width, height: 800 });
    await login(page, uid);
    const start = page.locator('.consent-start');
    await expect(start).toBeVisible();
    expect((await ledger(uid).get()).exists).toBe(false);
    await page.locator(action('decline')).press('Enter');
    await expect(start).toHaveCount(0);
    await expect
      .poll(async () => (await ledger(uid).get()).data()?.choices)
      .toEqual(emptyConsent());
    await settings(page);
    await expect(setting(page, 'teacher')).toBeDisabled();
    await expect(setting(page, 'text')).toBeDisabled();
    await setting(page, 'service').press('Space');
    await expect(setting(page, 'teacher')).toBeEnabled();
    await expect(setting(page, 'photo')).not.toBeChecked();
    await expect(setting(page, 'learning')).not.toBeChecked();
    await expect(
      page.locator('[data-action="worksheet-consent"][data-enabled="true"]'),
    ).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await toggle(page, 'teacher', true);
    await toggle(page, 'learning', true);
    await expect(
      page.locator('[data-action="worksheet-consent"][data-enabled="true"]'),
    ).toBeEnabled();
    await toggle(page, 'service', false);
    await expect(setting(page, 'teacher')).not.toBeChecked();
    await expect(setting(page, 'learning')).toBeDisabled();
    await page.locator(action('history')).press('Enter');
    await expect(page.locator('.consent-history li')).toHaveCount(5);
    expect((await ledger(uid).get()).data().choices).toEqual(emptyConsent());
    checked();
  });
}
test('server choice survives sign-in, changes on second device, stays private and expires', async ({
  page,
  browser,
}) => {
  const uid = await createStudent(),
    checked = await guard(page);
  const other = await browser.newPage({ baseURL: 'http://127.0.0.1:5174' });
  try {
    const checkedOther = await guard(other);
    await login(page, uid);
    await page.locator(action('accept')).click();
    await expect(page.locator('.consent-start')).toHaveCount(0);
    await expect
      .poll(async () => (await ledger(uid).get()).data()?.choices)
      .toEqual({ ...emptyConsent(), service: true });
    await page.locator('.activity-card[data-activity="write"]').click();
    await page.locator('#journal-title').fill('가상 활동');
    await page.locator('#journal-body').fill('기록 저장만 선택한 가상 글');
    await page.locator('#journal-save-form button[type="submit"]').click();
    await expect(page).toHaveURL(/student\/home$/);
    expect((await db.collection('privateRecords/' + uid + '/records').get()).size).toBe(1);
    await settings(page);
    await toggle(page, 'teacher', true);
    expect(
      (await db.collectionGroup('sharedRecords').where('authorUid', '==', uid).get()).empty,
    ).toBe(true);
    await toggle(page, 'text', true);
    await toggle(page, 'research', true);
    await page.locator('.account-menu:not([open]) summary').click();
    await page.getByRole('button', { name: '로그아웃', exact: true }).click();
    await expect(page.getByLabel('이메일', { exact: true })).toBeVisible();
    await login(page, uid);
    await settings(page);
    await expect(setting(page, 'text')).toBeChecked();
    await login(other, uid);
    await settings(other);
    await expect(setting(other, 'research')).toBeChecked();
    // A second device revoking text access must not replace a focused Korean search.
    await page.evaluate(() => {
      location.hash = '#/student/records';
    });
    const field = page.locator('#record-search');
    await field.focus();
    const original = await field.elementHandle();
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
      await toggle(other, 'text', false);
      await expect
        .poll(() =>
          page.evaluate(
            async () => !(await import('/src/app/controllers.js')).aiConsent.state.text,
          ),
        )
        .toBe(true);
      expect(
        await original.evaluate(
          element => element.isConnected && document.activeElement === element,
        ),
      ).toBe(true);
      await cdp.send('Input.insertText', { text: '한글' });
      await expect(field).toHaveValue('한글');
    } finally {
      await cdp.detach();
    }
    await settings(page);
    await expect(setting(page, 'text')).not.toBeChecked();
    await expect(setting(page, 'research')).toBeChecked();
    await toggle(other, 'service', false);
    await expect(setting(page, 'research')).toBeDisabled();
    await expect(setting(page, 'teacher')).not.toBeChecked();
    expect((await db.collection('privateRecords/' + uid + '/records').get()).size).toBe(1);
    await ledger(uid).set(studentConsentFixture({ text: true }, Date.now() - 366 * 86400000));
    await expect(page.getByText(/유효기간이나 동의서가 바뀌었어요/)).toBeVisible();
    await expect(setting(other, 'text')).toBeDisabled();
    checked();
    checkedOther();
  } finally {
    await other.close();
  }
});
