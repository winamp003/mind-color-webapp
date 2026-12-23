// 가입·승인 개편 v2 3A in the browser: the administrator's paged list (tabs, filters, pages,
// 간단히/자세히) and the bulk approval of up to 100 students (previews in parts the server accepts,
// a fresh review before each student, the call limit and 429 waits, unknown results stop the rest).
// A fake class-requests server answers here; the real server is tested in
// tests/class-requests-list.test.js and tests/bulk-approval.test.js. Synthetic people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BULK_BODY_BYTES,
  BULK_LIMIT,
  RATE_CALLS,
  blankList,
  bulkChunks,
  createClassRequestsController,
  exactMatch,
  listBody,
} from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
import { requestProfile, schoolYearOf } from '../src/school-roster.js';

const ms = Date.UTC(2026, 11, 23, 3);
const year = schoolYearOf(ms);
// 2학년 03 = 미래자동차과 1반 in the 2026 school class table.
const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year, section: '03', status: 'active' };
const stamp = year + '.0123456789abcdef';
const uuid = n => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12, '0');
const syllables = '가나다라마바사아자차카타파하';
const given = n => syllables[n % 14] + syllables[Math.floor(n / 14) % 14];
const exact = { status: 'match', ambiguous: false, version: stamp, candidates: [] };
const bytesOf = text => new TextEncoder().encode(text).length;
function student(n, extra = {}) {
  const name = extra.name || '가상 ' + given(n);
  return {
    kind: 'student-role',
    id: uuid(n),
    status: 'pending',
    currentRole: 'pending',
    currentClasses: [],
    requester: { uid: 'u-' + n, displayName: '', email: 'wait-' + n + '@example.test' },
    profile: requestProfile(
      'student-role',
      { grade: 2, section: 3, number: (n % 30) + 1, name },
      ms,
    ),
    suggestion: { status: 'matched', classId: room.id },
    paperConsent: null,
    rosterMatch: { ...exact },
    createdAt: n,
    ...extra,
  };
}
function teacher(n) {
  return {
    kind: 'teacher-role',
    id: uuid(900 + n),
    status: 'pending',
    currentRole: 'pending',
    currentClasses: [],
    requester: { uid: 't-' + n, displayName: '', email: 'teacher-' + n + '@example.test' },
    profile: requestProfile(
      'teacher-role',
      { name: '가상 선생님', homeroom: null, subjects: [] },
      ms,
    ),
    suggestion: { status: 'matched', classId: '', homeroomTaken: false, subjects: [] },
    paperConsent: null,
    createdAt: 900 + n,
  };
}

