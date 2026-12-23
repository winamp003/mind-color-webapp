import {
  ApprovalError,
  bodyJson,
  reply,
  isPendingUser,
  userReview,
  approvePendingUser,
} from './user-approval-core.mjs';
import {
  ClassManagementError,
  classFail,
  classHash,
  validateClassChange,
} from './class-management-core.mjs';
import { randomUUID } from 'node:crypto';
import {
  MAX_SUBJECT_CLASSES,
  MAX_SUBJECTS,
  classFits,
  findClass,
  normalizeSubject,
  requestProfile,
  schoolYearOf,
  studentProfile,
  subjectKey,
  suggestPlacement,
  teacherProfile,
} from '../src/school-roster.js';
import { hasSchoolClassTable } from '../src/school-classes.js';
import {
  ROSTER_STAMP,
  blocked,
  hasRoster,
  matchRoster,
  needsCheck,
  rosterStamp,
  selfAccepted,
} from './roster-match.mjs';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const kinds = [
  'student-role',
  'teacher-role',
  'student-assign',
  'student-move',
  'teacher-assign',
  'teacher-move',
  // An approved student or teacher asks to correct their school details (가입·승인 개편 v2,
  // 1단계). Their role and classes stay as they are until an administrator approves it.
  'profile-update',
];
const OPEN = ['pending', 'processing', 'needs-verification'];
const identifier = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\\\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
const invalid = () => classFail(400, 'INVALID_REQUEST');
const plainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
// A tab opened before the v2 signup screen sends choices this server no longer reads.
const refresh = () => classFail(409, 'REFRESH_REQUIRED');
// A profile that does not validate: in a school year without a class table no class can be
// chosen at all (never an earlier year's table), which the screens say instead of a plain refusal.
const profileFail = ms =>
  hasSchoolClassTable(schoolYearOf(ms)) ? invalid() : classFail(409, 'CLASS_TABLE_MISSING');
// Administrator choices sent with a preview or an approval of a self-reported request
// (docs/ROLES_AND_FIRST_LOGIN_20261220.md). The review hash binds them; nothing else is accepted.
//   profile: the v2 form input (a student's may carry an entry year only an administrator sets)
//   classId: the class to place a student in, or a teacher's homeroom class
//   classConfirmed: true when the administrator confirmed a class the table did not match alone
//   subjects: per subject of the profile, the classes to record as that subject's duty
//   rosterVersion: the roster stamp the administrator saw (가입·승인 개편 v2, 2단계)
//   rosterConfirmed: true when the administrator checked a roster mismatch for that stamp
function extraFields(source, ms) {
  const keys = [];
  if (Object.hasOwn(source, 'subjectClassIds')) refresh();
  if (Object.hasOwn(source, 'classId')) {
    if (!identifier(source.classId)) invalid();
    keys.push('classId');
  }
  if (Object.hasOwn(source, 'classConfirmed')) {
    if (source.classConfirmed !== true) invalid();
    keys.push('classConfirmed');
  }
  if (Object.hasOwn(source, 'rosterVersion')) {
    if (typeof source.rosterVersion !== 'string' || !ROSTER_STAMP.test(source.rosterVersion))
      invalid();
    keys.push('rosterVersion');
  }
  if (Object.hasOwn(source, 'rosterConfirmed')) {
    // A check belongs to the roster the administrator saw.
    if (source.rosterConfirmed !== true || !Object.hasOwn(source, 'rosterVersion')) invalid();
    keys.push('rosterConfirmed');
  }
  if (Object.hasOwn(source, 'subjects')) {
    const list = source.subjects;
    if (!Array.isArray(list) || list.length > MAX_SUBJECTS) invalid();
    for (const item of list)
      if (
        !plainObject(item) ||
        Object.keys(item).some(key => !['name', 'classIds'].includes(key)) ||
        !normalizeSubject(item.name) ||
        !Array.isArray(item.classIds) ||
        item.classIds.length > MAX_SUBJECT_CLASSES ||
        item.classIds.some(value => !identifier(value)) ||
        new Set(item.classIds).size !== item.classIds.length
      )
        invalid();
    if (new Set(list.map(item => subjectKey(normalizeSubject(item.name)))).size !== list.length)
      invalid();
    keys.push('subjects');
  }
  if (Object.hasOwn(source, 'profile')) {
    if (!studentProfile(source.profile, ms, { admin: true }) && !teacherProfile(source.profile, ms))
      profileFail(ms);
    keys.push('profile');
  }
  return keys;
}
const EXTRA_KEYS = [
  'classId',
  'classConfirmed',
  'subjects',
  'profile',
  'rosterVersion',
  'rosterConfirmed',
];
const extrasOf = source =>
  EXTRA_KEYS.some(key => Object.hasOwn(source, key))
    ? Object.fromEntries(EXTRA_KEYS.map(key => [key, source[key]]))
    : null;
