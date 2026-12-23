// 담임 소통, 우리 반 한눈에, hiding a mis-sent comment and the student privacy wording
// (docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md). Synthetic people and text only. Firestore
// Rules for these paths are in tests/rules/firestore.test.js (Emulator).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleStaffAccess, staffAccessInput } from '../server/staff-access-core.mjs';
import {
  commentView,
  hideDecision,
  sameComment,
  summaryRow,
  visibleComments,
} from '../server/homeroom-comments-core.mjs';
import {
  feedbackThread,
  homeroomCommentsByRecord,
  mergeFeedbackThreads,
} from '../src/feedback-notes.js';
import {
  buildHomeroomOverview,
  periodStartsAfter,
  shiftOverviewAnchor,
} from '../src/homeroom-overview.js';
import { getTeacherPeriod } from '../src/teacher-dashboard.js';
import {
  homeroomStudentLines,
  renderHomeroomOverview,
  renderRecordTalk,
} from '../src/views/homeroom-duty.js';
import { renderFeedbackThread, renderTeacherTalk } from '../src/views/feedback-notes.js';
import { renderStaffHistory } from '../src/views/staff-admin.js';
import { createStaffAccessController } from '../src/staff-access.js';
import {
  HELP_LINE_OFF,
  HELP_LINE_ON,
  STAFF_READ_NOTE,
  helpRequestLine,
  privacyText,
  setHelpRequestsMode,
  setStaffDutiesMode,
  staffDutiesMode,
} from '../src/privacy-text.js';
import { REFLECTION_VISIBILITY, reflectionWording } from '../src/student-history.js';

const now = Date.UTC(2026, 11, 20, 3); // 2026-12-20 12:00 KST
const C1 = '0b0c8a52-1d2e-4c3f-9a4b-5c6d7e8f9a01';
const C2 = '0b0c8a52-1d2e-4c3f-9a4b-5c6d7e8f9a02';
const R1 = '1b0c8a52-1d2e-4c3f-9a4b-5c6d7e8f9a01';
const R2 = '1b0c8a52-1d2e-4c3f-9a4b-5c6d7e8f9a02';
const room = { id: 'c1', name: '가상 2-1', grade: 11, section: '1', year: 2026, status: 'active' };
const homeroomTeacher = { identity: { uid: 't1', role: 'teacher' } };
const tempAdmin = { identity: { uid: 't2', role: 'teacher' } };
const subjectTeacher = { identity: { uid: 't3', role: 'teacher' } };
const SECRET = '비공개 본문은 기록에 남지 않아야 해요';
const records = {
  s1: [
    {
      id: 'r1',
      date: '2026-12-19',
      title: '비공개 제목',
      body: SECRET,
      color: '#A8BFCF',
      colorName: '하늘',
      emotions: ['편안해요'],
    },
    {
      id: 'r2',
      date: '2026-12-10',
      title: '지난주',
      body: SECRET,
      color: '#E0C57D',
      colorName: '노랑',
      emotions: ['설레요'],
    },
    {
      id: 'r3',
      date: '2026-11-01',
      title: '오래된 기록',
      body: SECRET,
      color: '#E0C57D',
      colorName: '노랑',
      emotions: ['설레요'],
    },
  ],
  s2: [
    {
      id: 'r9',
      date: '2026-12-19',
      title: '동의서 없음',
      body: SECRET,
      color: '#000000',
      colorName: '검정',
      emotions: ['속상해요'],
    },
  ],
};
const consentOf = homeroomRead => ({
  schoolYear: 2026,
  receivedOn: '2026-03-02',
  items: { homeroomRead, subjectEmotion: false, aiEvaluation: false, emotionWorksheet: false },
});

