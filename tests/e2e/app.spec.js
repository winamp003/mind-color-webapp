import { test, expect } from '@playwright/test';
test('설정이 없으면 모든 개인 경로를 차단하고 예전 로컬 기록을 표시하지 않는다', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'mind-color-demo-v1',
      JSON.stringify({
        version: 1,
        records: [
          {
            id: 'secret',
            title: '절대 노출하면 안 되는 기록',
            body: '개인 정보',
            studentId: 'student-01',
          },
        ],
      }),
    );
    localStorage.setItem('role', 'admin');
  });
  for (const path of [
    'student/home',
    'student/records',
    'student/record/secret',
    'teacher/shared',
    'admin',
  ]) {
    await page.goto(`/#/${path}`);
    await expect(page.getByRole('heading', { name: 'Firebase 설정이 필요해요' })).toBeVisible();
    await expect(page.locator('#app')).not.toContainText('절대 노출하면 안 되는 기록');
    await expect(page.getByRole('button', { name: '로그인', exact: true })).toHaveCount(0);
    await expect(page.locator('.role-switch')).toHaveCount(0);
  }
});
for (const width of [360, 768, 1440])
  test(`설정 안내 ${width}px 가독성과 가로 넘침`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Firebase 설정이 필요해요' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(
      false,
    );
    await page.screenshot({ path: testInfo.outputPath('configuration-gate.png'), fullPage: true });
    expect(errors).toEqual([]);
  });
