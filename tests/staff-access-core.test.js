import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStaffAccessHandler,
  emotionDistribution,
  handleStaffAccess,
  staffAccessInput,
  subjectTeaches,
  teacherMembershipActive,
} from '../server/staff-access-core.mjs';

const now = Date.UTC(2026, 11, 20, 3);
const teacher = { identity: { uid: 't1', role: 'teacher' } };
const items = (overrides = {}) => ({
  homeroomRead: false,
  subjectEmotion: false,
  aiEvaluation: false,
  emotionWorksheet: false,
  ...overrides,
});
const room = { id: 'c1', name: '가상 2-1', grade: 11, section: '1', year: 2026, status: 'active' };
const records = {
  s1: [
    {
      id: 'r1',
      date: '2026-12-19',
      title: '비공개 제목',
      body: '비공개 본문',
      color: '#A8BFCF',
      colorName: '내가 고른 색',
      emotions: ['편안해요', '설레요'],
    },
    {
      id: 'r2',
      date: '2026-12-18',
      title: '두 번째',
      body: '두 번째 본문',
      color: '#E0C57D',
      colorName: '노랑',
      emotions: ['편안해요'],
    },
    // Saved with only a photo note in the tab: every stored field is a placeholder (src/domain.js).
    {
      id: 'r4',
      date: '2026-12-17',
      title: '\uE000mind-color:omitted',
      body: '\uE000mind-color:omitted',
      color: '#E9ECE7',
      colorName: '\uE000mind-color:no-color',
      emotions: ['\uE000mind-color:omitted'],
    },
  ],
  s2: [
    {
      id: 'r3',
      date: '2026-12-19',
      title: '동의 없음',
      body: '보이면 안 됨',
      color: '#000000',
      colorName: '검정',
      emotions: ['속상해요'],
    },
  ],
};

function fixture({ assignment = {}, membership = {}, consents } = {}) {
  const logs = [],
    reads = [];
  const deps = {
    now: () => now,
    assignment: async () => ({ subjects: [], counselor: false, tempAdmin: null, ...assignment }),
    classes: async () => [room, { ...room, id: 'c2', status: 'inactive' }],
    teacherClass: async (uid, classId) => ({
      classroom: classId === 'c1' ? room : null,
      member: { role: 'teacher', status: 'active' },
      mirror: { role: 'teacher', status: 'active', classId },
      ...membership,
    }),
    classStudents: async () => [
      { uid: 's1', name: '가상 학생 가', number: 1, label: '2학년 1반 1번' },
      { uid: 's2', name: '가상 학생 나', number: 2, label: '2학년 1반 2번' },
    ],
    paperConsents: async () =>
      consents ||
      new Map([
        [
          's1',
          {
            schoolYear: 2026,
            receivedOn: '2026-03-02',
            items: {
              ...items({ homeroomRead: true, subjectEmotion: true }),
              excellenceReview: true,
            },
          },
        ],
        ['s2', { schoolYear: 2026, receivedOn: '2026-03-02', items: items() }],
      ]),
    records: async (uid, range, options) => {
      reads.push({ uid, range, options });
      return records[uid] || [];
    },
    reflections: async (uid, month) => {
      reads.push({ uid, month, reflections: true });
      return uid === 's1'
        ? [{ id: 'month_2026-12', period: 'month', periodKey: '2026-12', text: '이번 달 돌아보기' }]
        : [];
    },
    recordCounts: async uids => new Map(uids.map(uid => [uid, (records[uid] || []).length])),
    // Homeroom comments on records (server/homeroom-comments-core.mjs); none in this fixture.
    comments: async () => [],
    duties: async () => ({ homeroom: [room], subjects: [], counselor: false, tempAdmin: null }),
    log: async entry => logs.push(entry),
  };
  const send = (body, who = teacher) => handleStaffAccess(deps, who, staffAccessInput(body));
  return { deps, logs, reads, send };
}

test('staff access requests carry only fixed fields; ids, months and periods are validated', () => {
  for (const body of [
    { action: 'homeroom-class' },
    { action: 'homeroom-class', classId: '../c1' },
    { action: 'homeroom-student', classId: 'c1', uid: 's1', month: '2026-13' },
    { action: 'homeroom-student', classId: 'c1', uid: 's1', month: '2026-12', role: 'admin' },
    { action: 'subject-mood', classId: 'c1', days: 365 },
    { action: 'temp-admin-classes', all: true },
    { action: 'records' },
  ])
    assert.throws(() => staffAccessInput(body), { status: 400, code: 'INVALID_REQUEST' });
  assert.equal(
    teacherMembershipActive(
      {
        classroom: room,
        member: { role: 'teacher', status: 'active' },
        mirror: { role: 'teacher', status: 'active', classId: 'other' },
      },
      'c1',
    ),
    false,
  );
  assert.equal(subjectTeaches({ subjects: [{ subject: '수학', classIds: ['c1'] }] }, 'c1'), true);
  assert.equal(subjectTeaches({ subjects: [] }, 'c1'), false);
});

