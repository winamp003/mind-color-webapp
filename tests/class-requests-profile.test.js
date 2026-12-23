// First-login self-reports on stage 4 requests (docs/ROLES_AND_FIRST_LOGIN_20261220.md) and the
// v2 signup rules (가입·승인 개편 v2, 1단계): the class table, confirmed class connections,
// per-subject teacher classes and the yearly school details check. Synthetic people only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  currentRoster,
  handleRequest,
  proposedRequest,
  requestInput,
  requestView,
  rosterChanges,
  rosterEntry,
  rosterProfile,
} from '../server/class-requests-core.mjs';
import { classFail, classHash } from '../server/class-management-core.mjs';

// A fixed time inside the 2026 school year, which has a class table (src/school-classes.js).
const NOW = Date.parse('2026-12-23T03:00:00Z');
const year = 2026;
const ids = n => 'abcabcab-1234-4444-abcd-00000000000' + n;
const reason = '학번과 이름을 확인했어요';
const input = data => requestInput(data, NOW);
// 2학년 class codes 01 (스마트기계과), 02 (스마트용접설비과), 03 (미래자동차과), 04 (스마트자동화과).
const rooms = [
  {
    id: 'c23',
    name: '미래자동차과 1반',
    year,
    grade: 11,
    section: '03',
    status: 'active',
    version: 4,
  },
  {
    id: 'c21',
    name: '스마트기계과 1반',
    year,
    grade: 11,
    section: '01',
    status: 'active',
    version: 2,
  },
  {
    id: 'c22',
    name: '스마트용접설비과 1반',
    year,
    grade: 11,
    section: '02',
    status: 'active',
    version: 2,
  },
  {
    id: 'c24',
    name: '스마트자동화과 1반',
    year,
    grade: 11,
    section: '04',
    status: 'active',
    version: 1,
  },
];
const studentSelf = { grade: 2, section: 3, number: 12, name: '가상 학생' };
const teacherSelf = {
  name: '가상 교사',
  homeroom: { grade: 2, section: 1 },
  subjects: [
    {
      name: '수학',
      classes: [
        { grade: 2, section: 1 },
        { grade: 2, section: 2 },
      ],
    },
    { name: '전기전자', classes: [{ grade: 2, section: 3 }] },
  ],
};
function person(uid, claims = {}) {
  return {
    uid,
    email: uid + '@example.test',
    metadata: { creationTime: '2026-12-20T00:00:00Z' },
    customClaims: claims,
  };
}
const admin = {
  role: 'admin',
  identity: { uid: 'virtual-admin', role: 'admin' },
  user: person('virtual-admin', { role: 'admin' }),
};

function fixture({ kind = 'student-role', profile = studentSelf, n = 1, classes = rooms } = {}) {
  const applicant = person('applicant-' + n);
  const row = {
    ...proposedRequest(
      applicant,
      input({ action: 'submit', kind, ...(profile ? { profile } : {}) }),
      { assigned: [], classes: [] },
      NOW,
    ),
    id: ids(n),
    status: 'pending',
    createdAt: 1,
  };
  const calls = { roster: [], classes: [], subjects: [], after: [], grants: [], taken: 0 };
  const deps = {
    now: () => NOW,
    rows: async () => [row],
    find: async (actor, id) => {
      if (id !== row.id) classFail(404, 'REQUEST_NOT_FOUND');
      return { ...row };
    },
    context: async () => ({ assigned: [], classes: [] }),
    classList: async () => classes,
    paperStatus: async () =>
      new Map([[applicant.uid, { schoolYear: year, receivedOn: year + '-03-02', items: {} }]]),
    homeroomTeachers: async () => calls.taken,
    transition: async (actor, item, status) => {
      row.status = status;
      return ids(9);
    },
    approval: {
      getUser: async uid => (uid === admin.identity.uid ? admin.user : applicant),
      readApproval: async () => null,
      reserveApproval: async () => {},
      updateApproval: async () => {},
      setClaims: async (uid, claims) => {
        calls.grants.push(claims);
        applicant.customClaims = claims;
      },
    },
    classes: {
      preview: async data => ({ review: classHash(data) }),
      apply: async data => {
        calls.classes.push(data);
        return { operation: { status: 'completed', id: data.requestId } };
      },
    },
    saveRoster: async (uid, role, saved, identity, options) =>
      calls.roster.push({ uid, role, saved, options }),
    addSubjects: async (uid, subjects) => calls.subjects.push({ uid, subjects }),
    afterApproval: async (item, followUps) => calls.after.push({ id: item.id, followUps }),
  };
  const send = async data => handleRequest(deps, admin, input(data), 'token');
  const preview = extras => send({ action: 'preview', id: row.id, ...extras });
  const approve = async extras => {
    const { review } = await preview(extras);
    return send({ action: 'approve', id: row.id, review, reason, ...extras });
  };
  return { applicant, row, calls, deps, send, preview, approve };
}

