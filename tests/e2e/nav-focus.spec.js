// DEV demo: a keyboard user keeps their place on a header link while a late answer redraws the
// page, like the real app (tests/firebase-e2e/nav-focus.spec.js, docs/FLAKY_NAV_FOCUS_20261222.md).
// The first worksheet answer is held so the redraw happens at a known moment. Memory-only demo.
import { test, expect } from '@playwright/test';
import { guardLocalPreview, startDemo } from './helpers/local-preview.js';

// Holds the first local worksheet answer until release() is called; later answers pass through
// to the earlier (guard) route.
async function holdFirstWorksheetAnswer(page) {
  let release;
  const held = new Promise(resolve => (release = resolve));
  let first = true;
  await page.route('**/__dev/learning-worksheets', async route => {
    if (first) {
      first = false;
      await held;
    }
    await route.fallback();
  });
  return release;
}

for (const width of [360, 1440])
  test(`DEV demo: a focused menu link keeps focus through a late redraw ${width}px`, async ({
    page,
  }) => {
    const safety = await guardLocalPreview(page);
    await page.setViewportSize({ width, height: 900 });
    await startDemo(page, 'teacher');
    const release = await holdFirstWorksheetAnswer(page);
    await page.locator('.main-nav a[href="#/teacher/worksheets"]').click();
    await expect(page).toHaveURL(/#\/teacher\/worksheets$/);
    const link = page.locator('.main-nav a[href="#/teacher/shared"]');
    await link.focus();
    await page.evaluate(() => (document.activeElement.dataset.focusProbe = 'old'));
    release();
    // The held answer redraws #app, header included.
    await page.waitForFunction(() => !document.querySelector('[data-focus-probe="old"]'));
    const focused = await page.evaluate(() => ({
      tag: document.activeElement.tagName,
      inMenu: Boolean(document.activeElement.closest('.main-nav')),
      href: document.activeElement.getAttribute('href'),
    }));
    expect(focused).toEqual({ tag: 'A', inMenu: true, href: '#/teacher/shared' });
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/teacher\/shared$/);
    safety.assertSafe();
  });
