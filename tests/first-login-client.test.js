// First-login self-report and easy administrator approval in the browser (추가 기능 4;
// docs/ROLES_AND_FIRST_LOGIN_20261220.md; 가입·승인 개편 v2 1단계). Synthetic people only; the
// server checks everything again (tests/class-requests-profile.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_APPROVAL_REASON,
  approvalExtras,
  choiceProblem,
  createClassRequestsController,
  followUpMessage,
  profileProblem,
  profileRequest,
} from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import {
  NO_TABLE_TEXT,
  blankProfileForm,
  numberPreview,
  profileSummary,
  renderFirstLogin,
} from '../src/views/first-login.js';
import { requestProfile, schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 20, 3);
const year = schoolYearOf(ms);
// 2학년 03 = 미래자동차과 1반 in the 2026 school class table.
const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year, section: '03', status: 'active' };
function controller(send, extra = {}) {
  return createClassRequestsController({
    getToken: async () => 'synthetic',
    send,
    now: () => ms,
    onChange() {},
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
    ...extra,
  });
}
const studentRow = (id, number, name, extra = {}) => ({
  kind: 'student-role',
  id,
  status: 'pending',
  currentRole: 'pending',
  currentClasses: [],
  requester: { uid: 'u-' + id, displayName: '', email: id + '@example.test' },
  profile: requestProfile('student-role', { grade: 2, section: 3, number, name }, ms),
  suggestion: { status: 'matched', classId: room.id },
  paperConsent: null,
  ...extra,
});
const change = (c, field, value, extra = {}) =>
  c.change({ target: { dataset: { requestField: field, ...extra }, value, checked: value } });
const type = (c, field, value, extra = {}, isComposing = false) =>
  c.input({
    type: 'input',
    target: { dataset: { requestField: field, ...extra }, value },
    isComposing,
  });

test('the student form asks 학년 → 학과·반 → 출석번호 → 이름 and sends no entry year', () => {
  const form = blankProfileForm();
  assert.equal(profileProblem(form, ms).field, 'grade');
  form.grade = '2';
  assert.equal(profileProblem(form, ms).field, 'section');
  form.section = '3';
  assert.equal(profileProblem(form, ms).field, 'number');
  form.number = '0';
  assert.equal(profileProblem(form, ms).field, 'number');
  form.number = '12';
  assert.equal(profileProblem(form, ms).field, 'name');
  form.name = '가상 하늘';
  assert.equal(profileProblem(form, ms), null);
  assert.deepEqual(profileRequest(form), {
    kind: 'student-role',
    profile: { grade: 2, section: 3, number: 12, name: '가상 하늘' },
  });
  assert.equal(numberPreview(form, ms).text, '학번 20312 · 2학년 미래자동차과 1반 12번');
  assert.equal(numberPreview(form, ms).state, 'ok');
  for (const [grade, section, number, expected] of [
    ['1', '8', '5', '학번 10805 · 1학년 신재생에너지과 1반 5번'],
    ['2', '7', '5', '학번 20705 · 2학년 신재생에너지과 1반 5번'],
    ['3', '7', '5', '학번 30705 · 3학년 신재생에너지과 1반 5번'],
  ])
    assert.equal(numberPreview({ grade, section, number }, ms).text, expected);
  // The stored profile derives the entry year; the student never chose it.
  const stored = requestProfile('student-role', profileRequest(form).profile, ms);
  assert.equal(stored.entryYear, year - 1);
  assert.equal(stored.studentNumber, '20312');
  assert.equal(
    profileSummary('student-role', stored, ms),
    '가상 하늘 · 학번 20312 · 2학년 미래자동차과 1반 12번',
  );
  // A 60-letter or foreign name with commas and brackets; 61 letters are refused.
  form.name = 'Kim, Ha-neul (가상)';
  assert.equal(profileProblem(form, ms), null);
  form.name = 'A'.repeat(60);
  assert.equal(profileProblem(form, ms), null);
  form.name = 'A'.repeat(61);
  assert.equal(profileProblem(form, ms).field, 'name');
  // Only the chosen grade's classes, in table order; 2학년 has 13 and 1학년 14.
  const html = renderFirstLogin({ profile: { ...blankProfileForm(), grade: '2' } }, ms);
  const options = [...html.matchAll(/<select id="first-login-section"[\s\S]*?<\/select>/g)][0][0];
  assert.equal((options.match(/<option value="\d+"/g) || []).length, 13);
  assert.match(
    options,
    /<option value="1">스마트기계과 1반<\/option>[\s\S]*<option value="13">신소재세라믹과 1반/,
  );
  assert.doesNotMatch(html, /first-login-entryYear|입학년도/);
  assert.match(html, /maxlength="60"/);
  assert.match(html, /data-request-action="submit" data-kind="student-role">승인 요청</);
});

