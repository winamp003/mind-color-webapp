import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { schoolInfoDone } from '../fixtures/school-info.js';
import handler from '../../netlify/functions/auto-sharing.mjs';
import { isTeacherDutyRead } from './helpers/teacher-duty-read.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  process.env.CHAT_ALLOW_EMULATORS !== 'true' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit synthetic loopback emulators required.');
const app = initializeApp({ projectId }, 'auto-sharing-tests');
const db = getFirestore(app),
  auth = getAuth(app);
test.afterAll(async () => deleteApp(app));

const classroom = cid => db.doc('classes/' + cid);
const copies = cid => classroom(cid).collection('autoRecords');
const originals = uid => db.collection('privateRecords/' + uid + '/records');
const option = (page, name) => page.locator('#auto-sharing-form [name="' + name + '"]');

function membership(batch, cid, uid, role, status = 'active') {
  const entry = { role, status, updatedAt: Timestamp.now() };
  batch.set(classroom(cid).collection('members').doc(uid), {
    ...entry,
    displayName: role === 'student' ? '가상 학생' : '가상 교사',
  });
  batch.set(db.doc('users/' + uid + '/enrollments/' + cid), {
    ...entry,
    classId: cid,
    className: '가상 학급 ' + cid.slice(-1),
  });
}

