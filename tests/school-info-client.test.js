// 내 학교 정보 in the browser (가입·승인 개편 v2 1단계). An approved student or teacher checks the
// school details once a school year, sends a correction as a profile-update request, or cancels
// it. Nothing here changes a role, a class or a duty. Synthetic people only; the server side is in
// tests/class-requests-profile.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClassRequestsController, schoolInfoFirst } from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { NO_TABLE_TEXT, formFromProfile } from '../src/views/first-login.js';
import { schoolInfoShown, schoolInfoStatus } from '../src/views/school-info.js';
import { schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 20, 3);
const year = schoolYearOf(ms);
// 2학년 03 = 미래자동차과 1반 in the 2026 school class table.
const room = { id: 'c2-3', name: '2학년 3반', year, grade: 11, section: '03' };
const studentProfile = {
  schoolYear: year,
  entryYear: year - 1,
  studentNumber: '20312',
  grade: 2,
  section: 3,
  number: 12,
  name: '가상 하늘',
};
const status = (extra = {}) => ({
  schoolYear: year,
  hasTable: true,
  confirmed: false,
  current: { role: 'student', profile: studentProfile, classes: [room] },
  pending: null,
  ...extra,
});

// A fake request server: answers profile-status from `server.status` and records every call.
function setup(role, server) {
  const calls = [];
  const changes = [];
  const c = createClassRequestsController({
    getToken: async () => 'synthetic',
    now: () => ms,
    onChange: hint => changes.push(hint),
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
    send: async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body);
      const answer = server.answer?.(body);
      if (answer) return answer;
      if (body.action === 'profile-status') return Response.json(server.status);
      if (body.action === 'mine') return Response.json({ role, requests: [] });
      return Response.json({ ok: true });
    },
  });
  c.reset(role);
  return { c, calls, changes };
}
const type = (c, field, value, extra = {}) =>
  c.input({ type: 'input', target: { dataset: { requestField: field, ...extra }, value } });
const change = (c, field, value, extra = {}) =>
  c.change({ target: { dataset: { requestField: field, ...extra }, value, checked: value } });

test('a student checks this year: 나중에 하기 → 내 학교 정보 보기 → 정보가 맞아요', async () => {
  const server = { status: status() };
  const { c, calls } = setup('student', server);
  await c.loadInfo();
  assert.deepEqual(calls, [{ action: 'profile-status' }]);
  assert.equal(schoolInfoStatus(c.state.info), 'needs');
  assert.equal(schoolInfoFirst(c.state), true);
  let html = renderClassRequests(c.state, ms);
  assert.match(
    html,
    new RegExp(`<h3 id="school-info-title">${year}학년도 학교 정보를 확인해 주세요</h3>`),
  );
  assert.match(
    html,
    /지금 저장된 정보<\/span> <strong>가상 하늘 · 학번 20312 · [^<]* · 지금 학급 2학년 3반<\/strong>/,
  );
  assert.ok(html.indexOf('id="school-info"') < html.indexOf('<h2'), 'the card comes first');
  await c.act('info-later');
  assert.equal(schoolInfoShown(c.state.info), false);
  assert.equal(schoolInfoFirst(c.state), false);
  html = renderClassRequests(c.state, ms);
  assert.match(html, /내 학교 정보 · 아직 확인하지 않았어요/);
  assert.match(html, /id="school-info-open"/);
  assert.equal(calls.length, 1, 'putting it off sends nothing');
  await c.act('info-open');
  assert.equal(schoolInfoShown(c.state.info), true);
  server.status = status({ confirmed: true });
  await c.act('info-confirm');
  assert.deepEqual(calls.slice(1), [{ action: 'profile-confirm' }, { action: 'profile-status' }]);
  assert.equal(schoolInfoStatus(c.state.info), 'confirmed');
  assert.match(c.state.info.message, /학교 정보를 확인했어요/);
  html = renderClassRequests(c.state, ms);
  assert.match(html, new RegExp(`${year}학년도 확인을 마쳤어요`));
  assert.doesNotMatch(html, /school-info-confirm/);
  await c.act('info-close');
  assert.match(renderClassRequests(c.state, ms), new RegExp(`내 학교 정보 · ${year}학년도 확인함`));
});