test('a school year without a class table offers no class and blocks the student request', () => {
  const later = Date.UTC(2027, 2, 2, 3);
  const form = { ...blankProfileForm(), grade: '2', section: '3', number: '12', name: '가상 하늘' };
  assert.deepEqual(profileProblem(form, later), { field: 'grade', message: NO_TABLE_TEXT });
  assert.equal(numberPreview(form, later).text, NO_TABLE_TEXT);
  const html = renderFirstLogin({ profile: form }, later);
  assert.match(html, new RegExp(NO_TABLE_TEXT));
  assert.doesNotMatch(html, /first-login-section/);
  assert.match(html, /data-kind="student-role" disabled>승인 요청/);
  // A teacher without homeroom and subjects can still apply.
  const teacher = {
    ...blankProfileForm(),
    who: 'teacher',
    name: '가상 선생님',
    homeroomTeacher: 'no',
    noSubjects: true,
  };
  assert.equal(profileProblem(teacher, later), null);
  assert.equal(
    profileProblem({ ...teacher, homeroomTeacher: 'yes' }, later).field,
    'homeroomTeacher',
  );
});

test('the teacher form takes 담임/비담임, a homeroom class and several subjects with their own classes', () => {
  const teacher = { ...blankProfileForm(), who: 'teacher' };
  assert.equal(profileProblem(teacher, ms).field, 'name');
  teacher.name = '가상 선생님';
  assert.equal(profileProblem(teacher, ms).field, 'homeroomTeacher');
  teacher.homeroomTeacher = 'yes';
  assert.equal(profileProblem(teacher, ms).field, 'homeroomGrade');
  teacher.homeroomGrade = '2';
  assert.equal(profileProblem(teacher, ms).field, 'homeroomSection');
  teacher.homeroomSection = '3';
  assert.equal(profileProblem(teacher, ms).field, 'subjectName-0');
  teacher.subjects[0].name = '전기전자';
  assert.equal(profileProblem(teacher, ms).field, 'subjectClass-0');
  teacher.subjects[0].classes = ['1-8', '2-3'];
  assert.equal(profileProblem(teacher, ms), null);
  teacher.subjects.push({ name: '전기 전자', grade: '3', classes: ['3-7'] });
  assert.equal(profileProblem(teacher, ms).field, 'subjectName-1');
  teacher.subjects[1].name = '신재생에너지';
  assert.equal(profileProblem(teacher, ms), null);
  const { profile } = profileRequest(teacher);
  assert.deepEqual(profile, {
    name: '가상 선생님',
    homeroom: { grade: 2, section: 3 },
    subjects: [
      {
        name: '전기전자',
        classes: [
          { grade: 1, section: 8 },
          { grade: 2, section: 3 },
        ],
      },
      { name: '신재생에너지', classes: [{ grade: 3, section: 7 }] },
    ],
  });
  const stored = requestProfile('teacher-role', profile, ms);
  assert.equal(
    profileSummary('teacher-role', stored, ms),
    '가상 선생님 · 담임 2학년 미래자동차과 1반 · 전기전자 (1학년 신재생에너지과 1반, 2학년 미래자동차과 1반) · 신재생에너지 (3학년 신재생에너지과 1반)',
  );
  // "수업 학급 없음" sends an empty list, never an empty subject; 비담임 sends no homeroom.
  Object.assign(teacher, { homeroomTeacher: 'no', noSubjects: true });
  assert.equal(profileProblem(teacher, ms), null);
  assert.deepEqual(profileRequest(teacher).profile, {
    name: '가상 선생님',
    homeroom: null,
    subjects: [],
  });
  assert.equal(
    profileSummary(
      'teacher-role',
      requestProfile('teacher-role', profileRequest(teacher).profile, ms),
      ms,
    ),
    '가상 선생님 · 비담임 · 수업 학급 없음',
  );
  // A stored request from before has one subject; it reads as a list of one.
  const legacy = requestProfile(
    'teacher-role',
    {
      name: '가상 예전 선생님',
      homeroom: null,
      subject: { name: '전자', classes: [{ grade: 1, section: 7 }] },
    },
    ms,
  );
  assert.match(profileSummary('teacher-role', legacy, ms), /전자 \(1학년 전자과 1반\)/);
});

