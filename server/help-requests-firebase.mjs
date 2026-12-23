// Firestore and Auth access for the help request server (server/help-requests-core.mjs).
// Collections written here are server-only (default-deny Rules): helpRequests/{id} and the
// per-student index helpRequestIndex/{uid} that serializes a student's writes (duplicate guard,
// daily limit, recent list). Staff reads and changes add a staffAccessLogs entry without content.
// Every query is an equality query, so no composite index is needed.
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { classFail } from './class-management-core.mjs';
import {
  assignmentView,
  localEmulatorTest,
  publicRoom,
  readMap,
  rosterName,
} from './staff-firebase.mjs';
import { studentNumberLabel } from '../src/school-roster.js';
import { helpDoneKeys } from '../src/help-request-policy.js';
import { randomUUID } from 'node:crypto';

const LIMIT = 100;
// Off unless HELP_REQUESTS_ENABLED=true (or the local demo emulator test run). The school's
// response rules (staff, hours, emergencies, nights and holidays, retention, notices, failures)
// must be decided first (docs/HELP_REQUESTS_20261220.md).
export function helpRequestsEnabled(env = process.env) {
  return localEmulatorTest(env) || env.HELP_REQUESTS_ENABLED === 'true';
}
const chunks = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size),
  );

export function firebaseHelpRequestsDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
} = {}) {
  const services = () => {
    if (!helpRequestsEnabled(env)) classFail(503, 'HELP_REQUESTS_UNAVAILABLE');
    return servicesFactory();
  };
  const db = () => services().db;
  const requestRef = id => db().collection('helpRequests').doc(id);
  const indexRef = uid => db().collection('helpRequestIndex').doc(uid);
  // Students and teachers only. The role must match the latest Auth account and access version.
  async function authorize(token) {
    if (!helpRequestsEnabled(env)) classFail(503, 'HELP_REQUESTS_UNAVAILABLE');
    const identity = await verifyFirebaseToken(token, { servicesFactory: services });
    const user = await services().auth.getUser(identity.uid);
    if (
      !['student', 'teacher'].includes(identity.role) ||
      user.uid !== identity.uid ||
      user.disabled ||
      user.customClaims?.role !== identity.role ||
      user.customClaims.accessVersion !== identity.accessVersion
    )
      classFail(403, 'NOT_ALLOWED');
    return { identity, user };
  }
  // The student's active class: an active student enrollment whose class is running and whose
  // member record is an active student. Nothing comes from the browser.
  async function studentPlacement(uid) {
    const store = db();
    const enrollments = await store
      .collection('users')
      .doc(uid)
      .collection('enrollments')
      .where('status', '==', 'active')
      .select('role', 'classId')
      .limit(5)
      .get();
    for (const doc of enrollments.docs) {
      const data = doc.data();
      if (data.role !== 'student' || (data.classId !== undefined && data.classId !== doc.id))
        continue;
      const [room, member] = await store.getAll(
        store.collection('classes').doc(doc.id),
        store.doc('classes/' + doc.id + '/members/' + uid),
      );
      if (
        room.exists &&
        (room.data().status ?? 'active') === 'active' &&
        member.data()?.role === 'student' &&
        member.data().status === 'active'
      )
        return { classId: doc.id };
    }
    return { classId: null };
  }
  // Whether anyone can receive: an active homeroom teacher of the class, and any counselor duty.
  async function recipients(classId) {
    const store = db();
    const [teachers, counselors] = await Promise.all([
      classId
        ? store
            .collection('classes')
            .doc(classId)
            .collection('members')
            .where('role', '==', 'teacher')
            .select('status')
            .limit(20)
            .get()
        : null,
      store.collection('staffAssignments').where('counselor', '==', true).limit(1).get(),
    ]);
    return {
      homeroom: Boolean(teachers?.docs.some(doc => doc.data().status === 'active')),
      counselor: !counselors.empty,
    };
  }
  async function create(uid, plan) {
    const store = db();
    return store.runTransaction(async tx => {
      const index = await tx.get(indexRef(uid));
      const result = plan(index.exists ? index.data() : null, Date.now());
      tx.create(requestRef(result.request.id), result.request);
      tx.set(indexRef(uid), result.index);
      return result.request;
    });
  }
  async function mine(uid) {
    const store = db();
    const index = await indexRef(uid).get();
    const ids = (index.data()?.recent || []).filter(id => typeof id === 'string').slice(0, 20);
    if (!ids.length) return [];
    const docs = await store.getAll(...ids.map(id => requestRef(id)));
    return docs
      .filter(doc => doc.exists && doc.data().studentUid === uid)
      .map(doc => doc.data())
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  // apply(current, indexData, now) → { request, index? }; both written in one transaction.
  async function mutate(id, apply) {
    const store = db();
    return store.runTransaction(async tx => {
      const snapshot = await tx.get(requestRef(id));
      const current = snapshot.exists ? snapshot.data() : null;
      const index = current ? await tx.get(indexRef(current.studentUid)) : null;
      const result = apply(current, index?.exists ? index.data() : null, Date.now());
      tx.set(requestRef(id), result.request);
      if (result.index) tx.set(indexRef(current.studentUid), result.index);
      return result.request;
    });
  }
  // The homeroom classes (active teacher membership of a running class) and the counselor duty.
  async function staffAccess(uid) {
    const store = db();
    const [assignment, enrollments] = await Promise.all([
      store.collection('staffAssignments').doc(uid).get(),
      store
        .collection('users')
        .doc(uid)
        .collection('enrollments')
        .where('status', '==', 'active')
        .select('role', 'classId')
        .limit(251)
        .get(),
    ]);
    const ids = enrollments.docs
      .filter(
        doc =>
          doc.data().role === 'teacher' &&
          (doc.data().classId === undefined || doc.data().classId === doc.id),
      )
      .map(doc => doc.id);
    const homeroomClassIds = [];
    for (const part of chunks(ids, 50)) {
      const docs = await store.getAll(
        ...part.flatMap(id => [
          store.collection('classes').doc(id),
          store.doc('classes/' + id + '/members/' + uid),
        ]),
      );
      part.forEach((id, index) => {
        const room = docs[index * 2],
          member = docs[index * 2 + 1];
        if (
          room.exists &&
          (room.data().status ?? 'active') === 'active' &&
          member.data()?.role === 'teacher' &&
          member.data().status === 'active'
        )
          homeroomClassIds.push(id);
      });
    }
    return { homeroomClassIds, counselor: assignmentView(assignment.data()).counselor };
  }
  async function inbox(access, view, now) {
    const keys = view === 'open' ? ['open'] : helpDoneKeys(now);
    const collection = db().collection('helpRequests');
    const queries = [];
    for (const key of keys) {
      for (const classId of access.homeroomClassIds)
        queries.push(
          collection.where('classId', '==', classId).where('stateKey', '==', key).limit(LIMIT),
        );
      if (access.counselor)
        queries.push(
          collection.where('counselor', '==', true).where('stateKey', '==', key).limit(LIMIT),
        );
    }
    const found = new Map();
    for (const query of queries)
      for (const doc of (await query.get()).docs) found.set(doc.id, doc.data());
    return [...found.values()];
  }
  // Display names from the school roster (and the Auth display name, never the e-mail).
  async function people(uids) {
    const list = [...new Set(uids.filter(uid => typeof uid === 'string' && uid))];
    const roster = await readMap(db(), 'schoolRoster', list);
    const missing = list.filter(uid => !roster.has(uid));
    const accounts = new Map();
    for (const part of chunks(missing, 100)) {
      const found = await services().auth.getUsers(part.map(uid => ({ uid })));
      for (const user of found.users)
        if (user.displayName) accounts.set(user.uid, user.displayName);
    }
    return uid => {
      const entry = roster.get(uid);
      if (!entry && !accounts.has(uid)) return null;
      return {
        name: rosterName(entry, accounts.get(uid)),
        label: entry?.grade ? studentNumberLabel(entry) : '',
      };
    };
  }
  async function rooms(ids) {
    const list = [...new Set(ids)];
    const map = new Map();
    for (const part of chunks(list, 100)) {
      const docs = await db().getAll(...part.map(id => db().collection('classes').doc(id)));
      for (const doc of docs) if (doc.exists) map.set(doc.id, publicRoom(doc.id, doc.data()));
    }
    return id => {
      const room = map.get(id);
      return room ? { id: room.id, name: room.name, grade: room.grade } : null;
    };
  }
  async function log(entry) {
    const ref = db().collection('staffAccessLogs').doc();
    await ref.create({ ...entry, id: ref.id, at: Date.now() });
  }
  return {
    enabled: () => helpRequestsEnabled(env),
    authorize,
    now: Date.now,
    newId: randomUUID,
    studentPlacement,
    recipients,
    create,
    mine,
    mutate,
    staffAccess,
    inbox,
    people,
    rooms,
    log,
  };
}
