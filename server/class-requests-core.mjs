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
import { accountManagementHash } from './account-management-core.mjs';
import {
  MAX_SUBJECT_CLASSES,
  MAX_SUBJECTS,
  NAME_MAX,
  SCHOOL_GRADES,
  applySubjectChanges,
  classFits,
  dutySubjectList,
  findClass,
  normalizeSubject,
  requestProfile,
  schoolYearOf,
  studentProfile,
  subjectChanges,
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
  // An approved teacher asks to add or remove teaching classes (가입·승인 개편 v2, 4단계). Only the
  // subject duties change, in one transaction, when an administrator approves it.
  'subject-update',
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
// What an administrator changes on an approved account (3C): {kind:'cancel'} alone, or
// {kind:'profile', profile, classId?, classConfirmed?, subjects?} with the same checks as an
// approval's choices (a roster check belongs to signups only).
const CHANGE_KINDS = ['profile', 'cancel'];
function manageChange(change, ms) {
  if (!plainObject(change) || !CHANGE_KINDS.includes(change.kind)) invalid();
  const { kind, ...rest } = change;
  if (kind === 'cancel') {
    if (Object.keys(rest).length) invalid();
    return;
  }
  if (
    !Object.hasOwn(rest, 'profile') ||
    Object.hasOwn(rest, 'rosterVersion') ||
    Object.hasOwn(rest, 'rosterConfirmed') ||
    (Object.hasOwn(rest, 'classConfirmed') && !Object.hasOwn(rest, 'classId'))
  )
    invalid();
  const keys = extraFields(rest, ms);
  if (Object.keys(rest).some(key => !keys.includes(key))) invalid();
}

// ── The administrator's paged request list (가입·승인 개편 v2, 3A) ──────────────────────────────
// A list with a tab reads every request of that tab, then adds what the screen shows, filters,
// sorts and only then cuts a page: a student after the 250th is never lost. {action:'list'}
// without a tab stays exactly as before for administrator tabs opened before this change.
export const LIST_TABS = Object.freeze({
  pending: Object.freeze(['pending', 'processing', 'needs-verification']),
  approved: Object.freeze(['approved']),
  // 'revoked': an approval an administrator cancelled (3C), apart from the applicant's own
  // cancellation and a rejection.
  closed: Object.freeze(['cancelled', 'rejected', 'revoked']),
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
  subject: ['subject-update'],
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
const validVersion = value => Number.isSafeInteger(value) && value >= 0;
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
    } else if (kind === 'subject-update') {
      // The differences only, never a whole duty list: read against the current duties later.
      if (!subjectChanges(body.changes) || !validVersion(body.baseVersion)) invalid();
      fields.push('changes', 'baseVersion');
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
      // 4단계: the administrator saw that the teacher's duties changed after the request.
      if (Object.hasOwn(body, 'dutyConfirmed')) {
        if (body.dutyConfirmed !== true) invalid();
        fields.push('dutyConfirmed');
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
  } else if (['manage-preview', 'manage-apply', 'manage-status'].includes(action)) {
    // 정보 고치기·승인 취소 of an approved account (3C), by uid: a row without a request has none.
    if (!identifier(body.uid)) invalid();
    fields.push('uid');
    if (action !== 'manage-status') {
      manageChange(body.change, ms);
      fields.push('change');
    }
    if (action === 'manage-apply') {
      if (typeof review !== 'string' || !/^[a-f0-9]{64}$/.test(review)) invalid();
      if (typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId)) invalid();
      fields.push('review', 'requestId');
    }
  } else if (action === 'notice-ack') {
    const list = body.ids;
    if (
      !Array.isArray(list) ||
      !list.length ||
      list.length > NOTICE_MAX ||
      list.some(value => typeof value !== 'string' || !uuidPattern.test(value)) ||
      new Set(list).size !== list.length
    )
      invalid();
    fields.push('ids');
  } else if (
    ![
      'mine',
      'profile-status',
      'profile-confirm',
      'run-status',
      'run-close',
      'notices',
      'subject-state',
    ].includes(action)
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
// `role` is the one the server authorized: an account whose approval was cancelled (3C) applies
// again as 'pending' although its claims keep an access version.
export function proposedRequest(
  user,
  body,
  { assigned, classes },
  ms = Date.now(),
  role = currentRole(user),
) {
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
    // 4단계: the asked differences, the duty version they were made on, class names and the duties
    // at that time. Never names of people or contact details.
    ...(row.kind === 'subject-update'
      ? {
          changes: Array.isArray(row.changes) ? row.changes : [],
          baseVersion: Number.isSafeInteger(row.baseVersion) ? row.baseVersion : 0,
          labels: plainObject(row.labels) ? row.labels : {},
          before: Array.isArray(row.before) ? row.before : [],
        }
      : {}),
    // 3C: a signup made again after an approval was cancelled, and when it was cancelled.
    ...(row.reapply ? { reapply: true } : {}),
    ...(row.status === 'revoked' ? { revokedAt: row.revokedAt ?? null } : {}),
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
    return outcomeOf(error);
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
  // A re-approval (3C) grants the role through account management under an operation id the job
  // holds before it runs, so a result check reads that operation instead of guessing.
  if (main === 'role' && row.reapply) stepIds.role = randomUUID();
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
    confirmed = await prepared.apply(token, job.id, job);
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
async function roleOutcome(deps, actor, row, job) {
  const role = row.kind.split('-')[0];
  if (row.reapply) {
    // A re-approval (3C) is an account management operation: completed is approved, rejected or
    // never reserved is not, anything else needs a check in account management.
    const id = job?.stepIds?.role;
    const operation = id ? await deps.accountOperation(id) : null;
    if (
      operation?.status === 'completed' &&
      operation.uid === row.uid &&
      operation.after?.role === role
    )
      return { status: 'approved' };
    if (!operation || operation.status === 'rejected')
      return { status: 'pending', code: 'NOT_APPLIED' };
    return { status: 'needs-verification', code: 'ROLE_UNCONFIRMED' };
  }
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
      ? await roleOutcome(deps, actor, row, job)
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
  if (found.status === 'approved' && row.reapply)
    await Promise.resolve(deps.useReapply?.(row.uid, row.id)).catch(() => {});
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
  } else if (mode === 'role' && row.reapply) {
    // A signup made again after an approval was cancelled (3C): never the first approval's
    // checks or records. It is approved only while the cancellation still stands for this very
    // account (the same access version and account), through account management's protected role
    // change; roleApprovals and approvePendingUser are neither used nor changed.
    if (!deps.accountManagementEnabled?.()) classFail(409, 'ACCOUNT_MANAGEMENT_OFF');
    if (extras || row.profile) plan = await rolePlan(deps, row, extras || {}, ms);
    const mark = deps.reapplyState ? await deps.reapplyState(row.uid) : null;
    if (!reapplyOpen(user, mark) || mark.cancelRequestId !== row.reapply.cancelRequestId)
      classFail(409, 'STALE_REQUEST');
    underlying = userReview(user);
    apply = (token, jobId, job) => reapprove(deps, actor, row, plan, role, job, token);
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

// The role a list row is about: the request's kind, the current role of a profile-update or a
// subject-update (a teacher's, 4단계), or the account's role for an approved account without a role
// request.
function rowRole(row) {
  const role = ['profile-update', 'subject-update'].includes(row.kind)
    ? row.currentRole
    : String(row.kind || '').split('-')[0];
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
  // The last 정보 고치기·승인 취소 of each account on this page (3C), so an unfinished one is shown
  // and found again after a reload. One that cannot be read leaves the row without it.
  const heads =
    page.length && deps.changeHeads
      ? await deps
          .changeHeads([...new Set(page.map(item => item.row.uid).filter(Boolean))])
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
      const head = heads.get(item.row.uid);
      if (head?.requestId) view.manage = headView(head, ms);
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
// ── 가입·승인 개편 v2, 3C: 정보 고치기·학급 이동·승인 취소·재신청 ──────────────────────────────────
// An administrator corrects an approved student's or teacher's school details, moves a student to
// another class or cancels an approval. Each is an operation (server-only accountChanges/{requestId},
// with accountChangeHeads/{uid} naming an account's last one) that names its steps before anything
// runs, records each outcome as it happens and, sent again with the same requestId and body,
// continues only what is unfinished. Shares are closed exactly as a student's own withdrawal does
// (copies deleted, submissions active:false, automatic sharing turned off) before any class
// change, and never reopened. A role is taken back, and given again after a re-application, only
// through account management's protected role change. Records, feedback, reflections, homeroom
// comments and paper consent forms are never touched.
// The order they run in: shares closed before any class change; a cancellation leaves its classes
// and clears its duties before the roster entry goes and before the role is taken back.
export const CHANGE_STEPS = Object.freeze([
  'close',
  'move',
  'homeroom',
  'subjects',
  'memberships',
  'duties',
  'roster',
  'role',
  'reapply',
  'notice',
]);
// A class change refused because a share appeared meanwhile closes again, at most this many times.
export const CLOSE_RETRIES = 2;
// Notices acknowledged at once (notice-ack).
export const NOTICE_MAX = 50;
const emptyCloses = () => ({ shares: 0, submissions: 0, auto: 0 });
const closeCounts = counts => ({
  shares: counts?.shares || 0,
  submissions: counts?.submissions || 0,
  auto: counts?.auto ? 1 : 0,
});
// An account whose approval was cancelled and that may apply again (reapplyAccounts/{uid}): the mark
// a completed cancellation left for this very account (its creation) and its current access version.
// A role taken back in account management, a later account change or a recreated account has none.
export function reapplyOpen(user, mark) {
  const claims = user?.customClaims || {};
  return Boolean(
    user &&
    mark &&
    !user.disabled &&
    !Object.hasOwn(claims, 'role') &&
    claims.admin !== true &&
    claims.isAdmin !== true &&
    mark.uid === user.uid &&
    mark.state === 'eligible' &&
    typeof mark.accessVersion === 'string' &&
    mark.accessVersion.length > 0 &&
    mark.accessVersion === claims.accessVersion &&
    mark.accountCreatedHash === accountManagementHash(user.metadata?.creationTime || ''),
  );
}
// An account without a role whose claims keep an access version (a role taken back): it may only
// ever be a re-application, never a first signup.
export const reapplyCandidate = user =>
  Boolean(
    user &&
    !user.disabled &&
    !Object.hasOwn(user.customClaims || {}, 'role') &&
    Object.hasOwn(user.customClaims || {}, 'accessVersion') &&
    user.customClaims?.admin !== true &&
    user.customClaims?.isAdmin !== true,
  );
// A step's outcome from an error: a 4xx with a code is a refusal that wrote nothing.
function outcomeOf(error) {
  const code = codeOf(error);
  if (code && Number.isInteger(error?.status) && error.status >= 400 && error.status < 500)
    return 'failed:' + code;
  return 'unknown:' + (code || 'UNAVAILABLE');
}
const stepCode = value => {
  const text = String(value || '');
  return text.startsWith('failed:') || text.startsWith('unknown:') ? text.split(':')[1] : '';
};
// The mark of the run working on an operation; one whose last write is older than JOB_STALE_MS lost
// its process and may be taken over.
export const changeHeld = (record, ms = Date.now()) =>
  Boolean(record?.attempt) &&
  ms - Math.max(timeOf(record.attemptAt), timeOf(record.updatedAt)) < JOB_STALE_MS;
// What the administrator's screens see of an operation: the change and review to send again for
// 이어서 하기, the plan shown before it ran and each step's outcome. Never the internal basis.
export const changeView = (record, ms = Date.now()) => ({
  id: record.id,
  uid: record.uid,
  kind: record.kind,
  role: record.role,
  state: effectiveState(record, ms),
  steps: { ...(record.steps || {}) },
  closed: closeCounts(record.closed),
  change: record.change,
  review: record.review,
  plan: record.plan,
  createdAt: record.createdAt ?? null,
  updatedAt: record.updatedAt ?? null,
  ...(record.code ? { code: record.code } : {}),
});
const headView = (head, ms) => ({
  requestId: head.requestId,
  kind: head.kind,
  state: effectiveState(head, ms),
});
// A teacher's subject duties as staffAssignments keeps them: one entry per subject, classes sorted.
const dutySubjects = duty =>
  (Array.isArray(duty?.subjects) ? duty.subjects : [])
    .map(item => ({
      subject: String(item?.subject || ''),
      classIds: (Array.isArray(item?.classIds) ? item.classIds : []).map(String).sort(),
    }))
    .filter(item => item.subject)
    .sort((a, b) => a.subject.localeCompare(b.subject, 'ko'));
const subjectView = item => ({ name: item.subject, classIds: [...item.classIds] });
const classWith = (classes, room) => classes.find(item => item.id === room.id) || room;

// Who may be managed: an approved student or teacher that is not blocked, not an administrator and
// not the administrator themselves, with no open request, no unfinished approval and no unfinished
// earlier change.
async function manageTarget(deps, actor, uid, ms) {
  if (uid === actor.identity.uid) classFail(403, 'NOT_ALLOWED');
  const user = await deps.targetUser(uid);
  const claims = user.customClaims || {};
  if (
    user.uid !== uid ||
    user.disabled ||
    claims.admin === true ||
    claims.isAdmin === true ||
    !['student', 'teacher'].includes(claims.role)
  )
    classFail(403, 'NOT_ALLOWED');
  const [gate, work, head] = await Promise.all([
    deps.accountGate(uid),
    deps.accountWork(user),
    deps.changeHead(uid),
  ]);
  if (gate?.pending === true) classFail(409, 'REQUEST_PENDING');
  if (gate && gate.blocked !== false) classFail(403, 'NOT_ALLOWED');
  if (
    work.open ||
    work.running ||
    (head?.requestId && ['running', 'verify'].includes(effectiveState(head, ms)))
  )
    classFail(409, 'REQUEST_PENDING');
  return { user, role: claims.role };
}
// A student: the name, number and class. The same grade and class as now (or as the roster says,
// with no class chosen) is a roster correction only, never a move or a share closing. Another class
// is a move to the chosen class (the first-login connection rule), after the old class's shares.
async function studentPlan(deps, user, change, ms) {
  const uid = user.uid;
  if (change.subjects !== undefined) invalid();
  const profile = studentProfile(change.profile, ms, { admin: true });
  if (!profile) profileFail(ms);
  const [context, state, classes] = await Promise.all([
    deps.context(user, 'student'),
    deps.profileState(uid),
    deps.classList(),
  ]);
  if (context.assigned.length > 1) classFail(409, 'MEMBERSHIP_MISMATCH');
  const from = context.assigned[0] ? classWith(classes, context.assigned[0]) : null;
  const roster = state.roster?.role === 'student' ? state.roster : null;
  const listed = rosterProfile(roster, ms);
  let to = null,
    connection = '';
  if (change.classId !== undefined && change.classId !== from?.id) {
    to = pick(classes, change.classId);
    connection = connect(classes, to, profile, change.classConfirmed, ms);
  } else if (
    change.classId === undefined &&
    from &&
    !classFits(from, profile) &&
    !(listed && listed.grade === profile.grade && listed.section === profile.section)
  )
    classFail(409, 'CLASS_REQUIRED');
  const after = rosterEntry({ uid, role: 'student', profile, current: roster, source: '', ms });
  const changes = rosterChanges('student', listed, after);
  // One student number, one account: the account's own number is never a conflict.
  if (changes.some(item => item.field === 'studentNumber') && deps.rosterHolders) {
    const holders = await deps.rosterHolders(profile.schoolYear, [profile.studentNumber]);
    if ((holders.get(profile.studentNumber) || []).some(other => other !== uid))
      classFail(409, 'ROSTER_TAKEN');
  }
  if (!to && !changes.length) classFail(409, 'NO_CHANGE');
  const closes = to && from ? await deps.shareCounts(uid, [from.id]) : null;
  return {
    plan: {
      kind: 'profile',
      role: 'student',
      roster: changes.length ? { changes } : null,
      move: to ? { from: from && roomView(from), to: roomView(to) } : null,
      ...(connection ? { connection } : {}),
      closes: closes && closeCounts(closes),
      homeroom: null,
      subjects: null,
      memberships: null,
      duties: null,
      roleChange: null,
      needsAccountManagement: false,
    },
    work: {
      profile,
      rosterBefore: classHash(state.roster ?? null),
      move: to
        ? {
            fromClassId: from?.id ?? null,
            toClassId: to.id,
            versions: [to.version ?? 0, from?.version ?? null],
          }
        : null,
      consentRevision: closes ? closes.revision : null,
    },
  };
}
// A teacher: the name, the homeroom class (a class change through the class server, which raises
// the consent epoch) and the classes of each subject (staffAssignments replaced). Counselling and
// temporary administration stay as they are.
async function teacherPlan(deps, user, change, ms) {
  const uid = user.uid;
  const profile = teacherProfile(change.profile, ms);
  if (!profile) profileFail(ms);
  const [context, state, classes, duty] = await Promise.all([
    deps.context(user, 'teacher'),
    deps.profileState(uid),
    deps.classList(),
    deps.dutyOf(uid),
  ]);
  const current = context.assigned.map(room => classWith(classes, room));
  let ops = [],
    homeroom = null;
  if (profile.homeroom) {
    let target = null,
      connection = '';
    if (change.classId !== undefined) {
      if (!current.some(room => room.id === change.classId)) {
        target = pick(classes, change.classId);
        connection = connect(classes, target, profile.homeroom, change.classConfirmed, ms);
      }
    } else if (!current.some(room => classFits(room, profile.homeroom)))
      classFail(409, 'CLASS_REQUIRED');
    if (target) {
      // Two homeroom classes at once are changed on the class page, never guessed here.
      if (current.length > 1) classFail(409, 'HOMEROOM_AMBIGUOUS');
      ops = current.length
        ? [{ mode: 'move', classId: target.id, fromClassId: current[0].id }]
        : [{ mode: 'assign', classId: target.id, fromClassId: null }];
      homeroom = {
        from: current[0] ? roomView(current[0]) : null,
        to: roomView(target),
        // Another active teacher of that class is a warning only: never replaced.
        taken: deps.homeroomTeachers ? await deps.homeroomTeachers(target.id, uid) : 0,
        ...(connection ? { connection } : {}),
      };
    }
  } else {
    if (change.classId !== undefined) classFail(409, 'CLASS_MISMATCH');
    if (current.length > 1) classFail(409, 'HOMEROOM_AMBIGUOUS');
    if (current.length) {
      ops = [{ mode: 'remove', classId: current[0].id, fromClassId: null }];
      homeroom = { from: roomView(current[0]), to: null, taken: 0 };
    }
  }
  let subjects = null,
    after = null;
  if (change.subjects !== undefined) {
    const year = schoolYearOf(ms);
    after = change.subjects
      .filter(item => item.classIds.length)
      .map(item => {
        const rooms = item.classIds.map(id => pick(classes, id));
        if (rooms.some(room => room.year && room.year !== year)) classFail(409, 'CLASS_MISMATCH');
        return { subject: normalizeSubject(item.name), classIds: [...item.classIds].sort() };
      })
      .sort((a, b) => a.subject.localeCompare(b.subject, 'ko'));
    const before = dutySubjects(duty);
    if (classHash(before) !== classHash(after))
      subjects = { before: before.map(subjectView), after: after.map(subjectView) };
  }
  const roster = state.roster?.role === 'teacher' ? state.roster : null;
  const entry = rosterEntry({ uid, role: 'teacher', profile, current: roster, source: '', ms });
  const changes = rosterChanges('teacher', rosterProfile(roster, ms), entry);
  if (!ops.length && !subjects && !changes.length) classFail(409, 'NO_CHANGE');
  const version = id => classes.find(room => room.id === id)?.version ?? null;
  return {
    plan: {
      kind: 'profile',
      role: 'teacher',
      roster: changes.length ? { changes } : null,
      move: null,
      closes: null,
      homeroom,
      subjects,
      memberships: null,
      duties: null,
      roleChange: null,
      needsAccountManagement: false,
    },
    work: {
      profile,
      rosterBefore: classHash(state.roster ?? null),
      homeroom: ops.length ? ops : null,
      versions: ops.map(op => [version(op.classId), op.fromClassId && version(op.fromClassId)]),
      subjects: subjects ? { after, version: duty.version } : null,
    },
  };
}
// 승인 취소: every share closed (a student), every class left, a teacher's duties cleared, the
// roster entry and its student number let go, the role taken back. The account may apply again.
async function cancelPlan(deps, user, role) {
  const uid = user.uid;
  const [context, classes, duty, tempAdmin] = await Promise.all([
    deps.context(user, role),
    deps.classList(),
    role === 'teacher' ? deps.dutyOf(uid) : null,
    role === 'teacher' ? deps.tempAdminEntry(uid) : null,
  ]);
  const rooms = context.assigned.map(room => classWith(classes, room));
  const closes = role === 'student' ? await deps.shareCounts(uid, null) : null;
  const subjects = dutySubjects(duty);
  const duties =
    role === 'teacher' &&
    (subjects.length ||
      duty.counselor ||
      duty.tempAdmin ||
      tempAdmin ||
      (duty.subjectClassIds || []).length)
      ? {
          subjects: subjects.map(subjectView),
          counselor: duty.counselor === true,
          tempAdmin: duty.tempAdmin || tempAdmin || null,
        }
      : null;
  return {
    plan: {
      kind: 'cancel',
      role,
      roster: { changes: [], release: true },
      move: null,
      closes: closes && closeCounts(closes),
      homeroom: null,
      subjects: null,
      memberships: rooms.map(roomView),
      duties,
      roleChange: { from: role, to: null },
      needsAccountManagement: true,
    },
    work: {
      memberships: rooms.map(room => room.id),
      versions: rooms.map(room => room.version ?? 0),
      consentRevision: closes ? closes.revision : null,
      duties: duties ? { version: duty.version } : null,
    },
  };
}
async function managePlan(deps, actor, uid, change, ms) {
  const { user, role } = await manageTarget(deps, actor, uid, ms);
  // Taking a role back needs account management; a correction or a move needs class management only.
  if (change.kind === 'cancel' && !deps.accountManagementEnabled?.())
    classFail(409, 'ACCOUNT_MANAGEMENT_OFF');
  const built =
    change.kind === 'cancel'
      ? await cancelPlan(deps, user, role)
      : role === 'student'
        ? await studentPlan(deps, user, change, ms)
        : await teacherPlan(deps, user, change, ms);
  const review = classHash([
    actor.identity.uid,
    uid,
    userReview(user),
    ownerKey(user),
    change,
    built.plan,
    built.work,
  ]);
  return { user, role, ...built, review };
}
const changeFingerprint = (actor, body) =>
  classHash(['account-change', actor.identity.uid, body.uid, body.change, body.review]);
// The operation and the ids of every step that runs under one, named before anything runs.
function newChange({ actor, user, role, body, prepared, fingerprint, ms }) {
  const { plan, work } = prepared;
  const steps = {},
    stepIds = {};
  if (plan.kind === 'cancel') {
    if (role === 'student') steps.close = 'pending';
    if (work.memberships.length) {
      steps.memberships = 'pending';
      stepIds.memberships = work.memberships.map(() => randomUUID());
    }
    if (work.duties) {
      steps.duties = 'pending';
      stepIds.duties = randomUUID();
    }
    steps.roster = 'pending';
    steps.role = 'pending';
    stepIds.role = randomUUID();
    steps.reapply = 'pending';
    stepIds.reapply = randomUUID();
    if (role === 'student') steps.notice = 'pending';
  } else if (role === 'student') {
    if (work.move?.fromClassId) steps.close = 'pending';
    if (work.move) {
      steps.move = 'pending';
      stepIds.move = randomUUID();
    }
    if (plan.roster) steps.roster = 'pending';
    if (work.move?.fromClassId) steps.notice = 'pending';
  } else {
    if (work.homeroom) {
      steps.homeroom = 'pending';
      stepIds.homeroom = work.homeroom.map(() => randomUUID());
    }
    if (work.subjects) {
      steps.subjects = 'pending';
      stepIds.subjects = randomUUID();
    }
    if (plan.roster) steps.roster = 'pending';
  }
  return {
    id: body.requestId,
    uid: user.uid,
    ownerKey: ownerKey(user),
    actorUid: actor.identity.uid,
    kind: plan.kind,
    role,
    fingerprint,
    review: body.review,
    change: body.change,
    plan,
    work,
    steps,
    stepIds,
    closed: emptyCloses(),
    state: 'running',
    code: null,
    attempt: randomUUID(),
    attemptAt: ms,
    createdAt: ms,
    updatedAt: ms,
  };
}
async function recordChangeStep(deps, id, patch) {
  try {
    await deps.recordChange(id, patch);
    return true;
  } catch {
    return false;
  }
}
const classVersion = async (deps, classId) => {
  const room = ((await deps.classList()) || []).find(item => item.id === classId);
  if (!room) classFail(409, 'CLASS_NOT_FOUND');
  return room.version ?? 0;
};
const memberActive = async (deps, classId, uid, role) => {
  const member = classId ? await deps.classMember(classId, uid) : null;
  return member?.status === 'active' && member.role === role;
};
// One class change of a step under an operation id the record holds: a completed operation is done,
// one left processing is finished by the same administrator, a refused one is never reused (a new id
// is recorded before it runs). A change already in place counts as done.
async function classChangeStep(deps, actor, token, { id, setId, reason, build, applied }) {
  let operationId = id;
  try {
    if (operationId) {
      const stored = await deps.classOperation(operationId);
      if (stored?.status === 'completed') return 'done';
      if (stored?.status === 'processing')
        return stored.actorUid === actor.identity.uid
          ? recoverClass(deps, actor, operationId, token)
          : 'unknown:ORIGINAL_ACTOR_REQUIRED';
      if (stored?.status === 'rejected') operationId = null;
    }
    if (await applied()) return 'done';
    if (!operationId) {
      operationId = randomUUID();
      if (!(await setId(operationId))) return 'failed:JOB_RECORD_FAILED';
    }
    const change = await build();
    const { review } = await deps.classes.preview({ change, reason }, actor.identity);
    const result = await deps.classes.apply(
      { change, reason, review, requestId: operationId },
      actor.identity,
      token,
    );
    classResult(result?.operation, operationId);
    return 'done';
  } catch (error) {
    return outcomeOf(error);
  }
}
// The student's move after the old class's shares are closed. The class server checks the old
// class's shares, submissions and automatic sharing again in its own transaction; a share made
// meanwhile is closed again and the move tried once more, at most CLOSE_RETRIES times. While shares
// remain the student never moves.
async function moveStep(deps, actor, token, record, ctx) {
  const move = record.work.move;
  const mode = move.fromClassId ? 'move' : 'assign';
  for (let attempt = 0; ; attempt++) {
    const result = await classChangeStep(deps, actor, token, {
      id: ctx.stepIds.move,
      setId: async id => {
        ctx.stepIds.move = id;
        return ctx.record({ stepIds: { move: id } });
      },
      reason: mode === 'move' ? 'student-transfer' : 'class-setup',
      build: async () =>
        validateClassChange({
          kind: 'membership',
          mode,
          role: 'student',
          uids: [record.uid],
          classId: move.toClassId,
          version: await classVersion(deps, move.toClassId),
          ...(move.fromClassId ? { fromClassId: move.fromClassId } : {}),
        }),
      applied: async () =>
        (await memberActive(deps, move.toClassId, record.uid, 'student')) &&
        !(await memberActive(deps, move.fromClassId, record.uid, 'student')),
    });
    if (
      result !== 'failed:CONSENT_WITHDRAWAL_REQUIRED' ||
      !move.fromClassId ||
      attempt >= CLOSE_RETRIES
    )
      return result;
    const closing = await stepOutcome(() =>
      deps.closeShares(record.uid, [move.fromClassId], actor.identity, ctx.onClosed),
    );
    if (closing !== 'done') return closing.startsWith('unknown:') ? closing : result;
  }
}
// A teacher's homeroom: one class change (a move keeps the teacher in a class throughout).
async function homeroomStep(deps, actor, token, record, ctx) {
  const ops = record.work.homeroom;
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    const result = await classChangeStep(deps, actor, token, {
      id: ctx.stepIds.homeroom?.[index],
      setId: async id => {
        ctx.stepIds.homeroom = ops.map((_, at) => (at === index ? id : ctx.stepIds.homeroom[at]));
        return ctx.record({ stepIds: { homeroom: ctx.stepIds.homeroom } });
      },
      reason: 'staff-change',
      build: async () =>
        validateClassChange({
          kind: 'membership',
          mode: op.mode,
          role: 'teacher',
          uids: [record.uid],
          classId: op.classId,
          version: await classVersion(deps, op.classId),
          ...(op.fromClassId ? { fromClassId: op.fromClassId } : {}),
        }),
      applied: async () => {
        const active = await memberActive(deps, op.classId, record.uid, 'teacher');
        if (op.mode === 'remove') return !active;
        return active && !(await memberActive(deps, op.fromClassId, record.uid, 'teacher'));
      },
    });
    if (result !== 'done') return result;
  }
  return 'done';
}
// 승인 취소: every class of the account left through the class server ('access-review'). A
// teacher's class gets a new consent epoch there, as with any change of its teachers.
async function membershipsStep(deps, actor, token, record, ctx) {
  const classIds = record.work.memberships;
  for (let index = 0; index < classIds.length; index++) {
    const classId = classIds[index];
    const result = await classChangeStep(deps, actor, token, {
      id: ctx.stepIds.memberships?.[index],
      setId: async id => {
        ctx.stepIds.memberships = classIds.map((_, at) =>
          at === index ? id : ctx.stepIds.memberships[at],
        );
        return ctx.record({ stepIds: { memberships: ctx.stepIds.memberships } });
      },
      reason: 'access-review',
      build: async () =>
        validateClassChange({
          kind: 'membership',
          mode: 'remove',
          role: record.role,
          uids: [record.uid],
          classId,
          version: await classVersion(deps, classId),
        }),
      applied: async () => !(await memberActive(deps, classId, record.uid, record.role)),
    });
    if (result !== 'done') return result;
  }
  return 'done';
}
// A role change through account management, read back from its operation: completed is done,
// rejected or never reserved wrote nothing, anything else is left for a check.
async function roleChangeOutcome(deps, token, args) {
  let result = null,
    failure = null;
  try {
    result = await deps.changeRole(token, args);
  } catch (error) {
    failure = error;
  }
  let operation;
  try {
    operation = await deps.accountOperation(args.requestId);
  } catch {
    return 'unknown:' + (codeOf(failure) || 'UNAVAILABLE');
  }
  if (
    operation?.status === 'completed' &&
    operation.uid === args.uid &&
    (operation.after?.role ?? null) === args.role
  )
    return 'done';
  if (operation?.status === 'rejected')
    return 'failed:' + (codeOf(operation) || codeOf(failure) || 'ROLE_CHANGE_REFUSED');
  if (!operation) return 'failed:' + (codeOf(failure) || 'ROLE_CHANGE_REFUSED');
  return 'unknown:' + (codeOf(result?.operation) || codeOf(failure) || 'VERIFY_REQUIRED');
}
async function roleStep(deps, actor, token, record, ctx) {
  if (!deps.accountManagementEnabled?.()) return 'failed:ACCOUNT_MANAGEMENT_OFF';
  let id = ctx.stepIds.role,
    stored;
  try {
    stored = await deps.accountOperation(id);
  } catch {
    return 'unknown:UNAVAILABLE';
  }
  if (stored?.status === 'completed') return 'done';
  if (stored?.status === 'rejected') {
    // A refused operation id is never reused: a new one is recorded before it runs.
    id = randomUUID();
    if (!(await ctx.record({ stepIds: { role: id } }))) return 'failed:JOB_RECORD_FAILED';
    ctx.stepIds.role = id;
  } else if (stored && stored.actorUid !== actor.identity.uid)
    return 'unknown:ORIGINAL_ACTOR_REQUIRED';
  return roleChangeOutcome(deps, token, {
    uid: record.uid,
    role: null,
    reason: 'access-review',
    requestId: id,
  });
}
async function changeStep(deps, actor, token, record, ctx, name) {
  const work = record.work,
    uid = record.uid;
  switch (name) {
    case 'close':
      return stepOutcome(() =>
        deps.closeShares(
          uid,
          record.kind === 'cancel' ? null : [work.move.fromClassId],
          actor.identity,
          ctx.onClosed,
        ),
      );
    case 'move':
      return moveStep(deps, actor, token, record, ctx);
    case 'homeroom':
      return homeroomStep(deps, actor, token, record, ctx);
    case 'subjects':
      return stepOutcome(() =>
        deps.replaceSubjects(uid, work.subjects.after, actor.identity, {
          stepId: ctx.stepIds.subjects,
          version: work.subjects.version,
        }),
      );
    case 'roster':
      return stepOutcome(() =>
        record.kind === 'cancel'
          ? deps.releaseRoster(uid, actor.identity)
          : deps.writeRoster(uid, record.role, work.profile, actor.identity, {
              requestId: record.id,
              before: work.rosterBefore,
            }),
      );
    case 'memberships':
      return membershipsStep(deps, actor, token, record, ctx);
    case 'duties':
      return stepOutcome(() =>
        deps.clearDuties(uid, actor.identity, { stepId: ctx.stepIds.duties }),
      );
    case 'role':
      return roleStep(deps, actor, token, record, ctx);
    case 'reapply':
      return stepOutcome(() =>
        deps.markReapply(
          {
            uid,
            requestId: record.id,
            accessVersion: ctx.stepIds.role,
            role: record.role,
            ownerKey: record.ownerKey,
            stepId: ctx.stepIds.reapply,
            summary: {
              role: record.role,
              closes: closeCounts(ctx.closed),
              classes: work.memberships.length,
            },
          },
          actor.identity,
        ),
      );
    case 'notice':
      return stepOutcome(() =>
        deps.addNotice(uid, record.id, {
          kind: record.kind === 'cancel' ? 'cancelled' : 'moved',
          closed: closeCounts(ctx.closed),
          at: Date.now(),
        }),
      );
  }
  return 'failed:INVALID_STEP';
}
// Runs every step not yet done or skipped, in order. A student's change and a cancellation stop at
// the first step that did not finish (no move or role change while shares may remain); a teacher's
// correction runs its independent steps each.
async function runChange(deps, actor, record, token, ms) {
  const steps = { ...record.steps },
    stepIds = structuredClone(record.stepIds || {}),
    closed = closeCounts(record.closed);
  let recorded = true;
  const ctx = {
    stepIds,
    closed,
    record: async patch => {
      const ok = await recordChangeStep(deps, record.id, patch);
      if (!ok) recorded = false;
      return ok;
    },
    onClosed: async delta => {
      for (const key of Object.keys(closed)) closed[key] += delta?.[key] || 0;
      await ctx.record({ closed: { ...closed } });
    },
  };
  const sequential = !(record.kind === 'profile' && record.role === 'teacher');
  let stopped = false;
  for (const name of CHANGE_STEPS) {
    if (!Object.hasOwn(steps, name) || settled(steps[name]) || stopped) continue;
    const result = await changeStep(deps, actor, token, record, ctx, name);
    steps[name] = result;
    await ctx.record({ steps: { [name]: result } });
    if (sequential && !settled(result)) stopped = true;
  }
  const state = recorded ? jobState(steps) : 'verify';
  const failing = Object.values(steps).find(value => stepCode(value));
  const code = failing ? stepCode(failing) : null;
  let saved = false;
  try {
    saved = await deps.finishChange(record, { steps, stepIds, closed, state, code });
  } catch {
    saved = false;
  }
  return {
    operation: changeView(
      {
        ...record,
        steps,
        stepIds,
        closed,
        state: saved ? state : 'verify',
        code,
        updatedAt: Date.now(),
      },
      ms,
    ),
  };
}
async function manageApply(deps, actor, body, token, ms) {
  const fingerprint = changeFingerprint(actor, body);
  const stored = await deps.readChange(body.requestId);
  let record;
  if (stored) {
    // The same request again continues what is unfinished; anything else is another request.
    if (stored.uid !== body.uid || stored.fingerprint !== fingerprint)
      classFail(409, 'REQUEST_CONFLICT');
    if (stored.state === 'complete') return { operation: changeView(stored, ms) };
    record = await deps.startChange(stored, { fingerprint, ms });
  } else {
    const prepared = await managePlan(deps, actor, body.uid, body.change, ms);
    if (prepared.review !== body.review) classFail(409, 'STALE_REQUEST');
    record = newChange({
      actor,
      user: prepared.user,
      role: prepared.role,
      body,
      prepared,
      fingerprint,
      ms,
    });
    await deps.createChange(record, actor.identity);
  }
  return runChange(deps, actor, record, token, ms);
}
async function manageAction(deps, actor, body, token, ms) {
  if (body.uid === actor.identity.uid) classFail(403, 'NOT_ALLOWED');
  if (body.action === 'manage-status') {
    const head = await deps.changeHead(body.uid);
    const record = head?.requestId ? await deps.readChange(head.requestId) : null;
    return { operation: record && record.uid === body.uid ? changeView(record, ms) : null };
  }
  if (body.action === 'manage-preview') {
    const prepared = await managePlan(deps, actor, body.uid, body.change, ms);
    return { review: prepared.review, plan: prepared.plan };
  }
  return manageApply(deps, actor, body, token, ms);
}
// The notices a student sees once at the next sign-in (moved, cancelled): their own only.
async function noticeAction(deps, actor, body) {
  if (!actor.reapply && !['student', 'teacher'].includes(actor.role)) classFail(403, 'NOT_ALLOWED');
  if (body.action === 'notices') return { items: await deps.readNotices(actor.identity) };
  return { ok: true, left: await deps.ackNotices(actor.identity, body.ids) };
}
// 다시 승인: the role of a re-application granted through account management under the job's
// operation id. Completed is approved; rejected or never reserved wrote nothing (the request waits
// again and the student number held for it is let go); anything else needs a result check.
async function reapprove(deps, actor, row, plan, role, job, token) {
  const requestId = job?.stepIds?.role;
  if (!requestId) classFail(409, 'STALE_REQUEST');
  const claim =
    plan?.role === 'student' && plan.profile && deps.claimNumber
      ? await deps.claimNumber(
          { uid: row.uid, requestId: row.id, profile: plan.profile },
          actor.identity,
        )
      : null;
  const outcome = await roleChangeOutcome(deps, token, {
    uid: row.uid,
    role,
    reason: 'account-restored',
    requestId,
  });
  if (outcome === 'done') {
    await Promise.resolve(deps.useReapply?.(row.uid, row.id)).catch(() => {});
    return true;
  }
  if (outcome.startsWith('failed:')) {
    if (claim?.created)
      await deps
        .releaseClaim({ uid: row.uid, requestId: row.id, profile: plan.profile })
        .catch(() => {});
    classFail(409, outcome.slice('failed:'.length));
  }
  return false;
}
// ── 수업 학급 더하기·빼기 (가입·승인 개편 v2, 4단계) ──────────────────────────────────────────────
// An approved teacher asks for differences of their subject duties: classes to add to and remove
// from each subject (subjectChanges in src/school-roster.js). The request holds the account's
// request lock like any other request. An approval applies the differences to the duties as they
// are then, in one transaction (never the whole list the teacher saw); homeroom, counselling and
// temporary administration stay as they are. Teacher duties must be on (STAFF_DUTIES_ENABLED) for the state,
// a new request, a preview and an approval; a rejection or a cancellation works either way.
const staffDutiesOn = deps => {
  if (!deps.staffDutiesEnabled?.()) classFail(503, 'STAFF_DUTIES_UNAVAILABLE');
};
// A class a teacher may be given: active, of this school year or without a year (as 3C's choices).
export const selectableClass = (room, ms = Date.now()) =>
  Boolean(room) &&
  (room.status ?? 'active') === 'active' &&
  (!room.year || room.year === schoolYearOf(ms));
const dutyVersion = duty => (Number.isSafeInteger(duty?.version) ? duty.version : 0);
// Class names by id: the class document's name, else the name the request stored, else the id.
function classNamer(classes, stored = {}) {
  return id =>
    (classes || []).find(room => room.id === id)?.name ||
    (plainObject(stored) && Object.hasOwn(stored, id) && typeof stored[id] === 'string'
      ? stored[id]
      : '') ||
    id;
}
const classLabels = (classes, ids) => {
  const name = classNamer(classes);
  return Object.fromEntries([...new Set(ids)].sort().map(id => [id, name(id)]));
};
const byClassOrder = (a, b) =>
  (b.year ?? 0) - (a.year ?? 0) ||
  (a.grade ?? 0) - (b.grade ?? 0) ||
  String(a.name).localeCompare(String(b.name), 'ko', { numeric: true });
// The stored request of a teacher's differences, checked against the duties now: the version the
// screen showed, no difference already in place, the limits, and classes to add that may be given.
export function subjectProposal(
  user,
  body,
  { assigned, duty, classes },
  ms = Date.now(),
  role = currentRole(user),
) {
  if (role !== 'teacher') classFail(403, 'NOT_ALLOWED');
  const changes = subjectChanges(body.changes);
  if (!changes || !validVersion(body.baseVersion)) invalid();
  const version = dutyVersion(duty);
  if (body.baseVersion !== version) classFail(409, 'STALE_REQUEST');
  const result = applySubjectChanges(duty?.subjects, changes);
  if ([...result.added, ...result.removed].some(item => item.already))
    classFail(409, 'STALE_REQUEST');
  if (result.code) classFail(409, result.code);
  const rooms = classes || [];
  if (
    result.added.some(
      item =>
        !selectableClass(
          rooms.find(room => room.id === item.classId),
          ms,
        ),
    )
  )
    classFail(409, 'CLASS_NOT_FOUND');
  const before = dutySubjectList(duty?.subjects);
  return {
    uid: user.uid,
    ownerKey: ownerKey(user),
    accountReview: userReview(user),
    kind: 'subject-update',
    fromClass: null,
    toClass: null,
    currentRole: 'teacher',
    currentClasses: assigned,
    changes,
    baseVersion: version,
    labels: classLabels(rooms, [
      ...changes.flatMap(item => [...item.add, ...item.remove]),
      ...before.flatMap(item => item.classIds),
    ]),
    before,
  };
}
// The teacher's card: the duties, the classes that may be added, names of the recorded classes and
// the account's open subject-update.
async function subjectState(deps, actor, ms) {
  if (actor.role !== 'teacher') classFail(403, 'NOT_ALLOWED');
  staffDutiesOn(deps);
  const [duty, classes, rows] = await Promise.all([
    deps.dutyOf(actor.identity.uid),
    deps.classList(),
    deps.rows(actor),
  ]);
  const subjects = dutySubjectList(duty?.subjects);
  const open = rows.find(row => row.kind === 'subject-update' && OPEN.includes(row.status));
  return {
    version: dutyVersion(duty),
    subjects,
    classes: (classes || [])
      .filter(room => selectableClass(room, ms))
      .map(roomView)
      .sort(byClassOrder),
    labels: classLabels(
      classes,
      subjects.flatMap(item => item.classIds),
    ),
    open: open ? requestView(open) : null,
    limits: { subjects: MAX_SUBJECTS, classes: MAX_SUBJECT_CLASSES },
  };
}
// What an approval would do now: the latest account (still this teacher), the differences applied
// to the current duties (differences already in place are marked and skipped) and the classes to
// add. The review binds the request, the duties and their version, and those classes' states.
async function subjectPlan(deps, actor, row, ms) {
  staffDutiesOn(deps);
  let user;
  try {
    user = await deps.approval.getUser(row.uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') classFail(409, 'TARGET_CHANGED');
    throw error;
  }
  if (
    !user ||
    user.uid !== row.uid ||
    user.disabled ||
    ownerKey(user) !== row.ownerKey ||
    user.customClaims?.role !== 'teacher' ||
    userReview(user) !== row.accountReview
  )
    classFail(409, 'TARGET_CHANGED');
  const changes = subjectChanges(row.changes);
  if (!changes) classFail(409, 'STALE_REQUEST');
  const [duty, classes] = await Promise.all([deps.dutyOf(row.uid), deps.classList()]);
  const version = dutyVersion(duty);
  const before = dutySubjectList(duty?.subjects);
  const result = applySubjectChanges(before, changes);
  if (result.code) classFail(409, result.code);
  const fresh = list => list.filter(item => !item.already);
  const adds = [...new Set(fresh(result.added).map(item => item.classId))].sort();
  const rooms = adds.map(id => (classes || []).find(room => room.id === id) || null);
  if (rooms.some(room => !selectableClass(room, ms))) classFail(409, 'CLASS_NOT_FOUND');
  const name = classNamer(classes, row.labels);
  const named = list =>
    list.map(item => ({
      subject: item.subject,
      classes: item.classIds.map(id => ({ id, name: name(id) })),
    }));
  return {
    changes,
    adds,
    plan: {
      kind: 'subject-update',
      before: named(before),
      after: named(result.subjects),
      added: result.added.map(item => ({
        subject: item.subject,
        id: item.classId,
        name: name(item.classId),
        already: item.already,
      })),
      removed: result.removed.map(item => ({
        subject: item.subject,
        id: item.classId,
        name: name(item.classId),
        already: item.already,
        keeps: item.keeps,
      })),
      lostAccess: result.lost.map(id => ({ id, name: name(id) })),
      changedSince: version !== row.baseVersion,
      version,
    },
    review: classHash([
      'subject-update',
      actor.identity.uid,
      row.id,
      changes,
      { subjects: before, version },
      rooms.map(room => ({
        id: room.id,
        status: room.status ?? 'active',
        year: room.year ?? null,
      })),
    ]),
  };
}
// Preview, or the approval itself: one transaction that reads the request and its lock, the duties
// (still the reviewed version), the global lock and the classes to add, then writes the duties, a
// history entry with counts only (staffChanges/{operationId}) and the decision. No approval job: a
// second approval finds the request closed.
async function subjectDecision(deps, actor, row, body, ms) {
  if (extrasOf(body)) invalid();
  const prepared = await subjectPlan(deps, actor, row, ms);
  if (body.action === 'preview')
    return { request: requestView(row, true), review: prepared.review, plan: prepared.plan };
  if (body.review !== prepared.review) classFail(409, 'STALE_REQUEST');
  // Duties the administrator changed after the request are applied to only after a check.
  if (prepared.plan.changedSince && body.dutyConfirmed !== true) classFail(409, 'DUTY_CHANGED');
  const applied = await deps.applySubjectUpdate({
    row,
    identity: actor.identity,
    operationId: randomUUID(),
    changes: prepared.changes,
    version: prepared.plan.version,
    classIds: prepared.adds,
    reason: body.reason.trim(),
    ms,
  });
  return { ok: true, applied: { added: applied.added, removed: applied.removed } };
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
  'manage-preview',
  'manage-apply',
  'manage-status',
];
// What an account whose approval was cancelled may do until it is approved again (3C): its own
// requests, a new signup and its notices. Never a student's or a teacher's data.
const REAPPLY_ACTIONS = ['mine', 'submit', 'cancel', 'notices', 'notice-ack'];
export async function handleRequest(deps, actor, body, token) {
  const ms = deps.now ? deps.now() : Date.now();
  const admin = actor.role === 'admin';
  if (ADMIN_ACTIONS.includes(body.action) !== admin) classFail(403, 'NOT_ALLOWED');
  if (
    actor.reapply &&
    (!REAPPLY_ACTIONS.includes(body.action) ||
      (body.action === 'submit' && !String(body.kind).endsWith('-role')))
  )
    classFail(403, 'NOT_ALLOWED');
  if (body.action === 'list' && Object.hasOwn(body, 'tab')) return listPage(deps, body, ms);
  if (['manage-preview', 'manage-apply', 'manage-status'].includes(body.action))
    return manageAction(deps, actor, body, token, ms);
  if (body.action === 'notices' || body.action === 'notice-ack')
    return noticeAction(deps, actor, body);
  if (body.action === 'profile-status' || body.action === 'profile-confirm')
    return profileAction(deps, actor, body.action, ms);
  if (body.action === 'subject-state') return subjectState(deps, actor, ms);
  if (body.action === 'mine' || body.action === 'list') {
    const [rows, context, classes] = await Promise.all([
      deps.rows(actor),
      admin ? null : deps.context(actor.user, actor.role),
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
  if (body.action === 'submit' && body.kind === 'subject-update') {
    if (actor.role !== 'teacher') classFail(403, 'NOT_ALLOWED');
    staffDutiesOn(deps);
    const [context, duty, classes] = await Promise.all([
      deps.context(actor.user, 'teacher'),
      deps.dutyOf(actor.identity.uid),
      deps.classList(),
    ]);
    // The account's request lock (deps.submit) refuses a second open request of any kind.
    await deps.submit(
      actor,
      subjectProposal(
        actor.user,
        body,
        { assigned: context.assigned, duty, classes },
        ms,
        actor.role,
      ),
    );
    return { ok: true };
  }
  if (body.action === 'submit') {
    const proposal = proposedRequest(
      actor.user,
      body,
      await deps.context(actor.user, actor.role),
      ms,
      actor.role,
    );
    // A signup made again after a cancelled approval names that cancellation; the server checks
    // it again when it stores the request and when it is approved.
    if (actor.reapply) proposal.reapply = { cancelRequestId: actor.reapplyFrom.cancelRequestId };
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
  if (row.kind === 'subject-update') return subjectDecision(deps, actor, row, body, ms);
  // A duty check belongs to a subject-update only.
  if (Object.hasOwn(body, 'dutyConfirmed')) invalid();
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
