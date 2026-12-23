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
const activities = [
  ['color', '색으로 표현하기'],
  ['emotion', '감정 선택하기'],
  ['photo', '사진으로 표현하기'],
  ['write', '글로 표현하기'],
  ['chat', 'AI와 대화하기'],
];
const previewMessage = '화면 미리보기입니다. 실제 로그인은 진행하지 않아요.';

// UI v4 (2026-12-11): phones (760px and below) carry the menu as a bottom tab bar; wider screens keep it above the page.
async function expectMenuPlacement(page, width) {
  const nav = await page.locator('.main-nav').boundingBox(),
    main = await page.locator('#main-content').boundingBox(),
    viewport = page.viewportSize();
  if (width <= 760) {
    expect(Math.abs(nav.y + nav.height - viewport.height)).toBeLessThanOrEqual(1);
    const reserved = await page
      .locator('.ui-layout')
      .evaluate(element => parseFloat(getComputedStyle(element).paddingBottom));
    // The page keeps room under its last line so the tab bar never hides content.
    expect(reserved).toBeGreaterThanOrEqual(nav.height - 1);
    for (const item of await page.locator('.main-nav .nav-item').all()) {
      await expect(item.locator('.nav-icon')).toBeVisible();
      await expect(item.locator('.nav-text')).toBeVisible();
      expect((await item.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  } else {
    expect(nav.y + nav.height).toBeLessThanOrEqual(main.y + 1);
    await expect(page.locator('.main-nav .nav-icon').first()).toBeHidden();
    await expect(page.locator('.main-nav .nav-text').first()).toBeVisible();
  }
}

for (const width of [360, 768, 1440])
  test(
    'home keeps optional cards, the menu and keyboard access at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page);
      await expect(page.locator('.sidebar,.auth-intro')).toHaveCount(0);
      await expect(page.locator('.activity-card.is-complete')).toHaveCount(0);
      for (const [activity, label] of activities) {
        const card = page.locator('.activity-card[data-activity="' + activity + '"]');
        await expect(card).toContainText(label);
        await expect(card).toHaveAttribute('href', '#/student/' + activity);
      }
      for (const target of ['home', 'records', 'chat'])
        await expect(page.locator('.main-nav a[href="#/student/' + target + '"]')).toBeVisible();
      const worksheet = page.locator('.main-nav a[href="#/student/worksheets"]');
      await expect(worksheet).toBeVisible();
      await expect(worksheet).toHaveText('내 학습지');
      await expect(worksheet).toHaveAttribute('href', '#/student/worksheets');
      await expect(worksheet).not.toHaveAttribute('aria-disabled', 'true');
      await expect(page.locator('.page-footer a[href="#/student/settings"]')).toBeVisible();
      await expectMenuPlacement(page, width);
      await expectNoOverflow(page);
      const card = page.locator('[data-activity="color"]');
      await card.focus();
      await expect(card).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/student\/color$/);
      await expect(page.locator('.color-option').first()).toBeVisible();
      await page.locator('[data-action="activity-home"]').focus();
      await page.keyboard.press('Enter');
      await expectHome(page);
      safety.assertSafe();
    },
  );

for (const width of [360, 768, 1440])
  test(
    'activity editors keep home and save in reach and the menu placement stays honest at ' +
      width +
      'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page);
      for (const activity of ['color', 'emotion', 'photo', 'write']) {
        await openActivity(page, activity);
        const save = page.locator('#journal-save-form button[type="submit"]'),
          home = page.locator('[data-action="activity-home"]');
        if (width <= 760) {
          // A phone editor is one focused task: no tab bar, and the save bar stays on screen while scrolling.
          await expect(page.locator('.main-nav')).toBeHidden();
          for (const button of [save, home]) {
            const box = await button.boundingBox();
            expect(box.y + box.height).toBeLessThanOrEqual(1000 + 1);
            expect(box.y).toBeGreaterThanOrEqual(0);
          }
        } else await expect(page.locator('.main-nav')).toBeVisible();
        await expectNoOverflow(page);
        await home.focus();
        await page.keyboard.press('Enter');
        await expectHome(page);
      }
      await openActivity(page, 'color');
      await page.locator('.color-option').first().click();
      const save = page.locator('#journal-save-form button[type="submit"]');
      await save.focus();
      await page.keyboard.press('Enter');
      await expectHome(page);
      await expect(page.locator('[data-activity="color"]')).toHaveClass(/is-complete/);
      safety.assertSafe();
    },
  );