test('the v2 self-report derives the student number and entry year from the class table', async () => {
  const f = fixture();
  assert.deepEqual(f.row.profile, {
    schoolYear: year,
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '가상 학생',
  });
  // An older tab's {entryYear, studentNumber, name}: its entry year is ignored and derived.
  const legacy = fixture({
    profile: { entryYear: year - 3, studentNumber: '20312', name: '가상 학생' },
    n: 2,
  });
  assert.deepEqual(legacy.row.profile, f.row.profile);
  for (const profile of [
    { ...studentSelf, entryYear: year - 2 },
    { ...studentSelf, section: 14 },
    { ...studentSelf, grade: 4 },
    { ...studentSelf, number: 0 },
    { ...studentSelf, name: 'x'.repeat(61) },
    { ...studentSelf, role: 'admin' },
    teacherSelf,
  ])
    assert.throws(() => input({ action: 'submit', kind: 'student-role', profile }), {
      code: 'INVALID_REQUEST',
    });
  // 60 characters, commas and brackets: foreign names fit.
  const long = 'Nguyen Van An, Maria (마리아) ' + 'A'.repeat(33);
  assert.equal(long.length, 60);
  assert.equal(fixture({ profile: { ...studentSelf, name: long }, n: 3 }).row.profile.name, long);
  assert.throws(
    () =>
      input({ action: 'submit', kind: 'student-assign', toClassId: 'c1', profile: studentSelf }),
    { code: 'INVALID_REQUEST' },
  );
  const list = await f.send({ action: 'list' });
  const [view] = list.requests;
  assert.equal(view.profile.name, '가상 학생');
  assert.deepEqual(view.suggestion, { classId: 'c23', status: 'matched', warning: '' });
  assert.equal(view.paperConsent.current, true);
  assert.deepEqual(
    list.classes.map(item => item.id),
    ['c23', 'c21', 'c22', 'c24'],
  );
  assert.equal(Object.hasOwn(list.classes[0], 'version'), false);
});

test('a student is approved only into the matched class, with the reviewed v2 profile', async () => {
  const f = fixture();
  // A tab opened before the v2 screen: its choices are refused with a refresh code.
  assert.throws(
    () => input({ action: 'preview', id: f.row.id, classId: 'c23', subjectClassIds: ['c21'] }),
    { status: 409, code: 'REFRESH_REQUIRED' },
  );
  await assert.rejects(f.preview({ classId: 'c23' }), { code: 'REFRESH_REQUIRED' });
  await assert.rejects(f.preview(), { code: 'REFRESH_REQUIRED' });
  await assert.rejects(f.preview({ profile: studentSelf }), { code: 'CLASS_REQUIRED' });
  await assert.rejects(f.preview({ profile: studentSelf, classId: 'c21' }), {
    code: 'CLASS_MISMATCH',
  });
  // A confirmation does not override the table's single match either.
  await assert.rejects(f.preview({ profile: studentSelf, classId: 'c21', classConfirmed: true }), {
    code: 'CLASS_MISMATCH',
  });
  await assert.rejects(f.preview({ profile: studentSelf, classId: 'gone' }), {
    code: 'CLASS_NOT_FOUND',
  });
  await assert.rejects(
    f.preview({ profile: studentSelf, classId: 'c23', subjects: [{ name: '수학', classIds: [] }] }),
    { code: 'INVALID_REQUEST' },
  );
  const choice = { profile: studentSelf, classId: 'c23' };
  const preview = await f.preview(choice);
  assert.deepEqual(preview.plan.classroom, {
    id: 'c23',
    name: '미래자동차과 1반',
    year,
    grade: 11,
    section: '03',
  });
  assert.equal(preview.plan.connection, 'matched');
  assert.equal(preview.plan.profile.studentNumber, '20312');
  // The review binds the class choice and the profile: anything else needs a new preview.
  for (const extras of [
    { ...choice, classId: 'c21' },
    { ...choice, profile: { ...studentSelf, name: '가상 학생 둘' } },
  ])
    await assert.rejects(
      f.send({ action: 'approve', id: f.row.id, review: preview.review, reason, ...extras }),
      { code: /STALE_REQUEST|CLASS_MISMATCH/ },
    );
  assert.deepEqual(f.calls.grants, []);
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: preview.review,
    reason,
    ...choice,
  });
  // The followUps older tabs read, and the approval's job (3B): every step done.
  assert.deepEqual(
    { ok: result.ok, followUps: result.followUps },
    { ok: true, followUps: { roster: 'done', classroom: 'done' } },
  );
  assert.deepEqual(Object.keys(result).sort(), ['followUps', 'job', 'ok']);
  assert.deepEqual(result.job, {
    id: ids(9),
    state: 'complete',
    main: 'role',
    steps: { role: 'done', roster: 'done', classroom: 'done' },
  });
  assert.deepEqual(f.calls.grants, [{ role: 'student' }]);
  assert.equal(f.calls.roster[0].saved.name, '가상 학생');
  // The roster follow-up also records this year's school details check for the new account.
  assert.deepEqual(f.calls.roster[0].options, { requestId: f.row.id });
  assert.deepEqual(f.calls.classes[0].change, {
    kind: 'membership',
    mode: 'assign',
    role: 'student',
    uids: [f.applicant.uid],
    classId: 'c23',
    version: 4,
  });
  assert.equal(f.calls.classes[0].reason, 'class-setup');
  assert.deepEqual(f.calls.after, [
    { id: f.row.id, followUps: { roster: 'done', classroom: 'done' } },
  ]);
});

