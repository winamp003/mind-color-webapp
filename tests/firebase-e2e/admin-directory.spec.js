import { test, expect } from '@playwright/test';
import { openAdminPage } from './helpers/admin-pages.js';
import { composeKorean } from './helpers/korean-ime.js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

// Synthetic loopback accounts only. Never retain authentication traces or tokens.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/admin-directory';
const routePattern = '**/.netlify/functions/admin-directory';
const prefix = 'directory-e2e-',
  privateCanary = 'DIRECTORY_PRIVATE_CANARY_NEVER_RETURN';
const fixtures = Array.from({ length: 30 }, (_, index) => {
  const suffix = String(index).padStart(2, '0');
  const roles = {
    0: 'admin',
    1: 'student',
    2: 'teacher',
    3: 'admin',
    4: 'admin',
    5: 'admin',
    24: 'student',
  };
  let claims =
    index in roles
      ? { role: roles[index] }
      : index < 24
        ? index % 3 === 0
          ? { role: 'student' }
          : index % 3 === 1
            ? { role: 'teacher' }
            : {}
        : {};
  if (index === 26) claims = { admin: true };
  if (index === 27) claims = { role: 'unexpected-fixture-role' };
  return {
    uid: prefix + suffix,
    email: prefix + suffix + '@example.test',
    displayName: index === 28 ? '디렉터리 한글 검증'.normalize('NFD') : '디렉터리 회귀 ' + suffix,
    claims,
    disabled: index === 24 || index === 25,
  };
});
const uid = index => fixtures[index].uid;
let app, auth, db;
const seededPaths = [];
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit local demo emulator runner required.');
  app = initializeApp({ projectId: project }, 'admin-directory-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const item of fixtures) {
    try {
      await auth.deleteUser(item.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid: item.uid,
      email: item.email,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      displayName: item.displayName,
      emailVerified: true,
      disabled: item.disabled,
    });
    await auth.setCustomUserClaims(item.uid, item.claims);
  }
  const now = Timestamp.now(),
    batch = db.batch();
  const seed = (path, value) => {
    seededPaths.push(path);
    batch.set(db.doc(path), value);
  };
  for (const item of fixtures)
    seed('users/' + item.uid, {
      displayName: item.displayName,
      privateCanary,
      createdAt: now,
      updatedAt: now,
    });
  seed('classes/' + prefix + 'class', {
    name: '디렉터리 검증 학급',
    privateCanary,
    createdAt: now,
    updatedAt: now,
  });
  for (const index of [1, 6]) {
    seed('users/' + uid(index) + '/enrollments/' + prefix + 'class', {
      classId: prefix + 'class',
      className: '예전 이름은 권한 근거가 아님',
      role: 'student',
      status: 'active',
      privateCanary,
    });
    seed('classes/' + prefix + 'class/members/' + uid(index), {
      role: 'student',
      status: index === 6 ? 'inactive' : 'active',
      displayName: fixtures[index].displayName,
      privateCanary,
      createdAt: now,
      updatedAt: now,
    });
  }
  seed('privateRecords/' + uid(1) + '/records/' + prefix + 'canary', {
    authorUid: uid(1),
    title: privateCanary,
    body: privateCanary,
    color: '#A8BFCF',
    colorName: '안개 파랑',
    emotions: ['편안해요'],
    date: '2026-12-03',
    createdAt: now,
    updatedAt: now,
  });
  await batch.commit();
});
test.afterAll(async () => {
  if (db && seededPaths.length) {
    const batch = db.batch();
    for (const path of seededPaths) batch.delete(db.doc(path));
    await batch.commit();
  }
  if (auth)
    for (const item of fixtures)
      try {
        await auth.deleteUser(item.uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
  if (app) await deleteApp(app);
});
async function token(index) {
  const response = await fetch(
    'http://' +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fixtures[index].email,
        password: process.env.MIND_COLOR_TEST_PASSWORD,
        returnSecureToken: true,
      }),
    },
  );
  const value = await response.json();
  if (!response.ok || typeof value.idToken !== 'string')
    throw Error('Synthetic directory account sign-in failed.');
  return value.idToken;
}
async function post(bearer, body = {}) {
  const response = await fetch(origin + endpoint, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, data: await response.json() };
}
async function openAccountMenu(page) {
  const menu = page.locator('.account-menu');
  if (!(await menu.evaluate(node => node.open))) await menu.locator('summary').click();
  await expect(menu).toHaveJSProperty('open', true);
}
async function login(page, index = 0) {
  await page.route('https://**/*', route => route.abort('blockedbyclient'));
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: fixtures[index].email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText(
    index === 1 ? '학생' : index === 2 ? '교사' : '운영자',
  );
  if (index !== 1 && index !== 2) {
    await openAdminPage(page, 'users');
    await expect(page.locator('#admin-directory-section')).toBeVisible();
  }
}
async function search(page, query) {
  await expect(page.locator('#admin-directory-search-submit')).toBeEnabled();
  await page.locator('#admin-directory-search').fill(query);
  const completed = page.waitForResponse(
    response => response.url().endsWith(endpoint) && response.request().method() === 'POST',
  );
  await page.locator('#admin-directory-search-form').evaluate(form => form.requestSubmit());
  await completed;
}
const rows = page => page.locator('#admin-directory-section tbody tr');

