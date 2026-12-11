import { expect } from '@playwright/test';

// Types Korean text through Chrome's IME the way a keyboard does: several composition updates,
// then a commit. The field must stay the same, focused element while the syllable is composed;
// a page re-render in the middle would replace it and break the Korean input.
export async function composeKorean(page, field, value) {
  await field.focus();
  await field.evaluate(node => {
    window.__koreanImeInput = node;
  });
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const text of ['ㅎ', '하', '한', value])
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    expect(
      await page.evaluate(
        () =>
          window.__koreanImeInput.isConnected && window.__koreanImeInput === document.activeElement,
      ),
    ).toBe(true);
    await cdp.send('Input.insertText', { text: value });
  } finally {
    await cdp.detach();
  }
  await expect(field).toHaveValue(value);
}