test('an administrator correction re-matches the class: 20311 becomes 20411 in another class', async () => {
  const f = fixture({ profile: { grade: 2, section: 3, number: 11, name: '가상 학생' } });
  const corrected = { grade: 2, section: 4, number: 11, name: '가상 학생' };
  // The earlier class no longer fits the corrected grade and class.
  await assert.rejects(f.preview({ profile: corrected, classId: 'c23' }), {
    code: 'CLASS_MISMATCH',
  });
  const preview = await f.preview({ profile: corrected, classId: 'c24' });
  assert.equal(preview.plan.profile.studentNumber, '20411');
  assert.equal(preview.plan.classroom.id, 'c24');
  // Only an administrator sets another entry year (a repeater): marked so it is kept later.
  const repeater = await f.preview({
    profile: { ...corrected, entryYear: year - 2 },
    classId: 'c24',
  });
  assert.equal(repeater.plan.profile.entryYear, year - 2);
  assert.equal(repeater.plan.profile.entryYearEdited, true);
  await assert.rejects(
    f.preview({ profile: { ...corrected, entryYear: year - 9 }, classId: 'c24' }),
    { code: 'INVALID_REQUEST' },
  );
  const result = await f.approve({ profile: corrected, classId: 'c24' });
  assert.equal(result.followUps.classroom, 'done');
  assert.equal(f.calls.roster[0].saved.studentNumber, '20411');
  assert.equal(f.calls.classes[0].change.classId, 'c24');
});

test('a class the table does not match alone is connected only after the administrator confirms it', async () => {
  // No year on the class: a fitting class is a candidate, never chosen alone.
  const loose = { ...rooms[0], id: 'old-23', year: null };
  const f = fixture({ classes: [loose, rooms[1]] });
  const list = await f.send({ action: 'list' });
  assert.deepEqual(list.requests[0].suggestion, {
    classId: '',
    status: 'confirm',
    candidates: ['old-23'],
    warning: '',
  });
  const choice = { profile: studentSelf, classId: 'old-23' };
  await assert.rejects(f.preview(choice), { code: 'CLASS_MISMATCH' });
  const confirmed = await f.preview({ ...choice, classConfirmed: true });
  assert.equal(confirmed.plan.connection, 'confirmed');
  // A confirmation never connects a class of another grade or class code.
  await assert.rejects(f.preview({ ...choice, classId: 'c21', classConfirmed: true }), {
    code: 'CLASS_MISMATCH',
  });
  assert.throws(() => input({ action: 'preview', id: f.row.id, ...choice, classConfirmed: 1 }), {
    code: 'INVALID_REQUEST',
  });

  // Two fitting classes of this school year: the administrator picks one of them.
  const twin = { ...rooms[0], id: 'c23-b', name: '미래자동차과 1반 (중복)' };
  const dup = fixture({ classes: [rooms[0], twin], n: 2 });
  assert.equal((await dup.send({ action: 'list' })).requests[0].suggestion.status, 'ambiguous');
  await assert.rejects(dup.preview({ profile: studentSelf, classId: 'c23-b' }), {
    code: 'CLASS_MISMATCH',
  });
  const picked = await dup.approve({
    profile: studentSelf,
    classId: 'c23-b',
    classConfirmed: true,
  });
  assert.equal(picked.followUps.classroom, 'done');
  assert.equal(dup.calls.classes[0].change.classId, 'c23-b');

  // A fitting class of another school year, or an inactive one, is not this year's class.
  const lastYear = { ...rooms[0], id: 'c23-2025', year: year - 1 };
  const closed = { ...rooms[0], id: 'c23-closed', status: 'inactive' };
  const other = fixture({ classes: [lastYear, closed], n: 3 });
  assert.equal((await other.send({ action: 'list' })).requests[0].suggestion.status, 'missing');
  await assert.rejects(
    other.preview({ profile: studentSelf, classId: 'c23-2025', classConfirmed: true }),
    { code: 'CLASS_MISMATCH' },
  );
  await assert.rejects(
    other.preview({ profile: studentSelf, classId: 'c23-closed', classConfirmed: true }),
    { code: 'CLASS_NOT_FOUND' },
  );
});

test('a failed class step is reported and never undoes or repeats the role grant', async () => {
  const f = fixture();
  f.deps.classes.apply = async () => classFail(409, 'CLASS_CHANGED');
  const choice = { profile: studentSelf, classId: 'c23' };
  const preview = await f.preview(choice);
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: preview.review,
    reason,
    ...choice,
  });
  assert.deepEqual(result.followUps, { roster: 'done', classroom: 'failed:CLASS_CHANGED' });
  assert.equal(f.row.status, 'approved');
  assert.equal(f.calls.grants.length, 1);
  await assert.rejects(
    f.send({ action: 'approve', id: f.row.id, review: preview.review, reason, ...choice }),
    { code: 'REQUEST_CLOSED' },
  );
});

