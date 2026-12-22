import { expect } from '@playwright/test';

// Reproduce the production overlay on loopback without loading external content.
export async function addAdminBadge(page) {
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'nl-badge-frame';
    frame.title = 'Powered by Netlify';
    frame.style.cssText =
      'position:fixed;right:0;bottom:0;width:197px;height:64px;z-index:2147483647;border:0;';
    document.body.append(frame);
  });
}

// Do not scroll or focus in this assertion. The application must do both itself.
export async function expectVisibleAdminFocus(page, selector) {
  const control = page.locator(selector);
  await expect(control).toBeFocused();
  await expect(control).toBeInViewport({ ratio: 1 });
  expect(
    await control.evaluate(node => {
      const box = node.getBoundingClientRect();
      const badge = document.querySelector('#nl-badge-frame')?.getBoundingClientRect();
      if (
        badge &&
        box.right > badge.left &&
        box.left < badge.right &&
        box.bottom > badge.top &&
        box.top < badge.bottom
      )
        return false;
      return [0.25, 0.75].every(fraction => {
        const hit = document.elementFromPoint(
          box.left + box.width * fraction,
          box.top + box.height / 2,
        );
        return node.contains(hit);
      });
    }),
  ).toBe(true);
}
