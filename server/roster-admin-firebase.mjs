// 학생 명렬 with the Admin SDK (가입·승인 개편 v2 2단계, server/roster-admin-core.mjs). Every save
// and delete runs under the global administrator lock (adminLocks/account-management) with a
// request ID in rosterOperations, the way class management does. Each step is one transaction that
// writes whole classes and moves the set version, so a failure midway leaves a whole roster that
// can still be read: the old one, or the old one with some classes already replaced. History goes
// to staffChanges (type 'roster') with ids and counts only, never a name.
import { FieldPath } from 'firebase-admin/firestore';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess } from './account-access.mjs';
import { accountManagementLock } from './user-approval-firebase.mjs';
import { parseRosterWorkbook, rosterHash } from './roster-import.mjs';
import {
  ROSTER_STEP_WRITES,
  RosterAdminError,
  comparable,
  entryId,
  operationView,
  planSet,
  planSteps,
  planTotals,
  previewView,
  rosterFail,
  rosterReview,
  setId,
} from './roster-admin-core.mjs';
import { schoolClassByCode } from '../src/school-classes.js';

const ENTRY_LIMIT = 3000;
const SET_LIMIT = 60;
// A save left "processing" by a stopped function can be cleared after this long.
export const ROSTER_RECOVER_AFTER_MS = 2 * 60 * 1000;

