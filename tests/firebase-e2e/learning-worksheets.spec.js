import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import {
  createLearningWorksheetHandler,
  worksheetHash,
} from '../../server/learning-worksheet-core.mjs';
import { firebaseLearningWorksheetDependencies } from '../../server/learning-worksheet-firebase.mjs';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  prefix = 'worksheet-e2e-',
  cid = prefix + 'class',
  origin = 'http://127.0.0.1:5174';
const users = [
  ['teacher', 'teacher'],
  ['student', 'student'],
  ['other-student', 'student'],
  ['other-teacher', 'teacher'],
  ['admin', 'admin'],
].map(([key, role]) => ({ key, role, uid: prefix + key, email: prefix + key + '@example.test' }));
const user = key => users.find(v => v.key === key),
  studentUid = user('student').uid;
const privateCanary = 'WORKSHEET_PRIVATE_EMOTION_CANARY',
  reviewCanary = 'WORKSHEET_PRIVATE_MARKING_CANARY';
const provenance = {
  mock: true,
  edition: 'synthetic-test-only',
  page: '1',
  quote: 'SYNTHETIC_WORKSHEET_QUOTE_NOT_A_REAL_PAPER',
  documentHash: worksheetHash('synthetic-document'),
};
const provider = {
  async search() {
    return {
      mock: true,
      criteria: [{ id: 'MOCK-CRITERION', ...provenance }],
      evidence: [
        { id: 'MOCK-EVIDENCE', criterionId: 'MOCK-CRITERION', verified: true, ...provenance },
      ],
    };
  },
  async generate({ changes }) {
    return { changes: changes.map(c => ({ id: c.id, text: c.proposed })) };
  },
};
const checks = {
  curriculum: true,
  correctness: true,
  units: true,
  figures: true,
  noAnswerLeak: true,
};
let app, auth, db, handler;
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit synthetic loopback emulators required.');
  app = initializeApp({ projectId: project }, prefix + 'server');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const account of users) {
    try {
      await auth.deleteUser(account.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid: account.uid,
      email: account.email,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(account.uid, { role: account.role });
    if (account.uid === studentUid)
      await db.doc('studentConsents/' + studentUid).set(studentConsentFixture({ learning: true }));
  }
  await db
    .doc('classes/' + cid)
    .set({ name: 'Synthetic worksheet class', status: 'active', consentEpoch: 0 });
  for (const key of ['teacher', 'student', 'other-student']) {
    const account = user(key);
    await db
      .doc('classes/' + cid + '/members/' + account.uid)
      .set({ role: account.role, status: 'active' });
    await db
      .doc('users/' + account.uid + '/enrollments/' + cid)
      .set({ role: account.role, status: 'active' });
  }
  await db.doc('classes/' + cid + '/sharedRecords/shared-source').set({
    createdAt: new Date(),
    authorUid: studentUid,
    teacherEpoch: 0,
    emotions: ['가상 학생 직접 선택 감정'],
    body: 'SHARED_BODY_NOT_SEARCH_INPUT',
  });
  await db
    .doc('privateRecords/' + studentUid + '/records/private-only')
    .set({ body: privateCanary });
  handler = createLearningWorksheetHandler(
    firebaseLearningWorksheetDependencies({ servicesFactory: () => ({ auth, db }), provider }),
  );
});
test.afterAll(async () => {
  if (db) {
    const owned = await db.collection('learningWorksheets').where('classId', '==', cid).get(),
      assets = await db.collection('learningWorksheetAssets').where('classId', '==', cid).get(),
      operations = await db
        .collection('learningWorksheetOperations')
        .where('classId', '==', cid)
        .get();
    for (const snap of [owned, assets, operations])
      for (const doc of snap.docs) await doc.ref.delete();
    for (const account of users) {
      for (const doc of (await db.collection('learningDeliveries/' + account.uid + '/items').get())
        .docs)
        await doc.ref.delete();
      await db.doc('learningConsents/' + account.uid + '/classes/' + cid).delete();
      await db.doc('classes/' + cid + '/members/' + account.uid).delete();
      await db.doc('users/' + account.uid + '/enrollments/' + cid).delete();
      await db.doc('accountAccess/' + account.uid).delete();
    }
    await db.doc('classes/' + cid + '/sharedRecords/shared-source').delete();
    await db.doc('studentConsents/' + studentUid).delete();
    await db.doc('privateRecords/' + studentUid + '/records/private-only').delete();
    await db.doc('classes/' + cid).delete();
  }
  if (auth)
    for (const account of users)
      try {
        await auth.deleteUser(account.uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
  if (app) await deleteApp(app);
});
async function token(key) {
  const account = user(key),
    response = await fetch(
      'http://' +
        process.env.FIREBASE_AUTH_EMULATOR_HOST +
        '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: account.email,
          password: process.env.MIND_COLOR_TEST_PASSWORD,
          returnSecureToken: true,
        }),
      },
    );
  const result = await response.json();
  if (!response.ok || !result.idToken) throw Error('Synthetic worksheet login failed.');
  return result.idToken;
}
async function post(bearer, body, selectedHandler = handler) {
  const response = await selectedHandler(
    new Request(origin + '/api/learning-worksheets', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
      body: JSON.stringify({ classId: cid, ...body }),
    }),
  );
  return {
    status: response.status,
    data: response.headers.get('content-type')?.startsWith('application/json')
      ? await response.json()
      : null,
  };
}
async function create(bearer, { emotion = false } = {}) {
  const imported = await post(bearer, {
    action: 'import',
    kind: 'text',
    name: 'synthetic-worksheet.txt',
    text: 'Synthetic original. Required Q1 and ten points are preserved.',
    requestId: randomUUID(),
  });
  expect(imported.status).toBe(200);
  const base = {
    title: 'Synthetic worksheet',
    subject: 'Science',
    unit: 'Energy',
    fixed: {
      topic: 'Solar energy',
      learningObjectives: 'Explain the transformation.',
      achievementStandards: 'Give reasons.',
      coreContent: 'Light to electricity.',
      requiredTasks: 'Answer Q1 with both benefits and limitations.',
      assessmentCriteria: reviewCanary,
      points: '10',
      achievementLevel: 'Explain accurately.',
    },
    studentAssessment: 'Q1: 10 points.',
    items: [{ id: 'Q1', prompt: 'Explain benefits and limitations.', points: 10, answerLines: 6 }],
    editable: ['instruction'],
    source: {
      assetId: imported.data.asset.id,
      sha256: imported.data.asset.sha256,
      extractionConfirmed: true,
    },
  };
  const made = await post(bearer, {
    action: 'create',
    studentId: studentUid,
    base,
    support: {
      teacherNeeds: 'Teacher confirmed support',
      preferences: [],
      useEmotion: emotion,
      ...(emotion ? { emotionSourceId: 'shared-source' } : {}),
    },
    requestId: randomUUID(),
  });
  expect(made.status).toBe(200);
  return { bearer, sheet: made.data.worksheet };
}
async function mutate(ctx, action, extra = {}, selectedHandler = handler) {
  const result = await post(
    ctx.bearer,
    {
      action,
      worksheetId: ctx.sheet.id,
      revision: ctx.sheet.revision,
      requestId: randomUUID(),
      ...extra,
    },
    selectedHandler,
  );
  if (result.data?.worksheet) ctx.sheet = result.data.worksheet;
  return result;
}
async function ready(ctx) {
  expect((await mutate(ctx, 'search')).status).toBe(200);
  expect(
    (await mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' }))
      .status,
  ).toBe(200);
  expect(
    (
      await mutate(ctx, 'plan', {
        changes: [
          {
            id: 'change',
            itemId: 'Q1',
            field: 'instruction',
            proposed: 'Organize your observations before answering the original task.',
            reason: 'Synthetic workflow',
            method: 'Synthetic teacher-reviewed method',
            evidenceIds: ['MOCK-EVIDENCE'],
          },
        ],
      })
    ).status,
  ).toBe(200);
  expect((await mutate(ctx, 'generate')).status).toBe(200);
}
async function approve(ctx) {
  await ready(ctx);
  expect((await mutate(ctx, 'review', { changeId: 'change', decision: 'approved' })).status).toBe(
    200,
  );
  expect((await mutate(ctx, 'approve', { checks })).status).toBe(200);
}

test('fresh Auth roles and active class membership protect worksheet authoring', async () => {
  const bearer = await token('teacher');
  expect((await post(null, { action: 'list' })).status).toBe(401);
  for (const key of ['student', 'admin', 'other-teacher'])
    expect((await post(await token(key), { action: 'list' })).status).toBe(403);
  await auth.setCustomUserClaims(user('teacher').uid, { role: 'student' });
  try {
    expect((await post(bearer, { action: 'list' })).status).toBe(403);
  } finally {
    await auth.setCustomUserClaims(user('teacher').uid, { role: 'teacher' });
  }
  await db.doc('classes/' + cid + '/members/' + user('teacher').uid).update({ status: 'inactive' });
  try {
    expect((await post(bearer, { action: 'list' })).status).toBe(403);
  } finally {
    await db.doc('classes/' + cid + '/members/' + user('teacher').uid).update({ status: 'active' });
  }
});
test('approved versions publish once, isolate students and preserve private originals', async () => {
  const ctx = await create(await token('teacher'));
  expect((await mutate(ctx, 'publish')).status).toBe(409);
  expect((await post(ctx.bearer, { action: 'pdf', worksheetId: ctx.sheet.id })).status).toBe(409);
  await approve(ctx);
  const [first, second] = await Promise.all([mutate(ctx, 'publish'), mutate(ctx, 'publish')]);
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(first.data.deliveryId).toBe(second.data.deliveryId);
  const deliveryId = first.data.deliveryId,
    own = await post(await token('student'), { action: 'student-detail', deliveryId }),
    other = await post(await token('other-student'), { action: 'student-detail', deliveryId });
  expect(own.status).toBe(200);
  expect(other.status).toBe(404);
  expect(own.data.publicVersion.hash).toBe(ctx.sheet.approval.hash);
  expect(JSON.stringify(own.data)).not.toMatch(
    /WORKSHEET_PRIVATE|MOCK-EVIDENCE|mock|criterion|quote|teacherNeeds|reviewedBy/,
  );
  expect(
    (await db.doc('privateRecords/' + studentUid + '/records/private-only').get()).data().body,
  ).toBe(privateCanary);
  await mutate(ctx, 'review', {
    changeId: 'change',
    decision: 'edit',
    text: 'Teacher edited instruction',
  });
  expect((await mutate(ctx, 'publish')).status).toBe(409);
  expect(
    (await post(await token('student'), { action: 'student-detail', deliveryId, basic: true }))
      .status,
  ).toBe(200);
});
test('concurrent review edits reject the stale revision rather than losing either proposal', async () => {
  const ctx = await create(await token('teacher'));
  await ready(ctx);
  const revision = ctx.sheet.revision;
  const results = await Promise.all(
    ['approved', 'rejected'].map(decision =>
      post(ctx.bearer, {
        action: 'review',
        worksheetId: ctx.sheet.id,
        revision,
        requestId: randomUUID(),
        changeId: 'change',
        decision,
      }),
    ),
  );
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(results.find(r => r.status === 409).data.code).toBe('WORKSHEET_CHANGED');
});
test('consent withdrawal during generation aborts the transaction and permits a new no-emotion draft', async () => {
  const studentToken = await token('student');
  expect(
    (
      await post(studentToken, {
        action: 'consent',
        enabled: true,
        sourceId: 'shared-source',
        preferences: [],
        requestId: randomUUID(),
      })
    ).status,
  ).toBe(200);
  const ctx = await create(await token('teacher'), { emotion: true });
  expect((await mutate(ctx, 'search')).status).toBe(200);
  expect(
    (await mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' }))
      .status,
  ).toBe(200);
  expect(
    (
      await mutate(ctx, 'plan', {
        changes: [
          {
            id: 'change',
            itemId: 'Q1',
            field: 'instruction',
            proposed: 'Prepare first.',
            reason: 'Synthetic workflow',
            method: 'Synthetic method',
            evidenceIds: ['MOCK-EVIDENCE'],
          },
        ],
      })
    ).status,
  ).toBe(200);
  let revoked = false;
  const racingProvider = {
    ...provider,
    async generate(input) {
      if (!revoked) {
        revoked = true;
        await db
          .doc('learningConsents/' + studentUid + '/classes/' + cid)
          .update({ enabled: false });
      }
      return provider.generate(input);
    },
  };
  const racing = createLearningWorksheetHandler(
    firebaseLearningWorksheetDependencies({
      servicesFactory: () => ({ auth, db }),
      provider: racingProvider,
    }),
  );
  const result = await mutate(ctx, 'generate', {}, racing);
  expect(result.status).toBe(409);
  expect(result.data.code).toBe('LEARNING_CONSENT_REQUIRED');
  expect((await db.doc('learningWorksheets/' + ctx.sheet.id).get()).data().draft).toBeNull();
  const revised = await mutate(ctx, 'revise', {
    base: ctx.sheet.base,
    support: { teacherNeeds: 'No emotion support', preferences: [], useEmotion: false },
  });
  expect(revised.status).toBe(200);
});
test('role or account changes during a generation transaction prevent publication', async () => {
  const ctx = await create(await token('teacher'));
  await ready(ctx);
  await auth.updateUser(studentUid, { disabled: true });
  try {
    expect((await mutate(ctx, 'review', { changeId: 'change', decision: 'approved' })).status).toBe(
      403,
    );
  } finally {
    await auth.updateUser(studentUid, { disabled: false });
  }
  const lock = db.doc('adminLocks/account-management');
  await lock.set({ id: 'synthetic-worksheet-test-lock' });
  try {
    const blocked = await mutate(ctx, 'review', { changeId: 'change', decision: 'approved' });
    expect(blocked.status).toBe(409);
    expect(blocked.data.code).toBe('ACCOUNT_CHANGE_BUSY');
  } finally {
    await lock.delete();
  }
});

test('managed target gates fail closed while explicit legacy targets remain supported', async () => {
  const ctx = await create(await token('teacher')),
    ref = db.doc('accountAccess/' + studentUid),
    detail = () => post(ctx.bearer, { action: 'detail', worksheetId: ctx.sheet.id });
  const cases = [
    { claims: { role: 'student' }, gate: { blocked: false, role: 'student' } },
    { claims: { role: 'student', accessVersion: 'worksheet-v1' }, gate: null },
    {
      claims: { role: 'student', accessVersion: 'worksheet-v1' },
      gate: { blocked: false, role: 'student', version: 'worksheet-v1' },
    },
    {
      claims: { role: 'student', accessVersion: 'worksheet-v1' },
      gate: {
        blocked: false,
        role: 'student',
        version: 'worksheet-v1',
        minAuthTime: Math.floor(Date.now() / 1000) + 60,
      },
    },
  ];
  try {
    for (const value of cases) {
      await auth.setCustomUserClaims(studentUid, value.claims);
      if (value.gate) await ref.set(value.gate);
      else await ref.delete();
      const result = await detail();
      expect(result.status).toBe(403);
      expect(result.data.code).toBe('STUDENT_ACCESS_REQUIRED');
    }
    await auth.setCustomUserClaims(studentUid, { role: 'student', accessVersion: 'worksheet-v1' });
    await ref.set({
      blocked: false,
      role: 'student',
      version: 'worksheet-v1',
      minAuthTime: Math.floor(Date.now() / 1000) - 5,
    });
    expect((await detail()).status).toBe(200);
    await auth.setCustomUserClaims(studentUid, { role: 'student' });
    await ref.delete();
    expect((await detail()).status).toBe(200);
  } finally {
    await auth.setCustomUserClaims(studentUid, { role: 'student' });
    await ref.delete();
  }
});

test('authenticated teacher submits original and fixed content through the actual app without navigation or native reload', async ({
  page,
}) => {
  const errors = [],
    actions = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await page.route('https://**/*', route => route.abort());
  await page.route('**/.netlify/functions/learning-worksheets', async route => {
    const req = route.request(),
      headers = req.headers(),
      response = await handler(
        new Request(req.url(), { method: req.method(), headers, body: req.postData() }),
      );
    actions.push(JSON.parse(req.postData()).action);
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: user('teacher').email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText('교사');
  await page.locator('.main-nav a[href="#/teacher/worksheets"]').click();
  await expect(page.locator('.worksheet-registration')).toBeVisible();
  await page.getByRole('button', { name: '가상 샘플 채우기', exact: true }).click();
  await page.locator('[data-ws-field="studentId"]').selectOption(studentUid);
  await page.locator('#worksheet-original-form button[type="submit"]').click();
  await expect(page.locator('.worksheet-source-review')).toBeVisible();
  await page.locator('[data-ws-field="originalConfirmed"]').check();
  await page.locator('#worksheet-create-form button[type="submit"]').click();
  await expect(page.locator('#worksheet-plan-form')).toBeVisible();
  expect(actions).toContain('import');
  expect(actions).toContain('create');
  await expect(page).toHaveURL(new RegExp('teacher/worksheets$'));
  await expect(page.locator('.account-role')).toHaveText('교사');
  expect(errors).toEqual([]);
});
