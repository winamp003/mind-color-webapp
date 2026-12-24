// 학생 명렬 on the administrator's 사용자 page (가입·승인 개편 v2 2단계). The administrator uploads
// the synthetic sample workbook (tests/fixtures/roster-sample.xlsx), previews, saves and deletes
// the school year; the Firestore documents are checked with the Admin SDK. A teacher is refused by
// the server. Synthetic accounts only. The roster used here is 2026 1학년; the sign-up matching
// spec uses 3학년, so the two never touch each other's sets.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { openAdminPage } from './helpers/admin-pages.js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color';
const prefix = 'roster-admin-e2e-';
const origin = 'http://127.0.0.1:5174';
const endpoint = '/.netlify/functions/roster-admin';
const sample = fileURLToPath(new URL('../fixtures/roster-sample.xlsx', import.meta.url));
const accounts = {
  admin: {
    uid: prefix + 'admin',
    email: prefix + 'admin@example.test',
    displayName: 'Synthetic roster admin',
    role: 'admin',
  },
  teacher: {
    uid: prefix + 'teacher',
    email: prefix + 'teacher@example.test',
    displayName: 'Synthetic roster teacher',
    role: 'teacher',
  },
};
let app, auth, db;

const rosterEntries = () =>
  db
    .collection('schoolRosterEntries')
    .where('schoolYear', '==', 2026)
    .where('grade', '==', 1)
    .get();
async function cleanup() {
  let batch = db.batch(),
    size = 0;
  const remove = ref => {
    batch.delete(ref);
    size++;
  };
  for (const doc of (await rosterEntries()).docs) remove(doc.ref);
  remove(db.doc('schoolRosterSets/2026_1'));
  for (const name of ['rosterOperations', 'staffChanges']) {
    const rows = await db.collection(name).where('actorUid', '==', accounts.admin.uid).get();
    for (const doc of rows.docs) remove(doc.ref);
  }
  const lock = await db.doc('adminLocks/account-management').get();
  if (lock.data()?.type === 'roster') remove(lock.ref);
  for (const account of Object.values(accounts)) {
    remove(db.doc('users/' + account.uid));
    remove(db.doc('accountAccess/' + account.uid));
  }
  if (size) await batch.commit();
}

test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit loopback demo emulator required.');
  app = initializeApp({ projectId: project }, 'roster-admin-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const { role, ...account } of Object.values(accounts)) {
    try {
      await auth.deleteUser(account.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      ...account,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(account.uid, { role });
  }
});
test.beforeEach(async () => {
  await cleanup();
  await db.doc('users/' + accounts.admin.uid).set({ displayName: accounts.admin.displayName });
});
test.afterAll(async () => {
  if (db) await cleanup();
  if (auth)
    for (const account of Object.values(accounts))
      await auth.deleteUser(account.uid).catch(() => {});
  if (app) await deleteApp(app);
});

