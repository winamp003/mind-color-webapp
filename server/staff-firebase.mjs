// Firestore and Auth access for the staff administration server (server/staff-core.mjs) and the
// shared reads used by the staff access server. Collections written here are server-only:
// staffAssignments, staffIndex, staffChanges, paperConsents, schoolRoster (default-deny Rules).
import { FieldPath } from 'firebase-admin/firestore';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess } from './account-access.mjs';
import { accountManagementLock } from './user-approval-firebase.mjs';
import { classFail } from './class-management-core.mjs';
import { LIST_MAX, ownerKey } from './class-requests-core.mjs';
import { firebaseClassManagementDependencies } from './class-management-firebase.mjs';
import { PENDING_GROUP, tempAdminMax } from './staff-core.mjs';
import {
  RAW_ACCESS_LIMIT,
  RAW_CHANGE_LIMIT,
  buildHistory,
  historyUids,
  presentHistory,
} from './staff-history.mjs';
import { tempAdminCounts, schoolYearOf, studentNumberLabel } from '../src/school-roster.js';
import { cohortLateDeliveryId, withdrawFromRun, withdrawFromSheet } from './learning-cohort.mjs';

const LIMIT = 250;

// C34 (2026-12-22): a saved paper consent form without 감정 학습지 활용 takes the student out of
// every group run that still links them to an emotion group (withdrawFromRun). Read inside the
// consent transaction, so the form and the cleanup are stored together or not at all. A student
// who already received a worksheet of the run keeps it; one who has not receives the original.
export async function cohortWithdrawals(store, tx, uids) {
  const runs = new Map();
  for (const uid of uids) {
    const snap = await tx.get(
      store.collection('learningCohorts').where('memberUids', 'array-contains', uid).limit(LIMIT),
    );
    for (const doc of snap.docs) {
      const entry = runs.get(doc.id) ?? { ref: doc.ref, run: doc.data(), uids: [] };
      entry.uids.push(uid);
      runs.set(doc.id, entry);
    }
  }
  const writes = [];
  for (const entry of runs.values()) {
    const sheetRefs = (entry.run.worksheets ?? []).map(row =>
      store.collection('learningWorksheets').doc(row.id),
    );
    const sheets = sheetRefs.length
      ? (await tx.getAll(...sheetRefs)).map(snap => (snap.exists ? snap.data() : null))
      : [];
    const copies = [
      ...sheets.map(sheet => sheet?.deliveryId).filter(Boolean),
      cohortLateDeliveryId(entry.run.id),
    ];
    const found = await tx.getAll(
      ...entry.uids.flatMap(uid =>
        copies.map(id => store.doc('learningDeliveries/' + uid + '/items/' + id)),
      ),
    );
    let run = entry.run;
    const changed = new Map();
    entry.uids.forEach((uid, index) => {
      const delivered = found
        .slice(index * copies.length, (index + 1) * copies.length)
        .some(snap => snap.exists);
      run = withdrawFromRun(run, uid, { delivered }) ?? run;
      sheets.forEach((sheet, at) => {
        const next = withdrawFromSheet(changed.get(at) ?? sheet, uid);
        if (next) changed.set(at, next);
      });
    });
    writes.push({ ref: entry.ref, data: { ...run, updatedAt: new Date().toISOString() } });
    for (const [at, sheet] of changed) writes.push({ ref: sheetRefs[at], data: sheet });
  }
  return writes;
}
export function localEmulatorTest(env) {
  return (
    env.NODE_ENV === 'test' &&
    env.CHAT_ALLOW_EMULATORS === 'true' &&
    Boolean(env.FIREBASE_PROJECT_ID?.startsWith('demo-')) &&
    [env.FIREBASE_AUTH_EMULATOR_HOST, env.FIRESTORE_EMULATOR_HOST].every(host =>
      /^(127\.0\.0\.1|localhost):\d+$/.test(host || ''),
    ) &&
    env.NETLIFY !== 'true' &&
    env.VERCEL !== '1'
  );
}
// Teacher duties and the paper consent registry are off unless STAFF_DUTIES_ENABLED is set
// (or in the local demo emulator test run). The client flag only shows menus.
export function staffServices({ servicesFactory = getFirebaseAdminServices, env = process.env }) {
  if (!localEmulatorTest(env) && env.STAFF_DUTIES_ENABLED !== 'true')
    classFail(503, 'STAFF_DUTIES_UNAVAILABLE');
  return servicesFactory();
}
export function publicRoom(id, data = {}) {
  return {
    id,
    name: String(data.name || id),
    year: Number.isInteger(data.year) ? data.year : null,
    grade: Number.isInteger(data.grade) ? data.grade : null,
    section: String(data.section || ''),
    status: data.status || 'active',
    version: Number.isSafeInteger(data.version) ? data.version : 0,
  };
}
const chunks = (list, size = 100) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size),
  );
