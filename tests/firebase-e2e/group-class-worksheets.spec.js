// 추가 기능 2 · 그룹별·학급별 감정 학습지 through the actual app (docs/ROADMAP_7_10_20261219.md D4:
// the AI proposes, the teacher decides). A homeroom teacher makes a class worksheet from the mock
// proposal (labelled 모의), and group worksheets after moving a student between groups; both are
// approved and published. Student copies carry no emotion word, group name or group reason.
// A subject teacher reaches only the classes of their subject assignment.
// The learning-worksheets endpoint is routed to a handler built here with the deterministic cohort
// mock (server/learning-cohort-mock.mjs), the same way tests/firebase-e2e/learning-worksheets.spec.js
// routes it: the Vite bridge has no cohort provider in the emulator run, so it would answer
// AI_NOT_CONFIGURED. No OpenAI request is made. Synthetic loopback accounts only.
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { EMOTIONS } from '../../src/data.js';
import { kstDateKey, schoolYearOf } from '../../src/school-roster.js';
import { createLearningWorksheetHandler } from '../../server/learning-worksheet-core.mjs';
import { firebaseLearningWorksheetDependencies } from '../../server/learning-worksheet-firebase.mjs';
import { createCohortMockProvider } from '../../server/learning-cohort-mock.mjs';
import { composeKorean } from './helpers/korean-ime.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color',
  origin = 'http://127.0.0.1:5174';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

const app = initializeApp({ projectId }, 'group-class-worksheets-e2e'),
  auth = getAuth(app),
  db = getFirestore(app);
const handler = createLearningWorksheetHandler(
  firebaseLearningWorksheetDependencies({
    servicesFactory: () => ({ auth, db }),
    cohortProvider: createCohortMockProvider(),
  }),
);
test.afterAll(async () => deleteApp(app));

// a, b, f chose 편안해요 and c, d chose 속상해요 with 감정 학습지 활용; e returned no paper consent.
const STUDENTS = [
  ['a', '가상 가온', '편안해요', true],
  ['b', '가상 나린', '편안해요', true],
  ['c', '가상 다솜', '속상해요', true],
  ['d', '가상 라온', '속상해요', true],
  ['e', '가상 마루', '기뻐요', false],
  ['f', '가상 바다', '편안해요', true],
];
const NAMES = Object.fromEntries(STUDENTS.map(([key, name]) => [key, name]));
const PRIVATE_CANARY = 'GCW_PRIVATE_RECORD_CANARY';
const GROUP_NAME = '탐구 모둠';
const SAMPLE_TITLE = '태양광 발전의 원리';
// Nothing a student copy may carry: emotion cards, mood memos, group names or why a group exists.
const STUDENT_COPY_FORBIDDEN = [
  ...EMOTIONS.map(item => item.label),
  '차분한 편',
  '조금 지친 편',
  '여러 마음이 섞인 편',
  '밝고 들뜬 편',
  GROUP_NAME,
  '그룹',
  '모의',
  'moodLabel',
  'cohort',
  PRIVATE_CANARY,
];
const LOG_KEYS = ['id', 'at', 'actorUid', 'duty', 'action', 'classId', 'targetUid', 'count'];
const DELIVERY_KEYS = [
  'active',
  'basicVersion',
  'classId',
  'id',
  'publicVersion',
  'publishedAt',
  'studentUid',
];
const email = uid => uid + '@example.test';
let ids, classNames;

