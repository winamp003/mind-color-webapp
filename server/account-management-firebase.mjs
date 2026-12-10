import { FieldPath } from 'firebase-admin/firestore';
import { accountGateAllows, accountGateRef, verifyAccountAccess } from './account-access.mjs';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { approvalReference, accountManagementLock } from './user-approval-firebase.mjs';

const historyLimit = 20;
const metadataLimit = 250;
const conflict = code => Object.assign(new Error(code), { status: 409, code });
const unavailable = () =>
  Object.assign(new Error('ACCOUNT_MANAGEMENT_UNAVAILABLE'), {
    status: 503,
    code: 'ACCOUNT_MANAGEMENT_UNAVAILABLE',
  });

async function checkRoleConstraints(db, uid, before, after) {
  if (before.role === after.role) return;
  const [enrollments, classes] = await Promise.all([
    db
      .collection('users')
      .doc(uid)
      .collection('enrollments')
      .select('status')
      .limit(metadataLimit + 1)
      .get(),
    db
      .collection('classes')
      .select()
      .limit(metadataLimit + 1)
      .get(),
  ]);
  if (enrollments.size > metadataLimit || classes.size > metadataLimit)
    throw conflict('CLASS_CONFLICT');
  if (enrollments.docs.some(doc => doc.data().status !== 'inactive'))
    throw conflict('CLASS_CONFLICT');
  if (classes.size) {
    const members = await db.getAll(
      ...classes.docs.map(doc => doc.ref.collection('members').doc(uid)),
      { fieldMask: ['status'] },
    );
    if (members.some(doc => doc.exists && doc.data().status !== 'inactive'))
      throw conflict('CLASS_CONFLICT');
  }
  if (before.role !== 'student') return;
  const [shared, submitted] = await Promise.all([
    db.collectionGroup('sharedRecords').where('authorUid', '==', uid).select().limit(1).get(),
    db
      .collectionGroup('submissions')
      .where('authorUid', '==', uid)
      .select('active')
      .limit(metadataLimit + 1)
      .get(),
  ]);
  if (
    !shared.empty ||
    submitted.size > metadataLimit ||
    submitted.docs.some(doc => doc.data().active !== false)
  ) {
    throw conflict('CONSENT_WITHDRAWAL_REQUIRED');
  }
}

