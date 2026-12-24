// Staff administration (추가 기능 4·5, D1–D4): teacher duties, the paper consent registry and the
// management history. Administrators only. Roles stay Custom Claims; a duty is a server-written
// assignment and grants nothing by itself — the staff access server checks it on every read.
import { classFail, classHash, validateClassChange } from './class-management-core.mjs';
import { createStaffHandler, shape, validId, uuid } from './staff-http.mjs';
import {
  MAX_SUBJECTS,
  MAX_SUBJECT_CLASSES,
  TEMP_ADMIN_MAX_DEFAULT,
  kstDateKey,
  normalizeSubject,
  paperItems,
  schoolYearOf,
  tempAdminCounts,
  validDateKey,
  validTempPeriod,
} from '../src/school-roster.js';

export const PENDING_GROUP = 'pending-students';
// 'changes' is every change; the change types stay accepted for older screens.
export const HISTORY_TYPES = ['all', 'changes', 'duty', 'consent', 'approval', 'roster', 'access'];
const ACTIONS = {
  'teachers': ['action', 'query'],
  'classes': ['action'],
  'duty-preview': ['action', 'uid', 'change'],
  'duty-apply': ['action', 'uid', 'change', 'review', 'requestId'],
  'consent-list': ['action', 'classId'],
  'consent-save': ['action', 'entries'],
  'history': ['action', 'type'],
};
const invalid = () => classFail(400, 'INVALID_REQUEST');
const sameJson = (a, b) => classHash(a) === classHash(b);