test('actual HTTP directory searches and filters the complete Auth list before sorting and pagination', async () => {
  const bearer = await token(0),
    base = { action: 'list', query: prefix, sort: 'email', direction: 'asc', pageSize: 10 };
  const first = await post(bearer, { ...base, refresh: true });
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toContain('no-store');
  expect(first.data.complete).toBe(true);
  expect(first.data.filteredTotal).toBe(fixtures.length);
  expect(first.data.pageCount).toBe(3);
  expect(first.data.page).toBe(1);
  expect(first.data.users.map(user => user.uid)).toEqual(
    fixtures.slice(0, 10).map(item => item.uid),
  );
  expect(first.data.snapshotId).toMatch(/^[a-f0-9]{64}$/);
  expect(Number.isFinite(Date.parse(first.data.asOf))).toBe(true);
  expect(Date.parse(first.data.expiresAt)).toBeGreaterThan(Date.parse(first.data.asOf));
  const counts = first.data.counts;
  expect(counts.total).toBeGreaterThanOrEqual(fixtures.length);
  expect(counts.student + counts.teacher + counts.admin + counts.pending + counts.other).toBe(
    counts.total,
  );
  expect(counts.enabled + counts.disabled).toBe(counts.total);
  expect(first.data.users.find(user => user.uid === uid(1))).toMatchObject({
    membershipStatus: 'verified',
    classes: [{ id: prefix + 'class', name: '디렉터리 검증 학급' }],
  });
  expect(first.data.users.find(user => user.uid === uid(6))).toMatchObject({
    membershipStatus: 'needs-review',
    classes: [],
  });
  const all = [...first.data.users];
  for (const page of [2, 3]) {
    const result = await post(bearer, { ...base, page, snapshotId: first.data.snapshotId });
    expect(result.status).toBe(200);
    expect(result.data.counts).toEqual(counts);
    expect(result.data.users.map(user => user.uid)).toEqual(
      fixtures.slice((page - 1) * 10, page * 10).map(item => item.uid),
    );
    all.push(...result.data.users);
  }
  for (const user of all) {
    expect(Object.keys(user).sort()).toEqual(
      [
        'uid',
        'displayName',
        'email',
        'role',
        'disabled',
        'approvalEligible',
        'classes',
        'membershipStatus',
      ].sort(),
    );
    for (const item of user.classes) expect(Object.keys(item).sort()).toEqual(['id', 'name']);
  }
  expect(JSON.stringify(all)).not.toContain(privateCanary);
  expect(new Set(all.map(user => user.uid)).size).toBe(fixtures.length);
  expect(all.find(user => user.uid === uid(26))).toMatchObject({
    role: 'other',
    approvalEligible: false,
  });
  expect(all.find(user => user.uid === uid(27))).toMatchObject({
    role: 'other',
    approvalEligible: false,
  });
  expect(all.find(user => user.uid === uid(25))).toMatchObject({
    role: 'pending',
    disabled: true,
    approvalEligible: false,
  });
  const filtered = await post(bearer, {
    ...base,
    pageSize: 50,
    role: 'student',
    status: 'enabled',
    snapshotId: first.data.snapshotId,
  });
  expect(filtered.status).toBe(200);
  const expected = fixtures
    .filter(item => item.claims.role === 'student' && !item.disabled)
    .map(item => item.uid);
  expect(filtered.data.filteredTotal).toBe(expected.length);
  expect(filtered.data.users.map(user => user.uid)).toEqual(expected);
  expect(filtered.data.counts).toEqual(counts);
  const normalized = await post(bearer, {
    ...base,
    query: '한글 검증'.normalize('NFD'),
    snapshotId: first.data.snapshotId,
  });
  expect(normalized.status).toBe(200);
  expect(normalized.data.users.map(user => user.uid)).toEqual([uid(28)]);
  const email = await post(bearer, {
    ...base,
    query: fixtures[29].email.toUpperCase(),
    snapshotId: first.data.snapshotId,
  });
  expect(email.status).toBe(200);
  expect(email.data.users.map(user => user.uid)).toEqual([uid(29)]);
  const status = await post(bearer, {
    ...base,
    sort: 'status',
    direction: 'desc',
    snapshotId: first.data.snapshotId,
  });
  expect(status.status).toBe(200);
  expect(status.data.users.slice(0, 2).map(user => user.uid)).toEqual([uid(24), uid(25)]);
  const empty = await post(bearer, {
    ...base,
    query: 'directory-e2e-no-such-account',
    snapshotId: first.data.snapshotId,
  });
  expect(empty.status).toBe(200);
  expect(empty.data).toMatchObject({ users: [], filteredTotal: 0, page: 1, pageCount: 1 });
  expect(empty.data.counts).toEqual(counts);
  expect(
    (await db.doc('privateRecords/' + uid(1) + '/records/' + prefix + 'canary').get()).data().body,
  ).toBe(privateCanary);
  for (const item of fixtures)
    expect((await auth.getUser(item.uid)).customClaims).toEqual(item.claims);
});

