import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Local emulator runner required.');
const app = initializeApp({ projectId: 'demo-mind-color' }, 'mutation-lock-tests');
const auth = getAuth(app),
  db = getFirestore(app);
const students = {
  a: { uid: 'lock-student-a', email: 'lock-student-a@example.test' },
  b: { uid: 'lock-student-b', email: 'lock-student-b@example.test' },
};
const endpoint = '**/.netlify/functions/record-delete';
test.beforeAll(async () => {
  for (const user of Object.values(students)) {
    try {
      await auth.createUser({ ...user, password: process.env.MIND_COLOR_TEST_PASSWORD });
    } catch (error) {
      if (error.code !== 'auth/uid-already-exists' && error.code !== 'auth/email-already-exists')
        throw error;
      await auth.updateUser(user.uid, {
        password: process.env.MIND_COLOR_TEST_PASSWORD,
        disabled: false,
      });
    }
    await auth.setCustomUserClaims(user.uid, { role: 'student' });
    await db.doc('studentConsents/' + user.uid).set(studentConsentFixture());
    await db.doc('users/' + user.uid).set({
      displayName: '잠금 검증 가상 학생',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  }
});
async function login(page, key = 'a', navigate = true) {
  if (navigate) await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
  await page.getByLabel('이메일', { exact: true }).fill(students[key].email);
  await page.getByLabel('비밀번호', { exact: true }).fill(process.env.MIND_COLOR_TEST_PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.access-error')).toHaveCount(0);
}
async function seedRecord(id, key = 'a') {
  const ref = db.doc('privateRecords/' + students[key].uid + '/records/' + id);
  await ref.set({
    authorUid: students[key].uid,
    title: '잠금 회귀 가상 기록',
    body: '가상 기록만 사용합니다.',
    color: '#A8BFCF',
    colorName: '안개 파랑',
    emotions: ['편안해요'],
    date: '2026-12-03',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  return ref;
}
async function openDelete(page, id) {
  await page.goto('/#/student/record/' + id);
  await page.locator('[data-action="delete-record"]').click();
  await page.locator('#record-delete-form button[type="submit"]').click();
}
async function assertLocked(page) {
  await expect(page.locator('#main-content')).toHaveJSProperty('inert', true);
  await expect(page.locator('#main-content')).toHaveAttribute('aria-busy', 'true');
  const menu = page.locator('.main-nav a').first();
  await expect(menu).toHaveAttribute('aria-disabled', 'true');
  await expect(menu).toHaveJSProperty('tabIndex', -1);
}
async function assertUnlocked(page) {
  await expect(page.locator('#main-content')).toHaveJSProperty('inert', false);
  await expect(page.locator('#main-content')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('[data-mutation-locked]')).toHaveCount(0);
  await expect(page.locator('.main-nav a').first()).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('.main-nav a').first()).toHaveJSProperty('tabIndex', 0);
}
async function tokenRerender(page, key = 'a') {
  const previous = await page.locator('#main-content').elementHandle(),
    marker = crypto.randomUUID();
  const user = await auth.getUser(students[key].uid);
  await auth.setCustomUserClaims(students[key].uid, {
    ...user.customClaims,
    role: 'student',
    mutationLockTest: marker,
  });
  expect(
    await page.evaluate(async marker => {
      const helper = await import('/tests/firebase-e2e/helpers/browser-session.js');
      return helper.refreshStudentToken(marker);
    }, marker),
  ).toBe(true);
  await expect.poll(() => previous.evaluate(node => node.isConnected)).toBe(false);
  await assertLocked(page);
}
async function storageRerender(page) {
  const previous = await page.locator('#main-content').elementHandle();
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: null })));
  await expect.poll(() => previous.evaluate(node => node.isConnected)).toBe(false);
  await assertLocked(page);
}
async function blockedNavigation(page, hash) {
  // Exercise a real pointer: locator.click() intentionally waits on aria-disabled links.
  const menu = page.locator('.main-nav a[href="#/student/home"]'),
    box = await menu.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(new RegExp(hash.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
  const restored = await page.evaluate(
    () =>
      new Promise(resolve => {
        window.addEventListener('hashchange', () => resolve(location.hash), { once: true });
        location.hash = '/student/home';
      }),
  );
  expect(restored).toBe(hash);
  await assertLocked(page);
  await page.evaluate(() =>
    document
      .querySelector('[data-action="edit-record"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
  );
  expect(await page.evaluate(() => location.hash)).toBe(hash);
}
async function pendingDelete(page, outcome) {
  let release,
    startedResolve,
    finishedResolve,
    calls = 0;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    started = new Promise(resolve => {
      startedResolve = resolve;
    }),
    finished = new Promise(resolve => {
      finishedResolve = resolve;
    });
  await page.route(endpoint, async route => {
    calls++;
    startedResolve();
    await gate;
    if (outcome === 'success') await route.continue();
    else if (outcome === 'network') await route.abort('failed');
    else
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'DELETE_UNAVAILABLE' } }),
      });
    finishedResolve();
  });
  return { started, finished, release: () => release(), calls: () => calls };
}
for (const outcome of ['success', 'failure', 'network'])
  test(
    'pending delete survives token refresh and rerenders, then unlocks after ' + outcome,
    async ({ page }) => {
      const id = 'lock-delete-' + outcome,
        ref = await seedRecord(id);
      await login(page);
      const pending = await pendingDelete(page, outcome);
      try {
        await openDelete(page, id);
        await pending.started;
        await assertLocked(page);
        await tokenRerender(page);
        await storageRerender(page);
        await blockedNavigation(page, '#/student/record/' + id);
        await page.evaluate(() => {
          const form = document.querySelector('#record-delete-form');
          form.requestSubmit();
          form.requestSubmit();
        });
        expect(pending.calls()).toBe(1);
        pending.release();
        if (outcome === 'success') {
          await expect(page).toHaveURL(/student\/records$/);
          expect((await ref.get()).exists).toBe(false);
        } else {
          await expect(page.locator('#toast')).toContainText('기록을 삭제하지 못했어요');
          expect((await ref.get()).exists).toBe(true);
          await expect(page).toHaveURL(new RegExp('student/record/' + id + '$'));
        }
        await assertUnlocked(page);
        expect(pending.calls()).toBe(1);
        await page.locator('.main-nav a[href="#/student/home"]').click();
        await expect(page).toHaveURL(/student\/home$/);
      } finally {
        pending.release();
        await ref.delete();
      }
    },
  );
