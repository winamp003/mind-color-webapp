// Firestore access for homeroom comments and hiding (server/homeroom-comments-core.mjs). Used by
// the staff-access server only after its token, role, membership and paper consent checks.
//
// homeroomComments/{studentUid}/items/{requestId}
//   classId, recordId, authorUid, epoch (class consentEpoch when written, kept for decision C2),
//   text, sticker?, createdAt, hidden (false; true after hiding), hiddenAt?, hiddenBy?
// hiddenComments/{id}  server-only archive of hidden text and sticker (Rules deny every client)
// Every write is one transaction with its staffAccessLogs or staffChanges entry (no content).
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { classFail } from './class-management-core.mjs';

const millis = value => value?.toMillis?.() ?? null;

export function homeroomCommentDependencies({ db, now = Date.now }) {
  const items = uid => db().collection('homeroomComments').doc(uid).collection('items');
  async function record(uid, recordId) {
    const store = db();
    const [snapshot] = await store.getAll(
      store.collection('privateRecords').doc(uid).collection('records').doc(recordId),
      { fieldMask: ['authorUid', 'date', 'createdAt'] },
    );
    if (!snapshot.exists) return null;
    const data = snapshot.data();
    // The date and creation time decide whether the record is inside the read window.
    return {
      authorUid: data.authorUid,
      date: data.date,
      createdAt: data.createdAt?.toMillis?.() ?? null,
    };
  }
  // The comments of one student written in one class. Equality on one field: no composite index.
  async function comments(uid, classId) {
    const snapshot = await items(uid).where('classId', '==', classId).limit(1000).get();
    return snapshot.docs.map(doc => {
      const data = doc.data();
      return { ...data, id: doc.id, createdAt: millis(data.createdAt) };
    });
  }
  async function addComment({ uid, requestId, comment, log }) {
    const store = db();
    const ref = items(uid).doc(requestId);
    const logRef = store.collection('staffAccessLogs').doc();
    return store.runTransaction(async transaction => {
      const [existing, room] = await Promise.all([
        transaction.get(ref),
        transaction.get(store.collection('classes').doc(comment.classId)),
      ]);
      if (existing.exists) {
        const data = existing.data();
        return { created: false, comment: { ...data, createdAt: millis(data.createdAt) } };
      }
      const at = now();
      const stored = {
        ...comment,
        epoch: room.data()?.consentEpoch || 0,
        hidden: false,
        createdAt: Timestamp.fromMillis(at),
      };
      transaction.create(ref, stored);
      transaction.create(logRef, { ...log, id: logRef.id, at });
      return { created: true, comment: { ...stored, createdAt: at } };
    });
  }
  async function hideComment({
    kind,
    classId,
    uid,
    commentId,
    feedbackId,
    noteId,
    actorUid,
    decide,
  }) {
    const store = db();
    const header = kind === 'copy' ? store.doc(`classes/${classId}/feedback/${feedbackId}`) : null;
    const ref =
      kind === 'record'
        ? items(uid).doc(commentId)
        : noteId
          ? header.collection('notes').doc(noteId)
          : header;
    const archive = store.collection('hiddenComments').doc();
    const change = store.collection('staffChanges').doc();
    return store.runTransaction(async transaction => {
      const [snapshot, parent] = await Promise.all([
        transaction.get(ref),
        header && noteId ? transaction.get(header) : Promise.resolve(null),
      ]);
      const data = snapshot.exists ? snapshot.data() : null;
      // A note belongs to the copy of its parent feedback document.
      if (header && noteId && !parent?.exists) classFail(404, 'COMMENT_NOT_FOUND');
      if (decide(data) === 'already') return { already: true };
      const at = now();
      const owner = kind === 'record' ? uid : (parent?.data() || data).studentUid || null;
      const target = kind === 'record' ? 'record' : (parent?.data() || data).targetType || 'copy';
      transaction.create(archive, {
        id: archive.id,
        kind: target,
        path: ref.path,
        classId,
        studentUid: owner,
        authorUid: data.authorUid,
        text: typeof data.text === 'string' ? data.text : '',
        ...(typeof data.sticker === 'string' ? { sticker: data.sticker } : {}),
        createdAt: data.createdAt ?? null,
        hiddenAt: at,
        hiddenBy: actorUid,
      });
      transaction.update(ref, {
        text: '',
        sticker: FieldValue.delete(),
        hidden: true,
        hiddenAt: Timestamp.fromMillis(at),
        hiddenBy: actorUid,
      });
      transaction.create(change, {
        id: change.id,
        type: 'comment-hide',
        actorUid,
        targetUid: owner,
        classId,
        summary: { kind: target },
        at,
      });
      return { already: false };
    });
  }
  return { record, comments, addComment, hideComment };
}
