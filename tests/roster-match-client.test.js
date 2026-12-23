// The roster match in the browser (가입·승인 개편 v2, 2단계): the student's 다시 확인하기 /
// 그대로 승인 요청 choice and the administrator's roster status, check and bulk exclusion.
// Synthetic people only; the server checks everything again (tests/roster-match.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROSTER_UNCONFIRMED_TEXT,
  approvalExtras,
  choiceProblem,
  createClassRequestsController,
} from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { requestProfile, schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 23, 3);
const year = schoolYearOf(ms);
// 1학년 08 = 신재생에너지과 1반 in the 2026 school class table.
const room = { id: 'c108', grade: 10, name: '1학년 8반', year, section: '08', status: 'active' };
const json = (status, body) => ({ ok: status === 200, status, json: async () => body });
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
const change = (c, field, value, extra = {}) =>
  c.change({ target: { dataset: { requestField: field, ...extra }, value, checked: value } });

test('a student told the roster did not confirm them checks again or sends it as it is', async () => {
  const sent = [];
  let answer = json(409, { code: 'ROSTER_UNCONFIRMED' });
  const focus = [];
  const c = controller(
    async (url, options) => {
      const body = JSON.parse(options.body);
      sent.push(body);
      if (body.action === 'mine') return json(200, { role: 'pending', requests: [] });
      return answer;
    },
    { onChange: (action, id) => action && focus.push([action, id]) },
  );
  c.reset('pending');
  await c.act('refresh');
  Object.assign(c.state.profile, { grade: '1', section: '8', number: '11', name: '김가상' });
  await c.act('submit', undefined, 'student-role');
  assert.equal(c.state.rosterAsk, true);
  assert.equal(c.state.error, '');
  assert.deepEqual(focus.at(-1), ['roster-ask', undefined]);
  const html = renderClassRequests(c.state, ms);
  assert.ok(html.includes(ROSTER_UNCONFIRMED_TEXT));
  assert.equal(
    ROSTER_UNCONFIRMED_TEXT,
    '고른 반의 명단에서 확인되지 않아요. 학년, 반, 번호, 이름을 다시 확인해 주세요. 맞게 적었다면 그대로 승인 요청할 수 있어요.',
  );
  assert.match(
    html,
    /id="first-login-roster-recheck" data-request-action="roster-recheck">다시 확인하기</,
  );
  assert.match(
    html,
    /data-request-action="roster-as-is" data-kind="student-role">그대로 승인 요청</,
  );
  // The normal 승인 요청 button waits until the student checks again.
  assert.doesNotMatch(html, /data-request-action="submit"/);
  // Nothing about which field or class is wrong.
  assert.doesNotMatch(html, /번호가|다른 반|이름이 달라/);

  // 다시 확인하기: back to the form, focus on its first field.
  await c.act('roster-recheck');
  assert.equal(c.state.rosterAsk, false);
  assert.deepEqual(focus.at(-1), ['roster-recheck', undefined]);
  assert.match(
    renderClassRequests(c.state, ms),
    /data-request-action="submit" data-kind="student-role"/,
  );
  // Again not confirmed, then 그대로 승인 요청 sends the same answers with the flag.
  await c.act('submit', undefined, 'student-role');
  assert.equal(c.state.rosterAsk, true);
  answer = json(200, { ok: true });
  const done = sent.length;
  await c.act('roster-as-is');
  const submitted = sent.slice(done).find(body => body.action === 'submit');
  assert.deepEqual(submitted, {
    action: 'submit',
    kind: 'student-role',
    profile: { grade: 1, section: 8, number: 11, name: '김가상' },
    asIs: true,
  });
  assert.equal(c.state.rosterAsk, false);
  // A changed answer (a select) clears the question too.
  c.state.rosterAsk = true;
  change(c, 'section', '7');
  assert.equal(c.state.rosterAsk, false);
  // 그대로 승인 요청 only follows the question.
  const before = sent.length;
  await c.act('roster-as-is');
  assert.equal(sent.length, before);
});

