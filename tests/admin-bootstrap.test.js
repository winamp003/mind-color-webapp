import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BootstrapError,
  validateTarget,
  inspectAdminTarget,
  applyAdminTarget,
} from '../scripts/lib/admin-bootstrap.mjs';

const target = {
  projectId: 'mind-color-admin-unit',
  uid: 'owner-unit-uid',
  email: 'owner@mind-color.test',
};
const now = 1700000000000;
function fixture(claims = {}) {
  const state = {
    user: {
      uid: target.uid,
      email: target.email,
      disabled: false,
      customClaims: structuredClone(claims),
      metadata: { creationTime: '2026-01-01T00:00:00Z' },
    },
    reads: [],
    writes: [],
    failWrite: false,
    failReadback: false,
  };
  const auth = {
    async getUser(uid) {
      state.reads.push(uid);
      assert.equal(uid, target.uid);
      if (state.failReadback && state.writes.length) throw Error('Simulated readback unavailable');
      return structuredClone(state.user);
    },
    async setCustomUserClaims(uid, value) {
      assert.equal(uid, target.uid);
      state.writes.push({ uid, value: structuredClone(value) });
      if (state.failWrite) throw Error('Simulated transport failure');
      state.user.customClaims = structuredClone(value);
    },
  };
  return { auth, state };
}
const inspect = auth => inspectAdminTarget({ auth, target, now });
const confirmationFor = review => ({
  projectId: target.projectId,
  uid: target.uid,
  reviewId: review.reviewId,
});
const apply = (auth, review, extra = {}) =>
  applyAdminTarget({
    auth,
    target,
    review,
    confirmation: confirmationFor(review),
    now: now + 1,
    ...extra,
  });

test('inspect actually reads only the fixed user and does not grant a role', async () => {
  const { auth, state } = fixture();
  const review = await inspect(auth);
  assert.deepEqual(state.reads, [target.uid]);
  assert.equal(state.writes.length, 0);
  assert.equal(review.adminRegistered, false);
  assert.equal(review.currentRole, null);
  assert.ok(review.reviewId);
  assert.equal(review.maskedEmail, 'o***@mind-color.test');
  assert.equal(Object.hasOwn(review, 'customClaims'), false);
  assert.equal(Object.hasOwn(review, 'email'), false);
});

test('an admin boolean alone is not the role used by this app', async () => {
  const { auth, state } = fixture({ admin: true });
  const review = await inspect(auth);
  assert.equal(review.adminRegistered, false);
  assert.equal(review.currentRole, null);
  assert.equal(review.legacyAdminBoolean, true);
  assert.equal(review.hasRoleClaim, false);
  assert.equal(state.writes.length, 0);
});

test('approval changes exactly one account and preserves unrelated nested claims', async () => {
  const previous = { role: 'teacher', feature: { pilot: true }, locale: 'ko' };
  const { auth, state } = fixture(previous);
  const review = await inspect(auth);
  const outcome = await apply(auth, review);
  assert.deepEqual(outcome, { status: 'applied', adminRegistered: true, writePerformed: true });
  assert.deepEqual(state.writes, [{ uid: target.uid, value: { ...previous, role: 'admin' } }]);
  assert.equal(state.reads.length, 3);
});

test('missing or changed project/UID/review confirmation never writes', async () => {
  for (const changes of [
    null,
    { projectId: 'another-project' },
    { uid: 'another-uid' },
    { reviewId: 'wrong' },
  ]) {
    const { auth, state } = fixture();
    const review = await inspect(auth);
    const confirmation = changes === null ? null : { ...confirmationFor(review), ...changes };
    await assert.rejects(apply(auth, review, { confirmation }), BootstrapError);
    assert.equal(state.writes.length, 0);
    assert.equal(state.reads.length, 1);
  }
});

test('expired and future reviews are rejected before applying', async () => {
  for (const when of [now - 1, now + 30 * 60 * 1000 + 1]) {
    const { auth, state } = fixture();
    const review = await inspect(auth);
    await assert.rejects(apply(auth, review, { now: when }), BootstrapError);
    assert.equal(state.writes.length, 0);
  }
});

test('editing the saved review cannot silently change the approved state', async () => {
  const { auth, state } = fixture();
  const review = { ...(await inspect(auth)), currentRole: 'admin' };
  await assert.rejects(apply(auth, review), BootstrapError);
  assert.equal(state.writes.length, 0);
});

test('claims changed after inspection require a fresh review', async () => {
  const { auth, state } = fixture({ feature: true });
  const review = await inspect(auth);
  state.user.customClaims = { feature: false };
  await assert.rejects(apply(auth, review), BootstrapError);
  assert.equal(state.writes.length, 0);
});

test('recreated, renamed, disabled or mismatched accounts are never elevated', async () => {
  for (const mutate of [
    user => {
      user.metadata.creationTime = '2026-02-01T00:00:00Z';
    },
    user => {
      user.email = 'someone-else@mind-color.test';
    },
    user => {
      user.disabled = true;
    },
    user => {
      user.uid = 'wrong-uid';
    },
  ]) {
    const { auth, state } = fixture();
    const review = await inspect(auth);
    mutate(state.user);
    await assert.rejects(apply(auth, review), BootstrapError);
    assert.equal(state.writes.length, 0);
  }
});

test('already-admin is verified without writing or revoking sessions', async () => {
  const { auth, state } = fixture({ role: 'admin', feature: true });
  const review = await inspect(auth);
  assert.equal(review.adminRegistered, true);
  const result = await apply(auth, review);
  assert.deepEqual(result, {
    status: 'already-admin',
    adminRegistered: true,
    writePerformed: false,
  });
  assert.equal(state.writes.length, 0);
});

test('oversized claims are refused without overwriting existing claims', async () => {
  const { auth, state } = fixture({ payload: 'x'.repeat(1000) });
  const review = await inspect(auth);
  await assert.rejects(apply(auth, review), BootstrapError);
  assert.equal(state.writes.length, 0);
});

test('transport failure is reported as an unknown write outcome', async () => {
  const { auth, state } = fixture();
  const review = await inspect(auth);
  state.failWrite = true;
  await assert.rejects(
    apply(auth, review),
    error =>
      error instanceof BootstrapError &&
      error.writeAttempted === true &&
      error.writeCompleted === false,
  );
  assert.equal(state.writes.length, 1);
});

test('failed readback after the write is never reported as success', async () => {
  const { auth, state } = fixture();
  const review = await inspect(auth);
  state.failReadback = true;
  await assert.rejects(
    apply(auth, review),
    error => error instanceof BootstrapError && error.writeCompleted === true,
  );
  assert.equal(state.user.customClaims.role, 'admin');
});

test('invalid placeholders and accidental credential fields are rejected', () => {
  for (const value of [
    { projectId: '', uid: '', email: '' },
    { projectId: 'Firebase에서 확인한 프로젝트 ID', uid: '설명 문구', email: '로그인 이메일' },
    { ...target, private_key: 'not-a-real-credential' },
    { ...target, uid: '../other' },
    { ...target, email: 'missing-at-sign' },
  ])
    assert.throws(() => validateTarget(value), BootstrapError);
  assert.doesNotThrow(() => validateTarget(target));
});