// A fake class-requests server with the 3A list, the bulk preview limits (25 students, 8,192
// bytes) and reviews bound to the class version, which every approval moves on.
function school(rows, { hooks = {} } = {}) {
  const sent = [];
  const sizes = [];
  const server = { version: 4, stamp, approved: [] };
  const json = (status, body, headers = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  const planOf = (row, item) => ({
    role: 'student',
    classroom: { id: room.id, name: room.name, year, grade: 11, section: '03' },
    subjects: null,
    profile: { ...item.profile },
    roster: {
      status: row.rosterMatch.status,
      ambiguous: row.rosterMatch.ambiguous === true,
      version: server.stamp,
      candidates: [],
      confirmed: item.rosterConfirmed === true,
    },
  });
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    sizes.push(bytesOf(options.body));
    const hooked = hooks[body.action]?.(body, server);
    if (hooked) return hooked;
    if (body.action === 'list') {
      // The server refuses an unused list key sent with an empty value.
      for (const value of Object.values(body))
        if (value === null || value === undefined || value === '')
          return json(400, { code: 'INVALID_REQUEST' });
      const tabRows = rows.filter(row =>
        body.tab === 'pending' ? row.status === 'pending' : row.status === body.tab,
      );
      const start = body.after ? Number(body.after) : 0;
      const page = tabRows.slice(start, start + body.size);
      const next = start + body.size < tabRows.length ? String(start + body.size) : null;
      return json(200, {
        role: 'admin',
        classes: [room],
        assigned: [],
        list: {
          tab: body.tab,
          size: body.size,
          sort: body.sort,
          total: tabRows.length,
          start,
          after: body.after || null,
          next,
        },
        requests: page.map(row => ({ ...row })),
      });
    }
    if (body.action === 'bulk-preview') {
      if (body.items.length > 25) return json(400, { code: 'INVALID_REQUEST' });
      if (bytesOf(options.body) > 8192) return json(413, { code: 'BODY_TOO_LARGE' });
      return json(200, {
        items: body.items.map(item => {
          const row = rows.find(entry => entry.id === item.id);
          if (!row || row.status !== 'pending') return { id: item.id, code: 'REQUEST_NOT_PENDING' };
          if (item.rosterVersion !== server.stamp)
            return {
              id: item.id,
              code: 'ROSTER_CHANGED',
              roster: { ...row.rosterMatch, version: server.stamp },
            };
          return {
            id: item.id,
            review: 'r-' + item.id + '-' + server.version,
            plan: planOf(row, item),
          };
        }),
      });
    }
    if (body.action === 'approve') {
      const row = rows.find(entry => entry.id === body.id);
      if (body.review !== 'r-' + body.id + '-' + server.version)
        return json(409, { code: 'STALE_REQUEST' });
      row.status = 'approved';
      server.version++;
      server.approved.push(body.id);
      return json(200, { ok: true, followUps: { roster: 'done', classroom: 'done' } });
    }
    return json(400, { code: 'INVALID_REQUEST' });
  };
  // The call limit's clock moves only when the controller waits: a long run takes no real time.
  const clock = { now: 0, waits: [] };
  const changes = [];
  const c = createClassRequestsController({
    getToken: async () => 'synthetic',
    send,
    now: () => ms,
    clock: () => clock.now,
    wait: async delay => {
      clock.waits.push(delay);
      clock.now += delay;
    },
    // Each redraw with the seconds the screen shows for the call limit.
    onChange: (action, id) => changes.push([action, id, c.state.wait]),
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
  });
  c.reset('admin');
  return { c, sent, sizes, server, clock, changes, rows, json };
}
const previews = sent => sent.filter(body => body.action === 'bulk-preview');
const approvals = sent => sent.filter(body => body.action === 'approve');
const ticks = async c => {
  for (let n = 0; n < 50; n++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!c.state.busy) return;
  }
};
const listChange = async (c, field, value) => {
  assert.equal(c.change({ target: { dataset: { requestField: field }, value } }), true);
  await ticks(c);
};
async function selectedPreview(s, size) {
  await s.c.act('refresh');
  if (size !== 50) await listChange(s.c, 'list-size', String(size));
  await s.c.act('select-all');
  await s.c.act('bulk-preview');
  return s.c.state.bulk;
}

test('the list body sends tab, size and sort, and leaves every unused key out', () => {
  assert.deepEqual(listBody(blankList()), {
    action: 'list',
    tab: 'pending',
    size: 50,
    sort: 'class',
  });
  const list = {
    ...blankList(),
    tab: 'approved',
    size: 100,
    sort: 'newest',
    after: 'next-cursor',
    grade: '2',
    section: '3',
    roster: 'match',
    kind: 'account',
    query: '  가상  ',
  };
  assert.deepEqual(listBody(list), {
    action: 'list',
    tab: 'approved',
    size: 100,
    sort: 'newest',
    after: 'next-cursor',
    grade: 2,
    section: 3,
    roster: 'match',
    kind: 'account',
    query: '가상',
  });
  // A class without a grade, the roster filter on 취소·반려, accounts outside 승인됨: left out.
  assert.deepEqual(listBody({ ...blankList(), tab: 'closed', section: '3', roster: 'match' }), {
    action: 'list',
    tab: 'closed',
    size: 50,
    sort: 'class',
  });
  assert.equal('kind' in listBody({ ...blankList(), kind: 'account' }), false);
  assert.equal('query' in listBody({ ...blankList(), query: '   ' }), false);
});