export function dutyChange(change) {
  shape(change, ['kind', 'subjects', 'value', 'period', 'classId']);
  if (change.kind === 'subjects') {
    shape(change, ['kind', 'subjects']);
    if (!Array.isArray(change.subjects) || change.subjects.length > MAX_SUBJECTS) invalid();
    const subjects = change.subjects.map(item => {
      shape(item, ['subject', 'classIds']);
      const subject = normalizeSubject(item.subject);
      if (
        !subject ||
        !Array.isArray(item.classIds) ||
        !item.classIds.length ||
        item.classIds.length > MAX_SUBJECT_CLASSES ||
        item.classIds.some(id => !validId(id)) ||
        new Set(item.classIds).size !== item.classIds.length
      )
        invalid();
      return { subject, classIds: [...item.classIds].sort() };
    });
    if (new Set(subjects.map(item => item.subject)).size !== subjects.length) invalid();
    return {
      kind: 'subjects',
      subjects: subjects.sort((a, b) => a.subject.localeCompare(b.subject, 'ko')),
    };
  }
  if (change.kind === 'counselor') {
    shape(change, ['kind', 'value']);
    if (typeof change.value !== 'boolean') invalid();
    return { kind: 'counselor', value: change.value };
  }
  if (change.kind === 'temp-admin') {
    shape(change, ['kind', 'period']);
    if (change.period === null) return { kind: 'temp-admin', period: null };
    shape(change.period, ['startsOn', 'endsOn']);
    if (!validDateKey(change.period.startsOn) || !validDateKey(change.period.endsOn)) invalid();
    return {
      kind: 'temp-admin',
      period: { startsOn: change.period.startsOn, endsOn: change.period.endsOn },
    };
  }
  if (change.kind === 'homeroom') {
    shape(change, ['kind', 'classId']);
    if (change.classId !== null && !validId(change.classId)) invalid();
    return { kind: 'homeroom', classId: change.classId };
  }
  invalid();
}
export function consentEntries(entries, ms = Date.now()) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 40) invalid();
  const yearStart = schoolYearOf(ms) + '-03-01';
  const rows = entries.map(entry => {
    shape(entry, ['uid', 'receivedOn', 'items']);
    const items = paperItems(entry.items);
    if (
      !validId(entry.uid) ||
      !items ||
      !validDateKey(entry.receivedOn) ||
      entry.receivedOn > kstDateKey(ms) ||
      entry.receivedOn < yearStart
    )
      invalid();
    return { uid: entry.uid, receivedOn: entry.receivedOn, items };
  });
  if (new Set(rows.map(row => row.uid)).size !== rows.length) invalid();
  return rows;
}
export function staffAdminInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
  if (!Object.hasOwn(ACTIONS, body.action)) invalid();
  shape(body, ACTIONS[body.action]);
  const next = { ...body };
  if (body.action === 'teachers' && body.query !== undefined) {
    if (
      typeof body.query !== 'string' ||
      body.query.length > 40 ||
      /[\u0000-\u001f]/.test(body.query)
    )
      invalid();
  }
  if (['duty-preview', 'duty-apply'].includes(body.action)) {
    if (!validId(body.uid)) invalid();
    next.change = dutyChange(body.change);
  }
  if (body.action === 'duty-apply') {
    if (typeof body.review !== 'string' || !/^[a-f0-9]{64}$/.test(body.review)) invalid();
    if (!uuid(body.requestId)) invalid();
  }
  if (body.action === 'consent-list' && !validId(body.classId)) invalid();
  if (body.action === 'consent-save') next.entries = consentEntries(body.entries);
  if (body.action === 'history' && body.type !== undefined && !HISTORY_TYPES.includes(body.type))
    invalid();
  return next;
}
// state: { uid, assignment: {subjects, counselor, tempAdmin, version}, homeroom: [classId] }
// context: { classes: [{id, status, version, ...}], tempAdmins: {uid: period}, max, now }
export function planDuty(state, change, { classes, tempAdmins = {}, max, now = Date.now() }) {
  const active = new Map(
    (classes || []).filter(item => (item.status ?? 'active') === 'active').map(c => [c.id, c]),
  );
  const current = state.assignment;
  if (change.kind === 'subjects') {
    if (change.subjects.some(item => item.classIds.some(id => !active.has(id))))
      classFail(409, 'CLASS_NOT_FOUND');
    if (sameJson(change.subjects, current.subjects)) classFail(409, 'NO_CHANGE');
    return { subjects: change.subjects };
  }
  if (change.kind === 'counselor') {
    if (Boolean(current.counselor) === change.value) classFail(409, 'NO_CHANGE');
    return { counselor: change.value };
  }
  if (change.kind === 'temp-admin') {
    if (change.period === null) {
      if (!current.tempAdmin) classFail(409, 'NO_CHANGE');
      return { tempAdmin: null };
    }
    if (!validTempPeriod(change.period, now)) classFail(400, 'INVALID_PERIOD');
    if (sameJson(change.period, current.tempAdmin)) classFail(409, 'NO_CHANGE');
    const others = Object.entries(tempAdmins).filter(
      ([uid, period]) => uid !== state.uid && tempAdminCounts(period, now),
    ).length;
    if (others >= max) classFail(409, 'TEMP_ADMIN_LIMIT');
    return { tempAdmin: change.period };
  }
  const homes = state.homeroom;
  if (homes.length > 1) classFail(409, 'HOMEROOM_MULTIPLE');
  if (change.classId === null) {
    if (!homes.length) classFail(409, 'NO_CHANGE');
    return { membership: { mode: 'remove', classId: homes[0] } };
  }
  if (!active.has(change.classId)) classFail(409, 'CLASS_NOT_FOUND');
  if (homes[0] === change.classId) classFail(409, 'NO_CHANGE');
  return {
    membership: homes.length
      ? { mode: 'move', classId: change.classId, fromClassId: homes[0] }
      : { mode: 'assign', classId: change.classId },
  };
}
export function membershipChange(uid, membership, classes) {
  const room = classes.find(item => item.id === membership.classId);
  if (!room) classFail(409, 'CLASS_NOT_FOUND');
  return validateClassChange({
    kind: 'membership',
    role: 'teacher',
    uids: [uid],
    classId: room.id,
    version: room.version,
    mode: membership.mode,
    ...(membership.fromClassId ? { fromClassId: membership.fromClassId } : {}),
  });
}
export const tempAdminMax = env => {
  const value = Number(env?.TEMP_ADMIN_MAX);
  return Number.isInteger(value) && value >= 1 && value <= 20 ? value : TEMP_ADMIN_MAX_DEFAULT;
};
const summary = state => ({
  subjects: state.assignment.subjects,
  counselor: Boolean(state.assignment.counselor),
  tempAdmin: state.assignment.tempAdmin || null,
  homeroom: state.homeroom,
});
async function plan(deps, identity, body) {
  const [state, classes, tempAdmins] = await Promise.all([
    deps.dutyState(body.uid),
    deps.classes(),
    deps.tempAdmins(),
  ]);
  if (body.uid === identity.uid) classFail(403, 'SELF_CHANGE_FORBIDDEN');
  const after = planDuty(state, body.change, {
    classes,
    tempAdmins,
    max: deps.tempAdminMax,
    now: deps.now(),
  });
  let classChange = null,
    classReview = null;
  if (after.membership) {
    classChange = membershipChange(body.uid, after.membership, classes);
    classReview = (
      await deps.classPreview({ change: classChange, reason: 'staff-change' }, identity)
    ).review;
  }
  const before = summary(state);
  return {
    state,
    after,
    classChange,
    classReview,
    before,
    review: classHash({
      actor: identity.uid,
      uid: body.uid,
      change: body.change,
      before,
      after,
      classReview,
    }),
  };
}
export async function handleStaffAdmin(deps, identity, body, token) {
  if (body.action === 'teachers') {
    const [teachers, classes, tempAdmins] = await Promise.all([
      deps.teachers(body.query?.trim() || ''),
      deps.classes(),
      deps.tempAdmins(),
    ]);
    const now = deps.now();
    return {
      teachers,
      classes: classes.filter(item => (item.status ?? 'active') === 'active'),
      tempAdminMax: deps.tempAdminMax,
      tempAdminCount: Object.values(tempAdmins).filter(period => tempAdminCounts(period, now))
        .length,
    };
  }
  // Active classes for the consent registry picker (no members, no teachers).
  if (body.action === 'classes')
    return {
      classes: (await deps.classes()).filter(item => (item.status ?? 'active') === 'active'),
    };
  if (body.action === 'duty-preview') {
    const result = await plan(deps, identity, body);
    // 가입·승인 개편 v2, 4단계: a saved duty change moves the duty version, so the teacher's open
    // subject-update is checked again when it is approved; saving never closes it. A homeroom
    // change leaves the duties as they are. A hint only: a failed read leaves it out.
    const open =
      body.change.kind !== 'homeroom' && deps.openSubjectRequest
        ? await Promise.resolve()
            .then(() => deps.openSubjectRequest(body.uid))
            .catch(() => false)
        : false;
    return {
      review: result.review,
      before: result.before,
      after: result.after,
      ...(open === true ? { openSubjectRequest: true } : {}),
    };
  }
  if (body.action === 'duty-apply') {
    // A replayed request ID reports the stored result instead of applying again.
    const stored = await deps.findChange(body.requestId);
    if (stored) {
      if (stored.actorUid !== identity.uid || stored.targetUid !== body.uid)
        classFail(409, 'REQUEST_CONFLICT');
      return { ok: true, replay: true };
    }
    const result = await plan(deps, identity, body);
    if (result.review !== body.review) classFail(409, 'STALE_REQUEST');
    if (result.classChange) {
      const applied = await deps.classApply(
        {
          change: result.classChange,
          reason: 'staff-change',
          review: result.classReview,
          requestId: body.requestId,
        },
        identity,
        token,
      );
      if (applied?.operation?.status !== 'completed') classFail(503, 'VERIFY_REQUIRED');
      await deps.logChange({
        id: body.requestId,
        type: 'duty',
        actorUid: identity.uid,
        targetUid: body.uid,
        summary: { kind: 'homeroom', before: result.before.homeroom, after: result.after },
      });
      return { ok: true };
    }
    await deps.saveDuty(body.uid, result.after, {
      identity,
      requestId: body.requestId,
      version: result.state.assignment.version,
      max: deps.tempAdminMax,
      summary: { kind: body.change.kind, before: result.before, after: result.after },
    });
    return { ok: true };
  }
  if (body.action === 'consent-list') {
    const { classroom, rows } = await deps.consentRoster(body.classId);
    const consents = await deps.paperConsents(rows.map(row => row.uid));
    const year = schoolYearOf(deps.now());
    return {
      classroom,
      schoolYear: year,
      rows: rows.map(row => {
        const entry = consents.get(row.uid);
        return {
          ...row,
          consent: entry
            ? {
                schoolYear: entry.schoolYear,
                receivedOn: entry.receivedOn,
                items: entry.items,
                current: entry.schoolYear === year,
              }
            : null,
        };
      }),
    };
  }
  if (body.action === 'consent-save') {
    const saved = await deps.saveConsents(body.entries, identity);
    return { ok: true, saved };
  }
  return { rows: await deps.history(body.type || 'all') };
}
export function createStaffAdminHandler(deps) {
  return createStaffHandler({
    authorize: token => deps.authorize(token),
    input: staffAdminInput,
    run: (identity, body, token) => handleStaffAdmin(deps, identity, body, token),
    unavailable: 'STAFF_ADMIN_UNAVAILABLE',
  });
}
