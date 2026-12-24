// 관리 이력 grouping (server/staff-history.mjs) and its page (src/views/staff-admin.js). Every
// access log is still written one per request; runs of 우수작 선정 reads show as one row so the
// 50-row page keeps changes in sight. Synthetic people only, no record content anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUP_GAP_MS,
  HISTORY_LIMIT,
  RAW_ACCESS_LIMIT,
  buildHistory,
  groupAccessRows,
  historyUids,
  presentHistory,
} from '../server/staff-history.mjs';
import { HISTORY_TYPES, staffAdminInput } from '../server/staff-core.mjs';
import { renderStaffHistory } from '../src/views/staff-admin.js';

const start = Date.UTC(2026, 11, 20, 22, 12, 10); // 2026-12-21 07:12:10 KST
let serial = 0;
const log = (action, at, extra = {}) => ({
  id: 'log-' + ++serial,
  actorUid: 'temp-1',
  duty: 'temp-admin',
  action,
  classId: null,
  targetUid: null,
  count: 0,
  at,
  ...extra,
});
const classes = Array.from({ length: 25 }, (_, index) => 'k' + String(index + 1).padStart(2, '0'));
// One numbers run: one request per class, a couple of seconds apart, 30 students each.
const overviewRun = (from, extra = {}) =>
  classes.map((classId, index) =>
    log('excellence-overview', from + index * 2300, { classId, count: 30, ...extra }),
  );
// One AI run: twelve requests of four students over three classes.
const recommendRun = (from, extra = {}) =>
  Array.from({ length: 12 }, (_, index) =>
    log('excellence-recommend', from + index * 5000, {
      classId: classes[index % 3],
      count: 4,
      ...extra,
    }),
  );
const change = (type, at) => ({
  id: 'change-' + ++serial,
  type,
  actorUid: 'admin-1',
  targetUid: 't1',
  at,
  summary: {},
});

test('a numbers run of 25 classes and an AI run of 12 requests become one row each', () => {
  const rows = groupAccessRows([...overviewRun(start), ...recommendRun(start + 120000)]);
  assert.equal(rows.length, 2);
  const [ai, numbers] = rows;
  assert.equal(numbers.type, 'access-group');
  assert.equal(numbers.action, 'excellence-overview');
  assert.deepEqual([numbers.classes, numbers.count, numbers.entries.length], [25, 750, 25]);
  assert.equal(numbers.from, start);
  assert.equal(numbers.at, start + 24 * 2300);
  // Entries newest first; the row sits at its newest entry.
  assert.deepEqual(
    numbers.entries.slice(0, 2).map(entry => entry.classId),
    ['k25', 'k24'],
  );
  assert.equal(ai.action, 'excellence-recommend');
  assert.deepEqual([ai.classes, ai.count, ai.entries.length], [3, 48, 12]);
});

test('a new run starts after a pause, on a second pass over a class, and per teacher', () => {
  // 다시 불러오기 30 seconds later passes over the same classes again: a second row.
  const reload = groupAccessRows([...overviewRun(start), ...overviewRun(start + 90000)]);
  assert.deepEqual(
    reload.map(row => row.entries.length),
    [25, 25],
  );
  // A pause longer than the gap starts a new AI row.
  const paused = groupAccessRows([
    ...recommendRun(start),
    ...recommendRun(start + 55000 + GROUP_GAP_MS + 1000),
  ]);
  assert.equal(paused.length, 2);
  // Two teachers working at the same time keep their own rows.
  const two = groupAccessRows([
    ...recommendRun(start),
    ...recommendRun(start + 1000, { actorUid: 'temp-2' }),
  ]);
  assert.deepEqual(two.map(row => [row.actorUid, row.entries.length]).sort(), [
    ['temp-1', 12],
    ['temp-2', 12],
  ]);
});

test('other reads stay one row each; a single excellence read stays a plain row', () => {
  const reads = Array.from({ length: 5 }, (_, index) =>
    log('temp-admin-student', start + index * 1000, { classId: 'k01', targetUid: 's' + index }),
  );
  const single = log('excellence-recommend', start + 600000, { classId: 'k01', count: 4 });
  const rows = groupAccessRows([...reads, single]);
  assert.equal(rows.length, 6);
  assert.ok(rows.every(row => row.type !== 'access-group'));
  assert.equal(rows[0].id, single.id);
});

test('the 50-row page counts grouped rows, so changes are not pushed out', () => {
  // 400 raw reads (8 runs) newer than 30 changes of every kind.
  const access = [];
  for (let run = 0; run < 4; run++) {
    access.push(...overviewRun(start + run * 600000));
    access.push(...recommendRun(start + run * 600000 + 300000));
  }
  while (access.length < 400)
    access.push(log('excellence-recommend', start + 5000000 + access.length * 1000, { count: 1 }));
  const kinds = ['duty', 'consent', 'approval', 'comment-hide', 'excellence', 'roster'];
  const changes = Array.from({ length: 30 }, (_, index) =>
    change(kinds[index % kinds.length], start - (index + 1) * 60000),
  );
  const all = buildHistory('all', { changes, access });
  assert.ok(all.length <= HISTORY_LIMIT);
  assert.equal(all.filter(row => row.type !== 'access' && row.type !== 'access-group').length, 30);
  // Without grouping the same page would hold only reads.
  assert.ok(access.length > HISTORY_LIMIT);
  assert.ok(RAW_ACCESS_LIMIT >= 400);
  // The limit still holds when there are many changes.
  const many = Array.from({ length: 80 }, (_, index) => change('duty', start - index * 1000));
  assert.equal(buildHistory('all', { changes: many, access }).length, HISTORY_LIMIT);
});

test('filters: 전체, 업무·동의서 변경, 열람 기록, and the older change types', () => {
  const changes = [change('duty', start), change('consent', start - 1000)];
  const access = [...overviewRun(start - 500000)];
  const types = rows => rows.map(row => row.type);
  assert.deepEqual(types(buildHistory('changes', { changes, access })), ['duty', 'consent']);
  assert.deepEqual(types(buildHistory('access', { changes, access })), ['access-group']);
  assert.deepEqual(types(buildHistory('all', { changes, access })), [
    'duty',
    'consent',
    'access-group',
  ]);
  assert.deepEqual(types(buildHistory('consent', { changes, access })), ['consent']);
  assert.ok(HISTORY_TYPES.includes('changes'));
  assert.equal(staffAdminInput({ action: 'history', type: 'changes' }).type, 'changes');
  assert.throws(() => staffAdminInput({ action: 'history', type: 'records' }), {
    code: 'INVALID_REQUEST',
  });
});

test('what the browser receives: names, class names and counts, nothing else', () => {
  const access = overviewRun(start).map(row => ({ ...row, note: '보이면 안 되는 값' }));
  const rows = buildHistory('all', {
    changes: [change('duty', start - 1000)],
    access: [...access, log('temp-admin-student', start - 5000, { targetUid: 's1', count: 3 })],
  });
  assert.deepEqual(historyUids(rows).sort(), ['admin-1', 's1', 't1', 'temp-1']);
  const names = {
    'temp-1': '가상 선생님',
    'admin-1': '가상 관리자',
    s1: '가상 학생',
    t1: '가상 교사',
  };
  const shown = presentHistory(rows, uid => names[uid] || '', new Map([['k01', '가상 1학년 1반']]));
  const group = shown.find(row => row.type === 'access-group');
  assert.equal(group.actorName, '가상 선생님');
  assert.deepEqual(Object.keys(group.entries[0]).sort(), [
    'at',
    'classId',
    'className',
    'count',
    'id',
  ]);
  assert.equal(group.entries.at(-1).className, '가상 1학년 1반');
  const single = shown.find(row => row.type === 'access');
  assert.deepEqual([single.targetName, single.count], ['가상 학생', 3]);
  assert.equal('summary' in single, false);
  assert.equal(JSON.stringify(shown).includes('보이면 안 되는 값'), false);
});

test('관리 이력 page: one line per run, its entries behind 하나씩 보기, three filters', () => {
  const rows = presentHistory(
    buildHistory('all', {
      changes: [change('duty', start - 1000)],
      access: [...overviewRun(start), ...recommendRun(start + 400000)],
    }),
    uid => ({ 'temp-1': '가상 선생님' })[uid] || '',
    new Map([['k01', '가상 <b>1반</b>']]),
  );
  const html = renderStaffHistory({
    history: { busy: false, loaded: true, type: 'all', error: '', rows },
  });
  assert.match(html, /우수작 선정 · 숫자 순위 · 25개 학급 · 학생 750명 · 07:12–07:13/);
  assert.match(html, /우수작 선정 · AI 추천 · 묶음 12개 · 학생 48명 · 07:18–07:19/);
  assert.match(
    html,
    /<details class="staff-history-group"><summary>하나씩 보기 \(25건\)<\/summary>/,
  );
  assert.match(html, /하나씩 보기 \(12건\)/);
  assert.equal(html.includes('<b>1반</b>'), false);
  assert.match(html, /가상 &lt;b&gt;1반&lt;\/b&gt; · 학생 30명/);
  assert.deepEqual(
    [...html.matchAll(/<option value="([^"]+)"[^>]*>([^<]+)<\/option>/g)].map(match => [
      match[1],
      match[2],
    ]),
    [
      ['all', '전체'],
      ['changes', '업무·동의서 변경'],
      ['access', '열람 기록'],
    ],
  );
  assert.match(html, /최근 50줄까지 보여요/);
});

