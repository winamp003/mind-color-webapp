import { studentConsentFixture } from '../fixtures/student-consent.js';
import { schoolInfoDone } from '../fixtures/school-info.js';
// Safety net for splitting src/main.js (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 0).
// These behaviours of the real Firebase app had no browser test before the split. Every account,
// class and record here is synthetic and lives only in the loopback demo emulators.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { decodeRecordContent } from '../../src/domain.js';
import { isTeacherDutyRead } from './helpers/teacher-duty-read.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  prefix = 'safety-net-' + randomUUID().slice(0, 8),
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
const account = Object.fromEntries(
  [
    ['a', 'student', '안전망 가상 학생 가'],
    ['b', 'student', '안전망 가상 학생 나'],
    ['c', 'student', '안전망 가상 학생 다'],
    ['teacher', 'teacher', '안전망 가상 교사'],
  ].map(([key, role, name]) => [
    key,
    { uid: prefix + '-' + key, email: prefix + '-' + key + '@example.test', role, name },
  ]),
);
const classId = prefix + '-class',
  className = '안전망 가상 학급',
  activityId = 'safety-net-reflection';
const ids = {
  private: prefix + '-private',
  shared: prefix + '-shared',
  submitted: prefix + '-submitted',
  other: prefix + '-other-shared',
};
const content = (uid, title, body, emotions, date) => ({
  authorUid: uid,
  title,
  body,
  color: '#A8BFCF',
  colorName: '가상으로 고른 색',
  emotions,
  date,
  createdAt: Timestamp.fromMillis(1000),
  updatedAt: Timestamp.fromMillis(1000),
});
const records = {
  private: content(
    account.a.uid,
    '바다 산책 기록',
    '파도 소리를 들은 가상 이야기',
    ['설레요'],
    '2026-12-01',
  ),
  shared: content(
    account.a.uid,
    '숲길 이야기',
    '나뭇잎이 흔들린 가상 장면',
    ['편안해요'],
    '2026-12-02',
  ),
  submitted: content(
    account.a.uid,
    '별빛 메모',
    '밤하늘을 본 가상 메모',
    ['뿌듯해요'],
    '2026-12-03',
  ),
  other: content(
    account.b.uid,
    '구름 관찰',
    '하늘을 올려다본 가상 기록',
    ['복잡해요'],
    '2026-12-04',
  ),
};
const paths = new Set();