test('a pending user submits the self-report once and an empty or marked-up name never reaches the server', async () => {
  const calls = [];
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'mine') return Response.json({ role: 'pending', requests: [] });
    return Response.json({ ok: true });
  });
  c.reset('pending');
  await c.act('refresh');
  await c.act('submit', undefined, 'student-role');
  assert.equal(calls.length, 1);
  assert.equal(c.state.profileError.field, 'grade');
  change(c, 'grade', '2');
  change(c, 'section', '3');
  type(c, 'number', '12');
  type(c, 'name', '<b>가상</b> 하늘', {}, true);
  await c.act('submit', undefined, 'student-role');
  assert.equal(calls.length, 1);
  assert.equal(c.state.profileError.field, 'name');
  assert.doesNotMatch(renderClassRequests(c.state, ms), /<b>가상/);
  type(c, 'name', "가상 O'하늘", {}, true);
  // A new grade clears the class: class codes name other classes in another grade.
  change(c, 'grade', '1');
  assert.equal(c.state.profile.section, '');
  change(c, 'grade', '2');
  change(c, 'section', '3');
  // An administrator-only field is ignored for a pending user.
  c.input({ type: 'input', target: { dataset: { requestField: 'reason', id: 'x' }, value: 'no' } });
  assert.deepEqual(c.state.reasons, {});
  await c.act('submit', undefined, 'student-role');
  assert.deepEqual(calls[1], {
    action: 'submit',
    kind: 'student-role',
    profile: { grade: 2, section: 3, number: 12, name: "가상 O'하늘" },
  });
});

test('a pending teacher adds and removes subjects; only classes of the table are kept', async () => {
  const calls = [];
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'mine') return Response.json({ role: 'pending', requests: [] });
    return Response.json({ ok: true });
  });
  c.reset('pending');
  await c.act('refresh');
  change(c, 'who', 'teacher');
  type(c, 'name', '가상 선생님');
  change(c, 'homeroomTeacher', 'no');
  type(c, 'subjectName', '전기전자', { index: '0' });
  const tick = (index, value, checked = true) =>
    c.change({ target: { dataset: { requestField: 'subjectClass', index }, value, checked } });
  tick('0', '2-3');
  tick('0', '1-8');
  tick('0', '2-14'); // 2학년 has 13 classes
  tick('0', '9-1');
  assert.deepEqual(c.state.profile.subjects[0].classes, ['1-8', '2-3']);
  await c.act('subject-add');
  assert.equal(c.state.profile.subjects.length, 2);
  type(c, 'subjectName', '신재생에너지', { index: '1' });
  tick('1', '3-7');
  await c.act('subject-add');
  await c.act('subject-remove', '2');
  for (let n = 0; n < 6; n++) await c.act('subject-add');
  assert.equal(c.state.profile.subjects.length, 5);
  for (let n = 4; n > 1; n--) await c.act('subject-remove', String(n));
  const html = renderClassRequests(c.state, ms);
  assert.match(html, /id="first-login-subject-remove-1"/);
  // Each block shows the classes of its chosen grade; the other grades keep their ticks.
  assert.match(
    html,
    /id="first-login-class-0-1-8" data-request-field="subjectClass" data-index="0" value="1-8" checked/,
  );
  assert.doesNotMatch(html, /id="first-login-class-0-2-3"/);
  await c.act('submit', undefined, 'teacher-role');
  assert.equal(c.state.profileError, null);
  assert.deepEqual(
    calls.find(body => body.action === 'submit'),
    {
      action: 'submit',
      kind: 'teacher-role',
      profile: {
        name: '가상 선생님',
        homeroom: null,
        subjects: [
          {
            name: '전기전자',
            classes: [
              { grade: 1, section: 8 },
              { grade: 2, section: 3 },
            ],
          },
          { name: '신재생에너지', classes: [{ grade: 3, section: 7 }] },
        ],
      },
    },
  );
});

