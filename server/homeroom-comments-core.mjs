// Homeroom comments and the class overview of "우리 반 기록" (추가 기능 1 + decision D1;
// docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md). Runs inside the staff-access server
// (server/staff-access-core.mjs), after its fresh token and latest Auth role check.
//
// homeroom-summary     → date, chosen colour and chosen emotion words of every record (private ones
//                        included) of the active students whose current-year paper consent has
//                        담임 열람, dated this school year and since the student joined the class. Each private original once; shared and submitted copies are not
//                        read here, so a record is never counted twice.
// homeroom-comment     → one immutable comment (text and/or one fixed sticker) on a record the
//                        homeroom may read. Stored at homeroomComments/{studentUid}/items/{requestId};
//                        the request id makes a retry return the same comment instead of a second one.
// record-comment-hide  → the author hides a comment on a private record.
// copy-comment-hide    → the author hides a comment on a shared or submitted copy
//                        (classes/{cid}/feedback/{fid} and its notes, user decision C1).
// Hiding moves the text and sticker into the server-only archive hiddenComments (Rules deny every
// client) and leaves an empty marker, so no client, the student included, can read hidden content.
// Content is never edited. Logs and change history keep who, when, class and student, never text.
import { classFail } from './class-management-core.mjs';
import { decodeRecordContent } from '../src/domain.js';
import { isFeedbackSticker, normalizeFeedbackInput } from '../src/feedback-notes.js';
import { getTeacherPeriod } from '../src/teacher-dashboard.js';
import { uuid, validId } from './staff-http.mjs';
import { clampRange, recordInWindow } from '../src/school-roster.js';

export const HOMEROOM_ACTIONS = Object.freeze({
  'homeroom-summary': ['action', 'classId', 'period', 'anchor'],
  'homeroom-comment': ['action', 'classId', 'uid', 'recordId', 'requestId', 'text', 'sticker'],
  'record-comment-hide': ['action', 'classId', 'uid', 'commentId'],
  'copy-comment-hide': ['action', 'classId', 'feedbackId', 'noteId'],
});
// Records read per student for the overview (current and previous period together).
export const SUMMARY_LIMIT = 200;
const SUMMARY_FIELDS = ['date', 'emotions', 'color', 'colorName'];
const invalid = () => classFail(400, 'INVALID_REQUEST');

// Text and sticker of a new comment, with the same limits as the shared-copy comments.
export function commentInput({ text, sticker } = {}) {
  if (typeof text !== 'string' || typeof sticker !== 'string') invalid();
  if (sticker && !isFeedbackSticker(sticker)) classFail(400, 'INVALID_COMMENT');
  const value = normalizeFeedbackInput({ text, sticker });
  if (value.error) classFail(400, 'INVALID_COMMENT');
  return { text: value.text, sticker: value.sticker };
}
// Called by staffAccessInput after the common shape check, before any account read.
export function homeroomInput(body) {
  const keys = HOMEROOM_ACTIONS[body.action];
  for (const key of ['recordId', 'feedbackId'])
    if (keys.includes(key) && !validId(body[key])) invalid();
  if (keys.includes('requestId') && !uuid(body.requestId)) invalid();
  if (keys.includes('commentId') && !uuid(body.commentId)) invalid();
  if (body.action === 'copy-comment-hide' && body.noteId !== '' && !uuid(body.noteId)) invalid();
  if (
    body.action === 'homeroom-summary' &&
    (!['day', 'week', 'month'].includes(body.period) ||
      typeof body.anchor !== 'string' ||
      !getTeacherPeriod({ period: body.period, anchor: body.anchor }).valid)
  )
    invalid();
  if (body.action === 'homeroom-comment') commentInput(body);
  return body;
}

const millis = value =>
  typeof value === 'number'
    ? value
    : typeof value?.toMillis === 'function'
      ? value.toMillis()
      : null;
// What a teacher screen receives: no author id, class, epoch or archive fields.
export function commentView(comment, actorUid) {
  return {
    id: comment.id,
    text: typeof comment.text === 'string' ? comment.text : '',
    ...(isFeedbackSticker(comment.sticker) ? { sticker: comment.sticker } : {}),
    at: millis(comment.createdAt),
    mine: Boolean(actorUid) && comment.authorUid === actorUid,
  };
}
const byTime = (a, b) =>
  (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER) ||
  String(a.id).localeCompare(String(b.id));
// One rule for both comment paths (shared-copy feedback and private records; user decision C2 is
// still open): whoever passes the path's consent check now sees every comment written in that
// class, a previous teacher's included. For private records that check is the current-year paper
// consent, which is not tied to one teacher. A comment belongs to the class it was written in, so
// after a class move the new homeroom does not see it (the student still does). Hidden comments
// carry no content and are left out.
export function visibleComments(list, classId, actorUid) {
  return (Array.isArray(list) ? list : [])
    .filter(
      item =>
        item &&
        item.classId === classId &&
        item.hidden !== true &&
        (typeof item.text === 'string' && item.text.trim() !== ''
          ? true
          : isFeedbackSticker(item.sticker)),
    )
    .map(item => commentView(item, actorUid))
    .sort(byTime);
}
// A retried request (same request id) must describe the very same comment.
export function sameComment(stored, intended) {
  return Boolean(
    stored &&
    stored.classId === intended.classId &&
    stored.recordId === intended.recordId &&
    stored.authorUid === intended.authorUid &&
    stored.text === intended.text &&
    (stored.sticker || '') === (intended.sticker || '') &&
    stored.hidden !== true,
  );
}
// Only the author may hide a comment, and only while still a current teacher of the class (checked
// before this). A private-record comment must also belong to that class. Hiding twice is harmless.
export function hideDecision(comment, { actorUid, classId } = {}) {
  if (!comment || (classId !== undefined && comment.classId !== classId))
    classFail(404, 'COMMENT_NOT_FOUND');
  if (!actorUid || comment.authorUid !== actorUid) classFail(403, 'NOT_COMMENT_AUTHOR');
  return comment.hidden === true ? 'already' : 'hide';
}

