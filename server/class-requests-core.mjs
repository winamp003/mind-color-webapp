import {
  ApprovalError,
  bodyJson,
  reply,
  isPendingUser,
  userReview,
  approvePendingUser,
  verifyPendingApproval,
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
  NAME_MAX,
  SCHOOL_GRADES,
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

// ── The administrator's paged request list (가입·승인 개편 v2, 3A) ──────────────────────────────
// A list with a tab reads every request of that tab, then adds what the screen shows, filters,
// sorts and only then cuts a page: a student after the 250th is never lost. {action:'list'}
// without a tab stays exactly as before for administrator tabs opened before this change.
export const LIST_TABS = Object.freeze({
  pending: Object.freeze(['pending', 'processing', 'needs-verification']),
  approved: Object.freeze(['approved']),
  closed: Object.freeze(['cancelled', 'rejected']),
});
export const LIST_SIZES = Object.freeze([10, 30, 50, 70, 100]);
// Requests of one tab and accounts read for one list; more is refused, never cut short.
export const LIST_MAX = 5000;
export const ACCOUNT_MAX = 10000;
const LIST_SORTS = ['class', 'newest', 'oldest'];
const LIST_KINDS = {
  student: ['student-role'],
  teacher: ['teacher-role'],
  class: ['student-assign', 'student-move', 'teacher-assign', 'teacher-move'],
  profile: ['profile-update'],
  account: ['account'],
};
const ROSTER_FILTERS = {
  match: match => match.status === 'match' && !match.ambiguous,
  'needs-check': match => needsCheck(match) && !blocked(match),
  'no-roster': match => match.status === 'no-roster',
  taken: match => blocked(match),
};
const QUERY_MAX = 60;
const SECTION_MAX = 20;
// A cursor is only ever one this server wrote; the bound leaves room for long ids and names.
const CURSOR_MAX = 2048;
const CURSOR_PART_MAX = 400;
// The sort key after its sort name: [grade, section, number, name, createdAt, id] or [time, id].
const KEY_TYPES = {
  class: ['number', 'number', 'number', 'string', 'number', 'string'],
  newest: ['number', 'string'],
  oldest: ['number', 'string'],
};
const control = /[\u0000-\u001f\u007f]/;
function readCursor(value, sort) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > CURSOR_MAX ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    return null;
  let key;
  try {
    key = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const types = Object.hasOwn(KEY_TYPES, sort) ? KEY_TYPES[sort] : null;
  if (!types || !Array.isArray(key) || key.length !== types.length + 1 || key[0] !== sort)
    return null;
  const rest = key.slice(1);
  return rest.every((part, index) =>
    types[index] === 'number'
      ? Number.isFinite(part)
      : typeof part === 'string' && part.length <= CURSOR_PART_MAX,
  )
    ? rest
    : null;
}
const writeCursor = (sort, key) =>
  Buffer.from(JSON.stringify([sort, ...key]), 'utf8').toString('base64url');
function listFields(body) {
  if (!Object.hasOwn(LIST_TABS, body.tab) || !LIST_SIZES.includes(body.size)) invalid();
  const keys = ['tab', 'size'];
  const optional = (key, valid) => {
    if (!Object.hasOwn(body, key)) return;
    if (!valid(body[key])) invalid();
    keys.push(key);
  };
  optional('sort', value => LIST_SORTS.includes(value));
  optional('grade', value => SCHOOL_GRADES.includes(value));
  // A class code means nothing without its grade.
  optional(
    'section',
    value =>
      Number.isInteger(value) && value >= 1 && value <= SECTION_MAX && Object.hasOwn(body, 'grade'),
  );
  optional('roster', value => Object.hasOwn(ROSTER_FILTERS, value));
  optional('kind', value => Object.hasOwn(LIST_KINDS, value));
  optional(
    'query',
    value =>
      typeof value === 'string' &&
      !control.test(value) &&
      value.trim().length >= 1 &&
      value.trim().length <= QUERY_MAX,
  );
  optional('after', value => readCursor(value, body.sort ?? 'class') !== null);
  // 처리할 것이 남은 것만 (3B): read from the request documents (jobState, status) only.
  optional('state', value => value === 'attention');
  return keys;
}
// What still needs an administrator: on the waiting tab an approval without a known result, on
// the approved tab a job with unfinished, unclear or still running steps. Nothing on the closed tab.
function needsAttention(tab, row) {
  if (tab === 'pending') return ['needs-verification', 'processing'].includes(row.status);
  if (tab === 'approved') return ['partial', 'verify', 'running'].includes(row.jobState);
  return false;
}
// One administrator's current bulk approval holds at most this many requests (approvalRuns).
export const RUN_MAX = 100;
const runIdPattern = /^[0-9a-f-]{36}$/i;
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
      // The bulk approval this approval belongs to (3B). An older tab sends none.
      if (Object.hasOwn(body, 'runId')) {
        if (typeof body.runId !== 'string' || !runIdPattern.test(body.runId)) invalid();
        fields.push('runId');
      }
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
  } else if (action === 'list') {
    // Without a tab: the old list, which takes no other key.
    if (Object.hasOwn(body, 'tab')) fields.push(...listFields(body));
  } else if (['verify', 'retry-preview', 'retry'].includes(action)) {
    // The result check and the redo of what an approval left unfinished (3B).
    if (typeof id !== 'string' || !uuidPattern.test(id)) invalid();
    fields.push('id');
    if (action === 'retry') {
      if (typeof review !== 'string' || !/^[a-f0-9]{64}$/.test(review)) invalid();
      fields.push('review');
    }
  } else if (action === 'run-start') {
    // The requests of a new bulk approval; ones that no longer exist are reported by run-status.
    const list = body.ids;
    if (
      !Array.isArray(list) ||
      !list.length ||
      list.length > RUN_MAX ||
      list.some(value => typeof value !== 'string' || !uuidPattern.test(value)) ||
      new Set(list).size !== list.length
    )
      invalid();
    fields.push('ids');
  } else if (
    !['mine', 'profile-status', 'profile-confirm', 'run-status', 'run-close'].includes(action)
  )
    invalid();
  if (Object.keys(body).some(key => !fields.includes(key))) invalid();
  return body;
}
export const ownerKey = user => classHash([user.uid, user.metadata.creationTime]);
// What the paged list reads of an Auth account (listUsers): never claims, tokens or providers.
export const listAccount = user => ({
  uid: user.uid,
  email: String(user.email || ''),
  displayName: String(user.displayName || ''),
  disabled: user.disabled === true,
  role: ['student', 'teacher', 'admin'].includes(user.customClaims?.role)
    ? user.customClaims.role
    : '',
  ownerKey: ownerKey(user),
});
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
// ── Approval jobs (가입·승인 개편 v2, 3B) ─────────────────────────────────────────────────────────
// Every approval attempt has a job (server-only approvalJobs/{operationId}), created in the same
// transaction that reserves the request. It names the steps this approval needs and the outcome of
// each, so a student whose role was granted but whose class assignment failed is shown as such and
// only that step is done again. The request's approval history (staffChanges, followUps) stays.
// A step is 'pending' (not run yet), 'done', 'skip' (not needed), 'failed:CODE' (refused before
// anything was written: may simply run again) or 'unknown:CODE' (no answer: the real state is read
// before anything runs again). Only the steps an approval needs are keys of `steps`.
export const JOB_STEPS = Object.freeze(['role', 'roster', 'classroom', 'subjects']);
const FOLLOW_STEPS = ['roster', 'classroom', 'subjects'];
// A job still running after this long has lost its process: it is shown as needing a check.
export const JOB_STALE_MS = 60000;
const STEP_CODE = /^[A-Z_]{2,40}$/;
const codeOf = value => (STEP_CODE.test(value?.code || '') ? value.code : '');
const timeOf = value => (Number.isFinite(value) ? value : 0);
const settled = value => value === 'done' || value === 'skip';
export function jobState(steps = {}) {
  const values = Object.values(steps).map(String);
  if (values.some(value => value.startsWith('unknown:'))) return 'verify';
  if (values.some(value => value === 'pending' || value.startsWith('failed:'))) return 'partial';
  return 'complete';
}
// A running job whose last write is older than JOB_STALE_MS counts as needing a check.
export function effectiveState(job, ms = Date.now()) {
  if (job?.state === 'running' && ms - timeOf(job.updatedAt ?? job.createdAt) > JOB_STALE_MS)
    return 'verify';
  return job?.state || 'verify';
}
// What a redo checked the job against: steps and step ids, never the timestamps.
export const jobStamp = job => classHash({ steps: job?.steps || {}, stepIds: job?.stepIds || {} });
// Only a role approval has steps after its main step; a redo needs the request approved too.
export const retryableJob = (job, ms = Date.now()) =>
  job?.main === 'role' && ['partial', 'verify'].includes(effectiveState(job, ms));