test('pages go forward and back with the cursor, and the summary reads 전체 N건 · a–b', async () => {
  const s = school(Array.from({ length: 120 }, (_, i) => student(i + 1)));
  await s.c.act('refresh');
  assert.equal(s.c.state.requests.length, 50);
  assert.match(renderClassRequests(s.c.state, ms), /전체 120건 · 1–50/);
  await s.c.act('list-next');
  assert.equal(s.sent.at(-1).after, '50');
  assert.match(renderClassRequests(s.c.state, ms), /전체 120건 · 51–100/);
  await s.c.act('list-next');
  assert.match(renderClassRequests(s.c.state, ms), /전체 120건 · 101–120/);
  assert.match(renderClassRequests(s.c.state, ms), /id="class-request-next"[^>]* disabled/);
  await s.c.act('list-prev');
  assert.equal(s.sent.at(-1).after, '50');
  await s.c.act('list-prev');
  assert.equal('after' in s.sent.at(-1), false);
  assert.match(renderClassRequests(s.c.state, ms), /전체 120건 · 1–50/);
  // The search waits for the 검색 button; typing alone sends nothing.
  const before = s.sent.length;
  assert.equal(
    s.c.input({
      type: 'input',
      target: { dataset: { requestField: 'list-query' }, value: '가상 가나' },
      isComposing: false,
    }),
    true,
  );
  assert.equal(s.sent.length, before);
  await s.c.act('list-search');
  assert.equal(s.sent.at(-1).query, '가상 가나');
  await s.c.act('list-clear');
  assert.equal('query' in s.sent.at(-1), false);
});

test('a page, filter, size, sort or tab change clears the selection and every preview', async () => {
  const s = school(Array.from({ length: 80 }, (_, i) => student(i + 1)));
  await s.c.act('refresh');
  await s.c.act('select-all');
  assert.equal(s.c.state.selected.length, 50);
  await s.c.act('bulk-preview');
  assert.ok(s.c.state.bulk);
  await s.c.act('list-next');
  assert.deepEqual([s.c.state.selected, s.c.state.bulk], [[], null]);
  for (const [field, value] of [
    ['list-grade', '2'],
    ['list-roster', 'match'],
    ['list-size', '30'],
    ['list-sort', 'newest'],
  ]) {
    await s.c.act('select-all');
    assert.ok(s.c.state.selected.length > 0, field);
    await listChange(s.c, field, value);
    assert.deepEqual(s.c.state.selected, [], field);
    assert.equal(s.c.state.bulk, null, field);
  }
  await s.c.act('select-all');
  await s.c.act('list-tab', 'approved');
  assert.deepEqual([s.c.state.selected, s.c.state.bulk], [[], null]);
});

test('이 페이지 모두 선택 takes this page only and never more than 100 students', async () => {
  const s = school(Array.from({ length: 130 }, (_, i) => student(i + 1)));
  await s.c.act('refresh');
  await s.c.act('select-all');
  assert.deepEqual(
    s.c.state.selected,
    s.rows.slice(0, 50).map(row => row.id),
  );
  // Again: 선택 해제.
  await s.c.act('select-all');
  assert.deepEqual(s.c.state.selected, []);
  await listChange(s.c, 'list-size', '100');
  await s.c.act('select-all');
  assert.equal(s.c.state.selected.length, BULK_LIMIT);
  // One more by hand is refused.
  await s.c.act('list-next');
  await s.c.act('select-all');
  assert.equal(s.c.state.selected.length, 30);
});