test.beforeAll(async () => {
  for (const item of Object.values(account)) {
    await auth.createUser({
      uid: item.uid,
      email: item.email,
      password,
      displayName: item.name,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(item.uid, { role: item.role });
  }
  const batch = db.batch(),
    put = (path, value) => {
      paths.add(path);
      batch.set(db.doc(path), value);
    };
  for (const item of Object.values(account))
    if (item.role === 'student') put('studentConsents/' + item.uid, studentConsentFixture());
  for (const item of Object.values(account))
    put('users/' + item.uid, {
      displayName: item.name,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      ...schoolInfoDone(),
    });
  put('classes/' + classId, { name: className, status: 'active', consentEpoch: 0 });
  put('classes/' + classId + '/activities/' + activityId, {
    title: '안전망 가상 성찰 과제',
    dueDate: '2026-12-05',
  });
  // Student c stays unassigned: an unassigned student keeps using personal records only.
  for (const key of ['a', 'b', 'teacher']) {
    const user = account[key];
    put('classes/' + classId + '/members/' + user.uid, {
      role: user.role,
      status: 'active',
      displayName: user.name,
    });
    put('users/' + user.uid + '/enrollments/' + classId, {
      classId,
      className,
      role: user.role,
      status: 'active',
    });
  }
  put('privateRecords/' + account.a.uid + '/records/' + ids.private, records.private);
  put('privateRecords/' + account.a.uid + '/records/' + ids.shared, records.shared);
  put('privateRecords/' + account.a.uid + '/records/' + ids.submitted, records.submitted);
  put('privateRecords/' + account.b.uid + '/records/' + ids.other, records.other);
  put('classes/' + classId + '/sharedRecords/' + ids.shared, {
    ...records.shared,
    recordId: ids.shared,
  });
  put('classes/' + classId + '/sharedRecords/' + ids.other, {
    ...records.other,
    recordId: ids.other,
  });
  put('classes/' + classId + '/activities/' + activityId + '/submissions/' + ids.submitted, {
    ...records.submitted,
    recordId: ids.submitted,
    active: true,
  });
  put('classes/' + classId + '/feedback/shared_' + ids.other, {
    authorUid: account.teacher.uid,
    studentUid: account.b.uid,
    targetType: 'shared',
    recordId: ids.other,
    activityId: '',
    text: '표현 과정을 확인한 가상 피드백',
    createdAt: Timestamp.fromMillis(1000),
    updatedAt: Timestamp.fromMillis(1000),
  });
  await batch.commit();
});
test.afterAll(async () => {
  const batch = db.batch();
  for (const path of paths) batch.delete(db.doc(path));
  for (const doc of (await studentRecords('c').get()).docs) batch.delete(doc.ref);
  await batch.commit();
  for (const item of Object.values(account)) await auth.deleteUser(item.uid);
  await deleteApp(app);
});

function studentRecords(key) {
  return db.collection('privateRecords').doc(account[key].uid).collection('records');
}
async function guard(page, role = 'student') {
  const forbidden = [],
    errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    // A teacher's page reads the duties it may show (stages 7–10); nothing else is allowed.
    if (role === 'teacher' && isTeacherDutyRead(route.request())) return route.continue();
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
    ) {
      forbidden.push('EXTERNAL_OR_API_REQUEST');
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return () => {
    expect(forbidden).toEqual([]);
    expect(errors).toEqual([]);
  };
}
async function login(page, key) {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
  await page.getByLabel('이메일', { exact: true }).fill(account[key].email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText(
    account[key].role === 'teacher' ? '교사' : '학생',
  );
  await expect(page.locator('.access-error')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('승인된 기록을 불러오고 있어요.');
}
async function openActivity(page, name) {
  await page.locator('.activity-card[data-activity="' + name + '"]').click();
  await expect(page).toHaveURL(new RegExp('student/' + name + '(?:/[^/]+)?$'));
}
async function saveHome(page) {
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(/student\/home$/);
  await expect(page.locator('.activity-card')).toHaveCount(5);
}
const focusedId = page => page.evaluate(() => document.activeElement?.id || '');
const titles = locator => locator.locator('strong').allTextContents();
// Dispatches a cancellable beforeunload event and reports whether the app asked to stay.
const asksBeforeUnload = page =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test('student record search and visibility filter narrow the real record list', async ({
  page,
}) => {
  const safe = await guard(page);
  await login(page, 'a');
  await page.goto('/#/student/records');
  const count = page.locator('.result-count'),
    cards = page.locator('.record-grid .record-card');
  await expect(count).toHaveText('3개의 기록');
  expect(await titles(cards)).toEqual(['별빛 메모', '숲길 이야기', '바다 산책 기록']);
  const search = page.locator('#record-search');
  await search.click();
  await search.pressSequentially('숲길');
  await expect(count).toHaveText('1개의 기록');
  expect(await titles(cards)).toEqual(['숲길 이야기']);
  // Typing re-renders the list without taking the caret away from the search box.
  expect(await focusedId(page)).toBe('record-search');
  expect(await search.evaluate(node => node.selectionStart)).toBe(2);
  for (const [query, expected] of [
    ['뿌듯', ['별빛 메모']],
    ['나뭇잎', ['숲길 이야기']],
    ['', ['별빛 메모', '숲길 이야기', '바다 산책 기록']],
  ]) {
    await search.fill(query);
    expect(await titles(cards)).toEqual(expected);
  }
  const filter = page.locator('#record-filter');
  for (const [value, expected] of [
    ['private', ['바다 산책 기록']],
    ['shared', ['숲길 이야기']],
    ['submitted', ['별빛 메모']],
    ['all', ['별빛 메모', '숲길 이야기', '바다 산책 기록']],
  ]) {
    await filter.selectOption(value);
    await expect(filter).toHaveValue(value);
    await expect(count).toHaveText(expected.length + '개의 기록');
    expect(await titles(cards)).toEqual(expected);
  }
  await filter.selectOption('shared');
  await search.fill('바다');
  await expect(count).toHaveText('0개의 기록');
  await expect(page.locator('.empty-state')).toContainText('아직 이곳에 기록이 없어요');
  await expect(filter).toHaveValue('shared');
  safe();
});

test('teacher search and feedback filter narrow only the consented class copies', async ({
  page,
}) => {
  const safe = await guard(page, 'teacher');
  await login(page, 'teacher');
  await page.goto('/#/teacher/shared');
  const rows = page.locator('.record-list .record-row');
  // The list follows the selected period (this week by default); pin it to the synthetic month.
  await page.locator('#teacher-date').fill('2026-12-04');
  await page.locator('#teacher-date').press('Tab');
  await page.locator('#teacher-period').selectOption('month');
  await expect(rows).toHaveCount(2);
  expect(await titles(rows)).toEqual(['구름 관찰', '숲길 이야기']);
  await expect(page.locator('main')).not.toContainText('바다 산책 기록');
  const search = page.locator('#teacher-search');
  await search.click();
  await search.pressSequentially('구름');
  await expect(rows).toHaveCount(1);
  expect(await titles(rows)).toEqual(['구름 관찰']);
  expect(await focusedId(page)).toBe('teacher-search');
  expect(await search.evaluate(node => node.selectionStart)).toBe(2);
  await search.fill('학생 가');
  await expect(rows).toHaveCount(1);
  expect(await titles(rows)).toEqual(['숲길 이야기']);
  await search.fill('');
  await expect(rows).toHaveCount(2);
  const filter = page.locator('#teacher-filter');
  await filter.selectOption('pending');
  await expect(rows).toHaveCount(1);
  expect(await titles(rows)).toEqual(['숲길 이야기']);
  await expect(rows.first()).toContainText('피드백 대기');
  await filter.selectOption('done');
  await expect(rows).toHaveCount(1);
  expect(await titles(rows)).toEqual(['구름 관찰']);
  await expect(rows.first()).toContainText('피드백 완료');
  await search.fill('숲길');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('.record-list')).toContainText('검색 결과가 없어요');
  await filter.selectOption('all');
  await search.fill('');
  await expect(rows).toHaveCount(2);
  safe();
});

test('privacy notice is dismissed per account in this browser and hidden on the settings page', async ({
  page,
}) => {
  const safe = await guard(page);
  await login(page, 'c');
  const notice = page.locator('.privacy-notice');
  await expect(notice).toBeVisible();
  await page.goto('/#/student/settings');
  await expect(page.locator('#ai-consent-title')).toBeVisible();
  await expect(notice).toHaveCount(0);
  await page.goto('/#/student/home');
  await expect(notice).toBeVisible();
  await notice.locator('[data-action="dismiss-consent-notice"]').click();
  await expect(notice).toHaveCount(0);
  const key = 'mind-color:ai-consent:' + encodeURIComponent(account.c.uid) + ':noticeRead';
  expect(await page.evaluate(name => localStorage.getItem(name), key)).toBe('1');
  await page.reload();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.activity-card')).toHaveCount(5);
  await expect(notice).toHaveCount(0);
  // Another account in the same browser has not read the notice yet.
  const menu = page.locator('.account-menu');
  if ((await menu.count()) && (await menu.getAttribute('open')) === null)
    await menu.locator('summary').click();
  await page.locator('[data-action="logout"]').click();
  await expect(page.locator('#login-form')).toBeVisible();
  await login(page, 'a');
  await expect(notice).toBeVisible();
  safe();
});

test('custom colour, clearing the colour and custom emotions save exactly what the student chose', async ({
  page,
}) => {
  const safe = await guard(page);
  await login(page, 'c');
  await openActivity(page, 'color');
  const preview = page.locator('.color-preview span'),
    meaning = page.locator('#color-meaning'),
    clear = page.locator('[data-action="clear-color"]');
  await expect(clear).toHaveCount(0);
  await page.locator('#custom-color').fill('#12ab9c');
  await expect(preview).toHaveText('내가 만든 색');
  await expect(meaning).toHaveValue('내가 만든 색');
  await expect(page.locator('.color-option.selected')).toHaveCount(0);
  await expect(page.locator('#custom-color')).toHaveValue('#12ab9c');
  await clear.click();
  await expect(preview).toHaveText('마음에 가까운 색을 선택해요');
  await expect(meaning).toHaveValue('');
  await expect(clear).toHaveCount(0);
  await page.locator('#custom-color').fill('#12ab9c');
  await meaning.fill('직접 만든 가상 색');
  await saveHome(page);
  // Each activity saves its own record; the home card links to the record it saved.
  const saved = async name => {
    const href = await page.locator('[data-activity="' + name + '"]').getAttribute('href');
    const data = (
      await studentRecords('c')
        .doc(decodeURIComponent(href.split('/').at(-1)))
        .get()
    ).data();
    return data && decodeRecordContent(data);
  };
  await expect
    .poll(async () => {
      const data = await saved('color');
      return data && [data.color, data.colorName];
    })
    .toEqual(['#12AB9C', '직접 만든 가상 색']);

  await openActivity(page, 'emotion');
  const toast = page.locator('#toast'),
    custom = page.locator('#custom-emotion'),
    add = page.locator('[data-action="add-emotion"]'),
    chosen = page.locator('.selected-emotions .tag');
  await add.click();
  await expect(toast).toHaveText('내 마음을 표현하는 말을 적어 주세요.');
  await expect(chosen).toHaveCount(0);
  await custom.fill('조용한 용기');
  await add.click();
  await expect(chosen).toHaveText(['조용한 용기']);
  expect(await focusedId(page)).toBe('custom-emotion');
  await custom.fill('조용한 용기');
  await add.click();
  await expect(chosen).toHaveCount(1);
  const cards = page.locator('.emotion-card');
  // 감정 카드 12개 (2026-12-23): one written word and six cards make seven; an eighth card is refused.
  await expect(cards).toHaveCount(12);
  for (let index = 0; index < 6; index++) await cards.nth(index).click();
  await expect(chosen).toHaveCount(7);
  await cards.nth(6).click();
  await expect(toast).toHaveText('감정은 최대 7개까지 담을 수 있어요.');
  await expect(chosen).toHaveCount(7);
  await expect(page.locator('.emotion-card').nth(6)).toHaveAttribute('aria-pressed', 'false');
  await custom.fill('여덟 번째 마음');
  await add.click();
  await expect(toast).toHaveText('감정은 최대 7개까지 담을 수 있어요.');
  await expect(chosen).toHaveCount(7);
  expect((await chosen.allTextContents()).map(text => text.trim())).not.toContain('여덟 번째 마음');
  const first = await cards.first().getAttribute('data-emotion');
  await chosen.filter({ hasText: first }).click();
  await expect(chosen).toHaveCount(6);
  await cards.first().click();
  const expected = await chosen.allTextContents();
  expect(expected.map(text => text.trim())).toHaveLength(7);
  await saveHome(page);
  await expect
    .poll(async () => (await saved('emotion'))?.emotions)
    .toEqual(expected.map(text => text.trim()));
  // Saving the emotions did not replace the colour the student saved before.
  const colour = await saved('color');
  expect([colour.color, colour.colorName]).toEqual(['#12AB9C', '직접 만든 가상 색']);
  safe();
});

test('leaving the tab asks first only while an activity has unsaved changes', async ({ page }) => {
  const safe = await guard(page);
  await login(page, 'c');
  expect(await asksBeforeUnload(page)).toBe(false);
  await openActivity(page, 'write');
  expect(await asksBeforeUnload(page)).toBe(false);
  await page.locator('#journal-title').fill('떠나기 전 확인할 가상 제목');
  expect(await asksBeforeUnload(page)).toBe(true);
  await saveHome(page);
  expect(await asksBeforeUnload(page)).toBe(false);
  await openActivity(page, 'write');
  await page.locator('#journal-body').fill('저장하지 않은 가상 이야기');
  expect(await asksBeforeUnload(page)).toBe(true);
  safe();
  // The browser itself shows its leave prompt for the unsaved draft.
  const prompt = page.waitForEvent('dialog', { timeout: 5000 }).then(
    async dialog => {
      const type = dialog.type();
      await dialog.accept();
      return type;
    },
    () => 'NO_DIALOG',
  );
  await page.close({ runBeforeUnload: true });
  expect(await prompt).toBe('beforeunload');
});

test('AI consent changed in another tab applies here without a reload', async ({ context }) => {
  const here = await context.newPage(),
    there = await context.newPage(),
    safeHere = await guard(here),
    safeThere = await guard(there);
  await login(here, 'c');
  await here.goto('/#/student/settings');
  await expect(here.locator('#ai-consent-text')).not.toBeChecked();
  await expect(here.locator('#ai-consent-photo')).not.toBeChecked();
  // Sign-in is kept per tab, so the second tab signs in to the same synthetic account.
  await login(there, 'c');
  await there.goto('/#/student/settings');
  await there.locator('#ai-consent-photo').check();
  await expect(here.locator('#ai-consent-photo')).toBeChecked();
  await there.locator('#ai-consent-text').check();
  await expect(here.locator('#ai-consent-text')).toBeChecked();
  // The chat controller took the consent too: the chat page no longer asks for it.
  await here.goto('/#/student/chat');
  await expect(here.locator('#chat-input')).toBeVisible();
  await expect(here.locator('#chat-consent')).toHaveCount(0);
  await there.locator('#ai-consent-text').uncheck();
  await expect(here.locator('#chat-consent')).toBeVisible();
  await expect(here.locator('#chat-consent')).not.toBeChecked();
  await there.locator('#ai-consent-photo').uncheck();
  await here.goto('/#/student/settings');
  await expect(here.locator('#ai-consent-photo')).not.toBeChecked();
  safeHere();
  safeThere();
});