test('a teacher approval assigns the homeroom and records each subject with its own classes', async () => {
  const f = fixture({ kind: 'teacher-role', profile: teacherSelf, n: 2 });
  assert.deepEqual(f.row.profile.subjects, [
    {
      name: '수학',
      classes: [
        { grade: 2, section: 1 },
        { grade: 2, section: 2 },
      ],
    },
    { name: '전기전자', classes: [{ grade: 2, section: 3 }] },
  ]);
  const list = await f.send({ action: 'list' });
  assert.deepEqual(list.requests[0].suggestion, {
    classId: 'c21',
    status: 'matched',
    subjects: [
      { name: '수학', classIds: ['c21', 'c22'], missing: 0 },
      { name: '전기전자', classIds: ['c23'], missing: 0 },
    ],
    subjectClassIds: ['c21', 'c22', 'c23'],
    subjectMissing: 0,
    warning: '',
  });
  const choice = {
    profile: teacherSelf,
    classId: 'c21',
    subjects: [
      { name: '전기전자', classIds: ['c23'] },
      { name: '수학', classIds: ['c21', 'c22'] },
    ],
  };
  // Another active teacher of the homeroom class is a warning only.
  f.calls.taken = 1;
  const preview = await f.preview(choice);
  assert.equal(preview.plan.homeroomTaken, 1);
  assert.equal(preview.plan.connection, 'matched');
  assert.deepEqual(preview.plan.subjects, [
    {
      name: '수학',
      classes: [
        { id: 'c21', name: '스마트기계과 1반', year, grade: 11, section: '01' },
        { id: 'c22', name: '스마트용접설비과 1반', year, grade: 11, section: '02' },
      ],
    },
    {
      name: '전기전자',
      classes: [{ id: 'c23', name: '미래자동차과 1반', year, grade: 11, section: '03' }],
    },
  ]);
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: preview.review,
    reason,
    ...choice,
  });
  assert.deepEqual(result.followUps, { roster: 'done', classroom: 'done', subjects: 'done' });
  assert.deepEqual(f.calls.subjects, [
    {
      uid: f.applicant.uid,
      subjects: [
        { subject: '수학', classIds: ['c21', 'c22'] },
        { subject: '전기전자', classIds: ['c23'] },
      ],
    },
  ]);
  assert.equal(f.calls.classes[0].change.role, 'teacher');
});

test('teacher choices must follow the profile: homeroom, subject names and this year’s classes', async () => {
  const f = fixture({ kind: 'teacher-role', profile: teacherSelf, n: 3 });
  const base = {
    profile: teacherSelf,
    classId: 'c21',
    subjects: [
      { name: '수학', classIds: ['c21'] },
      { name: '전기전자', classIds: [] },
    ],
  };
  const { classId, ...withoutHomeroom } = base;
  assert.equal(classId, 'c21');
  await assert.rejects(f.preview(withoutHomeroom), { code: 'CLASS_REQUIRED' });
  await assert.rejects(f.preview({ ...base, classId: 'c22' }), { code: 'CLASS_MISMATCH' });
  await assert.rejects(f.preview({ ...base, subjects: [{ name: '수학', classIds: ['c21'] }] }), {
    code: 'INVALID_REQUEST',
  });
  await assert.rejects(
    f.preview({ ...base, subjects: [...base.subjects, { name: '국어', classIds: [] }] }),
    {
      code: 'INVALID_REQUEST',
    },
  );
  await assert.rejects(
    f.preview({ ...base, subjects: [{ name: '수학', classIds: ['gone'] }, base.subjects[1]] }),
    {
      code: 'CLASS_NOT_FOUND',
    },
  );
  for (const subjects of [
    [{ name: '수학', classIds: ['c21', 'c21'] }],
    [{ name: '수학', classIds: Array.from({ length: 31 }, (_, i) => 'k' + i) }],
    [
      { name: '수학', classIds: [] },
      { name: ' 수 학', classIds: [] },
    ],
    [{ name: '', classIds: [] }],
    Array.from({ length: 6 }, (_, i) => ({ name: '과목' + i, classIds: [] })),
  ])
    assert.throws(() => input({ action: 'preview', id: f.row.id, subjects }), {
      code: 'INVALID_REQUEST',
    });
  // A subject left without classes is dropped, never recorded empty.
  const preview = await f.preview(base);
  assert.deepEqual(
    preview.plan.subjects.map(item => item.name),
    ['수학'],
  );
  // A subject class of another school year is refused.
  const old = { ...rooms[2], id: 'c22-2025', year: year - 1 };
  const g = fixture({ kind: 'teacher-role', profile: teacherSelf, n: 4, classes: [...rooms, old] });
  await assert.rejects(
    g.preview({ ...base, subjects: [{ name: '수학', classIds: ['c22-2025'] }, base.subjects[1]] }),
    { code: 'CLASS_MISMATCH' },
  );

  // 비담임교사 with "수업 학급 없음": no homeroom class, no subject, nothing to record.
  const plain = { name: '가상 교사', homeroom: null, subjects: [] };
  const h = fixture({ kind: 'teacher-role', profile: plain, n: 5 });
  await assert.rejects(h.preview({ profile: plain, classId: 'c21' }), { code: 'CLASS_MISMATCH' });
  const result = await h.approve({ profile: plain });
  assert.deepEqual(result.followUps, { roster: 'done' });
  assert.deepEqual(h.calls.subjects, []);

  // An older tab's single subject is read as a list of one.
  const legacy = {
    name: '가상 교사',
    homeroom: null,
    subject: { name: '수학', classes: [{ grade: 2, section: 2 }] },
  };
  const l = fixture({ kind: 'teacher-role', profile: legacy, n: 6 });
  assert.deepEqual(l.row.profile.subjects, [{ name: '수학', classes: [{ grade: 2, section: 2 }] }]);
  const done = await l.approve({
    profile: { name: '가상 교사', homeroom: null, subjects: l.row.profile.subjects },
    subjects: [{ name: '수학', classIds: ['c22'] }],
  });
  assert.equal(done.followUps.subjects, 'done');

  // Subject choices need a teacher request; a request without a self-report keeps the stage 4 path.
  const student = fixture({ n: 7 });
  await assert.rejects(student.preview({ profile: studentSelf, classId: 'c23', subjects: [] }), {
    code: 'INVALID_REQUEST',
  });
  const bare = fixture({ kind: 'teacher-role', profile: null, n: 8 });
  await assert.rejects(bare.preview({ subjects: [] }), { code: 'INVALID_REQUEST' });
  await assert.rejects(bare.preview({ classId: 'gone' }), { code: 'CLASS_NOT_FOUND' });
  assert.equal((await bare.preview({ classId: 'c22' })).plan.classroom.id, 'c22');
});

