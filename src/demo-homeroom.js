// DEV-only: the homeroom comments and "우리 반 한눈에" of the staff-access server, in memory, for
// the teacher demo (src/demo-staff.js). Synthetic people and text only; nothing is sent or stored.
// It answers like the real server (server/homeroom-comments-core.mjs): the same input checks, the
// same visibility rule (comments of this class only, hidden ones never returned) and author-only
// hiding.
import { normalizeFeedbackInput, isFeedbackSticker } from './feedback-notes.js';
import { getTeacherPeriod } from './teacher-dashboard.js';

const reply = (data, status = 200) => Response.json(data, { status });
const HOUR = 3600000;

export function createHomeroomDemo({ now = Date.now } = {}) {
  let comments = null;
  // Two synthetic comments on records of the first student of the homeroom class: one by the demo
  // teacher (it can be hidden) and one by an earlier homeroom teacher of the same class.
  function seed(records) {
    if (comments) return;
    const first = records['demo-class-1-s1'] || [];
    comments = [
      first[1] && {
        id: '0b0c8a52-1d2e-4c3f-9a4b-5c6d7e8f9a01',
        uid: 'demo-class-1-s1',
        classId: 'demo-class-1',
        recordId: first[1].id,
        authorUid: 'demo-teacher',
        text: '오늘 기록 잘 읽었어요. 이 색을 고른 이유가 궁금해요.',
        sticker: 'read',
        createdAt: now() - 26 * HOUR,
        hidden: false,
      },
      first[2] && {
        id: '0b0c8a52-1d2e-4c3f-9a4b-5c6d7e8f9a02',
        uid: 'demo-class-1-s1',
        classId: 'demo-class-1',
        recordId: first[2].id,
        authorUid: 'demo-teacher-earlier',
        text: '',
        sticker: 'cheer',
        createdAt: now() - 5 * 24 * HOUR,
        hidden: false,
      },
    ].filter(Boolean);
  }
  const view = (item, actorUid) => ({
    id: item.id,
    text: item.text,
    ...(isFeedbackSticker(item.sticker) ? { sticker: item.sticker } : {}),
    at: item.createdAt,
    mine: item.authorUid === actorUid,
  });
  function of(records, uid, classId, recordId, actorUid) {
    seed(records);
    return comments
      .filter(
        item =>
          item.uid === uid &&
          item.classId === classId &&
          item.recordId === recordId &&
          !item.hidden &&
          (item.text || item.sticker),
      )
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(item => view(item, actorUid));
  }
  // Returns a reply for the homeroom actions, or null for every other action.
  function handle(body, { me, records, students, consentOf, log }) {
    if (!['homeroom-summary', 'homeroom-comment', 'record-comment-hide'].includes(body.action))
      return null;
    seed(records);
    if (!me.homeroom.includes(body.classId)) return reply({ code: 'NOT_HOMEROOM' }, 403);
    const roster = students[body.classId] || [];
    if (body.action === 'homeroom-summary') {
      const range = getTeacherPeriod({ period: body.period, anchor: body.anchor });
      if (!range.valid) return reply({ code: 'INVALID_REQUEST' }, 400);
      const rows = roster
        .filter(row => consentOf(row.uid, 'homeroomRead'))
        .flatMap(row =>
          (records[row.uid] || [])
            .filter(r => r.date >= range.previousStart && r.date <= range.end)
            .map(r => ({
              id: r.id,
              sourceId: r.id,
              studentId: row.uid,
              date: r.date,
              color: r.color,
              colorName: r.colorName,
              emotions: r.emotions,
            })),
        );
      log({
        type: 'access',
        duty: 'homeroom',
        action: body.action,
        actorUid: me.uid,
        classId: body.classId,
        count: rows.length,
      });
      return {
        period: range.period,
        anchor: range.anchor,
        range: {
          start: range.start,
          end: range.end,
          previousStart: range.previousStart,
          previousEnd: range.previousEnd,
        },
        students: roster.map(row => ({
          uid: row.uid,
          name: row.name,
          number: row.number,
          label: row.label,
          consent: consentOf(row.uid, 'homeroomRead'),
        })),
        records: rows,
        truncated: false,
      };
    }
    const student = roster.find(row => row.uid === body.uid);
    if (!student) return reply({ code: 'STUDENT_NOT_FOUND' }, 404);
    if (body.action === 'record-comment-hide') {
      const item = comments.find(c => c.id === body.commentId && c.uid === body.uid);
      if (!item || item.classId !== body.classId) return reply({ code: 'COMMENT_NOT_FOUND' }, 404);
      if (item.authorUid !== me.uid) return reply({ code: 'NOT_COMMENT_AUTHOR' }, 403);
      if (!item.hidden) {
        Object.assign(item, { hidden: true, text: '', sticker: '' });
        log({
          type: 'comment-hide',
          actorUid: me.uid,
          targetUid: body.uid,
          classId: body.classId,
          summary: { kind: 'record' },
        });
      }
      return { hidden: true };
    }
    if (!consentOf(body.uid, 'homeroomRead')) return reply({ code: 'CONSENT_REQUIRED' }, 403);
    if (!(records[body.uid] || []).some(r => r.id === body.recordId))
      return reply({ code: 'RECORD_NOT_FOUND' }, 404);
    const input = normalizeFeedbackInput({ text: body.text, sticker: body.sticker });
    if (input.error) return reply({ code: 'INVALID_COMMENT' }, 400);
    const existing = comments.find(c => c.id === body.requestId && c.uid === body.uid);
    if (existing) return { comment: view(existing, me.uid), replayed: true };
    const item = {
      id: body.requestId,
      uid: body.uid,
      classId: body.classId,
      recordId: body.recordId,
      authorUid: me.uid,
      text: input.text,
      sticker: input.sticker,
      createdAt: now(),
      hidden: false,
    };
    comments.push(item);
    log({
      type: 'access',
      duty: 'homeroom',
      action: body.action,
      actorUid: me.uid,
      targetUid: body.uid,
      classId: body.classId,
      count: 1,
    });
    return { comment: view(item, me.uid), replayed: false };
  }
  return {
    handle,
    comments: of,
    reset() {
      comments = null;
    },
  };
}