function fixture({ consent = true } = {}) {
  const logs = [],
    reads = [],
    hides = [];
  const stored = new Map([
    // A comment written while s1 was in another class: the homeroom of c1 never sees it.
    [
      's1/' + C2,
      {
        uid: 's1',
        id: C2,
        classId: 'c-old',
        recordId: 'r1',
        authorUid: 't-old',
        text: '예전 반에서 남긴 말',
        hidden: false,
        createdAt: now - 1000,
      },
    ],
  ]);
  const copies = new Map([
    [
      'shared_r1/',
      { authorUid: 't1', studentUid: 's1', targetType: 'shared', text: '공유본 소통' },
    ],
  ]);
  const deps = {
    now: () => now,
    assignment: async uid => ({
      subjects: uid === 't3' ? [{ subject: '전기전자', classIds: ['c1'] }] : [],
      counselor: false,
      tempAdmin: uid === 't2' ? { startsOn: '2026-12-01', endsOn: '2026-12-31' } : null,
    }),
    classes: async () => [room],
    teacherClass: async (uid, classId) => ({
      classroom: uid === 't1' && classId === 'c1' ? room : null,
      member: uid === 't1' ? { role: 'teacher', status: 'active' } : null,
      mirror: uid === 't1' ? { role: 'teacher', status: 'active', classId } : null,
    }),
    classStudents: async classId =>
      classId === 'c1'
        ? [
            { uid: 's1', name: '가상 학생 가', number: 1, label: '2학년 1반 1번' },
            { uid: 's2', name: '가상 학생 나', number: 2, label: '2학년 1반 2번' },
          ]
        : [],
    paperConsents: async () =>
      new Map([
        ['s1', consentOf(consent)],
        ['s2', consentOf(false)],
      ]),
    records: async (uid, range, options) => {
      reads.push({ uid, range, options });
      return (records[uid] || []).filter(r => r.date >= range.from && r.date <= range.to);
    },
    reflections: async () => [],
    comments: async (uid, classId) =>
      [...stored.values()].filter(item => item.uid === uid && item.classId === classId),
    // The Firestore dependency returns the author, date and creation time (window check).
    record: async (uid, recordId) => {
      const found = (records[uid] || []).find(r => r.id === recordId);
      return found
        ? { authorUid: uid, date: found.date, createdAt: found.createdAt ?? null }
        : null;
    },
    addComment: async ({ uid, requestId, comment, log }) => {
      const key = uid + '/' + requestId;
      if (stored.has(key)) return { created: false, comment: stored.get(key) };
      const value = { ...comment, uid, id: requestId, epoch: 0, hidden: false, createdAt: now };
      stored.set(key, value);
      logs.push(log);
      return { created: true, comment: value };
    },
    hideComment: async ({
      kind,
      uid,
      commentId,
      feedbackId,
      noteId,
      classId,
      actorUid,
      decide,
    }) => {
      const target =
        kind === 'record'
          ? stored.get(uid + '/' + commentId)
          : copies.get(feedbackId + '/' + noteId);
      if (decide(target ? { ...target } : null) === 'already') return { already: true };
      Object.assign(target, { text: '', sticker: undefined, hidden: true });
      hides.push({ kind, classId, actorUid });
      return { already: false };
    },
    duties: async () => ({}),
    log: async entry => logs.push(entry),
  };
  const send = (body, who = homeroomTeacher) =>
    handleStaffAccess(deps, who, staffAccessInput(body));
  return { deps, logs, reads, hides, stored, copies, send };
}
const comment = (fields = {}) => ({
  action: 'homeroom-comment',
  classId: 'c1',
  uid: 's1',
  recordId: 'r1',
  requestId: R1,
  text: '오늘 기록 잘 읽었어요.',
  sticker: 'read',
  ...fields,
});

test('homeroom requests carry only fixed fields and a valid comment', () => {
  for (const body of [
    comment({ requestId: 'not-a-uuid' }),
    comment({ recordId: '../r1' }),
    comment({ text: 1 }),
    { ...comment(), authorUid: 't9' },
    { action: 'homeroom-summary', classId: 'c1', period: 'year', anchor: '2026-12-20' },
    { action: 'homeroom-summary', classId: 'c1', period: 'week', anchor: '2026-13-40' },
    { action: 'record-comment-hide', classId: 'c1', uid: 's1', commentId: 'x' },
    { action: 'copy-comment-hide', classId: 'c1', feedbackId: 'shared_r1', noteId: 'note-1' },
    { action: 'copy-comment-hide', classId: 'c1', feedbackId: 'a/b', noteId: '' },
  ])
    assert.throws(() => staffAccessInput(body), { status: 400, code: 'INVALID_REQUEST' });
  for (const body of [
    comment({ sticker: 'sad' }),
    comment({ text: '', sticker: '' }),
    comment({ text: '   ', sticker: '' }),
    comment({ text: 'x'.repeat(1001) }),
  ])
    assert.throws(() => staffAccessInput(body), { status: 400, code: 'INVALID_COMMENT' });
  assert.doesNotThrow(() => staffAccessInput(comment({ text: '', sticker: 'pat' })));
  assert.doesNotThrow(() => staffAccessInput(comment({ text: 'x'.repeat(1000), sticker: '' })));
  assert.doesNotThrow(() =>
    staffAccessInput({
      action: 'copy-comment-hide',
      classId: 'c1',
      feedbackId: 'submission-v2_a|b',
      noteId: C1,
    }),
  );
});

