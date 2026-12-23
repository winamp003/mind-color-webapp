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
  requestProfile,
  schoolYearOf,
  studentProfile,
  suggestPlacement,
  teacherProfile,
} from '../src/school-roster.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const kinds = [
  'student-role',
  'teacher-role',
  'student-assign',
  'student-move',
  'teacher-assign',
  'teacher-move',
];
const identifier = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\\\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
const invalid = () => classFail(400, 'INVALID_REQUEST');
// Administrator choices sent with a preview or an approval of a self-reported signup
// (docs/ROLES_AND_FIRST_LOGIN_20261220.md). The review hash binds them; nothing else is accepted.
function extraFields(source) {
  const keys = [];
  if (Object.hasOwn(source, 'classId')) {
    if (!identifier(source.classId)) invalid();
    keys.push('classId');
  }
  if (Object.hasOwn(source, 'subjectClassIds')) {
    const list = source.subjectClassIds;
    if (
      !Array.isArray(list) ||
      !list.length ||
      list.length > MAX_SUBJECT_CLASSES ||
      list.some(value => !identifier(value)) ||
      new Set(list).size !== list.length
    )
      invalid();
    keys.push('subjectClassIds');
  }
  if (Object.hasOwn(source, 'profile')) {
    if (!studentProfile(source.profile) && !teacherProfile(source.profile)) invalid();
    keys.push('profile');
  }
  return keys;
}
const extrasOf = source =>
  ['classId', 'subjectClassIds', 'profile'].some(key => Object.hasOwn(source, key))
    ? {
        classId: source.classId,
        subjectClassIds: source.subjectClassIds,
        profile: source.profile,
      }
    : null;
export function requestInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string')
    invalid();
  const { action, kind, id, review, reason } = body;
  const fields = ['action'];
  if (action === 'submit') {
    if (!kinds.includes(kind)) invalid();
    fields.push('kind');
    if (!kind.endsWith('-role')) fields.push('toClassId');
    if (kind.endsWith('-move')) fields.push('fromClassId');
    for (const key of fields.slice(2)) if (!identifier(body[key])) invalid();
    // The first-login self-report. Optional on the server so the stage 4 API keeps working;
    // the first-login screen always sends it. It is request data, never authority.
    if (kind.endsWith('-role') && Object.hasOwn(body, 'profile')) {
      if (!requestProfile(kind, body.profile)) invalid();
      fields.push('profile');
    }
  } else if (['approve', 'reject', 'cancel', 'preview'].includes(action)) {
    if (typeof id !== 'string' || !uuidPattern.test(id)) invalid();
    fields.push('id');
    if (['approve', 'preview'].includes(action)) fields.push(...extraFields(body));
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
      const allowed = ['id', ...extraFields(item)];
      if (Object.keys(item).some(key => !allowed.includes(key))) invalid();
    }
    if (new Set(body.items.map(item => item.id)).size !== body.items.length) invalid();
    fields.push('items');
  } else if (!['mine', 'list'].includes(action)) invalid();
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
export function proposedRequest(user, body, { assigned, classes }) {
  const role = currentRole(user);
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
  const profile = mode === 'role' && body.profile ? requestProfile(body.kind, body.profile) : null;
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
    ...(admin
      ? {
          requester: { uid: row.uid, displayName: row.displayName || '', email: row.email || '' },
          actorUid: row.actorUid || '',
          ...(row.followUps ? { followUps: row.followUps } : {}),
        }
      : {}),
  };
}
const roomView = ({ id, name, year, grade, section }) => ({ id, name, year, grade, section });
// What an approval of a self-reported signup will also do after the role is granted.
async function rolePlan(deps, row, extras) {
  const role = row.kind.split('-')[0];
  const profile = extras.profile ? requestProfile(row.kind, extras.profile) : null;
  if (extras.profile && !profile) invalid();
  const subjectName = (profile || row.profile)?.subject?.name;
  if (extras.subjectClassIds && (role !== 'teacher' || !subjectName)) invalid();
  const classes = extras.classId || extras.subjectClassIds ? await deps.classList() : [];
  const room = id =>
    classes.find(item => item.id === id && (item.status ?? 'active') === 'active') ||
    classFail(409, 'CLASS_NOT_FOUND');
  const classroom = extras.classId ? room(extras.classId) : null;
  const subjectRooms = (extras.subjectClassIds || []).map(room);
  return {
    role,
    classroom: classroom ? { ...roomView(classroom), version: classroom.version ?? 0 } : null,
    subjects: subjectRooms.length
      ? { subject: subjectName, classes: subjectRooms.map(roomView) }
      : null,
    profile,
  };
}
const planView = plan =>
  plan && {
    role: plan.role,
    classroom: plan.classroom && roomView(plan.classroom),
    subjects: plan.subjects,
    profile: plan.profile,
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
      deps.saveRoster(row.uid, plan.role, plan.profile, actor.identity),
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
      deps.addSubject(
        row.uid,
        { subject: plan.subjects.subject, classIds: plan.subjects.classes.map(item => item.id) },
        actor.identity,
      ),
    );
  return result;
}
const paperSummary = entry =>
  entry
    ? {
        current: entry.schoolYear === schoolYearOf(),
        receivedOn: entry.receivedOn,
        items: entry.items,
      }
    : null;
