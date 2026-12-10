import { getApp } from 'firebase/app';
import { getAuth, signOut } from 'firebase/auth';
import { getFirestore, disableNetwork, enableNetwork } from 'firebase/firestore';

function emulatorApp() {
  const app = getApp('mind-color-webapp');
  if (
    !import.meta.env.DEV ||
    app.options.projectId !== 'demo-mind-color' ||
    !['localhost', '127.0.0.1'].includes(location.hostname)
  )
    throw Error('Local synthetic emulator session required.');
  return app;
}
// Never return the ID token or provider credentials to the test runner.
export async function refreshStudentToken(marker) {
  const user = getAuth(emulatorApp()).currentUser;
  if (!user) throw Error('Synthetic student must be signed in.');
  await user.getIdToken(true);
  const result = await user.getIdTokenResult();
  return result.claims.role === 'student' && result.claims.mutationLockTest === marker;
}
export async function setRecordNetwork(enabled) {
  const db = getFirestore(emulatorApp());
  await (enabled ? enableNetwork(db) : disableNetwork(db));
}
export async function signOutSyntheticSession() {
  await signOut(getAuth(emulatorApp()));
}
