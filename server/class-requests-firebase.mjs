import { randomUUID } from 'node:crypto';
import { verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess } from './account-access.mjs';
import { firebaseApprovalDependencies } from './user-approval-firebase.mjs';
import { firebaseClassManagementDependencies } from './class-management-firebase.mjs';
import { classFail, classHash } from './class-management-core.mjs';
import {
  ROSTER_CHECK_LIMIT,
  currentRole,
  currentRoster,
  ownerKey,
  rosterEntry,
  rosterProfile,
} from './class-requests-core.mjs';
import { hasRoster, rosterStamp } from './roster-match.mjs';
import { readClasses, readMap } from './staff-firebase.mjs';
import { MAX_SUBJECTS, MAX_SUBJECT_CLASSES, subjectKey } from '../src/school-roster.js';

// The roster of one school year and grade (schoolRosterSets, schoolRosterEntries: server-only,
// written by the roster upload). A warm function instance keeps a grade's entries for a few minutes
// so a bulk approval does not read the whole grade for every student; the set document is read
// every time and any new version or content hash reads the entries again.
const ROSTER_CACHE_MS = 5 * 60000;
const rosterCache = new Map();
const ROSTER_FIELDS = [
  'schoolYear',
  'grade',
  'code',
  'number',
  'studentNumber',
  'name',
  'names',
  'status',
];
const HOUR = 3600000;
const OPEN = ['pending', 'processing', 'needs-verification'];
const claimId = (schoolYear, studentNumber) => schoolYear + '_' + studentNumber;
// An older schoolRoster entry (before rosterClaims) that holds a student number this school year.
const holdsNumber = (data, schoolYear, studentNumber) => {
  if (data?.role !== 'student') return false;
  const profile = rosterProfile(data);
  return profile?.schoolYear === schoolYear && profile.studentNumber === studentNumber;
};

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
      // The number claimed before the role grant stays this account's (never another's).
      const claims = role === 'student' ? await readStudentClaims(tx, uid, entry, current) : null;
      if (claims) writeStudentClaims(tx, uid, requestId, claims);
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
      // A new number of the same student: its own earlier number is never a conflict.
      const claims =
        plan.role === 'student'
          ? await readStudentClaims(
              tx,
              row.uid,
              entry,
              current?.role === 'student' ? current : null,
            )
          : null;
      if (claims) writeStudentClaims(tx, row.uid, row.id, claims);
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
  // ── School roster matching and student number claims (가입·승인 개편 v2, 2단계) ──────────────
  const claimRef = (schoolYear, studentNumber) =>
    db().collection('rosterClaims').doc(claimId(schoolYear, studentNumber));
  async function rosterLookup(schoolYear, grade) {
    const store = db(),
      key = schoolYear + '_' + grade;
    const setDoc = await store.collection('schoolRosterSets').doc(key).get();
    if (!setDoc.exists) {
      rosterCache.delete(key);
      return { set: null, entries: [] };
    }
    const set = setDoc.data(),
      stamp = rosterStamp(set),
      cached = rosterCache.get(key);
    // A deleted school year keeps an empty set (명렬 없음): nothing to read. An entry's setVersion
    // is the upload that last wrote it, so entries are never filtered by the set's version.
    if (!hasRoster(set)) {
      rosterCache.delete(key);
      return { set, entries: [] };
    }
    if (cached && cached.stamp === stamp && Date.now() - cached.at < ROSTER_CACHE_MS)
      return { set, entries: cached.entries };
    const snapshot = await store
      .collection('schoolRosterEntries')
      .where('schoolYear', '==', schoolYear)
      .where('grade', '==', grade)
      .select(...ROSTER_FIELDS)
      .limit(1001)
      .get();
    if (snapshot.size > 1000) classFail(409, 'ROSTER_LIMIT');
    const entries = snapshot.docs.map(doc => doc.data());
    rosterCache.set(key, { stamp, entries, at: Date.now() });
    return { set, entries };
  }
  // Accounts that hold these student numbers this school year: claims and older roster entries.
  async function rosterHolders(schoolYear, numbers) {
    const store = db(),
      result = new Map(numbers.map(number => [number, []]));
    if (!numbers.length) return result;
    const add = (number, uid) => {
      if (uid && result.has(number) && !result.get(number).includes(uid))
        result.get(number).push(uid);
    };
    const claims = await store.getAll(...numbers.map(number => claimRef(schoolYear, number)));
    claims.forEach((doc, index) => add(numbers[index], doc.data()?.uid));
    for (let i = 0; i < numbers.length; i += 30) {
      const snapshot = await store
        .collection('schoolRoster')
        .where('studentNumber', 'in', numbers.slice(i, i + 30))
        .get();
      for (const doc of snapshot.docs) {
        const data = doc.data();
        if (holdsNumber(data, schoolYear, data.studentNumber)) add(data.studentNumber, doc.id);
      }
    }
    return result;
  }
  // Other open student signups asking for the same student number this school year.
  async function rosterRivals(schoolYear, studentNumber, exceptId) {
    const snapshot = await requests()
      .where('profile.studentNumber', '==', studentNumber)
      .limit(50)
      .get();
    return snapshot.docs.filter(doc => {
      const row = doc.data();
      return (
        doc.id !== exceptId &&
        row.kind === 'student-role' &&
        OPEN.includes(row.status) &&
        row.profile?.schoolYear === schoolYear
      );
    }).length;
  }
  // At most ROSTER_CHECK_LIMIT roster matches an hour per account (server-only rosterChecks).
  async function countRosterCheck(uid, ms) {
    const store = db(),
      ref = store.collection('rosterChecks').doc(uid);
    return store.runTransaction(async tx => {
      const recent = ((await tx.get(ref)).data()?.attempts || []).filter(
        at => Number.isSafeInteger(at) && at > ms - HOUR && at <= ms + 60000,
      );
      if (recent.length >= ROSTER_CHECK_LIMIT) return false;
      tx.set(ref, { uid, attempts: [...recent, ms], updatedAt: ms });
      return true;
    });
  }
  // Reads of a claim inside a transaction (all reads come before any write).
  async function readClaim(tx, uid, schoolYear, studentNumber) {
    const store = db(),
      ref = claimRef(schoolYear, studentNumber);
    const claim = await tx.get(ref);
    const older = await tx.get(
      store.collection('schoolRoster').where('studentNumber', '==', studentNumber).limit(20),
    );
    const holder = claim.data()?.uid;
    if (
      (holder && holder !== uid) ||
      older.docs.some(doc => doc.id !== uid && holdsNumber(doc.data(), schoolYear, studentNumber))
    )
      classFail(409, 'ROSTER_TAKEN');
    return { ref, exists: claim.exists };
  }
  // Holds a student number for an account before its role is granted. A number held by another
  // account (a claim or an older roster entry) is refused and nothing is written.
  async function claimNumber({ uid, requestId, profile }, identity) {
    const store = db();
    return store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const claim = await readClaim(tx, uid, profile.schoolYear, profile.studentNumber);
      if (!claim.exists) tx.create(claim.ref, { uid, requestId, at: Date.now() });
      return { created: !claim.exists };
    });
  }
  // Lets go of a claim this request made, after a refusal that wrote nothing.
  async function releaseClaim({ uid, requestId, profile }) {
    const store = db(),
      ref = claimRef(profile.schoolYear, profile.studentNumber);
    await store.runTransaction(async tx => {
      const data = (await tx.get(ref)).data();
      if (data?.uid === uid && data.requestId === requestId) tx.delete(ref);
    });
  }
  // The claim writes of a student roster entry: the new number for this account, and the account's
  // earlier number of the same school year let go (one account holds one number).
  async function readStudentClaims(tx, uid, entry, current) {
    const claim = await readClaim(tx, uid, entry.schoolYear, entry.studentNumber);
    const earlier =
      current?.role === 'student' &&
      current.studentNumber &&
      current.studentNumber !== entry.studentNumber
        ? claimRef(rosterProfile(current)?.schoolYear ?? entry.schoolYear, current.studentNumber)
        : null;
    const earlierHolder = earlier ? (await tx.get(earlier)).data()?.uid : null;
    return { claim, earlier: earlierHolder === uid ? earlier : null };
  }
  function writeStudentClaims(tx, uid, requestId, claims) {
    if (!claims.claim.exists) tx.create(claims.claim.ref, { uid, requestId, at: Date.now() });
    if (claims.earlier) tx.delete(claims.earlier);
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
    rosterLookup,
    rosterHolders,
    rosterRivals,
    countRosterCheck,
    claimNumber,
    releaseClaim,
  };
}
