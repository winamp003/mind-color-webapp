import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess, accountGateAllows, accountGateRef } from './account-access.mjs';
import { accountManagementLock } from './user-approval-firebase.mjs';
import { isConsentActive, consentTerm } from '../src/consent-policy.js';

const validId = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
const uuid = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const active = (member, mirror, role, classId) =>
  member?.role === role &&
  member.status === 'active' &&
  mirror?.role === role &&
  mirror.status === 'active' &&
  (!Object.hasOwn(mirror, 'classId') || mirror.classId === classId);
const sameMembership = (since, member) =>
  since === null
    ? member.updatedAt == null
    : typeof since?.isEqual === 'function' && since.isEqual(member.updatedAt);
const allowedFields = new Set([
  'recordId',
  'authorUid',
  'date',
  'grant',
  'teacherEpoch',
  'color',
  'emotions',
  'statistics',
  'createdAt',
  'updatedAt',
]);

// Reject a malformed or overbroad copy altogether. The response is reconstructed
// from the approved fields and never contains the grant or record metadata.
function project(snapshot, permission, epoch, term) {
  const row = snapshot.data();
  if (
    !permission ||
    !validId(snapshot.id) ||
    row.recordId !== snapshot.id ||
    row.grant !== permission.grant ||
    row.teacherEpoch !== epoch ||
    row.statistics !== permission.statistics ||
    Object.keys(row).some(key => !allowedFields.has(key)) ||
    typeof row.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
    !(
      row.createdAt?.toMillis?.() >= term.starts &&
      row.updatedAt?.toMillis?.() < term.ends &&
      row.createdAt.toMillis() <= row.updatedAt.toMillis()
    )
  )
    return null;
  const date = Date.parse(row.date + 'T00:00:00Z');
  if (
    !Number.isFinite(date) ||
    new Date(date).toISOString().slice(0, 10) !== row.date ||
    date < term.starts ||
    date >= term.ends
  )
    return null;
  const record = {
    recordId: row.recordId,
    authorUid: row.authorUid,
    date: row.date,
    statistics: row.statistics,
  };
  if (Object.hasOwn(row, 'color')) {
    if (!permission.color || typeof row.color !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(row.color))
      return null;
    record.color = row.color;
  }
  if (Object.hasOwn(row, 'emotions')) {
    if (
      !permission.emotions ||
      !Array.isArray(row.emotions) ||
      row.emotions.length < 1 ||
      row.emotions.length > 7 ||
      !row.emotions.every(
        item =>
          typeof item === 'string' &&
          item.trim() &&
          item.length <= 30 &&
          !item.includes('\uE000mind-color:'),
      )
    )
      return null;
    record.emotions = [...row.emotions];
  }
  return record.color || record.emotions ? record : null;
}

async function studentPermissions({ auth, db }, tx, ids, classId, epoch, now) {
  const approved = new Map();
  // Auth accepts at most 100 account identifiers at a time. Group Firestore
  // reads by author, so a student with many records is checked only once.
  for (let offset = 0; offset < ids.length; offset += 100) {
    const group = ids.slice(offset, offset + 100);
    const { users } = await auth.getUsers(group.map(uid => ({ uid })));
    const accounts = new Map(users.map(user => [user.uid, user]));
    const docs = await tx.getAll(
      ...group.flatMap(uid => [
        db.doc('classes/' + classId + '/members/' + uid),
        db.doc('users/' + uid + '/enrollments/' + classId),
        accountGateRef(db, uid),
        db.doc('studentConsents/' + uid),
      ]),
    );
    for (const [index, uid] of group.entries()) {
      const user = accounts.get(uid);
      if (!user || user.disabled || user.customClaims?.role !== 'student') continue;
      const [member, mirror, gate, policy] = docs
        .slice(index * 4, index * 4 + 4)
        .map(doc => doc.data());
      const permission = policy?.autoShare;
      if (
        !active(member, mirror, 'student', classId) ||
        !accountGateAllows(
          { ...user.customClaims, uid, auth_time: Math.floor(now / 1000) + 1 },
          gate,
        ) ||
        !isConsentActive(policy, 'teacher', now) ||
        !permission ||
        permission.classId !== classId ||
        permission.teacherEpoch !== epoch ||
        !sameMembership(permission.memberSince, member) ||
        !uuid(permission.grant) ||
        !['color', 'emotions', 'statistics'].every(key => typeof permission[key] === 'boolean')
      )
        continue;
      approved.set(uid, permission);
    }
  }
  return approved;
}

