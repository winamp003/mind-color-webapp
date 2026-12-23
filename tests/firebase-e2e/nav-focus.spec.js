// A keyboard user keeps their place on a header link while late answers redraw the page.
// Right after a teacher signs in, the classes, the staff duties and other answers arrive one by
// one and each redraws #app (header included). Before the 2026-12-22 fix the focused header
// link was replaced and focus fell to <body>, so Enter did nothing; that made
// group-class-worksheets.spec.js fail now and then (docs/FLAKY_NAV_FOCUS_20261222.md).
// The staff-duty answer is held here so the redraw happens at a known moment.
// Synthetic loopback accounts only (scripts/seed-emulator.mjs).
import { test, expect } from '@playwright/test';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const origin = 'http://127.0.0.1:5174';
if (
  process.env.FIREBASE_PROJECT_ID !== 'demo-mind-color' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw Error('Explicit local demo environment required.');

// Holds the first staff-access answer until release() is called. Only the API route is matched,
// never the /src/staff-access.js module.
async function holdStaffDuties(page) {
  let release;
  const held = new Promise(resolve => (release = resolve));
  let first = true;
  await page.route('**/.netlify/functions/staff-access', async route => {
    if (first) {
      first = false;
      await held;
    }
    await route.continue();
  });
  return release;
}
async function login(page, width) {
  await page.setViewportSize({ width, height: 850 });
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: 'teacher-approved@example.test', password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText('교사');
}
// Marks the focused element, lets the held answer arrive and waits until the header is redrawn.
async function redrawUnder(page, release) {
  await page.evaluate(() => (document.activeElement.dataset.focusProbe = 'old'));
  release();
  await page.waitForFunction(() => !document.querySelector('[data-focus-probe="old"]'));
}

for (const width of [360, 1440])
  test(`a focused menu link keeps focus through a late redraw and Enter still opens it ${width}px`, async ({
    page,
  }) => {
    const release = await holdStaffDuties(page);
    await login(page, width);
    const link = page.locator('.main-nav a[href="#/teacher/shared"]');
    await expect(link).toBeVisible();
    await link.focus();
    await redrawUnder(page, release);
    // The menu was rebuilt (the duty menus arrive with the answer) and focus followed the link.
    const focused = await page.evaluate(() => ({
      tag: document.activeElement.tagName,
      inMenu: Boolean(document.activeElement.closest('.main-nav')),
      href: document.activeElement.getAttribute('href'),
    }));
    expect(focused).toEqual({ tag: 'A', inMenu: true, href: '#/teacher/shared' });
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/teacher\/shared$/);
    await expect(page.locator('#main-content')).toBeFocused();
  });

test('the focused brand link stays the brand link, not the menu link with the same address', async ({
  page,
}) => {
  const release = await holdStaffDuties(page);
  await login(page, 1440);
  const brand = page.locator('a.brand');
  await expect(brand).toHaveAttribute('href', '#/teacher/overview');
  await expect(page.locator('.main-nav a[href="#/teacher/overview"]')).toHaveCount(1);
  await brand.focus();
  await redrawUnder(page, release);
  expect(
    await page.evaluate(() => document.activeElement.matches('a.brand[href="#/teacher/overview"]')),
  ).toBe(true);
});