test('a homeroom teacher reads private records and notes only of consenting students, and it is logged without content', async () => {
  const f = fixture();
  const overview = await f.send({ action: 'homeroom-class', classId: 'c1' });
  assert.deepEqual(
    overview.students.map(row => [row.uid, row.consent, row.recentCount]),
    [
      ['s1', true, 3],
      ['s2', false, null],
    ],
  );
  const detail = await f.send({
    action: 'homeroom-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.equal(detail.records.length, 3);
  assert.equal(detail.records[0].body, '비공개 본문');
  // Placeholders of omitted fields are never shown as content.
  assert.deepEqual(
    [
      detail.records[2].title,
      detail.records[2].body,
      detail.records[2].color,
      detail.records[2].emotions,
    ],
    ['', '', '', []],
  );
  assert.equal(detail.reflections[0].text, '이번 달 돌아보기');
  await assert.rejects(
    f.send({ action: 'homeroom-student', classId: 'c1', uid: 's2', month: '2026-12' }),
    { status: 403, code: 'CONSENT_REQUIRED' },
  );
  await assert.rejects(
    f.send({ action: 'homeroom-student', classId: 'c1', uid: 'outsider', month: '2026-12' }),
    { status: 404, code: 'STUDENT_NOT_FOUND' },
  );
  assert.equal(
    f.reads.some(read => read.uid === 's2'),
    false,
  );
  assert.deepEqual(f.logs[1], {
    actorUid: 't1',
    duty: 'homeroom',
    action: 'homeroom-student',
    classId: 'c1',
    targetUid: 's1',
    count: 4,
  });
  // Logs hold who, when, class, student and a count — never titles, bodies or notes.
  assert.equal(/본문|제목|돌아보기/.test(JSON.stringify(f.logs)), false);
});

test('without an active homeroom membership, mirror and class nothing is read', async () => {
  for (const membership of [
    { member: { role: 'teacher', status: 'inactive' } },
    { member: { role: 'student', status: 'active' } },
    { mirror: null },
    { mirror: { role: 'teacher', status: 'inactive' } },
    { classroom: { ...room, status: 'inactive' } },
  ]) {
    const f = fixture({ membership });
    await assert.rejects(f.send({ action: 'homeroom-class', classId: 'c1' }), {
      status: 403,
      code: 'NOT_HOMEROOM',
    });
    await assert.rejects(
      f.send({ action: 'homeroom-student', classId: 'c1', uid: 's1', month: '2026-12' }),
      { code: 'NOT_HOMEROOM' },
    );
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.logs, []);
  }
  // Last school year's registry entry no longer counts.
  const old = fixture({
    consents: new Map([
      ['s1', { schoolYear: 2025, receivedOn: '2025-03-02', items: items({ homeroomRead: true }) }],
    ]),
  });
  await assert.rejects(
    old.send({ action: 'homeroom-student', classId: 'c1', uid: 's1', month: '2026-12' }),
    { code: 'CONSENT_REQUIRED' },
  );
});

test('a subject teacher sees student-chosen emotions only, for taught classes and consenting students', async () => {
  const f = fixture({ assignment: { subjects: [{ subject: '수학', classIds: ['c1', 'c2'] }] } });
  const mood = await f.send({ action: 'subject-mood', classId: 'c1', days: 7 });
  assert.equal(mood.included, 1);
  assert.equal(mood.total, 2);
  assert.deepEqual(mood.distribution, [
    { emotion: '편안해요', count: 2, students: 1 },
    { emotion: '설레요', count: 1, students: 1 },
  ]);
  assert.deepEqual(mood.students[0].latest, {
    date: '2026-12-19',
    emotions: ['편안해요', '설레요'],
  });
  // The omitted-emotion placeholder is not counted; no colour, title or text is sent.
  assert.equal(mood.students[0].recordCount, 3);
  const text = JSON.stringify(mood);
  for (const hidden of [
    '비공개',
    '본문',
    '내가 고른 색',
    '#A8BFCF',
    'mind-color',
    '속상해요',
    's2',
  ])
    assert.equal(text.includes(hidden), false, hidden);
  assert.deepEqual(f.reads[0].options, { full: false, limit: 62 });
  assert.equal(f.logs[0].duty, 'subject');
  // An inactive taught class or a class not taught is refused.
  await assert.rejects(f.send({ action: 'subject-mood', classId: 'c2', days: 7 }), {
    code: 'NOT_SUBJECT_TEACHER',
  });
  const other = fixture();
  await assert.rejects(other.send({ action: 'subject-mood', classId: 'c1', days: 30 }), {
    code: 'NOT_SUBJECT_TEACHER',
  });
  assert.deepEqual(emotionDistribution([]), []);
});

test('a temporary administrator reads every active student, but only inside the appointed period', async () => {
  const inside = fixture({
    assignment: { tempAdmin: { startsOn: '2026-12-01', endsOn: '2026-12-31' } },
  });
  let registryReads = 0;
  const registry = inside.deps.paperConsents;
  inside.deps.paperConsents = async uids => {
    registryReads++;
    return registry(uids);
  };
  const list = await inside.send({ action: 'temp-admin-classes' });
  assert.deepEqual(
    list.classes.map(item => item.id),
    ['c1'],
  );
  const detail = await inside.send({
    action: 'temp-admin-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.equal(detail.records.length, 3);
  assert.equal(detail.reflections.length, 1);
  assert.equal(inside.logs.at(-1).duty, 'temp-admin');
  // Decision D5: no paper consent item is needed. s2 has an empty registry entry and still opens.
  const overview = await inside.send({ action: 'temp-admin-class', classId: 'c1' });
  assert.deepEqual(
    overview.students.map(row => [row.uid, row.consent]),
    [
      ['s1', true],
      ['s2', true],
    ],
  );
  const noConsent = await inside.send({
    action: 'temp-admin-student',
    classId: 'c1',
    uid: 's2',
    month: '2026-12',
  });
  assert.equal(noConsent.records[0].body, '보이면 안 됨');
  assert.deepEqual(inside.logs.at(-1), {
    actorUid: 't1',
    duty: 'temp-admin',
    action: 'temp-admin-student',
    classId: 'c1',
    targetUid: 's2',
    count: 1,
  });
  assert.equal(registryReads, 0);
  // A student with no registry entry at all opens too; one outside the class does not.
  const empty = fixture({
    assignment: { tempAdmin: { startsOn: '2026-12-01', endsOn: '2026-12-31' } },
    consents: new Map(),
  });
  const bare = await empty.send({
    action: 'temp-admin-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.equal(bare.records.length, 3);
  await assert.rejects(
    empty.send({ action: 'temp-admin-student', classId: 'c1', uid: 'outsider', month: '2026-12' }),
    { status: 404, code: 'STUDENT_NOT_FOUND' },
  );
  await assert.rejects(
    empty.send({ action: 'temp-admin-student', classId: 'c2', uid: 's1', month: '2026-12' }),
    { status: 404, code: 'CLASS_NOT_FOUND' },
  );
  // The homeroom path still needs 담임 열람: the old stored key opens nothing there.
  await assert.rejects(
    inside.send({ action: 'homeroom-student', classId: 'c1', uid: 's2', month: '2026-12' }),
    { code: 'CONSENT_REQUIRED' },
  );
  for (const tempAdmin of [
    null,
    { startsOn: '2026-12-21', endsOn: '2026-12-31' },
    { startsOn: '2026-11-01', endsOn: '2026-12-19' },
  ]) {
    const f = fixture({ assignment: { tempAdmin } });
    await assert.rejects(f.send({ action: 'temp-admin-classes' }), {
      status: 403,
      code: tempAdmin ? 'PERIOD_CLOSED' : 'NOT_TEMP_ADMIN',
    });
    await assert.rejects(
      f.send({ action: 'temp-admin-student', classId: 'c1', uid: 's1', month: '2026-12' }),
      { status: 403 },
    );
    // Outside the period even a student without any consent need is not read.
    await assert.rejects(
      f.send({ action: 'temp-admin-student', classId: 'c1', uid: 's2', month: '2026-12' }),
      { status: 403 },
    );
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.logs, []);
  }
});

test('an access log failure withholds the answer and the endpoint hides internal errors', async () => {
  const f = fixture();
  f.deps.log = async () => {
    throw new Error('store unavailable: secret details');
  };
  f.deps.authorize = async () => teacher;
  const handler = createStaffAccessHandler(f.deps);
  const origin = 'https://example.test';
  const response = await handler(
    new Request(origin + '/api/staff-access', {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer x', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'homeroom-student',
        classId: 'c1',
        uid: 's1',
        month: '2026-12',
      }),
    }),
  );
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.deepEqual(body, { code: 'STAFF_ACCESS_UNAVAILABLE' });
  const forbidden = await createStaffAccessHandler({
    ...f.deps,
    authorize: async () => {
      throw Object.assign(new Error('x'), { status: 403 });
    },
  })(
    new Request(origin + '/api/staff-access', {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer x', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mine' }),
    }),
  );
  assert.equal(forbidden.status, 403);
});