export function firebaseAccountManagementDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
} = {}) {
  function services() {
    const result = servicesFactory();
    const local =
      env.NODE_ENV === 'test' &&
      env.CHAT_ALLOW_EMULATORS === 'true' &&
      env.FIREBASE_PROJECT_ID?.startsWith('demo-') &&
      [env.FIREBASE_AUTH_EMULATOR_HOST, env.FIRESTORE_EMULATOR_HOST].every(host =>
        /^(?:127\.0\.0\.1|localhost):\d+$/.test(host || ''),
      ) &&
      env.VERCEL !== '1' &&
      env.NETLIFY !== 'true';
    if (!local && env.ACCOUNT_MANAGEMENT_ENABLED !== 'true') throw unavailable();
    return result;
  }
  const operationRef = (db, id) => db.collection('accountOperations').doc(id);
  return {
    verifyToken: token => verifyFirebaseToken(token, { servicesFactory: services }),
    getUser: uid => services().auth.getUser(uid),
    setClaims: (uid, claims) => services().auth.setCustomUserClaims(uid, claims),
    setDisabled: (uid, disabled) => services().auth.updateUser(uid, { disabled }),
    revokeTokens: uid => services().auth.revokeRefreshTokens(uid),
    checkRoleConstraints: (uid, before, after) =>
      checkRoleConstraints(services().db, uid, before, after),
    async hasActiveAdminExcept(uid, actorUid) {
      const { auth, db } = services();
      // The request actor is an independently authenticated administrator, already
      // checked with a current bearer. Verify that account and its persisted gate again.
      if (uid === actorUid) return false;
      const actor = await auth.getUser(actorUid);
      if (actor.disabled || actor.customClaims?.role !== 'admin') return false;
      const gate = await accountGateRef(db, actorUid).get();
      if (!gate.exists) return !Object.hasOwn(actor.customClaims, 'accessVersion');
      const data = gate.data();
      return accountGateAllows(
        { uid: actorUid, ...actor.customClaims, auth_time: Math.floor(Date.now() / 1000) + 1 },
        data,
      );
    },
    async readOperation(id) {
      const snap = await operationRef(services().db, id).get();
      return snap.exists ? snap.data() : null;
    },
    async reserve(operation, identity) {
      const { db } = services();
      const ref = operationRef(db, operation.id),
        lock = accountManagementLock(db),
        gate = accountGateRef(db, operation.uid);
      return db.runTransaction(async tx => {
        await verifyAccountAccess(db, identity, tx);
        const [prior, global, previousGate, approval] = await tx.getAll(
          ref,
          lock,
          gate,
          approvalReference(db, operation.uid),
        );
        if (prior.exists) {
          if (
            prior.data().fingerprint !== operation.fingerprint ||
            prior.data().actorUid !== operation.actorUid
          ) {
            throw conflict('REQUEST_CONFLICT');
          }
          return { operation: prior.data(), created: false };
        }
        if (global.exists || previousGate.data()?.pending === true)
          throw conflict('ACCOUNT_CHANGE_BUSY');
        const oldApproval = approval.data();
        if (
          oldApproval &&
          oldApproval.state !== 'approved' &&
          oldApproval.writeAttempted !== false
        ) {
          throw conflict('APPROVAL_IN_PROGRESS');
        }
        if (
          operation.before.role === 'admin' &&
          !operation.before.disabled &&
          (operation.after.role !== 'admin' || operation.after.disabled)
        ) {
          const activeApprovals = await tx.get(
            db
              .collection('roleApprovals')
              .where('actorUid', '==', operation.uid)
              .where('state', '==', 'processing')
              .limit(1),
          );
          if (!activeApprovals.empty) throw conflict('APPROVAL_IN_PROGRESS');
        }
        const stored = {
          ...operation,
          previousGate: previousGate.exists ? previousGate.data() : null,
        };
        tx.create(ref, stored);
        tx.create(lock, { id: operation.id });
        tx.set(gate, {
          blocked: true,
          pending: true,
          version: operation.id,
          role: operation.before.role,
          minAuthTime: 0,
        });
        return { operation: stored, created: true };
      });
    },
    async transition(operation, expectedPhase, phase, patch = {}) {
      const { db } = services();
      const ref = operationRef(db, operation.id);
      return db.runTransaction(async tx => {
        const [current, lock] = await tx.getAll(ref, accountManagementLock(db));
        if (
          !current.exists ||
          current.data().phase !== expectedPhase ||
          lock.data()?.id !== operation.id
        )
          return null;
        tx.update(ref, { ...patch, phase });
        return { ...current.data(), ...patch, phase };
      });
    },
    async finish(
      operation,
      expectedPhase,
      { status, code = null, gate: gateMode, recoveryActorUid },
    ) {
      const { db } = services();
      const ref = operationRef(db, operation.id),
        lock = accountManagementLock(db),
        gate = accountGateRef(db, operation.uid);
      return db.runTransaction(async tx => {
        const [current, global, fence] = await tx.getAll(ref, lock, gate);
        if (
          !current.exists ||
          current.data().phase !== expectedPhase ||
          global.data()?.id !== operation.id ||
          fence.data()?.version !== operation.id ||
          fence.data()?.pending !== true
        )
          return null;
        const finishedAt = Date.now();
        const patch = {
          phase: status,
          status,
          code,
          finishedAt,
          ...(recoveryActorUid ? { recoveryActorUid } : {}),
        };
        if (gateMode === 'restore') {
          const previous = current.data().previousGate;
          if (previous) tx.set(gate, previous);
          else tx.delete(gate);
        } else {
          tx.set(gate, {
            blocked: operation.after.disabled,
            version: operation.id,
            role: operation.after.role,
            minAuthTime: Math.floor(finishedAt / 1000),
          });
        }
        tx.update(ref, patch);
        tx.delete(lock);
        return { ...current.data(), ...patch };
      });
    },
    async listOperations(cursor) {
      const { db } = services();
      let query = db
        .collection('accountOperations')
        .orderBy('createdAt', 'desc')
        .orderBy(FieldPath.documentId(), 'desc');
      if (cursor) {
        const position = await operationRef(db, cursor).get();
        if (!position.exists) throw conflict('INVALID_CURSOR');
        query = query.startAfter(position);
      }
      const data = await query.limit(historyLimit + 1).get();
      const page = data.docs.slice(0, historyLimit);
      return {
        operations: page.map(doc => doc.data()),
        nextCursor: data.size > historyLimit ? page.at(-1).id : null,
      };
    },
  };
}
