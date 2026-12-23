// 담임 소통 on private records (docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md): the homeroom teacher
// leaves text and a sticker on a record they may read through 우리 반 기록, the student sees it under
// that dated record in "선생님과 소통", the author hides it after a confirmation (user decision C1),
// the hidden content stays in the server-only archive, and a comment belongs to the class it was
// written in. Synthetic loopback accounts only; the staff-access server writes every comment.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { dateKey } from '../../src/data.js';
import { formatDate } from '../../src/ui.js';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';
import { composeKorean } from './helpers/korean-ime.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/staff-access';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'homeroom-comments-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
test.afterAll(async () => deleteApp(app));

const STUDENT_NAME = '가상 소통 학생';
const CLASSES = { first: '가상 소통 1반', second: '가상 소통 2반' };
const RECORD = {
  title: '창가에서 쉰 가상 비공개 하루',
  body: '공유하지 않았지만 담임 열람 동의로 선생님이 볼 수 있는 가상 기록이에요.',
  color: '#A8BFCF',
  colorName: '안개 파랑',
  emotions: ['편안해요'],
  date: dateKey(),
};
const OTHER = {
  title: '어제 남긴 다른 가상 기록',
  body: '이 기록에는 담임 선생님의 소통이 없어요.',
  color: '#EACF88',
  colorName: '햇살 노랑',
  emotions: ['기뻐요'],
  date: dateKey(-1),
};
const LOG_KEYS = ['id', 'at', 'actorUid', 'duty', 'action', 'classId', 'targetUid', 'count'];
const email = uid => uid + '@example.test';
const month = () => kstDateKey().slice(0, 7);
let ids;

