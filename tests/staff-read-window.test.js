// What a teacher duty may read of one student (docs/ROLES_AND_FIRST_LOGIN_20261220.md §6): this
// school year only (March–February, Korea time) and, for the homeroom and the subject teacher,
// nothing from before the student joined the class. The fake record store below returns every
// record whatever range is asked, so these tests check that the server filters by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleStaffAccess, staffAccessInput } from '../server/staff-access-core.mjs';
import {
  clampRange,
  noteInWindow,
  readWindow,
  recordInWindow,
  windowMonths,
} from '../src/school-roster.js';
import {
  STAFF_READ_NOTE,
  STAFF_SUBJECT_NOTE,
  STAFF_WORKSHEET_NOTE,
  privacyText,
} from '../src/privacy-text.js';

const KST = 9 * 3600000;
// Korea time → epoch ms.
const kst = (date, time = '12:00') => Date.parse(date + 'T' + time + ':00Z') - KST;
const now = kst('2026-12-20');
// s1 joined this class on 10 December 2026 at 09:00 Korea time; s2 has no join time (old data).
const joined = kst('2026-12-10', '09:00');
const room = { id: 'c1', name: '가상 2-1', grade: 11, section: '1', year: 2026, status: 'active' };
const consent = {
  schoolYear: 2026,
  receivedOn: '2026-03-02',
  items: { homeroomRead: true, subjectEmotion: true, aiEvaluation: false, emotionWorksheet: false },
};
const record = (id, date, createdAt, extra = {}) => ({
  id,
  authorUid: extra.authorUid || 's1',
  date,
  title: '가상 제목 ' + id,
  body: '가상 본문 ' + id,
  color: '#A8BFCF',
  colorName: '가상 색',
  emotions: ['편안해요'],
  createdAt,
  ...extra,
});
const store = {
  s1: [
    record('lastYear', '2026-02-27', kst('2026-02-27')),
    record('oldClass', '2026-12-05', kst('2026-12-05')),
    // Written on the join day, but before the student was placed in this class.
    record('sameDayBefore', '2026-12-10', kst('2026-12-10', '08:00')),
    record('sameDayAfter', '2026-12-10', kst('2026-12-10', '10:00')),
    record('recent', '2026-12-19', kst('2026-12-19')),
  ],
  s2: [
    record('s2LastYear', '2026-02-28', kst('2026-02-28'), { authorUid: 's2' }),
    record('s2March', '2026-03-01', kst('2026-03-01', '00:30'), { authorUid: 's2' }),
  ],
};
const notes = {
  s1: [
    // Created in the old class: hidden. Created after joining: shown.
    {
      id: 'week_2026-12-07',
      period: 'week',
      periodKey: '2026-12-07',
      text: '예전 반에서 쓴 주간 돌아보기',
      createdAt: kst('2026-12-08'),
    },
    {
      id: 'month_2026-12',
      period: 'month',
      periodKey: '2026-12',
      text: '이번 달 돌아보기',
      createdAt: kst('2026-12-15'),
    },
  ],
};

function fixture({ assignment = {} } = {}) {
  const reads = [],
    logs = [],
    added = [];
  const deps = {
    now: () => now,
    assignment: async () => ({ subjects: [], counselor: false, tempAdmin: null, ...assignment }),
    classes: async () => [room],
    teacherClass: async (uid, classId) => ({
      classroom: classId === 'c1' ? room : null,
      member: { role: 'teacher', status: 'active' },
      mirror: { role: 'teacher', status: 'active', classId },
    }),
    classStudents: async () => [
      { uid: 's1', name: '가상 학생 가', number: 1, label: '2학년 1반 1번', memberSince: joined },
      { uid: 's2', name: '가상 학생 나', number: 2, label: '2학년 1반 2번', memberSince: null },
    ],
    paperConsents: async () =>
      new Map([
        ['s1', consent],
        ['s2', consent],
      ]),
    records: async (uid, range, options) => {
      reads.push({ uid, range, options });
      return store[uid] || [];
    },
    reflections: async uid => notes[uid] || [],
    recordCounts: async (uids, range, ranges) => {
      reads.push({ counts: true, ranges });
      return new Map(uids.map(uid => [uid, 0]));
    },
    comments: async () => [],
    record: async (uid, recordId) => {
      const found = (store[uid] || []).find(item => item.id === recordId);
      return found
        ? { authorUid: found.authorUid, date: found.date, createdAt: found.createdAt }
        : null;
    },
    addComment: async ({ comment }) => {
      added.push(comment);
      return { created: true, comment: { ...comment, createdAt: now } };
    },
    duties: async () => ({}),
    log: async entry => logs.push(entry),
  };
  const send = (body, uid = 't1') =>
    handleStaffAccess(deps, { identity: { uid, role: 'teacher' } }, staffAccessInput(body));
  return { send, reads, logs, added };
}
const ids = result => result.records.map(item => item.id);

