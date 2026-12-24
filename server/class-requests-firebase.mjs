import { createHash, randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess } from './account-access.mjs';
import { accountManagementLock, firebaseApprovalDependencies } from './user-approval-firebase.mjs';
import { firebaseClassManagementDependencies } from './class-management-firebase.mjs';
import { firebaseAccountManagementDependencies } from './account-management-firebase.mjs';
import { accountManagementHash, accountRoleChange } from './account-management-core.mjs';
import { classFail, classHash } from './class-management-core.mjs';
import {
  ACCOUNT_MAX,
  CHANGE_STEPS,
  LIST_MAX,
  LIST_TABS,
  ROSTER_CHECK_LIMIT,
  JOB_STEPS,
  changeHeld,
  currentRole,
  currentRoster,
  effectiveState,
  jobStamp,
  listAccount,
  reapplyCandidate,
  reapplyOpen,
  retryHeld,
  retryableJob,
  ownerKey,
  rosterEntry,
  rosterProfile,
  selectableClass,
} from './class-requests-core.mjs';
import { hasRoster, rosterStamp } from './roster-match.mjs';
import { localEmulatorTest, readByStatus, readClasses, readMap } from './staff-firebase.mjs';
import {
  MAX_SUBJECTS,
  MAX_SUBJECT_CLASSES,
  applySubjectChanges,
  subjectKey,
} from '../src/school-roster.js';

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

// The administrator's paged list (가입·승인 개편 v2, 3A) reads a whole tab, status by status, and
// every Auth account; the core filters, sorts and pages. More than the limits is LIST_LIMIT.
export async function readTab(db, tab) {
  const rows = [];
  for (const status of LIST_TABS[tab] || [])
    rows.push(...(await readByStatus(db, 'classRequests', status, LIST_MAX - rows.length)));
  return rows;
}
export async function readAccounts(auth) {
  const accounts = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) accounts.push(listAccount(user));
    if (accounts.length > ACCOUNT_MAX) classFail(409, 'LIST_LIMIT');
    pageToken = page.pageToken;
  } while (pageToken);
  return accounts;
}