export function firebaseRosterAdminDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
  now = Date.now,
  parse = parseRosterWorkbook,
  stepWrites = ROSTER_STEP_WRITES,
} = {}) {
  // The roster belongs to class management: the same switch turns it on (Emulator tests: always).
  function services() {
    const local =
      env.NODE_ENV === 'test' &&
      env.CHAT_ALLOW_EMULATORS === 'true' &&
      env.FIREBASE_PROJECT_ID?.startsWith('demo-') &&
      [env.FIREBASE_AUTH_EMULATOR_HOST, env.FIRESTORE_EMULATOR_HOST].every(host =>
        /^(127\.0\.0\.1|localhost):\d+$/.test(host || ''),
      ) &&
      env.NETLIFY !== 'true' &&
      env.VERCEL !== '1';
    if (!local && env.CLASS_MANAGEMENT_ENABLED !== 'true') rosterFail(503, 'ROSTER_UNAVAILABLE');
    return servicesFactory();
  }
  const db = () => services().db;
  async function authorize(token) {
    const identity = await verifyFirebaseToken(token, { servicesFactory: services });
    const user = await services().auth.getUser(identity.uid);
    if (
      identity.role !== 'admin' ||
      user.uid !== identity.uid ||
      user.disabled ||
      user.customClaims?.role !== 'admin' ||
      user.customClaims.accessVersion !== identity.accessVersion
    )
      rosterFail(403, 'ADMIN_REQUIRED');
    return identity;
  }
  const entries = () => db().collection('schoolRosterEntries');
  const sets = () => db().collection('schoolRosterSets');
  const operations = () => db().collection('rosterOperations');
  async function readEntries(schoolYear, grade) {
    let query = entries().where('schoolYear', '==', schoolYear);
    if (grade !== undefined) query = query.where('grade', '==', grade);
    const snapshot = await query.limit(ENTRY_LIMIT + 1).get();
    if (snapshot.size > ENTRY_LIMIT) rosterFail(409, 'ROSTER_LIMIT');
    return snapshot.docs.map(doc => doc.data());
  }
  async function readSet(schoolYear, grade) {
    const snap = await sets().doc(setId(schoolYear, grade)).get();
    return snap.exists ? snap.data() : null;
  }
  // The plan of every year+grade the file carries.
  async function uploadPlans(parsed) {
    const plans = [];
    for (const target of parsed.sets) {
      const replace = new Map(
        target.codes.map(code => [
          code,
          parsed.entries.filter(
            entry =>
              entry.schoolYear === target.schoolYear &&
              entry.grade === target.grade &&
              entry.code === code,
          ),
        ]),
      );
      plans.push(
        planSet({
          schoolYear: target.schoolYear,
          grade: target.grade,
          entries: await readEntries(target.schoolYear, target.grade),
          set: await readSet(target.schoolYear, target.grade),
          replace,
        }),
      );
    }
    return plans;
  }
  async function deletePlans(schoolYear) {
    const stored = await readEntries(schoolYear);
    const grades = [...new Set(stored.map(entry => entry.grade))].sort((a, b) => a - b);
    const plans = [];
    for (const grade of grades) {
      const list = stored.filter(entry => entry.grade === grade);
      plans.push(
        planSet({
          schoolYear,
          grade,
          entries: list,
          set: await readSet(schoolYear, grade),
          replace: new Map([...new Set(list.map(entry => entry.code))].map(code => [code, []])),
        }),
      );
    }
    return plans;
  }
  const resultOf = (plans, extra = {}) => ({
    ...extra,
    sets: plans.map(plan => {
      const totals = planTotals(plan);
      return {
        schoolYear: plan.schoolYear,
        grade: plan.grade,
        added: totals.added,
        changed: totals.changed,
        removed: totals.removed,
        unchanged: totals.unchanged,
        classes: plan.classes.filter(row => row.writes.length || row.deletes.length).length,
        missing: plan.missing.length,
      };
    }),
  });

  // Reserves the request ID and the global lock. A repeated request returns what it stored.
  async function reserve(requestId, fingerprint, record, identity) {
    const store = db(),
      ref = operations().doc(requestId),
      lock = accountManagementLock(store);
    return store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy] = await tx.getAll(ref, lock);
      if (stored.exists) {
        if (stored.data().fingerprint !== fingerprint) rosterFail(409, 'REQUEST_CONFLICT');
        if (stored.data().status === 'processing' && busy.data()?.id !== requestId)
          rosterFail(409, 'ACCOUNT_CHANGE_BUSY');
        return { operation: stored.data(), resumed: stored.data().status === 'processing' };
      }
      if (busy.exists) rosterFail(409, 'ACCOUNT_CHANGE_BUSY');
      const operation = {
        id: requestId,
        actorUid: identity.uid,
        fingerprint,
        status: 'processing',
        createdAt: now(),
        ...record,
      };
      tx.create(ref, operation);
      tx.create(lock, { id: requestId, type: 'roster' });
      return { operation, resumed: false };
    });
  }
  // One step: whole classes of one set, the set document and, for the last step, the result.
  async function applyStep(step, { requestId, identity, final }) {
    const store = db(),
      ref = operations().doc(requestId),
      lock = accountManagementLock(store),
      setRef = sets().doc(step.setId);
    return store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy, set] = await tx.getAll(ref, lock, setRef);
      if (stored.data()?.status !== 'processing' || busy.data()?.id !== requestId)
        rosterFail(409, 'REQUEST_CONFLICT');
      const version = Number.isSafeInteger(set.data()?.version) ? set.data().version : 0;
      if (version !== step.expectedVersion) rosterFail(409, 'ROSTER_CHANGED');
      const touched = [...step.writes.map(write => write.id), ...step.deletes];
      const before = touched.length ? await tx.getAll(...touched.map(id => entries().doc(id))) : [];
      // The entries this step replaces must still be the ones planned.
      before.forEach((doc, index) => {
        const planned = step.before.get(touched[index]);
        if (
          Boolean(planned) !== doc.exists ||
          (planned && rosterHash(comparable(planned)) !== rosterHash(comparable(doc.data())))
        )
          rosterFail(409, 'ROSTER_CHANGED');
      });
      const at = now(),
        nextVersion = version + 1;
      for (const write of step.writes)
        tx.set(entries().doc(write.id), {
          ...write.entry,
          setVersion: nextVersion,
          uploadId: requestId,
          updatedAt: at,
        });
      for (const id of step.deletes) tx.delete(entries().doc(id));
      tx.set(setRef, {
        schoolYear: step.schoolYear,
        grade: step.grade,
        version: nextVersion,
        codes: step.set.codes,
        count: step.set.count,
        contentHash: step.set.contentHash,
        updatedAt: at,
        updatedBy: identity.uid,
      });
      const progress = [...(stored.data().progress || []), { set: step.setId, codes: step.codes }];
      if (!final) {
        tx.update(ref, { progress });
        return null;
      }
      return finishInside(tx, { ref, lock, stored: stored.data(), progress, final, identity, at });
    });
  }
  function finishInside(tx, { ref, lock, stored, progress, final, identity, at }) {
    const completed = {
      ...stored,
      progress,
      status: 'completed',
      result: final.result,
      finishedAt: at,
    };
    tx.set(ref, completed);
    tx.delete(lock);
    tx.create(db().collection('staffChanges').doc(stored.id), {
      id: stored.id,
      type: 'roster',
      actorUid: identity.uid,
      summary: { kind: final.kind, ...final.result },
      at,
    });
    return completed;
  }
  async function finishEmpty({ requestId, identity, final }) {
    const store = db(),
      ref = operations().doc(requestId),
      lock = accountManagementLock(store);
    return store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy] = await tx.getAll(ref, lock);
      if (stored.data()?.status !== 'processing' || busy.data()?.id !== requestId)
        rosterFail(409, 'REQUEST_CONFLICT');
      return finishInside(tx, {
        ref,
        lock,
        stored: stored.data(),
        progress: stored.data().progress || [],
        final,
        identity,
        at: now(),
      });
    });
  }
  // Releases the lock of a request that stopped. Every step is whole, so this never leaves half a
  // class behind; a rejection before any step is 'rejected', anything later 'interrupted'.
  async function release(requestId, status, code) {
    const store = db(),
      ref = operations().doc(requestId),
      lock = accountManagementLock(store);
    await store.runTransaction(async tx => {
      const [stored, busy] = await tx.getAll(ref, lock);
      if (stored.data()?.status !== 'processing') return;
      tx.update(ref, { status, code: code || 'UNKNOWN', finishedAt: now() });
      if (busy.data()?.id === requestId) tx.delete(lock);
    });
  }
  async function run({ requestId, review, fingerprint, record, identity, token, plan, kind }) {
    const { operation, resumed } = await reserve(requestId, fingerprint, record, identity);
    if (operation.status !== 'processing') return { operation: operationView(operation) };
    let applied = 0;
    try {
      await authorize(token);
      const { plans, content } = await plan();
      // A resumed request already replaced some classes itself; the lock kept everyone else out.
      if (!resumed && rosterReview({ actor: identity.uid, kind, content, plans }) !== review)
        rosterFail(409, 'ROSTER_CHANGED');
      const steps = plans.flatMap(item =>
        planSteps(item, stepWrites).map(step => ({ ...step, before: item.current })),
      );
      if (!steps.length && kind === 'delete') rosterFail(409, 'NOTHING_TO_DELETE');
      const final = {
        kind,
        result: resultOf(plans, record.schoolYear ? { schoolYear: record.schoolYear } : {}),
      };
      let completed;
      if (!steps.length) completed = await finishEmpty({ requestId, identity, final });
      for (const [index, step] of steps.entries()) {
        completed = await applyStep(step, {
          requestId,
          identity,
          final: index === steps.length - 1 ? final : null,
        });
        applied++;
      }
      return { operation: operationView(completed) };
    } catch (error) {
      const known = error instanceof RosterAdminError || [401, 403].includes(error?.status);
      await release(
        requestId,
        known && !applied ? 'rejected' : 'interrupted',
        error?.code && /^[A-Z_]{2,40}$/.test(error.code) ? error.code : 'UNKNOWN',
      ).catch(() => {});
      if (!known) rosterFail(503, 'ROSTER_INTERRUPTED');
      throw error;
    }
  }

  async function status() {
    const store = db();
    const snapshot = await sets().limit(SET_LIMIT).get();
    const rows = [];
    for (const doc of snapshot.docs) {
      const set = doc.data();
      if (!Number.isInteger(set.schoolYear) || !Number.isInteger(set.grade)) continue;
      const list = set.count > 0 ? await readEntries(set.schoolYear, set.grade) : [];
      const codes = [...new Set(list.map(entry => entry.code))].sort((a, b) => a - b);
      rows.push({
        schoolYear: set.schoolYear,
        grade: set.grade,
        version: Number.isSafeInteger(set.version) ? set.version : 0,
        count: list.length,
        updatedAt: Number.isFinite(set.updatedAt) ? set.updatedAt : null,
        classes: codes.map(code => {
          const group = list.filter(entry => entry.code === code);
          return {
            code,
            label: schoolClassByCode(set.schoolYear, set.grade, code)?.label || code + '번 학급',
            count: group.length,
            check: group.filter(entry => entry.status === 'check').length,
            left: group.filter(entry => entry.status === 'left').length,
          };
        }),
      });
    }
    rows.sort((a, b) => b.schoolYear - a.schoolYear || a.grade - b.grade);
    // A save stopped by a killed function keeps the lock; it can be cleared after a while.
    let stuck = null;
    const lock = (await accountManagementLock(store).get()).data();
    if (lock?.type === 'roster' && typeof lock.id === 'string') {
      const operation = (await operations().doc(lock.id).get()).data();
      if (
        operation?.status === 'processing' &&
        operation.createdAt < now() - ROSTER_RECOVER_AFTER_MS
      )
        stuck = { requestId: operation.id, createdAt: operation.createdAt };
    }
    return { sets: rows, stuck };
  }
  async function preview(input, identity) {
    const parsed = parse(input.bytes);
    const plans = await uploadPlans(parsed);
    return previewView(
      parsed,
      plans,
      rosterReview({ actor: identity.uid, kind: 'upload', content: parsed.contentHash, plans }),
    );
  }
  async function commit(input, identity, token) {
    const parsed = parse(input.bytes);
    if (!parsed.entries.length) rosterFail(409, 'NOTHING_TO_SAVE');
    return run({
      requestId: input.requestId,
      review: input.review,
      fingerprint: rosterHash({
        actor: identity.uid,
        review: input.review,
        file: parsed.contentHash,
      }),
      record: { type: 'roster-upload' },
      identity,
      token,
      kind: 'upload',
      plan: async () => ({ plans: await uploadPlans(parsed), content: parsed.contentHash }),
    });
  }
  // How many approved accounts carry this school year, and how many roster links exist. Deleting
  // the roster changes neither: roles, classes and sharing stay as they are.
  async function links(schoolYear) {
    const store = db();
    const accounts = await store
      .collection('schoolRoster')
      .where('schoolYear', '==', schoolYear)
      .where('role', '==', 'student')
      .count()
      .get();
    const claims = await store
      .collection('rosterClaims')
      .where(FieldPath.documentId(), '>=', schoolYear + '_')
      .where(FieldPath.documentId(), '<', schoolYear + '`')
      .count()
      .get();
    return { accounts: accounts.data().count, claims: claims.data().count };
  }
  async function deletePreview(input, identity) {
    const plans = await deletePlans(input.schoolYear);
    return {
      review: rosterReview({
        actor: identity.uid,
        kind: 'delete',
        content: input.schoolYear,
        plans,
      }),
      schoolYear: input.schoolYear,
      total: plans.reduce((sum, plan) => sum + plan.current.size, 0),
      sets: plans.map(plan => ({
        grade: plan.grade,
        version: plan.version,
        count: plan.current.size,
        classes: plan.classes.length,
      })),
      links: await links(input.schoolYear),
    };
  }
  async function deleteCommit(input, identity, token) {
    return run({
      requestId: input.requestId,
      review: input.review,
      fingerprint: rosterHash({
        actor: identity.uid,
        review: input.review,
        schoolYear: input.schoolYear,
      }),
      record: { type: 'roster-delete', schoolYear: input.schoolYear },
      identity,
      token,
      kind: 'delete',
      plan: async () => ({ plans: await deletePlans(input.schoolYear), content: input.schoolYear }),
    });
  }
  async function recover(input, identity) {
    const store = db(),
      ref = operations().doc(input.requestId),
      lock = accountManagementLock(store);
    const result = await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy] = await tx.getAll(ref, lock);
      if (!stored.exists) rosterFail(404, 'OPERATION_NOT_FOUND');
      const operation = stored.data();
      if (operation.status !== 'processing') return operation;
      if (operation.createdAt >= now() - ROSTER_RECOVER_AFTER_MS) rosterFail(409, 'STILL_RUNNING');
      const next = { ...operation, status: 'interrupted', code: 'RECOVERED', finishedAt: now() };
      tx.set(ref, next);
      if (busy.data()?.id === input.requestId) tx.delete(lock);
      return next;
    });
    return { operation: operationView(result) };
  }
  return {
    services,
    authorize,
    status,
    preview,
    commit,
    'delete-preview': deletePreview,
    'delete-commit': deleteCommit,
    recover,
  };
}
export { entryId, setId };