test('the read window is this school year in Korea time and starts on the day the student joined', () => {
  // 1 March 00:00 Korea time is 28 February 15:00 UTC.
  const march = Date.UTC(2026, 1, 28, 15);
  assert.deepEqual(readWindow({ ms: march }), {
    since: march,
    yearFrom: '2026-03-01',
    from: '2026-03-01',
    to: '2027-02-28',
  });
  const lastMinute = readWindow({ ms: march - 1 });
  assert.deepEqual([lastMinute.yearFrom, lastMinute.to], ['2025-03-01', '2026-02-28']);
  // Joined just after midnight Korea time on 10 December (still 9 December in UTC).
  const scope = readWindow({ memberSince: kst('2026-12-10', '00:30'), ms: now });
  assert.equal(scope.from, '2026-12-10');
  // A join time from last school year, a missing one or a future one never widens the window.
  assert.equal(readWindow({ memberSince: kst('2025-11-01'), ms: now }).from, '2026-03-01');
  assert.equal(readWindow({ memberSince: null, ms: now }).from, '2026-03-01');
  assert.equal(readWindow({ memberSince: now + 86400000, ms: now }).from, '2026-12-20');
  assert.deepEqual(clampRange({ from: '2026-12-01', to: '2026-12-31' }, scope), {
    from: '2026-12-10',
    to: '2026-12-31',
  });
  assert.equal(clampRange({ from: '2026-11-01', to: '2026-11-30' }, scope), null);
  assert.equal(
    recordInWindow({ date: '2026-12-10', createdAt: kst('2026-12-10', '00:29') }, scope),
    false,
  );
  assert.equal(
    recordInWindow({ date: '2026-12-10', createdAt: kst('2026-12-10', '00:30') }, scope),
    true,
  );
  assert.equal(recordInWindow({ date: '2026-12-09', createdAt: now }, scope), false);
  // A week note that starts in the previous school year is outside, even if it ends in March.
  const year = readWindow({ ms: now });
  assert.equal(noteInWindow({ period: 'week', periodKey: '2026-02-23' }, year), false);
  assert.equal(noteInWindow({ period: 'week', periodKey: '2026-03-02' }, year), true);
  assert.deepEqual(windowMonths(scope, now), { first: '2026-12', last: '2026-12' });
});

