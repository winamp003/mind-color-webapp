// The student-facing privacy wording for real students (decision C33, 2026-12-22).
// No screen calls the app virtual-only any more; retention, overseas processing and the contact
// point are the school's, on its paper consent form. The consent version stays 1 (decision C25),
// and the Rules hold the same number, so a browser and the Rules never disagree on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONSENT_VERSION, consentTerm, emptyConsent } from '../src/consent-policy.js';
import { renderAccountConsent, renderConsentStart } from '../src/views/consent.js';
import { renderAuth } from '../src/views/auth.js';
import { renderGuideDialog } from '../src/views/app-layout.js';
import { renderFirstLogin } from '../src/views/first-login.js';
import { privacyText, setStaffDutiesMode } from '../src/privacy-text.js';

const VIRTUAL_ONLY = ['가상 계정 전용', '실제 학생 정보', '테스트 계정', '가상 데이터만'];
const SCHOOL_FORM = '학교에서 받은 동의서 안내';
const consentState = extra => ({
  ...emptyConsent(),
  ready: true,
  current: false,
  term: consentTerm(),
  ...extra,
});
const withMode = (on, render) => {
  setStaffDutiesMode(on);
  try {
    return render();
  } finally {
    setStaffDutiesMode(false);
  }
};

test('no student screen says the app is for virtual accounts only, in either staff mode', () => {
  for (const on of [false, true]) {
    const screens = withMode(on, () => [
      renderConsentStart(consentState(), 'home'),
      renderAccountConsent(consentState({ service: true, current: true })),
      renderAuth({ status: 'signed-out' }),
      renderGuideDialog(),
    ]);
    for (const html of screens) {
      for (const phrase of VIRTUAL_ONLY) assert.equal(html.includes(phrase), false, phrase);
    }
  }
});

test('retention, overseas processing and the contact point point to the school consent form', () => {
  const settings = renderAccountConsent(consentState({ service: true, current: true }));
  assert.ok(settings.includes('<summary>개인정보 처리 안내</summary>'));
  assert.ok(settings.includes('보관·파기 기간, 국외 처리, 문의처는 ' + SCHOOL_FORM + '를 따라요.'));
  assert.equal(settings.includes('아직 확정되지 않았어요'), false);
  // The app's own choices still do not stand in for the school's form or a guardian.
  assert.ok(settings.includes('학교 동의서나 보호자 확인을 대신하지 않아요'));
  assert.ok(renderAuth({ status: 'signed-out' }).includes(SCHOOL_FORM));
});

test('the consent version stays 1 and matches the number the Rules accept (C25)', () => {
  assert.equal(CONSENT_VERSION, 1);
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const accepted = rules.match(/d\.version is int && d\.version == (\d+)/);
  assert.ok(accepted, 'currentPolicy version check not found');
  assert.equal(Number(accepted[1]), CONSENT_VERSION);
  assert.ok(renderConsentStart(consentState(), 'home').includes('동의서 v1'));
});

test('the first-login name note says who sees the name in each staff mode', () => {
  const note = on => withMode(on, () => renderFirstLogin({ busy: false }));
  const off = note(false);
  const on = note(true);
  assert.ok(off.includes(privacyText(false).nameNote));
  assert.ok(off.includes('관리자 확인에만 쓰고'));
  // Staff duties on: homeroom, subject and judging teachers read schoolRoster names.
  assert.ok(on.includes(privacyText(true).nameNote));
  assert.equal(on.includes('관리자 확인에만'), false);
  assert.ok(on.includes('선생님도 볼 수 있어요'));
  for (const html of [off, on]) assert.ok(html.includes('AI나 기록 로그에는 보내지 않아요'));
});