test('one more than 100 by hand is refused', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => student(i + 1));
  // A server from before 3A answers every request on one page.
  const s = school(rows, {
    hooks: {
      list: () =>
        new Response(
          JSON.stringify({ role: 'admin', classes: [room], assigned: [], requests: rows }),
          { status: 200 },
        ),
    },
  });
  await s.c.act('refresh');
  assert.equal(s.c.state.requests.length, 101);
  await s.c.act('select-all');
  assert.equal(s.c.state.selected.length, BULK_LIMIT);
  s.c.change({ target: { dataset: { requestField: 'select', id: uuid(101) }, checked: true } });
  assert.equal(s.c.state.selected.length, BULK_LIMIT);
  assert.equal(s.c.state.selected.includes(uuid(101)), false);
  assert.match(s.c.state.error, /한 번에 100명까지/);
});

test('명렬과 일치하는 학생만 선택 picks only exact, unambiguous matches', async () => {
  const rows = [
    student(1),
    student(2, { rosterMatch: { ...exact, status: 'number' } }),
    student(3, { rosterMatch: { ...exact, ambiguous: true } }),
    student(4, { rosterMatch: { ...exact, status: 'no-roster', version: 'none' } }),
    student(5),
    teacher(1),
  ];
  const s = school(rows);
  await s.c.act('refresh');
  await s.c.act('select-match');
  assert.deepEqual(s.c.state.selected, [uuid(1), uuid(5)]);
  assert.ok(s.c.state.selected.every(id => exactMatch(s.c.state.choices[id].rosterMatch)));
  assert.match(renderClassRequests(s.c.state, ms), /명렬과 일치하는 학생 2명을 골랐어요/);
});

test('a teacher row is never selectable and never goes into a bulk approval', async () => {
  const s = school([teacher(1), teacher(2), student(1)]);
  await s.c.act('refresh');
  const html = renderClassRequests(s.c.state, ms);
  assert.doesNotMatch(html, new RegExp('id="request-select-' + uuid(901)));
  assert.doesNotMatch(html, new RegExp('id="request-select-' + uuid(902)));
  assert.match(html, new RegExp('id="request-select-' + uuid(1)));
  await s.c.act('select-all');
  assert.deepEqual(s.c.state.selected, [uuid(1)]);
  s.c.change({ target: { dataset: { requestField: 'select', id: uuid(901) }, checked: true } });
  assert.deepEqual(s.c.state.selected, [uuid(1)]);
  // In full view the teacher card has no check box either.
  await s.c.act('list-view', 'full');
  assert.doesNotMatch(
    renderClassRequests(s.c.state, ms),
    new RegExp('id="request-select-' + uuid(901)),
  );
});

test('25, 26, 50 and 100 selected students are previewed in 1, 2, 2 and 4 parts', async () => {
  for (const [count, parts] of [
    [25, 1],
    [26, 2],
    [50, 2],
    [100, 4],
  ]) {
    const s = school(Array.from({ length: count }, (_, i) => student(i + 1)));
    const bulk = await selectedPreview(s, count > 50 ? 100 : 50);
    const sent = previews(s.sent);
    assert.equal(sent.length, parts, String(count));
    assert.ok(sent.every(body => body.items.length <= 25));
    assert.equal(bulk.items.length, count);
    assert.ok(bulk.items.every(item => item.review && !item.code));
    // Sent one after another, never two at once.
    assert.deepEqual(
      sent.flatMap(body => body.items.map(item => item.id)),
      s.rows.map(row => row.id),
    );
    assert.match(renderClassRequests(s.c.state, ms), new RegExp(`승인할 수 있어요 ${count}명`));
  }
});

test('25 students with 60-letter names go in smaller parts and no name is cut', async () => {
  const long = '가상'.repeat(30);
  assert.equal(long.length, 60);
  const s = school(Array.from({ length: 25 }, (_, i) => student(i + 1, { name: long })));
  const bulk = await selectedPreview(s, 50);
  const sent = previews(s.sent);
  assert.ok(sent.length >= 2, 'split by bytes');
  assert.equal(
    sent.reduce((sum, body) => sum + body.items.length, 0),
    25,
  );
  const sizes = s.sizes.filter((size, index) => s.sent[index].action === 'bulk-preview');
  assert.ok(sizes.every(size => size <= BULK_BODY_BYTES));
  assert.ok(sent.every(body => body.items.every(item => item.profile.name === long)));
  assert.equal(bulk.items.length, 25);
  assert.ok(bulk.items.every(item => item.review));
  // The splitter itself: same rule for any items.
  const items = s.rows.map(row => ({ id: row.id, profile: { name: long } }));
  const { chunks, oversize } = bulkChunks(items);
  assert.deepEqual(oversize, []);
  assert.ok(chunks.every(chunk => chunk.length <= 25));
  assert.ok(
    chunks.every(
      chunk => bytesOf(JSON.stringify({ action: 'bulk-preview', items: chunk })) <= 8000,
    ),
  );
});

test('students of one class are approved one after another as only the class version moves', async () => {
  const s = school(Array.from({ length: 5 }, (_, i) => student(i + 1)));
  await selectedPreview(s, 50);
  await s.c.act('bulk-approve');
  const result = s.c.state.bulk.result;
  assert.equal(result.complete.length, 5);
  assert.deepEqual([result.skipped, result.verify, result.notRun, result.stop], [[], [], [], '']);
  assert.deepEqual(
    s.server.approved,
    s.rows.map(row => row.id),
  );
  // Each approval used its own fresh review, at the version the previous approval left.
  assert.deepEqual(
    approvals(s.sent).map(body => body.review),
    s.rows.map((row, index) => 'r-' + row.id + '-' + (4 + index)),
  );
  assert.deepEqual(s.c.state.selected, []);
  assert.match(renderClassRequests(s.c.state, ms), /선택한 5명 중 5명을 승인했어요/);
});

test('a student whose roster changed meanwhile is skipped and the others are approved', async () => {
  const rows = Array.from({ length: 3 }, (_, i) => student(i + 1));
  const s = school(rows, {
    hooks: {
      // The second student's fresh review: the roster now finds a different number.
      'bulk-preview': (body, server) => {
        if (body.items.length === 1 && body.items[0].id === uuid(2)) {
          rows[1].rosterMatch = { ...exact, status: 'number', version: stamp + '0' };
          return new Response(
            JSON.stringify({
              items: [{ id: uuid(2), code: 'ROSTER_CHANGED', roster: rows[1].rosterMatch }],
            }),
            { status: 200 },
          );
        }
        return null;
      },
    },
  });
  await selectedPreview(s, 50);
  await s.c.act('bulk-approve');
  const result = s.c.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    [uuid(1), uuid(3)],
  );
  assert.deepEqual(
    result.skipped.map(item => [item.id, item.code]),
    [[uuid(2), 'ROSTER_CHANGED']],
  );
  assert.deepEqual([result.verify, result.notRun, result.stop], [[], [], '']);
  assert.deepEqual(s.server.approved, [uuid(1), uuid(3)]);
});

test('a new roster stamp that still matches exactly is followed with one more fresh review', async () => {
  const rows = Array.from({ length: 2 }, (_, i) => student(i + 1));
  const s = school(rows);
  await selectedPreview(s, 50);
  // The roster is uploaded again between the preview and the approval; both still match exactly.
  const next = year + '.fedcba9876543210';
  s.server.stamp = next;
  await s.c.act('bulk-approve');
  const result = s.c.state.bulk.result;
  assert.equal(result.complete.length, 2);
  assert.deepEqual([result.skipped, result.verify, result.notRun], [[], [], []]);
  // Per student: a refused review with the old stamp, then one with the new stamp.
  const fresh = previews(s.sent).slice(1);
  assert.deepEqual(
    fresh.map(body => [body.items[0].id, body.items[0].rosterVersion]),
    [
      [uuid(1), stamp],
      [uuid(1), next],
      [uuid(2), stamp],
      [uuid(2), next],
    ],
  );
  assert.deepEqual(
    approvals(s.sent).map(body => body.rosterVersion),
    [next, next],
  );
  // A changed match under the new stamp is not followed: that student is skipped.
  const t = school([student(1), student(2)]);
  await selectedPreview(t, 50);
  t.server.stamp = next;
  t.rows[0].rosterMatch = { ...exact, status: 'similar' };
  await t.c.act('bulk-approve');
  assert.deepEqual(
    t.c.state.bulk.result.skipped.map(item => [item.id, item.code]),
    [[uuid(1), 'ROSTER_CHANGED']],
  );
  assert.deepEqual(t.server.approved, [uuid(2)]);
});