const hex = value => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '');
// One overview row per private original: the student-chosen colour and words only.
export function summaryRow(uid, stored) {
  const record = decodeRecordContent(stored);
  const color = hex(record.color);
  return {
    id: String(record.id),
    sourceId: String(record.id),
    studentId: uid,
    date: record.date,
    color,
    colorName: color && typeof record.colorName === 'string' ? record.colorName.slice(0, 30) : '',
    emotions: (Array.isArray(record.emotions) ? record.emotions : [])
      .filter(word => typeof word === 'string' && word)
      .slice(0, 7),
  };
}

async function homeroomSummary(deps, actor, body, helpers) {
  const classroom = await helpers.homeroomRoom(deps, actor, body.classId);
  const range = getTeacherPeriod({ period: body.period, anchor: body.anchor });
  const students = await helpers.consentedStudents(deps, classroom.id, 'homeroomRead');
  const rows = [];
  let truncated = false;
  for (const student of students.filter(row => row.consent)) {
    // Only this school year and only since the student joined this class (readWindow).
    const own = clampRange({ from: range.previousStart, to: range.end }, student.scope);
    if (!own) continue;
    const list = await deps.records(student.uid, own, {
      full: false,
      select: SUMMARY_FIELDS,
      limit: SUMMARY_LIMIT,
    });
    if (list.length >= SUMMARY_LIMIT) truncated = true;
    rows.push(
      ...list
        .filter(record => recordInWindow(record, { ...student.scope, ...own }))
        .map(record => summaryRow(student.uid, record)),
    );
  }
  await deps.log({
    actorUid: actor.identity.uid,
    duty: 'homeroom',
    action: body.action,
    classId: classroom.id,
    targetUid: null,
    count: rows.length,
  });
  return {
    classroom,
    period: range.period,
    anchor: range.anchor,
    range: {
      start: range.start,
      end: range.end,
      previousStart: range.previousStart,
      previousEnd: range.previousEnd,
    },
    students: students.map(row => ({ ...helpers.studentView(row), consent: row.consent })),
    records: rows,
    truncated,
  };
}

async function homeroomComment(deps, actor, body, helpers) {
  await helpers.homeroomRoom(deps, actor, body.classId);
  const students = await helpers.consentedStudents(deps, body.classId, 'homeroomRead');
  const student = students.find(row => row.uid === body.uid);
  if (!student) classFail(404, 'STUDENT_NOT_FOUND');
  if (!student.consent) classFail(403, 'CONSENT_REQUIRED');
  const { text, sticker } = commentInput(body);
  const record = await deps.record(body.uid, body.recordId);
  // A record from before the student joined this class or from another school year is not one the
  // homeroom may read, so it cannot be commented on either.
  if (!record || record.authorUid !== body.uid || !recordInWindow(record, student.scope))
    classFail(404, 'RECORD_NOT_FOUND');
  const comment = {
    classId: body.classId,
    recordId: body.recordId,
    authorUid: actor.identity.uid,
    text,
    ...(sticker ? { sticker } : {}),
  };
  // Creates the comment and its access log entry together, or returns the stored comment when this
  // request id was already used (a retry after a lost answer).
  const result = await deps.addComment({
    uid: body.uid,
    requestId: body.requestId,
    comment,
    log: {
      actorUid: actor.identity.uid,
      duty: 'homeroom',
      action: body.action,
      classId: body.classId,
      targetUid: body.uid,
      count: 1,
    },
  });
  if (!result.created && !sameComment(result.comment, comment))
    classFail(409, 'REQUEST_ID_CONFLICT');
  return {
    comment: commentView({ ...result.comment, id: body.requestId }, actor.identity.uid),
    replayed: !result.created,
  };
}

async function hideComment(deps, actor, body, helpers) {
  // A current teacher of the class (homeroom membership) who wrote the comment. Subject teachers
  // and temporary administrators hold no membership and never author comments.
  await helpers.homeroomRoom(deps, actor, body.classId);
  const onRecord = body.action === 'record-comment-hide';
  const actorUid = actor.identity.uid;
  const result = await deps.hideComment({
    kind: onRecord ? 'record' : 'copy',
    classId: body.classId,
    ...(onRecord
      ? { uid: body.uid, commentId: body.commentId }
      : { feedbackId: body.feedbackId, noteId: body.noteId }),
    actorUid,
    decide: comment =>
      hideDecision(comment, { actorUid, classId: onRecord ? body.classId : undefined }),
  });
  return { hidden: true, already: result?.already === true };
}

export function handleHomeroomAction(deps, actor, body, helpers) {
  if (body.action === 'homeroom-summary') return homeroomSummary(deps, actor, body, helpers);
  if (body.action === 'homeroom-comment') return homeroomComment(deps, actor, body, helpers);
  return hideComment(deps, actor, body, helpers);
}