test('pending save keeps its snapshot and one write through token and storage rerenders', async ({
  page,
}) => {
  await login(page, 'b');
  await page.locator('.activity-card[data-activity="write"]').click();
  const title = '잠금 저장 ' + crypto.randomUUID(),
    body = '저장 전 확인한 가상 초안';
  await page.locator('#journal-title').fill(title);
  await page.locator('#journal-body').fill(body);
  try {
    await page.evaluate(async () => {
      const helper = await import('/tests/firebase-e2e/helpers/browser-session.js');
      // Drop the connection as the authorized write begins. A new write after
      // the offline notification must instead be denied (separate test below).
      const form = document.querySelector('#journal-save-form');
      const offline = helper.setRecordNetwork(false);
      form.requestSubmit();
      form.requestSubmit();
      await offline;
    });
    await assertLocked(page);
    await tokenRerender(page, 'b');
    await storageRerender(page);
    await blockedNavigation(page, '#/student/write');
    await page.evaluate(() => {
      const form = document.querySelector('#journal-save-form');
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(page.locator('#journal-body')).toHaveValue(body);
  } finally {
    await page.evaluate(async () => {
      const helper = await import('/tests/firebase-e2e/helpers/browser-session.js');
      await helper.setRecordNetwork(true);
    });
  }
  await expect(page).toHaveURL(/student\/home$/);
  await assertUnlocked(page);
  const records = await db
    .collection('privateRecords/' + students.b.uid + '/records')
    .where('title', '==', title)
    .get();
  expect(records.size).toBe(1);
  expect(records.docs[0].data().body).toBe(body);
  await records.docs[0].ref.delete();
});
test('an old deletion response cannot unlock a different student pending mutation', async ({
  page,
}) => {
  const oldId = 'lock-old-session',
    newId = 'lock-new-session',
    oldRef = await seedRecord(oldId),
    newRef = await seedRecord(newId, 'b');
  await login(page);
  let releaseOld, releaseNew, startedOldResolve, startedNewResolve;
  const oldGate = new Promise(resolve => {
      releaseOld = resolve;
    }),
    newGate = new Promise(resolve => {
      releaseNew = resolve;
    });
  const startedOld = new Promise(resolve => {
      startedOldResolve = resolve;
    }),
    startedNew = new Promise(resolve => {
      startedNewResolve = resolve;
    });
  await page.route(endpoint, async route => {
    const old = route.request().postDataJSON().recordId === oldId;
    (old ? startedOldResolve : startedNewResolve)();
    await (old ? oldGate : newGate);
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'DELETE_UNAVAILABLE' } }),
    });
  });
  await page.evaluate(() => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const response = await originalFetch(...args);
      if (String(args[0]).endsWith('/record-delete')) {
        const originalJson = response.json.bind(response);
        response.json = async () => {
          const value = await originalJson();
          setTimeout(() => {
            globalThis.__lockTestDeletionSettled = true;
          }, 0);
          return value;
        };
      }
      return response;
    };
  });
  try {
    await openDelete(page, oldId);
    await startedOld;
    await assertLocked(page);
    // The logout button reloads the document; use a real SDK session event to
    // exercise an old handler and a new account in the same application instance.
    await page.evaluate(async () => {
      const helper = await import('/tests/firebase-e2e/helpers/browser-session.js');
      await helper.signOutSyntheticSession();
    });
    await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
    await login(page, 'b', false);
    try {
      await openDelete(page, newId);
      await startedNew;
      await assertLocked(page);
      releaseOld();
      // Observe body consumption and the next task, after the old submit finally.
      await expect
        .poll(() => page.evaluate(() => globalThis.__lockTestDeletionSettled === true))
        .toBe(true);
      await storageRerender(page);
      await blockedNavigation(page, '#/student/record/' + newId);
    } finally {
      releaseNew();
    }
    await expect(page.locator('#toast')).toContainText('기록을 삭제하지 못했어요');
    await assertUnlocked(page);
    expect((await oldRef.get()).exists).toBe(true);
    expect((await newRef.get()).exists).toBe(true);
  } finally {
    releaseOld();
    releaseNew();
    await oldRef.delete();
    await newRef.delete();
  }
});

