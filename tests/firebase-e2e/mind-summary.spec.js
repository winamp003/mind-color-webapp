// Stage 6 in the real app (synthetic student, loopback emulators, mocked same-origin AI
// endpoints): research cards may inform the AI's first question, the student reviews
// "오늘의 마음 정리", and only a confirmed or edited summary is saved, privately.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { schoolInfoDone } from '../fixtures/school-info.js';
import { researchPaper } from '../fixtures/research.js';
import { composeKorean } from './helpers/korean-ime.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const projectId = 'demo-mind-color';
const origin = 'http://127.0.0.1:5174';
if (
  process.env.FIREBASE_PROJECT_ID !== projectId ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  process.env.CHAT_ALLOW_EMULATORS !== 'true' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Synthetic loopback emulators required.');
const app = initializeApp({ projectId }, 'mind-summary-tests');
const auth = getAuth(app),
  db = getFirestore(app);
// A syntactically valid synthetic reference; the mocked chat endpoint only checks it is echoed.
const reference = 'r1.' + 'e'.repeat(40) + '.' + 'm'.repeat(43);
const message = '시험이 끝나서 후련했어요. 그런데 결과가 걱정돼요';
const aiSummary = {
  mainEmotions: ['후련'],
  otherEmotions: ['걱정'],
  situation: '시험이 끝났어요',
  wish: '',
  summary: '시험이 끝나서 후련했지만 결과가 걱정돼요',
};
let uid, requests, expectedRecords, summaryReply;

test.beforeEach(async ({ page }) => {
  uid = 'summary-' + randomUUID();
  await auth.createUser({
    uid,
    email: uid + '@example.test',
    password: process.env.MIND_COLOR_TEST_PASSWORD,
  });
  await auth.setCustomUserClaims(uid, { role: 'student' });
  await db.doc('users/' + uid).set({ displayName: '가상 학생', ...schoolInfoDone() });
  await db.doc('studentConsents/' + uid).set(studentConsentFixture({ text: true, research: true }));
  requests = { chats: [], summaries: [], research: [], unexpected: 0 };
  expectedRecords = 0;
  summaryReply = { json: { summary: aiSummary, missing: ['wish'], dropped: 1, turns: 1 } };
  page.on('pageerror', () => requests.unexpected++);
  await page.route('**/*', async route => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin === origin && request.method() === 'POST') {
      const data = request.postDataJSON();
      if (url.pathname === '/.netlify/functions/research-search') {
        requests.research.push(data);
        return route.fulfill({
          json: {
            status: 'ok',
            sources: [researchPaper(1, { sourceVersion: 'fixture-v1' })],
            reference,
            referenceExpiresAt: Date.now() + 10 * 60_000,
          },
        });
      }
      if (url.pathname === '/.netlify/functions/chat') {
        if (data.mode === 'summary') {
          requests.summaries.push(data);
          return route.fulfill(summaryReply);
        }
        const turns = requests.chats.push(data);
        return route.fulfill({
          json: {
            acceptedMessage: data.message,
            question: '그 마음이 들었을 때 어떤 장면이 떠올랐나요?',
            turns,
            remaining: 8 - turns,
            continuation: 'synthetic-turn-' + turns,
            researchUsed: turns === 1 && data.research === reference,
          },
        });
      }
    }
    if (
      ![origin, 'http://127.0.0.1:9099', 'http://127.0.0.1:8080'].includes(url.origin) ||
      /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
    ) {
      requests.unexpected++;
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
});
test.afterEach(async () => {
  const records = await db.collection('privateRecords/' + uid + '/records').get();
  const batch = db.batch();
  for (const doc of records.docs) batch.delete(doc.ref);
  batch.delete(db.doc('users/' + uid));
  batch.delete(db.doc('studentConsents/' + uid));
  await batch.commit();
  await auth.deleteUser(uid);
  expect(records.size).toBe(expectedRecords);
  expect(requests.unexpected).toBe(0);
});
test.afterAll(async () => deleteApp(app));

async function openChat(page, width) {
  await page.setViewportSize({ width, height: 820 });
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: uid + '@example.test', password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await page.locator('.activity-card[data-activity="chat"]').click();
  await expect(page).toHaveURL(/#\/student\/chat$/);
  await expect(page.locator('#chat-input')).toBeEditable();
}
async function send(page, text) {
  const turn = requests.chats.length + 1;
  await page.locator('#chat-input').fill(text);
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('.guide-message')).toHaveCount(turn);
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'false');
}
async function savedRecords() {
  return (await db.collection('privateRecords/' + uid + '/records').get()).docs.map(doc =>
    doc.data(),
  );
}
const noHorizontalScroll = page =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const width of [360, 1440])
  test(`research reference, AI draft, edit with Korean input and private save at ${width}px`, async ({
    page,
  }) => {
    await openChat(page, width);
    // Research: only the fixed topic goes to search; the verified cards can then be attached.
    await page.locator('#research-toggle').press('Enter');
    await expect(page.locator('#research-topic')).toHaveCount(0);
    await page.locator('#research-search').press('Enter');
    await expect(page.locator('.research-results-heading')).toHaveText('연구에서 확인한 내용');
    expect(requests.research).toEqual([{ topic: 'expression', consent: true }]);
    await page.locator('[data-action="research-attach"]').press('Enter');
    await expect(page.locator('.research-attached')).toContainText('감정에 이름 붙이기와 정서조절');
    await send(page, message);
    expect(
      isDeepStrictEqual(requests.chats[0], { message, consent: true, research: reference }),
      'the first message carries only the research reference, never search results',
    ).toBe(true);
    await expect(page.locator('.guide-message span')).toHaveText('AI가 제안하는 질문');
    await expect(page.locator('.student-message span').first()).toHaveText('나의 표현');
    await expect(page.locator('.research-used-note')).toBeVisible();
    await expect(page.locator('[data-action="research-attach"]')).toHaveCount(0);
    // Searching again asks the server (its cache spares the File Search call); a started
    // conversation cannot take another research reference.
    await page.locator('#research-search').press('Enter');
    await expect(page.locator('#research-results')).toBeVisible();
    await expect(page.locator('.research-attach-note')).toContainText('일반적 경향을 참고');
    await expect(page.locator('[data-action="research-attach"]')).toHaveCount(0);
    expect(requests.research.length).toBe(2);
    expect(requests.chats.length).toBe(1);

    // The AI draft: four choices, the colour is never the AI's, and empty fields stay empty.
    await page.locator('[data-action="summary-request"]').press('Enter');
    await expect(page.locator('[data-action="summary-confirm"]')).toBeVisible();
    await expect(page.locator('#mind-summary')).toContainText('AI가 정리한 초안');
    expect(
      isDeepStrictEqual(requests.summaries[0], {
        mode: 'summary',
        consent: true,
        continuation: 'synthetic-turn-1',
      }),
    ).toBe(true);
    for (const label of [
      '내 마음과 맞아요',
      '조금 수정할래요',
      '더 이야기할래요',
      '저장하지 않을래요',
    ])
      await expect(page.locator('#mind-summary button', { hasText: label })).toBeVisible();
    await expect(page.locator('#mind-summary')).toContainText('저장한 마음색이 아직 없어요');
    await expect(page.locator('.mind-summary-prompt')).toHaveText(
      '이어서 생각해 볼 질문 · 지금 바라는 것이 있다면 무엇인가요?',
    );
    await expect(page.locator('#chat-form')).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);

    // "더 이야기할래요" returns to the conversation; asking again reuses the same draft.
    await page.locator('[data-action="summary-continue"]').press('Enter');
    await expect(page.locator('#chat-input')).toBeFocused();
    await page.locator('[data-action="summary-request"]').press('Enter');
    await expect(page.locator('[data-action="summary-confirm"]')).toBeVisible();
    expect(requests.summaries.length).toBe(1);

    // Edit: the student changes a field with Korean composition, then confirms.
    await page.locator('[data-action="summary-edit"]').press('Enter');
    await expect(page.locator('#mind-summary-mainEmotions')).toBeFocused();
    await page.locator('#mind-summary-wish').fill('');
    await composeKorean(page, page.locator('#mind-summary-wish'), '푹 쉬고 싶어요');
    await expect(page.locator('#mind-summary-wish')).toHaveValue('푹 쉬고 싶어요');
    await page.locator('#mind-summary-form button[type=submit]').press('Enter');
    await expect(page.locator('#mind-summary')).toContainText('내가 확인한 정리');
    await expect(
      page.locator('#journal-save-form[data-activity="chat"] button[type=submit]'),
    ).toBeFocused();
    expect(await savedRecords(), 'confirming does not save by itself').toEqual([]);
    await page
      .locator('#journal-save-form[data-activity="chat"] button[type=submit]')
      .press('Enter');
    await expect(page).toHaveURL(/#\/student\/home$/);
    expectedRecords = 1;
    const [record] = await savedRecords();
    expect(record.mindSummary).toEqual({
      v: 1,
      origin: 'edited',
      ...aiSummary,
      wish: '푹 쉬고 싶어요',
    });
    expect(Object.keys(record).sort()).toEqual(
      [
        'authorUid',
        'body',
        'color',
        'colorName',
        'createdAt',
        'date',
        'emotions',
        'mindSummary',
        'title',
        'updatedAt',
      ].sort(),
    );
    expect(JSON.stringify(record)).not.toContain('그 마음이 들었을 때');
    expect(JSON.stringify(record), 'the conversation itself is not saved').not.toContain(message);
    // A student without a class never gets a copy for a teacher.
    expect(
      (await db.collectionGroup('sharedRecords').where('authorUid', '==', uid).get()).size,
    ).toBe(0);
    expect((await db.collectionGroup('autoRecords').where('authorUid', '==', uid).get()).size).toBe(
      0,
    );
  });