test.beforeEach(async () => {
  const prefix = 'gcw-' + randomUUID().slice(0, 8);
  ids = {
    c1: prefix + '-room1',
    c2: prefix + '-room2',
    homeroom: prefix + '-homeroom',
    subject: prefix + '-subject',
    ...Object.fromEntries(STUDENTS.map(([key]) => [key, prefix + '-' + key])),
  };
  classNames = {
    c1: '가상 전기전자 1반 ' + prefix.slice(-4),
    c2: '가상 전기전자 2반 ' + prefix.slice(-4),
  };
  const people = [
    [ids.homeroom, 'teacher', '가상 담임 선생님'],
    [ids.subject, 'teacher', '가상 교과 선생님'],
    ...STUDENTS.map(([key, name]) => [ids[key], 'student', name]),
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
  for (const [key, section] of [
    ['c1', '1'],
    ['c2', '2'],
  ])
    batch.set(db.doc('classes/' + ids[key]), {
      name: classNames[key],
      grade: 11,
      year: schoolYearOf(),
      section,
      status: 'active',
      version: 1,
      consentEpoch: 0,
    });
  const join = (uid, role, displayName) => {
    batch.set(db.doc('classes/' + ids.c1 + '/members/' + uid), {
      role,
      status: 'active',
      displayName,
      updatedAt: now,
    });
    batch.set(db.doc('users/' + uid + '/enrollments/' + ids.c1), {
      classId: ids.c1,
      className: classNames.c1,
      role,
      status: 'active',
      updatedAt: now,
    });
    batch.set(db.doc('users/' + uid), { displayName, createdAt: now, updatedAt: now });
  };
  join(ids.homeroom, 'teacher', '가상 담임 선생님');
  for (const [key, name, emotion, consented] of STUDENTS) {
    const uid = ids[key];
    join(uid, 'student', name);
    batch.set(db.doc('studentConsents/' + uid), studentConsentFixture());
    // No grade or number: the group editor shows the name alone.
    batch.set(db.doc('schoolRoster/' + uid), {
      uid,
      role: 'student',
      name,
      source: 'fixture',
      updatedAt: Date.now(),
      updatedBy: 'fixture',
    });
    batch.set(db.doc('privateRecords/' + uid + '/records/' + uid + '-r1'), {
      title: '가상 비공개 기록',
      body: PRIVATE_CANARY,
      color: '#EACF88',
      colorName: '햇살 노랑',
      emotions: [emotion],
      authorUid: uid,
      date: kstDateKey(),
      createdAt: now,
      updatedAt: now,
    });
    if (consented)
      batch.set(db.doc('paperConsents/' + uid), {
        uid,
        schoolYear: schoolYearOf(),
        receivedOn: kstDateKey(),
        items: {
          homeroomRead: false,
          subjectEmotion: false,
          aiEvaluation: false,
          emotionWorksheet: true,
        },
        version: 1,
        updatedAt: Date.now(),
        updatedBy: 'fixture',
      });
  }
  // The subject teacher has no class membership: only the assignment for room 1.
  batch.set(db.doc('staffAssignments/' + ids.subject), {
    uid: ids.subject,
    subjects: [{ subject: '전기전자', classIds: [ids.c1] }],
    subjectClassIds: [ids.c1],
    counselor: false,
    tempAdmin: null,
    version: 1,
    updatedAt: Date.now(),
    updatedBy: 'fixture',
  });
  await batch.commit();
});

test.afterEach(async () => {
  const teachers = [ids.homeroom, ids.subject];
  const students = STUDENTS.map(([key]) => ids[key]);
  const everyone = [...teachers, ...students];
  for (const collection of [
    'learningWorksheets',
    'learningWorksheetAssets',
    'learningWorksheetOperations',
    'learningCohorts',
  ])
    for (const classId of [ids.c1, ids.c2]) {
      const rows = await db.collection(collection).where('classId', '==', classId).get();
      for (const doc of rows.docs) await doc.ref.delete();
    }
  const batch = db.batch();
  for (const uid of teachers) {
    const logs = await db.collection('staffAccessLogs').where('actorUid', '==', uid).get();
    for (const doc of logs.docs) batch.delete(doc.ref);
    batch.delete(db.doc('staffAssignments/' + uid));
  }
  for (const uid of everyone)
    for (const path of ['paperConsents/', 'schoolRoster/', 'studentConsents/', 'accountAccess/'])
      batch.delete(db.doc(path + uid));
  await batch.commit();
  for (const classId of [ids.c1, ids.c2]) await db.recursiveDelete(db.doc('classes/' + classId));
  for (const uid of everyone)
    for (const path of ['privateRecords/', 'users/', 'learningDeliveries/'])
      await db.recursiveDelete(db.doc(path + uid));
  await Promise.all(everyone.map(uid => auth.deleteUser(uid)));
});

async function routeWorksheets(page) {
  await page.route('https://**/*', route => route.abort());
  await page.route('**/.netlify/functions/learning-worksheets', async route => {
    const req = route.request();
    const response = await handler(
      new Request(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: req.postData(),
      }),
    );
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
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
const workspace = page => page.locator('.worksheet-workspace');
// The worksheet controller ignores a click while a request runs (request() returns null).
async function idle(page) {
  await expect(workspace(page)).toHaveAttribute('aria-busy', 'false');
}
async function press(locator) {
  await expect(locator).toBeEnabled();
  await locator.press('Enter');
}
async function openWorksheets(page) {
  const link = page.locator('.main-nav a[href="#/teacher/worksheets"]');
  await expect(link).toBeVisible();
  await link.press('Enter');
  // The homeroom class is loaded first (the individual registration needs it).
  await expect(page.locator('.worksheet-registration')).toBeVisible();
  await idle(page);
}
async function chooseAudience(page, kind) {
  const option = page.locator('#worksheet-audience-' + kind);
  await press(option);
  await expect(option).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#cohort-class')).toHaveValue(ids.c1);
  await idle(page);
}
const askAi = page => press(page.getByRole('button', { name: 'AI 제안 받기', exact: true }));
async function createFromNewOriginal(page) {
  await press(page.locator('button[data-action="worksheet-cohort-base"][data-mode="new"]'));
  const registration = page.locator('#worksheet-registration');
  await expect(registration).toBeFocused();
  await expect(registration).toContainText('바탕이 될 원본 등록');
  // A group or class original has no single target student.
  await expect(registration.locator('[data-ws-field="studentId"]')).toHaveCount(0);
  await press(registration.getByRole('button', { name: '가상 샘플 채우기', exact: true }));
  await press(page.locator('#worksheet-original-form button[type="submit"]'));
  const review = page.locator('.worksheet-source-review');
  await expect(review).toBeVisible();
  await idle(page);
  const confirm = review.locator('[data-ws-field="originalConfirmed"]');
  await confirm.press('Space');
  await expect(confirm).toBeChecked();
  await press(page.locator('#worksheet-create-form button[type="submit"]'));
  const sheets = page.locator('#cohort-sheets');
  await expect(sheets).toBeVisible();
  await expect(sheets).toBeInViewport();
  await idle(page);
  return sheets;
}
async function openSheet(page, label, target) {
  const row = page.locator('#cohort-sheets li', { hasText: label });
  await press(row.getByRole('button', { name: '열기', exact: true }));
  const detail = page.locator('#worksheet-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toBeInViewport();
  await expect(detail).toContainText('대상: ' + target);
  await idle(page);
}
// 원본 그대로: the six teacher checks, then a separate publish. Checkboxes by keyboard.
async function approveAndPublish(page, count) {
  const form = page.locator('#worksheet-assist-approve-form');
  await expect(form).toBeVisible();
  const boxes = form.locator('input[type="checkbox"]');
  await expect(boxes).toHaveCount(6);
  for (let index = 0; index < 6; index++) await boxes.nth(index).press('Space');
  for (let index = 0; index < 6; index++) await expect(boxes.nth(index)).toBeChecked();
  await press(form.locator('button[type="submit"]'));
  await expect(workspace(page)).toContainText('교사 최종 승인을 기록했어요.');
  await idle(page);
  await press(page.getByRole('button', { name: '승인된 판본을 학생에게 배포', exact: true }));
  await expect(workspace(page)).toContainText(
    '승인된 이 판본을 학생 ' + count + '명에게 배포했어요.',
  );
  await idle(page);
}
async function token(uid) {
  const response = await fetch(
    'http://' +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: email(uid),
        password: process.env.MIND_COLOR_TEST_PASSWORD,
        returnSecureToken: true,
      }),
    },
  );
  const result = await response.json();
  if (!response.ok || !result.idToken) throw Error('Synthetic worksheet login failed.');
  return result.idToken;
}
// Direct handler calls with the emulator token; only status and the stable code are compared.
async function post(bearer, body) {
  const response = await handler(
    new Request(origin + '/.netlify/functions/learning-worksheets', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        authorization: 'Bearer ' + bearer,
      },
      body: JSON.stringify(body),
    }),
  );
  const data = response.headers.get('content-type')?.startsWith('application/json')
    ? await response.json()
    : null;
  return { status: response.status, code: data?.code ?? '', data };
}
async function cohortRun(owner, kind) {
  const rows = await db.collection('learningCohorts').where('classId', '==', ids.c1).get();
  const runs = rows.docs
    .map(doc => doc.data())
    .filter(run => run.ownerUid === owner && run.kind === kind);
  expect(runs).toHaveLength(1);
  return runs[0];
}
async function deliveries(key) {
  const rows = await db.collection('learningDeliveries/' + ids[key] + '/items').get();
  return rows.docs.map(doc => doc.data());
}
function expectStudentCopy(delivery) {
  expect(Object.keys(delivery).sort()).toEqual(DELIVERY_KEYS);
  expect(delivery.classId).toBe(ids.c1);
  expect(delivery.publicVersion.title).toBe(SAMPLE_TITLE);
  const text = JSON.stringify(delivery);
  for (const word of [...STUDENT_COPY_FORBIDDEN, ...Object.values(NAMES)])
    expect(text).not.toContain(word);
}
async function cohortLogs(uid) {
  const rows = await db.collection('staffAccessLogs').where('actorUid', '==', uid).get();
  return rows.docs.map(doc => doc.data()).filter(row => row.action === 'worksheet-cohort');
}
function expectNoPersonal(value) {
  const text = JSON.stringify(value);
  for (const word of [...Object.values(NAMES), PRIVATE_CANARY]) expect(text).not.toContain(word);
}

