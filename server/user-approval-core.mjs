import { createHash } from 'node:crypto';
export class ApprovalError extends Error {
  constructor(status, code, details = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, details);
  }
}
const fail = (status, code, details) => {
  throw new ApprovalError(status, code, details);
};
const stable = value =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(key => [key, stable(value[key])]),
        )
      : value;
const hash = value =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
const email = value =>
  String(value || '')
    .trim()
    .toLowerCase();
const validUid = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\u0000-\u001f\u007f]/.test(value);
const roles = ['student', 'teacher', 'admin'];
export const isPendingUser = user =>
  Boolean(
    user &&
    !user.disabled &&
    user.email &&
    !Object.hasOwn(user.customClaims || {}, 'role') &&
    !Object.hasOwn(user.customClaims || {}, 'accessVersion') &&
    user.customClaims?.admin !== true &&
    user.customClaims?.isAdmin !== true,
  );
export const userReview = user =>
  hash({
    uid: user.uid,
    email: email(user.email),
    created: user.metadata?.creationTime || '',
    disabled: Boolean(user.disabled),
    claims: user.customClaims || {},
  });
const creationHash = user => hash(user.metadata?.creationTime || '');
// Approval history is independent of the account's current role. Never attach a
// previous account's audit record to a newly created account with the same UID.
export function directoryApproval(account, record) {
  if (
    !record ||
    record.uid !== account.uid ||
    record.accountCreatedHash !== hash(account.creationTime) ||
    !['student', 'teacher'].includes(record.role) ||
    !['approved', 'processing', 'needs-verification'].includes(record.state)
  )
    return null;
  const time = record.state === 'approved' ? record.verifiedAt : record.requestedAt;
  if (!Number.isSafeInteger(time) || time <= 0 || !Number.isFinite(new Date(time).valueOf()))
    return null;
  return { state: record.state, role: record.role, at: new Date(time).toISOString() };
}
export async function requireCurrentAdmin(deps, identity) {
  if (!validUid(identity?.uid) || identity.role !== 'admin') fail(403, 'ADMIN_REQUIRED');
  const actor = await deps.getUser(identity.uid);
  if (
    actor.uid !== identity.uid ||
    actor.disabled ||
    actor.customClaims?.role !== 'admin' ||
    actor.customClaims.accessVersion !== identity.accessVersion
  )
    fail(403, 'ADMIN_REQUIRED');
  return actor;
}
function targetInput(body) {
  if (
    !validUid(body.uid) ||
    body.confirmedUid !== body.uid ||
    typeof body.email !== 'string' ||
    !body.email.trim() ||
    body.email.length > 254 ||
    !['student', 'teacher'].includes(body.role) ||
    !/^[a-f0-9]{64}$/.test(body.review || '')
  )
    fail(400, 'INVALID_APPROVAL');
}
const lockState = value =>
  value
    ? ['processing', 'approved', 'needs-verification'].includes(value.state)
      ? value.state
      : 'needs-verification'
    : null;