test('actual HTTP requires a non-revoked token and the latest enabled admin account', async () => {
  const body = { action: 'list', query: prefix };
  expect((await post(null, body)).status).toBe(401);
  for (const index of [1, 2]) expect((await post(await token(index), body)).status).toBe(403);
  const stale = await token(3);
  await auth.setCustomUserClaims(uid(3), { role: 'student' });
  try {
    expect((await post(stale, body)).status).toBe(403);
  } finally {
    await auth.setCustomUserClaims(uid(3), fixtures[3].claims);
  }
  const disabled = await token(5);
  await auth.updateUser(uid(5), { disabled: true });
  try {
    expect([401, 403]).toContain((await post(disabled, body)).status);
  } finally {
    await auth.updateUser(uid(5), { disabled: false });
  }
  const revoked = await token(4);
  // Revocation timestamps have second precision; make this login strictly older.
  await new Promise(resolve => setTimeout(resolve, 1100));
  await auth.revokeRefreshTokens(uid(4));
  expect((await post(revoked, body)).status).toBe(401);
  const admin = await token(0);
  expect((await post(admin, { ...body, collection: 'privateRecords' })).status).toBe(400);
  expect((await post(admin, { ...body, query: 'x'.repeat(121) })).status).toBe(400);
});

test('directory UI applies global filters, pages results and opens existing approval without granting a role', async ({
  page,
}) => {
  await login(page);
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(20);
  await page.locator('#admin-directory-page-size').selectOption('10');
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(10);
  await expect(page.locator('#admin-directory-result-count')).toContainText('30');
  await page.locator('[data-action="directory-next"]').click();
  await expect(rows(page)).toHaveCount(10);
  await page.locator('[data-action="directory-prev"]').click();
  await expect(rows(page)).toHaveCount(10);
  await page.locator('#admin-directory-role').selectOption('student');
  await page.locator('#admin-directory-status').selectOption('disabled');
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText(uid(24));
  await page.locator('#admin-directory-role').selectOption('all');
  await page.locator('#admin-directory-status').selectOption('all');
  await page.locator('#admin-directory-sort').selectOption('email');
  await page.locator('#admin-directory-direction').selectOption('desc');
  await search(page, prefix);
  await expect(rows(page).first()).toContainText(uid(29));
  await search(page, fixtures[1].email);
  await expect(rows(page).first()).toContainText('디렉터리 검증 학급');
  await search(page, fixtures[6].email);
  await expect(rows(page).first()).toContainText('학급 배정 확인 필요');
  await search(page, '한글 검증'.normalize('NFD'));
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(uid(28));
  await rows(page).locator('[data-action="directory-approval"]').click();
  await expect(page.locator('#approval-form')).toContainText(uid(28));
  await expect(page.locator('#approval-form')).toContainText(fixtures[28].email);
  expect((await auth.getUser(uid(28))).customClaims).toEqual({});
  await search(page, 'directory-e2e-no-such-account');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('#admin-directory-result-count')).toContainText('0');
});

test('the directory search keeps a Korean syllable being composed and searches the committed text', async ({
  page,
}) => {
  await login(page);
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(20);
  const field = page.locator('#admin-directory-search');
  await field.fill('');
  await composeKorean(page, field, '한글 검증');
  await expect(field).toBeFocused();
  const completed = page.waitForResponse(
    response => response.url().endsWith(endpoint) && response.request().method() === 'POST',
  );
  await page.locator('#admin-directory-search-form').evaluate(form => form.requestSubmit());
  await completed;
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(uid(28));
});

