// Stage 8 student help requests against the synthetic loopback emulators
// (docs/HELP_REQUESTS_20261220.md). HELP_REQUESTS_ENABLED and the browser switch turn on by
// themselves in the demo emulator test run. Every account, class and request here is synthetic and
// removed after each test. Only statuses, counts and keys are checked; nothing is logged.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';
import {
  HELP_STAFF_STATUS,
  HELP_STUDENT_STATUS,
  HELP_TYPE_LABELS,
  presetLabel,
} from '../../src/help-request-policy.js';
import { composeKorean } from './helpers/korean-ime.js';
import { expectVisibleAdminFocus } from './helpers/admin-action-focus.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/help-requests';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'help-requests-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
test.afterAll(async () => deleteApp(app));

const email = uid => uid + '@example.test';
// What the server may store for one request: the student's choice and words, routing and status.
// In the order Array.prototype.sort() gives (compared with Object.keys(row).sort()).
const STORED_KEYS = [
  'classId',
  'counselor',
  'createdAt',
  'history',
  'homeroom',
  'id',
  'message',
  'notes',
  'presets',
  'reviewAfter',
  'staffNotes',
  'stateKey',
  'status',
  'studentUid',
  'type',
  'updatedAt',
  'version',
];
// An access log says who, when, which action and how many. No student, class or content.
const LOG_KEYS = ['action', 'actorUid', 'at', 'classId', 'count', 'duty', 'id', 'targetUid'];
const NO_HOMEROOM =
  '담임 선생님이 아직 앱에 연결되어 있지 않아요. 선생님께 직접 말하거나 상담 선생님 요청을 골라 주세요.';
const NO_COUNSELOR = '상담 선생님이 아직 앱에 지정되지 않았어요. 담임 선생님께 직접 말해 주세요.';
const NO_RECIPIENT = '요청을 받을 선생님이 아직 앱에 지정되지 않았어요.';
const TIMING =
  '선생님이 언제 확인할지는 정해져 있지 않아요. 밤이나 주말·휴일에는 늦게 볼 수 있어요.';
const NOT_DELIVERED = '보내지 못했어요. 선생님께 전달되지 않았어요.';