export async function listPendingUsers(deps, identity, cursor) {
  await requireCurrentAdmin(deps, identity);
  if (
    cursor !== undefined &&
    (typeof cursor !== 'string' || cursor.length > 4096 || /[\u0000-\u001f]/.test(cursor))
  )
    fail(400, 'INVALID_REQUEST');
  const page = await deps.listUsers(50, cursor || undefined);
  const candidates = page.users.filter(
    user =>
      isPendingUser(user) ||
      (!user.disabled && ['student', 'teacher'].includes(user.customClaims?.role)),
  );
  const users = (
    await Promise.all(
      candidates.map(async user => {
        const reservation = await deps.readApproval(user.uid),
          state = lockState(reservation);
        if (!isPendingUser(user) && (!reservation || state === 'approved')) return null;
        return {
          uid: user.uid,
          email: user.email,
          displayName: String(user.displayName || '').slice(0, 80),
          createdAt: user.metadata?.creationTime || '',
          providers:
            user.providerData
              ?.map(value => value.providerId)
              .filter(value => ['google.com', 'password'].includes(value)) || [],
          review: userReview(user),
          approvalState: state,
        };
      }),
    )
  ).filter(Boolean);
  await requireCurrentAdmin(deps, identity);
  return { users, cursor: page.pageToken || null };
}
export async function lookupPendingUser(deps, identity, uid) {
  await requireCurrentAdmin(deps, identity);
  if (!validUid(uid)) fail(400, 'INVALID_REQUEST');
  const user = await deps.getUser(uid);
  if (user.uid !== uid || !isPendingUser(user)) fail(409, 'NOT_PENDING');
  const reservation = await deps.readApproval(uid);
  await requireCurrentAdmin(deps, identity);
  return {
    user: {
      uid: user.uid,
      email: user.email,
      displayName: String(user.displayName || '').slice(0, 80),
      createdAt: user.metadata?.creationTime || '',
      providers:
        user.providerData
          ?.map(item => item.providerId)
          .filter(value => ['google.com', 'password'].includes(value)) || [],
      review: userReview(user),
      approvalState: lockState(reservation),
    },
  };
}
async function mark(deps, uid, state, code, extra = {}) {
  try {
    await deps.updateApproval(uid, { state, lastCode: code, ...extra });
  } catch {}
}
// A refusal raised before the reservation exists wrote nothing, so a caller may undo its own
// step (the class request goes back to pending). Anything later keeps the unknown outcome.
function untouched(error) {
  if (error instanceof ApprovalError && error.status < 500) error.reserved = false;
  return error;
}
export async function approvePendingUser(deps, identity, body) {
  try {
    await requireCurrentAdmin(deps, identity);
    targetInput(body);
    if (body.uid === identity.uid) fail(403, 'SELF_APPROVAL_FORBIDDEN');
  } catch (error) {
    throw untouched(error);
  }
  return applyPendingRole(deps, identity, body);
}
// Only an administrator approves; the administrator is checked again after the reservation.
async function applyPendingRole(deps, identity, body) {
  let user, next, reservation;
  try {
    user = await deps.getUser(body.uid);
    if (user.uid !== body.uid) fail(409, 'TARGET_CHANGED');
    if (!isPendingUser(user)) fail(409, 'NOT_PENDING');
    if (email(user.email) !== email(body.email) || userReview(user) !== body.review)
      fail(409, 'TARGET_CHANGED');
    next = { ...(user.customClaims || {}), role: body.role };
    if (Buffer.byteLength(JSON.stringify(next), 'utf8') > 1000) fail(400, 'CLAIMS_TOO_LARGE');
    reservation = {
      uid: user.uid,
      actorUid: identity.uid,
      actorKind: 'admin',
      role: body.role,
      state: 'processing',
      beforeReview: body.review,
      afterClaimsHash: hash(next),
      accountCreatedHash: creationHash(user),
      requestedAt: deps.now?.() || Date.now(),
    };
  } catch (error) {
    throw untouched(error);
  }
  try {
    await deps.reserveApproval(user.uid, reservation, identity);
  } catch (error) {
    // The reservation transaction refused (lock held, gate, record already there): nothing written.
    if (error instanceof ApprovalError) throw untouched(error);
    if (error.code === 6 || error.code === 'already-exists')
      throw untouched(new ApprovalError(409, 'APPROVAL_LOCKED'));
    fail(503, 'APPROVAL_STORE_UNAVAILABLE');
  }
  try {
    await requireCurrentAdmin(deps, identity);
    user = await deps.getUser(body.uid);
    await requireCurrentAdmin(deps, identity);
    if (
      user.uid !== body.uid ||
      !isPendingUser(user) ||
      email(user.email) !== email(body.email) ||
      userReview(user) !== body.review
    )
      fail(409, 'TARGET_CHANGED');
  } catch (error) {
    await mark(deps, body.uid, 'needs-verification', 'BEFORE_WRITE_CHECK_FAILED', {
      writeAttempted: false,
    });
    throw error;
  }
  let writeCompleted = false;
  try {
    await deps.setClaims(body.uid, next);
    writeCompleted = true;
  } catch {}
  let verified = false;
  try {
    const updated = await deps.getUser(body.uid);
    verified =
      updated.uid === body.uid &&
      !updated.disabled &&
      creationHash(updated) === reservation.accountCreatedHash &&
      hash(updated.customClaims || {}) === reservation.afterClaimsHash;
  } catch {}
  if (!verified) {
    await mark(deps, body.uid, 'needs-verification', 'AUTH_WRITE_UNCONFIRMED', {
      writeAttempted: true,
    });
    fail(503, 'APPROVAL_OUTCOME_UNKNOWN', { writeAttempted: true, writeCompleted, applied: null });
  }
  try {
    await deps.updateApproval(body.uid, {
      state: 'approved',
      verifiedAt: deps.now?.() || Date.now(),
      lastCode: 'VERIFIED',
    });
  } catch {
    fail(503, 'APPROVAL_APPLIED_AUDIT_PENDING', {
      applied: true,
      uid: body.uid,
      role: body.role,
      verified: true,
    });
  }
  return { uid: body.uid, role: body.role, verified: true, approved: true };
}
export async function verifyPendingApproval(deps, identity, uid) {
  await requireCurrentAdmin(deps, identity);
  if (!validUid(uid)) fail(400, 'INVALID_REQUEST');
  const record = await deps.readApproval(uid);
  if (!record || record.uid !== uid) fail(404, 'APPROVAL_NOT_FOUND');
  const user = await deps.getUser(uid),
    verified =
      user.uid === uid &&
      !user.disabled &&
      creationHash(user) === record.accountCreatedHash &&
      hash(user.customClaims || {}) === record.afterClaimsHash;
  await requireCurrentAdmin(deps, identity);
  if (verified) {
    if (record.state !== 'approved')
      await deps.updateApproval(uid, {
        state: 'approved',
        verifiedAt: deps.now?.() || Date.now(),
        lastCode: 'VERIFIED',
      });
    return { uid, role: record.role, verified: true, approved: true };
  }
  return {
    uid,
    verified: false,
    approved: false,
    state: lockState(record),
    role: roles.includes(user.customClaims?.role) ? user.customClaims.role : null,
  };
}
export async function bodyJson(request) {
  if (Number(request.headers.get('content-length')) > 8192) fail(413, 'REQUEST_TOO_LARGE');
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'INVALID_REQUEST');
  const chunks = [];
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > 8192) {
      await reader.cancel();
      fail(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(chunk.value);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    fail(400, 'INVALID_REQUEST');
  }
}
export function reply(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
export function createApprovalHandler(deps) {
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, {
          status: 405,
          headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
        });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        fail(403, 'ADMIN_REQUIRED');
      const bearer = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/);
      if (!bearer) fail(401, 'AUTH_REQUIRED');
      let identity;
      try {
        identity = await deps.verifyToken(bearer[1]);
      } catch (error) {
        if (error.status === 503) fail(503, 'ADMIN_NOT_CONFIGURED');
        fail(401, 'AUTH_REQUIRED');
      }
      await requireCurrentAdmin(deps, identity);
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        fail(400, 'INVALID_REQUEST');
      const body = await bodyJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_REQUEST');
      if (!['list', 'lookup', 'approve', 'verify'].includes(body.action))
        fail(400, 'INVALID_REQUEST');
      const keys = {
        list: ['action', 'cursor'],
        lookup: ['action', 'uid'],
        approve: ['action', 'uid', 'email', 'role', 'review', 'confirmedUid'],
        verify: ['action', 'uid'],
      }[body.action];
      if (!keys || Object.keys(body).some(key => !keys.includes(key))) fail(400, 'INVALID_REQUEST');
      if (body.action === 'list')
        return reply(200, await listPendingUsers(deps, identity, body.cursor));
      if (body.action === 'lookup')
        return reply(200, await lookupPendingUser(deps, identity, body.uid));
      if (body.action === 'approve')
        return reply(200, await approvePendingUser(deps, identity, body));
      return reply(200, await verifyPendingApproval(deps, identity, body.uid));
    } catch (error) {
      if (error instanceof ApprovalError)
        return reply(error.status, {
          code: error.code,
          ...(error.applied !== undefined ? { applied: error.applied } : {}),
          ...(error.verified === true ? { verified: true, uid: error.uid, role: error.role } : {}),
        });
      return reply(503, { code: 'ADMIN_SERVER_UNAVAILABLE' });
    }
  };
}