test('only the homeroom teacher of the class writes, for a consenting student, on their record', async () => {
  const { send, stored } = fixture();
  await assert.rejects(send(comment(), subjectTeacher), { status: 403, code: 'NOT_HOMEROOM' });
  await assert.rejects(send(comment(), tempAdmin), { status: 403, code: 'NOT_HOMEROOM' });
  await assert.rejects(send(comment({ classId: 'c9' })), { status: 403, code: 'NOT_HOMEROOM' });
  await assert.rejects(send(comment({ uid: 's7' })), { status: 404, code: 'STUDENT_NOT_FOUND' });
  await assert.rejects(send(comment({ uid: 's2', recordId: 'r9' })), {
    status: 403,
    code: 'CONSENT_REQUIRED',
  });
  // Another student's record id under this student, or a missing record.
  await assert.rejects(send(comment({ recordId: 'r9' })), {
    status: 404,
    code: 'RECORD_NOT_FOUND',
  });
  await assert.rejects(send(comment({ recordId: 'missing' })), {
    status: 404,
    code: 'RECORD_NOT_FOUND',
  });
  assert.equal(stored.size, 1);
  const withdrawn = fixture({ consent: false });
  await assert.rejects(withdrawn.send(comment()), { status: 403, code: 'CONSENT_REQUIRED' });
});

test('a retried request id returns the same comment; a different comment under it is refused', async () => {
  const { send, stored, logs } = fixture();
  const first = await send(comment());
  assert.deepEqual(first, {
    comment: { id: R1, text: '오늘 기록 잘 읽었어요.', sticker: 'read', at: now, mine: true },
    replayed: false,
  });
  const again = await send(comment());
  assert.equal(again.replayed, true);
  assert.deepEqual(again.comment, first.comment);
  assert.equal(stored.size, 2);
  await assert.rejects(send(comment({ text: '다른 말' })), {
    status: 409,
    code: 'REQUEST_ID_CONFLICT',
  });
  await assert.rejects(send(comment({ sticker: 'cheer' })), {
    status: 409,
    code: 'REQUEST_ID_CONFLICT',
  });
  // The access log names who, class and student, never the comment or the record.
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], {
    actorUid: 't1',
    duty: 'homeroom',
    action: 'homeroom-comment',
    classId: 'c1',
    targetUid: 's1',
    count: 1,
  });
  const text = JSON.stringify(logs);
  assert.doesNotMatch(text, /잘 읽었어요|read|비공개/);
  assert.equal(sameComment({ ...stored.get('s1/' + R1) }, { ...stored.get('s1/' + R1) }), true);
  assert.equal(
    sameComment({ ...stored.get('s1/' + R1), hidden: true }, stored.get('s1/' + R1)),
    false,
  );
});

