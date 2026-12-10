import fs from 'node:fs';
import path from 'node:path';
import { createPrivateKey } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadEnv } from 'vite';
import { validateAdminEnvironment } from '../server/firebase-admin.mjs';
const webKeys = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
];
const serverKeys = [
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'CHAT_SESSION_SECRET',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
];
const present = value => typeof value === 'string' && Boolean(value.trim());
const keyParses = value => {
  try {
    return createPrivateKey(value.replace(/\\n/g, '\n')).asymmetricKeyType === 'rsa';
  } catch {
    return false;
  }
};
export function inspectLocalEnvironment({ env = process.env, web, root = process.cwd() } = {}) {
  web ??= loadEnv('development', root, 'VITE_');
  const issues = [];
  if (webKeys.some(k => !present(web[k]))) issues.push('FIREBASE_WEB_CONFIGURATION_MISSING');
  if (!present(env.OPENAI_API_KEY)) issues.push('OPENAI_API_KEY_MISSING');
  const longEnough =
    present(env.CHAT_SESSION_SECRET) && Buffer.byteLength(env.CHAT_SESSION_SECRET) >= 32;
  if (!present(env.CHAT_SESSION_SECRET)) issues.push('CHAT_SESSION_SECRET_MISSING');
  else if (!longEnough) issues.push('CHAT_SESSION_SECRET_TOO_SHORT');
  if (!present(env.FIREBASE_PROJECT_ID)) issues.push('FIREBASE_PROJECT_ID_MISSING');
  else if (
    present(web.VITE_FIREBASE_PROJECT_ID) &&
    env.FIREBASE_PROJECT_ID.trim() !== web.VITE_FIREBASE_PROJECT_ID.trim()
  )
    issues.push('FIREBASE_PROJECT_ID_MISMATCH');
  const forbiddenNames = [...new Set([...Object.keys(env), ...Object.keys(web)])].filter(k =>
    /^VITE_.*(?:OPENAI|PRIVATE_KEY|SERVICE_ACCOUNT|PASSWORD|SECRET|GOOGLE_APPLICATION_CREDENTIALS)/i.test(
      k,
    ),
  );
  if (forbiddenNames.length) issues.push('CLIENT_SERVER_SECRET_NAME_FORBIDDEN');
  const emulated = Boolean(env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST);
  let credentialFormatValid = false,
    runtimeValid = false;
  try {
    validateAdminEnvironment(env);
    runtimeValid = true;
  } catch {
    issues.push(
      emulated ? 'UNSAFE_EMULATOR_CONFIGURATION' : 'FIREBASE_RUNTIME_CONFIGURATION_INVALID',
    );
  }
  if (!emulated && web.VITE_FIREBASE_USE_EMULATORS === 'true')
    issues.push('EMULATOR_WEB_SERVER_MISMATCH');
  if (emulated) {
    credentialFormatValid =
      runtimeValid &&
      web.VITE_FIREBASE_USE_EMULATORS === 'true' &&
      env.FIREBASE_PROJECT_ID === web.VITE_FIREBASE_PROJECT_ID;
    if (runtimeValid && !credentialFormatValid) issues.push('EMULATOR_WEB_SERVER_MISMATCH');
  } else if (Boolean(env.FIREBASE_CLIENT_EMAIL) !== Boolean(env.FIREBASE_PRIVATE_KEY))
    issues.push('FIREBASE_SERVICE_ACCOUNT_PAIR_INCOMPLETE');
  else if (Boolean(env.FIREBASE_CLIENT_EMAIL) && Boolean(env.FIREBASE_PRIVATE_KEY)) {
    credentialFormatValid =
      /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(env.FIREBASE_CLIENT_EMAIL) &&
      keyParses(env.FIREBASE_PRIVATE_KEY);
    if (!credentialFormatValid) issues.push('FIREBASE_SERVICE_ACCOUNT_FORMAT_INVALID');
  } else if (present(env.GOOGLE_APPLICATION_CREDENTIALS)) {
    try {
      const file = env.GOOGLE_APPLICATION_CREDENTIALS;
      if (!path.isAbsolute(file)) throw Error();
      const resolved = fs.realpathSync(file),
        relative = path.relative(fs.realpathSync(root), resolved);
      if (
        !relative ||
        (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
      )
        throw Error();
      const data = JSON.parse(fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, ''));
      credentialFormatValid =
        data.type === 'service_account' &&
        data.project_id === env.FIREBASE_PROJECT_ID &&
        present(data.client_email) &&
        keyParses(data.private_key);
      if (!credentialFormatValid) issues.push('FIREBASE_ADC_FILE_INVALID');
    } catch {
      issues.push('FIREBASE_ADC_FILE_INVALID');
    }
  } else issues.push('FIREBASE_SERVER_CREDENTIALS_MISSING');
  return {
    status: issues.length ? 'NOT_READY' : 'READY_FOR_APPROVED_LIVE_TEST',
    requiredWeb: webKeys.map(name => ({ name, present: present(web[name]) })),
    server: serverKeys.map(name => ({ name, present: present(env[name]) })),
    sessionSecretMeetsMinimum: longEnough,
    credentialFormatValid,
    issues,
    forbiddenNames,
    networkRequestsSent: false,
    firebaseAuthenticationVerified: false,
    openAIConnectivityVerified: false,
    paidApiApprovalRequired: true,
    valuesPrinted: false,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = inspectLocalEnvironment();
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.status === 'READY_FOR_APPROVED_LIVE_TEST' ? 0 : 2;
  } catch {
    console.log(
      JSON.stringify({
        status: 'NOT_READY',
        issues: ['LOCAL_ENVIRONMENT_CHECK_FAILED'],
        valuesPrinted: false,
        networkRequestsSent: false,
      }),
    );
    process.exitCode = 2;
  }
}