let created = null;
// One synthetic school slice per test: a class (with or without its homeroom teacher), a student
// with roster number 20312, and optionally a counselor and a subject teacher of that class.
async function setup({ homeroom = true, counselor = true, subject = true } = {}) {
  const tag = randomUUID().slice(0, 8);
  const prefix = 'help-' + tag;
  const ids = {
    tag,
    classId: prefix + '-class',
    className: '가상 도움반 ' + tag,
    student: prefix + '-student',
    studentName: '가상 학생 ' + tag,
    homeroom: homeroom ? prefix + '-homeroom' : '',
    homeroomName: '가상 담임 ' + tag,
    counselor: counselor ? prefix + '-counselor' : '',
    counselorName: '가상 상담 ' + tag,
    subject: subject ? prefix + '-subject' : '',
    subjectName: '가상 교과 ' + tag,
  };
  const teachers = [
    [ids.homeroom, ids.homeroomName],
    [ids.counselor, ids.counselorName],
    [ids.subject, ids.subjectName],
  ].filter(([uid]) => uid);
  created = {
    students: [ids.student],
    teachers: teachers.map(([uid]) => uid),
    classIds: [ids.classId],
  };
  for (const [uid, displayName, role] of [
    [ids.student, ids.studentName, 'student'],
    ...teachers.map(([uid, name]) => [uid, name, 'teacher']),
  ]) {
    await auth.createUser({
      uid,
      email: email(uid),
      displayName,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(uid, { role });
  }
  const now = Timestamp.now();
  const year = schoolYearOf();
  const batch = db.batch();
  batch.set(db.doc('classes/' + ids.classId), {
    name: ids.className,
    grade: 11,
    section: '3',
    year,
    status: 'active',
    version: 1,
    consentEpoch: 0,
    createdAt: now,
    updatedAt: now,
  });
  const join = (uid, role, displayName) => {
    batch.set(db.doc('classes/' + ids.classId + '/members/' + uid), {
      role,
      status: 'active',
      displayName,
      createdAt: now,
      updatedAt: now,
    });
    batch.set(db.doc('users/' + uid + '/enrollments/' + ids.classId), {
      classId: ids.classId,
      className: ids.className,
      role,
      status: 'active',
    });
  };
  batch.set(db.doc('users/' + ids.student), { displayName: ids.studentName });
  join(ids.student, 'student', ids.studentName);
  batch.set(db.doc('studentConsents/' + ids.student), studentConsentFixture());
  batch.set(db.doc('schoolRoster/' + ids.student), {
    uid: ids.student,
    role: 'student',
    name: ids.studentName,
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    source: 'approval',
    updatedAt: Date.now(),
    updatedBy: 'help-requests-e2e',
  });
  for (const [uid, name] of teachers) {
    batch.set(db.doc('users/' + uid), { displayName: name });
    batch.set(db.doc('schoolRoster/' + uid), {
      uid,
      role: 'teacher',
      name,
      source: 'approval',
      updatedAt: Date.now(),
      updatedBy: 'help-requests-e2e',
    });
  }
  if (ids.homeroom) join(ids.homeroom, 'teacher', ids.homeroomName);
  const duty = (uid, extra) =>
    batch.set(db.doc('staffAssignments/' + uid), {
      uid,
      subjects: [],
      subjectClassIds: [],
      counselor: false,
      tempAdmin: null,
      version: 1,
      updatedAt: Date.now(),
      updatedBy: 'help-requests-e2e',
      ...extra,
    });
  if (ids.counselor) duty(ids.counselor, { counselor: true });
  // A subject teacher of the same class: the duty alone receives no help request.
  if (ids.subject)
    duty(ids.subject, {
      subjects: [{ subject: '가상 과목', classIds: [ids.classId] }],
      subjectClassIds: [ids.classId],
    });
  await batch.commit();
  return ids;
}
test.afterEach(async () => {
  if (!created) return;
  const { students, teachers, classIds } = created;
  created = null;
  const batch = db.batch();
  for (const uid of students) {
    const rows = await db.collection('helpRequests').where('studentUid', '==', uid).get();
    for (const doc of rows.docs) batch.delete(doc.ref);
    batch.delete(db.doc('helpRequestIndex/' + uid));
    batch.delete(db.doc('studentConsents/' + uid));
  }
  for (const uid of teachers) {
    const logs = await db.collection('staffAccessLogs').where('actorUid', '==', uid).get();
    for (const doc of logs.docs) batch.delete(doc.ref);
    batch.delete(db.doc('staffAssignments/' + uid));
  }
  for (const uid of [...students, ...teachers]) batch.delete(db.doc('schoolRoster/' + uid));
  await batch.commit();
  for (const uid of [...students, ...teachers]) await db.recursiveDelete(db.doc('users/' + uid));
  for (const id of classIds) await db.recursiveDelete(db.doc('classes/' + id));
  await Promise.all([...students, ...teachers].map(uid => auth.deleteUser(uid)));
});

async function login(page, uid, width, role) {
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
  await expect(page.locator('.account-role')).toHaveText(role === 'student' ? '학생' : '교사');
  if (role === 'student') await expect(page.locator('.activity-home')).toBeVisible();
}
const helpResponse = (page, action) =>
  page.waitForResponse(
    response =>
      response.url() === origin + endpoint && response.request().postDataJSON()?.action === action,
  );
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// The student reaches 도움 요청하기 from the help contacts on the home page.
async function openStudentHelp(page, { keyboard = false } = {}) {
  const entry = page.locator('.help-contacts .help-request-entry');
  await expect(entry).toHaveAttribute('href', '#/student/help');
  await expect(entry).toContainText('선생님께 도움 요청하기');
  const loaded = helpResponse(page, 'mine');
  if (keyboard) {
    await entry.focus();
    await page.keyboard.press('Enter');
  } else await entry.click();
  expect((await loaded).status()).toBe(200);
  const help = page.locator('#help-request');
  await expect(help).toBeVisible();
  await expect(help.locator('#help-sent-title')).toHaveText('보낸 요청');
  return help;
}
async function reloadStudent(page) {
  const control = page.locator('.help-sent [data-help-action="reload"]');
  await expect(control).toBeEnabled();
  const loaded = helpResponse(page, 'mine');
  await control.press('Enter');
  expect((await loaded).status()).toBe(200);
  await expect(control).toBeEnabled();
}
async function openInbox(page) {
  const link = page.locator('.main-nav a[href="#/teacher/alerts"]');
  await expect(link).toContainText('도움 요청');
  const loaded = helpResponse(page, 'inbox');
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
  expect((await loaded).status()).toBe(200);
  const inbox = page.locator('#help-inbox');
  await expect(inbox).toContainText('마지막으로 불러온 때');
  await expect(inbox).toContainText('앱 밖으로 알림을 보내지 않아요');
  return inbox;
}
async function reloadInbox(page) {
  const control = page.locator('#help-inbox [data-help-action="staff-reload"]');
  await expect(control).toBeEnabled();
  const loaded = helpResponse(page, 'inbox');
  await control.press('Enter');
  expect((await loaded).status()).toBe(200);
  await expect(control).toBeEnabled();
}
// The staff cards of one student, optionally of one kind of help.
const staffCards = (page, name, type) => {
  const cards = page
    .locator('#help-inbox .help-card')
    .filter({ has: page.locator('h3', { hasText: name }) });
  return type ? cards.filter({ has: page.locator('.help-type-chip--' + type) }) : cards;
};
const studentCard = (page, type) =>
  page
    .locator('#help-request .help-cards > .help-card')
    .filter({ has: page.locator('.help-card-type', { hasText: HELP_TYPE_LABELS[type] }) });
const requestsOf = async uid =>
  (await db.collection('helpRequests').where('studentUid', '==', uid).get()).docs.map(doc =>
    doc.data(),
  );
async function expectEmergencyNumbers(scope) {
  await expect(scope).toBeVisible();
  for (const tel of ['112', '119', '1388', '109'])
    await expect(scope.locator('a[href="tel:' + tel + '"]')).toHaveCount(1);
  await expect(scope).toContainText(
    '이 앱은 바로 답하지 못할 수 있어요. 급하면 지금 전화해 주세요.',
  );
}
// Status and data-shape only. The emulator token stays in the browser tab.
async function api(page, body) {
  return page.evaluate(
    async ({ body, endpoint }) => {
      const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return {
        status: res.status,
        code: typeof data.code === 'string' ? data.code : null,
        count: Array.isArray(data.requests) ? data.requests.length : null,
        created: data.request?.status ?? null,
        homeroom: data.duties ? (data.duties.homeroom || []).length : null,
        counselor: data.duties ? data.duties.counselor === true : null,
      };
    },
    { body, endpoint },
  );
}

test('a homeroom request sent by keyboard moves through every step and the student only reads honest statuses', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  const ids = await setup({ subject: false });
  const homeroom = await browser.newPage();
  const counselor = await browser.newPage();
  try {
    // Student, 360px, keyboard only: home help contacts → one choice → a phrase and a few words.
    await login(page, ids.student, 360, 'student');
    const help = await openStudentHelp(page, { keyboard: true });
    await expect(help).toContainText('아직 보낸 요청이 없어요.');
    await expect(page.locator('[data-help-action="send"]')).toHaveCount(0);
    await page.locator('#help-type-homeroom').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#help-type-homeroom')).toBeChecked();
    await expect(page.locator('#help-type-homeroom')).toBeFocused();
    // Not urgent: no emergency block before sending, the scope line and the receiver instead.
    await expect(page.locator('#help-emergency')).toHaveCount(0);
    await expect(help).toContainText(
      '내가 쓴 내용만 전달돼요. 마음 기록, AI 대화, 사진, 색, 감정은 함께 보내지 않아요.',
    );
    await expect(help.locator('.help-receiver')).toContainText('담임 선생님');
    await page.locator('#help-preset-meet').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#help-preset-meet')).toBeChecked();
    const message = '선생님과 직접 이야기하고 싶어요';
    await composeKorean(page, page.locator('#help-message'), message);
    await expect(page.locator('#help-message-count')).toHaveText(message.length + ' / 500');
    const sent = page.waitForRequest(
      request => request.url() === origin + endpoint && request.postDataJSON()?.action === 'create',
    );
    const reply = helpResponse(page, 'create');
    await page.locator('[data-help-action="send"]').focus();
    await page.keyboard.press('Enter');
    // Only the chosen kind, phrase and words leave the browser.
    expect((await sent).postDataJSON()).toEqual({
      action: 'create',
      type: 'homeroom',
      message,
      presets: ['meet'],
    });
    expect((await reply).status()).toBe(200);
    const result = page.locator('#help-result');
    await expect(result).toContainText('보냈어요. 선생님이 아직 확인하지 않았어요.');
    await expect(result).toContainText(TIMING);
    await expect(result.locator('#help-result-emergency')).toHaveCount(0);
    await expectVisibleAdminFocus(page, '#help-result');
    await expect(help).not.toContainText('전달 완료');
    await fits(page);

    const rows = await requestsOf(ids.student);
    expect(rows).toHaveLength(1);
    const [stored] = rows;
    const id = stored.id;
    expect(Object.keys(stored).sort()).toEqual(STORED_KEYS);
    expect(stored).toMatchObject({
      type: 'homeroom',
      classId: ids.classId,
      homeroom: true,
      counselor: false,
      message,
      presets: ['meet'],
      status: 'open',
      stateKey: 'open',
      notes: [],
      staffNotes: [],
    });
    const card = page.locator('#help-card-' + id);
    await expect(card.locator('.help-card-head .help-chip')).toHaveText(HELP_STUDENT_STATUS.open);
    await expect(card).toContainText(message);
    await expect(card).toContainText(presetLabel('meet'));

    // The counselor does not receive a homeroom request before it is referred.
    await login(counselor, ids.counselor, 768, 'teacher');
    await openInbox(counselor);
    await expect(staffCards(counselor, ids.studentName)).toHaveCount(0);

    // Homeroom teacher, 1440px: the new request with the student's roster name and number.
    await login(homeroom, ids.homeroom, 1440, 'teacher');
    const inbox = await openInbox(homeroom);
    await expect(inbox).toContainText('받는 요청: 담임 ');
    const staff = homeroom.locator('#help-card-' + id);
    await expect(staffCards(homeroom, ids.studentName)).toHaveCount(1);
    await expect(staff.locator('h3')).toContainText('2학년 3반 12번');
    await expect(staff).toContainText(ids.className);
    await expect(staff).toContainText('담임으로 받음');
    await expect(staff).toContainText(message);
    await expect(staff).toContainText(presetLabel('meet'));
    await expect(staff).toHaveClass(/is-new/);
    await expect(staff.locator('.help-card-head .help-chip').first()).toHaveText(
      HELP_STAFF_STATUS.open,
    );
    await fits(homeroom);
    const chip = staff.locator('.help-card-head .help-chip').first();
    const status = value =>
      staff.locator('[data-help-action="status"][data-status="' + value + '"]');
    // Student chip after a reload: never more than the server status says.
    const studentSees = async value => {
      await reloadStudent(page);
      await expect(card.locator('.help-card-head .help-chip')).toHaveText(
        HELP_STUDENT_STATUS[value],
      );
      await expect(help).not.toContainText('전달 완료');
    };

    // 확인했어요: one press, the card keeps focus and stays in sight.
    let updated = helpResponse(homeroom, 'update');
    await status('acknowledged').press('Enter');
    expect((await updated).status()).toBe(200);
    await expect(chip).toHaveText(HELP_STAFF_STATUS.acknowledged);
    await expect(staff).toContainText('‘확인함’(으)로 바꿨어요.');
    await expectVisibleAdminFocus(homeroom, '#help-card-' + id);
    await studentSees('acknowledged');

    // 상담 시작: one press.
    updated = helpResponse(homeroom, 'update');
    await status('in_progress').press('Enter');
    expect((await updated).status()).toBe(200);
    await expect(chip).toHaveText(HELP_STAFF_STATUS.in_progress);
    await studentSees('in_progress');
    await reloadInbox(counselor);
    await expect(staffCards(counselor, ids.studentName)).toHaveCount(0);

    // 상담 선생님께 연결: asks first and says the counselors will see it; the memo is optional.
    await status('referred').press('Enter');
    const confirm = homeroom.locator('#help-confirm-' + id);
    await expect(confirm).toBeFocused();
    await expect(confirm).toContainText('상담 선생님께 연결할까요?');
    await expect(confirm).toContainText(
      '상담 업무를 맡은 선생님들도 이 요청과 학생이 쓴 내용을 보게 돼요.',
    );
    const referralNote = '가상 연계 메모 ' + ids.tag;
    await homeroom.locator('#help-staff-note-' + id).fill(referralNote);
    updated = helpResponse(homeroom, 'update');
    await confirm.locator('[data-help-action="status-confirm"]').press('Enter');
    expect((await updated).status()).toBe(200);
    await expect(confirm).toHaveCount(0);
    await expect(chip).toHaveText(HELP_STAFF_STATUS.referred);
    // A request already shared with the counselors cannot be referred again.
    await expect(status('referred')).toHaveCount(0);
    await studentSees('referred');

    // The counselor now receives it, through the counselor duty.
    await reloadInbox(counselor);
    const shared = staffCards(counselor, ids.studentName);
    await expect(shared).toHaveCount(1);
    await expect(shared).toContainText('상담으로 받음');
    await expect(shared.locator('.help-card-head .help-chip').first()).toHaveText(
      HELP_STAFF_STATUS.referred,
    );
    await fits(counselor);

    // 마무리하기: asks first, cannot be undone, and needs a note.
    await status('closed').press('Enter');
    await expect(confirm).toBeFocused();
    await expect(confirm).toContainText('마무리하면 되돌릴 수 없어요');
    await confirm.locator('[data-help-action="status-confirm"]').press('Enter');
    await expect(confirm.locator('[role="alert"]')).toHaveText('마무리 메모를 짧게 적어 주세요.');
    await expect(confirm).toBeFocused();
    expect((await db.doc('helpRequests/' + id).get()).data().status).toBe('referred');
    const closingNote = '가상 마무리 메모 ' + ids.tag;
    await homeroom.locator('#help-staff-note-' + id).fill(closingNote);
    updated = helpResponse(homeroom, 'update');
    await confirm.locator('[data-help-action="status-confirm"]').press('Enter');
    expect((await updated).status()).toBe(200);
    await expect(chip).toHaveText(HELP_STAFF_STATUS.closed);
    await expect(staff.locator('[data-help-action="status"]')).toHaveCount(0);
    await studentSees('closed');
    await expect(card).toHaveClass(/is-finished/);
    await expect(card.locator('[data-help-action]')).toHaveCount(0);
    // The student never sees staff notes or who handled the request.
    for (const hidden of [referralNote, closingNote, ids.homeroomName, ids.counselorName])
      await expect(help).not.toContainText(hidden);
    await fits(page);

    // The finished request moves to 마무리된 요청 with its history and notes for staff.
    const done = helpResponse(homeroom, 'inbox');
    await homeroom.locator('[data-help-action="staff-view"][data-view="done"]').press('Enter');
    expect((await done).status()).toBe(200);
    await expect(
      homeroom.locator('[data-help-action="staff-view"][data-view="done"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    const finished = homeroom.locator('#help-card-' + id);
    await expect(finished.locator('.help-card-head .help-chip').first()).toHaveText(
      HELP_STAFF_STATUS.closed,
    );
    await finished.locator('.help-history summary').press('Enter');
    const history = finished.locator('.help-history');
    await expect(history).toHaveJSProperty('open', true);
    for (const [from, to] of [
      ['open', 'acknowledged'],
      ['acknowledged', 'in_progress'],
      ['in_progress', 'referred'],
      ['referred', 'closed'],
    ])
      await expect(history).toContainText(HELP_STAFF_STATUS[from] + ' → ' + HELP_STAFF_STATUS[to]);
    await expect(history).toContainText(referralNote);
    await expect(history).toContainText(closingNote);
    await expect(history).toContainText(ids.homeroomName);
    await fits(homeroom);
    await reloadInbox(counselor);
    await expect(staffCards(counselor, ids.studentName)).toHaveCount(0);

    // Stored: four steps by the homeroom teacher, the open slot released, no content in the logs.
    const final = (await db.doc('helpRequests/' + id).get()).data();
    expect(Object.keys(final).sort()).toEqual(STORED_KEYS);
    expect(final).toMatchObject({
      status: 'closed',
      stateKey: 'done-' + kstDateKey().slice(0, 7),
      counselor: true,
    });
    expect(final.history.map(item => [item.from, item.to, item.actorUid])).toEqual([
      ['open', 'acknowledged', ids.homeroom],
      ['acknowledged', 'in_progress', ids.homeroom],
      ['in_progress', 'referred', ids.homeroom],
      ['referred', 'closed', ids.homeroom],
    ]);
    expect(final.staffNotes.map(note => [note.text, note.status])).toEqual([
      [referralNote, 'referred'],
      [closingNote, 'closed'],
    ]);
    expect((await db.doc('helpRequestIndex/' + ids.student).get()).data().open.homeroom).toBe(null);
    for (const teacher of [ids.homeroom, ids.counselor]) {
      const logs = (
        await db.collection('staffAccessLogs').where('actorUid', '==', teacher).get()
      ).docs.map(doc => doc.data());
      const helpLogs = logs.filter(entry => entry.duty === 'help');
      expect(helpLogs.some(entry => entry.action === 'help-inbox')).toBe(true);
      expect(helpLogs.filter(entry => entry.action === 'help-update')).toHaveLength(
        teacher === ids.homeroom ? 4 : 0,
      );
      for (const entry of helpLogs) {
        expect(Object.keys(entry).sort()).toEqual(LOG_KEYS);
        expect(entry).toMatchObject({ classId: null, targetUid: null });
      }
      for (const entry of logs)
        for (const content of [message, referralNote, closingNote, ids.student, ids.studentName])
          expect(JSON.stringify(entry)).not.toContain(content);
    }
  } finally {
    await homeroom.close();
    await counselor.close();
  }
});

test('urgent help shows the numbers before sending, each kind reaches only its receivers and an open request is reused', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  const ids = await setup();
  const homeroom = await browser.newPage();
  const counselor = await browser.newPage();
  const subject = await browser.newPage();
  try {
    await login(page, ids.student, 1440, 'student');
    const help = await openStudentHelp(page);
    await expect(help).toContainText('아직 보낸 요청이 없어요.');

    // 지금 도움이 필요해요: 112·119·1388·109 appear as soon as it is chosen, before anything is sent.
    await page.locator('#help-type-urgent').check();
    await expectEmergencyNumbers(page.locator('#help-emergency'));
    await expect(help.locator('.help-receiver')).toContainText('담임 선생님과 상담 선생님');
    expect(await requestsOf(ids.student)).toEqual([]);
    await page.locator('#help-preset-quiet').check();
    let reply = helpResponse(page, 'create');
    await page.locator('[data-help-action="send"]').click();
    expect((await reply).status()).toBe(200);
    const result = page.locator('#help-result');
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport();
    await expect(result).toContainText('보냈어요. 선생님이 아직 확인하지 않았어요.');
    // After sending the numbers are shown again.
    await expectEmergencyNumbers(result.locator('#help-result-emergency'));
    const urgentCard = studentCard(page, 'urgent');
    await expect(urgentCard).toContainText(
      '급하면 기다리지 말고 112·119·1388·109에 전화해 주세요.',
    );
    await expect(urgentCard.locator('.help-card-head .help-chip')).toHaveText(
      HELP_STUDENT_STATUS.open,
    );
    await expect(help).not.toContainText('전달 완료');

    // 다른 도움 요청하기 → 상담 선생님의 도움을 받고 싶어요 with a written message.
    await result.locator('[data-help-action="again"]').click();
    await expect(page.locator('#help-type-legend')).toBeFocused();
    await expect(page.locator('#help-result')).toHaveCount(0);
    await page.locator('#help-type-counselor').check();
    await expect(page.locator('#help-emergency')).toHaveCount(0);
    await expect(help.locator('.help-receiver')).toContainText('상담 선생님');
    const counselorMessage = '상담 선생님과 진로 고민을 이야기하고 싶어요.';
    await page.locator('#help-message').fill(counselorMessage);
    reply = helpResponse(page, 'create');
    await page.locator('[data-help-action="send"]').click();
    expect((await reply).status()).toBe(200);
    await expect(page.locator('#help-result')).toContainText('보냈어요.');
    await expect(studentCard(page, 'counselor')).toContainText(counselorMessage);

    // The same kind again: the open request is shown instead of a new one, with 말 덧붙이기.
    const urgent = (await requestsOf(ids.student)).find(row => row.type === 'urgent');
    await page.locator('#help-type-urgent').check();
    const existing = help.locator('.help-existing');
    await expect(existing).toContainText('이미 보낸 요청이 있어요.');
    await expect(existing.locator('.help-chip')).toHaveText(HELP_STUDENT_STATUS.open);
    await expect(page.locator('[data-help-action="send"]')).toHaveCount(0);
    await existing.locator('[data-help-action="note-open"]').click();
    const noteBox = page.locator('#help-note-text-' + urgent.id);
    await expect(noteBox).toBeFocused();
    const note = '오늘 점심시간에 만나고 싶어요.';
    await noteBox.fill(note);
    const noted = helpResponse(page, 'note');
    await page.locator('[data-help-action="note-send"]').click();
    expect((await noted).status()).toBe(200);
    await expect(page.locator('#help-card-' + urgent.id)).toBeFocused();
    await expect(urgentCard.locator('.help-notes')).toContainText(note);

    // A request made elsewhere (another tab) is reused when this page tries the same kind.
    expect(await api(page, { action: 'create', type: 'homeroom' })).toMatchObject({
      status: 200,
      created: 'open',
    });
    await page.locator('#help-type-homeroom').check();
    reply = helpResponse(page, 'create');
    await page.locator('[data-help-action="send"]').click();
    expect((await reply).status()).toBe(409);
    await expect(page.locator('#help-result')).toContainText(
      '이미 보낸 같은 요청이 있어요. 새로 만들지 않았어요.',
    );
    await expect(existing).toContainText('이미 보낸 요청이 있어요.');
    await expect(studentCard(page, 'homeroom')).toHaveCount(1);
    expect(await api(page, { action: 'create', type: 'urgent' })).toMatchObject({
      status: 409,
      code: 'ALREADY_OPEN',
    });
    const stored = await requestsOf(ids.student);
    expect(stored.map(row => row.type).sort()).toEqual(['counselor', 'homeroom', 'urgent']);
    for (const row of stored) expect(Object.keys(row).sort()).toEqual(STORED_KEYS);
    // Students list their own requests only, never the staff inbox; the class comes from the server.
    expect(await api(page, { action: 'mine' })).toMatchObject({ status: 200, count: 3 });
    expect((await api(page, { action: 'inbox', view: 'open' })).status).toBe(403);
    expect(
      (await api(page, { action: 'create', type: 'counselor', classId: ids.classId })).status,
    ).toBe(400);
    await fits(page);

    // Homeroom teacher (768px): urgent and homeroom, never the counselor-only request.
    await login(homeroom, ids.homeroom, 768, 'teacher');
    await openInbox(homeroom);
    await expect(staffCards(homeroom, ids.studentName)).toHaveCount(2);
    await expect(staffCards(homeroom, ids.studentName, 'counselor')).toHaveCount(0);
    const urgentForHomeroom = staffCards(homeroom, ids.studentName, 'urgent');
    await expect(urgentForHomeroom).toHaveClass(/is-urgent/);
    await expect(urgentForHomeroom).toContainText(
      '학교의 긴급 대응 절차에 따라 직접 확인해 주세요',
    );
    await expect(urgentForHomeroom).toContainText('담임으로 받음');
    await expect(urgentForHomeroom).toContainText(presetLabel('quiet'));
    await expect(urgentForHomeroom).toContainText('학생이 덧붙인 말');
    await expect(urgentForHomeroom).toContainText(note);
    // Urgent requests already reach the counselors, so there is no referral step.
    await expect(
      urgentForHomeroom.locator('[data-help-action="status"][data-status="referred"]'),
    ).toHaveCount(0);
    await expect(
      urgentForHomeroom.locator('[data-help-action="status"][data-status="acknowledged"]'),
    ).toBeEnabled();
    await expect(staffCards(homeroom, ids.studentName, 'homeroom')).toContainText(
      '학생이 따로 쓴 말은 없어요.',
    );
    await expect(homeroom.locator('#help-inbox')).not.toContainText(counselorMessage);
    await fits(homeroom);

    // Counselor (1440px): urgent and counselor, never the homeroom-only request.
    await login(counselor, ids.counselor, 1440, 'teacher');
    await openInbox(counselor);
    await expect(staffCards(counselor, ids.studentName)).toHaveCount(2);
    await expect(staffCards(counselor, ids.studentName, 'homeroom')).toHaveCount(0);
    await expect(staffCards(counselor, ids.studentName, 'urgent')).toContainText('상담으로 받음');
    await expect(staffCards(counselor, ids.studentName, 'counselor')).toContainText(
      counselorMessage,
    );
    await expect(staffCards(counselor, ids.studentName, 'counselor')).toContainText(
      '2학년 3반 12번',
    );
    await fits(counselor);

    // Subject teacher of the same class (360px): the duty receives nothing, by screen or by API.
    await login(subject, ids.subject, 360, 'teacher');
    const inbox = await openInbox(subject);
    await expect(inbox).toContainText('담임 학급이나 상담 업무가 없어서 받을 도움 요청이 없어요.');
    await expect(inbox.locator('.help-card')).toHaveCount(0);
    expect(await api(subject, { action: 'inbox', view: 'open' })).toMatchObject({
      status: 200,
      count: 0,
      homeroom: 0,
      counselor: false,
    });
    expect(
      await api(subject, {
        action: 'update',
        id: urgent.id,
        status: 'acknowledged',
        expected: 'open',
      }),
    ).toMatchObject({ status: 404, code: 'REQUEST_NOT_FOUND' });
    expect((await api(subject, { action: 'create', type: 'homeroom' })).status).toBe(403);
    expect((await db.doc('helpRequests/' + urgent.id).get()).data().status).toBe('open');
    await fits(subject);
  } finally {
    await homeroom.close();
    await counselor.close();
    await subject.close();
  }
});

test('with nobody to receive it nothing is stored and the student is told it was not delivered', async ({
  page,
}) => {
  test.setTimeout(90000);
  // A counselor duty left behind by another spec would receive these requests.
  const counselors = await db.collection('staffAssignments').where('counselor', '==', true).get();
  expect(
    counselors.docs.map(doc => doc.id),
    'no counselor duty may exist in the emulator for this test',
  ).toEqual([]);
  const ids = await setup({ homeroom: false, counselor: false, subject: false });
  await login(page, ids.student, 360, 'student');
  const help = await openStudentHelp(page);
  await expect(help).toContainText('아직 보낸 요청이 없어요.');
  const message = '가상 요청: 이야기하고 싶어요.';
  const failed = async text => {
    const reply = helpResponse(page, 'create');
    await page.locator('[data-help-action="send"]').press('Enter');
    expect((await reply).status()).toBe(409);
    const result = page.locator('#help-result');
    await expect(result).toHaveClass(/is-failed/);
    await expect(result).toHaveAttribute('role', 'alert');
    await expect(result).toContainText(NOT_DELIVERED);
    await expect(result).toContainText(text);
    await expect(result).not.toContainText('보냈어요');
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport();
    // The numbers are shown again when sending fails.
    await expectEmergencyNumbers(result.locator('#help-failed-emergency'));
    await expect(result.locator('[data-help-action="retry"]')).toBeEnabled();
    // Not delivered: the draft stays for another try.
    await expect(page.locator('#help-message')).toHaveValue(message);
    await expect(help).not.toContainText('전달 완료');
    await fits(page);
  };

  // 담임 선생님과: the class has no homeroom teacher.
  await page.locator('#help-type-homeroom').check();
  await page.locator('#help-message').fill(message);
  await failed(NO_HOMEROOM);
  // 다시 보내기 by keyboard gives the same honest answer.
  const retry = helpResponse(page, 'create');
  await page.locator('#help-result [data-help-action="retry"]').press('Enter');
  expect((await retry).status()).toBe(409);
  await expect(page.locator('#help-result')).toContainText(NO_HOMEROOM);
  await expect(page.locator('#help-result')).toBeFocused();

  // 상담 선생님의: no counselor duty exists.
  await page.locator('#help-type-counselor').check();
  await expect(page.locator('#help-result')).toHaveCount(0);
  await failed(NO_COUNSELOR);

  // 지금 도움이 필요해요: the numbers first, then not delivered either.
  await page.locator('#help-type-urgent').check();
  await expectEmergencyNumbers(page.locator('#help-emergency'));
  await failed(NO_RECIPIENT);

  expect(await requestsOf(ids.student)).toEqual([]);
  expect((await db.doc('helpRequestIndex/' + ids.student).get()).exists).toBe(false);
  await expect(help.locator('.help-sent')).toContainText('아직 보낸 요청이 없어요.');
});
