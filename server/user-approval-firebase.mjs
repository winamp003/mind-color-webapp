import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { accountGateAllows, accountGateRef } from './account-access.mjs';
import { ApprovalError, directoryApproval } from './user-approval-core.mjs';
export const approvalReference = (db, uid) =>
  db.collection('roleApprovals').doc(createHash('sha256').update(uid).digest('hex'));
export const accountManagementLock = db => db.doc('adminLocks/account-management');
const approvalRef = uid => approvalReference(getFirebaseAdminServices().db, uid);
// One masked batch for the visible admin-directory page only. It must never
// become a per-user lookup while scanning or filtering the Auth directory.
export async function readDirectoryApprovals(db, accounts) {
  if (!Array.isArray(accounts) || accounts.length > 50)
    throw new ApprovalError(400, 'INVALID_REQUEST');
  const page = accounts.filter(
    item =>
      typeof item?.uid === 'string' &&
      item.uid.trim() &&
      item.uid.length <= 128 &&
      !/[\/\\\u0000-\u001f\u007f]/.test(item.uid) &&
      item.uid !== '.' &&
      item.uid !== '..' &&
      typeof item.creationTime === 'string' &&
      Number.isFinite(Date.parse(item.creationTime)),
  );
  const approvals = new Map();
  if (!page.length) return approvals;
  const docs = await db.getAll(...page.map(item => approvalReference(db, item.uid)), {
    fieldMask: ['uid', 'accountCreatedHash', 'state', 'role', 'verifiedAt', 'requestedAt'],
  });
  for (const [index, item] of page.entries()) {
    const result = directoryApproval(item, docs[index]?.data());
    if (result) approvals.set(item.uid, result);
  }
  return approvals;
}
export function firebaseApprovalDependencies() {
  return {
    verifyToken: verifyFirebaseToken,
    getUser: uid => getFirebaseAdminServices().auth.getUser(uid),
    listUsers: (size, cursor) => getFirebaseAdminServices().auth.listUsers(size, cursor),
    readApproval: async uid => {
      const snapshot = await approvalRef(uid).get();
      return snapshot.exists ? snapshot.data() : null;
    },
    reserveApproval: (uid, data, identity) => {
      const { db } = getFirebaseAdminServices();
      return db.runTransaction(async tx => {
        const [lock, gate, actorGate] = await tx.getAll(
          accountManagementLock(db),
          accountGateRef(db, uid),
          accountGateRef(db, identity.uid),
        );
        if (!accountGateAllows(identity, actorGate.exists ? actorGate.data() : undefined))
          throw new ApprovalError(401, 'AUTH_REQUIRED');
        if (lock.exists || gate.exists) throw new ApprovalError(409, 'APPROVAL_LOCKED');
        tx.create(approvalReference(db, uid), {
          ...data,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    },
    updateApproval: (uid, data) =>
      approvalRef(uid).update({ ...data, updatedAt: FieldValue.serverTimestamp() }),
    setClaims: (uid, claims) => getFirebaseAdminServices().auth.setCustomUserClaims(uid, claims),
    now: Date.now,
  };
}
