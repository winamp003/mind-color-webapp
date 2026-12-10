import { test, expect } from '@playwright/test';
import { guardLocalPreview, startDemo, expectNoOverflow } from './helpers/local-preview.js';
import { readFile } from 'node:fs/promises';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const nav = async (page, role) => {
  const link = page.locator('.main-nav a[href="#/' + role + '/worksheets"]');
  await link.focus();
  await page.keyboard.press('Enter');
};
for (const width of [360, 768, 1440])
  test(
    'teacher registers, reviews, approves and downloads actual PDF at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page, 'teacher');
      await nav(page, 'teacher');
      await expect(page.locator('.worksheet-list-row')).toHaveCount(1);
      await page.getByRole('button', { name: '가상 샘플 채우기', exact: true }).click();
      await page.locator('#worksheet-original-form button[type="submit"]').click();
      await expect(page.locator('.worksheet-source-review')).toContainText('태양광');
      await page.locator('[data-ws-field="originalConfirmed"]').check();
      await page.locator('#worksheet-create-form button[type="submit"]').click();
      await expect(page.locator('#worksheet-plan-form')).toBeVisible();
      await expect(page).toHaveURL(new RegExp('teacher/worksheets$'));
      await page.getByRole('button', { name: '선택한 지원 요구로 근거 확인', exact: true }).click();
      await expect(page.locator('.worksheet-evidence-card')).toContainText('실제 논문 아님');
      await page.getByRole('button', { name: '이 적용 기준 승인', exact: true }).click();
      const row = page.locator('[data-plan-item="Q1"]');
      await row.locator('[name="include"]').check();
      await row.locator('[name="evidence"]').selectOption('LOCAL-EVIDENCE-ONLY');
      await page.locator('#worksheet-plan-form button[type="submit"]').click();
      await page.getByRole('button', { name: '계획에 따라 초안 생성', exact: true }).click();
      await expect(page.locator('.worksheet-comparison')).toHaveCount(1);
      await page.getByRole('button', { name: '개별 변경 승인', exact: true }).click();
      for (const field of ['curriculum', 'correctness', 'units', 'figures', 'noAnswerLeak'])
        await page.locator('#worksheet-approve-form [name="' + field + '"]').check();
      await page.locator('#worksheet-approve-form button[type="submit"]').click();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: '맞춤 학습지 PDF로 내려받기', exact: true }).click();
      const pdf = await download,
        bytes = await readFile(await pdf.path());
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(bytes.length).toBeGreaterThan(1000);
      await expect(page.locator('.worksheet-workspace')).toContainText(
        '온라인 배포 상태는 바뀌지 않았어요',
      );
      await page.getByRole('button', { name: '승인된 이 판본 학생별 배포', exact: true }).click();
      await expect(page.locator('.worksheet-workspace')).toContainText('대상 학생에게 배포했어요');
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );
test('student opens basic/custom approved files, downloads PDF, and sees safe separate consent feedback', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await page.setViewportSize({ width: 360, height: 1000 });
  await startDemo(page, 'student');
  await nav(page, 'student');
  await expect(page.locator('.worksheet-list-row')).toHaveCount(1);
  await page.getByRole('button', { name: '맞춤 학습지 보기', exact: true }).click();
  await expect(page.locator('.worksheet-learning-support')).toHaveCount(1);
  await page.getByRole('button', { name: '기본 학습지 보기', exact: true }).click();
  await expect(page.locator('.worksheet-learning-support')).toHaveCount(0);
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: '승인된 PDF로 내려받아 인쇄', exact: true }).click();
  expect((await readFile(await (await wait).path())).subarray(0, 5).toString()).toBe('%PDF-');
  await expectNoOverflow(page);
  await page.evaluate(() => {
    location.hash = '#/student/settings';
  });
  await expect(page.locator('#worksheet-consent-source')).toBeVisible();
  await page.locator('#worksheet-consent-source').selectOption('demo-shared-a');
  await page.getByRole('button', { name: '선택한 감정의 학습지 활용에 동의', exact: true }).click();
  await expect(page.locator('main')).toContainText('별도로 동의했어요');
  await page.getByRole('button', { name: '학습지 활용 동의 철회', exact: true }).click();
  await expect(page.locator('main')).toContainText('활용 동의를 철회했어요');
  safety.assertSafe();
});
test('demo worksheet memories are isolated across tabs and reloads', async ({ page, context }) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page, 'teacher');
  await nav(page, 'teacher');
  await expect(page.locator('.worksheet-list-row')).toHaveCount(1);
  await page.getByRole('button', { name: '가상 샘플 채우기', exact: true }).click();
  await page.locator('#worksheet-original-form button[type="submit"]').click();
  await expect(page.locator('.worksheet-source-review')).toBeVisible();
  await page.locator('[data-ws-field="originalConfirmed"]').check();
  await page.locator('#worksheet-create-form button[type="submit"]').click();
  await expect(page.locator('#worksheet-plan-form')).toBeVisible();
  await page.getByRole('button', { name: '목록 새로 확인', exact: true }).click();
  await expect(page.locator('.worksheet-list-row')).toHaveCount(2);
  const second = await context.newPage(),
    other = await guardLocalPreview(second);
  await startDemo(second, 'teacher');
  await nav(second, 'teacher');
  await expect(second.locator('.worksheet-list-row')).toHaveCount(1);
  other.assertSafe();
  await second.close();
  await page.reload();
  await page.getByRole('button', { name: '교사로 시작', exact: true }).click();
  await nav(page, 'teacher');
  await expect(page.locator('.worksheet-list-row')).toHaveCount(1);
  safety.assertSafe();
});