const studentRow = (id, number, name, rosterMatch, extra = {}) => ({
  kind: 'student-role',
  id,
  status: 'pending',
  currentRole: 'pending',
  currentClasses: [],
  requester: { uid: 'u-' + id, displayName: '', email: id + '@example.test' },
  profile: requestProfile('student-role', { grade: 1, section: 8, number, name }, ms),
  suggestion: { status: 'matched', classId: room.id },
  paperConsent: null,
  rosterMatch,
  ...extra,
});
const candidate = (number, names, status = 'enrolled') => ({
  studentNumber: '108' + String(number).padStart(2, '0'),
  code: 8,
  number,
  names,
  status,
});
const stamp = '3.abcdef0123456789';
const matched = {
  status: 'match',
  ambiguous: false,
  version: stamp,
  candidates: [candidate(5, ['김가상'])],
};
const numberOff = {
  status: 'number',
  ambiguous: false,
  version: stamp,
  candidates: [candidate(5, ['김가상'])],
};
const takenMatch = { status: 'taken', ambiguous: false, version: stamp, candidates: [] };

function admin(rows) {
  const sent = [];
  const state = { rows, answers: [] };
  const c = controller(async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    if (body.action === 'list')
      return json(200, { role: 'admin', classes: [room], requests: state.rows });
    return state.answers.shift() || json(500, { code: 'REQUESTS_UNAVAILABLE' });
  });
  c.reset('admin');
  return { c, sent, state };
}

test('the administrator sees the roster status and checks a mismatch before approving it', async () => {
  const { c, sent, state } = admin([
    studentRow('a', 5, '김가상', matched),
    studentRow('b', 11, '김가상', numberOff, { submitCheck: 'as-is' }),
    studentRow('c', 6, '이가상', takenMatch),
    studentRow(
      'd',
      7,
      '박가상',
      { status: 'no-roster', ambiguous: false, version: 'none', candidates: [] },
      { submitCheck: 'no-roster' },
    ),
  ]);
  await c.act('refresh');
  // 간단히 (the default): the roster finding in its own column, a check box only for a student
  // who can join a bulk approval without a check.
  const rows = renderClassRequests(c.state, ms);
  assert.match(rows, /<span class="request-roster-tag" data-roster="match">일치<\/span>/);
  assert.match(rows, /<span class="request-roster-tag" data-roster="number">번호 다름<\/span>/);
  assert.match(rows, /id="request-select-a"/);
  assert.match(rows, /id="request-select-d"/);
  assert.doesNotMatch(rows, /id="request-select-b"|id="request-select-c"/);
  // 자세히: every card in full.
  await c.act('list-view', 'full');
  const html = renderClassRequests(c.state, ms);
  assert.match(html, /명렬 확인 · <strong>일치<\/strong>/);
  assert.match(html, /명렬 확인 · <strong>번호 다름<\/strong>/);
  assert.match(html, /명렬 · 10805 · 1학년 신재생에너지과 1반 5번 · 김가상 · 재학/);
  assert.match(html, /학생이 명단 확인 안내를 보고 그대로 신청했어요./);
  assert.match(html, /명렬 확인 · <strong>이미 다른 계정이 사용 중<\/strong>/);
  assert.match(html, /이 학번은 이미 다른 계정이 쓰고 있어 승인할 수 없어요./);
  assert.match(html, /명렬 확인 · <strong>명렬 없음<\/strong>/);
  assert.match(html, /신청할 때 이 학년 명렬이 없었어요./);
  // A check box for the mismatch only (never for 이미 다른 계정이 사용 중).
  assert.match(html, /id="request-roster-b" data-request-field="choice-roster"/);
  assert.doesNotMatch(html, /id="request-roster-a"|id="request-roster-c"|id="request-roster-d"/);
  // Only an exact match (or no roster) goes into a bulk approval without a check.
  assert.match(html, /id="request-select-a"/);
  assert.match(html, /id="request-select-d"/);
  assert.doesNotMatch(html, /id="request-select-b"|id="request-select-c"/);
  assert.match(html, /명렬 확인 필요 · 한 명씩 확인하고 승인해 주세요/);
  const choices = c.state.choices;
  assert.equal(choiceProblem(state.rows[1], choices.b, [room], ms).field, 'roster');
  assert.equal(choiceProblem(state.rows[2], choices.c, [room], ms).field, 'roster');
  // Each preview sends the stamp the administrator saw; the check goes only once given.
  assert.deepEqual(approvalExtras(state.rows[0], choices.a, ms), {
    profile: { grade: 1, section: 8, number: 5, name: '김가상' },
    classId: room.id,
    rosterVersion: stamp,
  });
  await c.act('preview', 'b');
  assert.equal(sent.filter(body => body.action === 'preview').length, 0);
  assert.match(c.state.error, /명렬과 다른 점이 있어요/);
  change(c, 'choice-roster', true, { id: 'b' });
  assert.equal(choices.b.rosterConfirmed, true);
  assert.equal(choiceProblem(state.rows[1], choices.b, [room], ms), null);
  assert.equal(approvalExtras(state.rows[1], choices.b, ms).rosterConfirmed, true);
  // 이미 다른 계정이 사용 중 cannot be checked off.
  change(c, 'choice-roster', true, { id: 'c' });
  assert.equal(choices.c.rosterConfirmed, false);
  // Now checked: the mismatch may join a bulk approval.
  assert.match(renderClassRequests(c.state, ms), /id="request-select-b"/);
  change(c, 'select', true, { id: 'b' });
  assert.deepEqual(c.state.selected, ['b']);
  // Unchecking takes it out again.
  change(c, 'choice-roster', false, { id: 'b' });
  assert.deepEqual(c.state.selected, []);
});

