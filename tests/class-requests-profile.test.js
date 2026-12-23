// First-login self-reports on stage 4 requests (docs/ROLES_AND_FIRST_LOGIN_20261220.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, proposedRequest, requestInput } from '../server/class-requests-core.mjs';
import { classFail, classHash } from '../server/class-management-core.mjs';
import { schoolYearOf } from '../src/school-roster.js';

const year = schoolYearOf();
const ids = n => 'abcabcab-1234-4444-abcd-00000000000' + n;
const reason = '학번과 이름을 확인했어요';
const rooms = [
  { id: 'c23', name: '가상 2-3', year, grade: 11, section: '3', status: 'active', version: 4 },
  { id: 'c21', name: '가상 2-1', year, grade: 11, section: '1', status: 'active', version: 2 },
  { id: 'c22', name: '가상 2-2', year, grade: 11, section: '2', status: 'active', version: 2 },
];
const studentSelf = { entryYear: year - 1, studentNumber: '20312', name: '가상 학생' };
const teacherSelf = {
  name: '가상 교사',
  homeroom: { grade: 2, section: 1 },
  subject: {
    name: '수학',
    classes: [
      { grade: 2, section: 1 },
      { grade: 2, section: 2 },
    ],
  },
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

function fixture(kind = 'student-role', profile = studentSelf, n = 1) {
  const applicant = person('applicant-' + n);
  const row = {
    ...proposedRequest(applicant, requestInput({ action: 'submit', kind, profile }), {
      assigned: [],
      classes: [],
    }),
    id: ids(n),
    status: 'pending',
    createdAt: 1,
  };
  const calls = { roster: [], classes: [], subjects: [], after: [], grants: [] };
  const deps = {
    rows: async () => [row],
    find: async (actor, id) => {
      if (id !== row.id) classFail(404, 'REQUEST_NOT_FOUND');
      return { ...row };
    },
    context: async () => ({ assigned: [], classes: [] }),
    classList: async () => rooms,
    paperStatus: async () =>
      new Map([[applicant.uid, { schoolYear: year, receivedOn: year + '-03-02', items: {} }]]),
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
      preview: async input => ({ review: classHash(input) }),
      apply: async input => {
        calls.classes.push(input);
        return { operation: { status: 'completed', id: input.requestId } };
      },
    },
    saveRoster: async (uid, role, saved) => calls.roster.push({ uid, role, saved }),
    addSubject: async (uid, subject) => calls.subjects.push({ uid, subject }),
    afterApproval: async (item, followUps) => calls.after.push({ id: item.id, followUps }),
  };
  const send = data => handleRequest(deps, admin, requestInput(data), 'token');
  return { applicant, row, calls, deps, send };
}

test('the self-report is validated, stored on the request and returned only to its owner and administrators', async () => {
  const f = fixture();
  assert.deepEqual(f.row.profile, {
    entryYear: year - 1,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '가상 학생',
  });
  for (const profile of [
    { ...studentSelf, studentNumber: '40312' },
    { ...studentSelf, role: 'admin' },
    teacherSelf,
  ])
    assert.throws(() => requestInput({ action: 'submit', kind: 'student-role', profile }), {
      code: 'INVALID_REQUEST',
    });
  assert.throws(
    () =>
      requestInput({
        action: 'submit',
        kind: 'student-assign',
        toClassId: 'c1',
        profile: studentSelf,
      }),
    { code: 'INVALID_REQUEST' },
  );
  const list = await f.send({ action: 'list' });
  const [view] = list.requests;
  assert.equal(view.profile.name, '가상 학생');
  assert.deepEqual(view.suggestion, { classId: 'c23', status: 'matched', warning: '' });
  assert.equal(view.paperConsent.current, true);
  assert.deepEqual(
    list.classes.map(item => item.id),
    ['c23', 'c21', 'c22'],
  );
  assert.equal(Object.hasOwn(list.classes[0], 'version'), false);
});

test('“확인하고 승인” grants the role, then saves the roster and assigns the reviewed class', async () => {
  const f = fixture();
  const preview = await f.send({
    action: 'preview',
    id: f.row.id,
    classId: 'c23',
    profile: studentSelf,
  });
  assert.equal(preview.plan.classroom.id, 'c23');
  assert.equal(preview.plan.role, 'student');
  // The review binds the class choice: another class or no class needs a new preview.
  await assert.rejects(
    f.send({
      action: 'approve',
      id: f.row.id,
      review: preview.review,
      reason,
      classId: 'c21',
      profile: studentSelf,
    }),
    { code: 'STALE_REQUEST' },
  );
  await assert.rejects(
    f.send({ action: 'approve', id: f.row.id, review: preview.review, reason }),
    { code: 'STALE_REQUEST' },
  );
  assert.deepEqual(f.calls.grants, []);
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: preview.review,
    reason,
    classId: 'c23',
    profile: studentSelf,
  });
  assert.deepEqual(result, { ok: true, followUps: { roster: 'done', classroom: 'done' } });
  assert.deepEqual(f.calls.grants, [{ role: 'student' }]);
  assert.equal(f.calls.roster[0].saved.name, '가상 학생');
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

