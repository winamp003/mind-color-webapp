import { test, expect } from '@playwright/test';
import { guardLocalPreview, startDemo, expectNoOverflow } from './helpers/local-preview.js';
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

async function expectDialogContained(page, selector) {
  const dialog = page.locator(selector);
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds.x).toBeGreaterThanOrEqual(-1);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual((await page.evaluate(() => innerWidth)) + 1);
}

for (const width of [360, 768, 1440])
  test(
    'teacher preview keeps shared-copy search and feedback local at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page, 'teacher');
      await expect(page.locator('.sidebar')).toHaveCount(0);
      await expect(page.locator('#teacher-student-list .data-table')).toBeVisible();
      await expectNoOverflow(page);
      const recordsNav = page.locator('.main-nav a[href="#/teacher/shared"]');
      await recordsNav.focus();
      await page.keyboard.press('Enter');
      const feedbackNav = page.locator('main a[href="#/teacher/feedback"]');
      await feedbackNav.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#teacher-search')).toBeVisible();
      await page.locator('#teacher-search').fill('없는 가상 기록');
      await expect(page.locator('.record-row')).toHaveCount(0);
      await page.locator('#teacher-search').fill('함께 나눈');
      await expect(page.locator('.record-row')).toHaveCount(1);
      await page
        .locator('#teacher-feedback')
        .fill('가상 피드백을 작성하고 자신의 표현을 다시 살펴보세요.');
      await page.locator('#feedback-form button[type="submit"]').click();
      // Stage 7: a sent comment joins the conversation above the form and the form is cleared
      // for the next one (comments are final, not an editable single field).
      await expect(page.locator('.teacher-talk .feedback-thread')).toContainText(
        '가상 피드백을 작성하고 자신의 표현을 다시 살펴보세요.',
      );
      await expect(page.locator('#teacher-feedback')).toHaveValue('');
      await expect(page.locator('#toast')).toContainText('가상 체험');
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );

for (const width of [360, 768, 1440])
  test(
    'administrator preview keeps user filters and change dialogs local at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page, 'admin');
      await expect(page.locator('.sidebar')).toHaveCount(0);
      // The administrator lands on the overview; each area is its own menu page.
      await expect(page.getByRole('heading', { name: '오늘 할 일', exact: true })).toBeVisible();
      await expect(page.locator('[data-admin-task]')).toHaveCount(3);
      await expect(page.locator('#admin-directory-section,#class-management-section')).toHaveCount(
        0,
      );
      await expectNoOverflow(page);
      const usersNav = page.locator('.main-nav a[href="#/admin/users"]');
      await usersNav.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: '사용자', exact: true })).toBeVisible();
      await expect(usersNav).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('.admin-directory-table')).toBeVisible();
      await expectNoOverflow(page);
      await page.locator('#admin-directory-search').fill('student-c@example.test');
      await page.locator('#admin-directory-search-form button[type="submit"]').click();
      await expect(page.locator('.admin-directory-table tbody tr')).toHaveCount(1);
      await page.locator('[data-action="account-management-open"]').click();
      await page.locator('#account-next-role').selectOption('teacher');
      await page.locator('#account-change-reason').selectOption({ index: 1 });
      await page.locator('#account-change-preview-form button[type="submit"]').click();
      await page.locator('#account-open-confirm').click();
      await expectDialogContained(page, '#account-change-confirm-dialog');
      await page.locator('#account-change-cancel').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#account-change-confirm-dialog')).toHaveCount(0);
      await page.locator('#account-open-confirm').click();
      await page.locator('#account-change-apply').click();
      await expect(page.locator('#account-change-result')).toContainText('교사');
      await expect(page.locator('#toast')).toContainText('가상 체험');
      await page.locator('.main-nav a[href="#/admin/classes"]').click();
      await expect(page.getByRole('heading', { name: '학급', exact: true })).toBeVisible();
      await expect(page.locator('#admin-directory-section')).toHaveCount(0);
      await page.locator('#class-create').click();
      await page.locator('#class-editor-name').fill('가상 확인용 학급');
      await page.locator('#class-editor-section').fill('9');
      await page.locator('#class-change-reason').selectOption({ index: 1 });
      await page.locator('#class-editor-preview').click();
      await page.locator('#class-open-confirm').click();
      await expectDialogContained(page, '#class-change-confirm-dialog');
      await page.keyboard.press('Escape');
      await expect(page.locator('#class-change-confirm-dialog')).toHaveCount(0);
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );

