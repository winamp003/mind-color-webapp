// The administrator's request list with many signups (가입·승인 개편 v2, 3A): 800 synthetic waiting
// students paged on the server (the 251st and the last by order and by search), the 51st decided
// request, filters and tabs, and a 26-student bulk approval that is split for the 25-item and body
// limits and paced under the function's rate limit. Synthetic data on loopback emulators only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { ownerKey } from '../../server/class-requests-core.mjs';
import { approvalReference } from '../../server/user-approval-firebase.mjs';
import { userReview } from '../../server/user-approval-core.mjs';
import { schoolYearOf } from '../../src/school-roster.js';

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

const app = initializeApp({ projectId }, 'request-list-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const year = schoolYearOf();
const email = uid => uid + '@example.test';
const pad = (value, size = 2) => String(value).padStart(size, '0');
// Names are letters only (the profile check refuses digits): an index is spelled in syllables.
const DIGITS = '공일이삼사오육칠팔구';
const spelled = index =>
  pad(index, 3)
    .split('')
    .map(digit => DIGITS[digit])
    .join('');
const LETTERS = '가나다라마바사아자차카타파하';
const tagOf = () =>
  Array.from({ length: 3 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
let prefix, admin, users;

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
async function login(page, uid, width) {
  await page.setViewportSize({ width, height: 900 });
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
const listed = page =>
  page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.action === 'list',
  );
// Runs a list change and waits for its answer.
async function load(page, change) {
  const loaded = listed(page);
  await change();
  expect((await loaded).status()).toBe(200);
  await expect(page.locator('#class-request-refresh')).toBeEnabled();
}
async function refresh(page) {
  await load(page, () => page.locator('#class-request-refresh').press('Enter'));
}
async function search(page, text) {
  const query = page.locator('#class-request-query');
  await expect(query).toBeEnabled();
  await query.fill(text);
  await load(page, () => query.press('Enter'));
}
const choose = (page, name, value) =>
  load(page, () => page.locator('#class-request-' + name).selectOption(String(value)));
const summary = page => page.locator('#class-request-summary');
const rows = page => page.locator('#class-request-list tr[data-row-id]');
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// Firestore batches of at most 400 writes.
async function writeAll(entries) {
  for (let index = 0; index < entries.length; index += 400) {
    const batch = db.batch();
    for (const [ref, data] of entries.slice(index, index + 400)) batch.set(ref, data);
    await batch.commit();
  }
}
async function deleteAll(refs) {
  for (let index = 0; index < refs.length; index += 400) {
    const batch = db.batch();
    for (const ref of refs.slice(index, index + 400)) batch.delete(ref);
    await batch.commit();
  }
}

test.beforeEach(async () => {
  prefix = 'reqlist-' + randomUUID().slice(0, 8);
  users = [];
  admin = await account(prefix + '-admin', '가상 관리자', { role: 'admin' });
});
test.afterEach(async () => {
  const refs = [];
  for (const [collection, field, values] of [
    ['classRequests', 'uid', users],
    ['classOperations', 'actorUid', [admin]],
    ['staffChanges', 'actorUid', [admin]],
  ])
    for (const value of values) {
      const found = await db.collection(collection).where(field, '==', value).get();
      refs.push(...found.docs.map(doc => doc.ref));
    }
  for (const uid of users) {
    refs.push(approvalReference(db, uid), db.doc('schoolRoster/' + uid));
    refs.push(db.doc('profileChecks/' + uid));
    refs.push(db.doc('classRequestLocks/' + ownerKey(await auth.getUser(uid))));
  }
  await deleteAll(refs);
  for (const uid of users) await db.recursiveDelete(db.doc('users/' + uid));
  await Promise.all(users.map(uid => auth.deleteUser(uid)));
});
test.afterAll(async () => deleteApp(app));

// 800 waiting students in 학년·반·번호 order (grade 1–3, 25 a class), 60 decided signups and two
// cancelled ones. The seeded requests have no accounts: the list shows what was asked for.
test('800 waiting students are paged on the server: the 251st, the last and the 51st decided request', async ({
  page,
}) => {
  test.setTimeout(240000);
  const tag = '목록' + tagOf();
  const base = Date.now() - 86400000;
  const seeded = [];
  const student = (index, extra) => {
    const grade = 1 + Math.floor(index / 280),
      inGrade = index % 280;
    const section = 1 + Math.floor(inGrade / 25),
      number = 1 + (inGrade % 25);
    const id = randomUUID();
    const ref = db.doc('classRequests/' + id);
    seeded.push(ref);
    return [
      ref,
      {
        id,
        uid: prefix + '-seed-' + pad(index, 4),
        ownerKey: 'seed-' + prefix + '-' + index,
        accountReview: 'seed',
        kind: 'student-role',
        fromClass: null,
        toClass: null,
        currentRole: 'pending',
        currentClasses: [],
        profile: {
          schoolYear: year,
          entryYear: year - grade + 1,
          studentNumber: grade + pad(section) + pad(number),
          grade,
          section,
          number,
          name: extra.name,
        },
        status: 'pending',
        createdAt: base + index,
        ...extra.fields,
      },
    ];
  };
  const entries = [];
  for (let index = 0; index < 800; index++)
    entries.push(student(index, { name: tag + ' ' + spelled(index) }));
  for (let index = 0; index < 60; index++)
    entries.push(
      student(index, {
        name: tag + ' 처리' + spelled(index),
        fields: {
          status: 'approved',
          decidedAt: base + 3600000 + index * 1000,
          reason: '가상 처리',
          actorUid: admin,
        },
      }),
    );
  for (let index = 0; index < 2; index++)
    entries.push(
      student(index, {
        name: tag + ' 취소' + spelled(index),
        fields: { status: 'cancelled', decidedAt: base + 7200000 + index, reason: '' },
      }),
    );
  await writeAll(entries);
  try {
    await login(page, admin, 1440);
    await refresh(page);
    await search(page, tag);
    await expect(summary(page)).toContainText('전체 800건 · 1–50');
    await expect(rows(page)).toHaveCount(50);
    // 100 a page: the 251st is the 51st row of the third page, in 학년·반·번호 order.
    await choose(page, 'size', 100);
    await expect(summary(page)).toContainText('전체 800건 · 1–100');
    for (let page_ = 0; page_ < 2; page_++)
      await load(page, () => page.locator('#class-request-next').press('Enter'));
    await expect(summary(page)).toContainText('전체 800건 · 201–300');
    await expect(rows(page).nth(50)).toContainText(tag + ' ' + spelled(250));
    await expect(rows(page).nth(50)).toContainText('1학년');
    // Every page after it, to the last student; nothing is skipped or shown twice.
    for (let page_ = 0; page_ < 5; page_++)
      await load(page, () => page.locator('#class-request-next').press('Enter'));
    await expect(summary(page)).toContainText('전체 800건 · 701–800');
    await expect(rows(page)).toHaveCount(100);
    await expect(rows(page).last()).toContainText(tag + ' ' + spelled(799));
    await expect(page.locator('#class-request-next')).toBeDisabled();
    await load(page, () => page.locator('#class-request-prev').press('Enter'));
    await expect(summary(page)).toContainText('전체 800건 · 601–700');
    // The 251st and the last by search.
    await search(page, tag + ' ' + spelled(250));
    await expect(summary(page)).toContainText('전체 1건 · 1–1');
    await expect(rows(page)).toContainText(tag + ' ' + spelled(250));
    await search(page, tag + ' ' + spelled(799));
    await expect(summary(page)).toContainText('전체 1건 · 1–1');
    // 학년 and 반 filters on the whole list (2학년 = rows 281–560, 25 a class).
    await search(page, tag);
    await choose(page, 'grade', 2);
    await expect(summary(page)).toContainText('전체 280건 · 1–100');
    await choose(page, 'section', 3);
    await expect(summary(page)).toContainText('전체 25건 · 1–25');
    await expect(rows(page).first()).toContainText(tag + ' ' + spelled(330));
    await choose(page, 'grade', '');
    await expect(summary(page)).toContainText('전체 800건');
    // Newest first.
    await choose(page, 'sort', 'newest');
    await expect(rows(page).first()).toContainText(tag + ' ' + spelled(799));
    // 승인됨: the 51st most recently decided request opens the second page of 50.
    await load(page, () => page.locator('#class-request-tab-approved').press('Enter'));
    await choose(page, 'size', 50);
    await expect(summary(page)).toContainText('전체 60건 · 1–50');
    await expect(rows(page).first()).toContainText(tag + ' 처리' + spelled(59));
    await load(page, () => page.locator('#class-request-next').press('Enter'));
    await expect(summary(page)).toContainText('전체 60건 · 51–60');
    await expect(rows(page).first()).toContainText(tag + ' 처리' + spelled(9));
    await expect(rows(page).first()).toHaveAttribute('data-status', 'approved');
    // 취소·반려.
    await load(page, () => page.locator('#class-request-tab-closed').press('Enter'));
    await expect(summary(page)).toContainText('전체 2건 · 1–2');
    await expect(rows(page).first()).toHaveAttribute('data-status', 'cancelled');
    // Two lines a row on a phone, without a sideways scroll.
    await page.setViewportSize({ width: 360, height: 800 });
    await load(page, () => page.locator('#class-request-tab-pending').press('Enter'));
    await expect(rows(page)).toHaveCount(50);
    await fits(page);
  } finally {
    await deleteAll(seeded);
  }
});

// 26 students of one class are approved in one go: the preview goes in two requests (25 + 1),
// every student gets a fresh review right before the approval (the class version moves with each
// one), and no rolling minute holds more than 40 calls to the function (its limit is 60).
test('26 students are approved at once in two preview requests, paced under the rate limit', async ({
  page,
}) => {
  test.setTimeout(420000);
  const classId = prefix + '-class';
  // 1학년 13 = 그래픽아트과 1반 in the 2026 class table (student numbers 113xx).
  await db.doc('classes/' + classId).set({
    name: '가상 1학년 그래픽',
    grade: 10,
    section: '13',
    year,
    status: 'active',
    version: 1,
    consentEpoch: 0,
  });
  const tag = '일괄' + tagOf();
  const ids = [];
  try {
    const entries = [];
    for (let index = 0; index < 26; index++) {
      const name = tag + ' ' + spelled(index);
      const uid = await account(prefix + '-b' + pad(index), name, { fixturePermission: true });
      const user = await auth.getUser(uid);
      const id = randomUUID();
      ids.push(id);
      entries.push(
        [db.doc('classRequestLocks/' + ownerKey(user)), { id }],
        [
          db.doc('classRequests/' + id),
          {
            id,
            uid,
            ownerKey: ownerKey(user),
            accountReview: userReview(user),
            kind: 'student-role',
            fromClass: null,
            toClass: null,
            currentRole: 'pending',
            currentClasses: [],
            profile: {
              schoolYear: year,
              entryYear: year,
              studentNumber: '113' + pad(index + 1),
              grade: 1,
              section: 13,
              number: index + 1,
              name,
            },
            status: 'pending',
            createdAt: Date.now() - 60000 + index,
          },
        ],
      );
    }
    await writeAll(entries);
    const calls = [];
    page.on('request', request => {
      if (request.url() === origin + endpoint)
        calls.push({ at: Date.now(), action: request.postDataJSON()?.action });
    });
    await login(page, admin, 1440);
    await refresh(page);
    await search(page, prefix + '-b');
    await expect(summary(page)).toContainText('전체 26건 · 1–26');
    await page.locator('#class-request-select-all').press('Enter');
    const start = page.locator('#class-request-bulk-start');
    await expect(start).toHaveText('선택한 26명 한꺼번에 확인');
    const previews = calls.length;
    await start.press('Enter');
    const bulk = page.locator('#class-request-bulk');
    await expect(bulk.locator('li[data-state="ready"]')).toHaveCount(26);
    // 25 + 1: the 25-item limit of a preview request.
    expect(calls.slice(previews).filter(call => call.action === 'bulk-preview')).toHaveLength(2);
    await bulk.locator('[data-request-action="bulk-approve"]').press('Enter');
    await expect(page.locator('#class-request-bulk .request-bulk-counts')).toHaveText(
      '선택한 26명 중 26명을 승인했어요.',
      { timeout: 360000 },
    );
    await expect(page.locator('#class-request-bulk [data-outcome="complete"]')).toContainText(
      '배정까지 완료 · 26명',
    );
    expect(calls.filter(call => call.action === 'approve')).toHaveLength(26);
    // No rolling 60 seconds with more than 40 calls.
    const busiest = Math.max(
      ...calls.map(
        call => calls.filter(other => other.at >= call.at && other.at < call.at + 60000).length,
      ),
    );
    expect(busiest).toBeLessThanOrEqual(40);
    for (const uid of users.filter(uid => uid !== admin)) {
      expect((await auth.getUser(uid)).customClaims).toEqual({
        fixturePermission: true,
        role: 'student',
      });
      expect((await db.doc('classes/' + classId + '/members/' + uid).get()).data()).toMatchObject({
        role: 'student',
        status: 'active',
      });
    }
    for (const id of ids)
      expect((await db.doc('classRequests/' + id).get()).data().status).toBe('approved');
    await fits(page);
  } finally {
    await deleteAll(
      Array.from({ length: 26 }, (_, index) =>
        db.doc('rosterClaims/' + year + '_113' + pad(index + 1)),
      ),
    );
    await db.recursiveDelete(db.doc('classes/' + classId));
  }
});