test('a failed class step is reported and never undoes or repeats the role grant', async () => {
  const f = fixture();
  f.deps.classes.apply = async () => classFail(409, 'CLASS_CHANGED');
  const preview = await f.send({ action: 'preview', id: f.row.id, classId: 'c23' });
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: preview.review,
    reason,
    classId: 'c23',
  });
  assert.deepEqual(result.followUps, { classroom: 'failed:CLASS_CHANGED' });
  assert.equal(f.row.status, 'approved');
  assert.equal(f.calls.grants.length, 1);
  await assert.rejects(
    f.send({ action: 'approve', id: f.row.id, review: preview.review, reason, classId: 'c23' }),
    { code: 'REQUEST_CLOSED' },
  );
});

test('a teacher approval assigns the homeroom and records the subject classes as a duty', async () => {
  const f = fixture('teacher-role', teacherSelf, 2);
  const list = await f.send({ action: 'list' });
  assert.deepEqual(list.requests[0].suggestion, {
    classId: 'c21',
    status: 'matched',
    subjectClassIds: ['c21', 'c22'],
    subjectMissing: 0,
  });
  const choice = { classId: 'c21', subjectClassIds: ['c21', 'c22'], profile: teacherSelf };
  const preview = await f.send({ action: 'preview', id: f.row.id, ...choice });
  assert.deepEqual(preview.plan.subjects, {
    subject: '수학',
    classes: [
      { id: 'c21', name: '가상 2-1', year, grade: 11, section: '1' },
      { id: 'c22', name: '가상 2-2', year, grade: 11, section: '2' },
    ],
  });
  const result = await f.send({
    action: 'approve',
    id: f.row.id,
    review: preview.review,
    reason,
    ...choice,
  });
  assert.deepEqual(result.followUps, { roster: 'done', classroom: 'done', subjects: 'done' });
  assert.deepEqual(f.calls.subjects, [
    { uid: f.applicant.uid, subject: { subject: '수학', classIds: ['c21', 'c22'] } },
  ]);
  assert.equal(f.calls.classes[0].change.role, 'teacher');
  // Subject classes need a subject, an active class, and a teacher request.
  const student = fixture('student-role', studentSelf, 3);
  await assert.rejects(
    student.send({ action: 'preview', id: student.row.id, subjectClassIds: ['c21'] }),
    {
      code: 'INVALID_REQUEST',
    },
  );
  const closedClass = fixture('teacher-role', teacherSelf, 4);
  await assert.rejects(
    closedClass.send({ action: 'preview', id: closedClass.row.id, classId: 'gone' }),
    {
      code: 'CLASS_NOT_FOUND',
    },
  );
});

test('bulk preview prepares each student separately and reports problems per row', async () => {
  const f = fixture();
  const bulk = await f.send({
    action: 'bulk-preview',
    items: [
      { id: f.row.id, classId: 'c23', profile: studentSelf },
      { id: ids(8), classId: 'c23' },
    ],
  });
  assert.equal(bulk.items[0].plan.classroom.id, 'c23');
  assert.match(bulk.items[0].review, /^[a-f0-9]{64}$/);
  assert.deepEqual(bulk.items[1], { id: ids(8), code: 'REQUEST_NOT_FOUND' });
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
    assert.throws(() => requestInput({ action: 'bulk-preview', items }), {
      code: 'INVALID_REQUEST',
    });
  assert.throws(
    () => requestInput({ action: 'bulk-preview', items: [{ id: ids(1) }, { id: ids(1) }] }),
    { code: 'INVALID_REQUEST' },
  );
  const teacher = fixture('teacher-role', teacherSelf, 5);
  const refused = await teacher.send({ action: 'bulk-preview', items: [{ id: teacher.row.id }] });
  assert.equal(refused.items[0].code, 'BULK_STUDENTS_ONLY');
  const applicant = { role: 'pending', identity: { uid: 'x' }, user: person('x') };
  await assert.rejects(
    handleRequest(
      f.deps,
      applicant,
      requestInput({ action: 'bulk-preview', items: [{ id: ids(1) }] }),
    ),
    { code: 'NOT_ALLOWED' },
  );
});