async function openRoster(page, width) {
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
    { email: accounts.admin.email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText('운영자');
  await openAdminPage(page, 'users');
  await expect(page.locator('#roster-admin-title')).toHaveText('학생 명렬');
  await expect(page.locator('#roster-admin')).toContainText('아직 저장된 명렬이 없어요.');
}
async function choosePreview(page) {
  await page.locator('#roster-file').setInputFiles(sample);
  await expect(page.locator('#roster-file-name')).toContainText('roster-sample.xlsx');
  await page.locator('#roster-preview-open').click();
  await expect(page.locator('#roster-preview')).toBeFocused();
}
async function noSideScroll(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('the administrator previews, saves and deletes the sample roster', async ({ page }) => {
  await openRoster(page, 1440);
  await choosePreview(page);
  const preview = page.locator('#roster-preview');
  await expect(preview).toContainText('2026학년도 1학년');
  await expect(preview).toContainText('추가 84명');
  await expect(preview).toContainText('확인 필요 3명');
  await expect(preview).toContainText('변경 없음 0명');
  await expect(preview).toContainText('토목건축과 2반');
  // Counts and numbers only: no name and no memo reaches the page.
  for (const text of ['김가상', 'KIM ALEKSEI', '전출', '가상교사'])
    expect(await preview.textContent()).not.toContain(text);
  await page.locator('#roster-save').click();
  await expect(page.locator('#roster-message')).toContainText('추가 84명');
  await expect(page.locator('#roster-message')).toBeFocused();
  await expect(page.locator('#roster-admin')).toContainText('2026학년도 1학년 · 84명 · 14개 반');

  const saved = await rosterEntries();
  expect(saved.size).toBe(84);
  const foreign = (await db.doc('schoolRosterEntries/2026_11302').get()).data();
  expect(Object.keys(foreign).sort()).toEqual([
    'code',
    'grade',
    'name',
    'names',
    'number',
    'schoolYear',
    'setVersion',
    'status',
    'studentNumber',
    'updatedAt',
    'uploadId',
  ]);
  expect(foreign.names).toEqual(['KIM ALEKSEI', '김가상']);
  expect((await db.doc('schoolRosterEntries/2026_11001').get()).data().status).toBe('left');
  const set = (await db.doc('schoolRosterSets/2026_1').get()).data();
  expect(set.version).toBe(1);
  expect(set.count).toBe(84);
  expect(set.codes).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  expect(set.updatedBy).toBe(accounts.admin.uid);
  const history = await db
    .collection('staffChanges')
    .where('actorUid', '==', accounts.admin.uid)
    .get();
  expect(history.docs.map(doc => doc.data().type)).toEqual(['roster']);
  expect(JSON.stringify(history.docs[0].data())).not.toContain('김가상');
  expect((await db.doc('adminLocks/account-management').get()).exists).toBe(false);

  // The same file again changes nothing.
  await choosePreview(page);
  await expect(page.locator('#roster-preview')).toContainText('변경 없음 84명');
  await page.locator('.roster-actions [data-action="roster-cancel"]').click();
  await expect(page.locator('#roster-preview')).toHaveCount(0);

  // Deleting the school year needs its own look and its own confirm.
  await page.locator('#roster-delete-year').selectOption('2026');
  await page.locator('#roster-delete-open').click();
  await expect(page.locator('#roster-delete-preview')).toBeFocused();
  await expect(page.locator('#roster-delete-preview')).toContainText(
    '2026학년도 명렬 84명을 지워요.',
  );
  await expect(page.locator('#roster-delete-commit')).toBeDisabled();
  await page.locator('#roster-delete-confirm').check();
  await page.locator('#roster-delete-commit').click();
  await expect(page.locator('#roster-delete-message')).toContainText('2026학년도 명렬을 지웠어요.');
  expect((await rosterEntries()).size).toBe(0);
  const emptied = (await db.doc('schoolRosterSets/2026_1').get()).data();
  expect([emptied.count, emptied.codes.length, emptied.version]).toEqual([0, 0, 2]);
});

test('a teacher or a missing token is refused by the roster server', async () => {
  const signIn = async email => {
    const response = await fetch(
      'http://' +
        process.env.FIREBASE_AUTH_EMULATOR_HOST +
        '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password: process.env.MIND_COLOR_TEST_PASSWORD,
          returnSecureToken: true,
        }),
      },
    );
    const value = await response.json();
    if (!response.ok || typeof value.idToken !== 'string') throw Error('Synthetic sign-in failed.');
    return value.idToken;
  };
  const post = async (token, body) => {
    const response = await fetch(origin + endpoint, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  const teacher = await signIn(accounts.teacher.email);
  expect(await post(teacher, { action: 'status' })).toEqual({
    status: 403,
    body: { code: 'ADMIN_REQUIRED' },
  });
  expect((await post('', { action: 'status' })).status).toBe(401);
  // An administrator token works on the same endpoint.
  const admin = await signIn(accounts.admin.email);
  const status = await post(admin, { action: 'status' });
  expect(status.status).toBe(200);
  expect(Array.isArray(status.body.sets)).toBe(true);
});

for (const width of [360, 768, 1440])
  test(
    'the roster page and its preview fit ' + width + 'px without side scrolling',
    async ({ page }) => {
      await openRoster(page, width);
      await noSideScroll(page);
      await choosePreview(page);
      await page.locator('.roster-notes > summary').click();
      await noSideScroll(page);
      await expect(page.locator('#roster-save')).toBeVisible();
    },
  );

// The system file picker answers on the input that opened it. A late answer can redraw the page
// while the picker is open: the choice then lands on an input that is no longer on the page, and
// it used to be lost without a word (the keyboard test below failed once this way, 2026-12-24).
test('a file chosen while the page was redrawn still reaches the roster', async ({ page }) => {
  await openRoster(page, 1440);
  await page.evaluate(() => {
    window.__pickInput = document.querySelector('#roster-file');
  });
  // The redraw: 새로고침 asks the server again and the page is drawn anew when it answers.
  await page.locator('#roster-reload').click();
  await expect(page.locator('#roster-admin')).toContainText('아직 저장된 명렬이 없어요.');
  await expect(page.locator('#roster-file')).toBeEnabled();
  expect(await page.evaluate(() => window.__pickInput.isConnected)).toBe(false);
  // The picker answers on the old input, the way the browser does.
  await page.evaluate(
    bytes => {
      const file = new File([new Uint8Array(bytes)], 'roster-sample.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const chosen = new DataTransfer();
      chosen.items.add(file);
      window.__pickInput.files = chosen.files;
      window.__pickInput.dispatchEvent(new Event('input', { bubbles: true }));
      window.__pickInput.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [...readFileSync(sample)],
  );
  await expect(page.locator('#roster-file-name')).toContainText('roster-sample.xlsx');
  await expect(page.locator('#roster-file-name')).toBeFocused();
  await page.locator('#roster-preview-open').click();
  await expect(page.locator('#roster-preview')).toContainText('추가 84명');
  await page.locator('.roster-actions [data-action="roster-cancel"]').click();
  expect((await rosterEntries()).size).toBe(0);
});

test('the roster can be previewed and saved with the keyboard', async ({ page }) => {
  await openRoster(page, 1440);
  await page.locator('#roster-file').setInputFiles(sample);
  await expect(page.locator('#roster-file-name')).toBeFocused();
  await page.locator('#roster-preview-open').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#roster-preview')).toBeFocused();
  for (let step = 0; step < 6; step++) {
    if (await page.locator('#roster-save').evaluate(node => node === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(page.locator('#roster-save')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#roster-message')).toBeFocused();
  expect((await rosterEntries()).size).toBe(84);
});
