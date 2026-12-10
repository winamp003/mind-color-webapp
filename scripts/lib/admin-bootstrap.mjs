/** Trusted operator logic. Never imported by the web app. */
import { createHash } from 'node:crypto';

export class BootstrapError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = 'BootstrapError';
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = code => {
  throw new BootstrapError(code);
};
const normalizeEmail = value => value.trim().toLowerCase();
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
const roles = ['student', 'teacher', 'admin'];
const maskEmail = email => email[0] + '***@' + email.split('@')[1];

export function validateTarget(target) {
  if (
    !target ||
    typeof target !== 'object' ||
    Array.isArray(target) ||
    Object.keys(target).some(key => !['projectId', 'uid', 'email'].includes(key))
  )
    fail('INVALID_TARGET');
  if (
    typeof target.projectId !== 'string' ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(target.projectId) ||
    /your[-_]|replace[-_]|project-id|<|>/i.test(target.projectId)
  )
    fail('INVALID_PROJECT_ID');
  if (
    typeof target.uid !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(target.uid) ||
    /your[-_]|replace[-_]|user-uid|<|>/i.test(target.uid)
  )
    fail('INVALID_TARGET_UID');
  if (
    typeof target.email !== 'string' ||
    target.email.length > 254 ||
    !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(target.email)
  )
    fail('INVALID_TARGET_EMAIL');
  return target;
}

function checkedUser(user, target) {
  if (!user || user.uid !== target.uid) fail('TARGET_UID_MISMATCH');
  if (!user.email || normalizeEmail(user.email) !== normalizeEmail(target.email))
    fail('TARGET_EMAIL_MISMATCH');
  if (user.disabled) fail('TARGET_DISABLED');
  return user;
}

function reviewFor(user, target, now) {
  const claims = user.customClaims || {};
  const review = {
    version: 1,
    projectId: target.projectId,
    uid: target.uid,
    maskedEmail: maskEmail(normalizeEmail(user.email)),
    emailHash: hash(normalizeEmail(user.email)),
    claimsHash: hash(claims),
    accountCreatedAtHash: hash(user.metadata?.creationTime || ''),
    currentRole: roles.includes(claims.role) ? claims.role : null,
    hasRoleClaim: Object.hasOwn(claims, 'role'),
    legacyAdminBoolean: claims.admin === true,
    adminRegistered: claims.role === 'admin',
    inspectedAt: now,
  };
  return { ...review, reviewId: hash(review) };
}

export async function inspectAdminTarget({ auth, target, now = Date.now() }) {
  validateTarget(target);
  return reviewFor(checkedUser(await auth.getUser(target.uid), target), target, now);
}

export async function applyAdminTarget({ auth, target, review, confirmation, now = Date.now() }) {
  validateTarget(target);
  if (
    !review ||
    !confirmation ||
    confirmation.projectId !== target.projectId ||
    confirmation.uid !== target.uid ||
    confirmation.reviewId !== review.reviewId ||
    review.projectId !== target.projectId ||
    review.uid !== target.uid
  )
    fail('EXPLICIT_CONFIRMATION_REQUIRED');
  const { reviewId, ...reviewContent } = review;
  if (
    hash(reviewContent) !== reviewId ||
    review.version !== 1 ||
    !Number.isFinite(review.inspectedAt) ||
    now < review.inspectedAt ||
    now - review.inspectedAt > 30 * 60 * 1000
  )
    fail('STALE_OR_INVALID_REVIEW');

  const user = checkedUser(await auth.getUser(target.uid), target);
  const current = reviewFor(user, target, now);
  for (const field of ['emailHash', 'claimsHash', 'accountCreatedAtHash']) {
    if (current[field] !== review[field]) fail('ACCOUNT_CHANGED_SINCE_REVIEW');
  }
  if (current.adminRegistered)
    return { status: 'already-admin', adminRegistered: true, writePerformed: false };
  const nextClaims = { ...(user.customClaims || {}), role: 'admin' };
  if (Buffer.byteLength(JSON.stringify(nextClaims), 'utf8') > 1000) fail('CLAIMS_TOO_LARGE');

  try {
    await auth.setCustomUserClaims(target.uid, nextClaims);
  } catch {
    throw new BootstrapError('CLAIM_WRITE_OUTCOME_UNKNOWN', {
      writeAttempted: true,
      writeCompleted: false,
    });
  }
  try {
    const updated = checkedUser(await auth.getUser(target.uid), target);
    if (updated.customClaims?.role !== 'admin' || hash(updated.customClaims) !== hash(nextClaims)) {
      throw new Error('Readback mismatch');
    }
    return { status: 'applied', adminRegistered: true, writePerformed: true };
  } catch {
    throw new BootstrapError('READBACK_FAILED_AFTER_WRITE', {
      writeAttempted: true,
      writeCompleted: true,
    });
  }
}
