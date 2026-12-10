/** Trusted local server setup only. Never import from browser code. */
import fs from 'node:fs';
import path from 'node:path';
export function configureLocalApprovalEnvironment(root, web, env = process.env) {
  const projectId = web.VITE_FIREBASE_PROJECT_ID?.trim();
  if (!projectId) throw Error('Local administrator server is not configured.');
  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_PROJECT_ID !== projectId)
    throw Error('Local administrator project mismatch.');
  if (web.VITE_FIREBASE_USE_EMULATORS === 'true') {
    if (
      env.NODE_ENV !== 'test' ||
      env.CHAT_ALLOW_EMULATORS !== 'true' ||
      !projectId.startsWith('demo-') ||
      ![env.FIREBASE_AUTH_EMULATOR_HOST, env.FIRESTORE_EMULATOR_HOST].every(host =>
        /^(127\.0\.0\.1|localhost):\d+$/.test(host || ''),
      )
    )
      throw Error('Explicit local demo environment required.');
    env.FIREBASE_PROJECT_ID = projectId;
    return;
  }
  if (
    env.FIREBASE_AUTH_EMULATOR_HOST ||
    env.FIRESTORE_EMULATOR_HOST ||
    projectId.startsWith('demo-')
  )
    throw Error('Do not mix project environments.');
  env.FIREBASE_PROJECT_ID = projectId;
  if (env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) return;
  const pointer = path.join(root, '.admin-credential-path.local');
  let file =
    env.GOOGLE_APPLICATION_CREDENTIALS ||
    (fs.existsSync(pointer)
      ? fs
          .readFileSync(pointer, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      : '');
  if ((file.startsWith('"') && file.endsWith('"')) || (file.startsWith("'") && file.endsWith("'")))
    file = file.slice(1, -1);
  if (!file) return; // ADC may be supplied by the trusted runtime.
  if (!path.isAbsolute(file)) throw Error('Absolute administrator credential path required.');
  const resolved = fs.realpathSync(file),
    relative = path.relative(fs.realpathSync(root), resolved);
  if (
    !relative ||
    (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
  )
    throw Error('Keep credentials outside the repository.');
  const metadata = JSON.parse(fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, ''));
  if (metadata.type === 'service_account' && metadata.project_id !== projectId)
    throw Error('Administrator credential project mismatch.');
  env.GOOGLE_APPLICATION_CREDENTIALS = resolved;
}
