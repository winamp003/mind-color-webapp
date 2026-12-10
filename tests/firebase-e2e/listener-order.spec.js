// Listener registration order of the real app (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 0).
// The click, cancel and Korean-input guards depend on which listener is registered first, so the
// order must stay the same when src/main.js is split. Only listeners that app code under /src/
// registers directly are recorded (Firebase, Vite and other libraries are left out), and only the
// target, event type and options: the file that registers them may change, the order may not.
// The expected order is tests/fixtures/app-listener-order.js. On a mismatch the actual order is
// written to test-results/firebase/app-listener-order.actual.json for review; the fixture is only
// changed by hand after checking that a new order is intended.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import expected from '../fixtures/app-listener-order.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  prefix = 'listener-order-' + randomUUID().slice(0, 8),
  password = process.env.MIND_COLOR_TEST_PASSWORD;
if (
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
  !password
)
  throw Error('Loopback demo Auth and Firestore emulators required.');
const app = initializeApp({ projectId: project }, prefix),
  auth = getAuth(app),
  db = getFirestore(app);
const student = {
  uid: prefix + '-student',
  email: prefix + '-student@example.test',
  name: '리스너 순서 가상 학생',
};
const actualFile = new URL(
  '../../test-results/firebase/app-listener-order.actual.json',
  import.meta.url,
);

test.beforeAll(async () => {
  await auth.createUser({
    uid: student.uid,
    email: student.email,
    password,
    displayName: student.name,
  });
  await auth.setCustomUserClaims(student.uid, { role: 'student' });
  await db.doc('users/' + student.uid).set({
    displayName: student.name,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
});
test.afterAll(async () => {
  await db.doc('users/' + student.uid).delete();
  await auth.deleteUser(student.uid);
  await deleteApp(app);
});

function recordListeners() {
  const log = [];
  Object.defineProperty(window, '__mindColorListenerLog', { value: log });
  const original = EventTarget.prototype.addEventListener;
  const describe = target => {
    if (target === window) return 'window';
    if (target === document) return 'document';
    if (target instanceof Element)
      return (
        target.tagName.toLowerCase() +
        (target.id
          ? '#' + target.id
          : target.classList.length
            ? '.' + [...target.classList].join('.')
            : '')
      );
    return target?.constructor?.name || typeof target;
  };
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    try {
      // The first stack frame with a URL is the direct caller; this wrapper has none.
      const caller = (new Error().stack || '').split('\n').find(line => /https?:\/\//.test(line));
      const path = caller?.match(/https?:\/\/[^/\s]+(\/[^?:\s)]*)/)?.[1] || '';
      if (path.startsWith('/src/'))
        log.push({
          target: describe(this),
          type: String(type),
          capture: typeof options === 'boolean' ? options : Boolean(options?.capture),
          once: Boolean(options?.once),
          passive:
            typeof options === 'object' && options && 'passive' in options
              ? Boolean(options.passive)
              : null,
          signal: Boolean(options?.signal),
        });
    } catch {
      // Recording must never change how the app registers its listener.
    }
    return original.call(this, type, listener, options);
  };
}
// Waits until no new app listener has been registered for one second.
async function settled(page) {
  await page.waitForFunction(
    () => {
      const size = window.__mindColorListenerLog.length,
        now = performance.now();
      if (window.__mindColorListenerSize !== size) {
        window.__mindColorListenerSize = size;
        window.__mindColorListenerAt = now;
        return false;
      }
      return now - window.__mindColorListenerAt > 1000;
    },
    null,
    { polling: 100, timeout: 20000 },
  );
  return page.evaluate(() => window.__mindColorListenerLog.map(entry => ({ ...entry })));
}
async function startup(page, reload = false) {
  if (reload) await page.reload();
  else await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
  return settled(page);
}

test('the real app registers its listeners in the recorded order', async ({ page }) => {
  const errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
    )
      return route.abort('blockedbyclient');
    return route.continue();
  });
  await page.addInitScript(recordListeners);
  const first = await startup(page);
  const again = await startup(page, true);
  // Two fresh loads give the same order, so the record does not depend on timing.
  expect(again).toEqual(first);
  await page.getByLabel('이메일', { exact: true }).fill(student.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.activity-card')).toHaveCount(5);
  const signedIn = (await settled(page)).slice(first.length);
  const actual = { startup: first, afterStudentSignIn: signedIn };
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    mkdirSync(new URL('.', actualFile), { recursive: true });
    writeFileSync(actualFile, JSON.stringify(actual, null, 2) + '\n');
  }
  expect(actual).toEqual(expected);
  expect(errors).toEqual([]);
});