export async function readClasses(db) {
  const snapshot = await db
    .collection('classes')
    .select('name', 'year', 'grade', 'section', 'status', 'version')
    .limit(LIMIT + 1)
    .get();
  if (snapshot.size > LIMIT) classFail(409, 'CLASS_LIMIT');
  return snapshot.docs.map(doc => publicRoom(doc.id, doc.data()));
}
// Every document of a collection with one status, 500 at a time in document id order (the
// single-field index on status is enough; no composite index). More than `max` is refused with
// LIST_LIMIT instead of being cut short, so nothing after a limit is ever silently dropped.
export const STATUS_PAGE = 500;
export async function readByStatus(db, collection, status, max = LIST_MAX) {
  const rows = [];
  let last = null;
  for (;;) {
    let query = db
      .collection(collection)
      .where('status', '==', status)
      .orderBy(FieldPath.documentId());
    if (last) query = query.startAfter(last);
    const page = await query.limit(STATUS_PAGE).get();
    for (const doc of page.docs) rows.push(doc.data());
    if (rows.length > max) classFail(409, 'LIST_LIMIT');
    if (page.size < STATUS_PAGE) return rows;
    last = page.docs[page.docs.length - 1];
  }
}
export async function readMap(db, collection, uids, size = 100) {
  const map = new Map();
  for (const part of chunks([...new Set(uids)], size)) {
    if (!part.length) continue;
    const docs = await db.getAll(...part.map(uid => db.collection(collection).doc(uid)));
    for (const doc of docs) if (doc.exists) map.set(doc.id, doc.data());
  }
  return map;
}
export function assignmentView(data) {
  return {
    subjects: Array.isArray(data?.subjects) ? data.subjects : [],
    counselor: data?.counselor === true,
    tempAdmin: data?.tempAdmin || null,
    version: Number.isSafeInteger(data?.version) ? data.version : 0,
  };
}
export const rosterName = (roster, fallback = '') =>
  String(roster?.name || fallback || '이름 미등록').slice(0, 60);
const millisOf = value => {
  const ms = value?.toMillis?.() ?? (value instanceof Date ? value.getTime() : null);
  return Number.isSafeInteger(ms) ? ms : null;
};
// Active student members of a class with their roster names (never record content).
// memberSince: when the student was placed in the class (the later updatedAt of the membership and
// its enrollment mirror, both written by class management), or null for old data. Staff access
// reads nothing created before it (readWindow in src/school-roster.js); other callers drop it.
export async function classStudents(db, classId) {
  const members = await db
    .collection('classes')
    .doc(classId)
    .collection('members')
    .select('role', 'status', 'displayName', 'updatedAt')
    .limit(LIMIT + 1)
    .get();
  if (members.size > LIMIT) classFail(409, 'CLASS_LIMIT');
  const students = members.docs
    .filter(doc => doc.data().role === 'student' && doc.data().status === 'active')
    .map(doc => ({
      uid: doc.id,
      displayName: doc.data().displayName || '',
      updatedAt: millisOf(doc.data().updatedAt),
    }));
  const [roster, mirrors] = await Promise.all([
    readMap(
      db,
      'schoolRoster',
      students.map(row => row.uid),
    ),
    students.length
      ? db.getAll(
          ...students.map(row =>
            db.collection('users').doc(row.uid).collection('enrollments').doc(classId),
          ),
          { fieldMask: ['role', 'status', 'classId', 'updatedAt'] },
        )
      : [],
  ]);
  return students
    .map((row, index) => {
      const entry = roster.get(row.uid),
        mirror = mirrors[index]?.data();
      return {
        uid: row.uid,
        name: rosterName(entry, row.displayName),
        number: Number.isInteger(entry?.number) ? entry.number : null,
        label: entry?.grade ? studentNumberLabel(entry) : '',
        memberSince:
          [row.updatedAt, millisOf(mirror?.updatedAt)]
            .filter(value => value !== null)
            .sort((a, b) => b - a)[0] ?? null,
        mirrorActive:
          mirror?.role === 'student' &&
          mirror.status === 'active' &&
          (mirror.classId === undefined || mirror.classId === classId),
      };
    })
    .filter(row => row.mirrorActive)
    .map(({ mirrorActive, ...row }) => row)
    .sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.name.localeCompare(b.name, 'ko'));
}