test('comments are shown in the class they were written in; the temporary administrator only reads', async () => {
  const { send } = fixture();
  await send(comment());
  const view = await send({
    action: 'homeroom-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  const r1 = view.records.find(item => item.id === 'r1');
  // The comment from the student's previous class is not shown to this class's homeroom.
  assert.deepEqual(
    r1.comments.map(item => item.id),
    [R1],
  );
  assert.equal(r1.comments[0].mine, true);
  assert.equal('authorUid' in r1.comments[0], false);
  assert.equal('classId' in r1.comments[0], false);
  const browse = await send(
    { action: 'temp-admin-student', classId: 'c1', uid: 's1', month: '2026-12' },
    tempAdmin,
  );
  assert.deepEqual(
    browse.records.find(item => item.id === 'r1').comments.map(item => [item.id, item.mine]),
    [[R1, false]],
  );
  const html = renderRecordTalk(
    'browse',
    {},
    browse.records.find(item => item.id === 'r1'),
  );
  assert.match(html, /담임 선생님의 소통/);
  assert.doesNotMatch(html, /comment-hide|comment-open|<form/);
  // Pure rule: same class only, hidden and empty ones left out, oldest first.
  const list = [
    { id: 'b', classId: 'c1', authorUid: 't1', text: '두 번째', createdAt: 20 },
    { id: 'a', classId: 'c1', authorUid: 't0', text: '', sticker: 'pat', createdAt: 10 },
    { id: 'h', classId: 'c1', authorUid: 't1', text: '', hidden: true, createdAt: 5 },
    { id: 'e', classId: 'c1', authorUid: 't1', text: ' ', createdAt: 6 },
    { id: 'o', classId: 'c0', authorUid: 't1', text: '다른 반', createdAt: 1 },
  ];
  assert.deepEqual(visibleComments(list, 'c1', 't1'), [
    { id: 'a', text: '', sticker: 'pat', at: 10, mine: false },
    { id: 'b', text: '두 번째', at: 20, mine: true },
  ]);
  assert.deepEqual(commentView({ id: 'x', text: 'y', sticker: 'sad', createdAt: 1 }, ''), {
    id: 'x',
    text: 'y',
    at: 1,
    mine: false,
  });
});

test('only the author hides a comment; a second hide changes nothing', async () => {
  assert.throws(() => hideDecision(null, { actorUid: 't1', classId: 'c1' }), {
    status: 404,
    code: 'COMMENT_NOT_FOUND',
  });
  assert.throws(
    () => hideDecision({ classId: 'c0', authorUid: 't1' }, { actorUid: 't1', classId: 'c1' }),
    {
      status: 404,
      code: 'COMMENT_NOT_FOUND',
    },
  );
  assert.throws(
    () => hideDecision({ classId: 'c1', authorUid: 't0' }, { actorUid: 't1', classId: 'c1' }),
    {
      status: 403,
      code: 'NOT_COMMENT_AUTHOR',
    },
  );
  assert.equal(hideDecision({ authorUid: 't1' }, { actorUid: 't1' }), 'hide');
  assert.equal(hideDecision({ authorUid: 't1', hidden: true }, { actorUid: 't1' }), 'already');

  const { send, stored, hides, copies } = fixture();
  await send(comment());
  const hide = { action: 'record-comment-hide', classId: 'c1', uid: 's1', commentId: R1 };
  await assert.rejects(send(hide, subjectTeacher), { status: 403, code: 'NOT_HOMEROOM' });
  await assert.rejects(send(hide, tempAdmin), { status: 403, code: 'NOT_HOMEROOM' });
  // The comment of the previous class (another author) cannot be hidden from this class.
  await assert.rejects(send({ ...hide, commentId: C2 }), {
    status: 404,
    code: 'COMMENT_NOT_FOUND',
  });
  assert.deepEqual(await send(hide), { hidden: true, already: false });
  assert.deepEqual(await send(hide), { hidden: true, already: true });
  assert.equal(stored.get('s1/' + R1).text, '');
  assert.equal(stored.get('s1/' + R1).hidden, true);
  const view = await send({
    action: 'homeroom-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.deepEqual(view.records.find(item => item.id === 'r1').comments, []);
  // A comment on a shared copy: the same author rule.
  assert.deepEqual(
    await send({ action: 'copy-comment-hide', classId: 'c1', feedbackId: 'shared_r1', noteId: '' }),
    { hidden: true, already: false },
  );
  assert.equal(copies.get('shared_r1/').hidden, true);
  assert.deepEqual(
    hides.map(item => item.kind),
    ['record', 'copy'],
  );
  // A retry with the request id of a hidden comment is not treated as the same comment.
  await assert.rejects(send(comment()), { status: 409, code: 'REQUEST_ID_CONFLICT' });
});

test('우리 반 한눈에 reads only consenting students, the chosen colour and words, and logs a count', async () => {
  const { send, reads, logs } = fixture();
  const result = await send({
    action: 'homeroom-summary',
    classId: 'c1',
    period: 'week',
    anchor: '2026-12-20',
  });
  assert.deepEqual(
    reads.map(read => read.uid),
    ['s1'],
  );
  assert.deepEqual(reads[0].range, { from: '2026-12-07', to: '2026-12-20' });
  assert.equal(reads[0].options.full, false);
  assert.deepEqual(reads[0].options.select, ['date', 'emotions', 'color', 'colorName']);
  assert.deepEqual(
    result.records.map(row => row.id),
    ['r1', 'r2'],
  );
  assert.deepEqual(Object.keys(result.records[0]).sort(), [
    'color',
    'colorName',
    'date',
    'emotions',
    'id',
    'sourceId',
    'studentId',
  ]);
  assert.doesNotMatch(JSON.stringify(result), /비공개|SECRET/);
  assert.deepEqual(
    result.students.map(row => [row.uid, row.consent]),
    [
      ['s1', true],
      ['s2', false],
    ],
  );
  assert.deepEqual(logs.at(-1), {
    actorUid: 't1',
    duty: 'homeroom',
    action: 'homeroom-summary',
    classId: 'c1',
    targetUid: null,
    count: 2,
  });
  await assert.rejects(
    send(
      { action: 'homeroom-summary', classId: 'c1', period: 'week', anchor: '2026-12-20' },
      subjectTeacher,
    ),
    { status: 403, code: 'NOT_HOMEROOM' },
  );
  // A photo-only placeholder record has no colour and no words to count.
  assert.deepEqual(
    summaryRow('s1', {
      id: 'r4',
      date: '2026-12-17',
      color: '#E9ECE7',
      colorName: '\uE000mind-color:no-color',
      emotions: ['\uE000mind-color:omitted'],
    }),
    {
      id: 'r4',
      sourceId: 'r4',
      studentId: 's1',
      date: '2026-12-17',
      color: '',
      colorName: '',
      emotions: [],
    },
  );
});

const overviewData = () => ({
  period: 'week',
  anchor: '2026-12-20',
  students: [
    { uid: 's1', name: '가상 학생 가', label: '1번', consent: true },
    { uid: 's2', name: '가상 학생 나', label: '2번', consent: false },
    { uid: 's3', name: '가상 학생 다', label: '3번', consent: true },
  ],
  records: [
    {
      id: 'a',
      sourceId: 'a',
      studentId: 's1',
      date: '2026-12-19',
      color: '#A8BFCF',
      colorName: '하늘',
      emotions: ['편안해요'],
    },
    // The same original twice (an enlarged answer): counted once.
    {
      id: 'a',
      sourceId: 'a',
      studentId: 's1',
      date: '2026-12-19',
      color: '#A8BFCF',
      colorName: '하늘',
      emotions: ['편안해요'],
    },
    {
      id: 'b',
      sourceId: 'b',
      studentId: 's3',
      date: '2026-12-18',
      color: '#A8BFCF',
      colorName: '하늘',
      emotions: ['편안해요', '설레요'],
    },
    {
      id: 'c',
      sourceId: 'c',
      studentId: 's3',
      date: '2026-12-17',
      color: '#E0C57D',
      colorName: '노랑',
      emotions: ['설레요'],
    },
    {
      id: 'd',
      sourceId: 'd',
      studentId: 's3',
      date: '2026-12-08',
      color: '',
      colorName: '',
      emotions: [],
    },
    // A student without 담임 열람 never counts, even if a row arrives.
    {
      id: 'x',
      sourceId: 'x',
      studentId: 's2',
      date: '2026-12-19',
      color: '#000000',
      colorName: '검정',
      emotions: ['속상해요'],
    },
  ],
  truncated: false,
});

test('the overview counts each private original once, consenting students only, without scores', () => {
  const data = buildHomeroomOverview(overviewData());
  assert.equal(data.recordCount, 3);
  assert.equal(data.participantCount, 2);
  assert.equal(data.consentCount, 2);
  assert.equal(data.activeDays, 3);
  assert.deepEqual(data.emotions.map(item => [item.label, item.count]).sort(), [
    ['설레요', 2],
    ['편안해요', 2],
  ]);
  assert.deepEqual(
    data.colors.map(item => [item.colorName, item.count]),
    [
      ['하늘', 2],
      ['노랑', 1],
    ],
  );
  // Roster order, never sorted by counts; no number for a student without the consent.
  assert.deepEqual(
    data.students.map(row => [row.uid, row.count, row.previousCount]),
    [
      ['s1', 1, 0],
      ['s2', null, null],
      ['s3', 2, 1],
    ],
  );
  const keys = new Set();
  const walk = value => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (value && typeof value === 'object')
      for (const [key, inner] of Object.entries(value)) {
        keys.add(key.toLowerCase());
        walk(inner);
      }
  };
  walk(data);
  for (const key of keys) assert.doesNotMatch(key, /score|rank|risk|level|positive/);
  assert.equal(buildHomeroomOverview(null), null);
  // Period moves: a month moves to the 1st, and a period after today is not offered.
  assert.equal(shiftOverviewAnchor('month', '2026-12-20', -1), '2026-11-01');
  assert.equal(shiftOverviewAnchor('week', '2026-12-20', -1), '2026-12-13');
  assert.equal(shiftOverviewAnchor('day', '2026-12-31', 1), '2027-01-01');
  assert.equal(periodStartsAfter('week', '2026-12-27', '2026-12-20'), true);
  assert.equal(periodStartsAfter('week', '2026-12-20', '2026-12-20'), false);
  assert.equal(getTeacherPeriod({ period: 'week', anchor: '2026-12-20' }).start, '2026-12-14');
});

test('the overview screen says which screen shows what and never ranks or labels students', () => {
  const target = {
    classId: 'c1',
    summary: {
      period: 'week',
      anchor: '2026-12-20',
      data: overviewData(),
      loading: false,
      error: '',
    },
  };
  const html = renderHomeroomOverview(target, '2026-12-20');
  assert.match(html, /우리 반 한눈에/);
  assert.match(html, /href="#\/teacher\/overview">학급 현황<\/a>/);
  assert.match(html, /공유하지 않은 기록 포함/);
  assert.doesNotMatch(html, /미참여|위험|등수|1위/);
  assert.match(html, /data-duty-action="summary-step" data-step="1" disabled/);
  assert.doesNotMatch(html, /검정|속상해요/);
  const lines = homeroomStudentLines(target);
  assert.deepEqual([...lines.keys()], ['s1', 's3']);
  assert.match(lines.get('s3'), /이 기간 기록 2개 · 지난 기간 1개/);
  assert.equal(renderHomeroomOverview({ classId: '' }), '');
});

test('the comment list escapes text and offers hiding only for the signed-in author', () => {
  const target = {
    commentFor: '',
    commentBusy: false,
    commentError: '',
    commentNotice: '',
    drafts: new Map(),
  };
  const record = {
    id: 'r1',
    date: '2026-12-19',
    comments: [
      { id: C1, text: '<img src=x onerror=alert(1)>', at: 1, mine: true },
      { id: C2, text: '', sticker: 'cheer', at: 2, mine: false },
    ],
  };
  const html = renderRecordTalk('homeroom', target, record);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
  assert.equal((html.match(/data-duty-action="comment-hide"/g) || []).length, 1);
  assert.match(html, new RegExp(`data-kind="record" data-comment-id="${C1}"`));
  assert.match(html, /data-duty-action="comment-open" data-record="r1"/);
  const open = renderRecordTalk('homeroom', { ...target, commentFor: 'r1' }, record);
  assert.match(open, /<form id="duty-comment-form"[^>]*data-record="r1"/);
  assert.match(open, /data-duty-sticker/);
  assert.match(open, /잘못 보냈다면 가릴 수 있어요/);
  // A copy comment carries its feedback document and note as the hide reference.
  const copy = renderFeedbackThread(
    feedbackThread({
      header: { text: '첫 소통', authorUid: 't1', createdAt: 1 },
      notes: [{ id: C2, text: '다음 소통', authorUid: 't0', createdAt: 2 }],
      uid: 't1',
      headerId: 'shared_r1',
    }),
    { audience: 'teacher', hide: true },
  );
  assert.match(copy, /data-kind="copy" data-feedback-id="shared_r1" data-note-id=""/);
  assert.equal((copy.match(/comment-hide/g) || []).length, 1);
  // Without the switch (hide: false) or for the student, no hide button at all.
  assert.doesNotMatch(
    renderFeedbackThread(record.comments.map(item => ({ ...item, ref: { commentId: item.id } }))),
    /comment-hide/,
  );
  assert.doesNotMatch(
    renderFeedbackThread(
      record.comments.map(item => ({ ...item, ref: { commentId: item.id } })),
      { audience: 'student', hide: true },
    ),
    /comment-hide/,
  );
});

test('the student sees homeroom comments once, in time order, beside the copy comments', () => {
  const byRecord = homeroomCommentsByRecord([
    { id: C1, recordId: 'r1', authorUid: 't1', text: '담임 소통', createdAt: 30, classId: 'c-old' },
    { id: C1, recordId: 'r1', authorUid: 't1', text: '담임 소통', createdAt: 30 },
    { id: C2, recordId: 'r1', authorUid: 't1', text: '', sticker: 'pat', createdAt: 10 },
    { id: 'h1', recordId: 'r1', authorUid: 't1', text: '', hidden: true, createdAt: 5 },
    { id: 'h2', recordId: 'r1', authorUid: 't1', text: '가린 말', hidden: true, createdAt: 6 },
    { id: 'x', recordId: '', text: '기록 없음', createdAt: 1 },
    { id: 'r2c', recordId: 'r2', text: '다른 기록', createdAt: 2 },
  ]);
  // A comment from an earlier class stays visible to the student (their own record).
  assert.deepEqual(
    byRecord.get('r1').map(item => [item.id, item.text, item.sticker]),
    [
      [C2, '', 'pat'],
      [C1, '담임 소통', ''],
    ],
  );
  assert.equal(
    byRecord.get('r1').some(item => 'authorUid' in item || 'ref' in item),
    false,
  );
  assert.equal(byRecord.get('r2').length, 1);
  const thread = mergeFeedbackThreads([
    {
      source: 'shared',
      entries: feedbackThread({
        header: { text: '공유본 첫 소통', createdAt: 20 },
        notes: [{ id: 'n1', text: '', hidden: true, createdAt: 25 }],
      }),
    },
    { source: 'record', entries: byRecord.get('r1') },
  ]);
  assert.deepEqual(
    thread.map(item => [item.source, item.at]),
    [
      ['record', 10],
      ['shared', 20],
      ['record', 30],
    ],
  );
  assert.equal(new Set(thread.map(item => item.id)).size, thread.length);
  setStaffDutiesMode(true);
  try {
    const html = renderTeacherTalk({ id: 'r1', feedbackThread: thread });
    assert.match(html, /담임 선생님/);
    assert.match(html, /내 기록에/);
    assert.match(html, /담임 선생님이 기록을 보고 남긴 이야기는 공유와 상관없이 보여요/);
    assert.doesNotMatch(html, /comment-hide|가린 말/);
  } finally {
    setStaffDutiesMode(false);
  }
});

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
function teacherScreen({ answer = async () => false } = {}) {
  const calls = [];
  const notices = [];
  let attempts = 0,
    redraws = 0;
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    const reply = (data, status = 200) => Response.json(data, { status });
    if (body.action === 'mine')
      return reply({
        duties: { homeroom: [room], subjects: [], counselor: false, tempAdmin: null },
      });
    if (body.action === 'homeroom-class')
      return reply({
        classroom: room,
        students: [{ uid: 's1', name: '가상', label: '1번', consent: true, recentCount: 1 }],
      });
    if (body.action === 'homeroom-summary') return reply({ ...overviewData(), classroom: room });
    if (body.action === 'homeroom-student')
      return reply({
        student: { uid: 's1', name: '가상' },
        month: body.month,
        records: [
          {
            id: 'r1',
            date: '2026-12-19',
            title: '가상 제목',
            body: '가상 본문',
            color: '#A8BFCF',
            colorName: '하늘',
            emotions: ['편안해요'],
            comments: [{ id: C1, text: '먼저 남긴 말', at: 1, mine: true }],
          },
        ],
        reflections: [],
      });
    if (body.action === 'homeroom-comment') {
      attempts++;
      if (attempts === 1) return reply({ code: 'STAFF_ACCESS_UNAVAILABLE' }, 503);
      return reply({
        comment: { id: body.requestId, text: body.text, sticker: body.sticker, at: 2, mine: true },
        replayed: attempts > 2,
      });
    }
    if (body.action === 'record-comment-hide') return reply({ hidden: true, already: false });
    return reply({ code: 'NOT_ALLOWED' }, 403);
  };
  const c = createStaffAccessController({
    getToken: async () => 'synthetic',
    onChange: () => redraws++,
    send,
    now: () => now,
    notify: message => notices.push(message),
    confirmHide: answer,
  });
  return { c, calls, notices, redraws: () => redraws };
}
const textarea = (value, composing = false) => {
  const element = {
    id: 'duty-comment-text',
    value,
    dataset: {},
    closest: selector => (selector === '#duty-comment-form' ? { dataset: { record: 'r1' } } : null),
    hasAttribute: () => false,
    matches: selector =>
      selector === '#duty-comment-text[data-composing="true"]' &&
      element.dataset.composing === 'true',
  };
  return { element, event: { type: 'input', isComposing: composing, target: element } };
};

test('the teacher sends one comment per draft: a retry reuses the request id, the draft is kept until it lands', async () => {
  const { c, calls } = teacherScreen();
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  await flush();
  c.click({ dataset: { dutyAction: 'comment-open', record: 'r1' } });
  assert.equal(c.state.homeroom.commentFor, 'r1');
  const { event } = textarea('다음 이야기도 궁금해요.');
  assert.equal(c.input(event), true);
  const sticker = {
    id: 'duty-sticker-cheer',
    value: 'cheer',
    checked: true,
    dataset: {},
    closest: selector => (selector === '#duty-comment-form' ? { dataset: { record: 'r1' } } : null),
    hasAttribute: name => name === 'data-duty-sticker',
  };
  assert.equal(c.input({ type: 'input', target: sticker }), true);
  // Other forms are left alone and keep their own submit handling.
  let prevented = 0;
  const other = { target: { id: 'journal-save-form' }, preventDefault: () => prevented++ };
  assert.equal(c.submit(other), false);
  assert.equal(prevented, 0);
  const form = { id: 'duty-comment-form', dataset: { record: 'r1' } };
  assert.equal(c.submit({ target: form, preventDefault: () => prevented++ }), true);
  assert.equal(prevented, 1);
  await flush();
  await flush();
  // The first answer was lost: the draft stays and an error is shown.
  assert.ok(c.state.homeroom.commentError);
  assert.equal(c.state.homeroom.drafts.get('r1').text, '다음 이야기도 궁금해요.');
  await c.send(form);
  const sent = calls.filter(body => body.action === 'homeroom-comment');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].requestId, sent[1].requestId);
  assert.deepEqual(
    { ...sent[1], requestId: 'id' },
    {
      action: 'homeroom-comment',
      classId: 'c1',
      uid: 's1',
      recordId: 'r1',
      requestId: 'id',
      text: '다음 이야기도 궁금해요.',
      sticker: 'cheer',
    },
  );
  const record = c.state.homeroom.detail.records[0];
  assert.deepEqual(
    record.comments.map(item => item.text),
    ['먼저 남긴 말', '다음 이야기도 궁금해요.'],
  );
  assert.equal(c.state.homeroom.drafts.has('r1'), false);
  assert.equal(c.state.homeroom.commentFor, '');
  assert.equal(c.state.homeroom.commentNotice, 'r1');
  assert.equal(c.state.homeroom.pending, null);
  // An empty draft is not sent.
  c.click({ dataset: { dutyAction: 'comment-open', record: 'r1' } });
  await c.send(form);
  assert.equal(calls.filter(body => body.action === 'homeroom-comment').length, 2);
  assert.match(c.state.homeroom.commentError, /스티커/);
});