test('homeroom teacher makes a class worksheet from the 모의 proposal, approves and publishes it by keyboard', async ({
  page,
}) => {
  test.setTimeout(180000);
  const errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await routeWorksheets(page);
  await login(page, ids.homeroom, 1440, '교사');
  await openWorksheets(page);
  await chooseAudience(page, 'class');
  const picker = page.locator('#cohort-class');
  await expect(picker.locator('option[value="' + ids.c1 + '"]')).toContainText('담임');
  await expect(picker.locator('option[value="' + ids.c2 + '"]')).toHaveCount(0);
  await askAi(page);

  const result = page.locator('#cohort-result');
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(result).toContainText('함께한 학생 5명 · 기본 학습지 1명');
  // Only cards chosen by students with 감정 학습지 활용; e's card is not counted.
  await expect(result.locator('.cohort-bar-label')).toHaveText(['편안해요', '속상해요']);
  await expect(result.locator('.cohort-bar-value')).toHaveText(['3명', '2명']);
  await expect(result).not.toContainText('기뻐요');
  const proposal = result.locator('.cohort-proposal');
  await expect(proposal.locator('.cohort-mock')).toHaveText('모의 제안 · 실제 AI 아님');
  await expect(proposal).toContainText('차분한 편');
  await expect(proposal).toContainText('추천: 활동 카드');
  await expect(page.locator('#cohort-mood')).toHaveValue('차분한 편');
  await expect(page.locator('#cohort-preset-class')).toHaveValue('activity-card');
  for (const name of Object.values(NAMES)) await expect(result).not.toContainText(name);
  await fits(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(result).toBeVisible();
  await fits(page);

  // The teacher decides: the original as it is instead of the proposed activity cards.
  await page.locator('#cohort-preset-class').selectOption('original');
  const sheets = await createFromNewOriginal(page);
  await expect(workspace(page)).toContainText('학습지 1개를 만들었어요.');
  await expect(sheets.locator('li')).toHaveText([/학급 전체 · 원본 그대로 · 반 전체/]);
  await expect(result).toContainText('분위기 메모: 차분한 편 · 학습지 형태: 원본 그대로');
  await fits(page);

  await openSheet(page, '학급 전체', '학급 전체 · 지금 학급의 모든 학생');
  await approveAndPublish(page, 6);
  await fits(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await fits(page);

  const run = await cohortRun(ids.homeroom, 'class');
  expect(run).toMatchObject({
    duty: 'homeroom',
    period: 'week',
    counts: { included: 5, basic: 1 },
    proposal: {
      origin: 'mock',
      class: { moodLabel: '차분한 편', preset: 'activity-card' },
    },
    decision: {
      moodLabel: '차분한 편',
      preset: 'original',
      edits: { source: 'ai-reviewed', moodLabel: false, preset: true },
      savedBy: ids.homeroom,
    },
  });
  expect(run.distribution.map(row => row.emotion)).toEqual(['편안해요', '속상해요']);
  expect(run.worksheets).toHaveLength(1);
  expectNoPersonal(run);
  // Every active student of the class receives the class worksheet, with or without the form.
  for (const [key] of STUDENTS) {
    const list = await deliveries(key);
    expect(list).toHaveLength(1);
    expectStudentCopy(list[0]);
  }
  const logs = await cohortLogs(ids.homeroom);
  expect(logs).toEqual([
    expect.objectContaining({ duty: 'homeroom', classId: ids.c1, targetUid: null, count: 5 }),
  ]);
  for (const row of logs) {
    expect(Object.keys(row).filter(key => !LOG_KEYS.includes(key))).toEqual([]);
    expectNoPersonal(row);
  }
  expect(errors).toEqual([]);
});

test('homeroom teacher moves a student between groups and publishes; no group or emotion reaches a student', async ({
  page,
  browser,
}) => {
  test.setTimeout(240000);
  const errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await routeWorksheets(page);
  await login(page, ids.homeroom, 360, '교사');
  await openWorksheets(page);
  await chooseAudience(page, 'group');
  await askAi(page);

  const result = page.locator('#cohort-result');
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(result).toContainText('함께한 학생 5명 · 기본 학습지 1명');
  await expect(result.locator('.cohort-mock')).toHaveText('모의 제안 · 실제 AI 아님');
  await expect(result.locator('.cohort-proposal')).toContainText(
    '그룹 2개로 나누자고 제안했어요. 바꿔도 돼요.',
  );
  const groups = page.locator('#cohort-groups fieldset.cohort-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0).locator('legend')).toHaveText('그룹 1');
  await expect(groups.nth(1).locator('legend')).toHaveText('그룹 2');
  await expect(groups.nth(0).locator('.cohort-members li')).toHaveCount(3);
  await expect(groups.nth(1).locator('.cohort-members li')).toHaveCount(2);
  for (const key of ['a', 'b', 'f']) await expect(groups.nth(0)).toContainText(NAMES[key]);
  for (const key of ['c', 'd']) await expect(groups.nth(1)).toContainText(NAMES[key]);
  // Why a group was formed is shown to the teacher only.
  await expect(groups.nth(0)).toContainText('함께 고른 감정 · 선생님만 봐요: 편안해요');
  await expect(groups.nth(1)).toContainText('함께 고른 감정 · 선생님만 봐요: 속상해요');
  await expect(page.locator('#cohort-preset-g1')).toHaveValue('activity-card');
  await expect(page.locator('#cohort-preset-g2')).toHaveValue('friendly');
  // The student without the form gets the basic worksheet: no reason, no way to move them.
  const basic = page.locator('.cohort-basic .cohort-members li');
  await expect(basic).toHaveCount(1);
  await expect(basic).toHaveText(NAMES.e);
  await expect(page.locator('.cohort-basic select')).toHaveCount(0);
  await expect(page.locator('#cohort-move-' + ids.e)).toHaveCount(0);
  for (const index of [0, 1]) await expect(groups.nth(index)).not.toContainText(NAMES.e);
  await fits(page);

  // The server keeps the same rules: e can never be placed by emotion, names stay neutral.
  let run = await cohortRun(ids.homeroom, 'group');
  expect(run).toMatchObject({ duty: 'homeroom', revision: 1, proposal: { origin: 'mock' } });
  expect(run.proposal.groups.map(group => group.common)).toEqual([['편안해요'], ['속상해요']]);
  expectNoPersonal(run);
  const bearer = await token(ids.homeroom);
  const attempt = groups =>
    post(bearer, {
      action: 'cohort-create',
      classId: ids.c1,
      requestId: randomUUID(),
      runId: run.id,
      revision: run.revision,
      decision: { groups, basic: [] },
    });
  expect(
    await attempt([
      { id: 'g1', name: '그룹 1', members: [ids.b, ids.f, ids.e], preset: 'original' },
      { id: 'g2', name: '그룹 2', members: [ids.a, ids.c, ids.d], preset: 'original' },
    ]),
  ).toMatchObject({ status: 409, code: 'COHORT_MEMBER_NOT_ALLOWED' });
  expect(
    await attempt([
      { id: 'g1', name: '편안 모둠', members: [ids.a, ids.b, ids.f], preset: 'original' },
      { id: 'g2', name: '그룹 2', members: [ids.c, ids.d], preset: 'original' },
    ]),
  ).toMatchObject({ status: 400, code: 'COHORT_GROUP_NAME_INVALID' });
  run = await cohortRun(ids.homeroom, 'group');
  expect(run.revision).toBe(1);
  expect(run.worksheets).toEqual([]);

  // The teacher moves a into the second group, names the first group and keeps the original.
  await page.locator('#cohort-move-' + ids.a).selectOption('g2');
  await expect(groups.nth(1)).toContainText(NAMES.a);
  await expect(groups.nth(0)).not.toContainText(NAMES.a);
  await expect(groups.nth(0).locator('.cohort-members li')).toHaveCount(2);
  const nameField = page.locator('#cohort-name-g1');
  await nameField.fill('');
  await composeKorean(page, nameField, GROUP_NAME);
  await page.locator('#cohort-preset-g1').selectOption('original');
  await page.locator('#cohort-preset-g2').selectOption('original');
  const sheets = await createFromNewOriginal(page);
  await expect(workspace(page)).toContainText('학습지 3개를 만들었어요.');
  await expect(sheets.locator('li')).toHaveText([
    new RegExp(GROUP_NAME + ' · 원본 그대로 · 학생 2명'),
    /그룹 2 · 원본 그대로 · 학생 3명/,
    /기본 학습지 · 원본 그대로 · 학생 1명/,
  ]);
  await fits(page);

  run = await cohortRun(ids.homeroom, 'group');
  const [first, second] = run.decision.groups;
  expect(first).toMatchObject({ id: 'g1', name: GROUP_NAME, preset: 'original' });
  expect([...first.members].sort()).toEqual([ids.b, ids.f].sort());
  expect(second).toMatchObject({ id: 'g2', name: '그룹 2', preset: 'original' });
  expect([...second.members].sort()).toEqual([ids.a, ids.c, ids.d].sort());
  expect(run.decision.basic).toEqual([ids.e]);
  expect(run.decision.edits).toMatchObject({
    source: 'ai-reviewed',
    groups: [
      { id: 'g1', added: false, members: true, preset: true, name: true },
      { id: 'g2', added: false, members: true, preset: true, name: false },
    ],
    removed: [],
    movedToBasic: 0,
  });
  expectNoPersonal(run);

  // C34: d's 감정 학습지 활용 ends before the publish, without a save through the staff server
  // (as when the school year ends). The publish gives d the original instead of the group copy.
  await db.doc('paperConsents/' + ids.d).update({ 'items.emotionWorksheet': false });
  await openSheet(page, '그룹 2', '그룹 2 · 학생 3명 · 원본 그대로');
  await approveAndPublish(page, 2);
  await expect(workspace(page)).toContainText('1명은 기본 학습지(원본)로 받았어요.');
  await openSheet(page, '기본 학습지', '기본 학습지 · 학생 1명 · 원본 그대로');
  await approveAndPublish(page, 1);
  await fits(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await fits(page);

  for (const key of ['a', 'c', 'd', 'e']) {
    const list = await deliveries(key);
    expect(list).toHaveLength(1);
    expectStudentCopy(list[0]);
  }
  // The first group's worksheet was never published.
  for (const key of ['b', 'f']) expect(await deliveries(key)).toEqual([]);
  // d holds the original under an id of the run, and the run no longer links d to group 2.
  const [late] = await deliveries('d');
  expect(late.id).toMatch(/^delivery-late-[0-9a-f]{32}$/);
  expect(late.publicVersion.id).toBe(late.id.replace(/^delivery-/, ''));
  expectStudentCopy(late);
  run = await cohortRun(ids.homeroom, 'group');
  expect(run.memberUids).not.toContain(ids.d);
  expect(run.members.included).not.toContain(ids.d);
  for (const group of [...run.proposal.groups, ...run.decision.groups])
    expect(group.members).not.toContain(ids.d);
  expect(run.decision.basic).toEqual([ids.e, ids.d]);
  expect(run.late).toEqual([]);
  expectNoPersonal(run);

  // The student opens the copy: no group name, emotion or reason on the page.
  const context = await browser.newContext();
  try {
    const student = await context.newPage();
    student.on('pageerror', () => errors.push('PAGE_ERROR'));
    await routeWorksheets(student);
    await login(student, ids.a, 360, '학생');
    const link = student.locator('.main-nav a[href="#/student/worksheets"]');
    await expect(link).toBeVisible();
    await link.press('Enter');
    const own = workspace(student);
    await expect(own).toContainText(SAMPLE_TITLE);
    await press(own.getByRole('button', { name: '맞춤 학습지 보기', exact: true }));
    await expect(
      own.getByRole('button', { name: '승인된 PDF로 내려받아 인쇄', exact: true }),
    ).toBeVisible();
    const text = await own.innerText();
    for (const word of [...STUDENT_COPY_FORBIDDEN, ...Object.values(NAMES)])
      expect(text).not.toContain(word);
    await fits(student);
  } finally {
    await context.close();
  }
  expect(errors).toEqual([]);
});

test('a subject teacher starts a class worksheet from 수업 분위기 and reaches only the assigned class', async ({
  page,
}) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await routeWorksheets(page);
  await login(page, ids.subject, 1440, '교사');
  const mood = page.locator('.main-nav a[href="#/teacher/mood"]');
  await expect(mood).toBeVisible();
  await expect(page.locator('.main-nav a[href="#/teacher/homeroom"]')).toHaveCount(0);
  await mood.press('Enter');
  const make = page.locator('button[data-action="worksheet-cohort-from-mood"]');
  await expect(make).toHaveAttribute('data-class-id', ids.c1);
  await press(make);
  await expect(page).toHaveURL(/#\/teacher\/worksheets$/);
  await expect(page.locator('#worksheet-audience-class')).toHaveAttribute('aria-pressed', 'true');
  const picker = page.locator('#cohort-class');
  await expect(picker).toHaveValue(ids.c1);
  await expect(picker.locator('option:not([value=""])')).toHaveCount(1);
  await expect(picker.locator('option[value="' + ids.c1 + '"]')).toContainText('전기전자 수업');
  await idle(page);
  await fits(page);

  await page.setViewportSize({ width: 360, height: 800 });
  await askAi(page);
  const result = page.locator('#cohort-result');
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(result.locator('.cohort-mock')).toHaveText('모의 제안 · 실제 AI 아님');
  await expect(result).toContainText('함께한 학생 5명 · 기본 학습지 1명');
  await fits(page);

  const run = await cohortRun(ids.subject, 'class');
  expect(run).toMatchObject({ duty: 'subject', proposal: { origin: 'mock' } });
  expectNoPersonal(run);
  expect(await cohortLogs(ids.subject)).toEqual([
    expect.objectContaining({ duty: 'subject', classId: ids.c1, targetUid: null, count: 5 }),
  ]);

  const bearer = await token(ids.subject);
  const rooms = await post(bearer, { action: 'cohort-rooms' });
  expect(rooms.status).toBe(200);
  expect(rooms.data.rooms).toEqual([
    expect.objectContaining({ id: ids.c1, duties: ['subject'], subjects: ['전기전자'] }),
  ]);
  const listed = await post(bearer, { action: 'list', classId: ids.c1 });
  expect(listed.status).toBe(200);
  for (const sheet of listed.data.worksheets) expect(sheet.cohort).toBeTruthy();
  const start = classId =>
    post(bearer, {
      action: 'cohort-start',
      classId,
      requestId: randomUUID(),
      kind: 'class',
      period: 'week',
    });
  // A class outside the subject assignment.
  expect(await post(bearer, { action: 'list', classId: ids.c2 })).toMatchObject({
    status: 403,
    code: 'CLASS_ACCESS_REQUIRED',
  });
  expect(await start(ids.c2)).toMatchObject({ status: 403, code: 'CLASS_ACCESS_REQUIRED' });
  // The assignment ends: room 1 closes too.
  await db.doc('staffAssignments/' + ids.subject).delete();
  expect(await start(ids.c1)).toMatchObject({ status: 403, code: 'CLASS_ACCESS_REQUIRED' });
  expect(await post(bearer, { action: 'list', classId: ids.c1 })).toMatchObject({
    status: 403,
    code: 'CLASS_ACCESS_REQUIRED',
  });
  const after = await post(bearer, { action: 'cohort-rooms' });
  expect(after.status).toBe(200);
  expect(after.data.rooms).toEqual([]);
  expect(await cohortLogs(ids.subject)).toHaveLength(1);
  expect(errors).toEqual([]);
});