test('a 429 waits as long as it says (or 60 seconds) and sends the same call again', async () => {
  for (const [header, seconds] of [
    [{ 'Retry-After': '7' }, 7],
    [{}, 60],
    [{ 'Retry-After': '900' }, 120],
  ]) {
    let refused = 0;
    const s = school([student(1), student(2)], {
      hooks: {
        approve: body => {
          if (body.id !== uuid(1) || refused) return null;
          refused++;
          return new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
            status: 429,
            headers: header,
          });
        },
      },
    });
    await selectedPreview(s, 50);
    s.clock.waits.length = 0;
    await s.c.act('bulk-approve');
    const result = s.c.state.bulk.result;
    assert.equal(result.complete.length, 2, JSON.stringify(header));
    assert.equal(result.stop, '');
    // The same approval went twice, with the same review, after the wait.
    const first = approvals(s.sent).filter(body => body.id === uuid(1));
    assert.equal(first.length, 2);
    assert.equal(first[0].review, first[1].review);
    assert.equal(
      s.clock.waits.reduce((sum, delay) => sum + delay, 0),
      seconds * 1000,
    );
    assert.equal(s.c.state.wait, 0);
  }
});

test('a fourth 429 in a row stops the rest as not run', async () => {
  const s = school([student(1), student(2), student(3)], {
    hooks: {
      approve: body =>
        body.id === uuid(2)
          ? new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
              status: 429,
              headers: { 'Retry-After': '1' },
            })
          : null,
    },
  });
  await selectedPreview(s, 50);
  await s.c.act('bulk-approve');
  const result = s.c.state.bulk.result;
  assert.equal(approvals(s.sent).filter(body => body.id === uuid(2)).length, 4);
  assert.deepEqual(
    result.complete.map(item => item.id),
    [uuid(1)],
  );
  assert.deepEqual(
    result.notRun.map(item => item.id),
    [uuid(2), uuid(3)],
  );
  assert.equal(result.stop, 'RATE_LIMITED');
  assert.equal(
    result.complete.length +
      result.roleOnly.length +
      result.skipped.length +
      result.verify.length +
      result.notRun.length,
    3,
  );
  assert.match(renderClassRequests(s.c.state, ms), /처리 안 함/);
});

test('a lost answer to an approval stops the rest: 결과 확인 필요 and 처리 안 함 add up', async () => {
  const s = school(
    Array.from({ length: 5 }, (_, i) => student(i + 1)),
    {
      hooks: {
        approve: body => {
          if (body.id === uuid(3)) throw new TypeError('network');
          return null;
        },
      },
    },
  );
  await selectedPreview(s, 50);
  await s.c.act('bulk-approve');
  const result = s.c.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    [uuid(1), uuid(2)],
  );
  assert.deepEqual(
    result.verify.map(item => item.id),
    [uuid(3)],
  );
  assert.deepEqual(
    result.notRun.map(item => item.id),
    [uuid(4), uuid(5)],
  );
  assert.equal(result.stop, 'UNKNOWN');
  assert.equal(result.total, 5);
  assert.deepEqual(approvals(s.sent).length, 3);
  const html = renderClassRequests(s.c.state, ms);
  assert.match(html, /결과 확인 필요/);
  assert.match(html, /선택한 5명 중 2명을 승인했어요/);
  // A 5xx and VERIFY_REQUIRED are unknown too.
  for (const answer of [
    { status: 502, code: 'UPSTREAM' },
    { status: 409, code: 'VERIFY_REQUIRED' },
  ]) {
    const t = school([student(1), student(2)], {
      hooks: {
        approve: () =>
          new Response(JSON.stringify({ code: answer.code }), { status: answer.status }),
      },
    });
    await selectedPreview(t, 50);
    await t.c.act('bulk-approve');
    assert.deepEqual(
      [t.c.state.bulk.result.verify.length, t.c.state.bulk.result.notRun.length],
      [1, 1],
      answer.code,
    );
  }
});

