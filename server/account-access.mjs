import { accountGateAllows } from '../src/firebase/access-policy.js';
export { accountGateAllows };

export function accountGateRef(db, uid) {
  if (
    typeof uid !== 'string' ||
    !uid ||
    uid.length > 128 ||
    uid.includes('/') ||
    uid === '.' ||
    uid === '..' ||
    /[\u0000-\u001f\u007f]/.test(uid)
  ) {
    throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401, code: 'AUTH_REQUIRED' });
  }
  return db.collection('accountAccess').doc(uid);
}

export async function verifyAccountAccess(db, identity, transaction) {
  const ref = accountGateRef(db, identity?.uid);
  const snapshot = await (transaction ? transaction.get(ref) : ref.get());
  if (!accountGateAllows(identity, snapshot.exists ? snapshot.data() : undefined)) {
    throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401, code: 'AUTH_REQUIRED' });
  }
  return identity;
}