export function requestInput(body, ms = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string')
    invalid();
  const { action, kind, id, review, reason } = body;
  const fields = ['action'];
  if (action === 'submit') {
    if (!kinds.includes(kind)) invalid();
    fields.push('kind');
    if (kind === 'profile-update') {
      // Read against the account's real role once the server knows it (proposedRequest).
      if (!studentProfile(body.profile, ms) && !teacherProfile(body.profile, ms)) profileFail(ms);
      fields.push('profile');
    } else {
      if (!kind.endsWith('-role')) fields.push('toClassId');
      if (kind.endsWith('-move')) fields.push('fromClassId');
      for (const key of fields.slice(2)) if (!identifier(body[key])) invalid();
      // The first-login self-report. Optional on the server so the stage 4 API keeps working;
      // the first-login screen always sends it. It is request data, never authority.
      if (kind.endsWith('-role') && Object.hasOwn(body, 'profile')) {
        if (!requestProfile(kind, body.profile, ms)) profileFail(ms);
        fields.push('profile');
        // 그대로 승인 요청: the student keeps what they typed after the roster did not confirm it.
        if (kind === 'student-role' && Object.hasOwn(body, 'asIs')) {
          if (body.asIs !== true) invalid();
          fields.push('asIs');
        }
      }
    }
  } else if (['approve', 'reject', 'cancel', 'preview'].includes(action)) {
    if (typeof id !== 'string' || !uuidPattern.test(id)) invalid();
    fields.push('id');
    if (['approve', 'preview'].includes(action)) fields.push(...extraFields(body, ms));
    if (action === 'approve') {
      if (typeof review !== 'string' || !/^[a-f0-9]{64}$/.test(review)) invalid();
      fields.push('review');
    }
    if (['approve', 'reject'].includes(action)) {
      if (
        typeof reason !== 'string' ||
        !reason.trim() ||
        reason.length > 160 ||
        /[\u0000-\u001f\u007f]/.test(reason)
      )
        invalid();
      fields.push('reason');
    }
  } else if (action === 'bulk-preview') {
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 25) invalid();
    for (const item of body.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || !uuidPattern.test(item.id))
        invalid();
      const allowed = ['id', ...extraFields(item, ms)];
      if (Object.keys(item).some(key => !allowed.includes(key))) invalid();
    }
    if (new Set(body.items.map(item => item.id)).size !== body.items.length) invalid();
    fields.push('items');
  } else if (!['mine', 'list', 'profile-status', 'profile-confirm'].includes(action)) invalid();
  if (Object.keys(body).some(key => !fields.includes(key))) invalid();
  return body;
}
export const ownerKey = user => classHash([user.uid, user.metadata.creationTime]);
export function currentRole(user) {
  if (isPendingUser(user)) return 'pending';
  if (!user.disabled && ['student', 'teacher', 'admin'].includes(user.customClaims?.role))
    return user.customClaims.role;
  classFail(403, 'NOT_ALLOWED');
}
// Never copy member lists, contact details, account claims or access tokens into a request.
export function proposedRequest(user, body, { assigned, classes }, ms = Date.now()) {
  const role = currentRole(user);
  if (body.kind === 'profile-update') {
    if (!['student', 'teacher'].includes(role)) classFail(403, 'NOT_ALLOWED');
    const profile = requestProfile(role + '-role', body.profile, ms);
    if (!profile) profileFail(ms);
    return {
      uid: user.uid,
      ownerKey: ownerKey(user),
      accountReview: userReview(user),
      kind: body.kind,
      fromClass: null,
      toClass: null,
      currentRole: role,
      currentClasses: assigned,
      profile,
    };
  }
  const [target, mode] = body.kind.split('-');
  const fromClass = assigned.find(item => item.id === body.fromClassId) || null;
  const toClass = classes.find(item => item.id === body.toClassId) || null;
  if (mode === 'role') {
    if (role !== 'pending') classFail(403, 'NOT_ALLOWED');
  } else {
    if (target !== role) classFail(403, 'NOT_ALLOWED');
    if (
      !toClass ||
      assigned.some(item => item.id === toClass.id) ||
      (mode === 'move' && !fromClass) ||
      (role === 'student' && assigned.length !== (mode === 'move' ? 1 : 0))
    )
      classFail(409, 'STALE_REQUEST');
  }
  const profile =
    mode === 'role' && body.profile ? requestProfile(body.kind, body.profile, ms) : null;
  return {
    uid: user.uid,
    ownerKey: ownerKey(user),
    accountReview: userReview(user),
    kind: body.kind,
    fromClass,
    toClass,
    currentRole: role,
    currentClasses: assigned,
    ...(profile ? { profile } : {}),
  };
}
export function requestView(row, admin = false) {
  const {
    id,
    kind,
    status,
    fromClass,
    toClass,
    currentRole,
    currentClasses,
    createdAt,
    decidedAt,
    reason,
  } = row;
  return {
    id,
    kind,
    status,
    fromClass,
    toClass,
    currentRole,
    currentClasses,
    createdAt,
    decidedAt: decidedAt ?? null,
    reason: reason || '',
    ...(row.profile ? { profile: row.profile } : {}),
    ...(row.kind === 'profile-update' ? { before: row.before ?? null } : {}),
    ...(admin
      ? {
          requester: { uid: row.uid, displayName: row.displayName || '', email: row.email || '' },
          actorUid: row.actorUid || '',
          ...(row.followUps ? { followUps: row.followUps } : {}),
          ...(row.submitCheck ? { submitCheck: row.submitCheck } : {}),
        }
      : {}),
  };
}
const roomView = ({ id, name, year, grade, section }) => ({ id, name, year, grade, section });
const withVersion = room => ({ ...roomView(room), version: room.version ?? 0 });
const pick = (classes, id) =>
  classes.find(item => item.id === id && (item.status ?? 'active') === 'active') ||
  classFail(409, 'CLASS_NOT_FOUND');