// The mark of a redo in progress; one older than JOB_STALE_MS lost its process.
export const retryHeld = (job, ms = Date.now()) =>
  Boolean(job?.attempt) && Number.isFinite(job.attemptAt) && ms - job.attemptAt < JOB_STALE_MS;
// What the administrator's screens see of a job: never the uid, the profile or the plan.
export const jobView = (job, ms = Date.now()) => ({
  id: job.id,
  state: effectiveState(job, ms),
  main: job.main,
  steps: { ...(job.steps || {}) },
  ...(job.code ? { code: job.code } : {}),
});
// The followUps field older administrator tabs read: 'done' or 'failed:CODE' per step.
function legacyFollowUps(steps) {
  const result = {};
  for (const name of FOLLOW_STEPS) {
    const value = steps?.[name];
    if (!value) continue;
    result[name] = settled(value)
      ? 'done'
      : value.startsWith('failed:')
        ? value
        : value.startsWith('unknown:')
          ? 'failed:' + value.slice('unknown:'.length)
          : 'failed:NOT_RUN';
  }
  return result;
}
const mainStep = kind =>
  kind === 'profile-update' ? 'roster' : String(kind).endsWith('-role') ? 'role' : 'classroom';
// A refusal raised before anything was written (the approval rule since 2026-12-23).
const refusedBeforeWrite = error =>
  (error instanceof ClassManagementError && error.status < 500) ||
  (error instanceof ApprovalError && error.status < 500 && error.reserved === false);
// A step's outcome. A 4xx with a code is a refusal that wrote nothing (every step runs in one
// transaction or a class operation that records its refusal); anything else may have been applied.
async function stepOutcome(work) {
  try {
    await work();
    return 'done';
  } catch (error) {
    const code = codeOf(error);
    if (code && Number.isInteger(error?.status) && error.status >= 400 && error.status < 500)
      return 'failed:' + code;
    return 'unknown:' + (code || 'UNAVAILABLE');
  }
}
// One step's record. A write that fails leaves the stored step as it was; the next check finds the
// real state through the class operation, history or roster check ids.
async function recordStep(deps, jobId, patch) {
  if (!deps.recordJob) return true;
  try {
    await deps.recordJob(jobId, patch);
    return true;
  } catch {
    return false;
  }
}
const subjectAdditions = plan =>
  (plan.subjects || []).map(item => ({ subject: item.name, classIds: [...item.classIds] }));
