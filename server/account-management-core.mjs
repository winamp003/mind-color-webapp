import { createHash } from 'node:crypto';
import { ApprovalError, requireCurrentAdmin } from './user-approval-core.mjs';

export const ACCOUNT_MANAGEMENT_REASONS = [
  'role-correction',
  'staff-change',
  'access-review',
  'account-security',
  'account-restored',
  'other-administrative',
];
const ROLES = ['student', 'teacher', 'admin'];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const uid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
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
export const accountManagementHash = value =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
export class AccountManagementError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code) => {
  throw new AccountManagementError(status, code);
};
const safeCode = code => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code);
function typedError(error) {
  if (error instanceof AccountManagementError) return error;
  if (
    (error?.status === 401 && error.code === 'AUTH_REQUIRED') ||
    (error?.status === 403 && error.code === 'ADMIN_REQUIRED')
  )
    return new AccountManagementError(error.status, error.code);
  const allowed = [
    'ACCOUNT_OPERATION_BUSY',
    'IDEMPOTENCY_CONFLICT',
    'OPERATION_CONFLICT',
    'LEGACY_APPROVAL_PENDING',
    'TARGET_UNSUPPORTED',
    'ACTIVE_MEMBERSHIP',
    'CLASS_CONSTRAINT',
    'ROLE_CONSTRAINT',
    'CONSENT_WITHDRAWAL_REQUIRED',
    'LAST_ADMIN_REQUIRED',
    'CLASS_CONFLICT',
    'ACCOUNT_CHANGE_BUSY',
    'REQUEST_CONFLICT',
    'APPROVAL_IN_PROGRESS',
    'INVALID_CURSOR',
  ];
  if (allowed.includes(error?.code) && [400, 403, 404, 409, 503].includes(error?.status))
    return new AccountManagementError(error.status, error.code);
  return new AccountManagementError(503, 'ACCOUNT_MANAGEMENT_UNAVAILABLE');
}
const state = user => ({
  role: ROLES.includes(user.customClaims?.role) ? user.customClaims.role : null,
  disabled: user.disabled === true,
});
const claimsHash = user => accountManagementHash(user.customClaims || {});
const createdHash = user => accountManagementHash(user.metadata?.creationTime || '');
function target(user, expectedUid) {
  if (
    !user ||
    user.uid !== expectedUid ||
    typeof user.metadata?.creationTime !== 'string' ||
    !user.metadata.creationTime
  )
    fail(409, 'TARGET_CHANGED');
  const claims = user.customClaims || {};
  if (
    claims.admin === true ||
    claims.isAdmin === true ||
    (!ROLES.includes(claims.role) && Object.hasOwn(claims, 'role'))
  )
    fail(409, 'TARGET_UNSUPPORTED');
  return user;
}
function nextClaims(user, change, id) {
  const claims = { ...(user.customClaims || {}), accessVersion: id };
  if (Object.hasOwn(change, 'role')) {
    if (change.role === null) delete claims.role;
    else claims.role = change.role;
  }
  if (Buffer.byteLength(JSON.stringify(claims), 'utf8') > 1000) fail(400, 'CLAIMS_TOO_LARGE');
  return claims;
}
function afterState(before, change) {
  return { ...before, ...change };
}
function reviewFor(identity, user, change, reason) {
  return accountManagementHash({
    actorUid: identity.uid,
    uid: user.uid,
    accountCreatedHash: createdHash(user),
    claimsHash: claimsHash(user),
    disabled: user.disabled === true,
    change,
    reason,
  });
}
function fingerprint(identity, body) {
  return accountManagementHash({
    actorUid: identity.uid,
    uid: body.uid,
    change: body.change,
    reason: body.reason,
    review: body.review,
  });
}
function input(body) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    !['preview', 'apply', 'recover', 'history'].includes(body.action)
  )
    fail(400, 'INVALID_REQUEST');
  const keys = {
    preview: ['action', 'uid', 'change', 'reason'],
    apply: ['action', 'uid', 'change', 'reason', 'review', 'requestId', 'confirmedUid'],
    recover: ['action', 'operationId'],
    history: ['action', 'cursor'],
  }[body.action];
  if (Object.keys(body).some(key => !keys.includes(key))) fail(400, 'INVALID_REQUEST');
  if (body.action === 'history') {
    if (body.cursor !== undefined && (typeof body.cursor !== 'string' || !UUID.test(body.cursor)))
      fail(400, 'INVALID_REQUEST');
    return body;
  }
  if (body.action === 'recover') {
    if (typeof body.operationId !== 'string' || !UUID.test(body.operationId))
      fail(400, 'INVALID_REQUEST');
    return body;
  }
  if (
    !uid(body.uid) ||
    !body.change ||
    typeof body.change !== 'object' ||
    Array.isArray(body.change) ||
    Object.keys(body.change).length !== 1 ||
    !ACCOUNT_MANAGEMENT_REASONS.includes(body.reason)
  )
    fail(400, 'INVALID_REQUEST');
  const role = Object.hasOwn(body.change, 'role'),
    disabled = Object.hasOwn(body.change, 'disabled');
  if (
    role === disabled ||
    (role && body.change.role !== null && !ROLES.includes(body.change.role)) ||
    (disabled && typeof body.change.disabled !== 'boolean')
  )
    fail(400, 'INVALID_REQUEST');
  if (
    body.action === 'apply' &&
    (body.confirmedUid !== body.uid ||
      typeof body.review !== 'string' ||
      !HASH.test(body.review) ||
      typeof body.requestId !== 'string' ||
      !UUID.test(body.requestId))
  )
    fail(400, 'INVALID_REQUEST');
  return body;
}
async function readBody(request) {
  if (Number(request.headers.get('content-length')) > 8192) fail(413, 'REQUEST_TOO_LARGE');
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'INVALID_REQUEST');
  let bytes = 0;
  const chunks = [];
  while (true) {
    const item = await reader.read();
    if (item.done) break;
    bytes += item.value.byteLength;
    if (bytes > 8192) {
      await reader.cancel();
      fail(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(item.value);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    fail(400, 'INVALID_REQUEST');
  }
}
function reply(status, data) {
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
function publicOperation(operation, override = {}) {
  const before = operation.before,
    after = operation.after;
  if (
    !UUID.test(operation.id || '') ||
    !uid(operation.uid) ||
    !uid(operation.actorUid) ||
    ![null, ...ROLES].includes(before?.role) ||
    ![null, ...ROLES].includes(after?.role) ||
    typeof before?.disabled !== 'boolean' ||
    typeof after?.disabled !== 'boolean' ||
    !ACCOUNT_MANAGEMENT_REASONS.includes(operation.reason) ||
    !['role', 'status'].includes(operation.type) ||
    typeof operation.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(operation.createdAt))
  )
    fail(503, 'ACCOUNT_MANAGEMENT_UNAVAILABLE');
  let status = ['completed', 'rejected', 'needs-verification', 'processing'].includes(
    operation.status,
  )
    ? operation.status
    : 'processing';
  if (
    !['completed', 'rejected'].includes(status) &&
    (/attempted|uncertain|settled/.test(operation.phase) || override.code)
  )
    status = 'needs-verification';
  const hardAttempt =
    ['claims-attempted', 'disabled-attempted', 'revoke-attempted'].includes(operation.phase) ||
    operation.phase?.endsWith('-transport-uncertain');
  const code = override.code || (hardAttempt ? 'MANUAL_REVIEW_REQUIRED' : operation.code);
  return {
    id: operation.id,
    actorUid: operation.actorUid,
    uid: operation.uid,
    before: { role: before.role, disabled: before.disabled },
    after: { role: after.role, disabled: after.disabled },
    reason: operation.reason,
    type: operation.type,
    createdAt: operation.createdAt,
    status,
    ...(safeCode(code) ? { code } : {}),
  };
}
function matches(user, operation, expectedClaims, disabled) {
  return Boolean(
    user &&
    user.uid === operation.uid &&
    createdHash(user) === operation.accountCreatedHash &&
    claimsHash(user) === expectedClaims &&
    user.disabled === disabled,
  );
}
function validAfter(user) {
  const value = Date.parse(user?.tokensValidAfterTime || '');
  return Number.isFinite(value) ? Math.floor(value / 1000) : null;
}
const transportAmbiguous = error =>
  error?.name === 'AbortError' ||
  [
    'app/network-error',
    'app/network-timeout',
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNABORTED',
    'ECONNREFUSED',
    'EPIPE',
  ].includes(error?.code);

// The checks, the global lock, the gate and the token revocation of a role or status change, for
// the handler below and for another trusted server in the same process (accountRoleChange).
function accountActions(deps) {
  const now = deps.now || Date.now;
  async function fresh(token, identity) {
    let latest;
    try {
      latest = await deps.verifyToken(token);
    } catch (error) {
      fail(
        error?.status === 503 ? 503 : 401,
        error?.status === 503 ? 'ADMIN_NOT_CONFIGURED' : 'AUTH_REQUIRED',
      );
    }
    if (identity && (latest?.uid !== identity.uid || latest?.role !== identity.role))
      fail(403, 'ADMIN_REQUIRED');
    try {
      await requireCurrentAdmin(deps, latest);
    } catch (error) {
      if (error instanceof ApprovalError || error?.code === 'auth/user-not-found')
        fail(403, 'ADMIN_REQUIRED');
      throw typedError(error);
    }
    return latest;
  }
  async function getTarget(id) {
    try {
      return await deps.getUser(id);
    } catch (error) {
      if (error?.code === 'auth/user-not-found') fail(404, 'TARGET_NOT_FOUND');
      throw typedError(error);
    }
  }
  async function stored(id) {
    const operation = await deps.readOperation(id);
    if (!operation) fail(404, 'OPERATION_NOT_FOUND');
    return operation;
  }
  async function move(operation, phase, patch = {}) {
    const changed = await deps.transition(operation, operation.phase, phase, patch);
    return { won: Boolean(changed), operation: changed || (await stored(operation.id)) };
  }
  async function checkConstraints(identity, user, before, after) {
    if ((await deps.checkRoleConstraints(user.uid, before, after)) === false)
      fail(409, 'CLASS_CONSTRAINT');
    if (
      before.role === 'admin' &&
      !before.disabled &&
      (after.role !== 'admin' || after.disabled) &&
      !(await deps.hasActiveAdminExcept(user.uid, identity.uid))
    )
      fail(409, 'LAST_ADMIN_REQUIRED');
  }
  async function rejectReady(operation, error) {
    const failure = typedError(error);
    const rejected = await deps.finish(operation, 'ready', {
      status: 'rejected',
      code: failure.code,
      gate: 'restore',
    });
    if ([401, 403].includes(failure.status)) throw failure;
    return rejected || (await stored(operation.id));
  }
  async function execute(operation, token, identity) {
    for (let step = 0; step < 32; step++) {
      if (['completed', 'rejected'].includes(operation.status))
        return { operation: publicOperation(operation) };
      if (
        ['claims-attempted', 'disabled-attempted', 'revoke-attempted'].includes(operation.phase)
      ) {
        // No in-app takeover: the original RPC might still arrive after a readback.
        return { operation: publicOperation(operation, { code: 'MANUAL_REVIEW_REQUIRED' }) };
      }
      if (operation.phase === 'ready') {
        if (operation.actorUid !== identity.uid)
          return { operation: publicOperation(operation, { code: 'ORIGINAL_ACTOR_REQUIRED' }) };
        let user, claims;
        try {
          await fresh(token, identity);
          user = await getTarget(operation.uid);
          if (createdHash(user) !== operation.accountCreatedHash)
            return { operation: publicOperation(operation, { code: 'MANUAL_REVIEW_REQUIRED' }) };
          if (!matches(user, operation, operation.beforeClaimsHash, operation.before.disabled))
            return { operation: publicOperation(operation, { code: 'TARGET_CHANGED' }) };
          target(user, operation.uid);
          await checkConstraints(identity, user, operation.before, operation.after);
          claims = nextClaims(user, operation.change, operation.id);
          if (accountManagementHash(claims) !== operation.afterClaimsHash)
            fail(409, 'TARGET_CHANGED');
          await fresh(token, identity);
        } catch (error) {
          // A deleted Auth account can still have an outstanding JWT and Firestore data.
          // Keep its gate closed instead of restoring the legacy path for that identity.
          if (error?.code === 'TARGET_NOT_FOUND')
            return { operation: publicOperation(operation, { code: 'MANUAL_REVIEW_REQUIRED' }) };
          operation = await rejectReady(operation, error);
          continue;
        }
        const moved = await move(operation, 'claims-attempted', {
          claimsAttemptAt: now(),
          status: 'processing',
        });
        operation = moved.operation;
        if (!moved.won) continue;
        let succeeded = false,
          ambiguous = false;
        try {
          await deps.setClaims(operation.uid, claims);
          succeeded = true;
        } catch (error) {
          ambiguous = transportAmbiguous(error);
        }
        operation = (
          await move(
            operation,
            succeeded
              ? 'claims-settled'
              : ambiguous
                ? 'claims-transport-uncertain'
                : 'claims-uncertain',
            {
              status: 'needs-verification',
              ...(succeeded ? {} : { code: 'AUTH_OUTCOME_UNKNOWN' }),
            },
          )
        ).operation;
        continue;
      }
      if (['claims-settled', 'claims-uncertain'].includes(operation.phase)) {
        await fresh(token, identity);
        const user = await getTarget(operation.uid);
        if (!matches(user, operation, operation.afterClaimsHash, operation.before.disabled))
          return { operation: publicOperation(operation, { code: 'AUTH_OUTCOME_UNKNOWN' }) };
        operation = (
          await move(operation, 'claims-confirmed', { status: 'processing', code: null })
        ).operation;
        continue;
      }
      if (operation.phase === 'claims-confirmed') {
        if (operation.type !== 'status') {
          operation = (await move(operation, 'auth-confirmed', { status: 'processing' })).operation;
          continue;
        }
        await fresh(token, identity);
        const user = await getTarget(operation.uid);
        if (!matches(user, operation, operation.afterClaimsHash, operation.before.disabled))
          return { operation: publicOperation(operation, { code: 'READBACK_MISMATCH' }) };
        await fresh(token, identity);
        const moved = await move(operation, 'disabled-attempted', {
          disabledAttemptAt: now(),
          status: 'processing',
        });
        operation = moved.operation;
        if (!moved.won) continue;
        let succeeded = false,
          ambiguous = false;
        try {
          await deps.setDisabled(operation.uid, operation.after.disabled);
          succeeded = true;
        } catch (error) {
          ambiguous = transportAmbiguous(error);
        }
        operation = (
          await move(
            operation,
            succeeded
              ? 'disabled-settled'
              : ambiguous
                ? 'disabled-transport-uncertain'
                : 'disabled-uncertain',
            {
              status: 'needs-verification',
              ...(succeeded ? {} : { code: 'AUTH_OUTCOME_UNKNOWN' }),
            },
          )
        ).operation;
        continue;
      }
      if (['disabled-settled', 'disabled-uncertain'].includes(operation.phase)) {
        await fresh(token, identity);
        const user = await getTarget(operation.uid);
        if (!matches(user, operation, operation.afterClaimsHash, operation.after.disabled))
          return { operation: publicOperation(operation, { code: 'AUTH_OUTCOME_UNKNOWN' }) };
        operation = (await move(operation, 'auth-confirmed', { status: 'processing', code: null }))
          .operation;
        continue;
      }
      if (operation.phase === 'auth-confirmed') {
        await fresh(token, identity);
        const user = await getTarget(operation.uid);
        if (!matches(user, operation, operation.afterClaimsHash, operation.after.disabled))
          return { operation: publicOperation(operation, { code: 'READBACK_MISMATCH' }) };
        await fresh(token, identity);
        const moved = await move(operation, 'revoke-attempted', {
          revokeAttemptAt: now(),
          beforeTokensValidAfter: validAfter(user),
          status: 'processing',
        });
        operation = moved.operation;
        if (!moved.won) continue;
        let succeeded = false,
          ambiguous = false;
        try {
          await deps.revokeTokens(operation.uid);
          succeeded = true;
        } catch (error) {
          ambiguous = transportAmbiguous(error);
        }
        operation = (
          await move(
            operation,
            succeeded
              ? 'revoke-settled'
              : ambiguous
                ? 'revoke-transport-uncertain'
                : 'revoke-uncertain',
            {
              status: 'needs-verification',
              ...(succeeded ? {} : { code: 'REVOKE_OUTCOME_UNKNOWN' }),
            },
          )
        ).operation;
        continue;
      }
      if (['revoke-settled', 'revoke-uncertain'].includes(operation.phase)) {
        await fresh(token, identity);
        const user = await getTarget(operation.uid),
          cutoff = Math.floor(operation.revokeAttemptAt / 1000),
          current = validAfter(user);
        const effect =
          current !== null &&
          current >= cutoff &&
          (operation.phase === 'revoke-settled' ||
            (operation.beforeTokensValidAfter !== null &&
              current > operation.beforeTokensValidAfter));
        if (
          !matches(user, operation, operation.afterClaimsHash, operation.after.disabled) ||
          !effect
        )
          return { operation: publicOperation(operation, { code: 'REVOKE_OUTCOME_UNKNOWN' }) };
        operation = (await move(operation, 'revoked', { status: 'processing', code: null }))
          .operation;
        continue;
      }
      if (operation.phase === 'revoked') {
        await fresh(token, identity);
        const user = await getTarget(operation.uid),
          current = validAfter(user);
        if (
          !matches(user, operation, operation.afterClaimsHash, operation.after.disabled) ||
          current === null ||
          current < Math.floor(operation.revokeAttemptAt / 1000)
        )
          return { operation: publicOperation(operation, { code: 'READBACK_MISMATCH' }) };
        operation =
          (await deps.finish(operation, 'revoked', {
            status: 'completed',
            gate: 'final',
            ...(identity.uid !== operation.actorUid ? { recoveryActorUid: identity.uid } : {}),
          })) || (await stored(operation.id));
        continue;
      }
      return { operation: publicOperation(operation, { code: 'MANUAL_REVIEW_REQUIRED' }) };
    }
    return { operation: publicOperation(operation, { code: 'OPERATION_CONFLICT' }) };
  }
  async function preview(body, token, identity) {
    if (body.uid === identity.uid) fail(409, 'SELF_MANAGEMENT_FORBIDDEN');
    const user = target(await getTarget(body.uid), body.uid),
      before = state(user),
      after = afterState(before, body.change);
    if (accountManagementHash(before) === accountManagementHash(after)) fail(409, 'NO_CHANGE');
    // Reserve 36 characters for the future UUID without persisting a preview.
    nextClaims(user, body.change, '00000000-0000-4000-8000-000000000000');
    await checkConstraints(identity, user, before, after);
    await fresh(token, identity);
    return {
      uid: user.uid,
      before,
      after,
      review: reviewFor(identity, user, body.change, body.reason),
    };
  }
  async function apply(body, token, identity) {
    if (body.uid === identity.uid) fail(409, 'SELF_MANAGEMENT_FORBIDDEN');
    const intent = fingerprint(identity, body),
      existing = await deps.readOperation(body.requestId);
    if (existing) {
      if (existing.fingerprint !== intent) fail(409, 'IDEMPOTENCY_CONFLICT');
      await fresh(token, identity);
      return { operation: publicOperation(existing) };
    }
    const user = target(await getTarget(body.uid), body.uid),
      before = state(user),
      after = afterState(before, body.change);
    if (reviewFor(identity, user, body.change, body.reason) !== body.review)
      fail(409, 'TARGET_CHANGED');
    if (accountManagementHash(before) === accountManagementHash(after)) fail(409, 'NO_CHANGE');
    const claims = nextClaims(user, body.change, body.requestId);
    const operation = {
      id: body.requestId,
      actorUid: identity.uid,
      uid: body.uid,
      type: Object.hasOwn(body.change, 'role') ? 'role' : 'status',
      change: { ...body.change },
      before,
      after,
      reason: body.reason,
      fingerprint: intent,
      accountCreatedHash: createdHash(user),
      beforeClaimsHash: claimsHash(user),
      afterClaimsHash: accountManagementHash(claims),
      beforeReview: body.review,
      createdAt: new Date(now()).toISOString(),
      phase: 'ready',
      status: 'processing',
    };
    await fresh(token, identity);
    const reserved = await deps.reserve(operation, identity);
    if (!reserved?.operation || typeof reserved.created !== 'boolean')
      fail(503, 'ACCOUNT_MANAGEMENT_UNAVAILABLE');
    if (reserved.operation.fingerprint !== intent) fail(409, 'IDEMPOTENCY_CONFLICT');
    if (!reserved.created) return { operation: publicOperation(reserved.operation) };
    try {
      return await execute(reserved.operation, token, identity);
    } catch (error) {
      const failure = typedError(error);
      failure.operationId = operation.id;
      throw failure;
    }
  }
  return { fresh, stored, execute, preview, apply };
}

export function createAccountManagementHandler(deps) {
  const { fresh, stored, execute, preview, apply } = accountActions(deps);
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
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) fail(401, 'AUTH_REQUIRED');
      const identity = await fresh(token);
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        fail(400, 'INVALID_REQUEST');
      const body = input(await readBody(request));
      if (body.action === 'preview') return reply(200, await preview(body, token, identity));
      if (body.action === 'apply') return reply(200, await apply(body, token, identity));
      if (body.action === 'recover') {
        const operation = await stored(body.operationId);
        if (operation.uid === identity.uid) fail(409, 'SELF_MANAGEMENT_FORBIDDEN');
        try {
          return reply(200, await execute(operation, token, identity));
        } catch (error) {
          const failure = typedError(error);
          failure.operationId = operation.id;
          throw failure;
        }
      }
      const history = await deps.listOperations(body.cursor);
      if (
        !history ||
        !Array.isArray(history.operations) ||
        history.operations.length > 50 ||
        (history.nextCursor !== null &&
          history.nextCursor !== undefined &&
          (typeof history.nextCursor !== 'string' || !UUID.test(history.nextCursor)))
      )
        fail(503, 'ACCOUNT_MANAGEMENT_UNAVAILABLE');
      const operations = history.operations.map(operation => publicOperation(operation));
      await fresh(token, identity);
      return reply(200, { operations, nextCursor: history.nextCursor || null });
    } catch (error) {
      const failure = typedError(error);
      return reply(failure.status, {
        code: failure.code,
        ...(UUID.test(failure.operationId || '') ? { operationId: failure.operationId } : {}),
      });
    }
  };
}

