import { test, expect } from '@playwright/test';
import {
  guardLocalPreview,
  startDemo,
  openActivity,
  saveActivity,
  returnHome,
  expectHome,
  expectNoOverflow,
  syntheticImage,
} from './helpers/local-preview.js';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

test('independent activities save in a chosen order while earlier records remain private and intact', async ({
  page,
}) => {
  const network = await guardLocalPreview(page);
  await page.addInitScript(() => {
    localStorage.setItem('role', 'admin');
    localStorage.setItem(
      'mind-color-demo-v1',
      JSON.stringify({
        version: 1,
        records: [{ id: 'secret', title: 'NEVER_IMPORT_OLD_PRIVATE_DATA' }],
      }),
    );
  });
  await startDemo(page);
  await openActivity(page, 'emotion');
  await page.locator('.emotion-card').first().click();
  await saveActivity(page);
  await expect(page.locator('[data-activity="emotion"]')).toHaveClass(/is-complete/);
  await openActivity(page, 'write');
  await page.locator('#journal-title').fill('가상 학생의 독립 글');
  await page.locator('#journal-body').fill('다른 활동을 먼저 하지 않고 내 말로 표현했어요.');
  await saveActivity(page);
  await expect(page.locator('[data-activity="emotion"]')).toHaveClass(/is-complete/);
  await expect(page.locator('[data-activity="write"]')).toHaveClass(/is-complete/);
  await openActivity(page, 'color');
  await page.locator('.color-option').nth(1).click();
  await saveActivity(page);
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(3);
  await page.locator('.main-nav a[href="#/student/records"]').click();
  await expect(page.locator('.record-card')).toHaveCount(3);
  await page.locator('#record-search').fill('없는 가상 제목');
  await expect(page.locator('.record-card')).toHaveCount(0);
  await page.locator('#record-search').fill('가상 학생의 독립 글');
  await expect(page.locator('.record-card')).toHaveCount(1);
  await page.locator('#record-search').fill('');
  await page.locator('#record-filter').selectOption('shared');
  await expect(page.locator('.record-card')).toHaveCount(0);
  await page.locator('#record-filter').selectOption('all');
  await expect(page.locator('.record-card')).toHaveCount(3);
  await expect(page.locator('#app')).not.toContainText('NEVER_IMPORT_OLD_PRIVATE_DATA');
  network.assertSafe();
});

test('empty activities return home without forced steps or creating a record', async ({ page }) => {
  const network = await guardLocalPreview(page);
  await startDemo(page);
  for (const activity of ['photo', 'write', 'emotion', 'color', 'chat']) {
    await openActivity(page, activity);
    await expect(page.locator('.stepper,[aria-current="step"]')).toHaveCount(0);
    await returnHome(page);
    await expectHome(page);
    await expect(page.locator('#activity-leave-dialog[open]')).toHaveCount(0);
  }
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(0);
  await page.locator('.main-nav a[href="#/student/records"]').click();
  await expect(page.locator('.record-card')).toHaveCount(0);
  network.assertSafe();
});

test('a photo-only activity is held in this tab and cleared on reload', async ({ page }) => {
  const network = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'photo');
  await expect(page.locator('#camera-file')).toHaveAttribute('capture', 'environment');
  await page.locator('#camera-file').setInputFiles(syntheticImage());
  await expect(page.locator('.photo-upload img')).toBeVisible();
  await saveActivity(page);
  const card = page.locator('[data-activity="photo"]');
  await expect(card).toHaveClass(/is-complete/);
  await expect(card).toHaveClass(/is-temporary/);
  await expect(card).toContainText('이 탭');
  await card.click();
  await expect(page.locator('.photo-upload img')).toBeVisible();
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  await page.reload();
  await page.getByRole('button', { name: '학생으로 시작', exact: true }).click();
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(0);
  await page.locator('.main-nav a[href="#/student/records"]').click();
  await expect(page.locator('.record-card')).toHaveCount(0);
  network.assertSafe();
});

for (const width of [360, 768, 1440])
  test(
    'independent activity screens fit ' + width + 'px without runtime errors',
    async ({ page }) => {
      const network = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page);
      for (const activity of ['photo', 'color', 'write', 'emotion', 'chat']) {
        await openActivity(page, activity);
        await expect(page.locator('#main-content h1').first()).toBeVisible();
        await expect(page.locator('.stepper')).toHaveCount(0);
        await expectNoOverflow(page);
        await expect(page.getByRole('button', { name: '다음', exact: true })).toHaveCount(0);
        await returnHome(page);
        await expectHome(page);
      }
      network.assertSafe();
    },
  );