// The profile kind of a stored request: a profile-update carries the requester's role.
const profileKindOf = row => (row.kind === 'profile-update' ? row.currentRole + '-role' : row.kind);
const subjectName = name => subjectKey(normalizeSubject(name) || '');

// The roster entry (server-only schoolRoster/{uid}) as requests show it. A student entry written
// before 2026-12-23 has no school year: the school year of its last change stands in for it.
export function rosterProfile(roster, ms = Date.now()) {
  if (!plainObject(roster) || typeof roster.name !== 'string' || !roster.name) return null;
  if (roster.role === 'teacher') return { name: roster.name };
  if (roster.role !== 'student') return null;
  return {
    schoolYear: Number.isInteger(roster.schoolYear)
      ? roster.schoolYear
      : schoolYearOf(Number.isSafeInteger(roster.updatedAt) ? roster.updatedAt : ms),
    entryYear: Number.isInteger(roster.entryYear) ? roster.entryYear : null,
    studentNumber: String(roster.studentNumber || ''),
    grade: Number.isInteger(roster.grade) ? roster.grade : null,
    section: Number.isInteger(roster.section) ? roster.section : null,
    number: Number.isInteger(roster.number) ? roster.number : null,
    name: roster.name,
  };
}
// The entry that still describes the account this school year. A student's grade and class change
// every March, so a student entry of an earlier school year is never shown or confirmed as current.
export function currentRoster(roster, role, ms = Date.now()) {
  const profile = rosterProfile(roster, ms);
  if (!profile || roster.role !== role) return null;
  return role === 'student' && profile.schoolYear !== schoolYearOf(ms) ? null : profile;
}
// What the server writes to schoolRoster/{uid}. An entry year an administrator set (repeaters,
// transfers) is never replaced by one derived from the grade.
export function rosterEntry({ uid, role, profile, current, actorUid, source, ms = Date.now() }) {
  const entry = {
    uid,
    role,
    name: profile.name,
    schoolYear: Number.isInteger(profile.schoolYear) ? profile.schoolYear : schoolYearOf(ms),
    source,
    updatedAt: ms,
    updatedBy: actorUid,
  };
  if (role !== 'student') return entry;
  let entryYear = profile.entryYear,
    entryYearSource = profile.entryYearEdited ? 'admin' : 'derived';
  if (
    entryYearSource === 'derived' &&
    current?.role === 'student' &&
    current.entryYearSource === 'admin' &&
    Number.isInteger(current.entryYear)
  ) {
    entryYear = current.entryYear;
    entryYearSource = 'admin';
  }
  return {
    ...entry,
    entryYear,
    entryYearSource,
    studentNumber: profile.studentNumber,
    grade: profile.grade,
    section: profile.section,
    number: profile.number,
  };
}
const ROSTER_FIELDS = {
  student: ['name', 'studentNumber', 'grade', 'section', 'number', 'entryYear'],
  teacher: ['name'],
};
export const rosterChanges = (role, before, after) =>
  ROSTER_FIELDS[role]
    .filter(field => (before?.[field] ?? null) !== (after[field] ?? null))
    .map(field => ({ field, before: before?.[field] ?? null, after: after[field] ?? null }));

