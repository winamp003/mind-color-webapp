import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { studentConsentFixture } from './fixtures/student-consent.js';
import { createConsentController } from '../src/consent-controller.js';
import { createAiConsentStore } from '../src/ai-consent.js';
import {
  consentUpdate,
  currentConsent,
  consentTerm,
  isConsentActive,
  emptyConsent,
} from '../src/consent-policy.js';

const start = Date.parse('2026-03-01T00:00:00+09:00'),
  end = Date.parse('2027-03-01T00:00:00+09:00');
test('KST academic year and version fail closed before start and at rollover', () => {
  const data = studentConsentFixture({ teacher: true }, start);
  assert.deepEqual(consentTerm(start), { schoolYear: 2026, starts: start, ends: end });
  assert.equal(consentTerm(start - 1).schoolYear, 2025);
  assert.equal(currentConsent(data, start - 1), false);
  assert.equal(isConsentActive(data, 'teacher', start), true);
  assert.equal(isConsentActive(data, 'teacher', end - 1), true);
  assert.equal(isConsentActive(data, 'teacher', end), false);
  assert.equal(isConsentActive(data, 'learning', start), false);
  for (const override of [
    { version: 0 },
    { schoolYear: 2025 },
    { expiresAt: Timestamp.fromMillis(end + 1) },
    { choices: { ...data.choices, service: false } },
    { choices: { ...data.choices, admin: true } },
    { updatedAt: Timestamp.fromMillis(start + 1) },
  ]) {
    assert.equal(currentConsent({ ...data, ...override }, start), false);
  }
});
test('a separate learning grant changes on withdrawal and after the academic year', () => {
  const data = studentConsentFixture({ learning: true }, start);
  const keep = consentUpdate(data, { ...data.choices, photo: true }, randomUUID(), start + 1);
  assert.equal(keep.learningGrant, data.learningGrant);
  const withdrawn = consentUpdate(
    data,
    { ...data.choices, service: false },
    randomUUID(),
    start + 2,
  );
  assert.deepEqual(withdrawn.choices, emptyConsent());
  assert.equal(withdrawn.learningGrant, '');
  for (const [previous, ms] of [
    [withdrawn, start + 3],
    [data, end],
  ]) {
    const id = randomUUID();
    assert.equal(consentUpdate(previous, data.choices, id, ms).learningGrant, id);
  }
});
test('a preexisting browser grant never authorizes AI in notice-only mode', () => {
  const legacy = createAiConsentStore({ storage: { getItem: () => '1' }, noticeOnly: true });
  assert.equal(legacy.bind('synthetic').noticeRead, true);
  assert.equal(Boolean(legacy.set('text', true).text), false);
  assert.equal(Boolean(legacy.state.photo), false);
  assert.equal(legacy.ownsStorageKey('mind-color:ai-consent:synthetic:text'), false);
});
function setup() {
  let time = start,
    listener,
    fail,
    tick,
    changes = 0;
  const ctl = createConsentController({
    now: () => time,
    onChange: () => changes++,
    schedule: fn => {
      tick = fn;
      return 1;
    },
    cancel: () => {},
  });
  const account = {
    watch(ok, bad) {
      listener = ok;
      fail = bad;
      return () => {};
    },
  };
  ctl.bind(account);
  return {
    ctl,
    account,
    listener,
    fail,
    expire() {
      time = end;
      tick();
    },
    changes: () => changes,
  };
}
test('pending opt-in does not grant access, withdrawal stops use while confirmation is pending', async () => {
  const { ctl, listener, account } = setup();
  const base = studentConsentFixture({}, start);
  listener(base);
  const next = { ...studentConsentFixture({ text: true }, start), revision: 2 };
  let finish;
  account.save = () =>
    new Promise(resolve => {
      finish = resolve;
    });
  account.read = async () => next;
  const grant = ctl.set('text', true);
  assert.equal(ctl.state.text, false);
  assert.equal(await ctl.set('photo', true), false);
  finish(next.eventId);
  assert.equal(await grant, true);
  assert.equal(ctl.state.text, true);
  const remove = ctl.set('text', false);
  assert.equal(ctl.state.text, false);
  const revoked = { ...base, eventId: randomUUID(), revision: 3 };
  listener(revoked);
  finish(revoked.eventId);
  assert.equal(await remove, true);
  assert.equal(ctl.state.text, false);
});
test('late reads and account changes never restore previous choices or history', async () => {
  const { ctl, listener, account, fail } = setup();
  listener(studentConsentFixture({ text: true }, start));
  let finish;
  account.history = () =>
    new Promise(resolve => {
      finish = resolve;
    });
  const pending = ctl.history();
  ctl.bind(null);
  listener(studentConsentFixture({ photo: true }, start));
  fail(true);
  finish([{ revision: 1 }]);
  await pending;
  assert.equal(ctl.state.events, null);
  assert.equal(ctl.state.text, false);
  assert.equal(ctl.state.photo, false);
  assert.equal(ctl.state.error, '');
});
test('another device wins while the stale confirmation read is pending', async () => {
  const { ctl, listener, account } = setup();
  listener(studentConsentFixture({}, start));
  const stale = { ...studentConsentFixture({ text: true }, start), revision: 2 };
  account.save = async () => stale.eventId;
  account.read = async () => {
    listener({ ...studentConsentFixture({ service: false }, start), revision: 3 });
    return stale;
  };
  assert.equal(await ctl.set('text', true), false);
  assert.equal(ctl.state.service, false);
  assert.equal(ctl.state.text, false);
});
test('expiry, server unavailability, failed writes and unconfirmed first use stay closed', async () => {
  const { ctl, account, listener, fail, expire, changes } = setup();
  assert.equal(await ctl.set('service', true), false);
  listener(null);
  assert.equal(await ctl.set('text', true), false);
  account.save = async () => {
    throw Error('not returned to the UI');
  };
  assert.equal(await ctl.set('service', true), false);
  assert.equal(ctl.state.service, false);
  assert.doesNotMatch(ctl.state.error, /UI/);
  listener(studentConsentFixture({ text: true }, start));
  fail(false);
  assert.equal(ctl.state.text, false);
  assert.equal(ctl.state.ready, false);
  listener(studentConsentFixture({ text: true }, start));
  const before = changes();
  expire();
  assert.ok(changes() > before);
  assert.equal(ctl.state.expired, true);
  assert.equal(ctl.state.service, false);
  assert.equal(ctl.state.text, false);
});