test('declining saves nothing, and an AI failure leaves a manual summary', async ({ page }) => {
  await openChat(page, 768);
  await send(page, '오늘은 비가 와서 조용히 집에 있었어요');
  expect(requests.chats[0]).toEqual({
    message: '오늘은 비가 와서 조용히 집에 있었어요',
    consent: true,
  });
  await expect(page.locator('.research-used-note')).toHaveCount(0);
  await page.locator('[data-action="summary-request"]').press('Enter');
  await expect(page.locator('[data-action="summary-confirm"]')).toBeVisible();
  expect(requests.summaries.length).toBe(1);
  await page.locator('[data-action="summary-discard"]').press('Enter');
  await expect(page.locator('#mind-summary')).toHaveCount(0);
  await expect(page.locator('#chat-input')).toBeFocused();
  expect(await savedRecords()).toEqual([]);

  // A new turn changes the conversation, so the next summary is requested again and fails.
  await send(page, '조용해서 편했어요');
  summaryReply = {
    status: 503,
    json: { error: { code: 'NOT_CONFIGURED', message: 'AI 연결 설정이 준비되지 않았어요.' } },
  };
  await page.locator('[data-action="summary-request"]').press('Enter');
  await expect(page.locator('#mind-summary')).toContainText('내가 직접 쓰는 정리');
  await expect(page.locator('#mind-summary [role=alert]')).toContainText(
    '직접 적어서 정리할 수 있어요.',
  );
  await expect(page.locator('#mind-summary-mainEmotions')).toBeFocused();
  expect(requests.summaries.length).toBe(2);
  await page.locator('#mind-summary-form button[type=submit]').press('Enter');
  await expect(page.locator('#mind-summary [role=alert]')).toContainText('한 가지 이상');
  await page.locator('#mind-summary-mainEmotions').fill('편안함');
  await page.locator('#mind-summary-summary').fill('비 오는 날 집에서 조용히 쉬어서 편했어요');
  await page.locator('#mind-summary-form button[type=submit]').press('Enter');
  await page.locator('#journal-save-form[data-activity="chat"] button[type=submit]').press('Enter');
  await expect(page).toHaveURL(/#\/student\/home$/);
  expectedRecords = 1;
  const [record] = await savedRecords();
  expect(record.mindSummary).toEqual({
    v: 1,
    origin: 'manual',
    mainEmotions: ['편안함'],
    otherEmotions: [],
    situation: '',
    wish: '',
    summary: '비 오는 날 집에서 조용히 쉬어서 편했어요',
  });
  // The saved summary is shown in the student's own record.
  await page.goto(origin + '/#/student/records');
  await page.locator('.record-card[data-action="view-record"]').first().press('Enter');
  await expect(page.locator('.saved-mind-summary')).toContainText('내가 확인한 마음 정리');
  await expect(page.locator('.saved-mind-summary')).toContainText('학생이 직접 쓴 정리예요.');
});