// What an approval will do and with which ids, written before anything runs.
function newJob({ actor, row, prepared, runId, ms }) {
  const main = mainStep(row.kind);
  const plan = prepared.plan;
  const role = row.kind === 'profile-update' ? row.currentRole : row.kind.split('-')[0];
  const steps = { [main]: 'pending' };
  const stepIds = { classroom: null, subjects: null };
  let saved = { role, classroom: null, subjects: null, profile: null };
  if (main === 'role') {
    saved = {
      role,
      classroom: plan?.classroom ? withVersion(plan.classroom) : null,
      subjects: plan?.subjects
        ? plan.subjects.map(item => ({
            name: item.name,
            classIds: item.classes.map(room => room.id),
          }))
        : null,
      profile: plan?.profile ?? null,
    };
    if (saved.profile) steps.roster = 'pending';
    if (saved.classroom) {
      steps.classroom = 'pending';
      stepIds.classroom = randomUUID();
    }
    if (saved.subjects) {
      steps.subjects = 'pending';
      stepIds.subjects = randomUUID();
    }
  } else if (main === 'classroom')
    saved.classroom = row.toClass ? { ...roomView(row.toClass), version: null } : null;
  else saved.profile = plan.profile;
  return {
    requestId: row.id,
    uid: row.uid,
    ownerKey: row.ownerKey,
    kind: row.kind,
    actorUid: actor.identity.uid,
    runId: runId ?? null,
    review: prepared.review,
    main,
    plan: saved,
    rosterBefore: main === 'roster' ? plan.roster : null,
    steps,
    stepIds,
    state: 'running',
    code: null,
    attempt: null,
    attemptAt: null,
    createdAt: ms,
    updatedAt: ms,
  };
}
// The answer of a class operation this server asked for.
function classResult(operation, requestId) {
  if (operation?.id === requestId && operation.status === 'completed') return;
  if (operation?.id === requestId && operation.status === 'rejected')
    classFail(409, codeOf(operation) || 'CLASS_CHANGED');
  classFail(503, 'VERIFY_REQUIRED');
}
// Assigns the approved account to its class through the class server, under a class operation id
// the job holds (so a second run finds the first one instead of assigning twice).
async function assignClass(deps, actor, uid, plan, { requestId, version, review }, token) {
  const change = validateClassChange({
    kind: 'membership',
    mode: 'assign',
    role: plan.role,
    uids: [uid],
    classId: plan.classroom.id,
    version,
  });
  const reviewed =
    review ??
    (await deps.classes.preview({ change, reason: 'class-setup' }, actor.identity)).review;
  const applied = await deps.classes.apply(
    { change, reason: 'class-setup', review: reviewed, requestId },
    actor.identity,
    token,
  );
  classResult(applied?.operation, requestId);
}
// Finishes a class operation the original administrator left processing, then reads what it is.
async function recoverClass(deps, actor, operationId, token) {
  let failure = null;
  try {
    await deps.classes.recover({ operationId }, actor.identity, token);
  } catch (error) {
    failure = error;
  }
  const stored = await deps.classOperation(operationId);
  if (stored?.status === 'completed') return 'done';
  if (stored?.status === 'rejected')
    return 'failed:' + (codeOf(stored) || codeOf(failure) || 'CLASS_CHANGED');
  return 'unknown:' + (codeOf(failure) || 'VERIFY_REQUIRED');
}
// The steps after a confirmed role grant: the roster entry, the class and the subject duties. A
// failure never undoes the grant; each step's outcome is recorded on the job as it happens.
async function runFollowUps(deps, actor, row, job, token) {
  const plan = job.plan,
    results = {},
    stored = {};
  const work = {
    roster: () =>
      deps.saveRoster(row.uid, plan.role, plan.profile, actor.identity, { requestId: row.id }),
    classroom: () =>
      assignClass(
        deps,
        actor,
        row.uid,
        plan,
        { requestId: job.stepIds.classroom, version: plan.classroom.version },
        token,
      ),
    subjects: () =>
      deps.addSubjects(row.uid, subjectAdditions(plan), actor.identity, {
        stepId: job.stepIds.subjects,
      }),
  };
  for (const name of FOLLOW_STEPS) {
    if (!job.steps[name]) continue;
    results[name] = await stepOutcome(work[name]);
    stored[name] = (await recordStep(deps, job.id, { steps: { [name]: results[name] } }))
      ? results[name]
      : job.steps[name];
  }
  return { results, stored };
}
// The approval itself: reserve the request with its job, apply the main step, record the result,
// then the follow-up steps of a role approval.
async function approveRequest(deps, actor, row, prepared, body, token, ms) {
  const reason = body.reason.trim();
  const job = newJob({ actor, row, prepared, runId: body.runId, ms });
  // A cancellation, rejection or second approval must lose the same transactional reservation;
  // the job is created in that transaction, so a lost reservation leaves no job behind.
  job.id = await deps.transition(actor, row, 'processing', reason, undefined, { job });
  let confirmed = false;
  try {
    confirmed = await prepared.apply(token, job.id);
  } catch (error) {
    // A refusal that wrote nothing returns the request to pending, so it can be retried,
    // rejected or cancelled. A role refusal counts only before its reservation existed.
    if (refusedBeforeWrite(error)) {
      await deps.transition(actor, row, 'pending', '', job.id, {
        jobPatch: { state: 'returned', code: codeOf(error) || 'REFUSED' },
      });
      throw error;
    }
    // An Auth write or a Firestore commit may already have succeeded. Never replay it.
  }
  const follow = Object.keys(job.steps).filter(name => name !== job.main);
  job.steps[job.main] = confirmed ? 'done' : 'unknown:VERIFY_REQUIRED';
  job.state = !confirmed ? 'verify' : follow.length ? 'running' : 'complete';
  job.code = confirmed ? null : 'VERIFY_REQUIRED';
  await deps.transition(actor, row, confirmed ? 'approved' : 'needs-verification', reason, job.id, {
    jobPatch: { steps: { [job.main]: job.steps[job.main] }, state: job.state, code: job.code },
  });
  if (!confirmed) classFail(503, 'VERIFY_REQUIRED');
  let done = null;
  if (job.main === 'role' && prepared.plan) {
    const { results, stored } = await runFollowUps(deps, actor, row, job, token);
    done = legacyFollowUps(results);
    if (follow.length) {
      // The state counts only what was recorded: a step whose record failed stays 'pending' on
      // the job, and the next check finds its real state by its ids (never doing it twice).
      const steps = { ...job.steps, ...stored };
      const state = jobState(steps);
      let saved = true;
      try {
        if (deps.saveJob)
          await deps.saveJob(row, job.id, { state, code: null }, { followUps: done });
      } catch {
        saved = false;
      }
      Object.assign(job, { steps, state: saved ? state : 'verify' });
    }
  }
  try {
    await deps.afterApproval?.(row, done, actor.identity);
  } catch {
    // The decision is already stored on the request; the history entry is best effort.
  }
  return { ok: true, ...(done ? { followUps: done } : {}), job: jobView(job, ms) };
}

