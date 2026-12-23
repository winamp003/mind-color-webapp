// 우수작 선정 (추가 기능 3, docs/EXCELLENCE_SELECTION_20261220.md) through the actual app and the
// excellence server: a temporary administrator inside the period sees the menu, the numeric
// rankings, opens one student's records (logged without content), asks the mock AI (only students
// whose paper consent has AI 평가 활용 are sent, and the page says the result is 참고용), and saves
// a selection. A teacher without the duty, or outside the period, has no menu and the server
// refuses. Synthetic loopback accounts only; duties, rosters and consents are written with the
// Admin SDK the way the staff-admin server stores them (server/staff-firebase.mjs). The emulator
// test run uses the mock excellence provider (server/excellence-firebase.mjs excellenceProvider):
// no OpenAI request is made.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';
import { semesterOf } from '../../src/excellence-rules.js';
import { composeKorean } from './helpers/korean-ime.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174',
  endpoint = '/.netlify/functions/excellence';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'excellence-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
test.afterAll(async () => deleteApp(app));

const DAY = 86400000;
const NAMES = { s1: '가상 한별', s2: '가상 나래', s3: '가상 도담' };
const TEACHER_NAME = '가상 심사 선생님';
const CRITERION = '친구를 도운 경험';
// The same writing for every student: who reaches the AI depends on the paper consent, not on text.
const WRITING = '쉬는 시간에 친구를 도운 경험을 자세히 썼어요.';
const S3_RECORD = {
  title: '임시 관리자만 여는 가상 기록',
  body: '동의서가 없는 학생도 친구를 도운 경험을 썼어요.',
  color: '#B5C5A2',
  colorName: '풀잎 초록',
  emotions: ['편안해요'],
};
const NOTE = '꾸준히 기록했어요';
// An access log keeps who, when, which duty, class and student, and how many. Nothing else.
const LOG_KEYS = ['id', 'at', 'actorUid', 'duty', 'action', 'classId', 'targetUid', 'count'];
const email = uid => uid + '@example.test';
let ids, className;

const paperConsent = (uid, items) => ({
  uid,
  schoolYear: schoolYearOf(),
  receivedOn: kstDateKey(),
  items: {
    homeroomRead: false,
    subjectEmotion: false,
    aiEvaluation: false,
    emotionWorksheet: false,
    ...items,
  },
  version: 1,
  updatedAt: Date.now(),
  updatedBy: 'fixture',
});
const assignment = (uid, extra) => ({
  uid,
  subjects: [],
  subjectClassIds: [],
  counselor: false,
  tempAdmin: null,
  version: 1,
  updatedAt: Date.now(),
  updatedBy: 'fixture',
  ...extra,
});
const period = (fromDays, toDays) => ({
  startsOn: kstDateKey(Date.now() + fromDays * DAY),
  endsOn: kstDateKey(Date.now() + toDays * DAY),
});