export function firebaseStaffAdminDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
} = {}) {
  const services = () => staffServices({ servicesFactory, env });
  const classes = firebaseClassManagementDependencies({ servicesFactory, env });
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
      classFail(403, 'ADMIN_REQUIRED');
    return identity;
  }
  async function tempAdmins() {
    const snap = await db().doc('staffIndex/tempAdmins').get();
    return snap.data()?.entries || {};
  }
  async function homeroomMap(rooms) {
    const map = new Map();
    for (const room of rooms) {
      const members = await db()
        .collection('classes')
        .doc(room.id)
        .collection('members')
        .where('role', '==', 'teacher')
        .select('status')
        .limit(LIMIT)
        .get();
      for (const doc of members.docs)
        if (doc.data().status === 'active' && room.status === 'active')
          map.set(doc.id, [...(map.get(doc.id) || []), room.id]);
    }
    return map;
  }
  async function teachers(query) {
    const { auth } = services(),
      found = [];
    const needle = query.normalize('NFC').toLocaleLowerCase('ko-KR');
    let cursor,
      pages = 0;
    do {
      const page = await auth.listUsers(1000, cursor);
      if (++pages > 10) classFail(409, 'SEARCH_TOO_BROAD');
      for (const user of page.users)
        if (!user.disabled && user.customClaims?.role === 'teacher') found.push(user);
      cursor = page.pageToken;
    } while (cursor);
    const uids = found.map(user => user.uid);
    const [roster, assignments, rooms] = await Promise.all([
      readMap(db(), 'schoolRoster', uids),
      readMap(db(), 'staffAssignments', uids),
      readClasses(db()),
    ]);
    const homes = await homeroomMap(rooms);
    const rows = found
      .map(user => ({
        uid: user.uid,
        name: rosterName(roster.get(user.uid), user.displayName),
        email: String(user.email || ''),
        homeroom: homes.get(user.uid) || [],
        ...assignmentView(assignments.get(user.uid)),
      }))
      .filter(
        row =>
          !needle ||
          row.name.toLocaleLowerCase('ko-KR').includes(needle) ||
          row.email.toLocaleLowerCase('ko-KR').includes(needle),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    if (rows.length > 300) classFail(409, 'SEARCH_TOO_BROAD');
    return rows;
  }
  async function dutyState(uid) {
    const { auth } = services();
    let user;
    try {
      user = await auth.getUser(uid);
    } catch {
      classFail(409, 'INVALID_MEMBER');
    }
    if (user.disabled || user.customClaims?.role !== 'teacher') classFail(409, 'INVALID_MEMBER');
    const [assignment, enrollments] = await Promise.all([
      db().collection('staffAssignments').doc(uid).get(),
      db()
        .collection('users')
        .doc(uid)
        .collection('enrollments')
        .where('status', '==', 'active')
        .select('role', 'classId')
        .limit(LIMIT + 1)
        .get(),
    ]);
    const homeroom = enrollments.docs
      .filter(doc => doc.data().role === 'teacher')
      .map(doc => doc.id)
      .sort();
    if (homeroom.length) {
      const members = await db().getAll(
        ...homeroom.map(id => db().doc('classes/' + id + '/members/' + uid)),
        { fieldMask: ['role', 'status'] },
      );
      if (members.some(doc => doc.data()?.role !== 'teacher' || doc.data()?.status !== 'active'))
        classFail(409, 'MEMBERSHIP_MISMATCH');
    }
    return { uid, assignment: assignmentView(assignment.data()), homeroom };
  }
  // 가입·승인 개편 v2, 4단계: whether the teacher has an open subject-update, for the duty preview's
  // hint. The account's request lock names its one open request (no composite index needed).
  async function openSubjectRequest(uid) {
    const user = await services().auth.getUser(uid);
    const held = (await db().collection('classRequestLocks').doc(ownerKey(user)).get()).data()?.id;
    if (typeof held !== 'string' || !held) return false;
    const row = (await db().collection('classRequests').doc(held).get()).data();
    return row?.kind === 'subject-update' && row.uid === uid && row.status === 'pending';
  }
  async function logChange(entry, tx) {
    const ref = db()
      .collection('staffChanges')
      .doc(entry.id || db().collection('staffChanges').doc().id);
    const row = { ...entry, id: ref.id, at: Date.now() };
    if (tx) tx.create(ref, row);
    else await ref.create(row);
  }
  async function saveDuty(uid, after, { identity, requestId, version, max, summary }) {
    const store = db(),
      ref = store.collection('staffAssignments').doc(uid),
      index = store.doc('staffIndex/tempAdmins'),
      change = store.collection('staffChanges').doc(requestId);
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [current, list, stored, busy] = await tx.getAll(
        ref,
        index,
        change,
        accountManagementLock(store),
      );
      if (stored.exists) return;
      // The same global lock as account and class changes (AGENTS §10): refused, never waited for.
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const now = assignmentView(current.data());
      if (now.version !== version) classFail(409, 'STALE_REQUEST');
      const next = { ...now, ...after };
      const entries = { ...(list.data()?.entries || {}) };
      if ('tempAdmin' in after) {
        if (after.tempAdmin) {
          const others = Object.entries(entries).filter(
            ([key, period]) => key !== uid && tempAdminCounts(period),
          ).length;
          if (others >= max) classFail(409, 'TEMP_ADMIN_LIMIT');
          entries[uid] = after.tempAdmin;
        } else delete entries[uid];
        tx.set(index, { entries, updatedAt: Date.now() });
      }
      tx.set(ref, {
        uid,
        subjects: next.subjects,
        subjectClassIds: [...new Set(next.subjects.flatMap(item => item.classIds))].sort(),
        counselor: next.counselor,
        tempAdmin: next.tempAdmin,
        version: now.version + 1,
        updatedAt: Date.now(),
        updatedBy: identity.uid,
      });
      tx.create(change, {
        id: requestId,
        type: 'duty',
        actorUid: identity.uid,
        targetUid: uid,
        summary,
        at: Date.now(),
      });
    });
  }
  async function consentRoster(classId) {
    if (classId === PENDING_GROUP) {
      // Every waiting student signup (가입·승인 개편 v2, 3A): never the first 250 only.
      const open = await readByStatus(db(), 'classRequests', 'pending');
      const whole = value => (Number.isInteger(value) ? value : 999);
      const rows = open
        .filter(row => row.kind === 'student-role' && row.profile)
        .sort(
          (a, b) =>
            whole(a.profile.grade) - whole(b.profile.grade) ||
            whole(a.profile.section) - whole(b.profile.section) ||
            whole(a.profile.number) - whole(b.profile.number) ||
            String(a.profile.name || '').localeCompare(String(b.profile.name || ''), 'ko') ||
            String(a.uid).localeCompare(String(b.uid)),
        )
        .map(row => ({
          uid: row.uid,
          name: row.profile.name,
          number: row.profile.number,
          label: studentNumberLabel(row.profile),
          pending: true,
        }));
      return { classroom: null, rows };
    }
    const room = await db().collection('classes').doc(classId).get();
    if (!room.exists) classFail(404, 'CLASS_NOT_FOUND');
    return {
      classroom: publicRoom(room.id, room.data()),
      rows: (await classStudents(db(), classId)).map(({ memberSince, ...row }) => row),
    };
  }
  async function saveConsents(entries, identity) {
    const { auth } = services(),
      store = db();
    const accounts = await auth.getUsers(entries.map(entry => ({ uid: entry.uid })));
    const byUid = new Map(accounts.users.map(user => [user.uid, user]));
    for (const entry of entries) {
      const user = byUid.get(entry.uid);
      const role = user?.customClaims?.role;
      if (!user || user.disabled || (role !== undefined && role !== 'student'))
        classFail(409, 'INVALID_MEMBER');
    }
    const year = schoolYearOf();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const refs = entries.map(entry => store.collection('paperConsents').doc(entry.uid));
      const [busy, ...current] = await tx.getAll(accountManagementLock(store), ...refs);
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const cleanup = await cohortWithdrawals(
        store,
        tx,
        entries.filter(entry => entry.items?.emotionWorksheet !== true).map(entry => entry.uid),
      );
      entries.forEach((entry, index) => {
        const previous = current[index].data();
        tx.set(refs[index], {
          uid: entry.uid,
          schoolYear: year,
          receivedOn: entry.receivedOn,
          items: entry.items,
          version: (Number.isSafeInteger(previous?.version) ? previous.version : 0) + 1,
          updatedAt: Date.now(),
          updatedBy: identity.uid,
        });
        const log = store.collection('staffChanges').doc();
        tx.create(log, {
          id: log.id,
          type: 'consent',
          actorUid: identity.uid,
          targetUid: entry.uid,
          summary: {
            receivedOn: entry.receivedOn,
            items: entry.items,
            before: previous?.schoolYear === year ? previous.items : null,
          },
          at: Date.now(),
        });
      });
      for (const write of cleanup) tx.set(write.ref, write.data);
    });
    return entries.length;
  }
  async function names(uids) {
    const roster = await readMap(db(), 'schoolRoster', uids);
    const missing = uids.filter(uid => !roster.has(uid));
    const accounts = new Map();
    for (const part of chunks([...new Set(missing)])) {
      if (!part.length) continue;
      const found = await services().auth.getUsers(part.map(uid => ({ uid })));
      for (const user of found.users) accounts.set(user.uid, user.displayName || user.email || '');
    }
    return uid => rosterName(roster.get(uid), accounts.get(uid));
  }
  // Changes and access logs, newest first. Runs of 우수작 선정 requests are grouped into one row
  // before the 50-row limit (server/staff-history.mjs); the raw reads stay bounded.
  async function history(type) {
    const store = db();
    const read = async (source, limit) =>
      (await store.collection(source).orderBy('at', 'desc').limit(limit).get()).docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
      }));
    const access = type === 'all' || type === 'access';
    const [changes, logs, classes] = await Promise.all([
      type === 'access' ? [] : read('staffChanges', RAW_CHANGE_LIMIT),
      access ? read('staffAccessLogs', RAW_ACCESS_LIMIT) : [],
      access ? readClasses(store) : [],
    ]);
    const rows = buildHistory(type, { changes, access: logs });
    const label = await names(historyUids(rows));
    return presentHistory(rows, label, new Map(classes.map(room => [room.id, room.name])));
  }
  return {
    authorize,
    tempAdminMax: tempAdminMax(env),
    now: Date.now,
    classes: () => readClasses(db()),
    tempAdmins,
    teachers,
    dutyState,
    openSubjectRequest,
    classPreview: (body, identity) => classes.preview(body, identity),
    classApply: (body, identity, token) => classes.apply(body, identity, token),
    findChange: async id => (await db().collection('staffChanges').doc(id).get()).data() || null,
    logChange,
    saveDuty,
    consentRoster,
    paperConsents: uids => readMap(db(), 'paperConsents', uids),
    saveConsents,
    history,
  };
}
