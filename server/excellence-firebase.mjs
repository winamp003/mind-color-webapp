// Firestore and Auth access for the excellence selection server (server/excellence-core.mjs).
// Reads use the Admin SDK only after a fresh token, the latest Auth role and the temporary
// administrator period were checked. Server-only collections written here (default-deny Rules):
// excellenceSelections/{semester}/items/{id}, excellenceUsage/{date}; logs go to staffAccessLogs
// (reads) and staffChanges (selection changes), never with record content.
import { randomInt } from 'node:crypto';
import { FieldPath } from 'firebase-admin/firestore';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { classFail } from './class-management-core.mjs';
import {
  assignmentView,
  classStudents,
  localEmulatorTest,
  readClasses,
  readMap,
  rosterName,
  staffServices,
} from './staff-firebase.mjs';
import { createLiveExcellenceProvider, createMockExcellenceProvider } from './excellence-ai.mjs';
import { kstDateKey } from '../src/school-roster.js';

// A school-wide daily cap on live AI requests (one request = one model call of up to ten
// students). A full run of 100 students is about 10–50 requests depending on the criteria.
export const DAILY_CALLS_DEFAULT = 300;
export function dailyCallLimit(env = process.env) {
  const value = Number(env.EXCELLENCE_AI_DAILY_MAX);
  return Number.isInteger(value) && value >= 1 && value <= 3000 ? value : DAILY_CALLS_DEFAULT;
}
// The live adapter only with EXCELLENCE_AI_ENABLED=true and a key; the mock only in the local demo
// emulator test run. Otherwise the AI step answers EXCELLENCE_AI_UNAVAILABLE.
export function excellenceProvider(env = process.env, fetchImpl = fetch) {
  return (
    createLiveExcellenceProvider({ env, fetchImpl }) ||
    (localEmulatorTest(env) ? createMockExcellenceProvider() : null)
  );
}

