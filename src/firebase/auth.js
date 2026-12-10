import {
  onIdTokenChanged,
  getIdTokenResult,
  signInWithEmailAndPassword,
  signOut,
  setPersistence,
  browserSessionPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  linkWithPopup,
} from 'firebase/auth';
export const trustedRole = claims =>
  ['student', 'teacher', 'admin'].includes(claims?.role) ? claims.role : null;
export function authErrorMessage(error) {
  const messages = {
    'auth/invalid-credential': '이메일 또는 비밀번호를 확인해 주세요.',
    'auth/wrong-password': '이메일 또는 비밀번호를 확인해 주세요.',
    'auth/user-not-found': '이메일 또는 비밀번호를 확인해 주세요.',
    'auth/invalid-email': '올바른 이메일 주소를 입력해 주세요.',
    'auth/missing-password': '비밀번호를 입력해 주세요.',
    'auth/too-many-requests': '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.',
    'auth/user-disabled': '사용이 중지된 계정입니다. 관리자에게 문의해 주세요.',
    'auth/network-request-failed':
      '인증 서버에 연결하지 못했습니다. 인터넷 또는 에뮬레이터 실행 상태를 확인해 주세요.',
    'auth/operation-not-allowed': 'Firebase Console에서 해당 로그인 방법을 활성화해 주세요.',
    'auth/invalid-api-key': 'Firebase 웹 앱 설정을 확인해 주세요.',
    'auth/unauthorized-domain': 'Firebase Console에서 현재 웹앱 도메인을 승인해 주세요.',
    'auth/popup-blocked': '팝업이 차단됐어요. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.',
    'auth/popup-closed-by-user': 'Google 로그인이 취소됐어요. 다시 시도할 수 있어요.',
    'auth/cancelled-popup-request': '이전 Google 로그인 요청이 취소됐어요.',
    'auth/account-exists-with-different-credential':
      '기존 로그인 방법으로 로그인한 뒤 Google 계정을 연결해 주세요.',
    'auth/credential-already-in-use':
      '이 Google 계정은 다른 계정에 연결되어 있어요. 다른 Google 계정을 선택해 주세요.',
    'auth/email-already-in-use':
      '이미 사용 중인 이메일이에요. 기존 계정으로 로그인한 뒤 연결해 주세요.',
    'auth/provider-already-linked': '이미 Google 계정이 연결되어 있어요. 새로고침해 주세요.',
    'auth/no-current-user': '먼저 기존 계정으로 로그인해 주세요.',
    'auth/user-mismatch': '연결 중 계정이 바뀌었어요. 현재 계정을 확인한 뒤 다시 시도해 주세요.',
    'auth/not-configured': 'Firebase 로그인 설정이 필요해요.',
  };
  return messages[error?.code] || '인증을 완료하지 못했습니다. 설정을 확인하고 다시 시도해 주세요.';
}
export async function login(auth, email, password) {
  if (!auth) throw Error('Firebase 인증 설정이 필요합니다.');
  await setPersistence(auth, browserSessionPersistence);
  return signInWithEmailAndPassword(auth, email.trim(), password);
}
export const logout = auth => signOut(auth);
export const hasGoogleProvider = user =>
  Boolean(user?.providerData?.some(item => item.providerId === 'google.com'));
const authActionError = code =>
  Object.assign(new Error('Authentication action could not be completed.'), { code });
function googleProvider(email = '') {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    ...(email ? { login_hint: email } : {}),
  });
  return provider;
}
export function loginWithGoogle(auth, { openPopup = signInWithPopup } = {}) {
  if (!auth) throw authActionError('auth/not-configured');
  return openPopup(auth, googleProvider());
}
export async function linkGoogleAccount(auth, { openPopup = linkWithPopup } = {}) {
  const user = auth?.currentUser;
  if (!user) throw authActionError('auth/no-current-user');
  if (hasGoogleProvider(user)) return { user, alreadyLinked: true };
  const uid = user.uid,
    result = await openPopup(user, googleProvider(user.email));
  if (result.user.uid !== uid || auth.currentUser?.uid !== uid)
    throw authActionError('auth/user-mismatch');
  return { user: result.user };
}

export function observeSession(
  auth,
  onChange,
  { subscribe = onIdTokenChanged, readToken = getIdTokenResult, includeAccess = false } = {},
) {
  let activeUser = null,
    epoch = 0,
    forced = false,
    stopped = false,
    pending = null;
  function select(user) {
    if (activeUser !== user) {
      activeUser = user;
      epoch++;
      forced = false;
      pending = null;
    }
  }
  const active = (user, version) =>
    !stopped && version === epoch && activeUser === user && auth.currentUser === user;
  function read(user, force) {
    if (pending?.user === user) return pending.promise;
    const version = epoch,
      request = { user, force, promise: null };
    pending = request;
    request.promise = (async () => {
      try {
        const token = await readToken(user, force);
        if (!active(user, version)) return;
        const role = trustedRole(token.claims);
        const next = { user, role, status: role ? 'authenticated' : 'unapproved' };
        if (includeAccess) {
          const claims = token.claims;
          next.access = { uid: user.uid, auth_time: claims.auth_time };
          for (const key of ['role', 'accessVersion'])
            if (Object.hasOwn(claims, key)) next.access[key] = claims[key];
        }
        onChange(next);
      } catch (error) {
        if (active(user, version))
          onChange({ user, role: null, status: 'error', error: authErrorMessage(error) });
      } finally {
        if (pending === request) pending = null;
      }
    })();
    return request.promise;
  }
  function changed(user) {
    if (stopped) return;
    select(user);
    if (!user) {
      onChange({ user: null, role: null, status: 'signed-out' });
      return;
    }
    // Mark before refreshing: the SDK emits another token event after refresh.
    const force = !forced;
    if (force) {
      forced = true;
      onChange({ user, role: null, status: 'restoring' });
    }
    return read(user, force);
  }
  const unsubscribe = subscribe(auth, user => {
    void changed(user);
  });
  return {
    stop() {
      stopped = true;
      epoch++;
      pending = null;
      unsubscribe();
    },
    refresh({ preserveData = false } = {}) {
      if (stopped) return Promise.resolve();
      const user = auth.currentUser;
      select(user);
      if (!user) return Promise.resolve(changed(null));
      if (pending?.user === user && pending.force) return pending.promise;
      // Invalidate an older cached read before explicitly requesting a fresh token.
      epoch++;
      pending = null;
      forced = true;
      if (!preserveData) onChange({ user, role: null, status: 'restoring' });
      return read(user, true);
    },
  };
}