test('bulk preview prepares each student separately and holds back unconfirmed classes', async () => {
  const f = fixture();
  const loose = { ...rooms[0], id: 'old-23', year: null };
  const g = fixture({ n: 2, classes: [rooms[1], loose] });
  f.deps.approval.getUser = async uid =>
    uid === g.applicant.uid ? g.applicant : uid === admin.identity.uid ? admin.user : f.applicant;
  f.deps.find = async (actor, id) => {
    if (id === g.row.id) return { ...g.row };
    if (id !== f.row.id) classFail(404, 'REQUEST_NOT_FOUND');
    return { ...f.row };
  };
  const bulk = await f.send({
    action: 'bulk-preview',
    items: [
      { id: f.row.id, classId: 'c23', profile: studentSelf },
      { id: ids(8), classId: 'c23' },
      { id: g.row.id, profile: studentSelf },
    ],
  });
  assert.equal(bulk.items[0].plan.classroom.id, 'c23');
  assert.match(bulk.items[0].review, /^[a-f0-9]{64}$/);
  assert.deepEqual(bulk.items[1], { id: ids(8), code: 'REQUEST_NOT_FOUND' });
  assert.deepEqual(bulk.items[2], { id: g.row.id, code: 'CLASS_REQUIRED' });
  // A class the table did not match alone stays out of bulk approval until it is confirmed.
  g.deps.find = f.deps.find;
  const unconfirmed = await g.send({
    action: 'bulk-preview',
    items: [{ id: g.row.id, classId: 'old-23', profile: studentSelf }],
  });
  assert.deepEqual(unconfirmed.items[0], { id: g.row.id, code: 'CLASS_REQUIRED' });
  const confirmed = await g.send({
    action: 'bulk-preview',
    items: [{ id: g.row.id, classId: 'old-23', classConfirmed: true, profile: studentSelf }],
  });
  assert.equal(confirmed.items[0].plan.connection, 'confirmed');
  // The bulk review is the same review the per-student approval checks.
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: bulk.items[0].review,
    reason,
    classId: 'c23',
    profile: studentSelf,
  });
  assert.equal(result.ok, true);
  for (const items of [[], Array.from({ length: 26 }, (_, i) => ({ id: ids(i % 10) }))])
    assert.throws(() => input({ action: 'bulk-preview', items }), { code: 'INVALID_REQUEST' });
  assert.throws(() => input({ action: 'bulk-preview', items: [{ id: ids(1) }, { id: ids(1) }] }), {
    code: 'INVALID_REQUEST',
  });
  assert.throws(
    () => input({ action: 'bulk-preview', items: [{ id: ids(1), subjectClassIds: ['c1'] }] }),
    { code: 'REFRESH_REQUIRED' },
  );
  const teacher = fixture({ kind: 'teacher-role', profile: teacherSelf, n: 5 });
  const refused = await teacher.send({ action: 'bulk-preview', items: [{ id: teacher.row.id }] });
  assert.equal(refused.items[0].code, 'BULK_STUDENTS_ONLY');
  const applicant = { role: 'pending', identity: { uid: 'x' }, user: person('x') };
  await assert.rejects(
    handleRequest(f.deps, applicant, input({ action: 'bulk-preview', items: [{ id: ids(1) }] })),
    { code: 'NOT_ALLOWED' },
  );
});