// ── 결과 확인하기: the real state of an approval whose answer was lost ─────────────────────────────
async function roleOutcome(deps, actor, row) {
  const role = row.kind.split('-')[0];
  let result;
  try {
    result = await verifyPendingApproval(deps.approval, actor.identity, row.uid);
  } catch (error) {
    // No role reservation: the role was never granted.
    if (error instanceof ApprovalError && error.code === 'APPROVAL_NOT_FOUND')
      return { status: 'pending', code: 'NOT_APPLIED' };
    throw error;
  }
  return result.verified && result.approved && result.uid === row.uid && result.role === role
    ? { status: 'approved' }
    : { status: 'needs-verification', code: 'ROLE_UNCONFIRMED' };
}
async function classOutcome(deps, actor, row, token) {
  const stored = await deps.classOperation(row.operationId);
  if (stored?.status === 'processing') {
    if (stored.actorUid !== actor.identity.uid)
      return { status: 'needs-verification', code: 'ORIGINAL_ACTOR_REQUIRED' };
    const found = await recoverClass(deps, actor, row.operationId, token);
    if (found === 'done') return { status: 'approved' };
    if (found.startsWith('failed:')) return { status: 'pending', code: found.slice(7) };
    return { status: 'needs-verification', code: 'VERIFY_REQUIRED' };
  }
  if (stored?.status === 'completed') return { status: 'approved' };
  return { status: 'pending', code: codeOf(stored) || 'NOT_APPLIED' };
}
async function rosterOutcome(deps, row, job) {
  const { roster, check } = await deps.profileState(row.uid);
  if (check?.requestId === row.id) return { status: 'approved' };
  if (typeof job?.rosterBefore === 'string' && classHash(roster ?? null) === job.rosterBefore)
    return { status: 'pending', code: 'NOT_APPLIED' };
  return { status: 'needs-verification', code: 'ROSTER_UNCONFIRMED' };
}
// A follow-up step without a known outcome, read from what it would have written.
async function followUpState(deps, actor, row, job, name, token) {
  const plan = job.plan || {};
  if (name === 'classroom') {
    const id = job.stepIds?.classroom;
    const stored = id ? await deps.classOperation(id) : null;
    if (stored?.status === 'completed') return 'done';
    if (stored?.status === 'rejected') return 'failed:' + (codeOf(stored) || 'CLASS_CHANGED');
    if (stored?.status === 'processing')
      return stored.actorUid === actor.identity.uid
        ? recoverClass(deps, actor, id, token)
        : 'unknown:ORIGINAL_ACTOR_REQUIRED';
    const member = plan.classroom ? await deps.classMember(plan.classroom.id, row.uid) : null;
    return member?.status === 'active' && member.role === plan.role ? 'done' : 'pending';
  }
  if (name === 'subjects') {
    const id = job.stepIds?.subjects;
    return id && (await deps.subjectsLogged(id)) ? 'done' : 'pending';
  }
  const { check } = await deps.profileState(row.uid);
  return check?.requestId === row.id ? 'done' : 'pending';
}
// An approved role request whose follow-up steps have no known outcome.
async function settleFollowUps(deps, actor, row, job, token, ms) {
  const patch = {};
  for (const name of FOLLOW_STEPS) {
    const value = job.steps?.[name];
    if (value && (value === 'pending' || value.startsWith('unknown:')))
      patch[name] = await followUpState(deps, actor, row, job, name, token);
  }
  const steps = { ...job.steps, ...patch };
  const state = jobState(steps);
  const unknown = Object.values(steps).find(value => String(value).startsWith('unknown:'));
  const code = unknown ? unknown.slice('unknown:'.length) : null;
  await deps.saveJob(
    row,
    job.id,
    { steps: patch, state, code },
    { followUps: legacyFollowUps(steps), expect: jobStamp(job), idle: true },
  );
  return {
    status: 'approved',
    job: jobView({ ...job, steps, state, code }, ms),
    ...(code ? { code } : {}),
  };
}
async function verifyRequest(deps, actor, row, token, ms) {
  const read = row.operationId ? await deps.readJob(row.operationId) : null;
  const job = read && read.requestId === row.id ? read : null;
  if (row.status === 'approved') {
    if (job?.main === 'role' && effectiveState(job, ms) === 'verify')
      return settleFollowUps(deps, actor, row, job, token, ms);
    classFail(409, 'NOTHING_TO_VERIFY');
  }
  if (row.status === 'processing') {
    if (job && ms - timeOf(job.createdAt) <= JOB_STALE_MS) classFail(409, 'STILL_PROCESSING');
  } else if (row.status !== 'needs-verification') classFail(409, 'NOTHING_TO_VERIFY');
  if (!row.operationId) classFail(409, 'NOTHING_TO_VERIFY');
  const main = job?.main ?? mainStep(row.kind);
  const found =
    main === 'role'
      ? await roleOutcome(deps, actor, row)
      : main === 'classroom'
        ? await classOutcome(deps, actor, row, token)
        : await rosterOutcome(deps, row, job);
  let jobPatch = null;
  if (job) {
    if (found.status === 'approved')
      jobPatch = {
        steps: { [main]: 'done' },
        state: jobState({ ...job.steps, [main]: 'done' }),
        code: null,
      };
    else if (found.status === 'pending') jobPatch = { state: 'returned', code: found.code };
    else
      jobPatch = { steps: { [main]: 'unknown:' + found.code }, state: 'verify', code: found.code };
  }
  // Any administrator may check; the request must still be the one that was checked.
  await deps.transition(actor, row, found.status, row.reason || '', row.operationId, {
    settle: true,
    ...(jobPatch ? { jobPatch } : {}),
  });
  if (found.status === 'pending' && row.kind === 'student-role' && deps.releaseClaim) {
    // The student number this request held for a role that was never granted.
    const profile = job?.plan?.profile ?? row.profile;
    if (profile?.studentNumber)
      await deps
        .releaseClaim({ uid: row.uid, requestId: row.id, profile: { ...profile } })
        .catch(() => {});
  }
  if (found.status === 'approved')
    try {
      await deps.afterApproval?.(row, null, actor.identity, { source: 'verify' });
    } catch {
      // History is best effort, as after an approval.
    }
  return {
    status: found.status,
    ...(jobPatch
      ? {
          job: jobView(
            {
              ...job,
              steps: { ...job.steps, ...(jobPatch.steps || {}) },
              state: jobPatch.state,
              code: jobPatch.code,
            },
            ms,
          ),
        }
      : {}),
    ...(found.code ? { code: found.code } : {}),
  };
}