test('loading blocks duplicate directory requests and failures clear previous rows and counts', async ({
  page,
}) => {
  await login(page);
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(20);
  let release,
    notify,
    calls = 0;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    started = new Promise(resolve => {
      notify = resolve;
    });
  await page.route(routePattern, async route => {
    calls++;
    notify();
    await gate;
    await route.fulfill({ status: 503, json: { code: 'DIRECTORY_UNAVAILABLE' } });
  });
  try {
    await page.locator('[data-action="directory-reload"]').click();
    await started;
    await expect(page.locator('#admin-directory-section')).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#admin-directory-search-form')).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#admin-directory-search-submit')).toBeDisabled();
    await expect(page.locator('[data-action="directory-reload"]')).toBeDisabled();
    await expect(rows(page)).toHaveCount(0);
    await page.evaluate(() => {
      document.querySelector('#admin-directory-search-form').requestSubmit();
      document.querySelector('[data-action="directory-reload"]').click();
    });
    expect(calls).toBe(1);
    release();
    await expect(page.locator('#admin-directory-error')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.locator('#admin-directory-result-count')).toHaveCount(0);
    expect(calls).toBe(1);
  } finally {
    release();
    await page.unroute(routePattern);
  }
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(20);
  await page.route(routePattern, route => route.abort('failed'));
  await page.locator('[data-action="directory-reload"]').click();
  await expect(page.locator('#admin-directory-error')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('#admin-directory-result-count')).toHaveCount(0);
});

