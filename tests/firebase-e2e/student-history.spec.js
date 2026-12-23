// Stage 7 마음 달력 and 마음 돌아보기 in the real app over the local demo emulators
// (docs/STAGE7_STUDENT_HISTORY_20261219.md §6 item 7). Synthetic accounts and records only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { dateKey } from '../../src/data.js';
import {
  addDays,
  addMonths,
  dayLabel,
  monthOf,
  periodRange,
  rangeTitle,
  shiftAnchor,
  weekStart,
} from '../../src/student-history.js';
import { addAdminBadge, expectVisibleAdminFocus } from './helpers/admin-action-focus.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'student-history-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const password = process.env.MIND_COLOR_TEST_PASSWORD;
const email = uid => uid + '@example.test';
let created;
test.beforeEach(() => {
  created = { uids: [], classes: [] };
});
async function removeCollection(path) {
  const rows = await db.collection(path).get();
  await Promise.all(rows.docs.map(doc => doc.ref.delete()));
}
test.afterEach(async () => {
  for (const uid of created.uids) {
    await removeCollection('privateRecords/' + uid + '/records');
    await removeCollection('studentReflections/' + uid + '/periods');
    await removeCollection('studentConsents/' + uid + '/events');
    await removeCollection('users/' + uid + '/enrollments');
    for (const classId of created.classes)
      await db.doc('classes/' + classId + '/members/' + uid).delete();
    await Promise.all(
      ['privateRecords/', 'studentReflections/', 'studentConsents/', 'users/'].map(root =>
        db.doc(root + uid).delete(),
      ),
    );
    await auth.deleteUser(uid);
  }
  for (const classId of created.classes) await db.doc('classes/' + classId).delete();
});
test.afterAll(async () => deleteApp(app));