test('a new school year without a class table says so and never falls back to the last table', async () => {
  const f = fixture();
  const next = Date.parse('2027-03-02T00:00:00Z');
  f.deps.now = () => next;
  const later = data => handleRequest(f.deps, admin, requestInput(data, next), 'token');
  // The request of last school year names last year's grade: no table, and a warning.
  const list = await later({ action: 'list' });
  assert.deepEqual(list.requests[0].suggestion, {
    classId: '',
    status: 'no-table',
    warning: 'school-year',
  });
  await assert.rejects(
    async () => later({ action: 'preview', id: f.row.id, profile: studentSelf, classId: 'c23' }),
    { status: 409, code: 'CLASS_TABLE_MISSING' },
  );
  assert.throws(
    () => requestInput({ action: 'submit', kind: 'student-role', profile: studentSelf }, next),
    { status: 409, code: 'CLASS_TABLE_MISSING' },
  );
  // A teacher without classes needs no table; one with a homeroom does.
  assert.equal(
    requestInput(
      { action: 'submit', kind: 'teacher-role', profile: { name: '가상 교사', homeroom: null } },
      next,
    ).kind,
    'teacher-role',
  );
  assert.throws(
    () => requestInput({ action: 'submit', kind: 'teacher-role', profile: teacherSelf }, next),
    { code: 'CLASS_TABLE_MISSING' },
  );
  // A wrong value is still a plain refusal in a year with a table.
  assert.throws(
    () =>
      requestInput(
        { action: 'submit', kind: 'student-role', profile: { ...studentSelf, number: 100 } },
        NOW,
      ),
    { status: 400, code: 'INVALID_REQUEST' },
  );
});

// ── The yearly school details check of approved accounts ────────────────────────────────────

function approvedAccount(role = 'student', n = 1) {
  const user = person(role + '-' + n, { role });
  const actor = { role, identity: { uid: user.uid, role }, user };
  const store = { roster: null, check: null, rows: [], submitted: [], applied: [] };
  const assigned = role === 'student' ? [{ ...rooms[0] }] : [];
  const deps = {
    now: () => NOW,
    rows: async () => store.rows,
    find: async (who, id) => {
      const row = store.rows.find(item => item.id === id);
      if (!row) classFail(404, 'REQUEST_NOT_FOUND');
      return { ...row };
    },
    context: async () => ({ assigned, classes: rooms }),
    classList: async () => rooms,
    profileState: async () => ({ roster: store.roster, check: store.check }),
    confirmProfile: async (who, schoolYear, ms) => {
      if (!currentRoster(store.roster, who.role, ms)) classFail(409, 'PROFILE_MISSING');
      store.check = { uid: who.identity.uid, schoolYear, state: 'confirmed', source: 'self' };
    },
    submit: async (who, proposal) => {
      if (store.rows.some(row => row.status === 'pending')) classFail(409, 'REQUEST_PENDING');
      store.rows.push({
        ...proposal,
        id: ids(store.rows.length + 1),
        status: 'pending',
        createdAt: 1,
      });
    },
    transition: async (who, item, status) => {
      store.rows.find(row => row.id === item.id).status = status;
      return ids(9);
    },
    approval: {
      getUser: async uid => (uid === admin.identity.uid ? admin.user : user),
      readApproval: async () => null,
      setClaims: async () => assert.fail('a profile update never writes Auth'),
    },
    applyProfileUpdate: async (row, plan) => store.applied.push({ id: row.id, plan }),
    afterApproval: async () => {},
  };
  const as = async (who, data) => handleRequest(deps, who, input(data), 'token');
  return { user, actor, store, deps, assigned, as, mine: data => as(actor, data) };
}
const studentRoster = (overrides = {}) => ({
  uid: 'student-1',
  role: 'student',
  name: '가상 학생',
  schoolYear: year,
  entryYear: year - 1,
  entryYearSource: 'derived',
  studentNumber: '20312',
  grade: 2,
  section: 3,
  number: 12,
  source: 'approval',
  updatedAt: NOW - 86400000,
  updatedBy: 'virtual-admin',
  ...overrides,
});

