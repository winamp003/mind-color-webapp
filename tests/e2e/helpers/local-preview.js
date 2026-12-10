import { expect } from '@playwright/test';

export const syntheticImage = () => ({
  name: 'synthetic-scene.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  ),
});

export async function guardLocalPreview(page) {
  const forbidden = [],
    modules = [],
    errors = [];
  page.on('pageerror', () => errors.push('PAGE_ERROR'));
  page.on('request', request => {
    const url = new URL(request.url());
    if (
      url.pathname.includes('/src/firebase/') ||
      url.pathname.includes('/deps/firebase_') ||
      url.pathname === '/src/main.js' ||
      // Real-app modules split out of src/main.js live here and must never load in the demo.
      url.pathname.startsWith('/src/app/')
    )
      modules.push(url.pathname);
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)
    ) {
      forbidden.push('EXTERNAL_OR_API_REQUEST');
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return {
    assertSafe() {
      expect(forbidden).toEqual([]);
      expect(modules).toEqual([]);
      expect(errors).toEqual([]);
    },
    forbidden,
    modules,
    errors,
  };
}

export async function startDemo(page, role = 'student') {
  const label = { student: '학생으로 시작', teacher: '교사로 시작', admin: '관리자로 시작' }[role];
  await page.goto('/?demo=' + role);
  await page.getByRole('button', { name: label, exact: true }).click();
  await expect(page.locator('.account-role')).toContainText(
    role === 'student' ? '학생' : role === 'teacher' ? '교사' : '관리자',
  );
}
export async function openActivity(page, activity) {
  await page.locator('.activity-card[data-activity="' + activity + '"]').click();
  await expect(page).toHaveURL(new RegExp('student/' + activity + '(?:/[^/]+)?$'));
}
export async function expectHome(page) {
  await expect(page).toHaveURL(/student\/home$/);
  await expect(page.locator('.activity-card')).toHaveCount(5);
}
export async function saveActivity(page) {
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expectHome(page);
}
export async function returnHome(page) {
  await page.locator('[data-action="activity-home"]').click();
}
export async function expectNoOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(
    false,
  );
}