test('one click approves a self-reported student with the matched class and a default reason', async () => {
  const calls = [];
  const row = studentRow('a', 12, "가상 O'하늘");
  row.requester.displayName = '<img src=x onerror=bad>';
  const plan = {
    role: 'student',
    classroom: room,
    subjects: null,
    profile: row.profile,
  };
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    // A 3B server with no unfinished bulk approval (read once with the first list).
    if (body.action === 'run-status') return Response.json({ run: null });
    calls.push(body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: [row], classes: [room] });
    if (body.action === 'preview') return Response.json({ request: row, review: 'hash-a', plan });
    return Response.json({ ok: true, followUps: { roster: 'done', classroom: 'done' } });
  });
  c.reset('admin');
  await c.act('refresh');
  // 간단히 (the default): the name in the row opens the same card under it.
  await c.act('row-open', 'a');
  assert.equal(c.state.list.expanded, 'a');
  const html = renderClassRequests(c.state, ms);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /O'하늘/);
  assert.match(html, /O&#39;하늘/);
  assert.match(html, /확인하고 승인/);
  assert.match(
    html,
    /<p class="request-number" id="request-label-a">학번 20312 · 2학년 미래자동차과 1반 12번<\/p>/,
  );
  // The class name comes first in the picker, so a narrow select still shows it.
  assert.match(
    html,
    new RegExp(
      `<option value="c2-3" selected>2학년 3반 \\(추천\\) · ${year}학년도 · 고등학교 2학년</option>`,
    ),
  );
  assert.doesNotMatch(html, /request-confirm-a/);
  await c.act('preview', 'a');
  assert.deepEqual(calls[1], {
    action: 'preview',
    id: 'a',
    profile: { grade: 2, section: 3, number: 12, name: "가상 O'하늘" },
    classId: room.id,
  });
  // The confirmation shows the student number next to 학과·반.
  assert.match(renderClassRequests(c.state, ms), /학번 20312 · 2학년 미래자동차과 1반<\/p>/);
  await c.act('approve', 'a');
  assert.deepEqual(calls[2], {
    action: 'approve',
    id: 'a',
    review: 'hash-a',
    reason: DEFAULT_APPROVAL_REASON,
    profile: calls[1].profile,
    classId: room.id,
  });
  assert.match(c.state.message, /이름·학번 저장·학급 배정까지 마쳤어요/);
  assert.equal(
    followUpMessage({ roster: 'done', subjects: 'failed:CLASS_NOT_FOUND' }).includes(
      '하지 못했어요',
    ),
    true,
  );
  // A teacher has no 학번, so their roster step reads 이름 저장.
  assert.equal(
    followUpMessage({ roster: 'done', subjects: 'done' }, 'teacher'),
    ' 이름 저장·수업 학급 등록까지 마쳤어요.',
  );
});