test('a redraw waits while a Korean syllable is composed in the comment', async () => {
  const { c, redraws } = teacherScreen();
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  await flush();
  c.click({ dataset: { dutyAction: 'comment-open', record: 'r1' } });
  const { element, event } = textarea('다', true);
  c.input(event);
  assert.equal(element.dataset.composing, 'true');
  assert.equal(c.holdRender(element), true);
  assert.equal(element.dataset.renderDeferred, 'true');
  const before = redraws();
  element.value = '다음';
  c.input({ type: 'compositionend', target: element });
  assert.equal(element.dataset.composing, undefined);
  assert.equal(redraws(), before + 1);
  assert.equal(c.state.homeroom.drafts.get('r1').text, '다음');
  assert.equal(c.holdRender(element), false);
  assert.equal(c.holdRender({ matches: () => false }), false);
});

test('hiding asks first, then removes the comment from the screen and tells the teacher', async () => {
  let yes = false;
  const { c, calls, notices } = teacherScreen({ answer: async () => yes });
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  await flush();
  const button = { dataset: { dutyAction: 'comment-hide', kind: 'record', commentId: C1 } };
  c.click(button);
  await flush();
  assert.equal(calls.filter(body => body.action === 'record-comment-hide').length, 0);
  assert.equal(c.state.homeroom.detail.records[0].comments.length, 1);
  yes = true;
  c.click(button);
  await flush();
  await flush();
  assert.deepEqual(calls.at(-1), {
    action: 'record-comment-hide',
    classId: 'c1',
    uid: 's1',
    commentId: C1,
  });
  assert.deepEqual(c.state.homeroom.detail.records[0].comments, []);
  assert.deepEqual(notices, ['가렸어요. 학생 화면에서도 보이지 않아요.']);
  // A copy comment needs the teacher's selected class, which this controller does not have.
  c.click({
    dataset: { dutyAction: 'comment-hide', kind: 'copy', feedbackId: 'shared_r1', noteId: '' },
  });
  await flush();
  assert.equal(calls.filter(body => body.action === 'copy-comment-hide').length, 0);
});

