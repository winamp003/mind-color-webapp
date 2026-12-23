// Roster matching of student signups (가입·승인 개편 v2, 2단계 "신청 및 승인 시 대조"): the student's
// 다시 확인하기 / 그대로 승인 요청 choice, the administrator's roster status and check, the hourly
// limit under parallel requests and two administrators approving one student number at once.
// Synthetic accounts and a synthetic roster on loopback emulators only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomBytes, randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { approvalReference } from '../../server/user-approval-firebase.mjs';
import { schoolYearOf } from '../../src/school-roster.js';
import { composeKorean } from './helpers/korean-ime.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/class-requests';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'roster-match-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const year = schoolYearOf();
const email = uid => uid + '@example.test';
const UNCONFIRMED =
  '고른 반의 명단에서 확인되지 않아요. 학년, 반, 번호, 이름을 다시 확인해 주세요. 맞게 적었다면 그대로 승인 요청할 수 있어요.';
// 3학년 07 = 신재생에너지과 1반 in the 2026 class table (student numbers 307xx).
const room = { name: '가상 3학년 신재생', grade: 12, section: '07' };
const roster = [
  [5, ['김가상']],
  [6, ['KIM ALEKSEI', '김알렉']],
  [7, ['이떠남'], 'left'],
];
const numberOf = number => '307' + String(number).padStart(2, '0');
let prefix, admin, classId, users;

async function account(uid, displayName, claims) {
  await auth.createUser({
    uid,
    email: email(uid),
    displayName,
    password: process.env.MIND_COLOR_TEST_PASSWORD,
    emailVerified: true,
  });
  await auth.setCustomUserClaims(uid, claims);
  users.push(uid);
  return uid;
}
const applicant = name => account(prefix + '-' + name, '가상 신청자', { fixturePermission: true });