async function createClass(name) {
  const id = 'history-class-' + randomUUID().slice(0, 8);
  await db.doc('classes/' + id).set({
    name,
    status: 'active',
    version: 1,
    consentEpoch: 0,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  created.classes.push(id);
  return { id, name };
}
async function createStudent(name, classes, choices = {}) {
  const uid = 'history-' + randomUUID().slice(0, 12);
  await auth.createUser({
    uid,
    email: email(uid),
    password,
    displayName: name,
    emailVerified: true,
  });
  created.uids.push(uid);
  await auth.setCustomUserClaims(uid, { role: 'student' });
  const batch = db.batch();
  batch.set(db.doc('users/' + uid), {
    displayName: name,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  for (const room of classes) {
    batch.set(db.doc('classes/' + room.id + '/members/' + uid), {
      role: 'student',
      status: 'active',
      displayName: name,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    batch.set(db.doc('users/' + uid + '/enrollments/' + room.id), {
      classId: room.id,
      className: room.name,
      role: 'student',
      status: 'active',
    });
  }
  batch.set(db.doc('studentConsents/' + uid), studentConsentFixture(choices));
  await batch.commit();
  return uid;
}
// Records on today, twice on one day of last week and on the 15th of last month (Seoul dates).
// Last week's day is at most 10 days ago and the 15th of last month at least 17, so they differ.
async function setupStudent({ classes = 1, choices = {} } = {}) {
  const today = dateKey();
  const rooms = [];
  for (let index = 0; index < classes; index++)
    rooms.push(await createClass('가상 달력 학급 ' + (index + 1)));
  const uid = await createStudent('가상 달력 학생', rooms, choices);
  const lastWeekDay = addDays(weekStart(today), -3);
  const lastMonthDay = addMonths(monthOf(today), -1) + '-15';
  const at = hours => Timestamp.fromMillis(Date.now() - hours * 3600000);
  const batch = db.batch();
  for (const [id, date, title, color, colorName, emotions, hours] of [
    ['h-today', today, '오늘의 가상 하늘', '#A8BFCF', '안개 파랑', ['편안해요'], 1],
    [
      'h-week-early',
      lastWeekDay,
      '지난주 첫 번째 가상 산책',
      '#EACF88',
      '햇살 노랑',
      ['기뻐요'],
      200,
    ],
    [
      'h-week-late',
      lastWeekDay,
      '지난주 두 번째 가상 산책',
      '#B5C5A2',
      '풀잎 초록',
      ['기뻐요'],
      199,
    ],
    ['h-month', lastMonthDay, '지난달의 가상 바다', '#B9AED0', '라일락 보라', ['복잡해요'], 900],
  ])
    batch.set(db.doc('privateRecords/' + uid + '/records/' + id), {
      authorUid: uid,
      title,
      body: title + '에 남긴 가상 글이에요.',
      color,
      colorName,
      emotions,
      date,
      createdAt: at(hours),
      updatedAt: at(hours),
    });
  await batch.commit();
  return { uid, rooms, today, lastWeekDay, lastMonthDay };
}
const note = (uid, id) => db.doc('studentReflections/' + uid + '/periods/' + id);
async function seedNote(uid, today, text) {
  const id = 'month_' + monthOf(today);
  const when = Timestamp.fromMillis(Date.now() - 86400000);
  await note(uid, id).set({
    authorUid: uid,
    period: 'month',
    periodKey: monthOf(today),
    text,
    createdAt: when,
    updatedAt: when,
  });
  return id;
}

async function login(page, uid) {
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: email(uid), password },
  );
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.access-error')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('승인된 기록을 불러오고 있어요.');
}
async function logout(page) {
  const menu = page.locator('.account-menu');
  if ((await menu.count()) && (await menu.getAttribute('open')) === null)
    await menu.locator('summary').click();
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(page.locator('#login-form')).toBeVisible();
}
// Through the real links: the menu's 마음 기록, then the 마음 달력 view switch.
async function openCalendar(page) {
  await page.locator('.main-nav a[href="#/student/records"]').click();
  await expect(page.locator('main h1')).toContainText('나의 마음 기록');
  await page.locator('.record-view-link[href="#/student/history"]').click();
  await expect(page.locator('main h1')).toHaveText('마음 달력');
  await expect(page.locator('.record-view-link[aria-current="page"]')).toHaveText('마음 달력');
}
async function goHash(page, hash) {
  await page.evaluate(value => {
    location.hash = value;
  }, hash);
}
const title = (period, anchor) => rangeTitle(periodRange(period, anchor));
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const heading = page => page.locator('#history-range-title');
const dayRecords = page => page.locator('.history-day-panel .history-record');
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
async function columns(page) {
  const main = await page.locator('.history-main').boundingBox();
  const side = await page.locator('.history-side').boundingBox();
  return { main, side };
}
async function tabTo(page, selector, max) {
  const reached = () => page.evaluate(value => document.activeElement?.matches(value), selector);
  for (let step = 0; step < max && !(await reached()); step++) await page.keyboard.press('Tab');
  expect(await reached()).toBe(true);
}
// The page's own beforeunload listener: true when it asks before the tab closes or reloads.
const asksBeforeUnload = page =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test('month, week and day views keep the chosen day, and a record opened from the calendar goes back to it (1440px)', async ({
  page,
}) => {
  const { uid, today, lastWeekDay, lastMonthDay } = await setupStudent();
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, uid);
  await openCalendar(page);
  const next = page.locator('#history-next');
  const back = page.locator('.back-link');

  // This month: today chosen, only past days are buttons, no step into the future.
  await expect(page.locator('#history-period-month')).toHaveAttribute('aria-pressed', 'true');
  await expect(heading(page)).toHaveText(title('month', today));
  const todayCell = page.locator('#history-day-' + today);
  await expect(todayCell).toHaveAttribute('aria-current', 'date');
  await expect(todayCell).toHaveAttribute('aria-pressed', 'true');
  await expect(todayCell).toHaveClass(/has-records/);
  await expect(page.locator('.history-grid button.history-day')).toHaveCount(
    Number(today.slice(8, 10)),
  );
  await expect(page.locator('#history-day-title')).toContainText(dayLabel(today));
  await expect(dayRecords(page)).toHaveCount(1);
  await expect(dayRecords(page).first()).toContainText('오늘의 가상 하늘');
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  // aria-disabled keeps the button focusable; Playwright waits for an enabled element, so the
  // click is forced to check that pressing it changes nothing.
  await next.click({ force: true });
  await expect(heading(page)).toHaveText(title('month', today));
  await fits(page);
  // 1081px and wider: calendar and day (left), counts and the note (right).
  const wide = await columns(page);
  expect(wide.side.x).toBeGreaterThanOrEqual(wide.main.x + wide.main.width - 1);

  // Last month: nothing chosen until a day is picked.
  const lastMonth = shiftAnchor('month', today, -1);
  await page.locator('#history-prev').click();
  await expect(heading(page)).toHaveText(title('month', lastMonth));
  await expect(next).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#history-day-title')).toHaveText('날짜를 골라 보세요');
  await expect(page.locator('.history-grid .history-day.is-future')).toHaveCount(0);
  const monthCell = page.locator('#history-day-' + lastMonthDay);
  await expect(monthCell).toHaveClass(/has-records/);
  await monthCell.click();
  await expect(monthCell).toHaveAttribute('aria-pressed', 'true');
  await expect(dayRecords(page)).toHaveCount(1);
  await expect(dayRecords(page).first()).toContainText('지난달의 가상 바다');
  await expect(page.locator('.history-insights')).toContainText('복잡해요');
  await expect(page.locator('.history-compare')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/늘었|줄었|좋아졌|나빠졌/);

  // A record opened from the calendar goes back to the same month and day.
  await dayRecords(page).first().click();
  await expect(page).toHaveURL(/#\/student\/record\/h-month$/);
  await expect(page.locator('main h1')).toHaveText('지난달의 가상 바다');
  await expect(back).toHaveText('마음 달력');
  await expect(back).toHaveAttribute('href', '#/student/history');
  await back.click();
  await expect(heading(page)).toHaveText(title('month', lastMonth));
  await expect(monthCell).toHaveAttribute('aria-pressed', 'true');
  await expect(dayRecords(page).first()).toContainText('지난달의 가상 바다');

  // Week view: this week cannot step forward; last week's day lists its two records newest first.
  await page.locator('#history-today').click();
  await expect(heading(page)).toHaveText(title('month', today));
  await page.locator('#history-period-week').click();
  await expect(page.locator('#history-period-week')).toHaveAttribute('aria-pressed', 'true');
  await expect(heading(page)).toHaveText(title('week', today));
  await expect(page.locator('.history-grid--week .history-cell')).toHaveCount(7);
  await expect(page.locator('.history-grid--week button.history-day')).toHaveCount(
    daysBetween(weekStart(today), today) + 1,
  );
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  const lastWeek = shiftAnchor('week', today, -1);
  await page.locator('#history-prev').click();
  await expect(heading(page)).toHaveText(title('week', lastWeek));
  const weekCell = page.locator('#history-day-' + lastWeekDay);
  await weekCell.click();
  await expect(weekCell).toHaveAttribute('aria-pressed', 'true');
  await expect(dayRecords(page)).toHaveCount(2);
  await expect(dayRecords(page).nth(0)).toContainText('지난주 두 번째 가상 산책');
  await expect(dayRecords(page).nth(1)).toContainText('지난주 첫 번째 가상 산책');

  // The browser's back button returns to the same week and day as well.
  await dayRecords(page).nth(0).click();
  await expect(page.locator('main h1')).toHaveText('지난주 두 번째 가상 산책');
  await expect(back).toHaveText('마음 달력');
  await page.goBack();
  await expect(page).toHaveURL(/#\/student\/history$/);
  await expect(heading(page)).toHaveText(title('week', lastWeek));
  await expect(weekCell).toHaveAttribute('aria-pressed', 'true');

  // 공유·제출 관리 of the same record keeps the calendar as its way back.
  await dayRecords(page).nth(0).click();
  await expect(page).toHaveURL(/#\/student\/record\/h-week-late$/);
  await goHash(page, '#/student/sharing/h-week-late');
  await expect(page.locator('#sharing-form')).toBeVisible();
  await goHash(page, '#/student/record/h-week-late');
  await expect(page.locator('main h1')).toHaveText('지난주 두 번째 가상 산책');
  await expect(back).toHaveText('마음 달력');
  await back.click();
  await expect(heading(page)).toHaveText(title('week', lastWeek));
  await expect(weekCell).toHaveAttribute('aria-pressed', 'true');

  // A record opened after the record list goes back to 나의 기록.
  await page.locator('.record-view-link[href="#/student/records"]').click();
  await expect(page.locator('main h1')).toContainText('나의 마음 기록');
  await goHash(page, '#/student/record/h-week-late');
  await expect(page.locator('main h1')).toHaveText('지난주 두 번째 가상 산책');
  await expect(back).toHaveText('나의 기록');
  await expect(back).toHaveAttribute('href', '#/student/records');

  // Day view starts on the chosen day, has no grid and no 마음 돌아보기, and stops at today.
  await openCalendar(page);
  await expect(heading(page)).toHaveText(title('week', lastWeek));
  await page.locator('#history-period-day').click();
  await expect(page.locator('#history-period-day')).toHaveAttribute('aria-pressed', 'true');
  await expect(heading(page)).toHaveText(title('day', lastWeekDay));
  await expect(page.locator('.history-grid')).toHaveCount(0);
  await expect(page.locator('.history-reflection')).toHaveCount(0);
  await expect(dayRecords(page)).toHaveCount(2);
  await next.click();
  await expect(heading(page)).toHaveText(title('day', addDays(lastWeekDay, 1)));
  await page.locator('#history-today').click();
  await expect(heading(page)).toHaveText(title('day', today));
  await expect(dayRecords(page)).toHaveCount(1);
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  // aria-disabled keeps the button focusable; Playwright waits for an enabled element, so the
  // click is forced to check that pressing it changes nothing.
  await next.click({ force: true });
  await expect(heading(page)).toHaveText(title('day', today));
  await fits(page);
});

test('keyboard only at 360px: view buttons, steps, a day cell and its record stay in sight', async ({
  page,
}) => {
  const { uid, today, lastWeekDay } = await setupStudent();
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, uid);
  await addAdminBadge(page);
  await openCalendar(page);
  await fits(page);
  // Phones: one column, and a date cell stays large enough to touch.
  const narrow = await columns(page);
  expect(narrow.side.y).toBeGreaterThanOrEqual(narrow.main.y + narrow.main.height - 1);
  const cell = await page.locator('#history-day-' + today).boundingBox();
  expect(cell.width).toBeGreaterThanOrEqual(36);
  expect(cell.height).toBeGreaterThanOrEqual(44);

  const week = page.locator('#history-period-week');
  const prev = page.locator('#history-prev');
  const next = page.locator('#history-next');
  const todayButton = page.locator('#history-today');
  await page.locator('#history-period-day').focus();
  await page.keyboard.press('Tab');
  await expect(week).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(week).toHaveAttribute('aria-pressed', 'true');
  await expect(week).toBeFocused();
  await expect(heading(page)).toHaveText(title('week', today));
  await page.keyboard.press('Tab');
  await expect(page.locator('#history-period-month')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(prev).toBeFocused();
  await page.keyboard.press('Enter');
  const lastWeek = shiftAnchor('week', today, -1);
  await expect(heading(page)).toHaveText(title('week', lastWeek));
  await expect(prev).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(todayButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#history-day-' + addDays(weekStart(today), -7))).toBeFocused();
  await tabTo(page, '#history-day-' + lastWeekDay, 7);
  await page.keyboard.press('Space');
  const dayCell = page.locator('#history-day-' + lastWeekDay);
  await expect(dayCell).toHaveAttribute('aria-pressed', 'true');
  await expect(dayCell).toBeFocused();
  await expect(dayRecords(page)).toHaveCount(2);
  // The next stop after the week is the chosen day's first record, in sight above the tab bar.
  await tabTo(page, '.history-record', 6);
  await expectVisibleAdminFocus(page, '.history-record[data-history-record="h-week-late"]');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/student\/record\/h-week-late$/);
  const back = page.locator('.back-link');
  await expect(back).toHaveText('마음 달력');
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText(title('week', lastWeek));
  await expect(dayCell).toHaveAttribute('aria-pressed', 'true');

  // Back to this week; the blocked next step keeps the focus and changes nothing.
  await todayButton.focus();
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText(title('week', today));
  await page.keyboard.press('Shift+Tab');
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText(title('week', today));
  await expect(next).toBeFocused();
  await fits(page);
});

test('마음 돌아보기 is saved, survives a reload, is edited and deleted, and never shows in another account', async ({
  page,
}) => {
  const { uid, rooms, today } = await setupStudent();
  const monthId = 'month_' + monthOf(today),
    weekId = 'week_' + weekStart(today);
  const first = '이번 달에는 하늘색을 자주 골랐어요.',
    second = '이번 달에는 하늘색과 초록색을 함께 골랐어요.',
    weekly = '이번 주에는 천천히 쉬는 시간이 좋았어요.';
  await page.setViewportSize({ width: 768, height: 900 });
  await login(page, uid);
  await openCalendar(page);
  const form = page.locator('#history-reflection-form');
  const text = page.locator('#history-reflection-text');
  const saved = page.locator('#history-reflection-saved');
  const submit = form.locator('button[type="submit"]');
  const toast = page.locator('#toast');
  await expect(page.locator('#history-reflection-title')).toHaveText('이번 달 마음 돌아보기');
  await expect(page.locator('.history-reflection .history-private')).toContainText(
    '공유나 제출에는 들어가지 않아요.',
  );
  await expect(form).toHaveAttribute('data-period-id', monthId);
  await expect(text).toBeEnabled();
  await expect(text).toHaveValue('');
  await text.fill(first);
  await expect(page.locator('#history-reflection-count')).toHaveText(String(first.length));
  await submit.click();
  await expect(saved).toBeFocused();
  await expect(saved).toContainText(first);
  await expect(toast).toContainText('마음 돌아보기를 저장했어요.');
  await expect.poll(async () => (await note(uid, monthId).get()).data()?.text).toBe(first);
  const stored = (await note(uid, monthId).get()).data();
  expect(Object.keys(stored).sort()).toEqual([
    'authorUid',
    'createdAt',
    'period',
    'periodKey',
    'text',
    'updatedAt',
  ]);
  expect(stored).toMatchObject({ authorUid: uid, period: 'month', periodKey: monthOf(today) });
  expect(stored.createdAt).toBeInstanceOf(Timestamp);
  expect(stored.updatedAt).toBeInstanceOf(Timestamp);
  // Nothing of the note rides on the student's records or any class copy.
  for (const doc of (await db.collection('privateRecords/' + uid + '/records').get()).docs)
    expect(JSON.stringify(doc.data())).not.toContain(first);
  expect(
    (await db.collection('classes/' + rooms[0].id + '/sharedRecords').get()).docs.filter(
      doc => doc.data().authorUid === uid,
    ),
  ).toEqual([]);

  // A reload reads the note again from the server.
  await page.reload();
  await expect(page.locator('main h1')).toHaveText('마음 달력');
  await expect(saved).toContainText(first);
  await expect(saved).toContainText('저장했어요');

  // 고치기 then 취소 keeps the saved note; 고치기 then save replaces it and keeps createdAt.
  const edit = page.locator('#history-reflection-edit');
  await edit.click();
  await expect(text).toBeFocused();
  await expect(text).toHaveValue(first);
  await page.locator('#history-reflection-cancel').click();
  await expect(edit).toBeFocused();
  await expect(text).toHaveCount(0);
  await expect(saved).toContainText(first);
  await edit.click();
  await text.fill(second);
  await submit.click();
  await expect(saved).toContainText(second);
  await expect.poll(async () => (await note(uid, monthId).get()).data()?.text).toBe(second);
  const edited = (await note(uid, monthId).get()).data();
  expect(edited.createdAt.isEqual(stored.createdAt)).toBe(true);
  expect(edited.updatedAt.toMillis()).toBeGreaterThanOrEqual(stored.updatedAt.toMillis());

  // The week has its own note; an empty one is refused before anything is written.
  await page.locator('#history-period-week').click();
  await expect(page.locator('#history-reflection-title')).toHaveText('이번 주 마음 돌아보기');
  await expect(form).toHaveAttribute('data-period-id', weekId);
  await expect(text).toBeEnabled();
  await expect(text).toHaveValue('');
  await submit.click();
  await expect(page.locator('#history-reflection-error')).toHaveText(
    '돌아보기를 한 글자 이상 적어 주세요.',
  );
  await expect(text).toBeFocused();
  expect((await note(uid, weekId).get()).exists).toBe(false);
  await text.fill(weekly);
  await submit.click();
  await expect(saved).toContainText(weekly);
  await expect
    .poll(async () => (await note(uid, weekId).get()).data())
    .toMatchObject({ authorUid: uid, period: 'week', periodKey: weekStart(today), text: weekly });
  await page.locator('#history-period-day').click();
  await expect(page.locator('.history-reflection')).toHaveCount(0);

  // Deleting asks first; 취소 keeps it, 지우기 removes the document.
  await page.locator('#history-period-month').click();
  await expect(saved).toContainText(second);
  const remove = page.locator('#history-reflection-delete');
  await remove.click();
  const confirm = page.locator('#history-reflection-delete-confirm');
  await expect(confirm).toBeFocused();
  await page.locator('#history-reflection-delete-cancel').click();
  await expect(remove).toBeFocused();
  expect((await note(uid, monthId).get()).exists).toBe(true);
  await remove.click();
  await confirm.click();
  await expect(text).toBeFocused();
  await expect(text).toHaveValue('');
  await expect(toast).toContainText('마음 돌아보기를 지웠어요.');
  await expect.poll(async () => (await note(uid, monthId).get()).exists).toBe(false);
  await fits(page);

  // Logging out with a draft forgets it; another student in the same tab sees nothing of it,
  // nothing of the saved week note and none of the first student's records.
  await text.fill('로그아웃 전에 쓰던 가상 초안');
  await logout(page);
  const other = await createStudent('다른 가상 학생', rooms);
  await login(page, other);
  await openCalendar(page);
  await expect(page.locator('#history-day-' + today)).toHaveClass(/is-empty/);
  await expect(dayRecords(page)).toHaveCount(0);
  await expect(text).toBeEnabled();
  await expect(text).toHaveValue('');
  await expect(saved).toHaveCount(0);
  await page.locator('#history-period-week').click();
  await expect(form).toHaveAttribute('data-period-id', weekId);
  await expect(text).toHaveValue('');
  await expect(saved).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(weekly);
  expect((await note(uid, weekId).get()).data().text).toBe(weekly);
  expect((await db.collection('studentReflections/' + other + '/periods').get()).empty).toBe(true);
});

test('an unsaved 마음 돌아보기 asks before leaving the calendar, while moving between periods does not', async ({
  page,
}) => {
  const { uid, rooms, today } = await setupStudent({ classes: 2 });
  const kept = '전에 저장한 가상 돌아보기예요.',
    draft = '아직 저장하지 않은 가상 초안이에요.';
  const monthId = await seedNote(uid, today, kept);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, uid);
  await openCalendar(page);
  const text = page.locator('#history-reflection-text');
  const saved = page.locator('#history-reflection-saved');
  const dialog = page.locator('#history-leave-dialog');
  const stay = dialog.locator('[data-action="history-leave-stay"]');
  await expect(saved).toContainText(kept);
  expect(await asksBeforeUnload(page)).toBe(false);
  await page.locator('#history-reflection-edit').click();
  await expect(text).toHaveValue(kept);
  await text.fill(draft);

  // Moving to another month and back asks nothing and keeps the draft in the tab.
  await page.locator('#history-prev').click();
  await expect(heading(page)).toHaveText(title('month', shiftAnchor('month', today, -1)));
  await expect(dialog).toHaveCount(0);
  await page.locator('#history-today').click();
  await expect(heading(page)).toHaveText(title('month', today));
  await expect(text).toHaveValue(draft);
  expect(await asksBeforeUnload(page)).toBe(true);

  // A class change would start a new session store: it is refused while the draft exists.
  const selector = page.locator('#class-selector');
  const current = await selector.inputValue();
  await selector.selectOption(rooms.map(room => room.id).find(id => id !== current));
  await expect(selector).toHaveValue(current);
  await expect(page.locator('#toast')).toContainText(
    '쓰고 있는 마음 돌아보기가 있어요. 저장하거나 정리한 뒤 학급을 바꿔 주세요.',
  );
  await expect(text).toHaveValue(draft);

  // The menu: the question opens with 계속 쓰기 first and focused; Escape returns to the text.
  await page.locator('.main-nav a[href="#/student/home"]').click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/#\/student\/history$/);
  await expect(dialog.locator('.dialog-actions button').first()).toHaveText('계속 쓰기');
  await expect(stay).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue(draft);

  // The 기록 목록 view switch and 계속 쓰기.
  await page.locator('.record-view-link[href="#/student/records"]').click();
  await expect(dialog).toBeVisible();
  await stay.click();
  await expect(dialog).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue(draft);

  // A record link of the chosen day, answered with Enter on the focused 계속 쓰기.
  await expect(dayRecords(page)).toHaveCount(1);
  await dayRecords(page).first().click();
  await expect(dialog).toBeVisible();
  await expect(stay).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/student\/history$/);
  await expect(text).toHaveValue(draft);

  // The browser's back button: 저장하지 않고 나가기 goes where the student was going.
  await page.goBack();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/#\/student\/history$/);
  await dialog.locator('[data-action="history-leave-discard"]').click();
  await expect(page).toHaveURL(/#\/student\/records$/);
  await expect(page.locator('main h1')).toContainText('나의 마음 기록');
  expect(await asksBeforeUnload(page)).toBe(false);

  // Coming back: the draft is gone and the saved note is unchanged.
  await page.locator('.record-view-link[href="#/student/history"]').click();
  await expect(saved).toContainText(kept);
  await expect(text).toHaveCount(0);
  expect((await note(uid, monthId).get()).data().text).toBe(kept);

  // An editor opened but not changed asks nothing.
  await page.locator('#history-reflection-edit').click();
  await expect(text).toHaveValue(kept);
  await page.locator('.main-nav a[href="#/student/home"]').click();
  await expect(page).toHaveURL(/#\/student\/home$/);
  await expect(dialog).toHaveCount(0);
  expect((await note(uid, monthId).get()).data().text).toBe(kept);
});

test('without record-saving consent a saved note is read-only but can be deleted, and consenting unlocks writing (360px)', async ({
  page,
}) => {
  const { uid, today } = await setupStudent({ choices: { service: false } });
  const kept = '동의를 거두기 전에 저장한 가상 돌아보기예요.';
  const monthId = await seedNote(uid, today, kept);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, uid);
  // Wait for the stored choice to load before looking at the locked note.
  await goHash(page, '#/student/settings');
  const service = page.locator('#ai-consent-service');
  await expect(service).toBeEnabled();
  await expect(service).not.toBeChecked();
  await openCalendar(page);
  const text = page.locator('#history-reflection-text');
  const saved = page.locator('#history-reflection-saved');
  await expect(saved).toContainText(kept);
  await expect(page.locator('#history-reflection-edit')).toHaveCount(0);
  await expect(page.locator('.history-reflection a[href="#/student/settings"]')).toBeVisible();
  await page.locator('#history-reflection-delete').click();
  await page.locator('#history-reflection-delete-confirm').click();
  await expect.poll(async () => (await note(uid, monthId).get()).exists).toBe(false);
  await expect(text).toBeDisabled();
  await expect(page.locator('#history-reflection-form button[type="submit"]')).toBeDisabled();
  await page.locator('#history-period-week').click();
  await expect(text).toBeDisabled();
  await fits(page);

  await goHash(page, '#/student/settings');
  await expect(service).toBeEnabled();
  await service.press('Space');
  await expect(service).toBeChecked();
  await expect(service).toBeEnabled();
  await openCalendar(page);
  await expect(text).toBeEnabled();
  await text.fill('동의한 뒤에 쓴 가상 돌아보기예요.');
  await page.locator('#history-reflection-form button[type="submit"]').click();
  await expect(saved).toContainText('동의한 뒤에 쓴 가상 돌아보기예요.');
  await expect
    .poll(async () => (await note(uid, 'week_' + weekStart(today)).get()).data()?.text)
    .toBe('동의한 뒤에 쓴 가상 돌아보기예요.');
});