// Approval jobs (가입·승인 개편 v2, 3B): a patch of steps or step ids becomes dotted field paths,
// so one step's outcome never replaces another's. Step names are this server's own.
// A re-approval's account management operation id (stepIds.role, 3C) is written only when its job is
// created and never patched: a refused re-approval returns the request and the next one is a new job.
const STEP_ID_KEYS = ['classroom', 'subjects'];
export function jobFields(patch, at) {
  const fields = { updatedAt: at };
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === 'steps' || key === 'stepIds') {
      const allowed = key === 'steps' ? JOB_STEPS : STEP_ID_KEYS;
      for (const [name, item] of Object.entries(value || {})) {
        if (!allowed.includes(name)) throw new Error('INVALID_JOB_PATCH');
        fields[key + '.' + name] = item;
      }
    } else if (['state', 'code', 'attempt', 'attemptAt'].includes(key)) fields[key] = value;
    else throw new Error('INVALID_JOB_PATCH');
  }
  return fields;
}
// Account changes (3C): the same dotted paths for steps and step ids; the closed counts as a whole.
const CHANGE_FIELDS = ['state', 'code', 'attempt', 'attemptAt', 'closed'];
export function changeFields(patch, at) {
  const fields = { updatedAt: at };
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === 'steps' || key === 'stepIds') {
      for (const [name, item] of Object.entries(value || {})) {
        if (!CHANGE_STEPS.includes(name)) throw new Error('INVALID_CHANGE_PATCH');
        fields[key + '.' + name] = item;
      }
    } else if (CHANGE_FIELDS.includes(key)) fields[key] = value;
    else throw new Error('INVALID_CHANGE_PATCH');
  }
  return fields;
}
// Shares, submissions and notices read or written at once; more is refused, never cut short.
const SHARE_MAX = 1000;
const CLOSE_BATCH = 400;
const NOTICE_KEEP = 50;
const safeId = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\\\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
// One open bulk approval per administrator, keyed by a hash of the uid.
export const runKey = uid => createHash('sha256').update(String(uid)).digest('hex');
const RUN_JOB_MAX = 1000;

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
// servicesFactory and env are for unit tests with an in-memory Firestore (as the class and staff
// servers take them); the deployed functions call this without arguments. serverTime is the
// Firestore server timestamp of the share closing (3C), a fixed value in unit tests.
export function firebaseClassRequestDependencies({
  servicesFactory,
  env,
  serverTime = () => FieldValue.serverTimestamp(),
} = {}) {
  const classes = firebaseClassManagementDependencies({ servicesFactory, env }),
    approval = firebaseApprovalDependencies(),
    // 3C: role changes go through account management, which stays off unless it is enabled.
    accounts = firebaseAccountManagementDependencies({ servicesFactory, env });
  const environment = env ?? process.env;
  const accountManagementEnabled = () =>
    localEmulatorTest(environment) || environment.ACCOUNT_MANAGEMENT_ENABLED === 'true';
  // 4단계: a teacher's subject-update needs teacher duties on, as the staff servers do.
  const staffDutiesEnabled = () =>
    localEmulatorTest(environment) || environment.STAFF_DUTIES_ENABLED === 'true';
  const requests = () => classes.services().db.collection('classRequests');
  const locks = () => classes.services().db.collection('classRequestLocks');
  const reapplyRef = uid => classes.services().db.collection('reapplyAccounts').doc(uid);
  async function reapplyState(uid) {
    return (await reapplyRef(uid).get()).data() || null;
  }
  async function authorize(token) {
    const { auth } = classes.services();
    const identity = await verifyFirebaseToken(token, { servicesFactory: classes.services });
    const user = await auth.getUser(identity.uid);
    if (
      user.disabled ||
      user.uid !== identity.uid ||
      user.customClaims?.role !== identity.role ||
      user.customClaims?.accessVersion !== identity.accessVersion
    )
      classFail(401, 'AUTH_REQUIRED');
    // 3C: an account whose role was taken back applies again only after a completed approval
    // cancellation marked it, for this very account and access version. The token already passed
    // the account's gate, so it is a sign-in after the role was taken back. Anything else (a role
    // taken back in account management, a later change) is refused as before.
    if (reapplyCandidate(user)) {
      const mark = await reapplyState(user.uid);
      if (!reapplyOpen(user, mark)) classFail(403, 'NOT_ALLOWED');
      return {
        identity,
        user,
        role: 'pending',
        reapply: true,
        reapplyFrom: { cancelRequestId: mark.cancelRequestId },
      };
    }
    const role = currentRole(user);
    return { identity, user, role };
  }
  async function context(user, role = currentRole(user)) {
    const { db } = classes.services();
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
      const [held, mark] = await tx.getAll(
        lock,
        ...(proposal.reapply ? [reapplyRef(actor.identity.uid)] : []),
      );
      if (held.exists) classFail(409, 'REQUEST_PENDING');
      // A re-application is stored only while its cancellation still stands (3C).
      if (
        proposal.reapply &&
        (!reapplyOpen(actor.user, mark?.data()) ||
          mark.data().cancelRequestId !== proposal.reapply.cancelRequestId)
      )
        classFail(403, 'NOT_ALLOWED');
      tx.create(lock, { id });
      tx.create(requests().doc(id), { ...proposal, id, status: 'pending', createdAt: Date.now() });
    });
  }
  // The transactional state change of a request. Optional (3B):
  //   { job }      with 'processing': creates approvalJobs/{operationId} in the same transaction
  //   { jobPatch } updates that job (if it exists) and the request's jobState with it
  //   { settle }   the result check: from processing or needs-verification with the same
  //                operation, by any administrator; approved releases the account's reservation
  const jobs = () => classes.services().db.collection('approvalJobs');
  async function transition(actor, row, status, reason, operationId, options = {}) {
    const { db } = classes.services();
    const ref = requests().doc(row.id),
      lock = locks().doc(row.ownerKey);
    const nextOperation = status === 'processing' ? randomUUID() : operationId;
    const jobRef = nextOperation ? jobs().doc(nextOperation) : null;
    const patchJob = Boolean(options.jobPatch && jobRef && status !== 'processing');
    await db.runTransaction(async tx => {
      await verifyAccountAccess(db, actor.identity, tx);
      const [snapshot, reservation, stored] = await tx.getAll(
        ref,
        lock,
        ...(patchJob ? [jobRef] : []),
      );
      const current = snapshot.data();
      const at = Date.now();
      const jobState =
        options.job && status === 'processing'
          ? { jobState: options.job.state || 'running' }
          : options.jobPatch?.state
            ? { jobState: options.jobPatch.state }
            : {};
      if (options.settle) {
        const held = reservation.data()?.id;
        if (
          !current ||
          !operationId ||
          current.ownerKey !== row.ownerKey ||
          !['processing', 'needs-verification'].includes(current.status) ||
          current.operationId !== operationId ||
          (held && held !== row.id) ||
          !['approved', 'pending', 'needs-verification'].includes(status)
        )
          classFail(409, 'REQUEST_CLOSED');
        if (status === 'approved') {
          tx.update(ref, { status, decidedAt: at, verifiedBy: actor.identity.uid, ...jobState });
          if (held) tx.delete(lock);
        } else if (status === 'pending') {
          tx.update(ref, { status, reason: '', actorUid: '', operationId: null, ...jobState });
          // A waiting request holds its account's reservation again.
          if (!held) tx.create(lock, { id: row.id });
        } else tx.update(ref, { status, ...jobState });
      } else {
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
          ...(closed ? { decidedAt: at } : {}),
          ...jobState,
        });
        if (closed) tx.delete(lock);
        if (options.job && status === 'processing')
          tx.create(jobRef, {
            ...options.job,
            id: nextOperation,
            createdAt: options.job.createdAt ?? at,
            updatedAt: options.job.updatedAt ?? at,
          });
      }
      if (patchJob && stored?.exists) tx.update(jobRef, jobFields(options.jobPatch, at));
    });
    return nextOperation;
  }
  async function readJob(id) {
    return (await jobs().doc(id).get()).data() || null;
  }
  // One step's outcome or a new step id, recorded as it happens.
  async function recordJob(id, patch) {
    await jobs().doc(id).update(jobFields(patch, Date.now()));
  }
  // The end of an approval's follow-up steps, a redo or a result check: the job and the request's
  // jobState (and the followUps older tabs read) together. `expect` refuses a job that changed
  // since it was read, `idle` one that a redo is working on, `attempt` a redo that lost its mark.
  async function saveJob(row, id, patch, { followUps, expect, idle, attempt } = {}) {
    const { db } = classes.services(),
      jobRef = jobs().doc(id),
      ref = requests().doc(row.id);
    await db.runTransaction(async tx => {
      const [stored, request] = await tx.getAll(jobRef, ref);
      const job = stored.data(),
        at = Date.now();
      if (!job || job.requestId !== row.id) classFail(409, 'NOTHING_TO_RETRY');
      if (expect !== undefined && jobStamp(job) !== expect) classFail(409, 'STALE_REQUEST');
      if (idle && retryHeld(job, at)) classFail(409, 'RETRY_BUSY');
      if (attempt !== undefined && job.attempt !== attempt) classFail(409, 'RETRY_BUSY');
      tx.update(jobRef, jobFields(patch, at));
      const fields = {
        ...(patch.state ? { jobState: patch.state } : {}),
        ...(followUps ? { followUps } : {}),
      };
      if (request.data()?.operationId === id && Object.keys(fields).length) tx.update(ref, fields);
    });
  }
  // The mark of one redo (남은 처리 다시 하기): two presses or two tabs, one runs. A mark older than
  // JOB_STALE_MS belongs to a redo that lost its process and may be taken over.
  async function startRetry(id, { requestId, expect, ms = Date.now() }) {
    const { db } = classes.services(),
      jobRef = jobs().doc(id);
    return db.runTransaction(async tx => {
      const [stored, request] = await tx.getAll(jobRef, requests().doc(requestId));
      const job = stored.data(),
        row = request.data();
      if (
        !job ||
        !row ||
        job.requestId !== requestId ||
        row.status !== 'approved' ||
        row.operationId !== id ||
        !retryableJob(job, ms)
      )
        classFail(409, 'NOTHING_TO_RETRY');
      if (retryHeld(job, ms)) classFail(409, 'RETRY_BUSY');
      if (jobStamp(job) !== expect) classFail(409, 'STALE_REQUEST');
      const attempt = randomUUID();
      tx.update(jobRef, { attempt, attemptAt: ms });
      return attempt;
    });
  }
  // The administrator's current bulk approval (approvalRuns/{sha256(uid)}): a new one replaces it.
  const runRef = uid => classes.services().db.collection('approvalRuns').doc(runKey(uid));
  async function startRun(uid, run) {
    await runRef(uid).set(run);
  }
  async function readRun(uid) {
    return (await runRef(uid).get()).data() || null;
  }
  async function closeRun(uid) {
    const { db } = classes.services(),
      ref = runRef(uid);
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).exists) tx.update(ref, { closed: true, closedAt: Date.now() });
    });
  }
  // The jobs of one run (a single-field equality query, no composite index).
  async function runJobs(runId) {
    const snapshot = await jobs()
      .where('runId', '==', runId)
      .limit(RUN_JOB_MAX + 1)
      .get();
    if (snapshot.size > RUN_JOB_MAX) classFail(409, 'LIST_LIMIT');
    return snapshot.docs.map(doc => doc.data());
  }
  // The requests of one run, with contact details for the current administrator only.
  async function requestsByIds(ids) {
    const { db } = classes.services();
    const docs = ids.length ? await db.getAll(...ids.map(id => requests().doc(id))) : [];
    const rows = docs.filter(doc => doc.exists).map(doc => doc.data());
    return new Map((await withApplicants(rows)).map(row => [row.id, row]));
  }
  const read = async ref => (await ref.get()).data() || null;
  const classOperation = id => read(db().collection('classOperations').doc(id));
  const classMember = (classId, uid) =>
    read(db().collection('classes').doc(classId).collection('members').doc(uid));
  // A subject step is recorded under its step id (staffChanges/{stepId}) in the same transaction
  // as the duty itself, so the record proves the step happened.
  async function subjectsLogged(stepId) {
    return (await db().collection('staffChanges').doc(stepId).get()).exists;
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
  // Waits for no lock: while another administrator's account or class change holds the global
  // lock (adminLocks/account-management) it is refused with ACCOUNT_CHANGE_BUSY and writes nothing.
  async function saveRoster(uid, role, profile, identity, { requestId = '' } = {}) {
    const store = db();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy] = await tx.getAll(rosterRef(uid), accountManagementLock(store));
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const current = stored.data() || null;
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
  // With a step id (3B) the history entry is staffChanges/{stepId}: a step that already wrote it
  // writes nothing again, so a redo of an approval's subject step never adds twice.
  async function addSubjects(uid, additions, identity, { stepId = '' } = {}) {
    const store = db(),
      ref = store.collection('staffAssignments').doc(uid),
      log = stepId
        ? store.collection('staffChanges').doc(stepId)
        : store.collection('staffChanges').doc();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy, logged] = await tx.getAll(ref, accountManagementLock(store), log);
      if (logged.exists) return;
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const current = stored.data() || {};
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
      const [stored, busy] = await tx.getAll(rosterRef(row.uid), accountManagementLock(store));
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const current = stored.data() || null;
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
  // source 'verify': an approval confirmed by a result check (3B), by the administrator who checked.
  async function afterApproval(row, followUps, identity, { source = '' } = {}) {
    const store = db();
    if (followUps) await requests().doc(row.id).update({ followUps });
    const log = store.collection('staffChanges').doc();
    await log.create({
      id: log.id,
      type: 'approval',
      actorUid: identity.uid,
      targetUid: row.uid,
      summary: {
        kind: row.kind,
        followUps: followUps || null,
        ...(source ? { source } : {}),
        // 다시 승인 after a cancelled approval (3C), apart from a first approval.
        ...(row.reapply ? { reapply: true } : {}),
      },
      at: Date.now(),
    });
  }
  // ── 정보 고치기·학급 이동·승인 취소·재신청 (가입·승인 개편 v2, 3C) ─────────────────────────────
  // Server-only collections (default-deny Rules): accountChanges/{requestId} (one operation),
  // accountChangeHeads/{uid} (an account's last one), accountNotices/{uid} (notices shown once),
  // reapplyAccounts/{uid} (an account that may apply again). users/{uid}.noticePending tells the
  // account's own browser to ask for its notices.
  const changeRef = id => db().collection('accountChanges').doc(id);
  const headRef = uid => db().collection('accountChangeHeads').doc(uid);
  const noticeRef = uid => db().collection('accountNotices').doc(uid);
  async function targetUser(uid) {
    try {
      return await classes.services().auth.getUser(uid);
    } catch (error) {
      if (error?.code === 'auth/user-not-found') classFail(404, 'TARGET_NOT_FOUND');
      throw error;
    }
  }
  // The account's open requests (a request lock, a waiting or processing request) and approvals
  // whose result is still running or unclear (3B): both wait before any change of the account.
  async function accountWork(user) {
    const key = ownerKey(user);
    const [lock, snapshot] = await Promise.all([
      locks().doc(key).get(),
      requests().where('ownerKey', '==', key).limit(201).get(),
    ]);
    if (snapshot.size > 200) classFail(409, 'LIST_LIMIT');
    const rows = snapshot.docs.map(doc => doc.data()).filter(row => row.uid === user.uid);
    return {
      open: lock.exists || rows.some(row => OPEN.includes(row.status)),
      running: rows.some(
        row => row.status === 'approved' && ['running', 'verify'].includes(row.jobState),
      ),
    };
  }
  async function dutyOf(uid) {
    const data = (await db().collection('staffAssignments').doc(uid).get()).data() || {};
    return {
      subjects: Array.isArray(data.subjects) ? data.subjects : [],
      subjectClassIds: Array.isArray(data.subjectClassIds) ? data.subjectClassIds : [],
      counselor: data.counselor === true,
      tempAdmin: data.tempAdmin || null,
      version: Number.isSafeInteger(data.version) ? data.version : 0,
    };
  }
  async function tempAdminEntry(uid) {
    return (await db().doc('staffIndex/tempAdmins').get()).data()?.entries?.[uid] || null;
  }
  // A student's shares in some classes (or in every class): the copies, the submissions still
  // active and the automatic sharing. Only class copies (classes/{cid}/...) ever count.
  function shareQueries(uid, classIds) {
    const store = db();
    return classIds
      ? classIds.map(id =>
          store
            .collection('classes')
            .doc(id)
            .collection('sharedRecords')
            .where('authorUid', '==', uid),
        )
      : [store.collectionGroup('sharedRecords').where('authorUid', '==', uid)];
  }
  const classCopy = (path, classIds, kind) => {
    const parts = path.split('/');
    return (
      parts[0] === 'classes' &&
      (kind === 'shared'
        ? parts.length === 4 && parts[2] === 'sharedRecords'
        : parts.length === 6 && parts[2] === 'activities' && parts[4] === 'submissions') &&
      (!classIds || classIds.includes(parts[1]))
    );
  };
  async function activeSubmissions(uid, classIds) {
    const snapshot = await db()
      .collectionGroup('submissions')
      .where('authorUid', '==', uid)
      .select('active')
      .limit(SHARE_MAX + 1)
      .get();
    if (snapshot.size > SHARE_MAX) classFail(409, 'SHARE_LIMIT');
    return snapshot.docs.filter(
      doc => doc.data().active !== false && classCopy(doc.ref.path, classIds, 'submission'),
    );
  }
  async function shareCounts(uid, classIds) {
    let shares = 0;
    for (const query of shareQueries(uid, classIds)) {
      const snapshot = await query
        .select()
        .limit(SHARE_MAX + 1)
        .get();
      shares += snapshot.docs.filter(doc => classCopy(doc.ref.path, classIds, 'shared')).length;
      if (shares > SHARE_MAX) classFail(409, 'SHARE_LIMIT');
    }
    const [submitted, policy] = await Promise.all([
      activeSubmissions(uid, classIds),
      db().collection('studentConsents').doc(uid).get(),
    ]);
    const data = policy.data();
    const grant = data?.autoShare;
    return {
      shares,
      submissions: submitted.length,
      auto: grant && (!classIds || classIds.includes(grant.classId)) ? 1 : 0,
      revision: Number.isSafeInteger(data?.revision) ? data.revision : 0,
    };
  }
  // The student's own withdrawal, done for them (src/firebase/repository.js setVisibility and
  // src/firebase/student-consent.js): copies deleted, submissions set active:false, automatic sharing
  // removed by a new consent revision with its event and the class's autoFeed signal. Only ever
  // closes: nothing is set active, shared or granted, and every write may run again with the same
  // result. Records, feedback, reflections, homeroom comments and paper consents are not touched.
  async function closeShares(uid, classIds, identity, onProgress = async () => {}) {
    const store = db();
    await verifyAccountAccess(store, identity);
    for (const query of shareQueries(uid, classIds)) {
      for (;;) {
        const snapshot = await query.select().limit(CLOSE_BATCH).get();
        const docs = snapshot.docs.filter(doc => classCopy(doc.ref.path, classIds, 'shared'));
        if (docs.length) {
          const batch = store.batch();
          for (const doc of docs) batch.delete(doc.ref);
          await batch.commit();
          await onProgress({ shares: docs.length });
        }
        if (snapshot.size < CLOSE_BATCH) break;
        // A full page with nothing of a class in it would be read again forever: refused instead.
        if (!docs.length) classFail(409, 'SHARE_LIMIT');
      }
    }
    const open = await activeSubmissions(uid, classIds);
    for (let index = 0; index < open.length; index += CLOSE_BATCH) {
      const part = open.slice(index, index + CLOSE_BATCH);
      const batch = store.batch();
      for (const doc of part) batch.update(doc.ref, { active: false, updatedAt: serverTime() });
      await batch.commit();
      await onProgress({ submissions: part.length });
    }
    const policyRef = store.collection('studentConsents').doc(uid);
    const turnedOff = await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const policy = (await tx.get(policyRef)).data();
      const grant = policy?.autoShare;
      if (!grant || typeof grant !== 'object') return false;
      if (classIds && !classIds.includes(grant.classId)) return false;
      const { autoShare, ...rest } = policy;
      const eventId = randomUUID();
      const next = {
        ...rest,
        revision: (Number.isSafeInteger(policy.revision) ? policy.revision : 0) + 1,
        eventId,
        updatedAt: serverTime(),
      };
      tx.set(policyRef, next);
      tx.set(policyRef.collection('events').doc(eventId), next);
      if (safeId(grant.classId))
        tx.set(
          store.collection('classes').doc(grant.classId).collection('autoFeed').doc('status'),
          { updatedAt: serverTime() },
        );
      return true;
    });
    if (turnedOff) await onProgress({ auto: 1 });
  }
  // A corrected roster entry (정보 고치기): the same writes as an approved correction
  // (applyProfileUpdate), recorded under the operation's id. The entry must still be the one the
  // administrator reviewed, and a new student number is held for this account (ROSTER_TAKEN).
  async function writeRoster(uid, role, profile, identity, { requestId, before }) {
    const store = db();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy, check] = await tx.getAll(
        rosterRef(uid),
        accountManagementLock(store),
        checkRef(uid),
      );
      if (check.data()?.requestId === requestId) return;
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const current = stored.data() || null;
      if (classHash(current) !== before) classFail(409, 'STALE_REQUEST');
      const at = Date.now();
      const entry = rosterEntry({
        uid,
        role,
        profile,
        current: current?.role === role ? current : null,
        actorUid: identity.uid,
        source: 'admin-edit',
        ms: at,
      });
      const claims =
        role === 'student'
          ? await readStudentClaims(tx, uid, entry, current?.role === 'student' ? current : null)
          : null;
      if (claims) writeStudentClaims(tx, uid, requestId, claims);
      tx.set(rosterRef(uid), entry);
      tx.set(checkRef(uid), {
        uid,
        schoolYear: entry.schoolYear,
        state: 'confirmed',
        source: 'admin-edit',
        requestId,
        confirmedAt: at,
      });
      markChecked(tx, uid, entry.schoolYear);
    });
  }
  // 승인 취소: the roster entry and every student number this account holds let go. The yearly
  // check (profileChecks) and the paper consent form are separate records and stay.
  async function releaseRoster(uid, identity) {
    const store = db();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [busy] = await tx.getAll(accountManagementLock(store));
      const claims = await tx.get(
        store.collection('rosterClaims').where('uid', '==', uid).limit(50),
      );
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      tx.delete(rosterRef(uid));
      for (const doc of claims.docs) if (doc.data()?.uid === uid) tx.delete(doc.ref);
    });
  }
  // A teacher's subject classes replaced (정보 고치기), with the rules of a duty change (saveDuty):
  // the version the administrator reviewed, subjectClassIds again, a history entry under the step
  // id (a second run writes nothing) and the global lock read, never waited for.
  async function replaceSubjects(uid, subjects, identity, { stepId, version }) {
    const store = db(),
      ref = store.collection('staffAssignments').doc(uid),
      log = store.collection('staffChanges').doc(stepId);
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, busy, logged] = await tx.getAll(ref, accountManagementLock(store), log);
      if (logged.exists) return;
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const current = stored.data() || {};
      const now = Number.isSafeInteger(current.version) ? current.version : 0;
      if (now !== version) classFail(409, 'STALE_REQUEST');
      const list = subjects.map(item => ({
        subject: item.subject,
        classIds: [...item.classIds].sort(),
      }));
      if (list.length > MAX_SUBJECTS) classFail(409, 'SUBJECT_LIMIT');
      if (list.some(item => item.classIds.length > MAX_SUBJECT_CLASSES))
        classFail(409, 'SUBJECT_CLASS_LIMIT');
      tx.set(ref, {
        uid,
        subjects: list,
        subjectClassIds: [...new Set(list.flatMap(item => item.classIds))].sort(),
        counselor: current.counselor === true,
        tempAdmin: current.tempAdmin || null,
        version: now + 1,
        updatedAt: Date.now(),
        updatedBy: identity.uid,
      });
      tx.create(log, {
        id: stepId,
        type: 'duty',
        actorUid: identity.uid,
        targetUid: uid,
        summary: { kind: 'subjects', source: 'admin-edit', after: { subjects: list } },
        at: Date.now(),
      });
    });
  }
  // 승인 취소 of a teacher: every duty cleared (subjects, counselling, temporary administration and
  // its index entry), with a history entry under the step id.
  async function clearDuties(uid, identity, { stepId }) {
    const store = db(),
      ref = store.collection('staffAssignments').doc(uid),
      index = store.doc('staffIndex/tempAdmins'),
      log = store.collection('staffChanges').doc(stepId);
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, list, busy, logged] = await tx.getAll(
        ref,
        index,
        accountManagementLock(store),
        log,
      );
      if (logged.exists) return;
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const current = stored.data() || {};
      const entries = { ...(list.data()?.entries || {}) };
      if (Object.hasOwn(entries, uid)) {
        delete entries[uid];
        tx.set(index, { entries, updatedAt: Date.now() });
      }
      tx.set(ref, {
        uid,
        subjects: [],
        subjectClassIds: [],
        counselor: false,
        tempAdmin: null,
        version: (Number.isSafeInteger(current.version) ? current.version : 0) + 1,
        updatedAt: Date.now(),
        updatedBy: identity.uid,
      });
      tx.create(log, {
        id: stepId,
        type: 'duty',
        actorUid: identity.uid,
        targetUid: uid,
        summary: {
          kind: 'clear',
          source: 'approval-cancel',
          after: { subjects: [], counselor: false, tempAdmin: null },
        },
        at: Date.now(),
      });
    });
  }
  // 4단계: an approved subject-update. The differences are applied to the duties read in this very
  // transaction, which must still be the version the administrator reviewed; the duties, a history
  // entry with counts only (staffChanges/{operationId}), the decision and the release of the
  // account's request lock are written together or not at all. The global lock is read, never
  // waited for, and every class to add must still be one a teacher may be given.
  async function applySubjectUpdate({
    row,
    identity,
    operationId,
    changes,
    version,
    classIds,
    reason,
    ms = Date.now(),
  }) {
    const store = db(),
      ref = requests().doc(row.id),
      lock = locks().doc(row.ownerKey),
      duty = store.collection('staffAssignments').doc(row.uid),
      log = store.collection('staffChanges').doc(operationId);
    return store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [request, held, stored, busy, ...rooms] = await tx.getAll(
        ref,
        lock,
        duty,
        accountManagementLock(store),
        ...classIds.map(id => store.collection('classes').doc(id)),
      );
      const current = request.data();
      if (
        !current ||
        current.kind !== 'subject-update' ||
        current.status !== 'pending' ||
        current.uid !== row.uid ||
        current.ownerKey !== row.ownerKey ||
        held.data()?.id !== row.id
      )
        classFail(409, 'REQUEST_CLOSED');
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const data = stored.data() || {};
      const now = Number.isSafeInteger(data.version) ? data.version : 0;
      if (now !== version) classFail(409, 'STALE_REQUEST');
      // Read as the class list reads them (publicRoom): a year that is not a number is no year.
      const usable = room => {
        const data = room.data() || {};
        return selectableClass(
          { status: data.status || 'active', year: Number.isInteger(data.year) ? data.year : null },
          ms,
        );
      };
      if (rooms.some(room => !room.exists || !usable(room))) classFail(409, 'CLASS_NOT_FOUND');
      const result = applySubjectChanges(data.subjects, changes);
      if (result.code) classFail(409, result.code);
      const added = result.added.filter(item => !item.already),
        removed = result.removed.filter(item => !item.already);
      // The classes checked above are exactly the classes this approval adds.
      if (classHash([...new Set(added.map(item => item.classId))].sort()) !== classHash(classIds))
        classFail(409, 'STALE_REQUEST');
      const at = Date.now();
      tx.set(duty, {
        uid: row.uid,
        subjects: result.subjects,
        subjectClassIds: [...new Set(result.subjects.flatMap(item => item.classIds))].sort(),
        counselor: data.counselor === true,
        tempAdmin: data.tempAdmin || null,
        version: now + 1,
        updatedAt: at,
        updatedBy: identity.uid,
      });
      const counts = { added: added.length, removed: removed.length };
      tx.create(log, {
        id: operationId,
        type: 'duty',
        actorUid: identity.uid,
        targetUid: row.uid,
        summary: { kind: 'subjects', source: 'request', ...counts },
        at,
      });
      tx.update(ref, {
        status: 'approved',
        reason,
        actorUid: identity.uid,
        operationId,
        decidedAt: at,
      });
      tx.delete(lock);
      return counts;
    });
  }
  // An account management operation, read from the class request server's own Firestore access
  // (so it can be read even while account management is off).
  async function accountOperation(id) {
    if (!safeId(id)) return null;
    return (await db().collection('accountOperations').doc(id).get()).data() || null;
  }
  // 재신청 가능 표시: written once the role was taken back by the operation the cancellation named,
  // with the cancelled approval request marked revoked and the history entry, in one transaction.
  async function markReapply(
    { uid, requestId, accessVersion, role, ownerKey: key, stepId, summary },
    identity,
  ) {
    const store = db();
    const user = await targetUser(uid);
    const claims = user.customClaims || {};
    const operation = await accountOperation(accessVersion);
    if (
      user.disabled ||
      Object.hasOwn(claims, 'role') ||
      claims.accessVersion !== accessVersion ||
      ownerKey(user) !== key ||
      operation?.status !== 'completed' ||
      operation.uid !== uid
    )
      classFail(409, 'ROLE_UNCONFIRMED');
    const log = store.collection('staffChanges').doc(stepId);
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [logged] = await tx.getAll(log);
      if (logged.exists) return;
      const rows = await tx.get(requests().where('ownerKey', '==', key).limit(201));
      const at = Date.now();
      tx.set(reapplyRef(uid), {
        uid,
        state: 'eligible',
        cancelRequestId: requestId,
        accessVersion,
        accountCreatedHash: accountManagementHash(user.metadata?.creationTime || ''),
        role,
        cancelledAt: at,
      });
      for (const doc of rows.docs) {
        const row = doc.data();
        if (row.uid === uid && row.status === 'approved' && row.kind === role + '-role')
          tx.update(doc.ref, {
            status: 'revoked',
            revokedAt: at,
            revokedBy: identity.uid,
            revokeRequestId: requestId,
          });
      }
      tx.create(log, {
        id: stepId,
        type: 'approval-cancel',
        actorUid: identity.uid,
        targetUid: uid,
        summary,
        at,
      });
    });
  }
  // A re-approval used the mark: it never opens a second re-application.
  async function useReapply(uid, requestId) {
    const store = db();
    await store.runTransaction(async tx => {
      const mark = (await tx.get(reapplyRef(uid))).data();
      if (mark?.state === 'eligible')
        tx.update(reapplyRef(uid), { state: 'used', usedBy: requestId, usedAt: Date.now() });
    });
  }
  // One notice per operation (a repeated step never adds a second one), and the account's own
  // users document says there is something to show.
  async function addNotice(uid, requestId, item) {
    const store = db();
    await store.runTransaction(async tx => {
      const stored = (await tx.get(noticeRef(uid))).data();
      const items = { ...(stored?.items || {}) };
      if (items[requestId]) return;
      items[requestId] = {
        kind: item.kind,
        closed: { ...item.closed },
        at: item.at,
        seen: false,
      };
      // Acknowledged notices beyond NOTICE_KEEP go, oldest first; unseen ones always stay.
      const seen = Object.entries(items)
        .filter(([, value]) => value.seen)
        .sort(([, a], [, b]) => (a.at || 0) - (b.at || 0));
      while (Object.keys(items).length > NOTICE_KEEP && seen.length) delete items[seen.shift()[0]];
      tx.set(noticeRef(uid), { uid, items, updatedAt: Date.now() });
      tx.set(db().collection('users').doc(uid), { noticePending: true }, { merge: true });
    });
  }
  async function readNotices(identity) {
    const items = (await noticeRef(identity.uid).get()).data()?.items || {};
    return Object.entries(items)
      .filter(([, value]) => value && value.seen !== true)
      .map(([id, value]) => ({
        id,
        kind: value.kind,
        closed: {
          shares: value.closed?.shares || 0,
          submissions: value.closed?.submissions || 0,
          auto: value.closed?.auto ? 1 : 0,
        },
        at: value.at ?? null,
      }))
      .sort((a, b) => (a.at || 0) - (b.at || 0));
  }
  async function ackNotices(identity, ids) {
    const store = db(),
      uid = identity.uid;
    return store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const stored = (await tx.get(noticeRef(uid))).data();
      if (!stored) return 0;
      const items = { ...(stored.items || {}) };
      const at = Date.now();
      for (const id of ids)
        if (items[id] && items[id].seen !== true)
          items[id] = { ...items[id], seen: true, seenAt: at };
      const left = Object.values(items).filter(value => value.seen !== true).length;
      tx.set(noticeRef(uid), { uid, items, updatedAt: at });
      if (!left)
        tx.set(db().collection('users').doc(uid), { noticePending: false }, { merge: true });
      return left;
    });
  }
  async function readChange(id) {
    return (await changeRef(id).get()).data() || null;
  }
  async function changeHead(uid) {
    return (await headRef(uid).get()).data() || null;
  }
  // A new operation and its account's head together. An unfinished earlier one, an open request of
  // the account or the same id with another body is refused and nothing is written.
  async function createChange(record, identity) {
    const store = db();
    await store.runTransaction(async tx => {
      await verifyAccountAccess(store, identity, tx);
      const [stored, head, lock] = await tx.getAll(
        changeRef(record.id),
        headRef(record.uid),
        locks().doc(record.ownerKey),
      );
      if (stored.exists)
        classFail(
          409,
          stored.data().fingerprint === record.fingerprint ? 'RETRY_BUSY' : 'REQUEST_CONFLICT',
        );
      if (lock.exists) classFail(409, 'REQUEST_PENDING');
      const current = head.data();
      if (
        current?.requestId &&
        current.requestId !== record.id &&
        ['running', 'verify'].includes(effectiveState(current, record.createdAt))
      )
        classFail(409, 'REQUEST_PENDING');
      tx.create(changeRef(record.id), record);
      tx.set(headRef(record.uid), {
        uid: record.uid,
        requestId: record.id,
        kind: record.kind,
        state: 'running',
        createdAt: record.createdAt,
        updatedAt: record.createdAt,
      });
    });
  }
  // The mark of one run (이어서 하기): a second run of the same operation at once is RETRY_BUSY. An
  // operation an account's later one replaced is not continued.
  async function startChange(record, { fingerprint, ms }) {
    const store = db();
    return store.runTransaction(async tx => {
      const [stored, head] = await tx.getAll(changeRef(record.id), headRef(record.uid));
      const current = stored.data();
      if (!current || current.fingerprint !== fingerprint) classFail(409, 'REQUEST_CONFLICT');
      if (head.data()?.requestId !== current.id) classFail(409, 'STALE_REQUEST');
      if (changeHeld(current, ms)) classFail(409, 'RETRY_BUSY');
      const attempt = randomUUID();
      tx.update(changeRef(current.id), { attempt, attemptAt: ms, state: 'running', updatedAt: ms });
      tx.update(headRef(current.uid), { state: 'running', updatedAt: ms });
      return { ...current, attempt, attemptAt: ms, state: 'running', updatedAt: ms };
    });
  }
  async function recordChange(id, patch) {
    await changeRef(id).update(changeFields(patch, Date.now()));
  }
  // The end of a run: the outcome of every step, the state on the operation and its head. A run
  // that lost its mark to another one writes nothing (false).
  async function finishChange(record, { steps, stepIds, closed, state, code }) {
    const store = db();
    return store.runTransaction(async tx => {
      const [stored, head] = await tx.getAll(changeRef(record.id), headRef(record.uid));
      if (!stored.exists || stored.data().attempt !== record.attempt) return false;
      const at = Date.now();
      tx.update(
        changeRef(record.id),
        changeFields({ steps, stepIds, closed, state, code, attempt: null, attemptAt: null }, at),
      );
      if (head.data()?.requestId === record.id)
        tx.update(headRef(record.uid), { state, updatedAt: at });
      return true;
    });
  }
  return {
    authorize,
    context,
    rows,
    find,
    submit,
    transition,
    readJob,
    recordJob,
    saveJob,
    startRetry,
    startRun,
    readRun,
    closeRun,
    runJobs,
    requestsByIds,
    jobsByIds: ids => readMap(db(), 'approvalJobs', ids),
    classOperation,
    classMember,
    subjectsLogged,
    classes,
    approval,
    classList: () => readClasses(db()),
    paperStatus: uids => readMap(db(), 'paperConsents', uids),
    tabRows: tab => readTab(db(), tab),
    allAccounts: () => readAccounts(classes.services().auth),
    rosterEntries: uids => readMap(db(), 'schoolRoster', uids, 300),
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
    // 4단계
    staffDutiesEnabled,
    applySubjectUpdate,
    // 3C
    accounts,
    accountManagementEnabled,
    targetUser,
    accountGate: async uid =>
      (await db().collection('accountAccess').doc(uid).get()).data() || null,
    accountWork,
    dutyOf,
    tempAdminEntry,
    shareCounts,
    closeShares,
    writeRoster,
    releaseRoster,
    replaceSubjects,
    clearDuties,
    accountOperation,
    changeRole: (token, args) => accountRoleChange(accounts, token, args),
    markReapply,
    reapplyState,
    useReapply,
    addNotice,
    readNotices,
    ackNotices,
    readChange,
    changeHead,
    changeHeads: uids => readMap(db(), 'accountChangeHeads', uids),
    createChange,
    startChange,
    recordChange,
    finishChange,
  };
}