test.beforeEach(async () => {
  prefix = 'rostermatch-' + randomUUID().slice(0, 8);
  users = [];
  admin = await account(prefix + '-admin', '가상 관리자', { role: 'admin' });
  classId = prefix + '-class';
  await db.doc('classes/' + classId).set({
    ...room,
    year,
    status: 'active',
    version: 1,
    consentEpoch: 0,
  });
  // The roster the upload would have written (server-only collections).
  await db.doc('schoolRosterSets/' + year + '_3').set({
    schoolYear: year,
    grade: 3,
    version: 1,
    codes: [7],
    count: roster.length,
    contentHash: randomBytes(16).toString('hex'),
    updatedAt: Date.now(),
    updatedBy: admin,
  });
  for (const [number, names, status = 'enrolled'] of roster)
    await db.doc('schoolRosterEntries/' + year + '_' + numberOf(number)).set({
      schoolYear: year,
      grade: 3,
      code: 7,
      number,
      studentNumber: numberOf(number),
      name: names[0],
      names,
      status,
      setVersion: 1,
      uploadId: prefix,
      updatedAt: Date.now(),
    });
});
test.afterEach(async () => {
  const batch = db.batch();
  const admins = users.filter(uid => uid.includes('-admin'));
  for (const [collection, field, values] of [
    ['classRequests', 'uid', users],
    ['classOperations', 'actorUid', admins],
    ['staffChanges', 'actorUid', admins],
  ])
    for (const value of values) {
      const rows = await db.collection(collection).where(field, '==', value).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
  for (const uid of users) {
    batch.delete(approvalReference(db, uid));
    for (const path of ['schoolRoster/', 'profileChecks/', 'rosterChecks/'])
      batch.delete(db.doc(path + uid));
    batch.delete(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(uid))));
  }
  for (const number of [5, 6, 7, 11, 12, 20, 21, 22, 23, 24, 25, 26])
    batch.delete(db.doc('rosterClaims/' + year + '_' + numberOf(number)));
  batch.delete(db.doc('schoolRosterSets/' + year + '_3'));
  for (const [number] of roster)
    batch.delete(db.doc('schoolRosterEntries/' + year + '_' + numberOf(number)));
  await batch.commit();
  await db.recursiveDelete(db.doc('classes/' + classId));
  for (const uid of users) await db.recursiveDelete(db.doc('users/' + uid));
  await Promise.all(users.map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

async function login(page, uid, width) {
  await page.setViewportSize({ width, height: 850 });
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: email(uid), password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('#class-requests')).toBeVisible();
}
const button = (scope, action) => scope.locator('[data-request-action="' + action + '"]');
const card = (page, id) => page.locator('article[data-request-id="' + id + '"]');
async function refresh(page) {
  const control = button(page, 'refresh');
  await expect(control).toBeEnabled();
  const loaded = page.waitForResponse(
    response =>
      response.url() === origin + endpoint &&
      ['list', 'mine'].includes(response.request().postDataJSON()?.action),
  );
  await control.press('Enter');
  expect((await loaded).status()).toBe(200);
  await expect(control).toBeEnabled();
}
// The administrator's list shows one page of one tab (가입·승인 개편 v2, 3A): this test's
// applicants are found by searching the test prefix (in their emails), in the full card view.
async function adminList(page) {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  if ((await query.inputValue()) !== prefix) {
    await query.fill(prefix);
    const loaded = page.waitForResponse(
      response =>
        response.url() === origin + endpoint &&
        response.request().postDataJSON()?.action === 'list',
    );
    await query.press('Enter');
    expect((await loaded).status()).toBe(200);
  }
  const full = page.locator('#class-request-view-full');
  if ((await full.getAttribute('aria-pressed')) !== 'true') await full.press('Enter');
  await expect(full).toHaveAttribute('aria-pressed', 'true');
}
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// The signed-in account's own token stays in the tab; only codes, the review hash and the roster
// stamp come back (no names, no roster data).
async function api(page, bodies) {
  return page.evaluate(
    async ({ bodies, endpoint }) => {
      const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
      return Promise.all(
        bodies.map(async body => {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const data = await res.json();
          return {
            status: res.status,
            ok: data.ok === true,
            code: data.code || '',
            review: data.review || '',
            rosterVersion: data.plan?.roster?.version || data.roster?.version || '',
            rosterStatus: data.plan?.roster?.status || data.roster?.status || '',
          };
        }),
      );
    },
    { bodies, endpoint },
  );
}
const requestsOf = async uid =>
  (await db.collection('classRequests').where('uid', '==', uid).get()).docs;

test('a student the roster does not confirm checks again or sends it as it is; the administrator checks it', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  const student = await applicant('student');
  await login(page, student, 360);
  await page.locator('#first-login-grade').selectOption('3');
  await page.locator('#first-login-section').selectOption('7');
  const number = page.locator('#first-login-number');
  await number.focus();
  await page.keyboard.type('11');
  const name = page.locator('#first-login-name');
  await composeKorean(page, name, '김가상');
  const send = page.locator('[data-request-action="submit"][data-kind="student-role"]');
  await send.press('Enter');
  // Not in the chosen class's roster at that number: no request, only the plain message.
  const ask = page.locator('#first-login-roster');
  await expect(ask).toBeFocused();
  await expect(page.locator('#first-login-roster-text')).toHaveText(UNCONFIRMED);
  await expect(ask).not.toContainText('번호가');
  await expect(send).toHaveCount(0);
  await fits(page);
  expect(await requestsOf(student)).toHaveLength(0);
  // Keyboard: 다시 확인하기 → back to the form's first field.
  await page.keyboard.press('Tab');
  await expect(page.locator('#first-login-roster-recheck')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#first-login-grade')).toBeFocused();
  await expect(ask).toHaveCount(0);
  // Pressed again with the same answers: asked again, then 그대로 승인 요청.
  await send.press('Enter');
  await expect(ask).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('#first-login-roster-as-is')).toBeFocused();
  await page.keyboard.press('Enter');
  const pending = page.locator('article[data-status="pending"][data-kind="student-role"]');
  await expect(button(pending, 'cancel')).toBeEnabled();
  await fits(page);
  const [doc] = await requestsOf(student);
  expect(doc.data()).toMatchObject({
    kind: 'student-role',
    status: 'pending',
    submitCheck: 'as-is',
  });
  expect(doc.data().profile.studentNumber).toBe(numberOf(11));
  // Two matches were counted for this account, server-side only.
  expect((await db.doc('rosterChecks/' + student).get()).data().attempts).toHaveLength(2);
  const id = doc.id;

  const manager = await browser.newPage();
  try {
    await login(manager, admin, 768);
    await refresh(manager);
    // The one-line list shows the roster status and no selection box for the mismatch.
    await adminList(manager);
    await manager.locator('#class-request-view-compact').press('Enter');
    const line = manager.locator('tr[data-row-id="' + id + '"]');
    await expect(line.locator('.request-roster-tag')).toHaveText('번호 다름');
    await expect(line.locator('#request-select-' + id)).toHaveCount(0);
    await fits(manager);
    await adminList(manager);
    for (const width of [360, 768, 1440]) {
      await manager.setViewportSize({ width, height: 850 });
      const row = card(manager, id);
      await expect(row.locator('.request-roster').first()).toHaveText('명렬 확인 · 번호 다름');
      await expect(row.locator('.request-roster-list')).toContainText(
        '명렬 · 30705 · 3학년 신재생에너지과 1반 5번 · 김가상 · 재학',
      );
      await expect(row).toContainText('학생이 명단 확인 안내를 보고 그대로 신청했어요.');
      // A mismatch stays out of a bulk approval until it is checked.
      await expect(manager.locator('#request-select-' + id)).toHaveCount(0);
      await expect(row.locator('.request-select-blocked')).toHaveText(
        '명렬 확인 필요 · 한 명씩 확인하고 승인해 주세요',
      );
      await fits(manager);
    }
    // Keyboard: check the mismatch, then 확인하고 승인 → 승인 확정.
    const row = card(manager, id);
    const check = manager.locator('#request-roster-' + id);
    await check.focus();
    await manager.keyboard.press('Space');
    await expect(check).toBeChecked();
    await expect(manager.locator('#request-select-' + id)).toBeVisible();
    await button(row, 'preview').press('Enter');
    const opened = manager.locator('#class-request-preview');
    await expect(opened).toBeFocused();
    await expect(opened).toContainText('명렬 확인 · 번호 다름 · 관리자가 확인했어요');
    await button(opened, 'approve').press('Enter');
    await expect(manager.locator('#class-request-message')).toContainText('승인을 완료했어요.');
    await fits(manager);
  } finally {
    await manager.close();
  }
  expect((await auth.getUser(student)).customClaims.role).toBe('student');
  expect((await db.doc('rosterClaims/' + year + '_' + numberOf(11)).get()).data()).toMatchObject({
    uid: student,
    requestId: id,
  });
  expect((await db.doc('schoolRoster/' + student).get()).data().studentNumber).toBe(numberOf(11));
});