for (const width of [360, 1440])
  test(
    'chat asks for consent before the message box and keeps counselling lines first at ' +
      width +
      'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page);
      await page.locator('.main-nav a[href="#/student/chat"]').click();
      await expect(page).toHaveURL(/student\/chat$/);
      const consent = page.locator('#chat-consent'),
        input = page.locator('#chat-input');
      await expect(consent).toBeVisible();
      await expect(consent).not.toBeChecked();
      expect(
        await consent.evaluate(
          (box, message) =>
            Boolean(box.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING),
          await input.elementHandle(),
        ),
      ).toBe(true);
      const firstSide = page.locator('.chat-side > :first-child');
      await expect(firstSide).toHaveClass(/help-contacts/);
      await expect(firstSide).toContainText('1388');
      await expect(firstSide).toContainText('109');
      if (width <= 760) await expectMenuPlacement(page, width);
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );

// The live site gets Netlify's injected badge: iframe#nl-badge-frame, fixed at the bottom right with the top z-index
// (measured on production 2026-12-11). It covered phone tabs and the save button, so the demo recreates it here.
async function addNetlifyBadge(page) {
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'nl-badge-frame';
    frame.title = 'Powered by Netlify';
    frame.setAttribute(
      'style',
      'position: fixed; bottom: 0px; right: 0px; border: 0px; margin: 0px; padding: 0px; background: none; ' +
        'z-index: 2147483645; width: 197px; height: 64px; clip-path: path("M 3 3 H 184 V 51 H 3 Z");',
    );
    document.body.append(frame);
  });
}
const coveredByBadge = (page, selector) =>
  page.locator(selector).evaluateAll(list =>
    list
      .filter(element => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit?.id === 'nl-badge-frame';
      })
      .map(element => element.textContent.trim()),
  );

for (const width of [360, 1440])
  test(
    'the live Netlify badge never covers the menu or the save bar at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page);
      await addNetlifyBadge(page);
      const badge = page.locator('#nl-badge-frame');
      const badgeBox = await badge.boundingBox();
      if (width > 760) {
        // Wider screens keep the top menu, so the badge stays where Netlify puts it.
        expect(Math.round(badgeBox.y + badgeBox.height)).toBe(1000);
        safety.assertSafe();
        return;
      }
      expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(
        (await page.locator('.main-nav').boundingBox()).y + 1,
      );
      expect(await coveredByBadge(page, '.main-nav .nav-item')).toEqual([]);
      // Real pointer clicks: Playwright refuses a click whose target is covered.
      await page.locator('.main-nav a[href="#/student/chat"]').click();
      await expect(page).toHaveURL(/student\/chat$/);
      await page.locator('.main-nav a[href="#/student/worksheets"]').click();
      await expect(page).toHaveURL(/student\/worksheets$/);
      await page.locator('.main-nav a[href="#/student/home"]').click();
      await expectHome(page);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      expect(await coveredByBadge(page, '.page-footer :is(a, span, strong)')).toEqual([]);
      await openActivity(page, 'color');
      await page.locator('.color-option').first().click();
      expect(await coveredByBadge(page, '.activity-editor .flow-actions > :is(a, button)')).toEqual(
        [],
      );
      await page.locator('#journal-save-form button[type="submit"]').click();
      await expectHome(page);
      await expect(page.locator('[data-activity="color"]')).toHaveClass(/is-complete/);
      const toast = page.locator('#toast');
      if (await toast.isVisible()) {
        const toastBox = await toast.boundingBox(),
          movedBadge = await badge.boundingBox();
        expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(movedBadge.y + 1);
      }
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );

test('leaving a dirty activity offers stay, discard and save without inventing completion', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'color');
  const option = page.locator('.color-option').nth(1),
    color = await option.getAttribute('data-color');
  await option.click();
  await returnHome(page);
  const dialog = page.locator('#activity-leave-dialog');
  await expect(dialog).toBeVisible();
  await page.locator('[data-action="activity-leave-cancel"]').click();
  await expect(page).toHaveURL(/student\/color$/);
  await expect(page.locator('.color-option[data-color="' + color + '"]').first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await returnHome(page);
  await page.locator('[data-action="activity-leave-discard"]').click();
  await expectHome(page);
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(0);
  await openActivity(page, 'color');
  await expect(page.locator('.color-option[aria-pressed="true"]')).toHaveCount(0);
  await page.locator('.color-option').nth(2).click();
  await returnHome(page);
  await page.locator('[data-action="activity-leave-save"]').click();
  await expectHome(page);
  await expect(page.locator('[data-activity="color"]')).toHaveClass(/is-complete/);
  safety.assertSafe();
});