test('the homeroom sees nothing from last school year or from before the student joined', async () => {
  const { send, reads, logs } = fixture();
  const detail = await send({
    action: 'homeroom-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.deepEqual(ids(detail), ['sameDayAfter', 'recent']);
  assert.deepEqual(reads.at(-1).range, { from: '2026-12-10', to: '2026-12-31' });
  assert.deepEqual(
    detail.reflections.map(note => note.id),
    ['month_2026-12'],
  );
  assert.deepEqual(detail.allowed, { first: '2026-12', last: '2026-12' });
  // The join time and the creation times never leave the server.
  assert.doesNotMatch(JSON.stringify(detail), /memberSince|createdAt|"since"/);
  assert.equal(logs.at(-1).count, 3);
  // A month before the student joined is refused, whatever the screen offers.
  await assert.rejects(
    send({ action: 'homeroom-student', classId: 'c1', uid: 's1', month: '2026-11' }),
    { status: 403, code: 'MONTH_OUT_OF_RANGE' },
  );
  // Old data without a join time: the school year start decides (28 February is last year).
  const older = await send({
    action: 'homeroom-student',
    classId: 'c1',
    uid: 's2',
    month: '2026-03',
  });
  assert.deepEqual(ids(older), ['s2March']);
  await assert.rejects(
    send({ action: 'homeroom-student', classId: 'c1', uid: 's2', month: '2026-02' }),
    { code: 'MONTH_OUT_OF_RANGE' },
  );
  // The 30-day counts of the class list use each student's own window.
  await send({ action: 'homeroom-class', classId: 'c1' });
  const counts = reads.find(read => read.counts).ranges;
  assert.deepEqual(counts.get('s1'), { from: '2026-12-10', to: '2026-12-20' });
  assert.deepEqual(counts.get('s2'), { from: '2026-11-21', to: '2026-12-20' });
});

test('the homeroom overview and comments stay inside the same window', async () => {
  const { send, added } = fixture();
  const summary = await send({
    action: 'homeroom-summary',
    classId: 'c1',
    period: 'month',
    anchor: '2026-12-20',
  });
  assert.deepEqual(
    summary.records.filter(row => row.studentId === 's1').map(row => row.id),
    ['sameDayAfter', 'recent'],
  );
  assert.doesNotMatch(JSON.stringify(summary), /createdAt/);
  const comment = recordId => ({
    action: 'homeroom-comment',
    classId: 'c1',
    uid: 's1',
    recordId,
    requestId: globalThis.crypto.randomUUID(),
    text: '가상 응원',
    sticker: '',
  });
  for (const recordId of ['oldClass', 'sameDayBefore', 'lastYear'])
    await assert.rejects(send(comment(recordId)), { status: 404, code: 'RECORD_NOT_FOUND' });
  assert.equal(added.length, 0);
  await send(comment('recent'));
  assert.equal(added.length, 1);
});

test('the subject teacher counts only this school year and only since the student joined', async () => {
  const { send } = fixture({
    assignment: { subjects: [{ subject: '전기전자', classIds: ['c1'] }] },
  });
  const result = await send({ action: 'subject-mood', classId: 'c1', days: 30 });
  const s1 = result.students.find(row => row.uid === 's1');
  // sameDayAfter and recent only; oldClass (5 December) and sameDayBefore are left out.
  assert.equal(s1.recordCount, 2);
  assert.deepEqual(result.distribution, [{ emotion: '편안해요', count: 2, students: 1 }]);
  assert.doesNotMatch(JSON.stringify(result), /createdAt|가상 본문|#A8BFCF/);
});

test('the temporary administrator reads this school year only, whatever the class join time', async () => {
  const { send } = fixture({
    assignment: { tempAdmin: { startsOn: '2026-12-15', endsOn: '2026-12-31' } },
  });
  const detail = await send({
    action: 'temp-admin-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.deepEqual(ids(detail), ['oldClass', 'sameDayBefore', 'sameDayAfter', 'recent']);
  assert.deepEqual(detail.allowed, { first: '2026-03', last: '2026-12' });
  await assert.rejects(
    send({ action: 'temp-admin-student', classId: 'c1', uid: 's1', month: '2026-02' }),
    { code: 'MONTH_OUT_OF_RANGE' },
  );
  const march = await send({
    action: 'temp-admin-student',
    classId: 'c1',
    uid: 's2',
    month: '2026-03',
  });
  assert.deepEqual(ids(march), ['s2March']);
});

test('student wording: duties on adds the subject teacher, the worksheet and this school year only', () => {
  const off = privacyText(false),
    on = privacyText(true);
  for (const value of Object.values(off)) {
    assert.doesNotMatch(value, /수업 선생님|학습지의 말투|이번 학년도/);
  }
  assert.match(STAFF_READ_NOTE, /이번 학년도 기록에 한하고/);
  assert.match(STAFF_READ_NOTE, /그 반에 들어간 날부터의 기록/);
  assert.match(STAFF_SUBJECT_NOTE, /내가 고른 감정만 볼 수 있어요/);
  assert.match(STAFF_WORKSHEET_NOTE, /이름은 AI에 보내지 않아요/);
  for (const key of ['guide', 'settingsNote']) {
    assert.ok(on[key].includes(STAFF_SUBJECT_NOTE), key);
    assert.ok(on[key].includes(STAFF_WORKSHEET_NOTE), key);
  }
});

test('the month buttons offer only the months the server allows', async () => {
  const { createStaffAccessController } = await import('../src/staff-access.js');
  const { renderDutyPage } = await import('../src/views/staff-duties.js');
  const calls = [];
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.action === 'mine')
      return Response.json({
        duties: { homeroom: [room], subjects: [], counselor: false, tempAdmin: null },
      });
    if (body.action === 'homeroom-class')
      return Response.json({
        classroom: room,
        students: [{ uid: 's1', name: '가상 학생', label: '', consent: true, recentCount: 1 }],
      });
    return Response.json({
      student: { uid: 's1', name: '가상 학생' },
      month: body.month,
      allowed: { first: '2026-12', last: '2026-12' },
      records: [],
      reflections: [],
    });
  };
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const c = createStaffAccessController({
    getToken: async () => 'synthetic',
    onChange() {},
    send,
    now: () => now,
  });
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  await flush();
  assert.deepEqual(c.state.homeroom.allowed, { first: '2026-12', last: '2026-12' });
  const html = renderDutyPage('homeroom', c.state);
  assert.match(html, /data-step="-1" disabled/);
  assert.match(html, /data-step="1" disabled/);
  assert.match(html, /이 학급에 들어온 뒤 쓴 기록만 보여요/);
  const count = calls.length;
  c.click({ dataset: { dutyAction: 'month', page: 'homeroom', step: '-1' } });
  c.click({ dataset: { dutyAction: 'month', page: 'homeroom', step: '1' } });
  assert.equal(calls.length, count);
});
