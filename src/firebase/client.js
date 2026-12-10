import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  browserSessionPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
} from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  connectFirestoreEmulator,
} from 'firebase/firestore';
const fields = {
  apiKey: 'VITE_FIREBASE_API_KEY',
  authDomain: 'VITE_FIREBASE_AUTH_DOMAIN',
  projectId: 'VITE_FIREBASE_PROJECT_ID',
  appId: 'VITE_FIREBASE_APP_ID',
};
export function readFirebaseConfig(env = {}) {
  const config = Object.fromEntries(
    Object.entries(fields).map(([name, key]) => [name, String(env[key] || '').trim()]),
  );
  const missing = Object.entries(fields)
    .filter(([name]) => !config[name] || /[<>]|your[-_]|replace[-_]|입력/i.test(config[name]))
    .map(([, key]) => key);
  if (missing.length) return { status: 'unconfigured', missing };
  for (const [name, key] of Object.entries({
    messagingSenderId: 'VITE_FIREBASE_MESSAGING_SENDER_ID',
    storageBucket: 'VITE_FIREBASE_STORAGE_BUCKET',
  }))
    if (env[key]) config[name] = String(env[key]).trim();
  const emulator = env.VITE_FIREBASE_USE_EMULATORS === 'true';
  if (emulator && env.DEV !== true)
    return { status: 'error', error: '에뮬레이터는 로컬 개발 환경에서만 사용할 수 있습니다.' };
  if (emulator && !config.projectId.startsWith('demo-'))
    return { status: 'error', error: '에뮬레이터에는 demo- 테스트 프로젝트만 사용해 주세요.' };
  if (!emulator && config.projectId.startsWith('demo-'))
    return { status: 'error', error: '테스트 프로젝트에는 에뮬레이터 설정이 필요합니다.' };
  const authHost = String(
    env.VITE_FIREBASE_AUTH_EMULATOR_HOST || env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1',
  );
  const firestoreHost = String(
    env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST || env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1',
  );
  if (
    emulator &&
    [authHost, firestoreHost].some(host => !['localhost', '127.0.0.1'].includes(host))
  )
    return { status: 'error', error: '에뮬레이터 호스트는 로컬 주소만 허용됩니다.' };
  const authPort = Number(env.VITE_FIREBASE_AUTH_EMULATOR_PORT || 9099),
    firestorePort = Number(env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT || 8080);
  if (
    emulator &&
    [authPort, firestorePort].some(port => !Number.isInteger(port) || port < 1 || port > 65535)
  )
    return { status: 'error', error: '에뮬레이터 포트를 확인해 주세요.' };
  return { status: 'ready', config, emulator, authHost, firestoreHost, authPort, firestorePort };
}
export function initializeFirebase(env = import.meta.env || {}) {
  const settings = readFirebaseConfig(env);
  if (settings.status !== 'ready') return settings;
  try {
    const existing = getApps().find(app => app.name === 'mind-color-webapp');
    if (existing && existing.options.projectId !== settings.config.projectId)
      throw Error('Configuration changed');
    const app = existing || initializeApp(settings.config, 'mind-color-webapp');
    // Initialize App Check here, before Auth/Firestore access, when configured.
    const auth = existing
      ? getAuth(app)
      : initializeAuth(app, {
          persistence: browserSessionPersistence,
          popupRedirectResolver: browserPopupRedirectResolver,
        });
    auth.languageCode = 'ko';
    const db = initializeFirestore(app, { localCache: memoryLocalCache() });
    if (settings.emulator && !existing) {
      connectAuthEmulator(auth, `http://${settings.authHost}:${settings.authPort}`, {
        disableWarnings: true,
      });
      connectFirestoreEmulator(db, settings.firestoreHost, settings.firestorePort);
    }
    return { status: 'ready', app, auth, db, emulator: settings.emulator };
  } catch {
    return {
      status: 'error',
      error: 'Firebase를 초기화하지 못했습니다. 웹 앱 설정과 허용 도메인을 확인해 주세요.',
    };
  }
}