// The roster match of a student profile (가입·승인 개편 v2, 2단계). Null when this server has no
// roster (a test without one); the Firebase dependencies always have it. holders and rivals are
// read for an administrator only: a student is never told about other accounts.
async function rosterMatch(deps, profile, { uid = '', requestId = '' } = {}) {
  if (!deps.rosterLookup) return null;
  const [{ set, entries }, holders, rivals] = await Promise.all([
    deps.rosterLookup(profile.schoolYear, profile.grade),
    deps.rosterHolders
      ? deps.rosterHolders(profile.schoolYear, [profile.studentNumber])
      : new Map(),
    deps.rosterRivals ? deps.rosterRivals(profile.schoolYear, profile.studentNumber, requestId) : 0,
  ]);
  return {
    ...matchRoster({
      profile,
      set,
      entries,
      holders: holders.get(profile.studentNumber) || [],
      rivals,
      uid,
    }),
    version: rosterStamp(set),
  };
}
// What an administrator sees of a match: never sent to a student.
export const rosterView = match =>
  match && {
    status: match.status,
    ambiguous: match.ambiguous,
    version: match.version,
    candidates: match.candidates,
  };
// The roster check of an approval. A roster that changed since the administrator saw it, a student
// number another account holds, or an unchecked mismatch is refused with the current match, so the
// administrator's screen can show it (createClassRequestsHandler sends it to administrators only).
function rosterGate(match, extras) {
  const fail = code => {
    throw Object.assign(new ClassManagementError(409, code), { roster: rosterView(match) });
  };
  if (extras.rosterVersion !== undefined && extras.rosterVersion !== match.version)
    fail('ROSTER_CHANGED');
  if (blocked(match)) fail('ROSTER_TAKEN');
  if (needsCheck(match) && extras.rosterConfirmed !== true) fail('ROSTER_CHECK_REQUIRED');
}
// A student's own signup (가입·승인 개편 v2, 2단계). The server matches it when the student presses
// 승인 요청, at most ROSTER_CHECK_LIMIT times an hour per account (counted in a transaction, so
// refreshes and parallel requests count too). A mismatch creates nothing and answers only
// ROSTER_UNCONFIRMED: never which field, never another class, never roster data. Over the limit,
// or with 그대로 승인 요청, the signup is taken for the administrator to check. A grade without a
// roster is taken without a word to the student; the administrator sees it.
export const ROSTER_CHECK_LIMIT = 5;
async function selfCheck(deps, actor, profile, asIs, ms) {
  if (asIs) return 'as-is';
  if (!(await deps.countRosterCheck(actor.identity.uid, ms))) return 'limit';
  const { set, entries } = await deps.rosterLookup(profile.schoolYear, profile.grade);
  if (!hasRoster(set)) return 'no-roster';
  if (!selfAccepted(matchRoster({ profile, set, entries }))) classFail(409, 'ROSTER_UNCONFIRMED');
  return 'match';
}

