import { getApps, initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createHmac } from 'node:crypto';
import { ChatError } from './chat-core.mjs';
import { verifyAccountAccess } from './account-access.mjs';
export function validateAdminEnvironment(env) {
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  if (!projectId) throw new ChatError(503, 'NOT_CONFIGURED');
  const emulated = Boolean(env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST);
  if (emulated) {
    const hosted = env.VERCEL === '1' || (env.NETLIFY === 'true' && env.NETLIFY_DEV !== 'true');
    const local = !hosted && (env.NETLIFY_DEV === 'true' || env.NODE_ENV === 'test');
    if (
      !local ||
      env.CHAT_ALLOW_EMULATORS !== 'true' ||
      !projectId.startsWith('demo-') ||
      ![env.FIREBASE_AUTH_EMULATOR_HOST, env.FIRESTORE_EMULATOR_HOST].every(host =>
        /^(localhost|127\.0\.0\.1):\d+$/.test(host || ''),
      )
    )
      throw new ChatError(503, 'NOT_CONFIGURED');
  } else if (projectId.startsWith('demo-')) throw new ChatError(503, 'NOT_CONFIGURED');
  if (Boolean(env.FIREBASE_CLIENT_EMAIL) !== Boolean(env.FIREBASE_PRIVATE_KEY))
    throw new ChatError(503, 'NOT_CONFIGURED');
  return { projectId, emulated };
}
export function getFirebaseAdminServices() {
  const env = process.env,
    { projectId, emulated } = validateAdminEnvironment(env);
  let app = getApps().find(item => item.name === 'mind-color-functions');
  if (app && app.options.projectId !== projectId) throw new ChatError(503, 'NOT_CONFIGURED');
  if (!app) {
    const options = { projectId };
    if (!emulated)
      options.credential = env.FIREBASE_CLIENT_EMAIL
        ? cert({
            projectId,
            clientEmail: env.FIREBASE_CLIENT_EMAIL,
            privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
          })
        : applicationDefault();
    app = initializeApp(options, 'mind-color-functions');
  }
  return { auth: getAuth(app), db: getFirestore(app) };
}
const safeFirebaseCodes = new Set([
  'app/invalid-credential',
  'app/invalid-app-options',
  'app/network-error',
  'auth/invalid-credential',
  'auth/insufficient-permission',
  'auth/internal-error',
  'auth/project-not-found',
  'auth/configuration-not-found',
  'auth/argument-error',
  'auth/invalid-argument',
  'auth/invalid-id-token',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/user-disabled',
  'auth/user-not-found',
]);
export async function verifyFirebaseToken(
  token,
  { servicesFactory = getFirebaseAdminServices } = {},
) {
  let auth, db;
  try {
    ({ auth, db } = servicesFactory());
  } catch (error) {
    const failure = error instanceof ChatError ? error : new ChatError(503, 'NOT_CONFIGURED');
    failure.authDiagnostic = {
      stage: 'admin-initialization',
      firebaseCode: safeFirebaseCodes.has(error?.code) ? error.code : null,
      projectMatchesToken: null,
    };
    throw failure;
  }
  let identity;
  try {
    identity = await auth.verifyIdToken(token, true);
  } catch (error) {
    const code = safeFirebaseCodes.has(error?.code) ? error.code : null;
    const backend = new Set([
      'app/invalid-credential',
      'app/invalid-app-options',
      'app/network-error',
      'auth/invalid-credential',
      'auth/insufficient-permission',
      'auth/internal-error',
      'auth/project-not-found',
      'auth/configuration-not-found',
    ]).has(code);
    let matches = null;
    try {
      const project = auth.app?.options?.projectId,
        claims = JSON.parse(
          Buffer.from(String(token).split('.')[1] || '', 'base64url').toString('utf8'),
        );
      if (project && typeof claims.aud === 'string') matches = claims.aud === project;
    } catch {}
    const failure = new ChatError(
      backend ? 503 : 401,
      backend ? 'SERVER_UNAVAILABLE' : 'AUTH_REQUIRED',
    );
    failure.authDiagnostic = {
      stage: 'token-verification',
      firebaseCode: code,
      projectMatchesToken: matches,
    };
    throw failure;
  }
  try {
    return await verifyAccountAccess(db, identity);
  } catch (error) {
    throw new ChatError(
      error?.status === 401 ? 401 : 503,
      error?.status === 401 ? 'AUTH_REQUIRED' : 'SERVER_UNAVAILABLE',
    );
  }
}
export async function consumeFirestoreQuota(uid, now = Date.now(), identity) {
  const secret = process.env.CHAT_SESSION_SECRET;
  if (!secret) throw new ChatError(503, 'NOT_CONFIGURED');
  const id = createHmac('sha256', secret).update('quota:v1:').update(uid).digest('hex');
  const db = getFirebaseAdminServices().db,
    ref = db.doc(`aiUsage/${id}`),
    minute = Math.floor(now / 60000),
    day = Math.floor(now / 86400000);
  await db.runTransaction(async tx => {
    if (identity?.uid !== uid) throw new ChatError(401, 'AUTH_REQUIRED');
    try {
      await verifyAccountAccess(db, identity, tx);
    } catch (error) {
      if (error?.status === 401) throw new ChatError(401, 'AUTH_REQUIRED');
      throw error;
    }
    const snapshot = await tx.get(ref),
      old = snapshot.data() || {},
      minuteCount = old.minute === minute ? Number(old.minuteCount) || 0 : 0,
      dayCount = old.day === day ? Number(old.dayCount) || 0 : 0;
    if (minuteCount >= 6 || dayCount >= 30) throw new ChatError(429, 'QUOTA_EXCEEDED');
    tx.set(ref, {
      minute,
      day,
      minuteCount: minuteCount + 1,
      dayCount: dayCount + 1,
      updatedAt: Timestamp.fromMillis(now),
      expiresAt: Timestamp.fromMillis((day + 2) * 86400000),
    });
  });
}