function fail(status) {
  throw Object.assign(new Error('AUTO_SHARE_REQUEST'), { status });
}
async function loadRecords(services, identity, classId) {
  const { auth, db } = services;
  const teacher = await auth.getUser(identity.uid);
  if (
    teacher.uid !== identity.uid ||
    teacher.disabled ||
    teacher.customClaims?.role !== 'teacher' ||
    teacher.customClaims.accessVersion !== identity.accessVersion
  )
    fail(403);
  const room = db.doc('classes/' + classId);
  return db.runTransaction(async tx => {
    await verifyAccountAccess(db, identity, tx);
    const [classDoc, member, mirror, lock] = await tx.getAll(
      room,
      room.collection('members').doc(identity.uid),
      db.doc('users/' + identity.uid + '/enrollments/' + classId),
      accountManagementLock(db),
    );
    const group = classDoc.data(),
      epoch = group?.consentEpoch ?? 0;
    if (lock.exists) fail(409);
    if (
      !group ||
      (group.status ?? 'active') !== 'active' ||
      !Number.isSafeInteger(epoch) ||
      epoch < 0 ||
      !active(member.data(), mirror.data(), 'teacher', classId)
    )
      fail(403);
    const now = Date.now(),
      term = consentTerm(now);
    const copies = await tx.get(room.collection('autoRecords').where('teacherEpoch', '==', epoch));
    const ids = [...new Set(copies.docs.map(doc => doc.data().authorUid).filter(validId))];
    const permissions = await studentPermissions(services, tx, ids, classId, epoch, now);
    const records = copies.docs
      .map(doc => project(doc, permissions.get(doc.data().authorUid), epoch, term))
      .filter(Boolean);
    if (Date.now() >= term.ends) fail(409);
    return { records, expiresAt: term.ends };
  });
}

async function classInput(request) {
  const reader = request.body?.getReader();
  if (!reader) fail(400);
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) {
        await reader.cancel();
        fail(400);
      }
      chunks.push(value);
    }
    const body = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (!body || Object.keys(body).length !== 1 || !validId(body.classId)) fail(400);
    return body.classId;
  } catch {
    fail(400);
  }
}
const codes = {
  400: 'INVALID_REQUEST',
  401: 'AUTH_REQUIRED',
  403: 'CLASS_ACCESS_REQUIRED',
  405: 'METHOD_NOT_ALLOWED',
  409: 'ACCESS_CHANGED',
  503: 'SERVER_UNAVAILABLE',
};
function json(status, body) {
  return Response.json(body ?? { error: { code: codes[status] } }, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...(status === 405 ? { Allow: 'POST' } : {}) },
  });
}

export function createAutoSharingHandler({ servicesFactory = getFirebaseAdminServices } = {}) {
  return async request => {
    try {
      if (request.method !== 'POST') return json(405);
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        return json(403);
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || ''))
        return json(400);
      const bearer = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/);
      if (!bearer) return json(401);
      const identity = await verifyFirebaseToken(bearer[1], { servicesFactory });
      if (identity.role !== 'teacher') return json(403);
      const classId = await classInput(request);
      return json(200, await loadRecords(servicesFactory(), identity, classId));
    } catch (error) {
      return json(Object.hasOwn(codes, error?.status) ? error.status : 503);
    }
  };
}