test('logout and a different account discard a delayed directory response', async ({ page }) => {
  await login(page);
  await search(page, prefix);
  let release, notify, finish;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    started = new Promise(resolve => {
      notify = resolve;
    }),
    finished = new Promise(resolve => {
      finish = resolve;
    });
  await page.route(routePattern, async route => {
    const response = await route.fetch();
    notify();
    await gate;
    try {
      await route.fulfill({ response });
    } catch {
    } finally {
      finish();
    }
  });
  try {
    await page.locator('[data-action="directory-reload"]').click();
    await started;
    await openAccountMenu(page);
    await page.locator('[data-action="logout"]').click();
    await expect(page.locator('#login-form')).toBeVisible();
    await login(page, 1);
    release();
    await finished;
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
    await expect(page.locator('#admin-directory-section')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(fixtures[28].email);
    await expect(page.locator('main')).not.toContainText(privateCanary);
  } finally {
    release();
  }
});

for (const [action, path] of [
  ['admin-reload', 'admin-users'],
  ['research-admin-load', 'research-admin'],
])
  test(
    'permission denial from ' + path + ' also hides directory and approval data',
    async ({ page }) => {
      await login(page);
      await search(page, prefix);
      await expect(rows(page)).toHaveCount(20);
      await page.route('**/.netlify/functions/' + path, route =>
        route.fulfill({
          status: 403,
          json:
            path === 'research-admin'
              ? { error: { code: 'ADMIN_REQUIRED' } }
              : { code: 'ADMIN_REQUIRED' },
        }),
      );
      if (action === 'research-admin-load') await openAdminPage(page, 'research');
      await page.locator('[data-action="' + action + '"]').click();
      await expect(
        page.getByRole('heading', { name: '운영자 권한을 확인해 주세요', exact: true }),
      ).toBeVisible();
      // The denial applies to every administrator page, not only the one where it happened.
      for (const target of ['users', 'research', 'admin']) {
        await openAdminPage(page, target);
        await expect(
          page.getByRole('heading', { name: '운영자 권한을 확인해 주세요', exact: true }),
        ).toBeVisible();
        await expect(page.locator('#admin-directory-section')).toHaveCount(0);
        await expect(page.locator('#admin-approval-section')).toHaveCount(0);
        await expect(page.locator('main')).not.toContainText(fixtures[28].email);
      }
    },
  );

test('server permission withdrawal clears an already displayed administrator directory', async ({
  page,
}) => {
  await login(page);
  await search(page, prefix);
  await expect(rows(page)).toHaveCount(20);
  await auth.setCustomUserClaims(uid(0), { role: 'student' });
  try {
    await page.locator('[data-action="directory-reload"]').click();
    await expect
      .poll(
        async () =>
          (await page.locator('.account-role').textContent()) === '학생' ||
          (await page
            .getByRole('heading', { name: '운영자 권한을 확인해 주세요', exact: true })
            .count()) > 0,
      )
      .toBe(true);
    await expect(rows(page)).toHaveCount(0);
    await expect(page.locator('#admin-directory-result-count')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(fixtures[28].email);
  } finally {
    await auth.setCustomUserClaims(uid(0), fixtures[0].claims);
  }
});

for (const width of [360, 768, 1440])
  test(
    'directory controls and contained table support keyboard use at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await login(page);
      await search(page, prefix);
      await expect(rows(page)).toHaveCount(20);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      const bounds = await page
        .locator(
          '#admin-directory-search,#admin-directory-role,#admin-directory-status,#admin-directory-sort,#admin-directory-direction,#admin-directory-page-size,#admin-directory-table-wrap',
        )
        .evaluateAll(nodes =>
          nodes.map(node => {
            const box = node.getBoundingClientRect();
            return { left: box.left, right: box.right, width: box.width, viewport: innerWidth };
          }),
        );
      for (const box of bounds) {
        expect(box.left).toBeGreaterThanOrEqual(-1);
        expect(box.right).toBeLessThanOrEqual(box.viewport + 1);
        expect(box.width).toBeGreaterThan(0);
      }
      const input = page.locator('#admin-directory-search');
      await input.focus();
      await page.keyboard.press('Tab');
      await expect(page.locator('#admin-directory-search-submit')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.locator('#admin-directory-role')).toBeFocused();
      await input.focus();
      const completed = page.waitForResponse(
        response => response.url().endsWith(endpoint) && response.request().method() === 'POST',
      );
      await page.keyboard.press('Enter');
      await completed;
      await expect(input).toBeFocused();
      await page.locator('#admin-directory-table-wrap').focus();
      await expect(page.locator('#admin-directory-table-wrap')).toBeFocused();
    },
  );

test('관리자 바로가기에서 미배정·담당 교사 없음·학급 만들기·이동 양식이 바로 열린다', async ({
  page,
}) => {
  test.setTimeout(75000);
  await page.setViewportSize({ width: 360, height: 800 });
  const initial = page.waitForRequest(
    req => req.url().endsWith(endpoint) && req.method() === 'POST',
  );
  await login(page);
  expect((await initial).postDataJSON().refresh).toBe(true);
  const main = async () => {
    await openAdminPage(page, 'admin');
    await expect(page.locator('[data-admin-task="no-teacher"] strong')).toHaveText(/^\d+$/);
  };
  await main();
  await page.locator('[href="#/admin/users/unassigned"]').press('Enter');
  await expect(page.locator('#admin-directory-role')).toHaveValue('unassigned-student');
  await search(page, '디렉터리 회귀');
  await expect(page.locator('[data-directory-user="' + uid(9) + '"]')).toContainText('학급 미배정');
  await expect(page.locator('[data-directory-user="' + uid(3) + '"]')).toHaveCount(0);
  await expect(page.locator('[data-directory-user="' + uid(6) + '"]')).toHaveCount(0);
  await expect(page.locator('[data-directory-user="' + uid(1) + '"]')).toHaveCount(0);
  await main();
  await page.locator('[data-admin-task="disabled"] a').click();
  await expect(page.locator('#admin-directory-status')).toHaveValue('disabled');
  await page.locator('#admin-directory-result-count').waitFor();
  await main();
  await page.locator('[data-admin-task="pending"] a').click();
  await expect(page.locator('#admin-directory-role')).toHaveValue('pending');
  await main();
  await page.locator('[href="#/admin/classes/create"]').press('Enter');
  await expect(page.locator('#class-editor-name')).toBeFocused();
  await expect(page.locator('#class-editor-name')).toBeInViewport({ ratio: 1 });
  await page.locator('[data-action="class-cancel-editor"]').click();
  const target = page.locator('[data-class-id="' + prefix + 'class"]');
  const selectRoom = async () => {
    await page.locator('#class-list-query').fill('디렉터리 검증 학급');
    await page.locator('#class-list-query').press('Enter');
    await expect(target).toContainText('담당 교사 없음');
    await target.click();
  };
  await main();
  await page.locator('[data-admin-task="no-teacher"] a').click();
  await expect(page.locator('#class-filter-status')).toHaveValue('no-teacher');
  await selectRoom();
  await expect(page.locator('#class-candidate-role')).toHaveValue('teacher');
  await expect(page.locator('#class-candidate-query')).toBeFocused();
  await main();
  await page.locator('[href="#/admin/classes/move"]').click();
  await expect(page.locator('#class-assignment-step')).toBeVisible();
  await selectRoom();
  await expect(page.locator('#class-membership-mode')).toHaveValue('move');
  await expect(page.locator('#class-change-reason')).toHaveValue('student-transfer');
  await expect(page.locator('#class-membership-source')).toBeFocused();
  await expect(page.locator('#class-membership-source')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('main')).not.toContainText(privateCanary);
});
