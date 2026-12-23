// 가입·승인 개편 v2 3B in the browser: what each approval did (계정 승인 / 이름·학번 저장 / 학급
// 배정 / 교과 등록), 남은 처리 다시 하기, 결과 확인하기, and a bulk approval that stopped part-way
// and is taken up again in the same run after a reload. A fake class-requests server answers here;
// the real server is tested in tests/approval-jobs.test.js. Synthetic people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RATE_CALLS,
  approvalState,
  createClassRequestsController,
  listBody,
  blankList,
} from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { requestProfile, schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 23, 3);
const year = schoolYearOf(ms);
// 2학년 03 = 미래자동차과 1반 in the 2026 school class table.
const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year, section: '03', status: 'active' };
const stamp = year + '.0123456789abcdef';
const uuid = n => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12, '0');
const runUuid = n => 'cccccccc-0000-4000-8000-' + String(n).padStart(12, '0');
const syllables = '가나다라마바사아자차카타파하';
const given = n => syllables[n % 14] + syllables[Math.floor(n / 14) % 14];
const exact = { status: 'match', ambiguous: false, version: stamp, candidates: [] };
const OUTCOMES = ['complete', 'partial', 'verify', 'skipped', 'failed', 'notRun', 'running'];
function student(n, extra = {}) {
  return {
    kind: 'student-role',
    id: uuid(n),
    status: 'pending',
    currentRole: 'pending',
    currentClasses: [],
    requester: { uid: 'u-' + n, displayName: '', email: 'wait-' + n + '@example.test' },
    profile: requestProfile(
      'student-role',
      { grade: 2, section: 3, number: (n % 30) + 1, name: '가상 ' + given(n) },
      ms,
    ),
    suggestion: { status: 'matched', classId: room.id },
    paperConsent: null,
    rosterMatch: { ...exact },
    createdAt: n,
    ...extra,
  };
}
const approvedRow = (n, extra = {}) =>
  student(n, { status: 'approved', decidedAt: 10 + n, reason: '입력한 학교 정보 확인', ...extra });
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