test.beforeEach(async () => {
  const prefix = 'exc-' + randomUUID().slice(0, 8);
  className = '가상 우수작 학급 ' + prefix.slice(-4);
  ids = {
    classId: prefix + '-class',
    temp: prefix + '-temp',
    plain: prefix + '-plain',
    expired: prefix + '-expired',
    admin: prefix + '-admin',
    s1: prefix + '-s1',
    s2: prefix + '-s2',
    s3: prefix + '-s3',
  };
  const people = [
    [ids.temp, 'teacher', TEACHER_NAME],
    [ids.plain, 'teacher', '가상 일반 선생님'],
    [ids.expired, 'teacher', '가상 지난 심사 선생님'],
    [ids.admin, 'admin', '가상 운영자'],
    [ids.s1, 'student', NAMES.s1],
    [ids.s2, 'student', NAMES.s2],
    [ids.s3, 'student', NAMES.s3],
  ];
  for (const [uid, role, displayName] of people) {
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
  batch.set(db.doc('classes/' + ids.classId), {
    name: className,
    grade: 11,
    year: schoolYearOf(),
    section: '2',
    status: 'active',
    version: 1,
    consentEpoch: 0,
  });
  const students = [
    ['s1', 1, 4],
    ['s2', 2, 2],
    ['s3', 3, 0],
  ];
  for (const [key, number, count] of students) {
    const uid = ids[key];
    batch.set(db.doc('classes/' + ids.classId + '/members/' + uid), {
      role: 'student',
      status: 'active',
      displayName: NAMES[key],
      updatedAt: now,
    });
    batch.set(db.doc('users/' + uid + '/enrollments/' + ids.classId), {
      classId: ids.classId,
      className,
      role: 'student',
      status: 'active',
      updatedAt: now,
    });
    batch.set(db.doc('users/' + uid), { displayName: NAMES[key], createdAt: now, updatedAt: now });
    batch.set(db.doc('studentConsents/' + uid), studentConsentFixture());
    batch.set(db.doc('schoolRoster/' + uid), {
      uid,
      role: 'student',
      name: NAMES[key],
      grade: 2,
      section: 2,
      number,
      source: 'fixture',
      updatedAt: Date.now(),
      updatedBy: 'fixture',
    });
    for (let index = 1; index <= count; index++)
      batch.set(db.doc('privateRecords/' + uid + '/records/' + uid + '-r' + index), {
        title: CRITERION + ' ' + index,
        body: WRITING,
        color: '#EACF88',
        colorName: '햇살 노랑',
        emotions: ['기뻐요'],
        authorUid: uid,
        date: kstDateKey(),
        createdAt: now,
        updatedAt: now,
      });
  }
  batch.set(db.doc('privateRecords/' + ids.s3 + '/records/' + ids.s3 + '-r1'), {
    ...S3_RECORD,
    authorUid: ids.s3,
    date: kstDateKey(),
    createdAt: now,
    updatedAt: now,
  });
  batch.set(db.doc('schoolRoster/' + ids.temp), {
    uid: ids.temp,
    role: 'teacher',
    name: TEACHER_NAME,
    source: 'fixture',
    updatedAt: Date.now(),
    updatedBy: 'fixture',
  });
  // AI 평가 활용 for s1 only; s2 returned a form without it; s3 returned no form at all.
  batch.set(db.doc('paperConsents/' + ids.s1), paperConsent(ids.s1, { aiEvaluation: true }));
  batch.set(db.doc('paperConsents/' + ids.s2), paperConsent(ids.s2, { homeroomRead: true }));
  batch.set(
    db.doc('staffAssignments/' + ids.temp),
    assignment(ids.temp, { tempAdmin: period(-1, 7) }),
  );
  batch.set(
    db.doc('staffAssignments/' + ids.expired),
    assignment(ids.expired, { tempAdmin: period(-10, -1) }),
  );
  await batch.commit();
});

test.afterEach(async () => {
  const teachers = [ids.temp, ids.plain, ids.expired, ids.admin];
  const students = [ids.s1, ids.s2, ids.s3];
  const everyone = [...teachers, ...students];
  const batch = db.batch();
  for (const uid of teachers) {
    for (const collection of ['staffAccessLogs', 'staffChanges']) {
      const rows = await db.collection(collection).where('actorUid', '==', uid).get();
      for (const doc of rows.docs) batch.delete(doc.ref);
    }
    batch.delete(db.doc('staffAssignments/' + uid));
  }
  const items = db.collection('excellenceSelections').doc(semesterOf().key).collection('items');
  batch.delete(items.doc('class_' + ids.classId));
  for (const uid of students) batch.delete(items.doc('student_' + uid));
  for (const uid of everyone) {
    for (const path of ['paperConsents/', 'schoolRoster/', 'studentConsents/', 'accountAccess/'])
      batch.delete(db.doc(path + uid));
  }
  await batch.commit();
  await db.recursiveDelete(db.doc('classes/' + ids.classId));
  for (const uid of everyone) {
    await db.recursiveDelete(db.doc('privateRecords/' + uid));
    await db.recursiveDelete(db.doc('users/' + uid));
  }
  await Promise.all(everyone.map(uid => auth.deleteUser(uid)));
});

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
const isAction = action => response =>
  response.url() === origin + endpoint && response.request().postDataJSON()?.action === action;
// Status, codes and synthetic IDs only. The emulator token stays in the browser tab.
async function api(page, body) {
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
      return {
        status: response.status,
        code: typeof data.code === 'string' ? data.code : '',
        fits: Array.isArray(data.fits) ? data.fits.map(row => row.uid) : null,
        skipped: Number.isInteger(data.skipped) ? data.skipped : null,
        provider: typeof data.provider === 'string' ? data.provider : null,
        items: Array.isArray(data.items) ? data.items.map(item => item.id) : null,
      };
    },
    { body, endpoint },
  );
}
async function logs(collection, uid) {
  const rows = await db.collection(collection).where('actorUid', '==', uid).get();
  return rows.docs.map(doc => doc.data());
}
function expectNoContent(rows, extra = []) {
  const secrets = [
    ...Object.values(NAMES),
    S3_RECORD.title,
    S3_RECORD.body,
    S3_RECORD.colorName,
    WRITING,
    CRITERION,
    '기뻐요',
    '편안해요',
    ...extra,
  ];
  for (const row of rows) {
    const text = JSON.stringify(row);
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
}
const studentRow = (page, name) =>
  page.locator('.excellence-table-wrap[aria-label="활동 많은 학생"] tbody tr', { hasText: name });
const classRow = page =>
  page.locator('.excellence-table-wrap[aria-label="학급 활동 순위"] tbody tr', {
    hasText: className,
  });
const rankOf = async row => Number(await row.locator('.excellence-rank').innerText());

test('a temporary administrator ranks, reads, asks the mock AI and saves a selection with the keyboard', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  const recommendBodies = [];
  page.on('request', request => {
    if (request.url() !== origin + endpoint || request.method() !== 'POST') return;
    const body = request.postDataJSON();
    if (body?.action === 'recommend') recommendBodies.push(body);
  });
  await login(page, ids.temp, 1440, '교사');
  const link = page.locator('.main-nav a[href="#/teacher/excellence"]');
  await expect(link).toBeVisible();
  await expect(link).toContainText('우수작 선정');
  const picksLoaded = page.waitForResponse(isAction('selections'));
  await link.press('Enter');
  await expect(link).toHaveAttribute('aria-current', 'page');
  expect((await picksLoaded).status()).toBe(200);

  // 1 순위 보기: plain counts of saved activity. Every active class of the emulator is listed.
  const classes = page.locator('.excellence-table-wrap[aria-label="학급 활동 순위"]');
  await expect(classes).toBeVisible({ timeout: 30000 });
  const tempPeriod = period(-1, 7);
  await expect(page.locator('.excellence-period')).toContainText(
    '임시 관리자 기간 ' + tempPeriod.startsOn + ' ~ ' + tempPeriod.endsOn,
  );
  await page.locator('#excellence-top').selectOption('50');
  const room = classRow(page);
  await expect(room).toHaveCount(1);
  // 학생 3명 · 기록한 학생 3명 · 기록 4+2+1개 · 기록한 날 1+1+1일 · 1명당 7/3개 · 1명당 3/3일.
  await expect(room.locator('td')).toHaveText(
    ['3명', '3명', '7개', '3일', '2.3개', '1.0일', /선정하기/],
    { useInnerText: true },
  );
  const rows = {};
  for (const key of ['s1', 's2', 's3']) {
    rows[key] = studentRow(page, NAMES[key]);
    await expect(rows[key]).toHaveCount(1);
    await expect(rows[key].locator('td').nth(0)).toHaveText(className);
  }
  await expect(rows.s1.locator('td').nth(1)).toHaveText('4개');
  await expect(rows.s2.locator('td').nth(1)).toHaveText('2개');
  await expect(rows.s3.locator('td').nth(1)).toHaveText('1개');
  const [r1, r2, r3] = [await rankOf(rows.s1), await rankOf(rows.s2), await rankOf(rows.s3)];
  expect(r1).toBeLessThan(r2);
  expect(r2).toBeLessThan(r3);
  // No emotion score or ranking: the rank page never shows a student's emotion or writing.
  const rankText = await page.locator('.excellence-page').innerText();
  for (const secret of ['기뻐요', '편안해요', S3_RECORD.title, WRITING])
    expect(rankText).not.toContain(secret);
  await fits(page);

  const average = page.locator('button[data-excellence-action="class-sort"][data-sort="average"]');
  await average.press('Enter');
  await expect(average).toHaveAttribute('aria-pressed', 'true');
  const feature = page.locator('button[data-excellence-action="rank-kind"][data-kind="feature"]');
  await feature.press('Enter');
  await expect(feature).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.locator('.excellence-table-wrap[aria-label="기능을 많이 쓴 학생"]'),
  ).toBeVisible();
  await fits(page);
  const activity = page.locator('button[data-excellence-action="rank-kind"][data-kind="activity"]');
  await activity.press('Enter');
  await expect(activity).toHaveAttribute('aria-pressed', 'true');

  // The class itself can be chosen as 우수 학급 from the ranking.
  const pickClass = classRow(page).locator('button.excellence-pick');
  await expect(pickClass).toHaveAttribute('aria-pressed', 'false');
  await pickClass.press('Enter');
  await expect(classRow(page).locator('button.excellence-pick')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // On a phone the tables scroll inside their own region; the page itself never scrolls sideways.
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(classes).toBeVisible();
  await fits(page);

  // 2 기록 보기: a student without any paper consent opens during the period (decision D5).
  const view = rows.s3.locator('button[data-excellence-action="view"]');
  const viewed = page.waitForResponse(
    response =>
      response.url() === origin + '/.netlify/functions/staff-access' &&
      response.request().postDataJSON()?.action === 'temp-admin-student',
  );
  await view.press('Enter');
  expect((await viewed).status()).toBe(200);
  const viewer = page.locator('#excellence-viewer');
  await expect(viewer).toBeFocused();
  await expect(viewer).toBeInViewport();
  await expect(page.locator('#excellence-step-records')).toHaveAttribute('aria-current', 'step');
  await expect(viewer.locator('#excellence-viewer-name')).toContainText(NAMES.s3);
  await expect(viewer.locator('.duty-record h4')).toHaveText(S3_RECORD.title);
  await expect(viewer.locator('.duty-record .duty-body')).toHaveText(S3_RECORD.body);
  await fits(page);

  // 3 AI 추천: only s1 (AI 평가 활용) is sent; the page says the AI only helps.
  const aiStep = page.locator('#excellence-step-ai');
  await aiStep.press('Enter');
  await expect(aiStep).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.excellence-reminder')).toHaveText(
    'AI 추천은 참고용이에요. 최종 선정은 선생님이 해요.',
  );
  await expect(page.locator('.excellence-page')).toContainText(
    '지금은 체험용 가상 AI예요. 실제 AI를 부르지 않아요.',
  );
  await page.locator('#excellence-ai-students').selectOption('30');
  await composeKorean(page, page.locator('#excellence-criterion-0'), CRITERION);
  const recommend = page.locator('#excellence-recommend');
  await expect(recommend).toBeEnabled();
  await recommend.press('Enter');
  const result = page.locator('#excellence-ai-result');
  await expect(result).toBeVisible({ timeout: 30000 });
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(result).toContainText('체험용 가상 추천이에요. 실제 AI를 부르지 않았어요.');
  const card = result.locator('.excellence-ai-card', { hasText: NAMES.s1 });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('잘 맞아요');
  await expect(result).not.toContainText(NAMES.s2);
  await expect(result).not.toContainText(NAMES.s3);
  await expect(page.locator('.excellence-reminder')).toBeVisible();
  const mine = recommendBodies.filter(body => body.classId === ids.classId);
  expect(mine).toHaveLength(1);
  expect(mine[0].uids).toEqual([ids.s1]);
  expect(mine[0].criteria).toEqual([CRITERION]);
  for (const body of recommendBodies) {
    expect(body.uids).not.toContain(ids.s2);
    expect(body.uids).not.toContain(ids.s3);
  }
  await fits(page);

  // The server checks again: listed students without AI 평가 활용 are skipped, never sent.
  const recommendLogsOf = async () =>
    (await logs('staffAccessLogs', ids.temp)).filter(
      row => row.action === 'excellence-recommend' && row.classId === ids.classId,
    );
  const before = (await recommendLogsOf()).length;
  expect(
    await api(page, {
      action: 'recommend',
      criteria: [CRITERION],
      classId: ids.classId,
      uids: [ids.s1, ids.s2, ids.s3],
    }),
  ).toMatchObject({ status: 200, fits: [ids.s1], skipped: 2, provider: 'mock' });
  expect(
    await api(page, {
      action: 'recommend',
      criteria: [CRITERION],
      classId: ids.classId,
      uids: [ids.s2, ids.s3],
    }),
  ).toMatchObject({ status: 200, fits: [], skipped: 2, provider: 'mock' });
  const recommendLogs = await recommendLogsOf();
  // One for the page's run and one for the direct request with s1; none when nobody may be sent.
  expect(recommendLogs).toHaveLength(2);
  expect(recommendLogs.length - before).toBe(1);
  for (const row of recommendLogs)
    expect(row).toMatchObject({ duty: 'temp-admin', targetUid: null, count: 1 });

  // 4 선정: the teacher decides; picking from the AI card saves through the server.
  const pickAi = card.locator('button.excellence-pick');
  await expect(pickAi).toHaveAttribute('aria-pressed', 'false');
  await pickAi.press('Enter');
  await expect(
    result.locator('.excellence-ai-card', { hasText: NAMES.s1 }).locator('button.excellence-pick'),
  ).toHaveAttribute('aria-pressed', 'true');
  const selectStep = page.locator('#excellence-step-select');
  await expect(selectStep).toContainText('(2)');
  await selectStep.press('Enter');
  const final = page.locator('.excellence-final');
  const pickedClass = final
    .locator('.excellence-picked')
    .filter({ has: page.locator('strong', { hasText: className }) });
  await expect(final.locator('.excellence-picked', { hasText: NAMES.s1 })).toHaveCount(1);
  await expect(pickedClass).toHaveCount(1);
  const noteField = page.locator('#excellence-note-student_' + ids.s1);
  await composeKorean(page, noteField, NOTE);
  await page
    .locator('button[data-excellence-action="note-save"][data-id="student_' + ids.s1 + '"]')
    .press('Enter');
  const message = page.locator('#excellence-picks-message');
  await expect(message).toHaveText('메모를 저장했어요.');
  await expect(message).toBeFocused();
  await expect(message).toBeInViewport();
  // The class is taken out again from the result list.
  await pickedClass
    .locator('button[data-excellence-action="pick"][data-selected="false"]')
    .press('Enter');
  await expect(message).toHaveText('선정 목록에서 뺐어요.');
  await expect(pickedClass).toHaveCount(0);
  await expect(selectStep).toContainText('(1)');
  await fits(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(final.locator('.excellence-picked', { hasText: NAMES.s1 })).toBeVisible();
  await fits(page);

  const items = db.collection('excellenceSelections').doc(semesterOf().key).collection('items');
  const saved = (await items.doc('student_' + ids.s1).get()).data();
  expect(saved).toMatchObject({
    kind: 'student',
    classId: ids.classId,
    uid: ids.s1,
    note: NOTE,
    semester: semesterOf().key,
    selectedBy: ids.temp,
    updatedBy: ids.temp,
  });
  expect((await items.doc('class_' + ids.classId).get()).exists).toBe(false);
  for (const uid of [ids.s2, ids.s3])
    expect((await items.doc('student_' + uid).get()).exists).toBe(false);
  // Selection changes are logged as who and what, never the note.
  const changes = await logs('staffChanges', ids.temp);
  expect(changes.map(row => [row.summary.kind, row.summary.selected])).toEqual(
    expect.arrayContaining([
      ['class', true],
      ['student', true],
      ['class', false],
    ]),
  );
  for (const row of changes) {
    expect(row.type).toBe('excellence');
    expect(Object.keys(row.summary).sort()).toEqual(['classId', 'kind', 'selected', 'semester']);
  }
  expectNoContent(changes, [NOTE]);

  // Reads are logged without content: the class numbers and the one student opened.
  const access = await logs('staffAccessLogs', ids.temp);
  for (const row of access) {
    expect(Object.keys(row).filter(key => !LOG_KEYS.includes(key))).toEqual([]);
    expect(row.duty).toBe('temp-admin');
  }
  expect(
    access.find(row => row.action === 'excellence-overview' && row.classId === ids.classId),
  ).toMatchObject({ targetUid: null, count: 3 });
  expect(access.filter(row => row.action === 'temp-admin-student')).toEqual([
    expect.objectContaining({ classId: ids.classId, targetUid: ids.s3, count: 1 }),
  ]);
  expectNoContent(access);

  // The administrator sees the saved result read-only on 관리 이력 and cannot ask for numbers.
  const context = await browser.newContext();
  try {
    const adminPage = await context.newPage();
    await login(adminPage, ids.admin, 360, '운영자');
    await adminPage.evaluate(() => {
      location.hash = '#/admin/history';
    });
    const adminList = adminPage.locator('.excellence-admin');
    await expect(adminList.locator('.excellence-picked', { hasText: NAMES.s1 })).toContainText(
      NOTE,
    );
    await expect(adminList.locator('[data-excellence-action="pick"]')).toHaveCount(0);
    await expect(adminList.locator('input')).toHaveCount(0);
    await fits(adminPage);
    expect(await api(adminPage, { action: 'selections' })).toMatchObject({ status: 200 });
    expect(await api(adminPage, { action: 'overview' })).toMatchObject({
      status: 403,
      code: 'NOT_TEMP_ADMIN',
    });
  } finally {
    await context.close();
  }
});

