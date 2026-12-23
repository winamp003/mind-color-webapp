import { studentConsentFixture } from '../fixtures/student-consent.js';
import { schoolInfoDone } from '../fixtures/school-info.js';
import { test, expect } from '@playwright/test';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { dateKey } from '../../src/data.js';
import { decodeRecordContent } from '../../src/domain.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
if (
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Loopback Auth and Firestore emulators required.');
const app = initializeApp({ projectId: 'demo-mind-color' }, 'independent-ui-tests');
const auth = getAuth(app),
  db = getFirestore(app);
const students = {
  a: { uid: 'ui-activity-student-a', email: 'ui-activity-a@example.test' },
  b: { uid: 'ui-activity-student-b', email: 'ui-activity-b@example.test' },
};
const image = {
  name: 'synthetic-activity.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  ),
};
const collection = key =>
  db.collection('privateRecords').doc(students[key].uid).collection('records');
const recordData = (overrides = {}) => ({
  authorUid: students.a.uid,
  title: '보존할 가상 기록',
  body: '기존 글과 감정은 그대로 유지해야 합니다.',
  color: '#A8BFCF',
  colorName: '원래 선택한 색',
  emotions: ['편안해요'],
  date: dateKey(),
  createdAt: Timestamp.now(),
  updatedAt: Timestamp.now(),
  ...overrides,
});

test.beforeAll(async () => {
  for (const student of Object.values(students)) {
    try {
      await auth.createUser({ ...student, password: process.env.MIND_COLOR_TEST_PASSWORD });
    } catch (error) {
      if (!['auth/uid-already-exists', 'auth/email-already-exists'].includes(error.code))
        throw error;
      await auth.updateUser(student.uid, {
        password: process.env.MIND_COLOR_TEST_PASSWORD,
        disabled: false,
      });
    }
    await auth.setCustomUserClaims(student.uid, { role: 'student' });
    await db.doc('studentConsents/' + student.uid).set(studentConsentFixture());
    await db.doc('users/' + student.uid).set({
      displayName: '독립 활동 가상 학생',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      ...schoolInfoDone(),
    });
  }
});

async function guard(page) {
  const forbidden = [],
    errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (
      !['127.0.0.1', 'localhost'].includes(u.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(u.pathname)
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
async function login(page) {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: '오늘의 마음색에 로그인' })).toBeVisible();
  await page.getByLabel('이메일', { exact: true }).fill(students.a.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(process.env.MIND_COLOR_TEST_PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.access-error')).toHaveCount(0);
}
async function open(page, name) {
  await page.locator('.activity-card[data-activity="' + name + '"]').click();
  await expect(page).toHaveURL(new RegExp('student/' + name + '(?:/[^/]+)?$'));
}
async function saveHome(page) {
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(/student\/home$/);
  await expect(page.locator('.activity-card')).toHaveCount(5);
}
async function removeCreated(baseline) {
  for (const doc of (await collection('a').get()).docs)
    if (!baseline.has(doc.id)) await doc.ref.delete();
}

test('authenticated students independently save writing, emotions and color without replacing prior records', async ({
  page,
}) => {
  const safe = await guard(page),
    baseline = new Set((await collection('a').get()).docs.map(doc => doc.id));
  try {
    await login(page);
    await open(page, 'write');
    const title = '독립 글 ' + crypto.randomUUID(),
      body = '색이나 사진을 먼저 고르지 않고 작성한 가상 글입니다.';
    await page.locator('#journal-title').fill(title);
    await page.locator('#journal-body').fill(body);
    await saveHome(page);
    const writeHref = await page.locator('[data-activity="write"]').getAttribute('href');
    const writeId = decodeURIComponent(writeHref.split('/').at(-1)),
      savedWriting = (await collection('a').doc(writeId).get()).data();
    await open(page, 'emotion');
    const labels = [];
    for (const index of [0, 1]) {
      labels.push(await page.locator('.emotion-card').nth(index).getAttribute('data-emotion'));
      await page.locator('.emotion-card').nth(index).click();
    }
    await saveHome(page);
    await open(page, 'color');
    const color = await page.locator('.color-option').nth(2).getAttribute('data-color');
    await page.locator('.color-option').nth(2).click();
    await page.locator('#color-meaning').fill('내가 직접 정한 가상 의미');
    await saveHome(page);
    await expect(page.locator('[data-activity="write"]')).toHaveAttribute('href', writeHref);
    await expect(page.locator('.activity-card.is-complete')).toHaveCount(3);
    const result = await collection('a').get(),
      created = result.docs
        .filter(doc => !baseline.has(doc.id))
        .map(doc => decodeRecordContent(doc.data()));
    expect(created).toHaveLength(3);
    expect(created.some(record => record.title === title && record.body === body)).toBe(true);
    expect(
      created.some(
        record =>
          record.emotions.length === 2 && labels.every(label => record.emotions.includes(label)),
      ),
    ).toBe(true);
    expect(
      created.some(
        record => record.color === color && record.colorName === '내가 직접 정한 가상 의미',
      ),
    ).toBe(true);
    expect((await collection('a').doc(writeId).get()).data()).toEqual(savedWriting);
    safe();
  } finally {
    await removeCreated(baseline);
  }
});

test('editing an existing color preserves its other fields and never exposes another student private record', async ({
  page,
}) => {
  const safe = await guard(page),
    id = 'ui-mixed-' + crypto.randomUUID(),
    foreignId = 'ui-foreign-' + crypto.randomUUID();
  const own = collection('a').doc(id),
    foreign = collection('b').doc(foreignId),
    baseline = new Set((await collection('a').get()).docs.map(doc => doc.id));
  await own.set(recordData());
  await foreign.set(
    recordData({
      authorUid: students.b.uid,
      title: 'OTHER_STUDENT_PRIVATE_KEEP',
      body: '다른 학생의 원본은 현재 학생에게 제공하지 않습니다.',
    }),
  );
  const before = (await own.get()).data(),
    foreignBefore = (await foreign.get()).data();
  try {
    await login(page);
    await open(page, 'color');
    await expect(page).toHaveURL(new RegExp('/color/' + id + '$'));
    const color = await page.locator('.color-option').nth(3).getAttribute('data-color');
    await page.locator('.color-option').nth(3).click();
    await page.locator('#color-meaning').fill('수정한 색의 의미');
    await saveHome(page);
    const after = (await own.get()).data();
    expect(after.color).toBe(color);
    expect(after.colorName).toBe('수정한 색의 의미');
    for (const key of ['authorUid', 'title', 'body', 'emotions', 'date', 'createdAt'])
      expect(after[key]).toEqual(before[key]);
    expect((await collection('a').get()).docs.filter(doc => !baseline.has(doc.id))).toHaveLength(1);
    await page.goto('/#/student/record/' + foreignId);
    await expect(page.getByRole('heading', { name: '기록을 찾을 수 없어요' })).toBeVisible();
    await expect(page.locator('#app')).not.toContainText('OTHER_STUDENT_PRIVATE_KEEP');
    await expect(page.locator('#app')).not.toContainText(foreignBefore.body);
    expect((await foreign.get()).data()).toEqual(foreignBefore);
    safe();
  } finally {
    await removeCreated(baseline);
    await foreign.delete();
  }
});

test('a confirmed photo activity stays in tab memory and leaves existing Firestore records unchanged', async ({
  page,
}) => {
  const safe = await guard(page),
    id = 'ui-photo-baseline-' + crypto.randomUUID(),
    ref = collection('a').doc(id),
    baseline = new Set((await collection('a').get()).docs.map(doc => doc.id));
  await ref.set(recordData({ color: '#E9ECE7', colorName: '기존 기록 색' }));
  const before = (await ref.get()).data();
  try {
    await login(page);
    await open(page, 'photo');
    await page.locator('#photo-file').setInputFiles(image);
    await expect(page.locator('.photo-upload img')).toBeVisible();
    await page.locator('[data-action="write-photo-description"]').click();
    await page.locator('#photo-description').fill('책상 위 종이와 연필을 직접 확인했어요.');
    await page.locator('[data-action="confirm-photo-description"]').click();
    await saveHome(page);
    await expect(page.locator('[data-activity="photo"]')).toHaveClass(/is-complete/);
    await expect(page.locator('[data-activity="photo"]')).toHaveClass(/is-temporary/);
    await expect(page.locator('[data-activity="photo"]')).toContainText('이 탭');
    const after = await collection('a').get();
    expect(after.docs.filter(doc => !baseline.has(doc.id)).map(doc => doc.id)).toEqual([id]);
    expect((await ref.get()).data()).toEqual(before);
    await page.reload();
    await expect(page.locator('.account-role')).toHaveText('학생');
    await expect(page.locator('.activity-card')).toHaveCount(5);
    await expect(page.locator('[data-activity="photo"]')).not.toHaveClass(/is-complete/);
    expect((await ref.get()).data()).toEqual(before);
    safe();
  } finally {
    await removeCreated(baseline);
  }
});
