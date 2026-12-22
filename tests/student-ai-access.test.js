import test from 'node:test';
import assert from 'node:assert/strict';
import { studentAiAccess } from '../server/firebase-admin.mjs';
import { studentConsentFixture } from './fixtures/student-consent.js';

function fixture(scope) {
  const uid = 'consent-fixture-student';
  const state = {
    identity: { uid, role: 'student' },
    account: { uid, disabled: false, customClaims: { role: 'student' } },
    data: studentConsentFixture({ [scope]: true }),
    writes: 0,
  };
  const auth = {
    async verifyIdToken(token, revoked) {
      assert.equal(revoked, true);
      return state.identity;
    },
    async getUser(target) {
      assert.equal(target, uid);
      return state.account;
    },
  };
  const db = {
    collection(name) {
      return {
        doc(target) {
          assert.equal(target, uid);
          assert.ok(['accountAccess', 'studentConsents'].includes(name));
          return {
            async get() {
              if (name === 'studentConsents' && state.fail) throw Error('private read failure');
              const data = name === 'studentConsents' ? state.data : state.gate;
              return { exists: data !== undefined, data: () => data };
            },
          };
        },
      };
    },
    doc(path) {
      assert.match(path, /^aiUsage\/[0-9a-f]{64}$/);
      return { get: async () => ({ data: () => undefined }) };
    },
    runTransaction(work) {
      return work({ get: ref => ref.get(), set: () => state.writes++ });
    },
  };
  return { ...studentAiAccess(scope, { servicesFactory: () => ({ auth, db }) }), state };
}

for (const scope of ['text', 'photo', 'research']) {
  test(scope + ' requires current consent for this student and this purpose', async () => {
    const { verifyToken, state } = fixture(scope);
    assert.deepEqual(await verifyToken('fixture'), state.identity);
    for (const data of [
      undefined,
      studentConsentFixture({ text: true, photo: true, research: true, [scope]: false }),
      studentConsentFixture({ [scope]: true }, Date.now() - 370 * 86400000),
      { ...studentConsentFixture({ [scope]: true }), version: -1 },
    ]) {
      state.data = data;
      await assert.rejects(verifyToken('fixture'), { status: 403, code: 'CONSENT_REQUIRED' });
    }
    state.fail = true;
    await assert.rejects(verifyToken('fixture'), { status: 503, message: 'SERVER_UNAVAILABLE' });
  });
}

test('latest role, disabled status and account gate take precedence over prior consent', async () => {
  const { verifyToken, state } = fixture('text');
  state.account.disabled = true;
  await assert.rejects(verifyToken('fixture'), { code: 'FORBIDDEN' });
  state.account.disabled = false;
  state.account.customClaims.role = 'teacher';
  await assert.rejects(verifyToken('fixture'), { code: 'FORBIDDEN' });
  state.account.customClaims.role = 'student';
  state.identity.role = 'teacher';
  await assert.rejects(verifyToken('fixture'), { code: 'FORBIDDEN' });
  state.identity.role = 'student';
  state.gate = { blocked: true };
  await assert.rejects(verifyToken('fixture'), { code: 'AUTH_REQUIRED' });
});

test('revocation between authentication and provider reservation consumes no quota', async () => {
  const before = process.env.CHAT_SESSION_SECRET;
  process.env.CHAT_SESSION_SECRET = 'synthetic-local-only-fixture';
  try {
    const { verifyToken, consumeQuota, state } = fixture('research');
    const identity = await verifyToken('fixture');
    await consumeQuota(identity.uid, undefined, identity);
    assert.equal(state.writes, 1);
    state.data = studentConsentFixture({ research: false });
    await assert.rejects(consumeQuota(identity.uid, undefined, identity), {
      code: 'CONSENT_REQUIRED',
    });
    assert.equal(state.writes, 1);
  } finally {
    if (before === undefined) delete process.env.CHAT_SESSION_SECRET;
    else process.env.CHAT_SESSION_SECRET = before;
  }
});