// A fake 3B class-requests server: the 3A list and bulk preview, a job for every approval, the
// administrator's last run (run-start, run-status, run-close). Reviews bind the class version,
// which every approval moves on. hooks answer an action first (return null to fall through).
function school(rows, { hooks = {} } = {}) {
  const sent = [];
  const times = [];
  const server = { version: 4, run: null, runs: 0, approved: [] };
  const display = row => ({
    name: row.profile.name,
    grade: row.profile.grade,
    section: row.profile.section,
    number: row.profile.number,
  });
  const planOf = (row, item) => ({
    role: 'student',
    classroom: { id: room.id, name: room.name, year, grade: 11, section: '03' },
    subjects: null,
    profile: { ...item.profile },
    roster: {
      status: row.rosterMatch.status,
      ambiguous: false,
      version: stamp,
      candidates: [],
      confirmed: item.rosterConfirmed === true,
    },
  });
  server.runStatus = () => {
    const run = server.run;
    if (!run || run.closed) return { run: null };
    const counts = Object.fromEntries(OUTCOMES.map(key => [key, 0]));
    const items = run.ids.map(id => {
      const row = rows.find(entry => entry.id === id);
      const job = row?.job?.runId === run.id ? row.job : null;
      let outcome;
      if (job && row.status === 'needs-verification') outcome = 'verify';
      else if (job) outcome = job.state;
      else if (row?.status === 'pending') outcome = 'notRun';
      else outcome = 'skipped';
      counts[outcome]++;
      return { id, outcome, display: display(row) };
    });
    return { run: { id: run.id, total: run.ids.length, createdAt: 1, counts, items } };
  };
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    times.push(clock.now);
    const hooked = hooks[body.action]?.(body, server);
    if (hooked) return hooked;
    if (body.action === 'list') {
      const tab = body.tab;
      const tabRows = rows.filter(row =>
        tab === 'pending'
          ? ['pending', 'processing', 'needs-verification'].includes(row.status)
          : tab === 'approved'
            ? row.status === 'approved'
            : ['rejected', 'cancelled'].includes(row.status),
      );
      const shown = tabRows.filter(
        row =>
          body.state !== 'attention' ||
          (tab === 'pending'
            ? row.status !== 'pending'
            : ['partial', 'verify'].includes(row.jobState)),
      );
      const start = body.after ? Number(body.after) : 0;
      const page = shown.slice(start, start + body.size);
      const next = start + body.size < shown.length ? String(start + body.size) : null;
      return json(200, {
        role: 'admin',
        classes: [room],
        assigned: [],
        list: { tab, size: body.size, sort: body.sort, total: shown.length, start, next },
        // The list carries the request's jobState and followUps, never the job itself.
        requests: page.map(({ job: _job, ...row }) => ({ ...row, display: display(row) })),
      });
    }
    if (body.action === 'bulk-preview') {
      if (body.items.length > 25) return json(400, { code: 'INVALID_REQUEST' });
      return json(200, {
        items: body.items.map(item => {
          const row = rows.find(entry => entry.id === item.id);
          if (!row || row.status !== 'pending') return { id: item.id, code: 'REQUEST_CLOSED' };
          // Like server/class-requests-core.mjs rosterGate: a stamp is checked only when sent.
          if (item.rosterVersion !== undefined && item.rosterVersion !== stamp)
            return { id: item.id, code: 'ROSTER_CHANGED', roster: { ...exact } };
          if (item.classId !== room.id) return { id: item.id, code: 'CLASS_MISMATCH' };
          return {
            id: item.id,
            review: 'r-' + item.id + '-' + server.version,
            plan: planOf(row, item),
          };
        }),
      });
    }
    if (body.action === 'preview') {
      const row = rows.find(entry => entry.id === body.id);
      const item = { profile: body.profile || row.profile, rosterConfirmed: body.rosterConfirmed };
      return json(200, {
        request: row,
        review: 'r-' + body.id + '-' + server.version,
        plan: planOf(row, item),
      });
    }
    if (body.action === 'approve') {
      const row = rows.find(entry => entry.id === body.id);
      if (row.status !== 'pending') return json(409, { code: 'REQUEST_CLOSED' });
      if (body.review !== 'r-' + body.id + '-' + server.version)
        return json(409, { code: 'STALE_REQUEST' });
      row.status = 'approved';
      server.version++;
      server.approved.push(body.id);
      const steps = { role: 'done', roster: 'done', classroom: 'done' };
      row.job = { id: 'job-' + body.id, runId: body.runId ?? null, state: 'complete', steps };
      row.jobState = 'complete';
      row.followUps = { roster: 'done', classroom: 'done' };
      return json(200, {
        ok: true,
        followUps: row.followUps,
        job: { id: row.job.id, state: 'complete', main: 'role', steps },
      });
    }
    if (body.action === 'run-start') {
      if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 100)
        return json(400, { code: 'INVALID_REQUEST' });
      server.runs++;
      server.run = { id: runUuid(server.runs), ids: [...body.ids], closed: false };
      return json(200, { run: { id: server.run.id, total: body.ids.length, createdAt: 1 } });
    }
    if (body.action === 'run-status') return json(200, server.runStatus());
    if (body.action === 'run-close') {
      if (server.run) server.run.closed = true;
      return json(200, { ok: true });
    }
    return json(400, { code: 'INVALID_REQUEST' });
  };
  // The call limit's clock moves only when the controller waits: a long run takes no real time.
  const clock = { now: 0, waits: [] };
  const make = () => {
    const c = createClassRequestsController({
      getToken: async () => 'synthetic',
      send,
      now: () => ms,
      clock: () => clock.now,
      wait: async delay => {
        clock.waits.push(delay);
        clock.now += delay;
      },
      onChange() {},
      onApplied() {},
      onDenied() {
        throw Error('unexpected denial');
      },
    });
    c.reset('admin');
    return c;
  };
  return { c: make(), make, sent, times, server, clock, rows };
}
const of = (sent, action) => sent.filter(body => body.action === action);
const ticks = async c => {
  for (let n = 0; n < 50; n++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!c.state.busy) return;
  }
};
const listChange = async (c, field, value, checked) => {
  assert.equal(c.change({ target: { dataset: { requestField: field }, value, checked } }), true);
  await ticks(c);
};
const total = result =>
  result.complete.length +
  result.roleOnly.length +
  result.skipped.length +
  result.verify.length +
  result.notRun.length;
const text = html =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