export function firebaseExcellenceDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const services = () => staffServices({ servicesFactory, env });
  const db = () => services().db;
  async function authorize(token) {
    const identity = await verifyFirebaseToken(token, { servicesFactory: services });
    const user = await services().auth.getUser(identity.uid);
    const role = identity.role;
    if (
      !['teacher', 'admin'].includes(role) ||
      user.uid !== identity.uid ||
      user.disabled ||
      user.customClaims?.role !== role ||
      user.customClaims.accessVersion !== identity.accessVersion
    )
      classFail(403, 'NOT_ALLOWED');
    return { identity, user, role };
  }
  async function assignment(uid) {
    return assignmentView((await db().collection('staffAssignments').doc(uid).get()).data());
  }
  async function records(uid, range, fields, limit) {
    const snapshot = await db()
      .collection('privateRecords')
      .doc(uid)
      .collection('records')
      .where('date', '>=', range.from)
      .where('date', '<=', range.to)
      .orderBy('date', 'desc')
      .select(...fields)
      .limit(limit)
      .get();
    return snapshot.docs.map(doc => doc.data());
  }
  // "마음 돌아보기" notes whose period starts inside the range (ids name their period).
  const periods = uid => db().collection('studentReflections').doc(uid).collection('periods');
  const between = (uid, prefix, from, to) =>
    periods(uid)
      .orderBy(FieldPath.documentId())
      .startAt(prefix + from)
      .endAt(prefix + to);
  async function reflectionCount(uid, range) {
    const [weeks, months] = await Promise.all([
      between(uid, 'week_', range.from, range.to).count().get(),
      between(uid, 'month_', range.from.slice(0, 7), range.to.slice(0, 7)).count().get(),
    ]);
    return weeks.data().count + months.data().count;
  }
  async function reflectionTexts(uid, range, limit) {
    // The newest notes of the range. limitToLast would scan document ids backwards, which
    // Firestore refuses ("descending key scans"); a semester holds at most about 27 week notes
    // and 6 month notes, so the range is read forwards and its last notes are kept.
    const [weeks, months] = await Promise.all([
      between(uid, 'week_', range.from, range.to).get(),
      between(uid, 'month_', range.from.slice(0, 7), range.to.slice(0, 7)).get(),
    ]);
    return [...months.docs.slice(-limit), ...weeks.docs.slice(-limit)]
      .map(doc => doc.data())
      .filter(note => note.authorUid === uid && typeof note.text === 'string')
      .slice(0, limit)
      .map(note => ({ text: note.text }));
  }
  const items = key => db().collection('excellenceSelections').doc(key).collection('items');
  async function selections(key) {
    const snapshot = await items(key).limit(200).get();
    return snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        kind: data.kind,
        classId: data.classId,
        uid: data.uid || '',
        note: data.note || '',
        selectedBy: data.selectedBy,
        selectedAt: data.selectedAt ?? null,
      };
    });
  }
  async function saveSelection(key, entry) {
    const store = db();
    const ref = items(key).doc(entry.id);
    await store.runTransaction(async tx => {
      const all = await tx.get(items(key).limit(200));
      const others = all.docs.filter(doc => doc.id !== entry.id).map(doc => doc.data());
      if (entry.selected) {
        const sameKind =
          entry.kind === 'class'
            ? others.filter(row => row.kind === 'class').length >= entry.limits.classes
            : others.filter(row => row.kind === 'student' && row.classId === entry.classId)
                .length >= entry.limits.studentsPerClass;
        if (sameKind) classFail(409, 'SELECTION_LIMIT');
        const current = all.docs.find(doc => doc.id === entry.id)?.data();
        tx.set(ref, {
          kind: entry.kind,
          classId: entry.classId,
          uid: entry.uid,
          note: entry.note,
          semester: key,
          selectedBy: current?.selectedBy || entry.actorUid,
          selectedAt: current?.selectedAt || Date.now(),
          updatedBy: entry.actorUid,
          updatedAt: Date.now(),
        });
      } else tx.delete(ref);
      const change = store.collection('staffChanges').doc();
      // Who changed which selection; never the note or any record content.
      tx.create(change, {
        id: change.id,
        type: 'excellence',
        actorUid: entry.actorUid,
        targetUid: entry.uid,
        at: Date.now(),
        summary: {
          semester: key,
          kind: entry.kind,
          classId: entry.classId,
          selected: entry.selected,
        },
      });
    });
  }
  // Every registered name of the school (students and teachers), scrubbed from AI text.
  async function schoolNames() {
    const snapshot = await db().collection('schoolRoster').select('name').limit(5000).get();
    return snapshot.docs.map(doc => doc.data().name).filter(name => typeof name === 'string');
  }
  async function rosterNames(uids) {
    const roster = await readMap(db(), 'schoolRoster', uids);
    return uid => rosterName(roster.get(uid));
  }
  async function log(entry) {
    const ref = db().collection('staffAccessLogs').doc();
    await ref.create({ ...entry, id: ref.id, at: Date.now() });
  }
  // The daily cap on live AI requests (cost guard). Mock requests never reach this.
  async function reserveCall() {
    const store = db();
    const ref = store.collection('excellenceUsage').doc(kstDateKey());
    const max = dailyCallLimit(env);
    await store.runTransaction(async tx => {
      const calls = (await tx.get(ref)).data()?.calls ?? 0;
      if (calls >= max) classFail(429, 'EXCELLENCE_AI_DAILY_LIMIT');
      tx.set(ref, { calls: calls + 1, updatedAt: Date.now() });
    });
  }
  return {
    authorize,
    now: Date.now,
    randomInt: bound => randomInt(bound),
    assignment,
    classes: () => readClasses(db()),
    classStudents: classId => classStudents(db(), classId),
    paperConsents: uids => readMap(db(), 'paperConsents', uids),
    records,
    reflectionCount,
    reflectionTexts,
    selections,
    saveSelection,
    rosterNames,
    schoolNames,
    log,
    reserveCall,
    ai: excellenceProvider(env, fetchImpl),
  };
}