async function prepare(deps, actor, row, extras = null) {
  const user = await deps.approval.getUser(row.uid);
  if (user.disabled || userReview(user) !== row.accountReview || ownerKey(user) !== row.ownerKey)
    classFail(409, 'STALE_REQUEST');
  const [role, mode] = row.kind.split('-');
  let underlying, apply, plan;
  if (extras && mode !== 'role') invalid();
  if (mode === 'role') {
    if (extras) plan = await rolePlan(deps, row, extras);
    if (!isPendingUser(user) || (await deps.approval.readApproval(row.uid)))
      classFail(409, 'STALE_REQUEST');
    underlying = userReview(user);
    apply = async () => {
      const result = await approvePendingUser(deps.approval, actor.identity, {
        uid: row.uid,
        confirmedUid: row.uid,
        email: user.email,
        role,
        review: underlying,
      });
      return result.verified && result.approved && result.uid === row.uid && result.role === role;
    };
  } else {
    const context = await deps.context(user);
    const proposal = proposedRequest(
      user,
      { kind: row.kind, fromClassId: row.fromClass?.id, toClassId: row.toClass?.id },
      context,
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
async function bulkPreview(deps, actor, items) {
  const result = [];
  for (const item of items) {
    try {
      const row = await deps.find(actor, item.id);
      if (row.kind !== 'student-role') classFail(409, 'BULK_STUDENTS_ONLY');
      if (row.uid === actor.identity.uid) classFail(403, 'NOT_ALLOWED');
      if (row.status !== 'pending') classFail(409, 'REQUEST_CLOSED');
      const prepared = await prepare(deps, actor, row, extrasOf(item));
      result.push({ id: item.id, review: prepared.review, plan: planView(prepared.plan) });
    } catch (error) {
      if (!(error instanceof ClassManagementError || error instanceof ApprovalError)) throw error;
      result.push({ id: item.id, code: error.code });
    }
  }
  return { items: result };
}
export async function handleRequest(deps, actor, body, token) {
  const admin = actor.role === 'admin';
  if (['list', 'preview', 'approve', 'reject', 'bulk-preview'].includes(body.action) !== admin)
    classFail(403, 'NOT_ALLOWED');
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
    return {
      role: actor.role,
      classes: admin
        ? (classes || []).filter(item => (item.status ?? 'active') === 'active').map(roomView)
        : context?.classes || [],
      assigned: context?.assigned || [],
      requests: rows.map(row => {
        const view = requestView(row, admin);
        if (admin && open.includes(row)) {
          view.suggestion = suggestPlacement(row.kind, row.profile, classes || []);
          view.paperConsent = paperSummary(paper.get(row.uid));
        }
        return view;
      }),
    };
  }
  if (body.action === 'bulk-preview') return bulkPreview(deps, actor, body.items);
  if (body.action === 'submit') {
    const proposal = proposedRequest(actor.user, body, await deps.context(actor.user));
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
  const plan = await prepare(deps, actor, row, extrasOf(body));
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
    if (error instanceof ClassManagementError && error.status < 500) {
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
  const done = plan.plan ? await followUps(deps, actor, row, plan.plan, token) : null;
  try {
    await deps.afterApproval?.(row, done, actor.identity);
  } catch {
    // The decision is already stored on the request; the history entry is best effort.
  }
  return { ok: true, ...(done ? { followUps: done } : {}) };
}
export function createClassRequestsHandler(deps) {
  return async request => {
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
      const result = await handleRequest(deps, actor, body, token);
      await deps.authorize(token);
      return reply(200, result);
    } catch (error) {
      if (error instanceof ClassManagementError || error instanceof ApprovalError)
        return reply(error.status, { code: error.code });
      if (error?.status === 401 || error?.status === 403)
        return reply(error.status, { code: 'AUTH_REQUIRED' });
      return reply(503, { code: 'REQUESTS_UNAVAILABLE' });
    }
  };
}