test('an account marked as confirmed this year sends nothing at sign-in and opens the card on request', async () => {
  const server = { status: status({ confirmed: true }) };
  const { c, calls } = setup('teacher', server);
  c.markInfoConfirmed(year);
  assert.equal(calls.length, 0, 'the users document mark replaces the sign-in request');
  assert.equal(schoolInfoShown(c.state.info), false);
  assert.equal(schoolInfoFirst(c.state), false);
  let html = renderClassRequests(c.state, ms);
  assert.match(html, new RegExp(`내 학교 정보 · ${year}학년도 확인함`));
  assert.match(
    html,
    /id="school-info-open" class="button secondary" data-request-action="info-view"/,
  );
  await c.act('info-view');
  assert.deepEqual(calls, [{ action: 'profile-status' }]);
  assert.equal(schoolInfoShown(c.state.info), true, 'the loaded card opens');
  html = renderClassRequests(c.state, ms);
  assert.match(html, new RegExp(`${year}학년도 확인을 마쳤어요`));
  // Administrators and accounts already loaded ignore the mark.
  const admin = setup('admin', server);
  admin.c.markInfoConfirmed(year);
  assert.equal(admin.c.state.info.markedYear, null);
  c.markInfoConfirmed(year - 1);
  assert.equal(c.state.info.markedYear, year);
});

test('고칠 게 있어요 fills the form, sends a profile-update and can be cancelled', async () => {
  const server = { status: status() };
  const { c, calls } = setup('student', server);
  await c.loadInfo();
  await c.act('info-edit');
  assert.deepEqual(
    [c.state.profile.grade, c.state.profile.section, c.state.profile.number, c.state.profile.name],
    ['2', '3', '12', '가상 하늘'],
  );
  let html = renderClassRequests(c.state, ms);
  assert.match(html, /내 학교 정보 고치기/);
  assert.match(html, /id="school-info-submit"/);
  assert.doesNotMatch(html, /first-login-who/);
  // A form problem is shown on the field and nothing is sent.
  type(c, 'name', '');
  await c.act('info-submit');
  assert.equal(c.state.profileError.field, 'name');
  assert.equal(calls.length, 1);
  type(c, 'name', '가상 고친 하늘');
  type(c, 'number', '13');
  server.status = status({
    pending: {
      id: 'p-1',
      profile: { ...studentProfile, number: 13, name: '가상 고친 하늘' },
      createdAt: 1,
    },
  });
  await c.act('info-submit');
  assert.deepEqual(calls[1], {
    action: 'submit',
    kind: 'profile-update',
    profile: { grade: 2, section: 3, number: 13, name: '가상 고친 하늘' },
  });
  assert.deepEqual(calls[2], { action: 'profile-status' });
  assert.equal(schoolInfoStatus(c.state.info), 'pending');
  assert.equal(c.state.info.editing, false);
  html = renderClassRequests(c.state, ms);
  assert.match(html, /보낸 내용<\/span> <strong>가상 고친 하늘/);
  assert.match(html, /관리자가 확인하기 전에는 지금 권한과 학급이 그대로예요/);
  assert.match(html, /id="school-info-cancel"/);
  server.status = status();
  await c.act('info-cancel');
  assert.deepEqual(calls[3], { action: 'cancel', id: 'p-1' });
  assert.equal(schoolInfoStatus(c.state.info), 'needs');
  assert.match(c.state.info.message, /취소했어요/);
  // Closing the form brings the buttons back without sending anything.
  await c.act('info-edit');
  await c.act('info-edit-cancel');
  assert.equal(c.state.info.editing, false);
  assert.equal(calls.length, 5);
});

test('a waiting correction is explained instead of confirming over it', async () => {
  const server = {
    status: status(),
    answer: body =>
      body.action === 'profile-confirm' &&
      Response.json({ code: 'REQUEST_PENDING' }, { status: 409 }),
  };
  const { c } = setup('student', server);
  await c.loadInfo();
  await c.act('info-confirm');
  assert.match(c.state.info.error, /아직 확인을 기다리고 있어요/);
  assert.equal(schoolInfoStatus(c.state.info), 'needs');
  assert.match(renderClassRequests(c.state, ms), /id="school-info-error"/);
});