test('an offline account cannot begin a new write on an unconfirmed consent snapshot', async ({
  page,
}) => {
  await login(page, 'b');
  await page.locator('.activity-card[data-activity="write"]').click();
  const title = '오프라인 확인 ' + crypto.randomUUID();
  await page.locator('#journal-title').fill(title);
  await page.locator('#journal-body').fill('동의 미확인 상태에서 유지할 가상 글');
  try {
    await page.evaluate(async () => {
      const helper = await import('/tests/firebase-e2e/helpers/browser-session.js');
      await helper.setRecordNetwork(false);
    });
    await expect(page.getByText(/서버에서 내 선택을 확인하지 못했어요/)).toBeVisible();
    await page.locator('#journal-save-form button[type="submit"]').click();
    await assertUnlocked(page);
    await expect(page.locator('#journal-title')).toHaveValue(title);
  } finally {
    await page.evaluate(async () => {
      const helper = await import('/tests/firebase-e2e/helpers/browser-session.js');
      await helper.setRecordNetwork(true);
    });
  }
  await expect(page.getByText(/서버에서 내 선택을 확인하지 못했어요/)).toHaveCount(0);
  expect(
    (
      await db
        .collection('privateRecords/' + students.b.uid + '/records')
        .where('title', '==', title)
        .get()
    ).empty,
  ).toBe(true);
});