// A self-reported class is connected only to an active class of this school year (or one without
// a year) with the same grade and class code. Exactly one such class of this school year is
// matched by the table; anything else needs the administrator to confirm that very class.
function connect(classes, room, slot, confirmed, ms) {
  const found = findClass(classes, slot, ms);
  if (found.status === 'matched') {
    if (found.classId !== room.id) classFail(409, 'CLASS_MISMATCH');
    return 'matched';
  }
  if (found.status === 'no-table') classFail(409, 'CLASS_MISMATCH');
  if (confirmed !== true)
    throw Object.assign(new ClassManagementError(409, 'CLASS_MISMATCH'), { unconfirmed: true });
  if (!classFits(room, slot) || (room.year && room.year !== schoolYearOf(ms)))
    classFail(409, 'CLASS_MISMATCH');
  return 'confirmed';
}
// What an approval of a signup will also do after the role is granted.
async function rolePlan(deps, row, extras, ms) {
  const role = row.kind.split('-')[0];
  const profile = extras.profile
    ? requestProfile(row.kind, extras.profile, ms, { admin: true })
    : null;
  if (extras.profile && !profile) profileFail(ms);
  // A self-reported request is approved only with the administrator's reviewed v2 profile.
  if (row.profile && !profile) refresh();
  if (!profile) {
    // A stage 4 request without a self-report: any active class, no subject duty (as before).
    if (extras.subjects || extras.classConfirmed || extras.rosterVersion !== undefined) invalid();
    const classes = extras.classId ? await deps.classList() : [];
    return {
      role,
      classroom: extras.classId ? withVersion(pick(classes, extras.classId)) : null,
      subjects: null,
      profile: null,
    };
  }
  const classes = await deps.classList();
  if (role === 'student') {
    if (extras.subjects) invalid();
    if (!extras.classId) classFail(409, 'CLASS_REQUIRED');
    const classroom = pick(classes, extras.classId);
    const connection = connect(classes, classroom, profile, extras.classConfirmed, ms);
    // The latest roster and the final student number, every preview and approval.
    const match = await rosterMatch(deps, profile, { uid: row.uid, requestId: row.id });
    if (match) rosterGate(match, extras);
    return {
      role,
      classroom: withVersion(classroom),
      connection,
      subjects: null,
      profile,
      ...(match
        ? { roster: { ...rosterView(match), confirmed: extras.rosterConfirmed === true } }
        : {}),
    };
  }
  if (extras.rosterVersion !== undefined) invalid();
  let classroom = null,
    connection = '',
    homeroomTaken = 0;
  if (profile.homeroom) {
    if (!extras.classId) classFail(409, 'CLASS_REQUIRED');
    classroom = pick(classes, extras.classId);
    connection = connect(classes, classroom, profile.homeroom, extras.classConfirmed, ms);
    // Another active teacher of that class is only a warning: never replaced automatically.
    homeroomTaken = deps.homeroomTeachers ? await deps.homeroomTeachers(classroom.id, row.uid) : 0;
  } else if (extras.classId || extras.classConfirmed) classFail(409, 'CLASS_MISMATCH');
  // One choice per subject of the profile, by name. A subject left without classes is dropped.
  const wanted =
    extras.subjects ?? profile.subjects.map(item => ({ name: item.name, classIds: [] }));
  const names = list => list.map(item => subjectName(item.name)).sort();
  if (classHash(names(wanted)) !== classHash(names(profile.subjects))) invalid();
  const year = schoolYearOf(ms);
  const subjects = profile.subjects
    .map(subject => {
      const choice = wanted.find(item => subjectName(item.name) === subjectName(subject.name));
      const rooms = choice.classIds.map(id => pick(classes, id));
      if (rooms.some(item => item.year && item.year !== year)) classFail(409, 'CLASS_MISMATCH');
      return { name: subject.name, classes: rooms.map(roomView) };
    })
    .filter(item => item.classes.length);
  return {
    role,
    classroom: classroom && withVersion(classroom),
    connection,
    homeroomTaken,
    subjects: subjects.length ? subjects : null,
    profile,
  };
}
// A correction of an approved account's school details. Only the roster changes: never the role,
// a class membership or a teacher duty (those stay on the class and duty pages).
async function updatePlan(deps, row, user, extras, ms) {
  if (!extras?.profile) refresh();
  if (
    ['classId', 'classConfirmed', 'subjects', 'rosterVersion', 'rosterConfirmed'].some(
      key => extras[key] !== undefined,
    )
  )
    invalid();
  const role = row.currentRole;
  const profile = requestProfile(role + '-role', extras.profile, ms, { admin: true });
  if (!profile) profileFail(ms);
  const [state, context] = await Promise.all([
    deps.profileState(row.uid),
    role === 'student' ? deps.context(user) : { assigned: [] },
  ]);
  const roster = state.roster?.role === role ? state.roster : null;
  const after = rosterEntry({ uid: row.uid, role, profile, current: roster, source: '', ms });
  let notApplied;
  if (role === 'student') {
    // Moving a student to another class is a class change (단계 3C), never a profile update.
    if (context.assigned.length && !context.assigned.some(room => classFits(room, profile)))
      classFail(409, 'CLASS_MOVE_LATER');
    // One student number, one account: the account's own number is never a conflict.
    if (deps.rosterHolders) {
      const holders = await deps.rosterHolders(profile.schoolYear, [profile.studentNumber]);
      if ((holders.get(profile.studentNumber) || []).some(uid => uid !== row.uid))
        classFail(409, 'ROSTER_TAKEN');
    }
    notApplied = context.assigned.length ? [] : ['class'];
  } else
    notApplied = [
      ...(profile.homeroom ? ['homeroom'] : []),
      ...(profile.subjects.length ? ['subjects'] : []),
    ];
  return {
    kind: 'profile-update',
    role,
    profile,
    changes: rosterChanges(role, rosterProfile(roster, ms), after),
    notApplied,
    roster: classHash(state.roster ?? null),
    classes: context.assigned.map(item => item.id),
  };
}
const planView = plan => {
  if (!plan) return plan;
  if (plan.kind === 'profile-update')
    return {
      role: plan.role,
      profile: plan.profile,
      changes: plan.changes,
      notApplied: plan.notApplied,
    };
  return {
    role: plan.role,
    classroom: plan.classroom && roomView(plan.classroom),
    subjects: plan.subjects,
    profile: plan.profile,
    ...(plan.connection ? { connection: plan.connection } : {}),
    ...(plan.role === 'teacher' && plan.classroom ? { homeroomTaken: plan.homeroomTaken } : {}),
    ...(plan.roster ? { roster: plan.roster } : {}),
  };
};
const outcome = async work => {
  try {
    await work();
    return 'done';
  } catch (error) {
    return 'failed:' + (/^[A-Z_]{2,40}$/.test(error?.code || '') ? error.code : 'UNAVAILABLE');
  }
};
// Runs after the role grant was confirmed. A failure here never undoes the grant; it is reported
// per step so the administrator can finish it on the class or duty page.
async function followUps(deps, actor, row, plan, token) {
  const result = {};
  if (plan.profile)
    result.roster = await outcome(() =>
      deps.saveRoster(row.uid, plan.role, plan.profile, actor.identity, { requestId: row.id }),
    );
  if (plan.classroom)
    result.classroom = await outcome(async () => {
      const change = validateClassChange({
        kind: 'membership',
        mode: 'assign',
        role: plan.role,
        uids: [row.uid],
        classId: plan.classroom.id,
        version: plan.classroom.version,
      });
      const { review } = await deps.classes.preview(
        { change, reason: 'class-setup' },
        actor.identity,
      );
      const requestId = randomUUID();
      const applied = await deps.classes.apply(
        { change, reason: 'class-setup', review, requestId },
        actor.identity,
        token,
      );
      if (applied?.operation?.status !== 'completed' || applied.operation.id !== requestId)
        classFail(503, 'VERIFY_REQUIRED');
    });
  if (plan.subjects)
    result.subjects = await outcome(() =>
      deps.addSubjects(
        row.uid,
        plan.subjects.map(item => ({
          subject: item.name,
          classIds: item.classes.map(room => room.id),
        })),
        actor.identity,
      ),
    );
  return result;
}
const paperSummary = (entry, ms) =>
  entry
    ? {
        current: entry.schoolYear === schoolYearOf(ms),
        receivedOn: entry.receivedOn,
        items: entry.items,
      }
    : null;