test('100 selected, the 37th answer is lost: the run is found after a reload and resumed with the same run', async () => {
  const rows = Array.from({ length: 100 }, (_, i) => student(i + 1));
  let approvals = 0;
  const s = school(rows, {
    hooks: {
      // The 37th approval: the server cannot tell whether the role was granted.
      approve: body => {
        approvals++;
        if (approvals !== 37) return null;
        const row = rows.find(entry => entry.id === body.id);
        row.status = 'needs-verification';
        row.jobState = 'verify';
        row.job = { id: 'job-' + body.id, runId: body.runId, state: 'verify', steps: {} };
        return json(503, { code: 'VERIFY_REQUIRED' });
      },
    },
  });
  await s.c.act('refresh');
  // The first list asks for the last run once; there is none yet.
  assert.equal(of(s.sent, 'run-status').length, 1);
  assert.equal(s.c.state.run, null);
  await listChange(s.c, 'list-size', '100');
  await s.c.act('select-all');
  await s.c.act('bulk-preview');
  await s.c.act('bulk-approve');
  const first = s.c.state.bulk.result;
  assert.equal(first.complete.length, 36);
  assert.deepEqual(
    first.verify.map(item => item.id),
    [uuid(37)],
  );
  assert.equal(first.notRun.length, 63);
  assert.equal(first.stop, 'UNKNOWN');
  assert.equal(total(first), 100);
  // One run for the whole selection, and every approval went with it.
  const starts = of(s.sent, 'run-start');
  assert.equal(starts.length, 1);
  assert.deepEqual(
    starts[0].ids,
    rows.map(row => row.id),
  );
  const runId = s.server.run.id;
  assert.ok(of(s.sent, 'approve').every(body => body.runId === runId));
  // After the stop the notice was read again and shows how far it got.
  assert.equal(of(s.sent, 'run-status').length, 2);
  const banner = renderClassRequests(s.c.state, ms).match(
    /<section id="class-request-run"[\s\S]*?<\/section>/,
  )[0];
  assert.match(
    text(banner),
    /^지난 한꺼번에 승인이 다 끝나지 않았어요 · 100명 중 완료 36 · 일부 완료 0 · 확인 필요 1 · 실패 0 · 건너뜀 0 · 남은 63 /,
  );
  assert.match(banner, new RegExp('id="request-run-verify-' + uuid(37) + '"'));
  assert.match(banner, /id="class-request-run-resume"/);
  assert.match(banner, /id="class-request-run-close"/);

  // A reload (or a new sign-in): a new page reads the run once with its first list.
  const again = s.make();
  const before = s.sent.length;
  await again.act('refresh');
  assert.deepEqual(
    s.sent.slice(before).map(body => body.action),
    ['list', 'run-status'],
  );
  assert.equal(again.state.run.id, runId);
  assert.equal(again.state.run.counts.notRun, 63);
  // Another list or a redraw does not ask again.
  await again.act('refresh');
  await listChange(again, 'list-sort', 'newest');
  renderClassRequests(again.state, ms);
  assert.equal(of(s.sent.slice(before), 'run-status').length, 1);

  // 남은 학생 다시 확인하기: only the 63 left are previewed (some are on this page, the rest are
  // built from the details the run listed), and confirming approves them in the same run.
  const resumeAt = s.sent.length;
  await again.act('run-resume');
  const previewed = of(s.sent.slice(resumeAt), 'bulk-preview').flatMap(body => body.items);
  assert.deepEqual(
    previewed.map(item => item.id),
    rows.slice(37).map(row => row.id),
  );
  assert.ok(previewed.every(item => item.classId === room.id && item.profile.name));
  assert.equal(again.state.bulk.items.length, 63);
  assert.equal(again.state.bulk.runId, runId);
  assert.match(renderClassRequests(again.state, ms), /지난 한꺼번에 승인에 이어서 해요/);
  await again.act('bulk-approve');
  const later = s.sent.slice(resumeAt);
  assert.equal(of(later, 'run-start').length, 0);
  assert.equal(of(later, 'approve').length, 63);
  assert.ok(of(later, 'approve').every(body => body.runId === runId));
  const second = again.state.bulk.result;
  assert.equal(second.complete.length, 63);
  assert.equal(total(second), 63);
  // The run adds up to the 100 selected: 36 + 63 complete and the one to check.
  const counts = again.state.run.counts;
  assert.equal(counts.complete, 99);
  assert.equal(counts.verify, 1);
  assert.equal(
    OUTCOMES.reduce((sum, key) => sum + counts[key], 0),
    100,
  );
  assert.equal(first.complete.length + second.complete.length + first.verify.length, 100);
  assert.deepEqual(new Set(s.server.approved).size, 99);
});

test('a run whose start is refused by an older server goes on without one; a lost start approves nobody', async () => {
  const s = school([student(1), student(2)], {
    hooks: { 'run-start': () => json(400, { code: 'INVALID_REQUEST' }) },
  });
  await s.c.act('refresh');
  await s.c.act('select-all');
  await s.c.act('bulk-preview');
  await s.c.act('bulk-approve');
  assert.equal(s.c.state.bulk.result.complete.length, 2);
  assert.ok(of(s.sent, 'approve').every(body => !('runId' in body)));

  const t = school([student(1), student(2)], {
    hooks: { 'run-start': () => json(503, { code: 'UNAVAILABLE' }) },
  });
  await t.c.act('refresh');
  await t.c.act('select-all');
  await t.c.act('bulk-preview');
  await t.c.act('bulk-approve');
  const result = t.c.state.bulk.result;
  assert.equal(of(t.sent, 'approve').length, 0);
  assert.deepEqual(
    result.notRun.map(item => item.id),
    [uuid(1), uuid(2)],
  );
  assert.equal(result.stop, 'RUN');
  assert.equal(total(result), 2);
  assert.match(
    renderClassRequests(t.c.state, ms),
    /승인 기록을 시작하지 못해 아무도 승인하지 않았어요/,
  );
});

test('a bulk approval sorts the jobs: 배정까지 완료, 계정만 승인됨 and approved with an unknown step', async () => {
  const rows = [student(1), student(2), student(3)];
  const s = school(rows, {
    hooks: {
      approve: (body, server) => {
        if (body.id === uuid(1)) return null;
        const row = rows.find(entry => entry.id === body.id);
        row.status = 'approved';
        server.version++;
        const steps =
          body.id === uuid(2)
            ? { role: 'done', roster: 'done', classroom: 'failed:CLASS_CHANGED' }
            : { role: 'done', roster: 'done', classroom: 'unknown:UNAVAILABLE' };
        const state = body.id === uuid(2) ? 'partial' : 'verify';
        return json(200, {
          ok: true,
          followUps: { roster: 'done', classroom: steps.classroom },
          job: { id: 'job-' + body.id, state, main: 'role', steps },
        });
      },
    },
  });
  await s.c.act('refresh');
  await s.c.act('select-all');
  await s.c.act('bulk-preview');
  await s.c.act('bulk-approve');
  const result = s.c.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    [uuid(1)],
  );
  assert.deepEqual(
    result.roleOnly.map(item => [item.id, item.failed]),
    [[uuid(2), ['학급 배정']]],
  );
  // An unknown step after the role grant does not stop the rest: the third was still sent.
  assert.deepEqual(
    result.verify.map(item => [item.id, item.approved]),
    [[uuid(3), true]],
  );
  assert.equal(result.stop, '');
  const html = renderClassRequests(s.c.state, ms);
  assert.match(html, /선택한 3명 중 3명을 승인했어요/);
  assert.match(html, /계정만 승인됨\(남은 처리 있음\) · 1명/);
  assert.match(html, /‘남은 처리 다시 하기’를 할 수 있어요/);
  assert.match(html, /계정 승인됨 · 학급 배정 결과 확인 필요/);
});

