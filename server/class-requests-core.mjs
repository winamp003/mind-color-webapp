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
  } else if (['approve', 'reject', 'cancel', 'preview'].includes(action)) {
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
    )
      invalid();
    fields.push('id');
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
  return {
    uid: user.uid,
    ownerKey: ownerKey(user),
    accountReview: userReview(user),
    kind: body.kind,
    fromClass,
    toClass,
    currentRole: role,
    currentClasses: assigned,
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
    ...(admin
      ? {
          requester: { uid: row.uid, displayName: row.displayName || '', email: row.email || '' },
          actorUid: row.actorUid || '',
        }
      : {}),
  };
}
async function prepare(deps, actor, row) {
  const user = await deps.approval.getUser(row.uid);
  if (user.disabled || userReview(user) !== row.accountReview || ownerKey(user) !== row.ownerKey)
    classFail(409, 'STALE_REQUEST');
  const [role, mode] = row.kind.split('-');
  let underlying, apply;
  if (mode === 'role') {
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
    review: classHash([actor.identity.uid, row.id, row.kind, row.accountReview, underlying]),
    apply,
  };
}
export async function handleRequest(deps, actor, body, token) {
  const admin = actor.role === 'admin';
  if (['list', 'preview', 'approve', 'reject'].includes(body.action) !== admin)
    classFail(403, 'NOT_ALLOWED');
  if (body.action === 'mine' || body.action === 'list') {
    const [rows, context] = await Promise.all([
      deps.rows(actor),
      admin ? null : deps.context(actor.user),
    ]);
    return {
      role: actor.role,
      classes: context?.classes || [],
      assigned: context?.assigned || [],
      requests: rows.map(row => requestView(row, admin)),
    };
  }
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
  const plan = await prepare(deps, actor, row);
  if (body.action === 'preview') return { request: requestView(row, true), review: plan.review };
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
  return { ok: true };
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
