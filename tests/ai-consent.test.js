import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_CONSENT_VERSION, createAiConsentStore } from '../src/ai-consent.js';

test('안내 확인, 텍스트 동의, 사진 동의는 계정별로 독립적으로 보관하고 철회한다', () => {
  const entries = new Map();
  const storage = {
    getItem: key => entries.get(key),
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  const consent = createAiConsentStore({ storage });
  const defaults = { noticeRead: false, text: false, photo: false };
  assert.deepEqual(consent.bind('fixture-a'), defaults);
  assert.deepEqual(consent.markNoticeRead(), { ...defaults, noticeRead: true });
  assert.deepEqual(consent.set('text', true), { noticeRead: true, text: true, photo: false });
  assert.deepEqual(consent.bind('fixture-b'), defaults);
  consent.set('photo', true);
  const reloaded = createAiConsentStore({ storage });
  assert.deepEqual(reloaded.bind('fixture-a'), { noticeRead: true, text: true, photo: false });
  assert.deepEqual(reloaded.set('text', false), { ...defaults, noticeRead: true });
  assert.deepEqual(reloaded.bind('fixture-b'), { ...defaults, photo: true });
  for (const [key, value] of entries) {
    assert.equal(value, String(AI_CONSENT_VERSION));
    entries.set(key, 'older-version');
  }
  assert.deepEqual(reloaded.state, defaults);
  assert.deepEqual(reloaded.bind(null), defaults);
});
