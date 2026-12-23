import { randomUUID } from 'node:crypto';
import { verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess } from './account-access.mjs';
import { firebaseApprovalDependencies } from './user-approval-firebase.mjs';
import { firebaseClassManagementDependencies } from './class-management-firebase.mjs';
import { classFail, classHash } from './class-management-core.mjs';
import { currentRole, currentRoster, ownerKey, rosterEntry } from './class-requests-core.mjs';
import { readClasses, readMap } from './staff-firebase.mjs';
import { MAX_SUBJECTS, MAX_SUBJECT_CLASSES, subjectKey } from '../src/school-roster.js';

function publicClass(doc) {
  const { name, year, grade, section } = doc.data();
  return {
    id: doc.id,
    name: String(name || doc.id),
    year: Number.isInteger(year) ? year : null,
    grade: Number.isInteger(grade) ? grade : null,
    section: String(section || ''),
  };
}
export function firebaseClassRequestDependencies() {
  const classes = firebaseClassManagementDependencies(),
    approval = firebaseApprovalDependencies();
  const requests = () => classes.services().db.collection('classRequests');
  const locks = () => classes.services().db.collection('classRequestLocks');
  async function authorize(token) {
    const { auth } = classes.services();
    const identity = await verifyFirebaseToken(token);
    const user = await auth.getUser(identity.uid);
    if (
      user.disabled ||
      user.uid !== identity.uid ||
      user.customClaims?.role !== identity.role ||
      user.customClaims?.accessVersion !== identity.accessVersion
    )
      classFail(401, 'AUTH_REQUIRED');
    const role = currentRole(user);
    return { identity, user, role };
  }
  async function context(user) {
    const { db } = classes.services();
    const role = currentRole(user);
    if (role === 'pending') return { assigned: [], classes: [] };
    const [roomList, enrollments] = await Promise.all([
      db
        .collection('classes')
        .select('name', 'grade', 'year', 'section', 'version', 'status')
        .limit(251)
        .get(),
      db
        .collection('users')
        .doc(user.uid)
        .collection('enrollments')
        .where('status', '==', 'active')
        .select('classId', 'role')
        .limit(251)
        .get(),
    ]);
    if (roomList.size > 250 || enrollments.size > 250) classFail(409, 'CLASS_LIMIT');
    const assigned = [],
      versions = new Map(),
      available = [];
    const rooms = new Map(roomList.docs.map(doc => [doc.id, doc]));
    for (const doc of roomList.docs) {
      const { status, version } = doc.data();
      if ((status || 'active') !== 'active') continue;
      versions.set(doc.id, Number.isSafeInteger(version) ? version : 0);
      available.push(publicClass(doc));
    }
    for (const doc of enrollments.docs) {
      const room = rooms.get(doc.id),
        mirror = doc.data();
      if (
        !room ||
        mirror.role !== role ||
        (mirror.classId !== undefined && mirror.classId !== doc.id)
      )
        classFail(409, 'MEMBERSHIP_MISMATCH');
      assigned.push(publicClass(room));
    }
    if (assigned.length) {
      const members = await db.getAll(
        ...assigned.map(room => db.doc('classes/' + room.id + '/members/' + user.uid)),
        { fieldMask: ['status', 'role'] },
      );
      if (members.some(doc => doc.data()?.status !== 'active' || doc.data()?.role !== role))
        classFail(409, 'MEMBERSHIP_MISMATCH');
    }
    return {
      assigned,
      versions,
      classes: available.sort(
        (a, b) =>
          b.year - a.year ||
          a.grade - b.grade ||
          a.name.localeCompare(b.name, 'ko', { numeric: true }),
      ),
    };
  }
  // Resolve contact details for the current administrator only. No emails in request history.
  async function withApplicants(rows) {
    const { auth } = classes.services();
    const accounts = new Map(),
      uids = [...new Set(rows.map(row => row.uid))];
    for (let i = 0; i < uids.length; i += 100) {
      const batch = await auth.getUsers(uids.slice(i, i + 100).map(uid => ({ uid })));
      for (const user of batch.users) accounts.set(ownerKey(user), user);
    }
    return rows.map(row => {
      const user = accounts.get(row.ownerKey);
      return { ...row, email: user?.email || '', displayName: user?.displayName || '' };
    });
  }
  async function rows(actor) {
    if (actor.role !== 'admin') {
      const snapshot = await requests()
        .where('ownerKey', '==', ownerKey(actor.user))
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get();
      return snapshot.docs.map(doc => doc.data()).filter(row => row.uid === actor.identity.uid);
    }
    const [open, history] = await Promise.all([
      requests()
        .where('status', 'in', ['pending', 'processing', 'needs-verification'])
        .limit(250)
        .get(),
      requests().orderBy('decidedAt', 'desc').limit(50).get(),
    ]);
    const all = new Map([...open.docs, ...history.docs].map(doc => [doc.id, doc.data()]));
    return withApplicants(
      [...all.values()].sort((a, b) => (b.decidedAt || b.createdAt) - (a.decidedAt || a.createdAt)),
    );
  }
  async function find(actor, id) {
    const row = (await requests().doc(id).get()).data();
    if (!row) classFail(404, 'REQUEST_NOT_FOUND');
    if (actor.role === 'admin') return (await withApplicants([row]))[0];
    if (row.uid !== actor.identity.uid || row.ownerKey !== ownerKey(actor.user))
      classFail(404, 'REQUEST_NOT_FOUND');
    return row;
  }
  async function submit(actor, proposal) {
    const id = randomUUID(),
      lock = locks().doc(proposal.ownerKey);
    await classes.services().db.runTransaction(async tx => {
      await verifyAccountAccess(classes.services().db, actor.identity, tx);
      if ((await tx.get(lock)).exists) classFail(409, 'REQUEST_PENDING');
      tx.create(lock, { id });
      tx.create(requests().doc(id), { ...proposal, id, status: 'pending', createdAt: Date.now() });
    });
  }
  async function transition(actor, row, status, reason, operationId) {
    const { db } = classes.services();
    const ref = requests().doc(row.id),
      lock = locks().doc(row.ownerKey);
    const nextOperation = status === 'processing' ? randomUUID() : operationId;
    await db.runTransaction(async tx => {
      await verifyAccountAccess(db, actor.identity, tx);
      const [snapshot, reservation] = await tx.getAll(ref, lock);
      const current = snapshot.data();
      if (
        !current ||
        reservation.data()?.id !== row.id ||
        current.ownerKey !== row.ownerKey ||
        current.status !== (operationId ? 'processing' : 'pending') ||
        (operationId &&
          (current.operationId !== operationId || current.actorUid !== actor.identity.uid))
      )
        classFail(409, 'REQUEST_CLOSED');
      const closed = ['approved', 'cancelled', 'rejected'].includes(status);
      tx.update(ref, {
        status,
        reason,
        actorUid: status === 'pending' ? '' : actor.identity.uid,
        operationId: status === 'pending' ? null : nextOperation || null,
        ...(closed ? { decidedAt: Date.now() } : {}),
      });
      if (closed) tx.delete(lock);
    });
    return nextOperation;
  }
  // Docs/ROLES_AND_FIRST_LOGIN_20261220.md: roster names, subject duties, the yearly school
  // details check (profileChecks, 가입·승인 개편 v2) and the approval history written after a
  // confirmed decision. All server-only collections.
  const db = () => classes.services().db;
  const rosterRef = uid => db().collection('schoolRoster').doc(uid);
  const checkRef = uid => db().collection('profileChecks').doc(uid);
  // The confirmed school year is also marked on the account's own users document (readable by
  // that account only, written only here). The browser reads it at sign-in to skip asking again;
  // profileChecks stays the server's record.
  const markChecked = (tx, uid, schoolYear) =>
    tx.set(db().collection('users').doc(uid), { schoolInfoYear: schoolYear }, { merge: true });
  // After a confirmed role grant. The administrator just reviewed these details for this school
  // year, so the account's yearly check counts as done too.
  async function saveRoster(uid, role, profile, identity, { requestId = '' } = {}) {
    const store = db();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const current = (await tx.get(rosterRef(uid))).data() || null;
      const at = Date.now();
      const entry = rosterEntry({
        uid,
        role,
        profile,
        current,
        actorUid: identity.uid,
        source: 'approval',
        ms: at,
      });
      tx.set(rosterRef(uid), entry);
      if (requestId) {
        tx.set(checkRef(uid), {
          uid,
          schoolYear: entry.schoolYear,
          state: 'confirmed',
          source: 'approval',
          requestId,
          confirmedAt: at,
        });
        markChecked(tx, uid, entry.schoolYear);
      }
    });
  }
  // Subject duties of an approved teacher, merged by subject name: the classes of a subject that
  // is already recorded are added to it, never replaced.
  async function addSubjects(uid, additions, identity) {
    const store = db(),
      ref = store.collection('staffAssignments').doc(uid);
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const current = (await tx.get(ref)).data() || {};
      const subjects = (Array.isArray(current.subjects) ? current.subjects : []).map(item => ({
        subject: String(item.subject || ''),
        classIds: Array.isArray(item.classIds) ? [...item.classIds] : [],
      }));
      for (const addition of additions) {
        const same = subjects.find(
          item => subjectKey(item.subject) === subjectKey(addition.subject),
        );
        if (same) same.classIds = [...new Set([...same.classIds, ...addition.classIds])];
        else subjects.push({ subject: addition.subject, classIds: [...addition.classIds] });
      }
      if (subjects.length > MAX_SUBJECTS) classFail(409, 'SUBJECT_LIMIT');
      if (subjects.some(item => item.classIds.length > MAX_SUBJECT_CLASSES))
        classFail(409, 'SUBJECT_CLASS_LIMIT');
      for (const item of subjects) item.classIds.sort();
      subjects.sort((a, b) => a.subject.localeCompare(b.subject, 'ko'));
      tx.set(ref, {
        uid,
        subjects,
        subjectClassIds: [...new Set(subjects.flatMap(item => item.classIds))].sort(),
        counselor: current.counselor === true,
        tempAdmin: current.tempAdmin || null,
        version: (Number.isSafeInteger(current.version) ? current.version : 0) + 1,
        updatedAt: Date.now(),
        updatedBy: identity.uid,
      });
      const log = store.collection('staffChanges').doc();
      tx.create(log, {
        id: log.id,
        type: 'duty',
        actorUid: identity.uid,
        targetUid: uid,
        summary: {
          kind: 'subjects',
          source: 'approval',
          subject: additions.map(item => item.subject).join(', '),
        },
        at: Date.now(),
      });
    });
  }
  // Other active teachers of a class (a warning before a homeroom approval, never a block).
  async function homeroomTeachers(classId, exceptUid) {
    const snapshot = await db()
      .collection('classes')
      .doc(classId)
      .collection('members')
      .where('role', '==', 'teacher')
      .where('status', '==', 'active')
      .select()
      .limit(51)
      .get();
    return snapshot.docs.filter(doc => doc.id !== exceptUid).length;
  }
  async function profileState(uid) {
    const [roster, check] = await db().getAll(rosterRef(uid), checkRef(uid));
    return { roster: roster.data() || null, check: check.data() || null };
  }
  async function confirmProfile(actor, schoolYear, ms) {
    const store = db(),
      uid = actor.identity.uid;
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, actor.identity, tx);
      const roster = (await tx.get(rosterRef(uid))).data() || null;
      if (!currentRoster(roster, actor.role, ms)) classFail(409, 'PROFILE_MISSING');
      tx.set(checkRef(uid), {
        uid,
        schoolYear,
        state: 'confirmed',
        source: 'self',
        confirmedAt: Date.now(),
      });
      markChecked(tx, uid, schoolYear);
    });
  }
  // An approved correction: the roster entry and this year's check, nothing else. The entry must
  // still be the one the administrator reviewed.
  async function applyProfileUpdate(row, plan, identity) {
    const store = db();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const current = (await tx.get(rosterRef(row.uid))).data() || null;
      if (classHash(current) !== plan.roster) classFail(409, 'STALE_REQUEST');
      const at = Date.now();
      const entry = rosterEntry({
        uid: row.uid,
        role: plan.role,
        profile: plan.profile,
        current: current?.role === plan.role ? current : null,
        actorUid: identity.uid,
        source: 'profile-update',
        ms: at,
      });
      tx.set(rosterRef(row.uid), entry);
      tx.set(checkRef(row.uid), {
        uid: row.uid,
        schoolYear: entry.schoolYear,
        state: 'confirmed',
        source: 'approved',
        requestId: row.id,
        confirmedAt: at,
      });
      markChecked(tx, row.uid, entry.schoolYear);
    });
  }
  async function afterApproval(row, followUps, identity) {
    const store = db();
    if (followUps) await requests().doc(row.id).update({ followUps });
    const log = store.collection('staffChanges').doc();
    await log.create({
      id: log.id,
      type: 'approval',
      actorUid: identity.uid,
      targetUid: row.uid,
      summary: { kind: row.kind, followUps: followUps || null },
      at: Date.now(),
    });
  }
  return {
    authorize,
    context,
    rows,
    find,
    submit,
    transition,
    classes,
    approval,
    classList: () => readClasses(db()),
    paperStatus: uids => readMap(db(), 'paperConsents', uids),
    saveRoster,
    addSubjects,
    homeroomTeachers,
    profileState,
    confirmProfile,
    applyProfileUpdate,
    afterApproval,
  };
}