// A role change asked for by another trusted server in the same process (가입·승인 개편 v2, 3C:
// 승인 취소 and 다시 승인). It is the handler's own preview and apply, unchanged: the current
// administrator, the target checks, the class and last-administrator constraints, the global lock,
// the gate, the claims readback and the token revocation. The same requestId again never changes
// anything twice: a finished operation is returned as it is and an unfinished one is continued the
// way the handler's 'recover' does. Only student, teacher or no role, never admin.
export async function accountRoleChange(deps, token, { uid, role, reason, requestId }) {
  const actions = accountActions(deps);
  try {
    if (![null, 'student', 'teacher'].includes(role)) fail(400, 'INVALID_REQUEST');
    const identity = await actions.fresh(token);
    const body = input({ action: 'preview', uid, change: { role }, reason });
    if (typeof requestId !== 'string' || !UUID.test(requestId)) fail(400, 'INVALID_REQUEST');
    if (uid === identity.uid) fail(409, 'SELF_MANAGEMENT_FORBIDDEN');
    const existing = await deps.readOperation(requestId);
    if (existing) {
      if (
        existing.uid !== uid ||
        existing.type !== 'role' ||
        existing.change?.role !== role ||
        existing.reason !== reason
      )
        fail(409, 'IDEMPOTENCY_CONFLICT');
      return await actions.execute(existing, token, identity);
    }
    const { review } = await actions.preview(body, token, identity);
    return await actions.apply(
      input({ ...body, action: 'apply', review, requestId, confirmedUid: uid }),
      token,
      identity,
    );
  } catch (error) {
    const failure = typedError(error);
    if (UUID.test(error?.operationId || '')) failure.operationId = error.operationId;
    throw failure;
  }
}