test('approved rows say what is left; an approval from before 3B is pointed to the class pages', () => {
  const cases = [
    [{ jobState: 'complete', followUps: { roster: 'done', classroom: 'done' } }, '승인됨'],
    [
      { jobState: 'partial', followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' } },
      '계정 승인 완료 · 학급 배정 실패',
    ],
    [
      { jobState: 'partial', followUps: { roster: 'failed:ROSTER_TAKEN', classroom: 'pending' } },
      '계정 승인 완료 · 남은 처리 2개',
    ],
    [
      { jobState: 'partial', followUps: { roster: 'done', classroom: 'pending' } },
      '계정 승인 완료 · 학급 배정 남음',
    ],
    // The record of the step was lost: the request still says partial.
    [
      { jobState: 'partial', followUps: { roster: 'done', classroom: 'done' } },
      '계정 승인 완료 · 남은 처리 있음',
    ],
    [{ jobState: 'verify', followUps: { classroom: 'unknown:UNAVAILABLE' } }, '결과 확인 필요'],
    [
      { followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' } },
      '승인됨 · 뒤따르는 처리 확인 필요(학급·명단 화면에서 확인)',
    ],
    [{ followUps: { roster: 'done', classroom: 'done' } }, '승인됨'],
    [{}, '승인됨'],
  ];
  for (const [extra, expected] of cases)
    assert.equal(approvalState(approvedRow(1, extra)).text, expected, JSON.stringify(extra));
  // A teacher's roster step is 이름 저장; a pending request has no approval state.
  const teacherRow = {
    ...approvedRow(2, { jobState: 'partial', followUps: { roster: 'failed:UNAVAILABLE' } }),
    kind: 'teacher-role',
  };
  assert.equal(approvalState(teacherRow).text, '계정 승인 완료 · 이름 저장 실패');
  assert.equal(approvalState(student(3)), null);
});

test('a partial row shows its steps; 남은 처리 다시 하기 previews, confirms once and reloads', async () => {
  const partial = approvedRow(1, {
    jobState: 'partial',
    followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' },
  });
  const legacy = approvedRow(2, {
    followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' },
  });
  const jobSteps = { role: 'done', roster: 'done', classroom: 'failed:CLASS_CHANGED' };
  let preview = { classroom: 'failed:STUDENT_ALREADY_ASSIGNED' };
  let release;
  const s = school([partial, legacy], {
    hooks: {
      'retry-preview': body =>
        json(200, {
          review: 'rv-' + body.id + '-' + Object.values(preview).join(','),
          steps: preview,
          job: { id: 'job-1', state: 'partial', main: 'role', steps: jobSteps },
        }),
      retry: async body => {
        // The answer waits, so a second press comes while the first is still running.
        await new Promise(resolve => (release = resolve));
        assert.equal(body.review, 'rv-' + body.id + '-ready');
        partial.jobState = 'complete';
        partial.followUps = { roster: 'done', classroom: 'done' };
        return json(200, {
          ok: true,
          job: {
            id: 'job-1',
            state: 'complete',
            main: 'role',
            steps: { role: 'done', roster: 'done', classroom: 'done' },
          },
        });
      },
    },
  });
  await s.c.act('refresh');
  await s.c.act('list-tab', 'approved');
  let html = renderClassRequests(s.c.state, ms);
  // The one-line list: the status cell says what is left.
  assert.match(html, /data-job="partial">계정 승인 완료 · 학급 배정 실패<\/span>/);
  assert.match(
    html,
    /data-job="legacy">승인됨 · 뒤따르는 처리 확인 필요\(학급·명단 화면에서 확인\)<\/span>/,
  );
  await s.c.act('row-open', uuid(1));
  html = renderClassRequests(s.c.state, ms);
  assert.match(html, /처리 결과 · 계정 승인 완료 · 학급 배정 실패/);
  assert.match(
    html,
    /<li data-step="classroom" data-state="failed">학급 배정 · 실패 · 학급 정보가 그사이 바뀌었어요\.<\/li>/,
  );
  assert.match(html, new RegExp('id="request-retry-' + uuid(1) + '"'));
  // An approval from before 3B has no 다시 하기.
  await s.c.act('row-open', uuid(2));
  html = renderClassRequests(s.c.state, ms);
  assert.doesNotMatch(html, new RegExp('id="request-retry-' + uuid(2) + '"'));
  assert.match(html, /예전 방식으로 승인한 신청이라 여기서 다시 할 수 없어요/);

  // The step cannot run yet: the reason, and no confirm button.
  await s.c.act('row-open', uuid(1));
  await s.c.act('retry', uuid(1));
  html = renderClassRequests(s.c.state, ms);
  assert.match(html, /학급 배정 · 지금은 할 수 없어요: 이미 다른 학급에 배정돼 있어요/);
  assert.doesNotMatch(html, /request-retry-confirm-/);
  assert.equal(of(s.sent, 'retry').length, 0);
  // Fixed elsewhere; pressing 남은 처리 다시 하기 again looks again.
  preview = { classroom: 'ready' };
  await s.c.act('retry', uuid(1));
  html = renderClassRequests(s.c.state, ms);
  assert.match(
    html,
    /<li data-step="classroom" data-state="ready">학급 배정 · 2학년 미래자동차과 1반<\/li>/,
  );
  assert.match(html, new RegExp('id="request-retry-confirm-' + uuid(1) + '"'));
  // Two presses in a row send one retry; the buttons are locked while it runs.
  const one = s.c.act('retry-confirm', uuid(1));
  const two = s.c.act('retry-confirm', uuid(1));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(s.c.state.busy, true);
  assert.match(
    renderClassRequests(s.c.state, ms),
    new RegExp('id="request-retry-confirm-' + uuid(1) + '"[^>]* disabled'),
  );
  release();
  await Promise.all([one, two]);
  assert.equal(of(s.sent, 'retry').length, 1);
  assert.equal(s.c.state.message, '남은 처리를 마쳤어요.');
  assert.equal(s.c.state.retry, null);
  html = renderClassRequests(s.c.state, ms);
  assert.doesNotMatch(html, /학급 배정 실패/);
  assert.match(html, new RegExp('data-row-id="' + uuid(1) + '"[\\s\\S]*?>승인됨</span>'));
});

test('a step the server found done shows the confirm button: it only fixes the record', async () => {
  const partial = approvedRow(1, {
    jobState: 'partial',
    followUps: { roster: 'done', classroom: 'done' },
  });
  let answer;
  const s = school([partial], {
    hooks: {
      'retry-preview': () => json(200, answer),
      retry: () =>
        json(200, {
          ok: true,
          job: {
            id: 'j',
            state: 'partial',
            main: 'role',
            steps: { role: 'done', subjects: 'failed:SUBJECT_LIMIT', classroom: 'done' },
          },
        }),
    },
  });
  await s.c.act('refresh');
  await s.c.act('list-tab', 'approved');
  await s.c.act('list-view', 'full');
  // The job still records the class step as pending, the class operation finished.
  answer = {
    review: 'rv-done',
    steps: { classroom: 'done' },
    job: {
      id: 'j',
      state: 'partial',
      main: 'role',
      steps: { role: 'done', roster: 'done', classroom: 'pending' },
    },
  };
  await s.c.act('retry', uuid(1));
  let html = renderClassRequests(s.c.state, ms);
  assert.match(html, /학급 배정 · 이미 됨/);
  assert.match(html, /이미 끝난 처리예요\. 확정하면 기록만 고쳐요\./);
  assert.match(html, new RegExp('id="request-retry-confirm-' + uuid(1) + '"'));
  // A server that lists the steps already recorded done too: nothing to confirm for those.
  answer = {
    review: 'rv-all',
    steps: { roster: 'done', subjects: 'failed:SUBJECT_LIMIT' },
    job: {
      id: 'j',
      state: 'partial',
      main: 'role',
      steps: { role: 'done', roster: 'done', subjects: 'failed:SUBJECT_LIMIT' },
    },
  };
  await s.c.act('retry', uuid(1));
  html = renderClassRequests(s.c.state, ms);
  assert.doesNotMatch(html, /request-retry-confirm-/);
  assert.match(html, /지금 다시 할 수 있는 처리가 없어요/);
  await s.c.act('retry-confirm', uuid(1));
  assert.equal(of(s.sent, 'retry').length, 0);
  // No step left at all (every step finished, only the job's state is behind): confirming fixes it.
  answer = {
    review: 'rv-none',
    steps: {},
    job: {
      id: 'j',
      state: 'partial',
      main: 'role',
      steps: { role: 'done', roster: 'done', classroom: 'done' },
    },
  };
  await s.c.act('retry', uuid(1));
  assert.equal(s.c.state.error, '');
  html = renderClassRequests(s.c.state, ms);
  assert.match(html, new RegExp('id="request-retry-confirm-' + uuid(1) + '"'));
  assert.match(html, /이미 끝난 처리예요\. 확정하면 기록만 고쳐요\./);
  assert.doesNotMatch(html, /request-retry-steps/);
  // Back to the first answer and confirm: a job still partial says what is left.
  answer = {
    review: 'rv-done',
    steps: { classroom: 'done' },
    job: { id: 'j', state: 'partial', main: 'role', steps: { role: 'done', classroom: 'pending' } },
  };
  await s.c.act('retry', uuid(1));
  await s.c.act('retry-confirm', uuid(1));
  assert.deepEqual(of(s.sent, 'retry'), [{ action: 'retry', id: uuid(1), review: 'rv-done' }]);
  assert.equal(
    s.c.state.message,
    '다시 했지만 아직 끝나지 않은 처리가 있어요 · 계정 승인 완료 · 교과 등록 실패',
  );
  // 닫기 closes the box.
  await s.c.act('retry', uuid(1));
  assert.ok(s.c.state.retry);
  await s.c.act('retry-cancel', uuid(1));
  assert.equal(s.c.state.retry, null);
});

test('a refused or unanswered retry is never sent again and says why', async () => {
  for (const [answer, expected] of [
    [json(409, { code: 'RETRY_BUSY' }), '이미 다시 하는 중이에요.'],
    [json(409, { code: 'STALE_REQUEST' }), /신청 당시와 정보가 달라졌어요/],
    [json(503, { code: 'UNAVAILABLE' }), /다시 하기 결과를 받지 못했어요/],
    [json(409, { code: 'NOTHING_TO_RETRY' }), /다시 할 남은 처리가 없어요/],
  ]) {
    const partial = approvedRow(1, {
      jobState: 'partial',
      followUps: { classroom: 'failed:CLASS_CHANGED' },
    });
    const s = school([partial], {
      hooks: {
        'retry-preview': () =>
          json(200, { review: 'rv', steps: { classroom: 'ready' }, job: null }),
        retry: () => answer,
      },
    });
    await s.c.act('refresh');
    await s.c.act('list-tab', 'approved');
    await s.c.act('retry', uuid(1));
    await s.c.act('retry-confirm', uuid(1));
    await s.c.act('retry-confirm', uuid(1));
    assert.equal(of(s.sent, 'retry').length, 1);
    assert.equal(s.c.state.retry, null);
    if (typeof expected === 'string') assert.equal(s.c.state.error, expected);
    else assert.match(s.c.state.error, expected);
  }
});

test('결과 확인하기: approved, back to waiting, or why it still cannot tell', async () => {
  const unclear = student(1, { status: 'needs-verification', jobState: 'verify' });
  const processing = student(2, { status: 'processing' });
  const stuck = student(3, { status: 'needs-verification', jobState: 'verify' });
  const notGranted = student(4, { status: 'needs-verification', jobState: 'verify' });
  const rows = [unclear, processing, stuck, notGranted];
  let release;
  const s = school(rows, {
    hooks: {
      verify: async body => {
        if (body.id === uuid(1)) {
          await new Promise(resolve => (release = resolve));
          unclear.status = 'approved';
          unclear.jobState = 'partial';
          unclear.followUps = { roster: 'pending', classroom: 'pending' };
          return json(200, {
            status: 'approved',
            job: { id: 'j1', state: 'partial', main: 'role', steps: { role: 'done' } },
          });
        }
        if (body.id === uuid(2)) return json(409, { code: 'STILL_PROCESSING' });
        if (body.id === uuid(3))
          return json(200, { status: 'needs-verification', code: 'ROLE_UNCONFIRMED' });
        notGranted.status = 'pending';
        return json(200, {
          status: 'pending',
          job: { id: 'j4', state: 'returned', main: 'role', steps: {} },
        });
      },
    },
  });
  await s.c.act('refresh');
  let html = renderClassRequests(s.c.state, ms);
  assert.match(html, new RegExp('data-row-id="' + uuid(1) + '"[\\s\\S]*?결과 확인 필요'));
  // The card under the row holds 결과 확인하기; a processing one says to wait a minute.
  await s.c.act('row-open', uuid(1));
  html = renderClassRequests(s.c.state, ms);
  assert.match(html, new RegExp('id="request-verify-' + uuid(1) + '"'));
  await s.c.act('row-open', uuid(2));
  html = renderClassRequests(s.c.state, ms);
  assert.match(html, new RegExp('id="request-verify-' + uuid(2) + '"'));
  assert.match(html, /1분이 지나도 그대로면/);

  // Two presses send one check.
  const one = s.c.act('verify', uuid(1));
  const two = s.c.act('verify', uuid(1));
  await new Promise(resolve => setTimeout(resolve, 0));
  release();
  await Promise.all([one, two]);
  assert.equal(of(s.sent, 'verify').length, 1);
  assert.equal(
    s.c.state.message,
    '계정 승인이 확인됐어요. 남은 처리가 있으면 ‘남은 처리 다시 하기’를 눌러 주세요.',
  );
  // The list was read again: the approved request left the waiting tab.
  assert.equal(
    s.c.state.requests.some(row => row.id === uuid(1)),
    false,
  );

  await s.c.act('verify', uuid(2));
  assert.equal(s.c.state.error, '아직 처리 중일 수 있어요. 1분쯤 뒤에 다시 확인해 주세요.');
  await s.c.act('verify', uuid(3));
  assert.equal(
    s.c.state.error,
    '계정 승인 기록은 있는데 결과를 확인하지 못했어요. 사용자 화면의 계정 관리에서 이 계정의 역할을 확인해 주세요.',
  );
  await s.c.act('verify', uuid(4));
  assert.equal(s.c.state.message, '승인되지 않은 것을 확인했어요. 다시 검토해 주세요.');
  assert.equal(s.c.state.requests.find(row => row.id === uuid(4)).status, 'pending');
  // Nothing was approved again.
  assert.equal(of(s.sent, 'approve').length, 0);
});

test('결과 확인하기 from the notice reads the run again; 닫기 closes it once', async () => {
  // The last run stopped with the first student's result unknown and the second not sent.
  const rows = [student(1), student(2)];
  rows[0].status = 'needs-verification';
  rows[0].job = { id: 'j', runId: runUuid(9), state: 'verify', steps: {} };
  const hooks = {
    verify: () => {
      rows[0].status = 'approved';
      rows[0].job.state = 'complete';
      rows[0].jobState = 'complete';
      return json(200, { status: 'approved' });
    },
  };
  const t = school(rows, { hooks });
  t.server.run = { id: runUuid(9), ids: [uuid(1), uuid(2)], closed: false };
  await t.c.act('refresh');
  let html = renderClassRequests(t.c.state, ms);
  assert.match(
    text(html),
    /2명 중 완료 0 · 일부 완료 0 · 확인 필요 1 · 실패 0 · 건너뜀 0 · 남은 1/,
  );
  await t.c.act('verify', uuid(1));
  assert.equal(of(t.sent, 'run-status').length, 2);
  html = renderClassRequests(t.c.state, ms);
  assert.match(
    text(html),
    /2명 중 완료 1 · 일부 완료 0 · 확인 필요 0 · 실패 0 · 건너뜀 0 · 남은 1/,
  );
  assert.doesNotMatch(html, /request-run-verify-/);
  const one = t.c.act('run-close');
  const two = t.c.act('run-close');
  await Promise.all([one, two]);
  assert.equal(of(t.sent, 'run-close').length, 1);
  assert.equal(t.c.state.run, null);
  assert.doesNotMatch(renderClassRequests(t.c.state, ms), /class-request-run/);
  // Closed on the server: the next page shows no notice.
  const next = t.make();
  await next.act('refresh');
  assert.equal(next.state.run, null);
});

test('the run notice is read once; a lost read is asked again with the next refresh, a refusal never', async () => {
  let refuse = 503;
  const s = school([student(1)], {
    hooks: { 'run-status': () => (refuse ? json(refuse, { code: 'X' }) : null) },
  });
  await s.c.act('refresh');
  assert.equal(s.c.state.error, '');
  assert.equal(s.c.state.loaded, true);
  assert.equal(s.c.state.runLoaded, false);
  refuse = 0;
  await s.c.act('refresh');
  assert.equal(s.c.state.runLoaded, true);
  await s.c.act('refresh');
  assert.equal(of(s.sent, 'run-status').length, 2);
  // A server without runs refuses it: asked once, no notice, the list works.
  const t = school([student(1)], {
    hooks: { 'run-status': () => json(400, { code: 'INVALID_REQUEST' }) },
  });
  await t.c.act('refresh');
  await t.c.act('refresh');
  assert.equal(of(t.sent, 'run-status').length, 1);
  assert.equal(t.c.state.run, null);
  assert.equal(t.c.state.error, '');
});

test('the call limit covers run-start, run-status, verify, retry and run-close too', async () => {
  const rows = [
    student(1, { status: 'needs-verification', jobState: 'verify' }),
    approvedRow(2, { jobState: 'partial', followUps: { classroom: 'failed:CLASS_CHANGED' } }),
    student(3),
  ];
  const s = school(rows, {
    hooks: {
      verify: () => json(200, { status: 'needs-verification', code: 'ROLE_UNCONFIRMED' }),
      'retry-preview': () => json(200, { review: 'rv', steps: { classroom: 'ready' }, job: null }),
      retry: () => json(200, { ok: true, job: null }),
    },
  });
  s.server.run = { id: runUuid(1), ids: [uuid(3)], closed: false };
  // The first list and the run notice, then 38 lists: 40 calls in the first second.
  await s.c.act('refresh');
  for (let n = 0; n < 38; n++) await s.c.act('refresh');
  assert.equal(s.times.length, RATE_CALLS);
  assert.ok(s.times.every(at => at === 0));
  await s.c.act('verify', uuid(1));
  assert.equal(s.sent.at(-1).action, 'run-status');
  const verifyAt = s.times[s.sent.findIndex(body => body.action === 'verify')];
  assert.ok(verifyAt >= 60000, 'verify waited for the window: ' + verifyAt);
  for (let n = 0; n < 40; n++) await s.c.act('refresh');
  await s.c.act('list-tab', 'approved');
  await s.c.act('retry', uuid(2));
  await s.c.act('retry-confirm', uuid(2));
  await s.c.act('list-tab', 'pending');
  await s.c.act('select-all');
  await s.c.act('bulk-preview');
  await s.c.act('bulk-approve');
  await s.c.act('bulk-cancel');
  await s.c.act('run-close');
  for (const action of ['run-start', 'run-status', 'verify', 'retry-preview', 'retry', 'run-close'])
    assert.ok(of(s.sent, action).length >= 1, action);
  for (const at of s.times) {
    const inWindow = s.times.filter(other => other >= at && other < at + 60000).length;
    assert.ok(inWindow <= RATE_CALLS, 'calls in one minute: ' + inWindow);
  }
  assert.ok(s.clock.waits.length > 0);
  assert.equal(s.c.state.wait, 0);
});

test('a 429 on run-start waits and sends the same start again', async () => {
  let refused = 0;
  const s = school([student(1), student(2)], {
    hooks: {
      'run-start': () =>
        refused++ ? null : json(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '5' }),
    },
  });
  await s.c.act('refresh');
  await s.c.act('select-all');
  await s.c.act('bulk-preview');
  s.clock.waits.length = 0;
  await s.c.act('bulk-approve');
  const starts = of(s.sent, 'run-start');
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[0], starts[1]);
  assert.equal(
    s.clock.waits.reduce((sum, delay) => sum + delay, 0),
    5000,
  );
  assert.equal(s.c.state.bulk.result.complete.length, 2);
  assert.ok(of(s.sent, 'approve').every(body => body.runId === s.server.run.id));
});