test('administrator preview cancels the class editor and opens teacher and student assignment', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page, 'admin');
  await page.locator('.main-nav a[href="#/admin/classes"]').click();
  await page.locator('[data-action="class-select"]').first().click();
  await page.locator('#class-edit').click();
  await expect(page.locator('#class-editor-form')).toBeVisible();
  await page.locator('[data-action="class-cancel-editor"]').click();
  await expect(page.locator('#class-editor-form')).toHaveCount(0);
  await page.locator('[data-action="class-assign-teacher"]').click();
  await expect(page.locator('#class-candidate-role')).toHaveValue('teacher');
  await expect(page.locator('#class-membership-mode')).toHaveValue('assign');
  await expect(page.locator('#class-change-reason')).toHaveValue('staff-change');
  await expect(page.locator('#class-candidate-query')).toBeFocused();
  await expect(page.locator('[data-class-candidate]').first()).toBeVisible();
  await page.locator('[data-action="class-assign-student"]').click();
  await expect(page.locator('#class-candidate-role')).toHaveValue('student');
  await expect(page.locator('#class-change-reason')).toHaveValue('staff-change');
  await expect(page.locator('[data-class-candidate]').first()).toBeVisible();
  safety.assertSafe();
});

for (const width of [360, 768, 1440])
  test(
    'administrator preview deletes only an empty class after reason, exact name and confirmation at ' +
      width +
      'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page, 'admin');
      await page.locator('.main-nav a[href="#/admin/classes"]').click();
      // A seeded class that has members offers closing but never deletion.
      await page.locator('[data-action="class-select"]').first().click();
      await expect(page.locator('#class-cleanup')).toBeVisible();
      await expect(page.locator('#class-delete-start')).toBeDisabled();
      await expect(page.locator('#class-close')).toBeEnabled();
      const name = '가상 삭제 확인 학급 ' + width;
      await page.locator('#class-create').click();
      await page.locator('#class-editor-name').fill(name);
      await page.locator('#class-editor-section').fill('7' + width);
      await page.locator('#class-change-reason').selectOption('class-setup');
      await page.locator('#class-editor-preview').click();
      await page.locator('#class-open-confirm').click();
      await page.locator('#class-change-apply').click();
      await expect(page.locator('#class-detail')).toContainText(name);
      const start = page.locator('#class-delete-start');
      await expect(start).toBeEnabled();
      await start.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#class-delete-form')).toBeVisible();
      await expect(page.locator('#class-membership')).toHaveCount(0);
      const preview = page.locator('#class-delete-preview');
      await expect(preview).toBeDisabled();
      await page.locator('#class-delete-reason').selectOption('created-by-mistake');
      await expect(preview).toBeDisabled();
      await page.locator('#class-delete-name').fill(name + ' 오타');
      await expect(preview).toBeDisabled();
      await page.locator('#class-delete-name').fill(name);
      await expect(preview).toBeEnabled();
      await preview.click();
      await expect(page.locator('#class-change-preview')).toContainText('변경 이력에 남습니다');
      await page.locator('#class-open-confirm').click();
      await expectDialogContained(page, '#class-change-confirm-dialog');
      await expect(page.locator('#class-change-confirm-dialog')).toContainText('되돌릴 수 없어요');
      await page.locator('#class-change-cancel').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#class-change-confirm-dialog')).toHaveCount(0);
      await expect(page.locator('#class-detail')).toContainText(name);
      await page.locator('#class-open-confirm').click();
      await page.locator('#class-change-apply').click();
      await expect(page.locator('#class-detail')).toHaveCount(0);
      await expect(page.locator('.class-management-list')).not.toContainText(name);
      await expect(page.locator('#class-history')).toContainText('학급 삭제');
      await expect(page.locator('#toast')).toContainText('가상 체험');
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );
