/** Single-account admin bootstrap: real Auth inspection first, explicit confirmation before write. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { initializeApp, applicationDefault, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  BootstrapError,
  validateTarget,
  inspectAdminTarget,
  applyAdminTarget,
} from './lib/admin-bootstrap.mjs';

const root = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const targetPath = path.join(root, '.admin-target.local.json');
const reviewPath = path.join(root, '.admin-review.local.json');
const fail = code => {
  throw new BootstrapError(code);
};
const emit = result => process.stdout.write(JSON.stringify(result, null, 2) + '\n');
let app;
try {
  if (fs.realpathSync(process.cwd()) !== root) fail('RUN_FROM_REPOSITORY_ROOT');
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const allowed = new Set([
    '--inspect',
    '--apply',
    '--include-profile',
    '--confirm-project',
    '--confirm-uid',
    '--review',
  ]);
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!allowed.has(flag) || Object.hasOwn(options, flag)) fail('INVALID_ARGUMENTS');
    if (['--inspect', '--apply', '--include-profile'].includes(flag)) options[flag] = true;
    else {
      if (!args[i + 1] || args[i + 1].startsWith('--')) fail('INVALID_ARGUMENTS');
      options[flag] = args[++i];
    }
  }
  if ((options['--inspect'] || options['--include-profile']) && apply) fail('INVALID_ARGUMENTS');
  if (!apply && Object.keys(options).some(key => key.startsWith('--confirm') || key === '--review'))
    fail('INVALID_ARGUMENTS');
  if (!fs.existsSync(targetPath)) fail('TARGET_FILE_REQUIRED');
  let target;
  try {
    target = JSON.parse(fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    fail('INVALID_TARGET_FILE');
  }
  validateTarget(target);
  if (target.projectId.startsWith('demo-')) fail('CLOUD_PROJECT_REQUIRED');
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST)
    fail('EMULATOR_NOT_ALLOWED');
  const web = loadEnv('development', root, 'VITE_FIREBASE_');
  if (web.VITE_FIREBASE_USE_EMULATORS === 'true') fail('EMULATOR_NOT_ALLOWED');
  if (!web.VITE_FIREBASE_PROJECT_ID) fail('WEB_PROJECT_NOT_CONFIGURED');
  if (web.VITE_FIREBASE_PROJECT_ID.trim() !== target.projectId) fail('WEB_PROJECT_MISMATCH');
  for (const name of ['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'FIREBASE_PROJECT_ID']) {
    if (process.env[name] && process.env[name].trim() !== target.projectId)
      fail('SERVER_PROJECT_MISMATCH');
  }

  const credentialPointer = path.join(root, '.admin-credential-path.local');
  let localCredentialPath = fs.existsSync(credentialPointer)
    ? fs
        .readFileSync(credentialPointer, 'utf8')
        .replace(/^\uFEFF/, '')
        .trim()
    : '';
  if (
    localCredentialPath.length > 1 &&
    ((localCredentialPath.startsWith('\"') && localCredentialPath.endsWith('\"')) ||
      (localCredentialPath.startsWith("'") && localCredentialPath.endsWith("'")))
  )
    localCredentialPath = localCredentialPath.slice(1, -1);
  if (localCredentialPath.includes('\n') || localCredentialPath.includes('\r'))
    fail('ONE_CREDENTIAL_FILE_PATH_REQUIRED');
  const explicitCredential = process.env.GOOGLE_APPLICATION_CREDENTIALS || localCredentialPath;
  if (explicitCredential && !path.isAbsolute(explicitCredential))
    fail('ABSOLUTE_CREDENTIAL_FILE_PATH_REQUIRED');
  if (
    process.env.GOOGLE_APPLICATION_CREDENTIALS &&
    localCredentialPath &&
    path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS) !== path.resolve(localCredentialPath)
  )
    fail('CREDENTIAL_FILE_SELECTION_MISMATCH');
  const credentialFile =
    explicitCredential ||
    (process.env.APPDATA
      ? path.join(process.env.APPDATA, 'gcloud', 'application_default_credentials.json')
      : '');
  if (!credentialFile || !fs.existsSync(credentialFile)) fail('LOCAL_ADMIN_CREDENTIALS_REQUIRED');
  const credentialPath = fs.realpathSync(path.resolve(credentialFile));
  const relative = path.relative(root, credentialPath);
  if (
    !relative ||
    (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
  )
    fail('CREDENTIALS_MUST_STAY_OUTSIDE_REPOSITORY');
  let credentialMetadata;
  try {
    credentialMetadata = JSON.parse(fs.readFileSync(credentialPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    fail('INVALID_LOCAL_CREDENTIAL_FILE');
  }
  if (
    credentialMetadata.type === 'service_account' &&
    credentialMetadata.project_id !== target.projectId
  )
    fail('CREDENTIAL_PROJECT_MISMATCH');
  credentialMetadata = null;
  if (explicitCredential) process.env.GOOGLE_APPLICATION_CREDENTIALS = credentialPath;
  // ADC reads the local file; neither credentials nor token responses are logged.
  app = initializeApp(
    { projectId: target.projectId, credential: applicationDefault() },
    'mind-color-admin-bootstrap',
  );
  const auth = getAuth(app);
  if (!apply) {
    const review = await inspectAdminTarget({ auth, target });
    let profile;
    if (options['--include-profile']) {
      try {
        const { getFirestore } = await import('firebase-admin/firestore');
        const snapshot = await getFirestore(app)
          .doc('users/' + target.uid)
          .get();
        const data = snapshot.data() || {};
        profile = {
          status: 'read',
          exists: snapshot.exists,
          hasRoleField: Object.hasOwn(data, 'role'),
          role: ['student', 'teacher', 'admin'].includes(data.role) ? data.role : null,
          adminBoolean: data.admin === true,
        };
      } catch {
        profile = { status: 'not-verified' };
      }
    }
    fs.writeFileSync(reviewPath, JSON.stringify(review, null, 2) + '\n', { mode: 0o600 });
    emit({
      mode: 'inspect',
      remoteUserVerified: true,
      webProjectMatchesTarget: true,
      projectId: target.projectId,
      uid: target.uid,
      email: review.maskedEmail,
      currentRole: review.currentRole,
      adminRegistered: review.adminRegistered,
      hasRoleClaim: review.hasRoleClaim,
      legacyAdminBoolean: review.legacyAdminBoolean,
      ...(profile ? { firestoreProfile: profile } : {}),
      reviewId: review.reviewId,
      writePerformed: false,
      firestoreChanged: false,
      otherUsersChanged: false,
      next: review.adminRegistered
        ? 'Sign out and sign in; verify a fresh ID token and the operator screen.'
        : 'Confirm this exact project, UID, and the role change with the user before applying.',
    });
  } else {
    let review;
    try {
      review = JSON.parse(fs.readFileSync(reviewPath, 'utf8'));
    } catch {
      fail('INSPECT_FIRST');
    }
    const outcome = await applyAdminTarget({
      auth,
      target,
      review,
      confirmation: {
        projectId: options['--confirm-project'],
        uid: options['--confirm-uid'],
        reviewId: options['--review'],
      },
    });
    emit({
      mode: 'apply',
      projectId: target.projectId,
      uid: target.uid,
      ...outcome,
      firestoreChanged: false,
      otherUsersChanged: false,
      browserTokenVerified: false,
      operatorScreenVerified: false,
      next: 'Sign out and sign in again, then verify that the operator screen is visible.',
    });
  }
} catch (error) {
  const authCodes = new Set([
    'auth/user-not-found',
    'auth/insufficient-permission',
    'auth/invalid-credential',
    'app/invalid-credential',
    'auth/project-not-found',
  ]);
  emit({
    status: 'not-completed',
    code:
      error instanceof BootstrapError
        ? error.code
        : authCodes.has(error?.code)
          ? error.code
          : 'ADMIN_INSPECTION_OR_OPERATION_FAILED',
    writeAttempted: error?.writeAttempted === true,
    writeCompleted: error?.writeCompleted === true,
    adminRegistrationVerified: false,
  });
  process.exitCode = 1;
} finally {
  if (app) await deleteApp(app).catch(() => {});
}