test.beforeEach(async () => {
  const prefix = 'talk-' + randomUUID().slice(0, 8);
  ids = {
    first: prefix + '-first',
    second: prefix + '-second',
    teacher: prefix + '-teacher',
    nextTeacher: prefix + '-next-teacher',
    student: prefix + '-student',
    record: prefix + '-record',
    other: prefix + '-other',
  };
  for (const [uid, role, displayName] of [
    [ids.teacher, 'teacher', '가상 1반 담임'],
    [ids.nextTeacher, 'teacher', '가상 2반 담임'],
    [ids.student, 'student', STUDENT_NAME],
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
  const batch = db.batch();
  for (const [key, section] of [
    ['first', '1'],
    ['second', '2'],
  ])
    batch.set(db.doc('classes/' + ids[key]), {
      name: CLASSES[key],
      grade: 10,
      year: schoolYearOf(),
      section,
      status: 'active',
      version: 1,
      consentEpoch: 0,
    });
  const joined = Timestamp.fromMillis(Date.now() - 3 * 86400000);
  for (const [uid, classKey, role, displayName] of [
    [ids.teacher, 'first', 'teacher', '가상 1반 담임'],
    [ids.nextTeacher, 'second', 'teacher', '가상 2반 담임'],
    [ids.student, 'first', 'student', STUDENT_NAME],
  ]) {
    membership(batch, uid, classKey, role, 'active', displayName, joined);
    batch.set(db.doc('users/' + uid), { displayName, createdAt: now, updatedAt: now });
  }
  batch.set(db.doc('studentConsents/' + ids.student), studentConsentFixture());
  batch.set(db.doc('schoolRoster/' + ids.student), {
    uid: ids.student,
    role: 'student',
    name: STUDENT_NAME,
    grade: 1,
    section: 1,
    number: 7,
    source: 'fixture',
    updatedAt: Date.now(),
    updatedBy: 'fixture',
  });
  // 담임 열람 on this year's paper consent. It is not tied to one class or one teacher.
  batch.set(db.doc('paperConsents/' + ids.student), {
    uid: ids.student,
    schoolYear: schoolYearOf(),
    receivedOn: kstDateKey(),
    items: {
      homeroomRead: true,
      subjectEmotion: false,
      aiEvaluation: false,
      emotionWorksheet: false,
    },
    version: 1,
    updatedAt: Date.now(),
    updatedBy: 'fixture',
  });
  for (const [id, data] of [
    [ids.record, RECORD],
    [ids.other, OTHER],
  ])
    batch.set(db.doc('privateRecords/' + ids.student + '/records/' + id), {
      ...data,
      authorUid: ids.student,
      createdAt: now,
      updatedAt: now,
    });
  await batch.commit();
});

test.afterEach(async () => {
  const teachers = [ids.teacher, ids.nextTeacher];
  const everyone = [...teachers, ids.student];
  const batch = db.batch();
  const archived = await db
    .collection('hiddenComments')
    .where('studentUid', '==', ids.student)
    .get();
  for (const doc of archived.docs) batch.delete(doc.ref);
  for (const uid of teachers)
    for (const collection of ['staffAccessLogs', 'staffChanges']) {
      const rows = await db.collection(collection).where('actorUid', '==', uid).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
  for (const path of ['studentConsents/', 'paperConsents/', 'schoolRoster/'])
    batch.delete(db.doc(path + ids.student));
  await batch.commit();
  for (const path of [
    'homeroomComments/' + ids.student,
    'privateRecords/' + ids.student,
    'classes/' + ids.first,
    'classes/' + ids.second,
    ...everyone.map(uid => 'users/' + uid),
  ])
    await db.recursiveDelete(db.doc(path));
  await Promise.all(everyone.map(uid => auth.deleteUser(uid)));
});

// since: when the membership became active. A homeroom teacher reads only records created after
// the student joined the class (readWindow in src/school-roster.js), so the first seeding dates the
// memberships three days back, before the seeded records; a later move uses the moment of the move.
function membership(batch, uid, classKey, role, status, displayName, since = Timestamp.now()) {
  const classId = ids[classKey];
  batch.set(db.doc('classes/' + classId + '/members/' + uid), {
    role,
    status,
    displayName,
    updatedAt: since,
  });
  batch.set(db.doc('users/' + uid + '/enrollments/' + classId), {
    classId,
    className: CLASSES[classKey],
    role,
    status,
    updatedAt: since,
  });
}
async function login(page, uid, width, label) {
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
  await expect(page.locator('.account-role')).toHaveText(label);
}
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
// 우리 반 기록 → the student's records, opened with the keyboard. Returns the record's list item.
async function openStudentRecord(page, title = RECORD.title) {
  const link = page.locator('.main-nav a[href="#/teacher/homeroom"]');
  await expect(link).toBeVisible();
  await link.press('Enter');
  await expect(link).toHaveAttribute('aria-current', 'page');
  const open = page.locator(
    '#duty-homeroom button[data-duty-action="student"][data-uid="' + ids.student + '"]',
  );
  await expect(open).toBeEnabled();
  await open.press('Enter');
  const item = page.locator('#duty-detail li.duty-record', { hasText: title });
  await expect(item).toBeVisible();
  return item;
}
async function openOwnRecord(page, id, title) {
  await page.evaluate(id => {
    location.hash = '#/student/record/' + id;
  }, id);
  await expect(page.locator('article.journal-detail h1')).toHaveText(title);
  return page.locator('article.journal-detail');
}
// Status and counts only. The emulator token stays in the browser tab.
async function staffApi(page, body) {
  return page.evaluate(
    async ({ body, endpoint }) => {
      const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
      const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
      const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      const records = Array.isArray(data.records) ? data.records : null;
      return {
        status: response.status,
        code: typeof data.code === 'string' ? data.code : '',
        comments: records
          ? records.reduce(
              (sum, row) => sum + (Array.isArray(row.comments) ? row.comments.length : 0),
              0,
            )
          : null,
        records: records ? records.length : null,
        commentId: typeof data.comment?.id === 'string' ? data.comment.id : '',
        already: data.already === true,
      };
    },
    { body, endpoint },
  );
}
// A direct Firestore REST read with the browser's own emulator token, so the Rules decide. Only the
// status and the shape of a comment marker (never its text) leave the browser.
async function firestoreRead(page, path) {
  return page.evaluate(async path => {
    const { getAuth } = await import('/node_modules/.vite/deps/firebase_auth.js');
    const { getApp } = await import('/node_modules/.vite/deps/firebase_app.js');
    const token = await getAuth(getApp('mind-color-webapp')).currentUser.getIdToken();
    const response = await fetch(
      'http://127.0.0.1:8080/v1/projects/demo-mind-color/databases/(default)/documents/' + path,
      { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' },
    );
    const data = await response.json().catch(() => ({}));
    const fields = data.fields || {};
    return {
      status: response.status,
      count: response.ok && !data.fields ? (data.documents || []).length : null,
      hidden: fields.hidden?.booleanValue === true,
      emptyText: fields.text?.stringValue === '',
      sticker: 'sticker' in fields,
    };
  }, path);
}
const commentRef = id => db.doc('homeroomComments/' + ids.student + '/items/' + id);
async function storedComments() {
  const rows = await db.collection('homeroomComments/' + ids.student + '/items').get();
  return rows.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}
async function rows(collection, uid) {
  const result = await db.collection(collection).where('actorUid', '==', uid).get();
  return result.docs.map(doc => doc.data());
}
function writeComment(page, classKey, text, sticker = '') {
  const requestId = randomUUID();
  return staffApi(page, {
    action: 'homeroom-comment',
    classId: ids[classKey],
    uid: ids.student,
    recordId: ids.record,
    requestId,
    text,
    sticker,
  }).then(result => ({ ...result, requestId }));
}

test('the homeroom teacher leaves text and a sticker with the keyboard and the student reads it under that dated record', async ({
  page,
  browser,
}) => {
  const comment = '오늘 기록 잘 읽었어요';
  await login(page, ids.teacher, 360, '교사');
  const item = await openStudentRecord(page);
  await expect(item.locator('.duty-talk h4')).toContainText('아직 없음');
  await item.locator('button[data-duty-action="comment-open"]').press('Enter');
  const form = page.locator('#duty-comment-form');
  await expect(form).toHaveAttribute('data-record', ids.record);
  const text = page.locator('#duty-comment-text');
  await expect(text).toBeFocused();
  // Korean IME: the field stays the same element while the syllable is composed.
  await composeKorean(page, text, comment);
  await expect(page.locator('#duty-comment-count')).toHaveText(String(comment.length));
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#duty-sticker-none')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#duty-sticker-read')).toBeFocused();
  await expect(page.locator('#duty-sticker-read')).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(text).toBeFocused();
  await expect(text).toHaveValue(comment);
  await page.keyboard.press('Tab');
  const send = form.locator('button[type="submit"]');
  await expect(send).toBeFocused();
  await fits(page);
  await page.keyboard.press('Enter');

  const notice = item.locator('p[role="status"]');
  await expect(notice).toContainText('학생에게 전했어요');
  await expect(notice).toBeInViewport();
  await expect(form).toHaveCount(0);
  await expect(item.locator('.feedback-entry')).toHaveCount(1);
  await expect(item.locator('.feedback-text')).toHaveText(comment);
  await expect(item.locator('.feedback-sticker[data-sticker="read"]')).toContainText('잘 읽었어요');
  await expect(item.locator('.feedback-entry-meta')).toContainText('내가 남김');
  await expect(item.locator('button.feedback-hide[data-kind="record"]')).toHaveCount(1);
  await fits(page);

  // Stored once by the server, in the class it was written in; the log keeps no text.
  const stored = await storedComments();
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({
    classId: ids.first,
    recordId: ids.record,
    authorUid: ids.teacher,
    text: comment,
    sticker: 'read',
    hidden: false,
    epoch: 0,
  });
  const logs = (await rows('staffAccessLogs', ids.teacher)).filter(
    row => row.action === 'homeroom-comment',
  );
  expect(logs).toEqual([
    expect.objectContaining({
      duty: 'homeroom',
      classId: ids.first,
      targetUid: ids.student,
      count: 1,
    }),
  ]);
  for (const row of await rows('staffAccessLogs', ids.teacher)) {
    expect(Object.keys(row).filter(key => !LOG_KEYS.includes(key))).toEqual([]);
    for (const secret of [comment, RECORD.title, RECORD.body, STUDENT_NAME])
      expect(JSON.stringify(row)).not.toContain(secret);
  }
  // Teachers never read the comment collection directly.
  expect((await firestoreRead(page, 'homeroomComments/' + ids.student + '/items')).status).toBe(
    403,
  );

  const context = await browser.newContext();
  try {
    const student = await context.newPage();
    await login(student, ids.student, 1440, '학생');
    const article = await openOwnRecord(student, ids.record, RECORD.title);
    await expect(article.locator('.detail-heading .record-meta')).toContainText(
      formatDate(RECORD.date),
    );
    const talk = article.locator('section.teacher-talk[aria-label="선생님과 소통"]');
    await expect(talk.locator('.feedback-text')).toHaveText(comment);
    await expect(talk.locator('.feedback-sticker[data-sticker="read"]')).toContainText(
      '잘 읽었어요',
    );
    await expect(talk.locator('.feedback-entry-meta')).toContainText('담임 선생님');
    await expect(talk).toContainText(
      '담임 선생님이 기록을 보고 남긴 이야기는 공유와 상관없이 보여요.',
    );
    await expect(talk).toBeVisible();
    await fits(student);
    // Only under that record: the other dated record has no conversation.
    const other = await openOwnRecord(student, ids.other, OTHER.title);
    await expect(other.locator('section.teacher-talk')).toHaveCount(0);
    await expect(student.locator('#app')).not.toContainText(comment);
    // Rules: the student lists their own comments.
    expect(
      await firestoreRead(student, 'homeroomComments/' + ids.student + '/items'),
    ).toMatchObject({ status: 200, count: 1 });
  } finally {
    await context.close();
  }
});

// A late 우리 반 한눈에 answer redraws the page. Before the 2026-12-23 fix the focused 기록 보기
// button (no id) was replaced and focus fell to <body>, so Enter did nothing; that made the test
// below fail now and then (docs/FLAKY_NAV_FOCUS_20261222.md). The answer is held here.
test('a late 우리 반 한눈에 answer keeps the keyboard on 기록 보기 and Enter still opens it', async ({
  page,
}) => {
  let release;
  const held = new Promise(resolve => (release = resolve));
  let holding = false;
  await page.route('**' + endpoint, async route => {
    if (!holding && (route.request().postData() || '').includes('"homeroom-summary"')) {
      holding = true;
      await held;
    }
    await route.fallback();
  });
  await login(page, ids.teacher, 1440, '교사');
  await page.locator('.main-nav a[href="#/teacher/homeroom"]').press('Enter');
  const open = page.locator(
    '#duty-homeroom button[data-duty-action="student"][data-uid="' + ids.student + '"]',
  );
  await expect(open).toBeEnabled();
  await expect.poll(() => holding).toBe(true);
  await open.focus();
  await page.evaluate(() => (window.__focusedBeforeRedraw = document.activeElement));
  release();
  await page.waitForFunction(() => !window.__focusedBeforeRedraw.isConnected);
  const focused = await page.evaluate(() => ({
    tag: document.activeElement.tagName,
    action: document.activeElement.dataset?.dutyAction || null,
    uid: document.activeElement.dataset?.uid || null,
  }));
  expect(focused).toEqual({ tag: 'BUTTON', action: 'student', uid: ids.student });
  await page.keyboard.press('Enter');
  await expect(
    page.locator('#duty-detail li.duty-record', { hasText: RECORD.title }),
  ).toBeVisible();
  // The record view took the focus, as before (focusDutyResult with the action's hint).
  await expect(page.locator('#duty-detail')).toBeFocused();
});

test('the author hides a comment after a confirmation and the student can read neither the comment nor the archive', async ({
  page,
  browser,
}) => {
  const comment = '잘못 보낸 가상 소통이에요';
  await login(page, ids.teacher, 1440, '교사');
  const written = await writeComment(page, 'first', comment, 'cheer');
  expect(written).toMatchObject({ status: 200, commentId: written.requestId });
  const context = await browser.newContext();
  try {
    const student = await context.newPage();
    await login(student, ids.student, 360, '학생');
    const article = await openOwnRecord(student, ids.record, RECORD.title);
    const talk = article.locator('section.teacher-talk');
    await expect(talk.locator('.feedback-text')).toHaveText(comment);
    await expect(talk.locator('.feedback-sticker[data-sticker="cheer"]')).toBeVisible();

    const item = await openStudentRecord(page);
    const hide = item.locator(
      'button.feedback-hide[data-kind="record"][data-comment-id="' + written.requestId + '"]',
    );
    await expect(hide).toBeVisible();
    // First answer "no" with Escape: nothing changes and focus returns to the button.
    await hide.press('Enter');
    const dialog = page.locator('#comment-hide-dialog');
    const cancel = dialog.locator('button[value="cancel"]');
    const confirm = dialog.locator('button[value="hide"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('이 소통을 가릴까요?');
    await expect(dialog).toContainText('학생 화면에서 사라져요. 내용은 고칠 수 없어요.');
    await expect(dialog).not.toContainText(comment);
    await expect(cancel).toBeFocused();
    await expect(confirm).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(hide).toBeFocused();
    expect((await commentRef(written.requestId).get()).data()).toMatchObject({
      hidden: false,
      text: comment,
    });
    await expect(item.locator('.feedback-text')).toHaveText(comment);

    // Then confirm with the keyboard.
    await hide.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#toast')).toHaveText('가렸어요. 학생 화면에서도 보이지 않아요.');
    await expect(item.locator('.feedback-entry')).toHaveCount(0);
    await expect(page.locator('#app')).not.toContainText(comment);
    await fits(page);

    // The marker keeps no content; the text and sticker move to the server-only archive.
    const marker = (await commentRef(written.requestId).get()).data();
    expect(marker).toMatchObject({ hidden: true, text: '', hiddenBy: ids.teacher });
    expect('sticker' in marker).toBe(false);
    const archive = await db
      .collection('hiddenComments')
      .where('path', '==', commentRef(written.requestId).path)
      .get();
    expect(archive.size).toBe(1);
    expect(archive.docs[0].data()).toMatchObject({
      kind: 'record',
      classId: ids.first,
      studentUid: ids.student,
      authorUid: ids.teacher,
      text: comment,
      sticker: 'cheer',
      hiddenBy: ids.teacher,
    });
    const changes = (await rows('staffChanges', ids.teacher)).filter(
      row => row.type === 'comment-hide',
    );
    expect(changes).toEqual([
      expect.objectContaining({
        targetUid: ids.student,
        classId: ids.first,
        summary: { kind: 'record' },
      }),
    ]);
    expect(JSON.stringify(changes)).not.toContain(comment);
    // Hiding again changes nothing.
    expect(
      await staffApi(page, {
        action: 'record-comment-hide',
        classId: ids.first,
        uid: ids.student,
        commentId: written.requestId,
      }),
    ).toMatchObject({ status: 200, already: true });
    expect(
      (
        await db
          .collection('hiddenComments')
          .where('path', '==', commentRef(written.requestId).path)
          .get()
      ).size,
    ).toBe(1);
    // Reopened from the server, the hidden comment does not come back.
    await page.locator('#duty-detail [data-duty-action="close"]').press('Enter');
    const reopened = await openStudentRecord(page);
    await expect(reopened.locator('.duty-talk h4')).toContainText('아직 없음');
    await expect(reopened.locator('.feedback-entry')).toHaveCount(0);

    // The student's live view loses it, and Rules give only the empty marker, never the archive.
    await expect(talk).toHaveCount(0);
    await expect(student.locator('#app')).not.toContainText(comment);
    await fits(student);
    expect(
      await firestoreRead(
        student,
        'homeroomComments/' + ids.student + '/items/' + written.requestId,
      ),
    ).toMatchObject({ status: 200, hidden: true, emptyText: true, sticker: false });
    expect((await firestoreRead(student, 'hiddenComments/' + archive.docs[0].id)).status).toBe(403);
    expect((await firestoreRead(student, 'hiddenComments')).status).toBe(403);
  } finally {
    await context.close();
  }
});

test('after a class move the new homeroom teacher does not see comments written in the previous class', async ({
  page,
  browser,
}) => {
  const comment = '1반에서 남긴 가상 소통이에요';
  await login(page, ids.teacher, 360, '교사');
  const written = await writeComment(page, 'first', comment);
  expect(written.status).toBe(200);
  // The class-management server makes the same change (old membership and mirror inactive, new
  // ones active) after its own preview and consent checks; class-management.spec.js covers that
  // flow. Here the move is written directly so this suite checks only who sees the comment.
  const batch = db.batch();
  membership(batch, ids.student, 'first', 'student', 'inactive', STUDENT_NAME);
  membership(batch, ids.student, 'second', 'student', 'active', STUDENT_NAME);
  await batch.commit();
  // A record written after the move: the only one the new homeroom may read (records from
  // before the student joined the class stay out of its reach).
  const after = { ...OTHER, title: '2반에 와서 남긴 가상 기록', date: dateKey() };
  await db.doc('privateRecords/' + ids.student + '/records/' + ids.record + '-after').set({
    ...after,
    authorUid: ids.student,
    createdAt: Timestamp.fromMillis(Date.now() + 1000),
    updatedAt: Timestamp.fromMillis(Date.now() + 1000),
  });

  // The previous homeroom no longer reaches the student at all.
  expect(
    await staffApi(page, {
      action: 'homeroom-student',
      classId: ids.first,
      uid: ids.student,
      month: month(),
    }),
  ).toMatchObject({ status: 404, code: 'STUDENT_NOT_FOUND', records: null });

  const teacherContext = await browser.newContext();
  const studentContext = await browser.newContext();
  try {
    const next = await teacherContext.newPage();
    await login(next, ids.nextTeacher, 1440, '교사');
    const item = await openStudentRecord(next, after.title);
    await expect(item.locator('h3')).toHaveText(after.title);
    await expect(item.locator('.duty-talk h4')).toContainText('아직 없음');
    await expect(item.locator('.feedback-entry')).toHaveCount(0);
    await expect(next.locator('#app')).not.toContainText(comment);
    // The record that carries the previous class's comment was written before the move.
    await expect(next.locator('#duty-detail')).not.toContainText(RECORD.title);
    await expect(item).toBeInViewport();
    await fits(next);
    expect(
      await staffApi(next, {
        action: 'homeroom-student',
        classId: ids.second,
        uid: ids.student,
        month: month(),
      }),
    ).toMatchObject({ status: 200, comments: 0 });
    // Nor can the new homeroom hide it: it belongs to the previous class and another author.
    expect(
      await staffApi(next, {
        action: 'record-comment-hide',
        classId: ids.second,
        uid: ids.student,
        commentId: written.requestId,
      }),
    ).toMatchObject({ status: 404, code: 'COMMENT_NOT_FOUND' });
    expect((await commentRef(written.requestId).get()).data()).toMatchObject({
      classId: ids.first,
      hidden: false,
      text: comment,
    });

    // The student still sees every comment on their own record.
    const student = await studentContext.newPage();
    await login(student, ids.student, 360, '학생');
    const article = await openOwnRecord(student, ids.record, RECORD.title);
    await expect(article.locator('section.teacher-talk .feedback-text')).toHaveText(comment);
    await fits(student);
  } finally {
    await teacherContext.close();
    await studentContext.close();
  }
});