test('관리 이력 page: a student roster save or delete shows counts only, never names', () => {
  const rows = presentHistory(
    buildHistory('changes', {
      changes: [
        {
          id: 'roster-save',
          type: 'roster',
          actorUid: 'admin-1',
          at: start,
          summary: {
            kind: 'upload',
            sets: [
              { schoolYear: 2026, grade: 1, added: 80, changed: 3, removed: 1, unchanged: 0 },
              { schoolYear: 2026, grade: 2, added: 0, changed: 2, removed: 0, unchanged: 70 },
            ],
          },
        },
        {
          id: 'roster-delete',
          type: 'roster',
          actorUid: 'admin-1',
          at: start + 1000,
          summary: { kind: 'delete', schoolYear: 2025, sets: [] },
        },
      ],
    }),
    uid => ({ 'admin-1': '가상 관리자' })[uid] || '',
    new Map(),
  );
  const html = renderStaffHistory({
    history: { busy: false, loaded: true, type: 'all', error: '', rows },
  });
  assert.match(html, /학생 명렬 저장 · 1학년, 2학년 · 추가 80, 수정 5, 빠짐 1/);
  assert.match(html, /학생 명렬 지우기 · 2025학년도/);
  assert.ok(HISTORY_TYPES.includes('roster'));
});

test('관리 이력 page: 승인 취소, 다시 승인 and the cleared duties say so in counts only (3C)', () => {
  const rows = presentHistory(
    buildHistory('approval', {
      changes: [
        {
          id: 'cancel-1',
          type: 'approval-cancel',
          actorUid: 'admin-1',
          targetUid: 'student-a',
          at: start,
          summary: { role: 'student', closes: { shares: 2, submissions: 1, auto: 1 }, classes: 1 },
        },
        {
          id: 'reapproval-1',
          type: 'approval',
          actorUid: 'admin-1',
          targetUid: 'student-a',
          at: start + 1000,
          summary: { kind: 'student-role', followUps: null, reapply: true },
        },
        {
          id: 'clear-1',
          type: 'duty',
          actorUid: 'admin-1',
          targetUid: 'teacher-a',
          at: start + 2000,
          summary: {
            kind: 'clear',
            source: 'approval-cancel',
            after: { subjects: [], counselor: false, tempAdmin: null },
          },
        },
      ],
    }),
    uid => ({ 'admin-1': '가상 관리자' })[uid] || '',
    new Map(),
  );
  // The 승인 filter lists the cancellation with the approvals; the duty row is not an approval.
  assert.deepEqual(
    rows.map(row => row.id),
    ['reapproval-1', 'cancel-1'],
  );
  const html = renderStaffHistory({
    history: { busy: false, loaded: true, type: 'approval', error: '', rows },
  });
  assert.match(html, /학생 승인 취소 · 학급 1개 해제 · 공유 2건, 제출 1건 닫음 · 자동 공유 끔/);
  assert.match(html, /다시 승인/);
  const duty = renderStaffHistory({
    history: {
      busy: false,
      loaded: true,
      type: 'all',
      error: '',
      rows: presentHistory(
        buildHistory('all', {
          changes: [
            {
              id: 'clear-1',
              type: 'duty',
              actorUid: 'admin-1',
              targetUid: 'teacher-a',
              at: start,
              summary: { kind: 'clear', source: 'approval-cancel', after: { subjects: [] } },
            },
          ],
        }),
        () => '',
        new Map(),
      ),
    },
  });
  assert.match(duty, /교사 업무 모두 해제 · 승인 취소/);
});

test('관리 이력 page: an approved 교과 학급 변경 says how many classes changed, in counts only (4단계)', () => {
  const duty = (id, added, removed, at) => ({
    id,
    type: 'duty',
    actorUid: 'admin-1',
    targetUid: 'teacher-a',
    at,
    summary: { kind: 'subjects', source: 'request', added, removed },
  });
  const rows = presentHistory(
    buildHistory('all', {
      changes: [
        duty('subjects-1', 2, 1, start),
        duty('subjects-2', 1, 0, start + 1000),
        duty('subjects-3', 0, 3, start + 2000),
        duty('subjects-4', 0, 0, start + 3000),
      ],
    }),
    uid => ({ 'admin-1': '가상 관리자', 'teacher-a': '가상 선생님' })[uid] || '',
    new Map(),
  );
  // The server keeps the counts of the summary for the page.
  const kept = rows.find(row => row.id === 'subjects-1');
  assert.equal(kept.summary.source, 'request');
  assert.equal(kept.summary.added, 2);
  assert.equal(kept.summary.removed, 1);
  const html = renderStaffHistory({
    history: { busy: false, loaded: true, type: 'all', error: '', rows },
  });
  assert.match(html, /교과 학급 변경 승인 · 더함 2개 · 뺌 1개/);
  assert.match(html, /교과 학급 변경 승인 · 더함 1개</);
  assert.match(html, /교과 학급 변경 승인 · 뺌 3개</);
  assert.match(html, /교과 학급 변경 승인</);
  assert.doesNotMatch(html, /더함 0개|뺌 0개/);
});
