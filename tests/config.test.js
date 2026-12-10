import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeFirebase } from '../src/firebase/client.js';
import { authErrorMessage } from '../src/firebase/auth.js';
test('설정이 비어 있으면 Firebase 인증과 DB를 만들지 않는다', async () => {
  const result = await initializeFirebase({});
  assert.equal(result.status, 'unconfigured');
  assert.ok(!result.auth);
  assert.ok(!result.db);
});
test('일부 설정만 있어도 개인 기록 접근을 열지 않는다', async () => {
  const result = await initializeFirebase({ VITE_FIREBASE_PROJECT_ID: 'not-a-real-project' });
  assert.equal(result.status, 'unconfigured');
  assert.ok(!result.db);
});
test('로그인 오류는 비밀번호나 내부 토큰을 노출하지 않는 안내로 바꾼다', () => {
  for (const code of [
    'auth/invalid-credential',
    'auth/wrong-password',
    'auth/user-not-found',
    'auth/too-many-requests',
    'auth/network-request-failed',
  ]) {
    const text = authErrorMessage({ code, message: 'SECRET-DO-NOT-SHOW' });
    assert.equal(typeof text, 'string');
    assert.ok(text.length);
    assert.ok(!text.includes('SECRET'));
  }
});
test('운영 빌드 에뮬레이터·실제 프로젝트 혼용·원격 호스트를 차단한다', async () => {
  const { readFirebaseConfig } = await import('../src/firebase/client.js');
  const config = {
    VITE_FIREBASE_API_KEY: 'emulator-only',
    VITE_FIREBASE_AUTH_DOMAIN: 'demo-mind-color.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'demo-mind-color',
    VITE_FIREBASE_APP_ID: 'emulator-only',
    VITE_FIREBASE_USE_EMULATORS: 'true',
    DEV: true,
  };
  assert.equal(readFirebaseConfig(config).status, 'ready');
  for (const patch of [
    { DEV: false },
    { VITE_FIREBASE_PROJECT_ID: 'actual-project-not-used' },
    { VITE_FIREBASE_AUTH_EMULATOR_HOST: 'example.com' },
    { VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: 'example.com' },
    { VITE_FIREBASE_AUTH_EMULATOR_PORT: '0' },
    { VITE_FIREBASE_USE_EMULATORS: 'false' },
  ])
    assert.equal(readFirebaseConfig({ ...config, ...patch }).status, 'error');
});
test('Custom Claims 이외의 값으로 역할을 부여하지 않는다', async () => {
  const { trustedRole } = await import('../src/firebase/auth.js');
  assert.equal(trustedRole({ role: 'student' }), 'student');
  assert.equal(trustedRole({ role: 'teacher' }), 'teacher');
  assert.equal(trustedRole({ role: 'admin' }), 'admin');
  assert.equal(trustedRole({ isAdmin: true }), null);
  assert.equal(trustedRole({ role: 'owner' }), null);
  assert.equal(trustedRole(null), null);
});
import { observeSession } from '../src/firebase/auth.js';
import { renderAuth } from '../src/views/auth.js';
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function sessionHarness(readToken) {
  const auth = { currentUser: null },
    events = [];
  let listener,
    unsubscribed = false;
  const controller = observeSession(auth, event => events.push(event), {
    subscribe(_auth, callback) {
      listener = callback;
      return () => {
        unsubscribed = true;
      };
    },
    readToken,
  });
  return {
    auth,
    events,
    controller,
    emit(user) {
      auth.currentUser = user;
      listener(user);
    },
    get unsubscribed() {
      return unsubscribed;
    },
  };
}
test('initial token refresh merges its own token event instead of refreshing forever', async () => {
  const user = { uid: 'test-user-a' },
    calls = [];
  let harness;
  harness = sessionHarness(async (current, force) => {
    calls.push(force);
    harness.emit(current);
    return { claims: { role: 'admin' } };
  });
  harness.emit(user);
  await tick();
  assert.deepEqual(calls, [true]);
  assert.equal(harness.events.at(-1).role, 'admin');
  harness.controller.stop();
});
test('manual role verification reads fresh claims without signing out', async () => {
  const user = { uid: 'test-user-a' },
    calls = [];
  let claims = {};
  const h = sessionHarness(async (_user, force) => {
    calls.push(force);
    return { claims };
  });
  h.emit(user);
  await tick();
  assert.equal(h.events.at(-1).status, 'unapproved');
  claims = { role: 'admin' };
  await h.controller.refresh();
  assert.deepEqual(calls, [true, true]);
  assert.equal(h.events.at(-1).role, 'admin');
  h.controller.stop();
});
test('an older cached result cannot overwrite a manual forced refresh', async () => {
  const user = { uid: 'test-user-a' },
    old = deferred(),
    calls = [];
  const h = sessionHarness(async (_user, force) => {
    calls.push(force);
    return force ? { claims: { role: 'admin' } } : old.promise;
  });
  h.emit(user);
  await tick();
  h.emit(user);
  const refreshed = h.controller.refresh();
  await refreshed;
  old.resolve({ claims: { role: 'teacher' } });
  await tick();
  assert.deepEqual(calls, [true, false, true]);
  assert.equal(h.events.at(-1).role, 'admin');
  assert.equal(
    h.events.some(event => event.role === 'teacher'),
    false,
  );
  h.controller.stop();
});
test('sign-out discards a late privileged token result', async () => {
  const pending = deferred(),
    h = sessionHarness(() => pending.promise);
  h.emit({ uid: 'test-user-a' });
  h.emit(null);
  pending.resolve({ claims: { role: 'admin' } });
  await tick();
  assert.equal(h.events.at(-1).status, 'signed-out');
  assert.equal(
    h.events.some(event => event.role === 'admin'),
    false,
  );
  h.controller.stop();
});
test('switching accounts discards the former account token result', async () => {
  const a = { uid: 'test-user-a' },
    b = { uid: 'test-user-b' },
    pending = deferred();
  const h = sessionHarness(user =>
    user === a ? pending.promise : Promise.resolve({ claims: { role: 'student' } }),
  );
  h.emit(a);
  h.emit(b);
  await tick();
  pending.resolve({ claims: { role: 'admin' } });
  await tick();
  assert.equal(h.events.at(-1).user, b);
  assert.equal(h.events.at(-1).role, 'student');
  h.controller.stop();
});
test('token failures stay errors and never become an unapproved account', async () => {
  const h = sessionHarness(async () => {
    throw { code: 'auth/network-request-failed', message: 'SECRET-TOKEN-DO-NOT-SHOW' };
  });
  h.emit({ uid: 'test-user-a' });
  await tick();
  assert.equal(h.events.at(-1).status, 'error');
  assert.equal(h.events.at(-1).role, null);
  assert.equal(
    h.events.some(event => event.status === 'unapproved'),
    false,
  );
  assert.equal(h.events.at(-1).error.includes('SECRET'), false);
  h.controller.stop();
});
test('stopping the observer invalidates pending token results', async () => {
  const pending = deferred(),
    h = sessionHarness(() => pending.promise);
  h.emit({ uid: 'test-user-a' });
  h.controller.stop();
  pending.resolve({ claims: { role: 'admin' } });
  await tick();
  assert.equal(h.unsubscribed, true);
  assert.equal(
    h.events.some(event => event.role === 'admin'),
    false,
  );
});
test('concurrent manual refreshes share one forced token request', async () => {
  const user = { uid: 'test-user-a' },
    pending = deferred();
  let calls = 0;
  const h = sessionHarness(() =>
    ++calls === 1 ? Promise.resolve({ claims: {} }) : pending.promise,
  );
  h.emit(user);
  await tick();
  const first = h.controller.refresh(),
    second = h.controller.refresh();
  assert.equal(first, second);
  pending.resolve({ claims: { role: 'admin' } });
  await first;
  assert.equal(calls, 2);
  assert.equal(h.events.at(-1).role, 'admin');
  h.controller.stop();
});
test('the token-error screen does not claim that server roles are missing', () => {
  const html = renderAuth({
    status: 'auth-error',
    error: '인증 서버 연결을 확인해 주세요.',
    user: { email: 'owner@example.test' },
  });
  assert.ok(html.includes('계정 권한을 확인하지 못했어요'));
  assert.ok(html.includes('권한 다시 확인'));
  assert.equal(html.includes('이 계정에 승인된 학생·교사·운영자 역할이 없습니다'), false);
});