test('an administrator correction is checked like the server and undoes the match, confirmation and selection', async () => {
  const third = { id: 'c3-1', grade: 12, name: '3학년 1반', year, section: '01', status: 'active' };
  const row = studentRow('a', 12, '가상 하늘');
  const c = controller(async () =>
    Response.json({ role: 'admin', requests: [row], classes: [room, third] }),
  );
  c.reset('admin');
  await c.act('refresh');
  // 자세히: every card in full, as the list showed them before the stage 3A table.
  await c.act('list-view', 'full');
  const choice = c.state.choices.a;
  assert.equal(approvalExtras({ ...row, profile: null }, choice, ms), null);
  change(c, 'select', true, { id: 'a' });
  assert.deepEqual(c.state.selected, ['a']);
  await c.act('edit', 'a');
  // A corrected name already leaves the bulk selection.
  assert.equal(type(c, 'edit-name', '가상 고친 하늘', { id: 'a' }), true);
  assert.deepEqual(c.state.selected, []);
  type(c, 'edit-number', '1x', { id: 'a' });
  assert.equal(approvalExtras(row, choice, ms), null);
  assert.equal(choiceProblem(row, choice, c.state.classes, ms).field, 'edit');
  type(c, 'edit-number', '13', { id: 'a' });
  // A new grade clears 학과·반 and the class; the matching class is found again.
  change(c, 'edit-grade', '3', { id: 'a' });
  assert.deepEqual([choice.section, choice.classId], ['', '']);
  change(c, 'edit-section', '1', { id: 'a' });
  assert.equal(choice.classId, third.id);
  assert.match(renderClassRequests(c.state, ms), /학번 30113 · 3학년 스마트기계과 1반 13번/);
  assert.deepEqual(approvalExtras(row, choice, ms), {
    profile: { grade: 3, section: 1, number: 13, name: '가상 고친 하늘' },
    classId: third.id,
  });
  // Only an administrator's own entry year is sent (repeaters, transfers).
  change(c, 'edit-entryYear', String(year - 1), { id: 'a' });
  assert.deepEqual(approvalExtras(row, choice, ms).profile, {
    grade: 3,
    section: 1,
    number: 13,
    name: '가상 고친 하늘',
    entryYear: year - 1,
  });
  assert.equal(
    requestProfile('student-role', approvalExtras(row, choice, ms).profile, ms, { admin: true })
      .entryYearEdited,
    true,
  );
  // A student never goes without a class.
  change(c, 'choice-class', '', { id: 'a' });
  assert.equal(choiceProblem(row, choice, c.state.classes, ms).field, 'class');
});

test('a class that is not the one exact match needs the administrator to confirm the connection', async () => {
  const yearless = { id: 'old-2-3', grade: 11, name: '예전 2-3', section: '3', status: 'active' };
  const row = studentRow('a', 12, '가상 하늘', { suggestion: { status: 'confirm', classId: '' } });
  const calls = [];
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    // A 3B server with no unfinished bulk approval (read once with the first list).
    if (body.action === 'run-status') return Response.json({ run: null });
    calls.push(body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: [row], classes: [yearless] });
    return Response.json({ request: row, review: 'hash-a' });
  });
  c.reset('admin');
  await c.act('refresh');
  // 자세히: every card in full, as the list showed them before the stage 3A table.
  await c.act('list-view', 'full');
  let html = renderClassRequests(c.state, ms);
  assert.match(html, /학년도가 적히지 않은 학급만 맞아요/);
  assert.match(html, /학급 확인 필요 · 한 명씩 확인하고 승인해 주세요/);
  assert.doesNotMatch(html, /id="request-select-a"/);
  await c.act('select-all');
  assert.deepEqual(c.state.selected, []);
  await c.act('preview', 'a');
  assert.equal(calls.length, 1);
  assert.match(c.state.error, /배정할 학급을 골라/);
  change(c, 'choice-class', yearless.id, { id: 'a' });
  html = renderClassRequests(c.state, ms);
  assert.match(html, /id="request-confirm-a" data-request-field="choice-confirm"/);
  await c.act('preview', 'a');
  assert.equal(calls.length, 1);
  assert.match(c.state.error, /연결할지 확인/);
  change(c, 'choice-confirm', true, { id: 'a' });
  await c.act('preview', 'a');
  assert.deepEqual(calls[1], {
    action: 'preview',
    id: 'a',
    profile: { grade: 2, section: 3, number: 12, name: '가상 하늘' },
    classId: yearless.id,
    classConfirmed: true,
  });
  // Two classes of this year for one slot: the administrator picks and confirms one.
  const twin = { ...room, id: 'c2-3-b', name: '2학년 3반 (둘째)' };
  assert.equal(
    choiceProblem(
      row,
      { ...c.state.choices.a, classId: room.id, classConfirmed: false },
      [room, twin],
      ms,
    ).field,
    'confirm',
  );
});