test('a teacher without the duty or outside the period has no 우수작 선정 menu and the server refuses', async ({
  browser,
}) => {
  test.setTimeout(90000);
  const select = {
    action: 'select',
    kind: 'student',
    classId: ids.classId,
    uid: ids.s1,
    selected: true,
    note: '',
  };
  const recommend = {
    action: 'recommend',
    criteria: [CRITERION],
    classId: ids.classId,
    uids: [ids.s1],
  };
  const open = async (uid, width) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page, uid, width, '교사');
    await page.evaluate(() => {
      location.hash = '#/teacher/excellence';
    });
    return { context, page };
  };

  // A teacher with no duty at all.
  let { context, page } = await open(ids.plain, 360);
  try {
    await expect(page.locator('.excellence-page .access-note')).toHaveText(
      '임시 관리자로 지정되어 있지 않아요.',
    );
    await expect(page.locator('.main-nav a[href="#/teacher/excellence"]')).toHaveCount(0);
    await expect(page.locator('.excellence-table-wrap')).toHaveCount(0);
    await fits(page);
    for (const body of [
      { action: 'overview' },
      { action: 'overview-class', classId: ids.classId },
      recommend,
      { action: 'selections' },
      select,
    ])
      expect(await api(page, body)).toMatchObject({ status: 403, code: 'NOT_TEMP_ADMIN' });
  } finally {
    await context.close();
  }

  // A temporary administrator whose period ended yesterday.
  const ended = period(-10, -1);
  ({ context, page } = await open(ids.expired, 1440));
  try {
    await expect(page.locator('.excellence-page .access-note')).toHaveText(
      '임시 관리자 기간이 아니에요. 기간: ' + ended.startsOn + ' ~ ' + ended.endsOn,
    );
    await expect(page.locator('.main-nav a[href="#/teacher/excellence"]')).toHaveCount(0);
    await expect(page.locator('#excellence-step-rank')).toHaveCount(0);
    await fits(page);
    for (const body of [{ action: 'overview' }, recommend, select])
      expect(await api(page, body)).toMatchObject({ status: 403, code: 'PERIOD_CLOSED' });
    // A period that has not started yet is closed as well.
    await db.doc('staffAssignments/' + ids.expired).update({ tempAdmin: period(3, 10) });
    expect(await api(page, { action: 'overview-class', classId: ids.classId })).toMatchObject({
      status: 403,
      code: 'PERIOD_CLOSED',
    });
  } finally {
    await context.close();
  }

  // Nothing was read, logged or saved for either teacher.
  for (const uid of [ids.plain, ids.expired]) {
    expect(await logs('staffAccessLogs', uid)).toEqual([]);
    expect(await logs('staffChanges', uid)).toEqual([]);
  }
  const items = db.collection('excellenceSelections').doc(semesterOf().key).collection('items');
  expect((await items.doc('student_' + ids.s1).get()).exists).toBe(false);
});