test('administrators and pending accounts are never asked', async () => {
  for (const role of ['admin', 'pending']) {
    const { c, calls } = setup(role, { status: status() });
    await c.loadInfo();
    await c.act('info-confirm');
    assert.deepEqual(
      calls.filter(body => body.action.startsWith('profile-')),
      [],
      role,
    );
    assert.equal(schoolInfoFirst(c.state), false);
  }
});

test('a teacher sees the name and homeroom class; the form starts from that class', async () => {
  const teacher = { role: 'teacher', profile: { name: '가상 선생님' }, classes: [room] };
  const server = { status: status({ current: teacher }) };
  const { c, calls } = setup('teacher', server);
  await c.loadInfo();
  assert.match(
    renderClassRequests(c.state, ms),
    /<strong>가상 선생님 · 담임 학급 2학년 3반<\/strong>/,
  );
  await c.act('info-edit');
  const form = c.state.profile;
  assert.deepEqual(
    [form.who, form.name, form.homeroomTeacher, form.homeroomGrade, form.homeroomSection],
    ['teacher', '가상 선생님', 'yes', '2', '3'],
  );
  // Subject classes are not in the status: the teacher picks them again.
  assert.deepEqual(form.subjects, [{ name: '', grade: '1', classes: [] }]);
  change(c, 'noSubjects', true);
  await c.act('info-submit');
  assert.deepEqual(calls.at(-2), {
    action: 'submit',
    kind: 'profile-update',
    profile: { name: '가상 선생님', homeroom: { grade: 2, section: 3 }, subjects: [] },
  });
  // No class now: 비담임. A class the table does not know is left for the teacher to choose.
  assert.equal(
    formFromProfile('teacher', { profile: { name: '가상' }, classes: [] }, ms).homeroomTeacher,
    'no',
  );
  const odd = { ...room, section: '99' };
  assert.equal(
    formFromProfile('teacher', { profile: { name: '가상' }, classes: [odd] }, ms).homeroomTeacher,
    '',
  );
  const old = { ...room, year: year - 1 };
  assert.equal(
    formFromProfile('teacher', { profile: { name: '가상' }, classes: [old] }, ms).homeroomTeacher,
    '',
  );
});

test('no stored details, no class table and an unreadable answer are shown as such', async () => {
  const server = { status: status({ current: null, hasTable: false }) };
  const { c } = setup('student', server);
  await c.loadInfo();
  let html = renderClassRequests(c.state, ms);
  assert.match(html, /올해 저장된 학교 정보가 아직 없어요/);
  assert.ok(html.includes(NO_TABLE_TEXT));
  assert.match(html, /id="school-info-confirm"[^>]* disabled/);
  // The form reads the same school class table (tests/first-login-client.test.js covers a year
  // without one); here it starts empty because nothing is stored.
  await c.act('info-edit');
  assert.equal(c.state.profile.grade, '');
  // An answer in another shape is not trusted: the card stays hidden behind 다시 확인.
  const broken = setup('student', { status: { schoolYear: year, current: null, pending: null } });
  await broken.c.loadInfo();
  assert.equal(schoolInfoStatus(broken.c.state.info), 'failed');
  assert.equal(broken.c.state.info.error, '', 'a silent first load shows no error');
  html = renderClassRequests(broken.c.state);
  assert.match(html, /내 학교 정보 · 불러오지 못했어요/);
  assert.match(html, /id="school-info-retry"/);
});

test('a correction that went through but could not be read back hides the stale card', async () => {
  let sent = false;
  const server = {
    status: status(),
    answer: body => {
      if (body.action === 'profile-confirm') {
        sent = true;
        return Response.json({ ok: true });
      }
      if (body.action === 'profile-status' && sent)
        return Response.json({ code: 'INTERNAL' }, { status: 500 });
      return null;
    },
  };
  const { c } = setup('student', server);
  await c.loadInfo();
  await c.act('info-confirm');
  assert.equal(schoolInfoShown(c.state.info), false);
  assert.equal(schoolInfoStatus(c.state.info), 'failed');
  assert.match(c.state.info.error, /처리는 됐지만 학교 정보를 다시 불러오지 못했어요/);
  assert.match(renderClassRequests(c.state, ms), /id="school-info-retry"/);
});
