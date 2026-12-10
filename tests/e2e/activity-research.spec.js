import { test, expect } from '@playwright/test';
import {
  guardLocalPreview,
  startDemo,
  openActivity,
  saveActivity,
  expectHome,
  syntheticImage,
} from './helpers/local-preview.js';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

async function searchLocalReferences(page) {
  await page.locator('#research-toggle').click();
  await expect(page.locator('#research-search')).toBeDisabled();
  await expect(page.locator('#research-results')).toHaveCount(0);
  await page.locator('#research-consent').click();
  await expect(page.locator('#research-consent')).toBeChecked();
  await expect(page.locator('#research-results')).toHaveCount(0);
  await page.locator('#research-search').click();
  await expect(page.locator('#research-results .research-source').first()).toBeVisible();
  await expect(page.locator('#research-results blockquote').first()).not.toHaveText('');
  await expect(page.locator('.research-expression-question')).toContainText(
    '논문의 인용문이나 심리 진단이 아닙니다',
  );
}

test('color research is optional, uses the chosen meaning locally and never infers an emotion', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'color');
  await expect(page.locator('#research-toggle')).toBeDisabled();
  await expect(page.locator('#research-results')).toHaveCount(0);
  await page.locator('.color-option').first().click();
  await page.locator('#color-meaning').fill('나에게는 조용히 쉬고 싶은 색');
  await expect(page.locator('.activity-research')).toContainText('감정을 확정하지 않아요');
  await searchLocalReferences(page);
  await expect(page.locator('.research-local-context')).toContainText(
    '나에게는 조용히 쉬고 싶은 색',
  );
  await expect(page.locator('.demo-reference-notice')).toContainText(
    '실제 RAG 검색이나 API 호출이 아닙니다',
  );
  await saveActivity(page);
  await expect(page.locator('[data-activity="color"]')).toHaveClass(/is-complete/);
  await expect(page.locator('[data-activity="emotion"]')).not.toHaveClass(/is-complete/);
  safety.assertSafe();
});

test('photo references require the student-confirmed description and clear when the picture changes', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'photo');
  await page.locator('#photo-file').setInputFiles(syntheticImage());
  await expect(page.locator('.photo-upload img')).toBeVisible();
  await expect(page.locator('#research-toggle')).toBeDisabled();
  await page.locator('[data-action="write-photo-description"]').click();
  await page.locator('#photo-description').fill('책상 위에 내가 그린 종이와 연필이 있어요.');
  await expect(page.locator('#research-toggle')).toBeDisabled();
  await page.locator('[data-action="confirm-photo-description"]').click();
  await expect(page.locator('#research-toggle')).toBeEnabled();
  await searchLocalReferences(page);
  await expect(page.locator('.research-local-context')).toContainText('내가 그린 종이와 연필');
  await page
    .locator('#photo-file')
    .setInputFiles({ ...syntheticImage(), name: 'replacement-scene.png' });
  await expect(page.locator('#research-toggle')).toBeDisabled();
  await expect(page.locator('#research-results')).toHaveCount(0);
  await expect(page.locator('.research-local-context')).toHaveCount(0);
  safety.assertSafe();
});

test('multiple self-chosen emotions can use references without granting AI conversation consent', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'emotion');
  await page.locator('.emotion-card').nth(0).click();
  await page.locator('.emotion-card').nth(1).click();
  await expect(page.locator('.selected-emotions .tag')).toHaveCount(2);
  await expect(page.locator('#research-results')).toHaveCount(0);
  await searchLocalReferences(page);
  await saveActivity(page);
  await expect(page.locator('[data-activity="emotion"]')).toHaveClass(/is-complete/);
  await openActivity(page, 'chat');
  await expect(page.locator('#chat-consent')).not.toBeChecked();
  await expect(page.locator('#research-results')).toHaveCount(0);
  safety.assertSafe();
});

test('mock AI completes only after a consented conversation and marks the activity as tab-only', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'chat');
  await page.locator('[data-action="activity-chat-finish"]').click();
  await expectHome(page);
  await expect(page.locator('[data-activity="chat"]')).not.toHaveClass(/is-complete/);
  await openActivity(page, 'chat');
  await expect(page.locator('.demo-chat-notice')).toContainText('가상 AI 대화');
  await page.locator('#chat-input').fill('오늘 발표를 마쳐서 여러 마음이 들었어요.');
  await page.locator('#chat-form button[type="submit"]').click();
  await expect(page.locator('#chat-messages .chat-message')).toHaveCount(0);
  await page.locator('#chat-consent').click();
  await expect(page.locator('#chat-consent')).toHaveCount(0);
  await page.locator('#chat-form button[type="submit"]').click();
  await expect(page.locator('#chat-messages .chat-message')).toHaveCount(2);
  await expect(page.locator('#research-results')).toHaveCount(0);
  await page.locator('[data-action="activity-chat-finish"]').click();
  await expectHome(page);
  const card = page.locator('[data-activity="chat"]');
  await expect(card).toHaveClass(/is-complete/);
  await expect(card).toHaveClass(/is-temporary/);
  await expect(card).toContainText('이 탭');
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  safety.assertSafe();
});