test('a teacher request keeps each subject with its own classes and warns about a taken homeroom', async () => {
  const first = { id: 'c1-8', grade: 10, name: '1학년 8반', year, section: '08', status: 'active' };
  const profile = requestProfile(
    'teacher-role',
    {
      name: '가상 선생님',
      homeroom: { grade: 2, section: 3 },
      subjects: [
        {
          name: '전기전자',
          classes: [
            { grade: 1, section: 8 },
            { grade: 2, section: 3 },
          ],
        },
        { name: '신재생에너지', classes: [{ grade: 3, section: 7 }] },
      ],
    },
    ms,
  );
  const row = {
    kind: 'teacher-role',
    id: 't',
    status: 'pending',
    currentRole: 'pending',
    currentClasses: [],
    requester: { uid: 'u-t', displayName: '', email: 't@example.test' },
    profile,
    suggestion: {
      status: 'matched',
      classId: room.id,
      homeroomTaken: true,
      subjects: [
        { name: '전기전자', classIds: [first.id, room.id], missing: 0 },
        { name: '신재생에너지', classIds: [], missing: 1 },
      ],
    },
  };
  const c = controller(async () =>
    Response.json({ role: 'admin', requests: [row], classes: [room, first] }),
  );
  c.reset('admin');
  await c.act('refresh');
  // 자세히: every card in full, as the list showed them before the stage 3A table.
  await c.act('list-view', 'full');
  const html = renderClassRequests(c.state, ms);
  assert.match(html, /이미 담임 선생님이 있어요/);
  assert.match(html, /id="request-subject-t-0-c1-8"[^>]* checked/);
  assert.match(html, /신청한 학급 중 1개는 맞는 학급이 없어요/);
  assert.doesNotMatch(html, /request-select-t/);
  assert.deepEqual(approvalExtras(row, c.state.choices.t, ms), {
    profile: {
      name: '가상 선생님',
      homeroom: { grade: 2, section: 3 },
      subjects: [
        {
          name: '전기전자',
          classes: [
            { grade: 1, section: 8 },
            { grade: 2, section: 3 },
          ],
        },
        { name: '신재생에너지', classes: [{ grade: 3, section: 7 }] },
      ],
    },
    classId: room.id,
    // Every subject goes by name, one without classes too (the server drops it from the plan).
    subjects: [
      { name: '전기전자', classIds: [first.id, room.id] },
      { name: '신재생에너지', classIds: [] },
    ],
  });
  c.change({
    target: {
      dataset: { requestField: 'choice-subject', id: 't', index: '0' },
      value: room.id,
      checked: false,
    },
  });
  assert.deepEqual(approvalExtras(row, c.state.choices.t, ms).subjects, [
    { name: '전기전자', classIds: [first.id] },
    { name: '신재생에너지', classIds: [] },
  ]);
  // A homeroom teacher is approved into the homeroom class: no class, no preview.
  c.change({ target: { dataset: { requestField: 'choice-class', id: 't' }, value: '' } });
  assert.equal(choiceProblem(row, c.state.choices.t, [room, first], ms).field, 'class');
  assert.match(
    renderClassRequests(c.state, ms),
    /<option value="">담임 학급을 골라 주세요<\/option>/,
  );
  // A request from before (one subject) is sent in the new shape.
  const legacy = {
    ...row,
    id: 'l',
    profile: requestProfile(
      'teacher-role',
      {
        name: '가상 예전',
        homeroom: null,
        subject: { name: '전자', classes: [{ grade: 1, section: 8 }] },
      },
      ms,
    ),
    suggestion: { status: 'none', classId: '', subjectClassIds: [first.id] },
  };
  const d = controller(async () =>
    Response.json({ role: 'admin', requests: [legacy], classes: [room, first] }),
  );
  d.reset('admin');
  await d.act('refresh');
  assert.deepEqual(approvalExtras(legacy, d.state.choices.l, ms), {
    profile: {
      name: '가상 예전',
      homeroom: null,
      subjects: [{ name: '전자', classes: [{ grade: 1, section: 8 }] }],
    },
    subjects: [{ name: '전자', classIds: [first.id] }],
  });
});