test('처리할 것이 남은 것만 sends state: attention on 승인 대기 and 승인됨, never on 취소·반려', async () => {
  assert.equal('state' in listBody(blankList()), false);
  assert.equal(listBody({ ...blankList(), attention: true }).state, 'attention');
  assert.equal('state' in listBody({ ...blankList(), tab: 'closed', attention: true }), false);
  const rows = [
    student(1),
    student(2, { status: 'needs-verification', jobState: 'verify' }),
    approvedRow(3, { jobState: 'partial', followUps: { classroom: 'failed:CLASS_CHANGED' } }),
    approvedRow(4, { jobState: 'complete', followUps: { classroom: 'done' } }),
  ];
  const s = school(rows);
  await s.c.act('refresh');
  await listChange(s.c, 'list-attention', 'on', true);
  assert.equal(s.sent.at(-1).state, 'attention');
  assert.deepEqual(
    s.c.state.requests.map(row => row.id),
    [uuid(2)],
  );
  assert.match(
    renderClassRequests(s.c.state, ms),
    /id="class-request-attention" data-request-field="list-attention" checked/,
  );
  await s.c.act('list-tab', 'approved');
  assert.equal(s.sent.at(-1).state, 'attention');
  assert.deepEqual(
    s.c.state.requests.map(row => row.id),
    [uuid(3)],
  );
  await s.c.act('list-tab', 'closed');
  assert.equal('state' in s.sent.at(-1), false);
  assert.match(
    renderClassRequests(s.c.state, ms),
    /id="class-request-attention" data-request-field="list-attention" disabled/,
  );
  await s.c.act('list-tab', 'approved');
  await listChange(s.c, 'list-attention', 'on', true);
  await s.c.act('list-clear');
  assert.equal('state' in s.sent.at(-1), false);
  assert.equal(s.c.state.list.attention, false);
});

