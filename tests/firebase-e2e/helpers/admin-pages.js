import { expect } from '@playwright/test';

// Administrator areas are separate menu pages (오늘 할 일, 사용자, 학급, 연구 자료).
// Tests open them through the real navigation, the same way an administrator does.
export async function openAdminPage(page, path) {
  const link = page.locator(`.main-nav a[href="#/admin/${path}"]`);
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
}