test('a new roster or an edit drops the earlier match, the check and the bulk selection', async () => {
  const { c, state } = admin([
    studentRow('a', 5, '김가상', matched),
    studentRow('b', 11, '김가상', numberOff),
  ]);
  await c.act('refresh');
  await c.act('list-view', 'full');
  change(c, 'choice-roster', true, { id: 'b' });
  change(c, 'select', true, { id: 'a' });
  change(c, 'select', true, { id: 'b' });
  assert.deepEqual(c.state.selected, ['a', 'b']);
  // A reload with a new roster stamp: nothing checked from before stays.
  const next = '4.0011223344556677';
  state.rows = [
    studentRow('a', 5, '김가상', { ...matched, version: next }),
    studentRow('b', 11, '김가상', { ...numberOff, version: next }),
  ];
  await c.act('refresh');
  assert.equal(c.state.choices.b.rosterConfirmed, false);
  assert.equal(c.state.choices.a.rosterMatch.version, next);
  assert.deepEqual(c.state.selected, []);
  // An edit of the details: the match is unknown until the next preview matches them again.
  change(c, 'choice-roster', true, { id: 'b' });
  c.input({
    type: 'input',
    target: { dataset: { requestField: 'edit-number', id: 'b' }, value: '5' },
    isComposing: false,
  });
  assert.equal(c.state.choices.b.rosterMatch, null);
  assert.equal(c.state.choices.b.rosterConfirmed, false);
  assert.match(renderClassRequests(c.state, ms), /고친 내용은 미리보기에서 명렬과 다시 맞춰 봐요./);
  const extras = approvalExtras(state.rows[1], c.state.choices.b, ms);
  assert.equal(Object.hasOwn(extras, 'rosterVersion'), false);
  // The server's refusal carries the current match: the card shows it and asks for the check.
  state.answers.push(
    json(409, {
      code: 'ROSTER_CHECK_REQUIRED',
      roster: { ...numberOff, version: next, status: 'similar' },
    }),
  );
  await c.act('preview', 'b');
  assert.equal(c.state.choices.b.rosterMatch.status, 'similar');
  assert.match(c.state.error, /명렬과 다른 점이 있어요/);
  assert.match(renderClassRequests(c.state, ms), /명렬 확인 · <strong>비슷한 이름<\/strong>/);
});