// Compatibility endpoint: verifies approved students; never grants a role.
export async function startStudent(deps, identity) {
  if (!validUid(identity?.uid)) fail(401, 'AUTH_REQUIRED');
  const user = await deps.getUser(identity.uid);
  if (!user || user.uid !== identity.uid || user.disabled) fail(403, 'STUDENT_APPROVAL_REQUIRED');
  if (user.customClaims?.role !== 'student') fail(403, 'STUDENT_APPROVAL_REQUIRED');
  if (identity.role !== 'student') fail(409, 'TOKEN_REFRESH_REQUIRED');
  return { uid: user.uid, role: 'student', verified: true };
}
export function createStudentStartHandler(deps) {
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, {
          status: 405,
          headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
        });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        fail(403, 'AUTH_REQUIRED');
      const bearer = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/);
      if (!bearer) fail(401, 'AUTH_REQUIRED');
      let identity;
      try {
        identity = await deps.verifyToken(bearer[1]);
      } catch (error) {
        if (error.status === 503) fail(503, 'START_NOT_CONFIGURED');
        fail(401, 'AUTH_REQUIRED');
      }
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        fail(400, 'INVALID_REQUEST');
      const body = await bodyJson(request);
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        body.action !== 'start' ||
        Object.keys(body).length !== 1
      )
        fail(400, 'INVALID_REQUEST');
      return reply(200, await startStudent(deps, identity));
    } catch (error) {
      if (error instanceof ApprovalError)
        return reply(error.status, {
          code: error.code,
          ...(error.applied !== undefined ? { applied: error.applied } : {}),
        });
      return reply(503, { code: 'START_SERVER_UNAVAILABLE' });
    }
  };
}