test('only approved students and teachers have the school details check', async () => {
  const s = approvedAccount();
  const pending = { role: 'pending', identity: { uid: 'p' }, user: person('p') };
  for (const action of ['profile-status', 'profile-confirm']) {
    await assert.rejects(s.as(pending, { action }), { code: 'NOT_ALLOWED' });
    await assert.rejects(s.as(admin, { action }), { code: 'NOT_ALLOWED' });
    assert.throws(() => input({ action, uid: 'other' }), { code: 'INVALID_REQUEST' });
  }
  await assert.rejects(
    s.as(pending, { action: 'submit', kind: 'profile-update', profile: studentSelf }),
    { code: 'NOT_ALLOWED' },
  );
  await assert.rejects(
    s.as(admin, { action: 'submit', kind: 'profile-update', profile: studentSelf }),
    { code: 'NOT_ALLOWED' },
  );
  // No roster entry yet: nothing to confirm, only a correction can be sent.
  assert.deepEqual(await s.mine({ action: 'profile-status' }), {
    schoolYear: year,
    hasTable: true,
    confirmed: false,
    current: null,
    pending: null,
  });
  await assert.rejects(s.mine({ action: 'profile-confirm' }), { code: 'PROFILE_MISSING' });

  s.store.roster = studentRoster();
  const status = await s.mine({ action: 'profile-status' });
  assert.deepEqual(status.current, {
    role: 'student',
    profile: {
      schoolYear: year,
      entryYear: year - 1,
      studentNumber: '20312',
      grade: 2,
      section: 3,
      number: 12,
      name: '가상 학생',
    },
    classes: [s.assigned[0]],
  });
  assert.equal(status.confirmed, false);
  assert.deepEqual(await s.mine({ action: 'profile-confirm' }), { ok: true });
  assert.equal((await s.mine({ action: 'profile-status' })).confirmed, true);
  // A check of last school year does not count; neither does last year's student roster entry.
  s.store.check = { ...s.store.check, schoolYear: year - 1 };
  assert.equal((await s.mine({ action: 'profile-status' })).confirmed, false);
  s.store.roster = studentRoster({ schoolYear: year - 1 });
  assert.equal((await s.mine({ action: 'profile-status' })).current, null);
  await assert.rejects(s.mine({ action: 'profile-confirm' }), { code: 'PROFILE_MISSING' });
  // A new school year without a table: the check says so and last year's entry is not current.
  s.store.roster = studentRoster();
  s.deps.now = () => Date.parse('2027-03-02T00:00:00Z');
  assert.deepEqual(await s.mine({ action: 'profile-status' }), {
    schoolYear: year + 1,
    hasTable: false,
    confirmed: false,
    current: null,
    pending: null,
  });
  s.deps.now = () => NOW;
  // An entry written before 2026-12-23 without a school year counts by its last change.
  s.store.roster = studentRoster({ schoolYear: undefined });
  assert.equal((await s.mine({ action: 'profile-status' })).current.profile.schoolYear, year);
  s.store.roster = studentRoster({
    schoolYear: undefined,
    updatedAt: Date.parse('2026-02-20T00:00:00Z'),
  });
  assert.equal((await s.mine({ action: 'profile-status' })).current, null);
});

test('a student correction keeps the role and class, waits for approval and changes only the roster', async () => {
  const s = approvedAccount();
  s.store.roster = studentRoster();
  const sent = { grade: 2, section: 3, number: 13, name: '가상 학생' };
  await s.mine({ action: 'submit', kind: 'profile-update', profile: sent });
  const [row] = s.store.rows;
  assert.equal(row.kind, 'profile-update');
  assert.equal(row.currentRole, 'student');
  assert.equal(row.profile.studentNumber, '20313');
  assert.equal(row.before.studentNumber, '20312');
  assert.equal(row.toClass, null);
  // A teacher-shaped profile from a student, or a second open request, is refused.
  await assert.rejects(s.mine({ action: 'submit', kind: 'profile-update', profile: teacherSelf }), {
    code: 'INVALID_REQUEST',
  });
  assert.throws(() => input({ action: 'submit', kind: 'profile-update' }), {
    code: 'INVALID_REQUEST',
  });
  const status = await s.mine({ action: 'profile-status' });
  assert.equal(status.pending.id, row.id);
  assert.equal(status.pending.before.studentNumber, '20312');
  assert.equal(Object.hasOwn(status.pending, 'requester'), false);
  // Confirming the old details while a correction waits would contradict it.
  await assert.rejects(s.mine({ action: 'profile-confirm' }), { code: 'REQUEST_PENDING' });

  const preview = extras => s.as(admin, { action: 'preview', id: row.id, ...extras });
  await assert.rejects(preview(), { code: 'REFRESH_REQUIRED' });
  await assert.rejects(preview({ profile: sent, classId: 'c23' }), { code: 'INVALID_REQUEST' });
  // Another class is a class move (단계 3C), never part of a details correction.
  await assert.rejects(preview({ profile: { ...sent, section: 4 } }), {
    code: 'CLASS_MOVE_LATER',
  });
  const reviewed = await preview({ profile: sent });
  assert.deepEqual(reviewed.plan, {
    role: 'student',
    profile: row.profile,
    changes: [
      { field: 'studentNumber', before: '20312', after: '20313' },
      { field: 'number', before: 12, after: 13 },
    ],
    notApplied: [],
  });
  assert.equal(reviewed.request.before.studentNumber, '20312');
  // The review binds the roster entry it compared against.
  s.store.roster = studentRoster({ name: '가상 학생 바뀜' });
  await assert.rejects(
    s.as(admin, { action: 'approve', id: row.id, review: reviewed.review, reason, profile: sent }),
    { code: 'STALE_REQUEST' },
  );
  s.store.roster = studentRoster();
  const result = await s.as(admin, {
    action: 'approve',
    id: row.id,
    review: reviewed.review,
    reason,
    profile: sent,
  });
  // No followUps for a correction; its job has the roster step only (3B).
  assert.deepEqual(Object.keys(result).sort(), ['job', 'ok']);
  assert.equal(result.ok, true);
  assert.deepEqual(
    { state: result.job.state, main: result.job.main, steps: result.job.steps },
    { state: 'complete', main: 'roster', steps: { roster: 'done' } },
  );
  assert.equal(s.store.rows[0].status, 'approved');
  assert.equal(s.store.applied.length, 1);
  assert.equal(s.store.applied[0].plan.roster, classHash(studentRoster()));
});