// ── 남은 처리 다시 하기: the steps a role approval left unfinished ─────────────────────────────────
// Reads the latest account, roster, classes and what each unfinished step may already have
// written. The review binds every decision and what it rests on.
async function retryPlan(deps, actor, row, ms) {
  const read =
    row.status === 'approved' && row.operationId && deps.readJob
      ? await deps.readJob(row.operationId)
      : null;
  const job = read && read.requestId === row.id ? read : null;
  // An approval made before 3B has no job and is never run again from here.
  if (!job || !retryableJob(job, ms)) classFail(409, 'NOTHING_TO_RETRY');
  const plan = job.plan || {};
  let user;
  try {
    user = await deps.approval.getUser(row.uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') classFail(409, 'STALE_REQUEST');
    throw error;
  }
  if (
    !user ||
    user.uid !== row.uid ||
    user.disabled ||
    ownerKey(user) !== job.ownerKey ||
    user.customClaims?.role !== plan.role
  )
    classFail(409, 'STALE_REQUEST');
  const steps = {},
    basis = {},
    targets = {};
  let classes = null;
  const classList = async () => (classes ??= (await deps.classList()) || []);
  const year = schoolYearOf(ms);
  for (const name of FOLLOW_STEPS) {
    const value = job.steps?.[name];
    if (!value || settled(value)) continue;
    if (name === 'roster') {
      const profile = plan.profile;
      const state = deps.profileState ? await deps.profileState(row.uid) : null;
      basis.roster = classHash(profile ?? null);
      if (!profile) steps.roster = 'failed:PROFILE_MISSING';
      else if (state?.check?.requestId === row.id) steps.roster = 'done';
      // Details written after this approval began (a later correction) are never overwritten.
      else if (
        state?.roster?.role === plan.role &&
        timeOf(state.roster.updatedAt) > timeOf(job.createdAt)
      )
        steps.roster = 'done';
      else if (plan.role === 'student' && deps.rosterHolders) {
        const holders = await deps.rosterHolders(profile.schoolYear, [profile.studentNumber]);
        steps.roster = (holders.get(profile.studentNumber) || []).some(uid => uid !== row.uid)
          ? 'failed:ROSTER_TAKEN'
          : 'ready';
      } else steps.roster = 'ready';
    } else if (name === 'classroom') {
      const room = plan.classroom;
      if (!room) {
        steps.classroom = 'failed:CLASS_NOT_FOUND';
        continue;
      }
      const current = (await classList()).find(item => item.id === room.id);
      targets.classroom = roomView(current || room);
      const id = job.stepIds?.classroom;
      const stored = id ? await deps.classOperation(id) : null;
      if (stored?.status === 'completed') steps.classroom = 'done';
      else if (stored?.status === 'processing') {
        steps.classroom =
          stored.actorUid === actor.identity.uid ? 'ready' : 'failed:ORIGINAL_ACTOR_REQUIRED';
        basis.classroom = { recover: id };
      } else {
        const member = await deps.classMember(room.id, row.uid);
        if (member?.status === 'active' && member.role === plan.role) steps.classroom = 'done';
        else if (!current) steps.classroom = 'failed:CLASS_NOT_FOUND';
        else
          try {
            const version = current.version ?? 0;
            const change = validateClassChange({
              kind: 'membership',
              mode: 'assign',
              role: plan.role,
              uids: [row.uid],
              classId: room.id,
              version,
            });
            const { review } = await deps.classes.preview(
              { change, reason: 'class-setup' },
              actor.identity,
            );
            steps.classroom = 'ready';
            basis.classroom = { version, review };
          } catch (error) {
            const code = codeOf(error);
            if (!code || !(error?.status >= 400 && error.status < 500)) throw error;
            steps.classroom = 'failed:' + code;
          }
      }
    } else {
      targets.subjects = plan.subjects || [];
      const id = job.stepIds?.subjects;
      basis.subjects = (plan.subjects || []).map(item => item.classIds);
      if (id && (await deps.subjectsLogged(id))) steps.subjects = 'done';
      else {
        const rooms = await classList();
        const usable = classId => {
          const room = rooms.find(item => item.id === classId);
          return (
            Boolean(room) &&
            (room.status ?? 'active') === 'active' &&
            (!room.year || room.year === year)
          );
        };
        steps.subjects =
          plan.subjects?.length && plan.subjects.every(item => item.classIds.every(usable))
            ? 'ready'
            : 'failed:CLASS_MISMATCH';
      }
    }
  }
  return {
    job,
    steps,
    basis,
    targets,
    review: classHash([actor.identity.uid, row.id, job.id, steps, basis]),
  };
}
async function retryPreview(deps, actor, row, ms) {
  const { job, steps, targets, review } = await retryPlan(deps, actor, row, ms);
  return { review, steps, job: jobView(job, ms), targets };
}
async function retryRun(deps, actor, row, body, token, ms) {
  const prepared = await retryPlan(deps, actor, row, ms);
  // A redo already running (a second press): refused before its half-done steps read as a change.
  if (retryHeld(prepared.job, ms)) classFail(409, 'RETRY_BUSY');
  if (body.review !== prepared.review) classFail(409, 'STALE_REQUEST');
  const decisions = Object.values(prepared.steps);
  // Only refusals left: nothing would run or be recorded differently.
  if (decisions.length && decisions.every(value => value.startsWith('failed:')))
    classFail(409, 'NOTHING_TO_RETRY');
  const { job, basis } = prepared;
  const plan = job.plan;
  // One redo at a time: a second press loses this transactional mark (RETRY_BUSY).
  const attempt = await deps.startRetry(job.id, {
    requestId: row.id,
    expect: jobStamp(job),
    ms,
  });
  const stepIds = { ...(job.stepIds || {}) };
  const redo = {
    roster: () =>
      deps.saveRoster(row.uid, plan.role, plan.profile, actor.identity, { requestId: row.id }),
    classroom: async () => {
      if (basis.classroom.recover) {
        const found = await recoverClass(deps, actor, basis.classroom.recover, token);
        if (found === 'done') return;
        if (found.startsWith('failed:')) classFail(409, found.slice(7));
        classFail(503, found.slice('unknown:'.length));
      }
      // A new class operation id, recorded before it is used: the earlier one was refused or
      // never created, and a refused operation id is never reused.
      const requestId = randomUUID();
      if (!(await recordStep(deps, job.id, { stepIds: { classroom: requestId } })))
        classFail(409, 'JOB_RECORD_FAILED');
      stepIds.classroom = requestId;
      await assignClass(
        deps,
        actor,
        row.uid,
        plan,
        { requestId, version: basis.classroom.version, review: basis.classroom.review },
        token,
      );
    },
    subjects: async () => {
      let stepId = stepIds.subjects;
      if (!stepId) {
        stepId = randomUUID();
        if (!(await recordStep(deps, job.id, { stepIds: { subjects: stepId } })))
          classFail(409, 'JOB_RECORD_FAILED');
        stepIds.subjects = stepId;
      }
      await deps.addSubjects(row.uid, subjectAdditions(plan), actor.identity, { stepId });
    },
  };
  const stored = {};
  for (const name of FOLLOW_STEPS) {
    const decision = prepared.steps[name];
    if (!decision) continue;
    const result = decision === 'ready' ? await stepOutcome(redo[name]) : decision;
    stored[name] = (await recordStep(deps, job.id, { steps: { [name]: result } }))
      ? result
      : job.steps[name];
  }
  const steps = { ...job.steps, ...stored };
  const state = jobState(steps);
  let saved = true;
  try {
    await deps.saveJob(
      row,
      job.id,
      { state, code: null, attempt: null, attemptAt: null },
      { followUps: legacyFollowUps(steps), attempt },
    );
  } catch {
    saved = false;
  }
  return {
    ok: true,
    job: jobView({ ...job, stepIds, steps, state: saved ? state : 'verify', code: null }, ms),
  };
}

// ── 한꺼번에 승인 runs: what a bulk approval got through, after a reload or a new sign-in ─────────
function runOutcome(row, job, ms) {
  if (job && job.state !== 'returned') {
    if (row?.status === 'needs-verification' && row.operationId === job.id)
      return { outcome: 'verify', ...(job.code ? { code: job.code } : {}) };
    const state = effectiveState(job, ms);
    if (['complete', 'partial', 'running'].includes(state)) return { outcome: state };
    return { outcome: 'verify', ...(job.code ? { code: job.code } : {}) };
  }
  // Refused before anything was written; the request waits again.
  if (job && row?.status === 'pending') return { outcome: 'failed', code: job.code || 'REFUSED' };
  if (!row) return { outcome: 'skipped', code: 'REQUEST_NOT_FOUND' };
  if (row.status === 'pending') return { outcome: 'notRun' };
  if (row.status === 'approved') return { outcome: 'skipped', code: 'ALREADY_DONE' };
  // Held by another approval: its result check is on the waiting list.
  if (row.status === 'processing' || row.status === 'needs-verification')
    return { outcome: 'verify' };
  return { outcome: 'skipped', code: 'REQUEST_CLOSED' };
}
const runDisplay = row => {
  if (!row) return displayView('', null, 'account');
  const role = rowRole(row);
  return plainObject(row.profile)
    ? displayView(role, row.profile, 'request')
    : displayView(role, { name: row.displayName }, 'account');
};
export const RUN_OUTCOMES = Object.freeze([
  'complete',
  'partial',
  'verify',
  'skipped',
  'failed',
  'notRun',
  'running',
]);
async function runAction(deps, actor, body, ms) {
  const uid = actor.identity.uid;
  if (body.action === 'run-start') {
    const run = {
      id: randomUUID(),
      actorUid: uid,
      ids: [...body.ids],
      total: body.ids.length,
      createdAt: ms,
      closed: false,
    };
    await deps.startRun(uid, run);
    return { run: { id: run.id, total: run.total, createdAt: run.createdAt } };
  }
  if (body.action === 'run-close') {
    await deps.closeRun(uid);
    return { ok: true };
  }
  const run = await deps.readRun(uid);
  if (!run || run.closed === true || run.actorUid !== uid || !Array.isArray(run.ids))
    return { run: null };
  const ids = run.ids;
  const [jobs, rows] = await Promise.all([
    ids.length ? deps.runJobs(run.id) : [],
    ids.length ? deps.requestsByIds(ids) : new Map(),
  ]);
  const byRequest = new Map();
  for (const job of jobs)
    if (job?.runId === run.id && ids.includes(job.requestId))
      byRequest.set(job.requestId, [...(byRequest.get(job.requestId) || []), job]);
  // The latest job of this run for a request: the request's current one, else the newest.
  const latest = (row, list = []) =>
    list.find(job => row?.operationId && job.id === row.operationId) ??
    list.reduce(
      (newest, job) => (!newest || timeOf(job.createdAt) > timeOf(newest.createdAt) ? job : newest),
      null,
    );
  const counts = Object.fromEntries(RUN_OUTCOMES.map(name => [name, 0]));
  const items = ids.map(id => {
    const row = rows.get(id) || null;
    const { outcome, code } = runOutcome(row, latest(row, byRequest.get(id)), ms);
    counts[outcome]++;
    return { id, outcome, ...(code ? { code } : {}), display: runDisplay(row) };
  });
  return { run: { id: run.id, total: ids.length, createdAt: run.createdAt, counts, items } };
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
  if (user.disabled || ownerKey(user) !== row.ownerKey) classFail(409, 'STALE_REQUEST');
  const [role, mode] = row.kind.split('-');
  // The same account approved meanwhile in another menu (the account list, 3B): never approved a
  // second time from its signup. Its class is set on the class page and the signup rejected.
  if (
    mode === 'role' &&
    !isPendingUser(user) &&
    ['student', 'teacher'].includes(user.customClaims?.role)
  )
    classFail(409, 'ALREADY_APPROVED');
  if (userReview(user) !== row.accountReview) classFail(409, 'STALE_REQUEST');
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
    if (!grades.has(profile.grade)) {
      const read = Promise.resolve(deps.rosterLookup(year, profile.grade));
      // Awaited below; a failure meanwhile is never an unhandled rejection.
      read.catch(() => {});
      grades.set(profile.grade, read);
    }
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

// The role a list row is about: the request's kind, a profile-update's current role, or the
// account's role for an approved account without a role request.
function rowRole(row) {
  const role =
    row.kind === 'profile-update' ? row.currentRole : String(row.kind || '').split('-')[0];
  return ['student', 'teacher'].includes(role) ? role : '';
}
// Names as the list shows and sorts them: no control characters, at most NAME_MAX characters.
const listName = value =>
  typeof value === 'string'
    ? [...value.replace(/[\u0000-\u001f\u007f]/g, '')].slice(0, NAME_MAX).join('')
    : '';
function displayView(role, profile, source) {
  const student = role === 'student' && plainObject(profile) && 'studentNumber' in profile;
  const whole = key => (student && Number.isInteger(profile[key]) ? profile[key] : null);
  return {
    role,
    grade: whole('grade'),
    section: whole('section'),
    number: whole('number'),
    name: listName(profile?.name),
    studentNumber: student ? String(profile.studentNumber || '') : '',
    source,
  };
}
// The approved tab trusts this school year's roster entry first (what approval wrote); the other
// tabs show what was asked for first. A roster entry is used only for the account that made the
// request, like its email (a recreated account never lends its details to an old request).
function displayFor(item, tab, rosters, ms) {
  const roster = item.owned ? currentRoster(rosters.get(item.row.uid), item.role, ms) : null;
  const request = plainObject(item.row.profile) ? item.row.profile : null;
  if (roster && (tab === 'approved' || !request)) {
    item.roster = roster;
    return displayView(item.role, roster, 'roster');
  }
  if (request) return displayView(item.role, request, 'request');
  return displayView(item.role, { name: item.row.displayName }, 'account');
}
// Approved students with this school year's roster entry, matched for display and filtering only
// (their own account holds their number, so never 'taken').
async function approvedMatches(deps, items, ms) {
  const result = new Map();
  if (!deps.rosterLookup) return result;
  const year = schoolYearOf(ms),
    grades = new Map();
  for (const item of items) {
    const profile = item.roster;
    if (item.display.role !== 'student' || !profile?.studentNumber) continue;
    if (!grades.has(profile.grade))
      grades.set(profile.grade, deps.rosterLookup(year, profile.grade));
    const { set, entries } = await grades.get(profile.grade);
    const match = matchRoster({
      profile: { ...profile, schoolYear: year },
      set,
      entries,
      holders: [item.row.uid],
      rivals: 0,
      uid: item.row.uid,
    });
    result.set(item.id, rosterView({ ...match, version: rosterStamp(set) }));
  }
  return result;
}
const listTime = value => (Number.isFinite(value) ? value : 0);
function sortKey(item, sort) {
  const { display, row } = item;
  if (sort === 'class')
    return [
      display.grade ?? 9,
      display.section ?? 99,
      display.number ?? 99,
      display.name,
      listTime(row.createdAt),
      item.id,
    ];
  const at = listTime(row.decidedAt) || listTime(row.createdAt);
  return [sort === 'newest' ? -at : at, item.id];
}
const collator = new Intl.Collator('ko', { numeric: true });
// Names by Korean collation; the id last, by code unit, so every key is unique and the order total.
function compareKeys(a, b) {
  for (let index = 0; index < a.length; index++) {
    const x = a[index],
      y = b[index];
    const order =
      typeof x === 'number'
        ? x - y
        : index === a.length - 1
          ? x < y
            ? -1
            : x > y
              ? 1
              : 0
          : collator.compare(x, y);
    if (order) return order;
  }
  return 0;
}
const searchText = value =>
  typeof value === 'string' ? value.normalize('NFC').toLowerCase().replace(/\s+/g, '') : '';
// Approved student and teacher accounts with no approved request for their current role (made
// before signups, or by account management): shown so they can be managed (3C), read-only in 3A.
function accountItems(items, accounts) {
  const covered = new Set(
    items.filter(item => item.owned).map(item => String(item.row.kind) + ':' + item.row.uid),
  );
  return accounts
    .filter(
      account =>
        !account.disabled &&
        ['student', 'teacher'].includes(account.role) &&
        !covered.has(account.role + '-role:' + account.uid),
    )
    .map(account => ({
      id: 'account-' + account.uid,
      synthetic: true,
      owned: true,
      role: account.role,
      row: {
        uid: account.uid,
        kind: 'account',
        status: 'approved',
        createdAt: 0,
        decidedAt: 0,
        email: account.email,
        displayName: account.displayName,
      },
    }));
}
const accountView = item => ({
  id: item.id,
  kind: 'account',
  status: 'approved',
  currentRole: item.role,
  currentClasses: [],
  fromClass: null,
  toClass: null,
  createdAt: null,
  decidedAt: null,
  reason: '',
  requester: { uid: item.row.uid, displayName: item.row.displayName, email: item.row.email },
  actorUid: '',
});
async function listPage(deps, body, ms) {
  const { tab, size } = body;
  const sort = body.sort ?? 'class';
  const cursor = body.after === undefined ? null : readCursor(body.after, sort);
  if (body.after !== undefined && !cursor) invalid();
  const [read, accounts, classes] = await Promise.all([
    deps.tabRows(tab),
    deps.allAccounts(),
    deps.classList ? deps.classList() : [],
  ]);
  if (read.length > LIST_MAX || accounts.length > ACCOUNT_MAX) classFail(409, 'LIST_LIMIT');
  const byUid = new Map(accounts.map(account => [account.uid, account]));
  // One row per id (a request read under two statuses while it changed counts once).
  const rows = [
    ...new Map(
      read
        .filter(row => typeof row?.id === 'string' && LIST_TABS[tab].includes(row.status))
        .map(row => [row.id, row]),
    ).values(),
  ];
  const items = rows.map(row => {
    const account = byUid.get(row.uid);
    // Contact details only for the account that made the request (withApplicants).
    const owned = Boolean(account) && account.ownerKey === row.ownerKey;
    return {
      id: row.id,
      owned,
      role: rowRole(row),
      row: {
        ...row,
        email: owned ? account.email : '',
        displayName: owned ? account.displayName : '',
      },
    };
  });
  if (tab === 'approved') items.push(...accountItems(items, accounts));
  const wanted = items
    .filter(item => item.owned && (tab === 'approved' || !plainObject(item.row.profile)))
    .map(item => item.row.uid);
  const rosters =
    wanted.length && deps.rosterEntries
      ? await deps.rosterEntries([...new Set(wanted)])
      : new Map();
  for (const item of items) item.display = displayFor(item, tab, rosters, ms);
  // A roster that cannot be read leaves the list usable without matches (as the old list).
  const matches = await (
    tab === 'pending'
      ? listMatches(
          deps,
          rows,
          rows.filter(row => row.profile && row.status === 'pending'),
          ms,
        )
      : tab === 'approved'
        ? approvedMatches(deps, items, ms)
        : Promise.resolve(new Map())
  ).catch(() => new Map());
  const needle = body.query === undefined ? '' : searchText(body.query);
  const kinds = body.kind ? LIST_KINDS[body.kind] : null;
  const shown = items.filter(item => {
    const { display, row } = item;
    if (body.grade !== undefined && display.grade !== body.grade) return false;
    if (body.section !== undefined && display.section !== body.section) return false;
    if (kinds && !kinds.includes(row.kind)) return false;
    if (body.state === 'attention' && (item.synthetic || !needsAttention(tab, row))) return false;
    if (body.roster) {
      const match = matches.get(item.id);
      if (!match || !ROSTER_FILTERS[body.roster](match)) return false;
    }
    return (
      !needle ||
      [display.name, row.displayName, row.email, display.studentNumber].some(value =>
        searchText(value).includes(needle),
      )
    );
  });
  for (const item of shown) item.key = sortKey(item, sort);
  shown.sort((a, b) => compareKeys(a.key, b.key));
  // The first row after the cursor: a row removed since the last page never stops the walk.
  let start = 0;
  if (cursor) {
    start = shown.findIndex(item => compareKeys(item.key, cursor) > 0);
    if (start < 0) start = shown.length;
  }
  const page = shown.slice(start, start + size);
  const fresh = page.filter(
    item => !item.synthetic && item.row.status === 'pending' && plainObject(item.row.profile),
  );
  const paper =
    fresh.length && deps.paperStatus
      ? await deps.paperStatus([...new Set(fresh.map(item => item.row.uid))])
      : new Map();
  // The jobs of this page's rows only (3B). A job that cannot be read leaves the row without it.
  const linked = page.filter(
    item =>
      !item.synthetic &&
      item.row.jobState &&
      typeof item.row.operationId === 'string' &&
      item.row.operationId,
  );
  const jobs =
    linked.length && deps.jobsByIds
      ? await deps
          .jobsByIds([...new Set(linked.map(item => item.row.operationId))])
          .catch(() => new Map())
      : new Map();
  return {
    role: 'admin',
    classes: (classes || []).filter(item => (item.status ?? 'active') === 'active').map(roomView),
    assigned: [],
    list: {
      tab,
      size,
      sort,
      total: shown.length,
      start,
      after: body.after ?? null,
      next: start + size < shown.length ? writeCursor(sort, page[page.length - 1].key) : null,
    },
    requests: page.map(item => {
      const view = item.synthetic ? accountView(item) : requestView(item.row, true);
      view.display = item.display;
      if (!item.synthetic && typeof item.row.jobState === 'string')
        view.jobState = item.row.jobState;
      const job = item.synthetic ? null : jobs.get(item.row.operationId);
      if (job && job.requestId === item.id)
        view.job = jobView({ ...job, id: item.row.operationId }, ms);
      if (matches.has(item.id)) view.rosterMatch = matches.get(item.id);
      if (fresh.includes(item)) {
        view.suggestion = suggestPlacement(
          profileKindOf(item.row),
          item.row.profile,
          classes || [],
          ms,
        );
        view.paperConsent = paperSummary(paper.get(item.row.uid), ms);
      }
      return view;
    }),
  };
}
const ADMIN_ACTIONS = [
  'list',
  'preview',
  'approve',
  'reject',
  'bulk-preview',
  'run-start',
  'run-status',
  'run-close',
  'verify',
  'retry-preview',
  'retry',
];
export async function handleRequest(deps, actor, body, token) {
  const ms = deps.now ? deps.now() : Date.now();
  const admin = actor.role === 'admin';
  if (ADMIN_ACTIONS.includes(body.action) !== admin) classFail(403, 'NOT_ALLOWED');
  if (body.action === 'list' && Object.hasOwn(body, 'tab')) return listPage(deps, body, ms);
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
  if (['run-start', 'run-status', 'run-close'].includes(body.action))
    return runAction(deps, actor, body, ms);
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
  if (body.action === 'verify') return verifyRequest(deps, actor, row, token, ms);
  if (body.action === 'retry-preview') return retryPreview(deps, actor, row, ms);
  if (body.action === 'retry') return retryRun(deps, actor, row, body, token, ms);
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
  return approveRequest(deps, actor, row, plan, body, token, ms);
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