import { loginWithGoogle, linkGoogleAccount, hasGoogleProvider } from '../src/firebase/auth.js';
test('Google sign-in requests account selection and only normal identity scopes', async () => {
  const auth = {},
    user = { uid: 'google-signin-test' };
  const result = await loginWithGoogle(auth, {
    openPopup: async (current, provider) => {
      assert.equal(current, auth);
      assert.equal(provider.providerId, 'google.com');
      assert.equal(provider.getCustomParameters().prompt, 'select_account');
      assert.ok(
        provider.getScopes().every(scope => ['profile', 'email', 'openid'].includes(scope)),
      );
      return { user };
    },
  });
  assert.equal(result.user, user);
});
test('Google linking uses the currently authenticated UID and a login hint', async () => {
  const user = {
      uid: 'google-link-test',
      email: 'owner@example.test',
      providerData: [{ providerId: 'password' }],
    },
    auth = { currentUser: user };
  const result = await linkGoogleAccount(auth, {
    openPopup: async (current, provider) => {
      assert.equal(current, user);
      assert.equal(provider.getCustomParameters().login_hint, user.email);
      return { user };
    },
  });
  assert.equal(result.user.uid, user.uid);
  assert.equal(auth.currentUser.uid, user.uid);
});
test('Google linking never opens a popup without an authenticated user', async () => {
  let opened = false;
  await assert.rejects(
    linkGoogleAccount(
      { currentUser: null },
      {
        openPopup: async () => {
          opened = true;
        },
      },
    ),
    error => error.code === 'auth/no-current-user',
  );
  assert.equal(opened, false);
});
test('Google linking rejects another UID or a changed session', async () => {
  for (const changed of [false, true]) {
    const user = { uid: 'google-original', providerData: [] },
      auth = { currentUser: user };
    await assert.rejects(
      linkGoogleAccount(auth, {
        openPopup: async () => {
          if (changed) auth.currentUser = { uid: 'google-other' };
          return { user: changed ? user : { uid: 'google-other' } };
        },
      }),
      error => error.code === 'auth/user-mismatch',
    );
  }
});
test('an already linked Google account does not open another popup', async () => {
  const user = { uid: 'google-linked', providerData: [{ providerId: 'google.com' }] };
  let opened = false;
  const result = await linkGoogleAccount(
    { currentUser: user },
    {
      openPopup: async () => {
        opened = true;
      },
    },
  );
  assert.equal(result.alreadyLinked, true);
  assert.equal(opened, false);
  assert.equal(hasGoogleProvider(user), true);
});
test('Google popup and account collision errors do not expose credential details', () => {
  for (const code of [
    'auth/popup-blocked',
    'auth/popup-closed-by-user',
    'auth/cancelled-popup-request',
    'auth/account-exists-with-different-credential',
    'auth/credential-already-in-use',
    'auth/email-already-in-use',
    'auth/provider-already-linked',
    'auth/operation-not-allowed',
  ]) {
    const text = authErrorMessage({
      code,
      message: 'SECRET-GOOGLE-CREDENTIAL',
      credential: { accessToken: 'SECRET' },
    });
    assert.ok(text.length);
    assert.equal(text.includes('SECRET'), false);
  }
});
test('linked-account token refresh preserves current data until the same role is confirmed', async () => {
  const user = { uid: 'linked-data-user' },
    h = sessionHarness(async () => ({ claims: { role: 'student' } }));
  h.emit(user);
  await tick();
  const before = h.events.filter(event => event.status === 'restoring').length;
  await h.controller.refresh({ preserveData: true });
  assert.equal(h.events.filter(event => event.status === 'restoring').length, before);
  assert.equal(h.events.at(-1).role, 'student');
  h.controller.stop();
});
test('preserving data during a refresh still clears privileges when token verification fails', async () => {
  const user = { uid: 'linked-data-user' };
  let fail = false;
  const h = sessionHarness(async () => {
    if (fail) throw { code: 'auth/network-request-failed' };
    return { claims: { role: 'admin' } };
  });
  h.emit(user);
  await tick();
  fail = true;
  await h.controller.refresh({ preserveData: true });
  assert.equal(h.events.at(-1).status, 'error');
  assert.equal(h.events.at(-1).role, null);
  h.controller.stop();
});
