import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { studentConsentFixture } from '../fixtures/student-consent.js';
import { schoolInfoDone } from '../fixtures/school-info.js';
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
const app = initializeApp({ projectId }, 'expression-chat-tests');
const auth = getAuth(app),
  db = getFirestore(app);
const suggestion = '탁자 위에 둥근 접시가 하나 있어요.';
const corrected = '나무 탁자 위에 하얀 컵 하나가 있어요.';
const card = '편안해요',
  own = '조용히 기대돼요';
const color = '#A8BFCF',
  meaning = '잠시 쉬어 가는 색';
const choice = (page, field) => page.locator('#chat-context-' + field);
const go = (page, activity) => page.locator('[data-expression-go="' + activity + '"]');
const selectCard = page => page.locator('.emotion-card[data-emotion="' + card + '"]');

let uid, requests, expectedRecords;
test.beforeEach(async ({ page }) => {
  uid = 'expression-' + randomUUID();
  await auth.createUser({
    uid,
    email: uid + '@example.test',
    password: process.env.MIND_COLOR_TEST_PASSWORD,
  });
  await auth.setCustomUserClaims(uid, { role: 'student' });
  await db.doc('users/' + uid).set({ displayName: '가상 학생', ...schoolInfoDone() });
  await db.doc('studentConsents/' + uid).set(studentConsentFixture({ text: true, photo: true }));
  requests = { chats: [], photos: 0, unexpected: 0 };
  expectedRecords = 0;
  page.on('pageerror', () => requests.unexpected++);
  // Intercept the same-origin endpoints before any interaction. No real provider,
  // external hosts, requests to other functions, or persisted request diagnostics.
  await page.route('**/*', async route => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin === origin && request.method() === 'POST') {
      if (url.pathname === '/.netlify/functions/photo-analyze') {
        requests.photos++;
        const data = request.postDataJSON();
        if (
          !isDeepStrictEqual(Object.keys(data).sort(), ['consent', 'image']) ||
          data.consent !== true ||
          !data.image?.startsWith('data:image/jpeg;base64,')
        )
          requests.unexpected++;
        return route.fulfill({ json: { description: suggestion } });
      }
      if (url.pathname === '/.netlify/functions/chat') {
        const data = request.postDataJSON();
        const turns = requests.chats.push(data);
        // A test may hold the synthetic answer to observe the waiting state.
        await requests.hold;
        return route.fulfill({
          json: {
            acceptedMessage: data.message,
            question: '이 순간에 관해 어떤 이야기를 더 하고 싶나요?',
            turns,
            remaining: 8 - turns,
            continuation: 'synthetic-turn-' + turns,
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
    // A test may hold the request that starts listening to the student's records, so the
    // signed-in page keeps loading them.
    if (
      requests.data &&
      url.origin === 'http://127.0.0.1:8080' &&
      request.method() === 'POST' &&
      (request.postData() || '').includes('privateRecords')
    )
      await requests.data;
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
  expect(records.size, 'switching activities and chatting must not save a draft').toBe(
    expectedRecords,
  );
  expect(requests.unexpected).toBe(0);
});
test.afterAll(async () => deleteApp(app));

async function open(page, activity, width) {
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
  await page.locator('.activity-card[data-activity="' + activity + '"]').click();
  await expect(page.locator('#journal-save-form')).toHaveAttribute('data-activity', activity);
}
async function switchTo(page, activity) {
  await go(page, activity).press('Enter');
  if (activity === 'chat') {
    await expect(page).toHaveURL(/#\/student\/chat$/);
    await expect(page.locator('#chat-input')).toBeEditable();
  } else {
    await expect(page.locator('#journal-save-form')).toHaveAttribute('data-activity', activity);
  }
  await expect(page.locator('#activity-leave-dialog')).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
async function send(page, message, fields) {
  await expect(page.locator('#chat-consent')).toHaveCount(0);
  const turn = requests.chats.length + 1;
  await page.locator('#chat-input').fill(message);
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('.guide-message')).toHaveCount(turn);
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'false');
  expect(requests.chats.length).toBe(turn);
  // Assert an exact allowlist without emitting a payload, even on failure.
  expect(
    isDeepStrictEqual(requests.chats[turn - 1], { message, consent: true, ...fields }),
    'chat must send only the explicitly selected text and no photo bytes or filenames',
  ).toBe(true);
}
async function attach(page) {
  await page.locator('#photo-file').setInputFiles({
    name: 'synthetic-photo-must-not-leave.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await expect(page.locator('.photo-upload img')).toBeVisible();
  expect(requests.photos).toBe(0);
}
async function mark(page, field) {
  await expect(choice(page, field)).not.toBeChecked();
  await choice(page, field).check();
  await expect(choice(page, field)).toBeChecked();
}

test('color alone, Korean input and optional context only on the first turn', async ({ page }) => {
  await open(page, 'color', 360);
  await page.locator('[data-action="select-color"][data-color="' + color + '"]').click();
  await page.locator('#color-meaning').fill('');
  await composeKorean(page, page.locator('#color-meaning'), meaning);
  await switchTo(page, 'chat');
  await mark(page, 'colorName');
  expect(requests.chats.length).toBe(0);
  await send(page, '오늘은 이 색이 떠올라.', { context: { colorName: color + ' · ' + meaning } });
  await send(page, '아니, 그때와 지금은 달라.', { continuation: 'synthetic-turn-1' });
});

test('a single selected card is a complete expression', async ({ page }) => {
  await open(page, 'emotion', 360);
  await selectCard(page).click();
  await switchTo(page, 'chat');
  await mark(page, 'emotions');
  await send(page, '오늘은 이런 기분이야.', { context: { emotions: [card] } });
});

test('opting out before send removes all context', async ({ page }) => {
  await open(page, 'emotion', 768);
  await selectCard(page).click();
  await switchTo(page, 'chat');
  await mark(page, 'emotions');
  await choice(page, 'emotions').uncheck();
  await send(page, '그냥 이야기부터 해 볼게.', {});
});

test('a custom emotion can be sent without the selected card', async ({ page }) => {
  await open(page, 'emotion', 1440);
  await selectCard(page).click();
  await composeKorean(page, page.locator('#custom-emotion'), own);
  await page.locator('[data-action="add-emotion"]').click();
  await switchTo(page, 'chat');
  await expect(choice(page, 'emotions')).not.toBeChecked();
  await mark(page, 'ownEmotions');
  await send(page, '내 표현을 살펴볼래.', { context: { emotions: [own] } });
});

test('a photo alone is not chat context, and a corrected description requires confirmation and a separate choice', async ({
  page,
}) => {
  await open(page, 'photo', 360);
  await attach(page);
  await page.locator('[data-action="analyze-photo"]').click();
  await expect(page.locator('#photo-description')).toHaveValue(suggestion);
  await switchTo(page, 'chat');
  await expect(choice(page, 'photoDescription')).toHaveCount(0);
  await expect(page.locator('#chat-form')).not.toContainText(suggestion);
  await switchTo(page, 'photo');
  await expect(page.locator('#photo-description')).toHaveValue(suggestion);
  await page.locator('#photo-description').fill(corrected);
  await page.locator('[data-action="confirm-photo-description"]').click();
  await expect(page.locator('.photo-analysis')).toContainText(
    '이 사진을 고른 이유나 나에게 담긴 의미를 이야기하고 싶다면',
  );
  await switchTo(page, 'chat');
  await expect(page.locator('#chat-form')).toContainText(corrected);
  await mark(page, 'photoDescription');
  expect(requests.photos).toBe(1);
  expect(requests.chats.length).toBe(0);
  await send(page, '이 사진을 고른 이유를 생각해 볼래.', {
    context: { photoDescription: corrected },
  });
});

test('mixed drafts survive returning to edit and only an explicitly chosen passage is included', async ({
  page,
}) => {
  const fragment = '작은 컵을 내가 만들었어.';
  const text = '혼자만 보는 긴 이야기. '.repeat(30) + fragment + ' 나머지는 숨겨 둘래.';
  await open(page, 'write', 768);
  await page.locator('#journal-title').fill('제목은 공유하지 않아요');
  await page.locator('#journal-body').fill(text);
  await switchTo(page, 'photo');
  await attach(page);
  await page.locator('[data-action="write-photo-description"]').click();
  await page.locator('#photo-description').fill(corrected);
  await page.locator('[data-action="confirm-photo-description"]').click();
  await switchTo(page, 'color');
  await page.locator('[data-action="select-color"][data-color="' + color + '"]').click();
  await page.locator('#color-meaning').fill('처음 생각');
  await switchTo(page, 'emotion');
  await selectCard(page).click();
  await page.locator('#custom-emotion').fill(own);
  await page.locator('[data-action="add-emotion"]').click();
  await switchTo(page, 'chat');
  await mark(page, 'colorName');
  await switchTo(page, 'color');
  await expect(page.locator('#color-meaning')).toHaveValue('처음 생각');
  await page.locator('#color-meaning').fill(meaning);
  await switchTo(page, 'write');
  await expect(page.locator('#journal-body')).toHaveValue(text);
  await switchTo(page, 'chat');
  await page.locator('[data-expression-excerpt]').click();
  const source = page.locator('#expression-source');
  await expect(source).toHaveValue(text);
  await expect(source).toHaveJSProperty('readOnly', true);
  await source.evaluate((node, fragment) => {
    const start = node.value.indexOf(fragment);
    node.focus();
    node.setSelectionRange(start, start + fragment.length);
  }, fragment);
  await page.locator('[data-expression-apply]').click();
  for (const field of ['statement', 'ownEmotions', 'emotions', 'photoDescription', 'colorName'])
    await mark(page, field);
  expect(requests.photos).toBe(0);
  expect(requests.chats.length).toBe(0);
  await send(page, '내가 쓴 부분에 대해 이야기하고 싶어.', {
    context: {
      colorName: color + ' · ' + meaning,
      emotions: [card, own],
      statement: fragment,
      photoDescription: corrected,
    },
  });
});

test('a photo permission does not authorize sending text or selected expressions', async ({
  page,
}) => {
  await db.doc('studentConsents/' + uid).set(studentConsentFixture({ text: false, photo: true }));
  await open(page, 'write', 360);
  await page.locator('#journal-body').fill('내 이야기');
  await switchTo(page, 'chat');
  await expect(page.locator('#chat-consent')).toBeVisible();
  await mark(page, 'statement');
  await page.locator('#chat-input').fill('먼저 동의가 필요할까?');
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('.chat-panel .form-error')).toContainText('동의');
  expect(requests.chats.length).toBe(0);
});

test('writing alone offers its opening passage, sent only after it is checked', async ({
  page,
}) => {
  const body = '오늘은 짧게 한 줄만 적었어.';
  await open(page, 'write', 360);
  await page.locator('#journal-body').fill(body);
  await switchTo(page, 'chat');
  await expect(page.locator('#chat-form')).toContainText(body);
  await mark(page, 'statement');
  await send(page, '이 글로 시작할래.', { context: { statement: body } });
});

test('from home, a saved expression of today is offered only after opening the picker', async ({
  page,
}) => {
  expectedRecords = 1;
  await open(page, 'emotion', 1440);
  await selectCard(page).click();
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(/student\/home$/);
  await page.locator('.activity-card[data-activity="chat"]').click();
  await expect(page).toHaveURL(/#\/student\/chat$/);
  await expect(page.locator('#chat-input')).toBeEditable();
  await expect(choice(page, 'emotions')).toHaveCount(0);
  await page.locator('[data-expression-open]').press('Enter');
  await expect(choice(page, 'emotions')).toBeFocused();
  await expect(choice(page, 'photoDescription')).toHaveCount(0);
  await mark(page, 'emotions');
  await send(page, '저장한 감정을 이야기할래.', { context: { emotions: [card] } });
  await expect(page.locator('.chat-expression-options')).toHaveCount(0);
});

test('while the records still load, an unsent chat draft is guarded and the picker waits for them', async ({
  page,
}) => {
  // 2026-12-19: the chat page is usable while the records load, but its leave guard was armed
  // only after they loaded, so leaving then dropped the draft without asking.
  expectedRecords = 1;
  await open(page, 'emotion', 1440);
  await selectCard(page).click();
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(/student\/home$/);
  const loading = page.getByText('승인된 기록을 불러오고 있어요.');
  let release = () => {};
  const hold = () => (requests.data = new Promise(done => (release = done)));
  try {
    // The picker lists today's records, so a picker asked for while they load waits for them.
    await page.evaluate(() => (location.hash = '#/student/assist'));
    await expect(choice(page, 'emotions')).toBeVisible();
    hold();
    await page.reload();
    await expect(page.getByRole('heading', { name: '기록을 준비하고 있어요' })).toBeVisible();
    await expect(choice(page, 'emotions')).toHaveCount(0);
    release();
    await expect(choice(page, 'emotions')).toBeVisible();

    await page.evaluate(() => (location.hash = '#/student/chat'));
    await expect(page.locator('#chat-input')).toBeEditable();
    hold();
    await page.reload();
    await expect(page.locator('#chat-input')).toBeEditable();
    await expect(loading).toBeVisible();
    await expect(page.locator('.chat-expression-options')).toHaveCount(0);
    await page.locator('#chat-input').fill('아직 보내지 않은 말');
    await page.evaluate(() => (location.hash = '#/student/settings'));
    await expect(page.locator('#activity-leave-dialog')).toBeVisible();
    await page.locator('[data-action=activity-leave-cancel]').click();
    await expect(page.locator('#activity-leave-dialog')).not.toBeVisible();
    await expect(page).toHaveURL(/#\/student\/chat$/);
    await expect(loading).toBeVisible();
  } finally {
    release();
    requests.data = null;
  }
  await expect(loading).toHaveCount(0);
  await page.locator('[data-expression-open]').press('Enter');
  await expect(choice(page, 'emotions')).toBeVisible();
  await expect(page.locator('#chat-input')).toHaveValue('아직 보내지 않은 말');
  expect(requests.chats).toHaveLength(0);
});

test('changing class keeps an unsaved draft of another activity until the student resolves it', async ({
  page,
}) => {
  const classes = ['a', 'b'].map(name => 'expression-' + name + '-' + uid.slice(-12));
  const body = '아직 저장하지 않은 가상 글';
  const setup = db.batch();
  for (const id of classes) {
    setup.set(db.doc('classes/' + id), { name: '가상 학급 ' + id.slice(11, 12) });
    setup.set(db.doc('classes/' + id + '/members/' + uid), {
      role: 'student',
      status: 'active',
      displayName: '가상 학생',
    });
    setup.set(db.doc('users/' + uid + '/enrollments/' + id), {
      classId: id,
      className: '가상 학급 ' + id.slice(11, 12),
      role: 'student',
      status: 'active',
    });
  }
  await setup.commit();
  try {
    await open(page, 'write', 768);
    const selector = page.locator('#class-selector');
    await expect(selector).toBeVisible();
    const before = await selector.inputValue();
    expect(classes).toContain(before);
    await page.locator('#journal-body').fill(body);
    await switchTo(page, 'color');
    await selector.selectOption(classes.find(id => id !== before));
    await expect(page.locator('#toast')).toContainText('작성 중인 활동이 있어요');
    await expect(selector).toHaveValue(before);
    await switchTo(page, 'write');
    await expect(page.locator('#journal-body')).toHaveValue(body);
  } finally {
    const reset = db.batch();
    for (const id of classes) {
      reset.delete(db.doc('users/' + uid + '/enrollments/' + id));
      reset.delete(db.doc('classes/' + id + '/members/' + uid));
      reset.delete(db.doc('classes/' + id));
    }
    await reset.commit();
  }
});

test('a typed emotion counts without pressing add, and a full list stops the save instead of dropping it', async ({
  page,
}) => {
  const extra = '여덟 번째 마음';
  await open(page, 'emotion', 768);
  await composeKorean(page, page.locator('#custom-emotion'), own);
  await switchTo(page, 'chat');
  await expect(choice(page, 'ownEmotions')).toHaveCount(1);
  await expect(page.locator('.chat-expression-options')).toContainText(own);
  await switchTo(page, 'emotion');
  const chosen = page.locator('.selected-emotions .tag');
  await expect(chosen).toHaveText([own]);
  await expect(page.locator('#custom-emotion')).toHaveValue('');
  const cards = page.locator('.emotion-card');
  // 감정 카드 12개 (2026-12-23): the written word and six of the twelve cards make seven.
  await expect(cards).toHaveCount(12);
  for (let index = 0; index < 6; index++) await cards.nth(index).click();
  await expect(chosen).toHaveCount(7);
  await page.locator('#custom-emotion').fill(extra);
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page.locator('#toast')).toHaveText(
    '감정은 최대 7개까지 담을 수 있어요. 하나를 빼거나 입력한 말을 지워 주세요.',
  );
  await expect(page.locator('#journal-save-form')).toHaveAttribute('data-activity', 'emotion');
  await expect(page.locator('#custom-emotion')).toHaveValue(extra);
  await expect(chosen).toHaveCount(7);
});

test('the activity switch waits for the AI answer instead of silently cancelling the message', async ({
  page,
}) => {
  let release;
  requests.hold = new Promise(resolve => (release = resolve));
  await open(page, 'color', 360);
  await switchTo(page, 'chat');
  await page.locator('#chat-input').fill('천천히 답해 줘.');
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'true');
  await go(page, 'emotion').press('Enter');
  await expect(page.locator('#toast')).toHaveText('AI의 답을 받은 뒤 이동해 주세요.');
  await expect(page).toHaveURL(/#\/student\/chat$/);
  release();
  await expect(page.locator('.guide-message')).toHaveCount(1);
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'false');
  expect(requests.chats.length).toBe(1);
  await switchTo(page, 'emotion');
});