test('100 students keep to 40 calls in any 60 seconds and show the seconds left', async () => {
  const times = [];
  const shown = [];
  const rows = Array.from({ length: 100 }, (_, i) => student(i + 1));
  const record = () => {
    times.push(s.clock.now);
    return null;
  };
  const s = school(rows, { hooks: { list: record, 'bulk-preview': record, approve: record } });
  await selectedPreview(s, 100);
  await s.c.act('bulk-approve');
  assert.equal(s.c.state.bulk.result.complete.length, 100);
  // Two lists (50, then 100 a page), four preview parts, 100 fresh reviews, 100 approvals and
  // the list again after the last student.
  assert.equal(times.length, 2 + 4 + 200 + 1);
  for (const at of times) {
    const inWindow = times.filter(other => other >= at && other < at + 60000).length;
    assert.ok(inWindow <= RATE_CALLS, 'calls in one minute: ' + inWindow);
  }
  assert.ok(times.at(-1) >= 4 * 60000, 'the run waited for the window');
  // While it waited, the screen showed the seconds left, and it shows none after the run.
  shown.push(...s.changes.map(([, , wait]) => wait).filter(wait => wait > 0));
  assert.ok(shown.length > 0);
  assert.ok(shown.every(wait => wait >= 1 && wait <= 60));
  assert.equal(s.c.state.wait, 0);
});

test('the bulk approval locks the list while it runs and keeps its summary until closed', async () => {
  let s;
  let during = null;
  s = school([student(1), student(2)], {
    hooks: {
      approve: () => {
        if (!during) {
          during = {
            running: s.c.state.bulk.running,
            busy: s.c.state.busy,
            html: renderClassRequests(s.c.state, ms),
          };
        }
        return null;
      },
    },
  });
  await selectedPreview(s, 50);
  await s.c.act('bulk-approve');
  assert.equal(during.running, true);
  assert.equal(during.busy, true);
  assert.match(
    during.html,
    /id="class-request-progress"[^>]*role="status"|role="status"[^>]*id="class-request-progress"/,
  );
  assert.match(during.html, /\d+\/2명 처리 중/);
  assert.match(during.html, /id="class-request-next"[^>]* disabled/);
  assert.ok(s.c.state.bulk.result);
  await s.c.act('bulk-cancel');
  assert.equal(s.c.state.bulk, null);
});

test('other roles keep their own requests: no list keys, no pacing', async () => {
  const sent = [];
  const waits = [];
  const c = createClassRequestsController({
    getToken: async () => 'synthetic',
    send: async (url, options) => {
      sent.push(JSON.parse(options.body));
      return new Response(
        JSON.stringify({ role: 'student', requests: [], assigned: [], classes: [] }),
        {
          status: 200,
        },
      );
    },
    now: () => ms,
    clock: () => 0,
    wait: async delay => waits.push(delay),
    onChange() {},
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
  });
  c.reset('student');
  for (let n = 0; n < 45; n++) await c.act('refresh');
  assert.ok(sent.every(body => body.action === 'mine' && Object.keys(body).length === 1));
  assert.equal(sent.length, 45);
  assert.deepEqual(waits, []);
  // A student's 429 is reported, never waited out or sent again.
  const t = createClassRequestsController({
    getToken: async () => 'synthetic',
    send: async () => new Response(JSON.stringify({ code: 'RATE_LIMITED' }), { status: 429 }),
    now: () => ms,
    wait: async delay => waits.push(delay),
    onChange() {},
    onApplied() {},
    onDenied() {},
  });
  t.reset('student');
  await t.act('refresh');
  assert.deepEqual(waits, []);
  assert.notEqual(t.state.error, '');
});