test('bulk approval previews first, approves one at a time and stops on an unknown result', async () => {
  const rows = [
    studentRow('a', 12, '가상 하나'),
    studentRow('b', 13, '가상 두리'),
    studentRow('c', 14, '가상 세리'),
  ];
  const calls = [];
  let listed = rows;
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: listed, classes: [room] });
    if (body.action === 'bulk-preview')
      return Response.json({
        items: body.items.map(item =>
          item.id === 'b'
            ? { id: 'b', code: 'REQUEST_NOT_PENDING' }
            : { id: item.id, review: 'r-' + item.id },
        ),
      });
    if (body.id === 'c') return Response.json({ code: 'INTERNAL' }, { status: 500 });
    return Response.json({ ok: true, followUps: { roster: 'done', classroom: 'done' } });
  });
  c.reset('admin');
  await c.act('refresh');
  await c.act('bulk-preview');
  assert.match(c.state.error, /먼저 골라/);
  await c.act('select-all');
  assert.deepEqual(c.state.selected, ['a', 'b', 'c']);
  await c.act('bulk-preview');
  assert.deepEqual(
    calls.at(-1).items.map(item => [item.id, item.classId, item.profile.number]),
    [
      ['a', room.id, 12],
      ['b', room.id, 13],
      ['c', room.id, 14],
    ],
  );
  assert.equal(c.state.bulk.items.length, 3);
  assert.match(
    renderClassRequests(c.state, ms),
    /가상 하나 · 학번 20312 · 2학년 미래자동차과 1반 12번/,
  );
  listed = [rows[1]];
  await c.act('bulk-approve');
  const approvals = calls.filter(body => body.action === 'approve');
  assert.deepEqual(
    approvals.map(body => [body.id, body.review, body.reason]),
    [
      ['a', 'r-a', DEFAULT_APPROVAL_REASON],
      ['c', 'r-c', DEFAULT_APPROVAL_REASON],
    ],
  );
  // a is approved, b had closed (skipped), c got no clear answer (결과 확인 필요) and stops the rest.
  const result = c.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    ['a'],
  );
  assert.deepEqual(
    result.skipped.map(item => [item.id, item.code]),
    [['b', 'REQUEST_NOT_PENDING']],
  );
  assert.deepEqual(
    result.verify.map(item => item.id),
    ['c'],
  );
  assert.deepEqual([result.notRun, result.stop], [[], 'UNKNOWN']);
  assert.match(renderClassRequests(c.state, ms), /선택한 3명 중 1명을 승인했어요/);
  assert.deepEqual(c.state.selected, []);
  // The summary stays until the administrator closes it.
  await c.act('bulk-cancel');
  assert.equal(c.state.bulk, null);
});

test('only self-reported students with a confirmed class can be put into a bulk approval', async () => {
  const teacherRow = {
    ...studentRow('t', 12, '가상 선생님'),
    kind: 'teacher-role',
    profile: requestProfile(
      'teacher-role',
      { name: '가상 선생님', homeroom: null, subjects: [] },
      ms,
    ),
    suggestion: null,
  };
  const plain = { ...studentRow('p', 12, '가상'), profile: null, suggestion: null };
  const c = controller(async () =>
    Response.json({ role: 'admin', requests: [teacherRow, plain], classes: [room] }),
  );
  c.reset('admin');
  await c.act('refresh');
  await c.act('select-all');
  assert.deepEqual(c.state.selected, []);
  assert.doesNotMatch(renderClassRequests(c.state, ms), /class-request-bulk-start/);
  // A student whose class is missing stays out; the matched one can be selected.
  const missing = studentRow('m', 5, '가상 학급 없음', {
    suggestion: { status: 'missing', classId: '' },
  });
  const matched = studentRow('k', 6, '가상 맞음');
  const d = controller(async () =>
    Response.json({ role: 'admin', requests: [missing, matched], classes: [] }),
  );
  d.reset('admin');
  await d.act('refresh');
  // No class document at all: even the server's match is not on the list, so nothing is bulkable.
  await d.act('select-all');
  assert.deepEqual(d.state.selected, []);
  assert.match(
    renderClassRequests(d.state, ms),
    /학급이나 명렬을 확인할 학생 2명은 한 명씩 승인해요/,
  );
  change(d, 'select', true, { id: 'm' });
  assert.deepEqual(d.state.selected, []);
});

