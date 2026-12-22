import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { RESEARCH_SOURCES } from '../../server/research-sources.mjs';
// UI fixtures only; actual function HTTP integration is tested separately.
const student = { uid: 'research-ux-student', email: 'research-ux-student@example.test' };
const password = process.env.MIND_COLOR_TEST_PASSWORD;
const topics = [
  { id: 'self-understanding', label: '색상과 감정의 관계', source: 'colour-emotion' },
  { id: 'communication', label: '사진을 활용한 청소년 자기표현', source: 'photo-elicitation' },
  { id: 'expression', label: '감정에 이름 붙이기와 정서조절', source: 'emotion-naming' },
];
let adminApp;
function cardFor(id) {
  const source = RESEARCH_SOURCES.find(item => item.id === id);
  const { title, authors, year, journal, doi, url, claim, quote } = source.paper;
  return {
    title,
    authors,
    year,
    journal,
    doi,
    url,
    claim,
    quote,
    sourceVersion: 'ux-fixture-v1',
    edition: source.edition,
    scopeNote: source.scopeNote,
    licenceUrl: source.licenceUrl,
    ...(source.additionalEvidence.length ? { additionalEvidence: source.additionalEvidence } : {}),
  };
}
test.beforeAll(async () => {
  const local = /^(?:127\.0\.0\.1|localhost):\d+$/;
  if (
    !password ||
    !local.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '') ||
    !local.test(process.env.FIRESTORE_EMULATOR_HOST || '')
  )
    throw Error('Loopback Firebase emulator runner required.');
  adminApp = initializeApp({ projectId: 'demo-mind-color' }, 'research-ux-tests');
  const auth = getAuth(adminApp);
  try {
    await auth.createUser({ ...student, password });
  } catch (error) {
    if (error.code !== 'auth/uid-already-exists' && error.code !== 'auth/email-already-exists')
      throw error;
    await auth.updateUser(student.uid, { password });
  }
  await auth.setCustomUserClaims(student.uid, { role: 'student' });
  await getFirestore(adminApp)
    .doc('users/' + student.uid)
    .set({
      displayName: '가상 연구 UX 학생',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
});
test.beforeEach(async () => {
  await getFirestore(adminApp)
    .doc('studentConsents/' + student.uid)
    .set(studentConsentFixture());
});
test.afterAll(async () => {
  if (adminApp) await deleteApp(adminApp);
});
async function openChat(page) {
  await page.route('https://api.openai.com/**', route => route.abort('blockedbyclient'));
  await page.goto('/#/login');
  await page.getByLabel('이메일', { exact: true }).fill(student.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.account-role')).toHaveText('학생');
  await page.locator('.main-nav a[href="#/student/chat"]').click();
  await expect(page.locator('#chat-input')).toBeVisible();
}
// UI v4: on phones an activity editor hides the tab bar, so its own home button leads back.
async function leaveToHome(page) {
  const menu = page.locator('.main-nav a[href="#/student/home"]');
  if (await menu.isVisible()) await menu.click();
  else await page.locator('[data-action="activity-home"]').click();
  if (await page.locator('#activity-leave-dialog').isVisible())
    await page.locator('[data-action="activity-leave-discard"]').click();
  await expect(page).toHaveURL(new RegExp('student/home$'));
}
async function openTopic(page, topic) {
  await leaveToHome(page);
  const activity =
    topic.id === 'self-understanding'
      ? 'color'
      : topic.id === 'communication'
        ? 'photo'
        : 'emotion';
  await page.locator('.activity-card[data-activity="' + activity + '"]').click();
  if (activity === 'color') await page.locator('.color-option').first().click();
  if (activity === 'photo') {
    await page.locator('#photo-file').setInputFiles({
      name: 'synthetic-research-scene.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        'base64',
      ),
    });
    await expect(page.locator('.photo-upload img')).toBeVisible();
    await page.locator('[data-action="write-photo-description"]').click();
    await page.locator('#photo-description').fill('SYNTHETIC_LOCAL_DESCRIPTION_NOT_SENT_TO_SEARCH');
    await page.locator('[data-action="confirm-photo-description"]').click();
  }
  await expect(page.locator('#research-toggle')).toBeEnabled();
  await page.locator('#research-toggle').click();
  await expect(page.locator('#research-topic')).toHaveCount(0);
  await expect(page.locator('#research-search-form')).toContainText(topic.label);
}
async function checkBounds(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  const boxes = await page
    .locator('.research-panel,#research-consent,#research-search,.research-source')
    .evaluateAll(nodes =>
      nodes.map(node => {
        const r = node.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width, viewport: innerWidth };
      }),
    );
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(-1);
    expect(box.right).toBeLessThanOrEqual(box.viewport + 1);
    expect(box.width).toBeGreaterThan(0);
  }
}
async function checkChatInput(page) {
  let calls = 0,
    release,
    notify;
  const started = new Promise(resolve => {
      notify = resolve;
    }),
    pending = new Promise(resolve => {
      release = resolve;
    });
  await page.route('**/.netlify/functions/chat', async route => {
    const body = route.request().postDataJSON();
    const index = ++calls;
    if (index === 1) {
      notify();
      await pending;
      await route.fulfill({
        json: {
          question: '그 순간의 어떤 부분을 더 이야기하고 싶나요?',
          acceptedMessage: body.message,
          continuation: 'ux-only-continuation',
          turns: 1,
          remaining: 7,
        },
      });
    } else
      await route.fulfill({
        status: 503,
        json: { error: { message: '잠시 연결이 어려워요. 마음 기록은 계속 사용할 수 있어요.' } },
      });
  });
  try {
    await expect(page.locator('#chat-input')).toBeVisible();
    const consent = page.locator('#chat-consent');
    if (await consent.count()) {
      await consent.click();
      await expect(consent).toHaveCount(0);
    }
    const input = page.locator('#chat-input');
    await input.fill('첫째 줄');
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
    await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true });
    await input.dispatchEvent('keydown', { key: 'Enter', repeat: true, bubbles: true });
    expect(calls).toBe(0);
    await input.press('Shift+Enter');
    await expect(input).toHaveValue('첫째 줄\n');
    expect(calls).toBe(0);
    await input.fill('첫째 줄\n' + '가상 대화입니다. '.repeat(40));
    await input.press('Enter');
    await expect.poll(() => calls).toBe(1);
    await started;
    await expect(page.locator('#chat-request-status')).toContainText('답변 작성 중');
    await expect(page.locator('.pending-message')).toHaveCount(1);
    await expect(page.locator('#chat-input')).toHaveJSProperty('readOnly', true);
    await expect(page.getByRole('button', { name: '이야기 보내기' })).toBeDisabled();
    release();
    await expect(page.locator('.guide-message')).toHaveCount(1);
    const alignment = await page.locator('#chat-messages').evaluate(log => {
      const bounds = log.getBoundingClientRect(),
        student = log.querySelector('.student-message'),
        guide = log.querySelector('.guide-message'),
        a = student.getBoundingClientRect(),
        b = guide.getBoundingClientRect();
      return {
        left: bounds.left + log.clientLeft,
        right: bounds.left + log.clientLeft + log.clientWidth,
        studentLeft: a.left,
        studentRight: a.right,
        guideLeft: b.left,
        guideRight: b.right,
        studentAlign: getComputedStyle(student).alignSelf,
        guideAlign: getComputedStyle(guide).alignSelf,
      };
    });
    // At mobile width a long bubble may fill the container; preserve edge direction and containment.
    expect(['flex-end', 'flow-end']).toContain(alignment.studentAlign);
    expect(['flex-start', 'flow-start']).toContain(alignment.guideAlign);
    expect(Math.abs(alignment.studentRight - alignment.right)).toBeLessThan(1);
    expect(Math.abs(alignment.guideLeft - alignment.left)).toBeLessThan(1);
    expect(alignment.studentLeft).toBeGreaterThanOrEqual(alignment.left - 1);
    expect(alignment.guideRight).toBeLessThanOrEqual(alignment.right + 1);
    await expect
      .poll(() =>
        page
          .locator('#chat-messages')
          .evaluate(log => Math.abs(log.scrollHeight - log.clientHeight - log.scrollTop) < 3),
      )
      .toBe(true);
    await page.locator('#chat-input').fill('오류가 있어도 표현은 남겨 주세요.');
    await page.locator('#chat-input').press('Enter');
    await expect(page.locator('.chat-panel>.form-error')).toContainText('마음 기록은 계속');
    await expect(page.locator('#chat-input')).toHaveValue('오류가 있어도 표현은 남겨 주세요.');
    await expect(page.locator('.guide-message')).toHaveCount(1);
    expect(calls).toBe(2);
  } finally {
    release();
  }
}
for (const width of [360, 768, 1440])
  test('열린 연구 카드와 세 주제의 표시·배치를 확인한다 ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const calls = [];
    await page.route('**/.netlify/functions/research-search', async route => {
      const body = route.request().postDataJSON();
      expect(Object.keys(body).sort()).toEqual(['consent', 'topic']);
      expect(body.consent).toBe(true);
      const topic = topics.find(item => item.id === body.topic);
      expect(topic).toBeTruthy();
      calls.push(body.topic);
      await route.fulfill({ json: { status: 'ok', sources: [cardFor(topic.source)] } });
    });
    await openChat(page);
    for (const [index, topic] of topics.entries()) {
      await openTopic(page, topic);
      await expect(page.locator('#research-results')).toHaveCount(0);
      if (index === 0) await expect(page.locator('#research-search')).toBeDisabled();
      if (!(await page.locator('#research-consent').isChecked()))
        await page.locator('#research-consent').click();
      expect(calls.length).toBe(index);
      await page.locator('#research-search').click();
      const card = cardFor(topic.source);
      await expect(page.locator('.research-source')).toHaveCount(1);
      await expect(page.locator('.research-source h3')).toHaveText(card.title);
      for (const value of [
        card.authors.join(', '),
        String(card.year),
        card.journal,
        card.doi,
        card.quote,
        card.scopeNote,
      ])
        await expect(page.locator('.research-source')).toContainText(value);
      await expect(
        page.locator('.research-source a').filter({ hasText: '원문 보기' }),
      ).toHaveAttribute('href', card.url);
      if (topic.source === 'photo-elicitation')
        await expect(page.locator('.research-excerpt-note')).toContainText('개인정보 보호');
      if (topic.source === 'emotion-naming')
        await expect(page.locator('.research-source')).toContainText('성인');
      await checkBounds(page);
      const boxes = await page.locator('#research-search,.research-source').evaluateAll(nodes =>
        nodes.map(node => {
          const r = node.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom };
        }),
      );
      expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom);
    }
    expect(calls).toEqual(topics.map(topic => topic.id));
    if (width === 360) {
      await expect(page.locator('.main-nav')).toBeHidden();
      await leaveToHome(page);
      await page.locator('.main-nav a[href="#/student/chat"]').click();
      await checkChatInput(page);
    }
  });