test('a completed color reopens for modification and later writing preserves the saved color record', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'color');
  await page.locator('.color-option').first().click();
  await saveActivity(page);
  const card = page.locator('[data-activity="color"]'),
    originalHref = await card.getAttribute('href');
  await expect(card).toHaveAttribute('href', /^#\/student\/color\/.+/);
  await card.click();
  await expect(page.locator('.color-option[aria-pressed="true"]')).toHaveCount(1);
  await page.locator('.color-option').nth(1).click();
  await saveActivity(page);
  await expect(card).toHaveAttribute('href', originalHref);
  await openActivity(page, 'write');
  await page.locator('#journal-title').fill('나중에 추가한 글');
  await page.locator('#journal-body').fill('먼저 저장한 색은 그대로 두고 내 이야기를 더했어요.');
  await saveActivity(page);
  await expect(card).toHaveAttribute('href', originalHref);
  await expect(card).toHaveClass(/is-complete/);
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(2);
  await page.locator('.main-nav a[href="#/student/records"]').click();
  await expect(page.locator('.record-card')).toHaveCount(2);
  safety.assertSafe();
});

test('an unsaved photo keeps its preview when cancelling the home confirmation', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page);
  await openActivity(page, 'photo');
  await page.locator('#photo-file').setInputFiles(syntheticImage());
  await expect(page.locator('.photo-upload img')).toBeVisible();
  await returnHome(page);
  await expect(page.locator('#activity-leave-dialog')).toBeVisible();
  await page.locator('[data-action="activity-leave-cancel"]').click();
  await expect(page.locator('.photo-upload img')).toBeVisible();
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  await returnHome(page);
  await page.locator('[data-action="activity-leave-discard"]').click();
  await expectHome(page);
  await expect(page.locator('.activity-card.is-complete')).toHaveCount(0);
  safety.assertSafe();
});

for (const width of [360, 768, 1440])
  test(
    'login preview stays local with keyboard submission at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/?demo=login');
      await expect(page.locator('#login-form,.auth-intro')).toHaveCount(2);
      await expect(page.locator('.auth-intro')).toBeVisible();
      await expect(page.locator('.main-nav')).toHaveCount(0);
      await expectNoOverflow(page);
      const email = page.locator('#login-email'),
        password = page.locator('#login-password');
      await email.fill('preview-only@example.test');
      await email.focus();
      await page.keyboard.press('Tab');
      await expect(password).toBeFocused();
      await password.fill('LocalPreviewOnly-Example1!');
      await page.keyboard.press('Enter');
      await expect(page.locator('#login-preview-status')).toHaveAttribute('role', 'status');
      await expect(page.locator('#login-preview-status')).toContainText(previewMessage);
      await expect(page.locator('#login-form')).toBeVisible();
      await expect(page).toHaveURL(/\?demo=login(?:#.*)?$/);
      await page.locator('[data-action="google-login"]').click();
      await expect(page.locator('#login-preview-status')).toContainText(previewMessage);
      safety.assertSafe();
    },
  );

// With every teacher duty the phone tab bar holds eight tabs. A label that stayed on one line used
// to sit 2px from the next one at 360px ("학급 현황학생 기록"); it now moves to two lines instead.
for (const width of [360, 390, 430])
  test(
    'eight teacher tabs keep their labels apart and inside their own tab at ' + width + 'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 800 });
      await startDemo(page, 'teacher');
      await expect(page.locator('.main-nav .nav-item')).toHaveCount(8);
      const labels = await page.$$eval('.main-nav .nav-item', items =>
        items.map(item => {
          const range = document.createRange();
          range.selectNodeContents(item.querySelector('.nav-text'));
          const rects = [...range.getClientRects()],
            box = item.getBoundingClientRect();
          return {
            text: item.textContent.trim(),
            left: Math.min(...rects.map(rect => rect.left)),
            right: Math.max(...rects.map(rect => rect.right)),
            itemLeft: box.left,
            itemRight: box.right,
          };
        }),
      );
      for (const label of labels) {
        expect(label.left, label.text).toBeGreaterThanOrEqual(label.itemLeft - 0.5);
        expect(label.right, label.text).toBeLessThanOrEqual(label.itemRight + 0.5);
      }
      for (let index = 1; index < labels.length; index++)
        expect(
          labels[index].left - labels[index - 1].right,
          labels[index - 1].text + ' / ' + labels[index].text,
        ).toBeGreaterThanOrEqual(5);
      await expectNoOverflow(page);
      safety.assertSafe();
    },
  );

// Tab walks through the date field's year, month and day and then its calendar button. On that
// button the field used to lose its ring, leaving a thin line round the icon only.
test('a date field keeps its focus ring on every keyboard stop inside it', async ({ page }) => {
  const safety = await guardLocalPreview(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await startDemo(page, 'teacher');
  await page.locator('#teacher-period').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#teacher-date')).toBeFocused();
  let stops = 0;
  while ((await page.evaluate(() => document.activeElement.id)) === 'teacher-date' && stops < 6) {
    const outline = await page
      .locator('#teacher-date')
      .evaluate(element => getComputedStyle(element).outlineStyle);
    expect(outline, 'stop ' + stops).not.toBe('none');
    stops++;
    await page.keyboard.press('Tab');
  }
  expect(stops).toBeGreaterThanOrEqual(3);
  safety.assertSafe();
});