test('a 학교 정보 변경 요청 shows both versions, the changes and what this approval leaves unchanged', async () => {
  const before = requestProfile(
    'student-role',
    { grade: 2, section: 3, number: 12, name: '가상 하늘' },
    ms,
  );
  const after = requestProfile(
    'student-role',
    { grade: 2, section: 3, number: 12, name: '가상 고친 하늘' },
    ms,
  );
  const row = {
    kind: 'profile-update',
    id: 'u',
    status: 'pending',
    currentRole: 'student',
    currentClasses: [room],
    requester: { uid: 'u-u', displayName: '', email: 'u@example.test' },
    profile: after,
    before,
  };
  const calls = [];
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    // A 3B server with no unfinished bulk approval (read once with the first list).
    if (body.action === 'run-status') return Response.json({ run: null });
    calls.push(body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: [row], classes: [room] });
    if (body.action === 'preview')
      return Response.json({
        request: row,
        review: 'hash-u',
        plan: {
          role: 'student',
          profile: after,
          changes: [{ field: 'name', before: '가상 하늘', after: '가상 고친 하늘' }],
          notApplied: ['class'],
        },
      });
    return Response.json({ code: 'CLASS_MOVE_LATER' }, { status: 409 });
  });
  c.reset('admin');
  await c.act('refresh');
  // 자세히: every card in full, as the list showed them before the stage 3A table.
  await c.act('list-view', 'full');
  // The administrator may correct the sent details, but there is no class to pick.
  assert.equal(c.state.choices.u.classId, '');
  assert.equal(choiceProblem(row, c.state.choices.u, [room], ms), null);
  let html = renderClassRequests(c.state, ms);
  assert.match(html, /<strong>학교 정보 변경 요청<\/strong>/);
  assert.match(html, /<h4>지금 정보<\/h4><p>가상 하늘 · 학번 20312/);
  assert.match(html, /<h4>고친 정보<\/h4><p>가상 고친 하늘 · 학번 20312/);
  assert.match(html, /id="request-edit-u"/);
  assert.doesNotMatch(html, /request-select-u|request-class-u|request-paper|request-subject-u/);
  await c.act('preview', 'u');
  assert.deepEqual(calls[1], {
    action: 'preview',
    id: 'u',
    profile: { grade: 2, section: 3, number: 12, name: '가상 고친 하늘' },
  });
  html = renderClassRequests(c.state, ms);
  assert.match(html, /<li><span>이름<\/span> 가상 하늘 → <strong>가상 고친 하늘<\/strong><\/li>/);
  assert.match(
    html,
    /이번 승인으로 바뀌지 않아요 · 학급 배정\. 학급 배정과 반 이동은 학급 메뉴에서 해요/,
  );
  await c.act('approve', 'u');
  assert.deepEqual(calls[2], {
    action: 'approve',
    id: 'u',
    review: 'hash-u',
    reason: DEFAULT_APPROVAL_REASON,
    profile: { grade: 2, section: 3, number: 12, name: '가상 고친 하늘' },
  });
  assert.match(c.state.error, /반 이동은 학급 메뉴의 이동 절차로/);
  // A teacher's correction leaves the homeroom and subject classes to their own pages.
  const teacherBefore = { name: '가상 선생님' };
  const teacherAfter = requestProfile(
    'teacher-role',
    { name: '가상 고친 선생님', homeroom: { grade: 2, section: 3 }, subjects: [] },
    ms,
  );
  const teacherRow = {
    ...row,
    id: 'v',
    currentRole: 'teacher',
    profile: teacherAfter,
    before: teacherBefore,
  };
  const t = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action === 'list')
      return Response.json({ role: 'admin', requests: [teacherRow], classes: [room] });
    return Response.json({
      request: teacherRow,
      review: 'hash-v',
      plan: {
        role: 'teacher',
        profile: teacherAfter,
        changes: [{ field: 'name', before: '가상 선생님', after: '가상 고친 선생님' }],
        notApplied: ['homeroom'],
      },
    });
  });
  t.reset('admin');
  await t.act('refresh');
  // 자세히: every card in full, as the list showed them before the stage 3A table.
  await t.act('list-view', 'full');
  assert.deepEqual(approvalExtras(teacherRow, t.state.choices.v, ms), {
    profile: { name: '가상 고친 선생님', homeroom: { grade: 2, section: 3 }, subjects: [] },
  });
  html = renderClassRequests(t.state, ms);
  assert.doesNotMatch(html, /request-class-v|request-subject-v|비담임교사로/);
  await t.act('preview', 'v');
  assert.match(
    renderClassRequests(t.state, ms),
    /바뀌지 않아요 · 담임 학급\. 담임·수업 학급은 학급 메뉴와 교사 업무 메뉴에서 바꿔요/,
  );
});