test('연구 검색은 키보드로 열고 취소하며 재열기만으로 전송하지 않는다', async ({ page }) => {
  let calls = 0,
    release,
    notify;
  const started = new Promise(resolve => {
      notify = resolve;
    }),
    pending = new Promise(resolve => {
      release = resolve;
    });
  await page.route('**/.netlify/functions/research-search', async route => {
    calls++;
    notify();
    await pending;
    await route
      .fulfill({ json: { status: 'ok', sources: [cardFor('emotion-naming')] } })
      .catch(() => {});
  });
  try {
    await openChat(page);
    await page.locator('#research-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#research-topic')).toHaveCount(0);
    await expect(page.locator('#research-search-form')).toContainText(
      '감정에 이름 붙이기와 정서조절',
    );
    await page.keyboard.press('Tab');
    await expect(page.locator('#research-consent')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#research-consent')).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(page.locator('#research-search')).toBeFocused();
    expect(calls).toBe(0);
    await page.keyboard.press('Enter');
    await started;
    await expect(page.locator('#research-status')).toContainText('연구 근거를 확인하고 있어요');
    const cancel = page.locator('[data-action="research-cancel"]');
    await expect(cancel).toBeVisible();
    await cancel.focus();
    await page.keyboard.press('Enter');
    await expect(cancel).toHaveCount(0);
    await expect(page.locator('#research-results')).toHaveCount(0);
    await page.locator('#research-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#research-toggle')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#research-consent')).toBeChecked();
    expect(calls).toBe(1);
    release();
    await expect(page.locator('#research-results')).toHaveCount(0);
    await page.locator('#research-consent').uncheck();
    await expect(page.locator('#research-search')).toBeDisabled();
  } finally {
    release();
  }
});