test('the change history names a hidden comment and its place, never its content', () => {
  const html = renderStaffHistory({
    history: {
      loaded: true,
      busy: false,
      error: '',
      type: 'all',
      rows: [
        {
          id: 'h1',
          type: 'comment-hide',
          at: now,
          actorName: '가상 선생님',
          targetName: '가상 학생',
          summary: { kind: 'record' },
        },
        {
          id: 'h2',
          type: 'comment-hide',
          at: now,
          actorName: '가상 선생님',
          summary: { kind: 'submission' },
        },
        {
          id: 'h3',
          type: 'access',
          action: 'homeroom-comment',
          count: 1,
          at: now,
          actorName: '가상 선생님',
        },
      ],
    },
  });
  assert.match(html, /학생 소통 가리기 · 우리 반 기록/);
  assert.match(html, /학생 소통 가리기 · 수행평가 제출물/);
  assert.match(html, /담임 · 소통 남기기 · 1건/);
});

test('the student wording stays as today with the duties off and says who else reads with them on', () => {
  setStaffDutiesMode(false);
  assert.equal(staffDutiesMode(), false);
  const off = privacyText();
  assert.equal(off.autoSkip, '오늘 기록은 나만 보기');
  assert.equal(off.savedPrivate, '나만 볼 수 있는 기록으로 저장했어요.');
  assert.equal(off.loginBullet, '나의 기록은 기본 비공개');
  assert.equal(off.settingsNote, '');
  assert.match(off.notice, /^내 기록은 기본 비공개예요\./);
  const on = privacyText(true);
  assert.deepEqual(Object.keys(on).sort(), Object.keys(off).sort());
  for (const [key, value] of Object.entries(on)) {
    assert.doesNotMatch(value, /나만|기본 비공개|나와 담임 선생님만/, key);
  }
  for (const key of ['notice', 'guide', 'consentStart', 'settingsNote'])
    assert.ok(on[key].includes(STAFF_READ_NOTE), key);
  assert.match(STAFF_READ_NOTE, /학교 동의서에서 허락하면 담임 선생님은/);
  // The 우수작 judge reads during the judging period with no consent condition (decision C8/D5).
  assert.match(STAFF_READ_NOTE, /우수작 심사 기간에는 심사를 맡은 선생님도 볼 수 있어요\./);
  assert.match(on.summaryNew, /담임 선생님/);
  setStaffDutiesMode(true);
  assert.equal(privacyText(), on);
  setStaffDutiesMode(false);
  // 마음 돌아보기 line.
  assert.deepEqual(reflectionWording(false), {
    visibility: REFLECTION_VISIBILITY,
    button: '나와 담임 선생님만 보게 저장',
  });
  assert.doesNotMatch(Object.values(reflectionWording(true)).join(' '), /만 볼|만 보게/);
  assert.match(reflectionWording(true).visibility, /우수작 심사/);
});

test('the help request line follows its own switch', () => {
  setHelpRequestsMode(false);
  assert.equal(helpRequestLine(), HELP_LINE_OFF);
  assert.equal(
    HELP_LINE_OFF,
    '도움 요청과 상담 연결은 아직 제공하지 않아요. 선생님에게 자동으로 알리지 않아요.',
  );
  setHelpRequestsMode(true);
  try {
    assert.equal(helpRequestLine(), HELP_LINE_ON);
    assert.match(HELP_LINE_ON, /담임·상담 선생님께 전달돼요/);
    assert.match(HELP_LINE_ON, /바로 답하지 못할 수 있어요/);
    assert.doesNotMatch(HELP_LINE_ON, /아직 제공하지 않아요/);
  } finally {
    setHelpRequestsMode(false);
  }
  assert.equal(helpRequestLine(true), HELP_LINE_ON);
});