async function prepare(deps, actor, row, extras, ms) {
  const user = await deps.approval.getUser(row.uid);
  if (user.disabled || userReview(user) !== row.accountReview || ownerKey(user) !== row.ownerKey)
    classFail(409, 'STALE_REQUEST');
  const [role, mode] = row.kind.split('-');
  let underlying, apply, plan;
  if (row.kind === 'profile-update') {
    if ((isPendingUser(user) ? 'pending' : user.customClaims?.role) !== row.currentRole)
      classFail(409, 'STALE_REQUEST');
    plan = await updatePlan(deps, row, user, extras, ms);
    underlying = userReview(user);
    apply = async () => {
      await deps.applyProfileUpdate(row, plan, actor.identity);
      return true;
    };
  } else if (mode === 'role') {
    if (extras || row.profile) plan = await rolePlan(deps, row, extras || {}, ms);
    if (!isPendingUser(user) || (await deps.approval.readApproval(row.uid)))
      classFail(409, 'STALE_REQUEST');
    underlying = userReview(user);
    apply = async () => {
      // One student number, one account: the number is held before the role is granted, so of two
      // approvals at once exactly one goes on. It is let go only after a refusal that wrote
      // nothing; after an unclear result it stays with this account.
      const claim =
        plan?.role === 'student' && plan.profile && deps.claimNumber
          ? await deps.claimNumber(
              { uid: row.uid, requestId: row.id, profile: plan.profile },
              actor.identity,
            )
          : null;
      let result;
      try {
        result = await approvePendingUser(deps.approval, actor.identity, {
          uid: row.uid,
          confirmedUid: row.uid,
          email: user.email,
          role,
          review: underlying,
        });
      } catch (error) {
        if (
          claim?.created &&
          error instanceof ApprovalError &&
          error.status < 500 &&
          error.reserved === false
        )
          await deps
            .releaseClaim({ uid: row.uid, requestId: row.id, profile: plan.profile })
            .catch(() => {});
        throw error;
      }
      return result.verified && result.approved && result.uid === row.uid && result.role === role;
    };
  } else {
    if (extras) invalid();
    const context = await deps.context(user);
    const proposal = proposedRequest(
      user,
      { kind: row.kind, fromClassId: row.fromClass?.id, toClassId: row.toClass?.id },
      context,
      ms,
    );
    for (const key of ['currentRole', 'currentClasses', 'fromClass', 'toClass']) {
      if (classHash(proposal[key]) !== classHash(row[key])) classFail(409, 'STALE_REQUEST');
    }
    const change = validateClassChange({
      kind: 'membership',
      mode,
      role,
      uids: [row.uid],
      classId: row.toClass.id,
      version: context.versions.get(row.toClass.id),
      ...(row.fromClass ? { fromClassId: row.fromClass.id } : {}),
    });
    const reason =
      mode === 'assign' ? 'class-setup' : role === 'student' ? 'student-transfer' : 'staff-change';
    const result = await deps.classes.preview({ change, reason }, actor.identity);
    underlying = result.review;
    apply = async (token, requestId) => {
      const result = await deps.classes.apply(
        { change, reason, review: underlying, requestId },
        actor.identity,
        token,
      );
      return result.operation?.status === 'completed' && result.operation.id === requestId;
    };
  }
  return {
    review: classHash([
      actor.identity.uid,
      row.id,
      row.kind,
      row.accountReview,
      underlying,
      ...(plan ? [plan] : []),
    ]),
    apply,
    plan: plan || null,
  };
}
async function bulkPreview(deps, actor, items, ms) {
  const result = [];
  for (const item of items) {
    try {
      const row = await deps.find(actor, item.id);
      if (row.kind !== 'student-role') classFail(409, 'BULK_STUDENTS_ONLY');
      if (row.uid === actor.identity.uid) classFail(403, 'NOT_ALLOWED');
      if (row.status !== 'pending') classFail(409, 'REQUEST_CLOSED');
      const prepared = await prepare(deps, actor, row, extrasOf(item), ms);
      result.push({ id: item.id, review: prepared.review, plan: planView(prepared.plan) });
    } catch (error) {
      if (!(error instanceof ClassManagementError || error instanceof ApprovalError)) throw error;
      // A student whose class the table did not match alone waits for a confirmed class; one the
      // roster did not confirm waits for the administrator's check (with the current match).
      result.push({
        id: item.id,
        code: error.unconfirmed ? 'CLASS_REQUIRED' : error.code,
        ...(error.roster ? { roster: error.roster } : {}),
      });
    }
  }
  return { items: result };
}
// The school details check of an approved student or teacher (가입·승인 개편 v2, 1단계): once a
// school year, they confirm their roster entry or send a profile-update. Administrators and
// accounts waiting for approval have no such check.
async function profileAction(deps, actor, action, ms) {
  if (!['student', 'teacher'].includes(actor.role)) classFail(403, 'NOT_ALLOWED');
  const year = schoolYearOf(ms);
  const [state, rows] = await Promise.all([
    deps.profileState(actor.identity.uid),
    deps.rows(actor),
  ]);
  const open = rows.find(row => row.kind === 'profile-update' && OPEN.includes(row.status));
  if (action === 'profile-confirm') {
    if (open) classFail(409, 'REQUEST_PENDING');
    await deps.confirmProfile(actor, year, ms);
    return { ok: true };
  }
  const current = currentRoster(state.roster, actor.role, ms);
  const context = current ? await deps.context(actor.user) : null;
  return {
    schoolYear: year,
    hasTable: hasSchoolClassTable(year),
    confirmed: state.check?.schoolYear === year && state.check?.state === 'confirmed',
    current: current ? { role: actor.role, profile: current, classes: context.assigned } : null,
    pending: open ? requestView(open) : null,
  };
}
// The roster match of every waiting student signup, for the administrator's list: one roster read
// per grade, one holder read for all student numbers, rivals counted from the open requests.
async function listMatches(deps, rows, open, ms) {
  const result = new Map();
  if (!deps.rosterLookup) return result;
  const year = schoolYearOf(ms);
  const students = open
    .filter(row => row.kind === 'student-role' && row.profile?.studentNumber)
    .map(row => ({ row, profile: { ...row.profile, schoolYear: year } }));
  if (!students.length) return result;
  const grades = new Map();
  for (const { profile } of students)
    if (!grades.has(profile.grade))
      grades.set(profile.grade, deps.rosterLookup(year, profile.grade));
  const holders = deps.rosterHolders
    ? await deps.rosterHolders(year, [...new Set(students.map(item => item.profile.studentNumber))])
    : new Map();
  const waiting = rows.filter(
    row => row.kind === 'student-role' && OPEN.includes(row.status) && row.profile,
  );
  for (const { row, profile } of students) {
    const { set, entries } = await grades.get(profile.grade);
    const rivals = waiting.filter(
      other => other.id !== row.id && other.profile.studentNumber === profile.studentNumber,
    ).length;
    const match = matchRoster({
      profile,
      set,
      entries,
      holders: holders.get(profile.studentNumber) || [],
      rivals,
      uid: row.uid,
    });
    result.set(row.id, rosterView({ ...match, version: rosterStamp(set) }));
  }
  return result;
}
export async function handleRequest(deps, actor, body, token) {
  const ms = deps.now ? deps.now() : Date.now();
  const admin = actor.role === 'admin';
  if (['list', 'preview', 'approve', 'reject', 'bulk-preview'].includes(body.action) !== admin)
    classFail(403, 'NOT_ALLOWED');
  if (body.action === 'profile-status' || body.action === 'profile-confirm')
    return profileAction(deps, actor, body.action, ms);
  if (body.action === 'mine' || body.action === 'list') {
    const [rows, context, classes] = await Promise.all([
      deps.rows(actor),
      admin ? null : deps.context(actor.user),
      admin && deps.classList ? deps.classList() : null,
    ]);
    const open = rows.filter(row => row.profile && row.status === 'pending');
    const paper =
      admin && deps.paperStatus && open.length
        ? await deps.paperStatus(open.map(row => row.uid))
        : new Map();
    // A roster that cannot be read leaves the list usable without matches; every preview and
    // approval still matches against the roster and refuses what it cannot check.
    const matches = admin
      ? await listMatches(deps, rows, open, ms).catch(() => new Map())
      : new Map();
    return {
      role: actor.role,
      classes: admin
        ? (classes || []).filter(item => (item.status ?? 'active') === 'active').map(roomView)
        : context?.classes || [],
      assigned: context?.assigned || [],
      requests: rows.map(row => {
        const view = requestView(row, admin);
        if (admin && open.includes(row)) {
          view.suggestion = suggestPlacement(profileKindOf(row), row.profile, classes || [], ms);
          view.paperConsent = paperSummary(paper.get(row.uid), ms);
          if (matches.has(row.id)) view.rosterMatch = matches.get(row.id);
        }
        return view;
      }),
    };
  }
  if (body.action === 'bulk-preview') return bulkPreview(deps, actor, body.items, ms);
  if (body.action === 'submit') {
    const proposal = proposedRequest(actor.user, body, await deps.context(actor.user), ms);
    if (proposal.kind === 'profile-update') {
      // What the roster said when the correction was asked for, for the administrator.
      const { roster } = await deps.profileState(actor.identity.uid);
      proposal.before = roster?.role === proposal.currentRole ? rosterProfile(roster, ms) : null;
    }
    if (proposal.kind === 'student-role' && proposal.profile && deps.rosterLookup)
      proposal.submitCheck = await selfCheck(deps, actor, proposal.profile, body.asIs === true, ms);
    await deps.submit(actor, proposal);
    return { ok: true };
  }
  const row = await deps.find(actor, body.id);
  if (admin && row.uid === actor.identity.uid) classFail(403, 'NOT_ALLOWED');
  if (row.status !== 'pending') classFail(409, 'REQUEST_CLOSED');
  if (body.action === 'cancel' || body.action === 'reject') {
    await deps.transition(
      actor,
      row,
      body.action === 'cancel' ? 'cancelled' : 'rejected',
      body.reason?.trim() || '',
    );
    return { ok: true };
  }
  const plan = await prepare(deps, actor, row, extrasOf(body), ms);
  if (body.action === 'preview')
    return {
      request: requestView(row, true),
      review: plan.review,
      ...(plan.plan ? { plan: planView(plan.plan) } : {}),
    };
  if (body.review !== plan.review) classFail(409, 'STALE_REQUEST');
  // A cancellation, rejection or second approval must lose the same transactional reservation.
  const operationId = await deps.transition(actor, row, 'processing', body.reason.trim());
  let confirmed = false;
  try {
    confirmed = await plan.apply(token, operationId);
  } catch (error) {
    // A refusal that wrote nothing returns the request to pending, so it can be retried,
    // rejected or cancelled. A role refusal counts only before its reservation existed.
    if (
      (error instanceof ClassManagementError && error.status < 500) ||
      (error instanceof ApprovalError && error.status < 500 && error.reserved === false)
    ) {
      await deps.transition(actor, row, 'pending', '', operationId);
      throw error;
    }
    // An Auth write or a Firestore commit may already have succeeded. Never replay it.
  }
  await deps.transition(
    actor,
    row,
    confirmed ? 'approved' : 'needs-verification',
    body.reason.trim(),
    operationId,
  );
  if (!confirmed) classFail(503, 'VERIFY_REQUIRED');
  const done =
    plan.plan && row.kind !== 'profile-update'
      ? await followUps(deps, actor, row, plan.plan, token)
      : null;
  try {
    await deps.afterApproval?.(row, done, actor.identity);
  } catch {
    // The decision is already stored on the request; the history entry is best effort.
  }
  return { ok: true, ...(done ? { followUps: done } : {}) };
}
export function createClassRequestsHandler(deps) {
  return async request => {
    let admin = false;
    try {
      if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        classFail(403, 'NOT_ALLOWED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) classFail(401, 'AUTH_REQUIRED');
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        invalid();
      const body = requestInput(await bodyJson(request));
      const actor = await deps.authorize(token);
      admin = actor.role === 'admin';
      const result = await handleRequest(deps, actor, body, token);
      await deps.authorize(token);
      return reply(200, result);
    } catch (error) {
      if (error instanceof ClassManagementError || error instanceof ApprovalError)
        return reply(error.status, {
          code: error.code,
          // The current roster match of a refused approval: administrators only.
          ...(admin && error.roster ? { roster: error.roster } : {}),
        });
      if (error?.status === 401 || error?.status === 403)
        return reply(error.status, { code: 'AUTH_REQUIRED' });
      return reply(503, { code: 'REQUESTS_UNAVAILABLE' });
    }
  };
}
