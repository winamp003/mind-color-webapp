/** Trusted operator utility. Never import this file from browser code. */
import { initializeApp, applicationDefault, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
const env = process.env,
  projectId = env.GOOGLE_CLOUD_PROJECT,
  uid = env.MIND_COLOR_PROVISION_UID,
  role = env.MIND_COLOR_PROVISION_ROLE;
const classId = env.MIND_COLOR_PROVISION_CLASS_ID || '',
  className = env.MIND_COLOR_PROVISION_CLASS_NAME || '',
  displayName = env.MIND_COLOR_PROVISION_DISPLAY_NAME || '',
  apply = process.argv.includes('--apply');
if (!projectId || !uid || !['student', 'teacher', 'admin'].includes(role))
  throw Error(
    'Set GOOGLE_CLOUD_PROJECT, MIND_COLOR_PROVISION_UID, and explicit MIND_COLOR_PROVISION_ROLE.',
  );
if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || (classId && !/^[A-Za-z0-9_-]{1,100}$/.test(classId)))
  throw Error('UID and class ID must be safe document identifiers.');
if (classId && (!className || !displayName))
  throw Error('Class assignment requires explicit class name and display name.');
if (role === 'admin' && classId)
  throw Error('An operator account does not receive a classroom membership.');
if (env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST)
  throw Error('Use seed-emulator.mjs for local fixtures.');
if (env.GOOGLE_APPLICATION_CREDENTIALS) {
  const credentialPath = realpathSync(resolve(env.GOOGLE_APPLICATION_CREDENTIALS)),
    repositoryPath = realpathSync(fileURLToPath(new URL('../', import.meta.url))),
    rel = relative(repositoryPath, credentialPath);
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel)))
    throw Error('Keep service account credentials outside this repository.');
}
console.log(
  JSON.stringify(
    {
      projectId,
      uid,
      role,
      classId: classId || null,
      apply,
      scope: 'synthetic example.test accounts only',
    },
    null,
    2,
  ),
);
if (!apply) {
  console.log(
    'Dry run only. Review target project, UID, role and class, then a trusted operator may rerun with --apply. No credentials used and nothing changed.',
  );
} else {
  const app = initializeApp(
    { projectId, credential: applicationDefault() },
    'mind-color-trusted-provision',
  );
  try {
    const auth = getAuth(app),
      db = getFirestore(app),
      user = await auth.getUser(uid);
    if (!user.email?.endsWith('@example.test'))
      throw Error('Phase 2 provisioning is restricted to synthetic @example.test test accounts.');
    const currentProfile = await db.doc(`users/${uid}`).get(),
      enrollments = await db.collection(`users/${uid}/enrollments`).get(),
      batch = db.batch(),
      timestamp = FieldValue.serverTimestamp();
    for (const enrollment of enrollments.docs) {
      if (enrollment.id === classId && enrollment.data().role === role) continue;
      batch.set(
        db.doc(`classes/${enrollment.id}/members/${uid}`),
        { status: 'inactive', updatedAt: timestamp },
        { merge: true },
      );
      batch.set(enrollment.ref, { status: 'inactive' }, { merge: true });
    }
    batch.set(db.doc(`users/${uid}`), {
      displayName: displayName || user.displayName || '테스트 사용자',
      createdAt: currentProfile.exists ? currentProfile.data().createdAt : timestamp,
      updatedAt: timestamp,
    });
    if (classId) {
      batch.set(
        db.doc(`classes/${classId}`),
        { name: className, updatedAt: timestamp },
        { merge: true },
      );
      batch.set(
        db.doc(`classes/${classId}/members/${uid}`),
        { role, status: 'active', displayName, updatedAt: timestamp },
        { merge: true },
      );
      batch.set(db.doc(`users/${uid}/enrollments/${classId}`), {
        classId,
        className,
        role,
        status: 'active',
      });
    }
    await batch.commit();
    await auth.setCustomUserClaims(uid, { ...(user.customClaims || {}), role });
    await auth.revokeRefreshTokens(uid);
    console.log(
      'Trusted test-account provisioning completed. Sign out and in again to receive the new role claim.',
    );
  } catch (error) {
    console.error(
      `Provisioning failed (${error.code || 'validation-error'}). A trusted operator must check partial Auth/Firestore updates. No credential values are printed.`,
    );
    process.exitCode = 1;
  } finally {
    await deleteApp(app);
  }
}
