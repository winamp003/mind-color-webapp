import { FieldValue } from 'firebase-admin/firestore';
import { isConsentActive } from '../src/consent-policy.js';
import { activeAutoShare } from '../src/auto-sharing.js';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess } from './account-access.mjs';

const notices = {
  AUTH_REQUIRED: '로그인 후 다시 시도해 주세요.',
  FORBIDDEN: '학생 본인의 개인 기록만 삭제할 수 있어요.',
  INVALID_REQUEST: '삭제할 기록을 확인해 주세요.',
  WITHDRAW_REQUIRED: '모든 학급의 공유와 제출을 먼저 철회해 주세요.',
  NOT_CONFIGURED: '기록 삭제 서버 설정을 확인해 주세요.',
  DELETE_UNAVAILABLE: '기록을 삭제하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
};

export class RecordDeleteError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code) => {
  throw new RecordDeleteError(status, code);
};
const validRecordId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const BODY_LIMIT = 2048;
// Counts bytes while reading, so a body sent without Content-Length (chunked) is capped too.
async function readJsonBody(request) {
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'INVALID_REQUEST');
  const chunks = [];
  let size = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > BODY_LIMIT) {
      await reader.cancel();
      fail(400, 'INVALID_REQUEST');
    }
    chunks.push(next.value);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    fail(400, 'INVALID_REQUEST');
  }
}
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });

export function createRecordDeleteHandler({ verifyToken, deleteRecord }) {
  return async request => {
    try {
      if (request.method !== 'POST')
        return json(
          405,
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST 요청만 사용할 수 있어요.' } },
          { Allow: 'POST' },
        );
      const origin = new URL(request.url).origin;
      if (
        request.headers.get('origin') !== origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        fail(403, 'FORBIDDEN');
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || ''))
        fail(400, 'INVALID_REQUEST');
      const length = Number(request.headers.get('content-length') || 0);
      if (length > BODY_LIMIT) fail(400, 'INVALID_REQUEST');
      const bearer = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/);
      if (!bearer) fail(401, 'AUTH_REQUIRED');
      let identity;
      try {
        identity = await verifyToken(bearer[1]);
      } catch (error) {
        if (error?.status === 503) fail(503, 'NOT_CONFIGURED');
        fail(401, 'AUTH_REQUIRED');
      }
      if (!identity?.uid || identity.role !== 'student') fail(403, 'FORBIDDEN');
      const body = await readJsonBody(request);
      if (
        !body ||
        Object.keys(body).sort().join(',') !== 'recordId' ||
        !validRecordId(body.recordId)
      )
        fail(400, 'INVALID_REQUEST');
      const result = await deleteRecord({ uid: identity.uid, recordId: body.recordId }, identity);
      return json(200, { deleted: true, alreadyDeleted: Boolean(result?.alreadyDeleted) });
    } catch (error) {
      const known =
        error instanceof RecordDeleteError
          ? error
          : error?.code === 'AUTH_REQUIRED'
            ? new RecordDeleteError(401, 'AUTH_REQUIRED')
            : error?.code === 'WITHDRAW_REQUIRED'
              ? new RecordDeleteError(409, 'WITHDRAW_REQUIRED')
              : new RecordDeleteError(503, 'DELETE_UNAVAILABLE');
      return json(known.status, {
        error: { code: known.code, message: notices[known.code] || notices.DELETE_UNAVAILABLE },
      });
    }
  };
}

// Query only the metadata needed for deletion, never an unrelated student's
// expressions. The same record ID can appear under more than one owner.
async function removeInactiveCopies(db, tx, uid, recordId) {
  const matches = await tx.get(
    db
      .collectionGroup('autoRecords')
      .where('recordId', '==', recordId)
      .select('authorUid', 'grant', 'teacherEpoch'),
  );
  const own = matches.docs.filter(doc => {
    const [collection, , type, id, ...extra] = doc.ref.path.split('/');
    return (
      collection === 'classes' &&
      type === 'autoRecords' &&
      id === recordId &&
      !extra.length &&
      doc.data().authorUid === uid
    );
  });
  if (!own.length) return;
  const policy = (await tx.get(db.doc('studentConsents/' + uid))).data();
  if (isConsentActive(policy, 'teacher') && policy.autoShare) {
    const { classId, grant } = policy.autoShare;
    const copy = own.find(
      doc =>
        doc.ref.path === 'classes/' + classId + '/autoRecords/' + recordId &&
        doc.data().grant === grant,
    );
    if (copy) {
      const [room, member, mirror] = (
        await tx.getAll(
          db.doc('classes/' + classId),
          db.doc('classes/' + classId + '/members/' + uid),
          db.doc('users/' + uid + '/enrollments/' + classId),
        )
      ).map(snapshot => snapshot.data());
      const scope = {
        classId,
        teacherEpoch: room?.consentEpoch ?? 0,
        memberSince: member?.updatedAt ?? null,
        active:
          !!room &&
          (room.status ?? 'active') === 'active' &&
          member?.role === 'student' &&
          member.status === 'active' &&
          mirror?.role === 'student' &&
          mirror.status === 'active' &&
          (mirror.classId ?? classId) === classId,
      };
      if (
        copy.data().teacherEpoch === scope.teacherEpoch &&
        activeAutoShare({ ...policy.choices, autoShare: policy.autoShare }, scope)
      )
        fail(409, 'WITHDRAW_REQUIRED');
    }
  }
  for (const copy of own) {
    tx.delete(copy.ref);
    tx.set(db.doc('classes/' + copy.ref.path.split('/')[1] + '/autoFeed/status'), {
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

export function firebaseRecordDeleteDependencies({
  servicesFactory = getFirebaseAdminServices,
} = {}) {
  return {
    verifyToken: token => verifyFirebaseToken(token, { servicesFactory }),
    async deleteRecord({ uid, recordId }, identity) {
      if (identity?.uid !== uid || identity.role !== 'student') fail(403, 'FORBIDDEN');
      const { db } = servicesFactory();
      const privateReference = db.doc(`privateRecords/${uid}/records/${recordId}`);
      return db.runTransaction(async transaction => {
        await verifyAccountAccess(db, identity, transaction);
        const original = await transaction.get(privateReference);
        if (!original.exists) return { alreadyDeleted: true };
        if (original.data()?.authorUid !== uid) fail(403, 'FORBIDDEN');
        const sharedQuery = db.collectionGroup('sharedRecords').where('recordId', '==', recordId);
        const submissionQuery = db.collectionGroup('submissions').where('recordId', '==', recordId);
        const shared = await transaction.get(sharedQuery);
        const submissions = await transaction.get(submissionQuery);
        const activeShare = shared.docs.some(item => item.data()?.authorUid === uid);
        const activeSubmission = submissions.docs.some(
          item => item.data()?.authorUid === uid && item.data()?.active === true,
        );
        if (activeShare || activeSubmission) fail(409, 'WITHDRAW_REQUIRED');
        await removeInactiveCopies(db, transaction, uid, recordId);
        transaction.delete(privateReference);
        return { alreadyDeleted: false };
      });
    },
  };
}