test('one approval says what each step did; a lost answer reads the list again and is not resent', async () => {
  const s = school([student(1)], {
    hooks: {
      approve: () =>
        json(200, {
          ok: true,
          followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' },
          job: {
            id: 'j',
            state: 'partial',
            main: 'role',
            steps: { role: 'done', roster: 'done', classroom: 'failed:CLASS_CHANGED' },
          },
        }),
    },
  });
  await s.c.act('refresh');
  await s.c.act('preview', uuid(1));
  assert.equal(s.c.state.preview.review, 'r-' + uuid(1) + '-4');
  await s.c.act('approve', uuid(1));
  assert.equal(s.c.state.error, '');
  assert.equal(
    s.c.state.message,
    '승인을 완료했어요. 이름·학번 저장까지 마쳤어요. 학급 배정은 끝나지 않았어요. 승인됨 탭에서 이 신청을 열어 남은 처리를 확인해 주세요.',
  );

  const rows = [student(1)];
  const t = school(rows, {
    hooks: {
      approve: (body, server) => {
        rows[0].status = 'approved';
        rows[0].jobState = 'complete';
        server.version++;
        throw new TypeError('network');
      },
    },
  });
  await t.c.act('refresh');
  await t.c.act('preview', uuid(1));
  const before = t.sent.length;
  await t.c.act('approve', uuid(1));
  assert.deepEqual(
    t.sent.slice(before).map(body => body.action),
    ['approve', 'list'],
  );
  assert.equal(t.c.state.error, '');
  assert.match(t.c.state.message, /^승인 결과를 받지 못했어요\. 같은 신청을 다시 승인하지 말고/);
  assert.equal(t.c.state.requests.length, 0);
});

test('a signup approved in another menu says to reject it, as guidance', async () => {
  const s = school([student(1)], {
    hooks: { preview: () => json(409, { code: 'ALREADY_APPROVED' }) },
  });
  await s.c.act('refresh');
  await s.c.act('preview', uuid(1));
  assert.equal(s.c.state.error, '');
  assert.equal(
    s.c.state.message,
    '이 계정은 다른 메뉴에서 이미 승인됐어요. 학급은 학급 화면에서 정하고, 이 신청은 반려해 주세요.',
  );
  assert.match(renderClassRequests(s.c.state, ms), /id="class-request-message"/);
});