test('a student without a class may correct the class code; the class itself is not connected here', async () => {
  const s = approvedAccount('student', 2);
  s.assigned.length = 0;
  s.store.roster = studentRoster({ uid: 'student-2' });
  const sent = { grade: 2, section: 4, number: 12, name: '가상 학생' };
  await s.mine({ action: 'submit', kind: 'profile-update', profile: sent });
  const reviewed = await s.as(admin, { action: 'preview', id: s.store.rows[0].id, profile: sent });
  assert.deepEqual(reviewed.plan.notApplied, ['class']);
  assert.deepEqual(
    reviewed.plan.changes.map(item => item.field),
    ['studentNumber', 'section'],
  );
});

test('a teacher correction applies the name only and lists the duties it leaves alone', async () => {
  const t = approvedAccount('teacher', 3);
  t.store.roster = { uid: 'teacher-3', role: 'teacher', name: '가상 교사', source: 'approval' };
  const sent = { ...teacherSelf, name: '가상 교사 새이름' };
  await t.mine({ action: 'submit', kind: 'profile-update', profile: sent });
  const [row] = t.store.rows;
  assert.deepEqual(row.before, { name: '가상 교사' });
  const reviewed = await t.as(admin, { action: 'preview', id: row.id, profile: sent });
  assert.deepEqual(reviewed.plan.changes, [
    { field: 'name', before: '가상 교사', after: '가상 교사 새이름' },
  ]);
  assert.deepEqual(reviewed.plan.notApplied, ['homeroom', 'subjects']);
  await t.as(admin, {
    action: 'approve',
    id: row.id,
    review: reviewed.review,
    reason,
    profile: sent,
  });
  assert.equal(t.store.rows[0].status, 'approved');
  // An account whose role changed since the request is not the one that asked.
  const u = approvedAccount('teacher', 4);
  await u.mine({ action: 'submit', kind: 'profile-update', profile: sent });
  u.user.customClaims = { role: 'student' };
  await assert.rejects(u.as(admin, { action: 'preview', id: u.store.rows[0].id, profile: sent }), {
    code: 'STALE_REQUEST',
  });
});

test('roster entries keep an administrator’s entry year and read older entries the same way', () => {
  const profile = {
    schoolYear: year,
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '가상 학생',
  };
  const base = { uid: 's', role: 'student', profile, actorUid: 'a', source: 'approval', ms: NOW };
  assert.deepEqual(rosterEntry({ ...base, current: null }), {
    uid: 's',
    role: 'student',
    name: '가상 학생',
    schoolYear: year,
    source: 'approval',
    updatedAt: NOW,
    updatedBy: 'a',
    entryYear: year - 1,
    entryYearSource: 'derived',
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
  });
  const edited = rosterEntry({
    ...base,
    profile: { ...profile, entryYear: year - 2, entryYearEdited: true },
    current: null,
  });
  assert.equal(edited.entryYearSource, 'admin');
  // A later derived value never replaces the administrator's entry year.
  const kept = rosterEntry({ ...base, current: edited });
  assert.equal(kept.entryYear, year - 2);
  assert.equal(kept.entryYearSource, 'admin');
  assert.deepEqual(
    rosterEntry({ ...base, role: 'teacher', profile: { name: '가상 교사', schoolYear: year } }),
    {
      uid: 's',
      role: 'teacher',
      name: '가상 교사',
      schoolYear: year,
      source: 'approval',
      updatedAt: NOW,
      updatedBy: 'a',
    },
  );
  assert.equal(rosterProfile(null), null);
  assert.equal(rosterProfile({ role: 'admin', name: 'x' }), null);
  assert.equal(currentRoster(studentRoster(), 'teacher', NOW), null);
  assert.deepEqual(rosterChanges('teacher', null, { name: '가상 교사' }), [
    { field: 'name', before: null, after: '가상 교사' },
  ]);
  // The request views carry the earlier entry of a correction to its owner and administrators.
  const view = requestView({ id: ids(1), kind: 'profile-update', status: 'pending', before: null });
  assert.equal(view.before, null);
  assert.equal(Object.hasOwn(requestView({ id: ids(1), kind: 'student-role' }), 'before'), false);
});