async function setup(multiple = false) {
  const id = 'auto-' + crypto.randomUUID().slice(0, 12);
  const cid = id + 'a',
    other = id + 'b';
  const student = id + 'student',
    teacher = id + 'teacher',
    outsider = id + 'outsider',
    replacement = id + 'replacement';
  const batch = db.batch();
  for (const uid of multiple ? [student, teacher, outsider, replacement] : [student, teacher]) {
    const role = uid === student ? 'student' : 'teacher';
    await auth.createUser({
      uid,
      email: uid + '@example.test',
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(uid, { role });
    batch.set(db.doc('users/' + uid), {
      displayName: role === 'student' ? '가상 학생' : '가상 교사',
      ...schoolInfoDone(),
    });
    if (uid !== replacement) membership(batch, uid === outsider ? other : cid, uid, role);
  }
  batch.set(db.doc('studentConsents/' + student), studentConsentFixture({ teacher: true }));
  for (const key of multiple ? [cid, other] : [cid]) {
    batch.set(classroom(key), {
      name: '가상 학급 ' + key.slice(-1),
      status: 'active',
      consentEpoch: 0,
      updatedAt: Timestamp.now(),
    });
    batch.set(classroom(key).collection('autoFeed').doc('status'), { updatedAt: Timestamp.now() });
  }
  await batch.commit();
  return { cid, other, student, teacher, outsider, replacement };
}

// Invoke the deployed entry point in-process with the browser's emulator credentials.
// Retain only response codes and row counts. Never persist the credential or payload.
async function login(page, uid, role, forbiddenClass = '') {
  const errors = [],
    replies = [],
    probes = [];
  page.on('pageerror', () => errors.push('browser exception'));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    // A teacher's page reads the duties it may show (stages 7–10); nothing else is allowed.
    if (role === 'teacher' && isTeacherDutyRead(route.request(), origin)) return route.continue();
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
    ) {
      errors.push('external or unexpected API');
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  await page.route('**/.netlify/functions/auto-sharing', async route => {
    const req = route.request();
    if (new URL(req.url()).origin !== origin || role !== 'teacher') {
      errors.push('unexpected automatic share request');
      return route.abort('blockedbyclient');
    }
    const headers = await req.allHeaders();
    const request = body =>
      handler(new Request(req.url(), { method: req.method(), headers, body }));
    const response = await request(req.postData()),
      data = await response.json();
    if (forbiddenClass && !probes.length) {
      const denied = await request(JSON.stringify({ classId: forbiddenClass }));
      probes.push(denied.status);
    }
    replies.push([response.status, data.records?.length]);
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      json: data,
    });
  });
  await page.goto('/#/login');
  await page.getByLabel('이메일', { exact: true }).fill(uid + '@example.test');
  await page.getByLabel('비밀번호', { exact: true }).fill(process.env.MIND_COLOR_TEST_PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText(role === 'student' ? '학생' : '교사');
  if (role === 'student') await expect(page.locator('.activity-home')).toBeVisible();
  else {
    await go(page, 'teacher/shared');
    await expect(page.locator('#teacher-search')).toBeVisible();
  }
  return {
    replyCount: () => replies.length,
    count: async n => expect.poll(() => replies.at(-1)).toEqual([200, n]),
    blocked: async () => expect.poll(() => probes[0]).toBe(403),
    check: () => expect(errors).toEqual([]),
  };
}
async function go(page, path) {
  await page.evaluate(value => {
    location.hash = '#/' + value;
  }, path);
}
async function fits(page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(1);
}
async function settings(page, cid) {
  await go(page, 'student/settings');
  await expect(page.locator('#auto-sharing-form')).toHaveAttribute('data-class', cid);
  await expect(option(page, 'color')).toBeEnabled();
}
async function consent(page, cid, fields) {
  await settings(page, cid);
  await expect(page.locator('#auto-status')).not.toContainText('자동 공유 중');
  for (const key of ['color', 'emotions', 'statistics']) {
    const input = option(page, key);
    await expect(input).not.toBeChecked();
    if (fields.includes(key)) {
      await input.press('Space');
      await expect(input).toBeChecked();
    }
  }
  await page.locator('#auto-sharing-form .primary').press('Enter');
  await expect(page.locator('#auto-status')).toContainText('자동 공유 중');
  await expect(option(page, 'color')).toBeEnabled();
}
async function save(page) {
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page.locator('.activity-home')).toBeVisible();
}
async function color(page, id = '') {
  await go(page, 'student/color' + (id ? '/' + id : ''));
  const choice = page.locator('.color-option').first();
  await choice.press('Enter');
  await page.locator('#color-meaning').fill('개인만 보는 색의 의미');
  return choice.getAttribute('data-color');
}
async function emotion(page, label) {
  await go(page, 'student/emotion');
  await page.locator('#custom-emotion').fill(label);
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await expect(page.locator('.save-privacy')).toContainText('감정 단어만');
  await save(page);
}
async function visible(page, text, stats = false) {
  await expect(page.locator('.record-row')).toHaveCount(1);
  await expect(page.locator('.record-row')).toContainText('자동 공유');
  const detail = page.locator('.detail-panel[data-copy-id^="auto:"]');
  await expect(detail).toContainText(text);
  await expect(detail).toContainText(stats ? '통계 포함' : '통계 제외');
  await expect(page.locator('#feedback-form')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('개인만 보는 색의 의미');
}
async function hidden(page, text) {
  await expect(page.locator('.record-row')).toHaveCount(0);
  await expect(page.locator('[data-copy-id^="auto:"]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(text);
}

for (const width of [360, 768, 1440]) {
  test(
    '기존 동의·비공개 기록 보호와 자동 공유 키보드 선택, 나만 보기 ' + width + 'px',
    async ({ page }) => {
      const { cid, student } = await setup();
      await page.setViewportSize({ width, height: 800 });
      const session = await login(page, student, 'student');
      await color(page);
      await expect(page.locator('#private-only')).toHaveCount(0);
      await save(page);
      const old = (await originals(student).get()).docs[0].id;
      await settings(page, cid);
      await expect(page.locator('#auto-status')).toContainText('자동 공유 꺼짐');
      await consent(page, cid, ['color']);
      await fits(page);
      await color(page, old);
      await expect(page.locator('#private-only')).toHaveCount(0);
      await page.locator('#color-meaning').fill('비공개 기록을 다시 편집');
      await save(page);
      expect((await originals(student).get()).size).toBe(1);
      await color(page);
      await expect(page.locator('.save-privacy')).toContainText('마음색만');
      await expect(page.locator('.save-privacy')).toContainText('통계 제외');
      if (width === 360) {
        await page.evaluate(() => {
          const frame = document.createElement('iframe');
          frame.id = 'nl-badge-frame';
          frame.style.cssText =
            'position: fixed;right:0;bottom:0;width:197px;height:64px;z-index:2147483647;border:0;';
          document.body.append(frame);
        });
        const badge = await page.locator('#nl-badge-frame').boundingBox();
        for (const selector of ['#private-only', '#journal-save-form button[type="submit"]']) {
          const control = page.locator(selector);
          await expect(control).toBeInViewport({ ratio: 1 });
          const box = await control.boundingBox();
          expect(box.y + box.height).toBeLessThanOrEqual(badge.y);
        }
      }
      await page.locator('#private-only').press('Space');
      await expect(page.locator('#private-only')).toBeChecked();
      await expect(page.locator('.save-privacy')).toContainText('새로 공유되는 항목이 없어요');
      await fits(page);
      await save(page);
      expect((await originals(student).get()).size).toBe(2);
      expect((await copies(cid).get()).size).toBe(0);
      const hex = await color(page);
      await expect(page.locator('#private-only')).not.toBeChecked();
      await save(page);
      const shared = await copies(cid).get();
      expect(shared.size).toBe(1);
      const copy = shared.docs[0].data();
      expect(copy.recordId).not.toBe(old);
      expect(copy.color).toBe(hex);
      expect(copy.statistics).toBe(false);
      expect(Object.keys(copy).sort()).toEqual([
        'authorUid',
        'color',
        'createdAt',
        'date',
        'grant',
        'recordId',
        'statistics',
        'teacherEpoch',
        'updatedAt',
      ]);
      if (width === 360) {
        await color(page, copy.recordId);
        await page.locator('#private-only').check();
        await save(page);
        expect((await copies(cid).get()).size).toBe(0);
        await color(page, copy.recordId);
        await expect(page.locator('#private-only')).toHaveCount(0);
        await save(page);
        expect((await copies(cid).get()).size).toBe(0);
        expect((await originals(student).get()).size).toBe(3);
      }
      session.check();
    },
  );
}

test('교사 열람·통계 선택 분리, 개별 취소와 전체 철회 즉시 반영', async ({ page, browser }) => {
  test.setTimeout(90000);
  const { cid, student, teacher } = await setup();
  const pupil = await login(page, student, 'student');
  await consent(page, cid, ['emotions']);
  const view = await browser.newPage({ baseURL: origin });
  try {
    const staff = await login(view, teacher, 'teacher');
    await staff.count(0);
    await emotion(page, '조용한 용기');
    await staff.count(1);
    await visible(view, '조용한 용기');
    await go(view, 'teacher/overview');
    await expect(view.locator('[data-metric="records"] [data-count]')).toHaveAttribute(
      'data-count',
      '0',
    );
    await go(view, 'teacher/shared');
    await visible(view, '조용한 용기');
    const id = (await copies(cid).get()).docs[0].id;
    await go(page, 'student/sharing/' + id);
    const automatic = page.locator('#sharing-form [name="automatic"]');
    await expect(automatic).toBeChecked();
    await automatic.uncheck();
    await page.locator('#sharing-form button[type="submit"]').click();
    await staff.count(0);
    await hidden(view, '조용한 용기');
    expect((await originals(student).doc(id).get()).exists).toBe(true);
    await settings(page, cid);
    await expect(page.locator('#auto-status')).toContainText('자동 공유 중');
    await option(page, 'color').check();
    await option(page, 'statistics').check();
    await page.locator('#auto-sharing-form .primary').click();
    await expect(page.locator('#auto-status')).toContainText('변화 통계');
    const hex = await color(page);
    await expect(page.locator('.save-privacy')).toContainText('변화 통계 포함');
    await save(page);
    await staff.count(1);
    await visible(view, hex, true);
    await go(view, 'teacher/overview');
    await expect(view.locator('[data-metric="records"] [data-count]')).toHaveAttribute(
      'data-count',
      '1',
    );
    await go(view, 'teacher/shared');
    await visible(view, hex, true);
    await settings(page, cid);
    await page.locator('#auto-sharing-form [value="withdraw"]').click();
    await expect(page.locator('#auto-status')).toContainText('자동 공유 꺼짐');
    await staff.count(0);
    await hidden(view, hex);
    expect((await originals(student).get()).size).toBe(2);
    pupil.check();
    staff.check();
  } finally {
    await view.close();
  }
});

test('다른 학급 교사 서버 거부, 담당 교사 교체·학생 이동 시 기존 사본 차단', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
  const { cid, other, student, teacher, outsider, replacement } = await setup(true);
  const pupil = await login(page, student, 'student');
  await consent(page, cid, ['emotions']);
  await emotion(page, '기대하는 마음');
  const first = await browser.newPage({ baseURL: origin });
  const second = await browser.newPage({ baseURL: origin });
  const next = await browser.newPage({ baseURL: origin });
  try {
    const former = await login(first, teacher, 'teacher');
    await former.count(1);
    await visible(first, '기대하는 마음');
    const unrelated = await login(second, outsider, 'teacher', cid);
    await unrelated.count(0);
    await unrelated.blocked();
    await hidden(second, '기대하는 마음');

    const change = db.batch();
    membership(change, cid, teacher, 'teacher', 'inactive');
    membership(change, cid, replacement, 'teacher');
    change.update(classroom(cid), { consentEpoch: 1, updatedAt: Timestamp.now() });
    await change.commit();
    await hidden(first, '기대하는 마음');
    const current = await login(next, replacement, 'teacher');
    await current.count(0);
    await hidden(next, '기대하는 마음');
    await settings(page, cid);
    await expect(page.locator('#auto-sharing-form')).toHaveAttribute('data-epoch', '1');
    await consent(page, cid, ['emotions']);
    await emotion(page, '새로운 설렘');
    await current.count(1);
    await visible(next, '새로운 설렘');
    await expect(next.locator('main')).not.toContainText('기대하는 마음');

    const move = db.batch();
    membership(move, cid, student, 'student', 'inactive');
    membership(move, other, student, 'student');
    await move.commit();
    await hidden(next, '새로운 설렘');
    await page.reload();
    await expect(page.locator('.account-role')).toHaveText('학생');
    await settings(page, other);
    await expect(page.locator('#auto-status')).not.toContainText('자동 공유 중');
    await expect(option(page, 'emotions')).not.toBeChecked();
    await go(page, 'student/emotion');
    await page.locator('.emotion-card').first().click();
    await expect(page.locator('#private-only')).toHaveCount(0);
    await save(page);
    expect((await copies(other).get()).size).toBe(0);
    expect((await originals(student).get()).size).toBe(3);
    await hidden(second, '새로운 설렘');
    // Fresh teacher requests must also be empty after the roster change.
    for (const [view, session] of [
      [next, current],
      [second, unrelated],
    ]) {
      await view.reload();
      await expect(view.locator('#teacher-search')).toBeVisible();
      await session.count(0);
      await hidden(view, '새로운 설렘');
    }
    const prior = current.replyCount();
    const back = db.batch();
    membership(back, other, student, 'student', 'inactive');
    membership(back, cid, student, 'student');
    await back.commit();
    await expect.poll(current.replyCount).toBeGreaterThan(prior);
    await page.reload();
    await expect(page.locator('.account-role')).toHaveText('학생');
    await settings(page, cid);
    await expect(option(page, 'emotions')).not.toBeChecked();
    await current.count(0);
    await hidden(next, '새로운 설렘');
    for (const loginSession of [pupil, former, current, unrelated]) loginSession.check();
  } finally {
    await Promise.all([first.close(), second.close(), next.close()]);
  }
});