test('parallel matches share the hourly limit, and two administrators cannot both take one number', async ({
  browser,
}) => {
  test.setTimeout(150000);
  const limited = await applicant('limited');
  const page = await browser.newPage();
  try {
    await login(page, limited, 768);
    const wrong = n => ({
      action: 'submit',
      kind: 'student-role',
      profile: { grade: 3, section: 7, number: 20 + n, name: '한없음' },
    });
    // Six at once: five are matched (and refused), the sixth gets no result and waits for an
    // administrator.
    const results = await api(page, [0, 1, 2, 3, 4, 5].map(wrong));
    const codes = results.map(item => (item.ok ? 'ok' : item.code));
    expect(codes.filter(code => code === 'ROSTER_UNCONFIRMED')).toHaveLength(5);
    expect(codes.filter(code => code === 'ok')).toHaveLength(1);
    expect((await db.doc('rosterChecks/' + limited).get()).data().attempts).toHaveLength(5);
    const docs = await requestsOf(limited);
    expect(docs).toHaveLength(1);
    expect(docs[0].data().submitCheck).toBe('limit');
  } finally {
    await page.close();
  }

  // Two accounts sign up as 30705 김가상 (one matched, one sent as it is).
  const first = await applicant('first');
  const second = await applicant('second');
  for (const [uid, extra] of [
    [first, {}],
    [second, { asIs: true }],
  ]) {
    const tab = await browser.newPage();
    try {
      await login(tab, uid, 768);
      const [result] = await api(tab, [
        {
          action: 'submit',
          kind: 'student-role',
          profile: { grade: 3, section: 7, number: 5, name: '김가상' },
          ...extra,
        },
      ]);
      expect(result).toMatchObject({ status: 200, ok: true });
    } finally {
      await tab.close();
    }
  }
  const [a] = await requestsOf(first);
  const [b] = await requestsOf(second);
  const other = await account(prefix + '-admin2', '가상 관리자 둘', { role: 'admin' });
  const one = await browser.newPage(),
    two = await browser.newPage();
  try {
    await login(one, admin, 1440);
    await login(two, other, 1440);
    const profile = { grade: 3, section: 7, number: 5, name: '김가상' };
    // Both signups ask for one number: each is checked by an administrator first.
    const [blockedPreview] = await api(one, [{ action: 'preview', id: a.id, profile, classId }]);
    expect(blockedPreview).toMatchObject({ status: 409, code: 'ROSTER_CHECK_REQUIRED' });
    const choice = {
      profile,
      classId,
      rosterVersion: blockedPreview.rosterVersion,
      rosterConfirmed: true,
    };
    const [[left], [right]] = await Promise.all([
      api(one, [{ action: 'preview', id: a.id, ...choice }]),
      api(two, [{ action: 'preview', id: b.id, ...choice }]),
    ]);
    expect([left.status, right.status]).toEqual([200, 200]);
    const reason = '명렬을 확인했어요';
    const [[x], [y]] = await Promise.all([
      api(one, [{ action: 'approve', id: a.id, review: left.review, reason, ...choice }]),
      api(two, [{ action: 'approve', id: b.id, review: right.review, reason, ...choice }]),
    ]);
    const outcomes = [x, y];
    expect(outcomes.filter(item => item.ok)).toHaveLength(1);
    const lost = outcomes.find(item => !item.ok);
    expect(lost).toMatchObject({ status: 409, code: 'ROSTER_TAKEN' });
    const winner = x.ok ? first : second;
    const loser = x.ok ? b : a;
    expect((await db.doc('rosterClaims/' + year + '_' + numberOf(5)).get()).data().uid).toBe(
      winner,
    );
    expect((await db.doc('classRequests/' + loser.id).get()).data().status).toBe('pending');
    expect((await auth.getUser(x.ok ? second : first)).customClaims.role).toBeUndefined();
    // The loser now shows 이미 다른 계정이 사용 중 and offers no check.
    await refresh(one);
    await adminList(one);
    const row = card(one, loser.id);
    await expect(row.locator('.request-roster').first()).toHaveText(
      '명렬 확인 · 이미 다른 계정이 사용 중',
    );
    await expect(row).toContainText('이 학번은 이미 다른 계정이 쓰고 있어 승인할 수 없어요.');
    await expect(one.locator('#request-roster-' + loser.id)).toHaveCount(0);
    await fits(one);
  } finally {
    await one.close();
    await two.close();
  }
});
