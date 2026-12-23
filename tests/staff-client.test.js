// Teacher duties, the paper consent registry and the teacher duty screens in the browser
// (추가 기능 5; docs/ROLES_AND_FIRST_LOGIN_20261220.md). Synthetic people only; the servers check
// every request again (tests/staff-core.test.js, tests/staff-access-core.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_GROUP,
  createStaffAdminController,
  draftChange,
  dutyDraft,
  focusStaffResult,
} from '../src/staff-admin.js';
import { createStaffAccessController, dutyNav, shiftMonth } from '../src/staff-access.js';
import {
  renderPaperConsents,
  renderStaffDuties,
  renderStaffHistory,
} from '../src/views/staff-admin.js';
import { moodSlices, renderDutyPage } from '../src/views/staff-duties.js';
import { adminNav } from '../src/views/admin-overview.js';
import { appNav, resolveRoute } from '../src/app/routes.js';
import { PAPER_KEYS, kstDateKey } from '../src/school-roster.js';

const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year: 2026, section: '3' };
const other = { id: 'c1-2', grade: 10, name: '1학년 2반', year: 2026, section: '2' };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const fakeServer = handle => {
  const calls = [];
  const send = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, body });
    const [status, data] = await handle(body);
    return Response.json(data, { status });
  };
  return { calls, send };
};

test('menus show only the duties a teacher holds and the staff pages only with the feature on', () => {
  assert.deepEqual(
    adminNav().map(([path]) => path),
    ['admin', 'users', 'classes', 'research'],
  );
  assert.deepEqual(
    adminNav({ staff: true }).map(([path]) => path),
    ['admin', 'users', 'classes', 'staff', 'consents', 'history', 'research'],
  );
  assert.deepEqual(dutyNav(null), []);
  const homeroomOnly = { homeroom: [room], subjects: [], counselor: false, tempAdmin: null };
  assert.deepEqual(
    dutyNav(homeroomOnly).map(([path]) => path),
    ['homeroom'],
  );
  const all = {
    homeroom: [room],
    subjects: [{ subject: '전기전자', classes: [other] }],
    counselor: true,
    tempAdmin: { startsOn: '2026-12-01', endsOn: '2026-12-31', active: true },
  };
  assert.deepEqual(
    dutyNav(all).map(([path]) => path),
    ['homeroom', 'mood', 'browse'],
  );
  assert.deepEqual(
    dutyNav({ ...all, tempAdmin: { ...all.tempAdmin, active: false } }).map(([path]) => path),
    ['homeroom', 'mood'],
  );
  assert.equal(resolveRoute('#/teacher/mood', 'teacher', { classes: true }).page, 'overview');
  assert.equal(
    resolveRoute('#/teacher/mood', 'teacher', { classes: true, staff: true }).page,
    'mood',
  );
  assert.equal(
    resolveRoute('#/student/homeroom', 'student', { classes: true, staff: true }).page,
    'home',
  );
  assert.equal(resolveRoute('#/admin/consents', 'admin', { classes: true }).page, 'admin');
  assert.equal(
    resolveRoute('#/admin/consents', 'admin', { classes: true, staff: true }).page,
    'consents',
  );
  const teacherMenu = appNav({ role: 'teacher', classes: true, staff: true, duties: homeroomOnly });
  assert.deepEqual(
    teacherMenu.map(([path]) => path),
    ['overview', 'shared', 'homeroom', 'alerts', 'worksheets'],
  );
  assert.equal(
    appNav({ role: 'teacher', classes: true, duties: all }).some(([path]) => path === 'homeroom'),
    false,
  );
});

test('duty drafts become exactly the change the server checks', () => {
  const ms = Date.UTC(2026, 11, 20, 3);
  assert.deepEqual(draftChange('homeroom', dutyDraft('homeroom', { homeroom: [] })), {
    change: { kind: 'homeroom', classId: null },
  });
  assert.deepEqual(draftChange('counselor', dutyDraft('counselor', { counselor: true })), {
    change: { kind: 'counselor', value: false },
  });
  const temp = dutyDraft('temp-admin', {}, ms);
  assert.deepEqual(temp, { startsOn: '2026-12-20', endsOn: '2027-01-02', remove: false });
  assert.deepEqual(draftChange('temp-admin', { ...temp, remove: true }), {
    change: { kind: 'temp-admin', period: null },
  });
  assert.match(draftChange('temp-admin', { ...temp, endsOn: '' }).problem, /끝나는 날/);
  const subjects = dutyDraft('subjects', { subjects: [] });
  assert.deepEqual(subjects, { subjects: [{ subject: '', classIds: [] }] });
  subjects.subjects[0].subject = ' 전기전자 ';
  assert.match(draftChange('subjects', subjects).problem, /수업 학급/);
  subjects.subjects[0].classIds = [room.id];
  subjects.subjects.push({ subject: '전기전자', classIds: [other.id] });
  assert.match(draftChange('subjects', subjects).problem, /두 번/);
  subjects.subjects[1].subject = '신재생 에너지';
  subjects.subjects.push({ subject: '', classIds: [] });
  assert.deepEqual(draftChange('subjects', subjects).change, {
    kind: 'subjects',
    subjects: [
      { subject: '전기전자', classIds: [room.id] },
      { subject: '신재생 에너지', classIds: [other.id] },
    ],
  });
});

test('a duty change is previewed, confirmed once with one request ID and every name is escaped', async () => {
  const teacher = {
    uid: 't1',
    name: '<img src=x onerror=bad>',
    email: 'a&b@example.test',
    homeroom: [],
    subjects: [],
    counselor: false,
    tempAdmin: null,
    version: 1,
  };
  let denied = 0,
    applyStatus = [200, { ok: true }];
  const hints = [];
  const { calls, send } = fakeServer(async body => {
    if (body.action === 'teachers')
      return [200, { teachers: [teacher], classes: [room], tempAdminMax: 6, tempAdminCount: 0 }];
    if (body.action === 'duty-preview')
      return [
        200,
        { review: 'review-1', before: { counselor: false }, after: { counselor: true } },
      ];
    return applyStatus;
  });
  const c = createStaffAdminController({
    getToken: async () => 'synthetic',
    onChange(hint) {
      if (hint) hints.push(hint);
    },
    onDenied() {
      denied++;
    },
    send,
  });
  c.ensure('staff');
  await flush();
  assert.equal(c.state.teachers.loaded, true);
  const html = renderStaffDuties(c.state);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /a&amp;b@example\.test/);
  c.click({ dataset: { staffAction: 'edit', uid: 't1', kind: 'counselor' } });
  await c.click({ dataset: { staffAction: 'preview' } });
  const previewBody = calls.at(-1).body;
  assert.ok(calls.at(-1).url.endsWith('/staff-admin'));
  assert.deepEqual(previewBody, {
    action: 'duty-preview',
    uid: 't1',
    change: { kind: 'counselor', value: true },
  });
  assert.match(renderStaffDuties(c.state), /id="staff-apply"/);
  assert.deepEqual(hints, ['edit', 'preview']);
  const requestId = c.state.editor.requestId;
  assert.match(requestId, /^[0-9a-f-]{36}$/);
  await c.click({ dataset: { staffAction: 'apply' } });
  const applyBody = calls.find(call => call.body.action === 'duty-apply').body;
  assert.deepEqual(applyBody, {
    action: 'duty-apply',
    uid: 't1',
    change: { kind: 'counselor', value: true },
    review: 'review-1',
    requestId,
  });
  assert.equal(c.state.editor, null);
  assert.match(c.state.message, /관리 이력/);
  assert.equal(hints.at(-1), 'applied');
  const count = calls.length;
  await c.click({ dataset: { staffAction: 'apply' } });
  assert.equal(calls.length, count);
  // Changing one's own duties is refused with a message, not the access-denied screen.
  c.click({ dataset: { staffAction: 'edit', uid: 't1', kind: 'counselor' } });
  await c.click({ dataset: { staffAction: 'preview' } });
  applyStatus = [403, { code: 'SELF_CHANGE_FORBIDDEN' }];
  await c.click({ dataset: { staffAction: 'apply' } });
  assert.match(c.state.editor.error, /다른 관리자/);
  assert.equal(denied, 0);
  applyStatus = [403, { code: 'ADMIN_REQUIRED' }];
  await c.click({ dataset: { staffAction: 'preview' } });
  await c.click({ dataset: { staffAction: 'apply' } });
  assert.equal(denied, 1);
});

test('the paper consent grid saves only the forms marked now, with the received date, 40 at a time', async () => {
  const rows = Array.from({ length: 45 }, (_, index) => ({
    uid: 's' + index,
    name: index === 3 ? "<b>가상</b> O'학생" : '가상 학생 ' + index,
    label: '2학년 3반 ' + (index + 1) + '번',
    consent:
      index === 0
        ? {
            current: true,
            schoolYear: 2026,
            receivedOn: '2026-03-04',
            items: { homeroomRead: true },
          }
        : index === 1
          ? {
              current: false,
              schoolYear: 2025,
              receivedOn: '2025-03-04',
              items: { homeroomRead: true },
            }
          : null,
  }));
  const { calls, send } = fakeServer(async body => {
    if (body.action === 'classes') return [200, { classes: [room] }];
    if (body.action === 'consent-list')
      return [
        200,
        { classroom: room, schoolYear: 2026, rows: body.classId === room.id ? rows : [] },
      ];
    if (body.action === 'consent-save') return [200, { ok: true, saved: body.entries.length }];
    return [400, { code: 'INVALID_REQUEST' }];
  });
  const c = createStaffAdminController({
    getToken: async () => 'synthetic',
    onChange() {},
    onDenied() {
      throw Error('unexpected denial');
    },
    send,
  });
  c.ensure('consents');
  await flush();
  assert.deepEqual(c.state.classes, [room]);
  c.change({ dataset: { staffField: 'consent-class' }, value: room.id });
  await flush();
  assert.equal(c.state.consents.rows.length, 45);
  const html = renderPaperConsents(c.state);
  assert.doesNotMatch(html, /<b>가상/);
  assert.match(html, /O&#39;학생/);
  await c.click({ dataset: { staffAction: 'consent-save' } });
  assert.match(c.state.consents.error, /바뀐 동의서가 없어요/);
  c.change({ dataset: { staffField: 'consent-date' }, value: '2026-12-18' });
  c.click({ dataset: { staffAction: 'consent-column', item: 'homeroomRead' } });
  // A first form this year is saved even when every item is "no".
  c.click({ dataset: { staffAction: 'consent-row', uid: 's2' } });
  c.click({ dataset: { staffAction: 'consent-row', uid: 's2' } });
  await c.click({ dataset: { staffAction: 'consent-save' } });
  const saves = calls.filter(call => call.body.action === 'consent-save').map(call => call.body);
  assert.deepEqual(
    saves.map(body => body.entries.length),
    [40, 4],
  );
  const entries = saves.flatMap(body => body.entries);
  assert.equal(
    entries.some(entry => entry.uid === 's0'),
    false,
  );
  assert.ok(entries.every(entry => entry.receivedOn === '2026-12-18'));
  assert.deepEqual(Object.keys(entries[0].items).sort(), [...PAPER_KEYS].sort());
  assert.ok(entries.find(entry => entry.uid === 's1').items.homeroomRead);
  assert.ok(
    PAPER_KEYS.every(key => entries.find(entry => entry.uid === 's2').items[key] === false),
  );
  assert.match(c.state.consents.message, /44명의 동의서를 저장했어요/);
  // Pending students (not yet approved) can be registered too.
  c.change({ dataset: { staffField: 'consent-class' }, value: PENDING_GROUP });
  await flush();
  assert.equal(calls.at(-1).body.classId, PENDING_GROUP);
});

test('the history page shows who did what without any record content', async () => {
  const { send } = fakeServer(async body => [
    200,
    {
      rows: [
        {
          id: 'h1',
          type: 'access',
          at: Date.UTC(2026, 11, 20, 3),
          actorUid: 't1',
          actorName: '<script>bad()</script>',
          targetUid: 's1',
          targetName: '가상 학생',
          duty: 'homeroom',
          action: 'homeroom-student',
          classId: room.id,
          count: 3,
        },
      ],
      type: body.type,
    },
  ]);
  const c = createStaffAdminController({
    getToken: async () => 'synthetic',
    onChange() {},
    onDenied() {},
    send,
  });
  c.ensure('history');
  await flush();
  const html = renderStaffHistory(c.state);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /가상 학생/);
});

test('teacher duty screens read the duties first, never ask outside the duty and drop late answers', async () => {
  const duties = {
    homeroom: [room],
    subjects: [{ subject: '전기&전자', classes: [other] }],
    counselor: false,
    tempAdmin: null,
  };
  let hold = null;
  const { calls, send } = fakeServer(async body => {
    if (hold) await hold;
    if (body.action === 'mine') return [200, { duties }];
    if (body.action === 'homeroom-class')
      return [
        200,
        {
          classroom: room,
          students: [
            {
              uid: 's1',
              name: '<img src=x onerror=bad>',
              label: '2학년 3반 1번',
              consent: true,
              recentCount: 2,
            },
            {
              uid: 's2',
              name: '가상 학생',
              label: '2학년 3반 2번',
              consent: false,
              recentCount: null,
            },
          ],
        },
      ];
    if (body.action === 'homeroom-student')
      return [
        200,
        { student: { uid: 's1', name: '가상' }, month: body.month, records: [], reflections: [] },
      ];
    if (body.action === 'subject-mood')
      return [
        200,
        {
          classroom: other,
          days: body.days,
          range: { from: '2026-12-14', to: '2026-12-20' },
          total: 2,
          included: 1,
          distribution: [
            { emotion: '<b>직접</b>', count: 1, students: 1 },
            { emotion: '속상해요', count: 1, students: 1 },
            { emotion: '편안해요', count: 2, students: 1 },
          ],
          students: [],
        },
      ];
    return [403, { code: 'NOT_ALLOWED' }];
  });
  const now = () => Date.UTC(2026, 11, 20, 3);
  const c = createStaffAccessController({
    getToken: async () => 'synthetic',
    onChange() {},
    send,
    now,
  });
  c.ensure('homeroom');
  await flush();
  assert.deepEqual(
    dutyNav(c.state.duties).map(([path]) => path),
    ['homeroom', 'mood'],
  );
  c.ensure('homeroom');
  await flush();
  // 우리 반 기록 reads the class list and its overview (우리 반 한눈에) for the same class only.
  assert.deepEqual(
    calls.slice(-2).map(call => call.body),
    [
      { action: 'homeroom-class', classId: room.id },
      { action: 'homeroom-summary', classId: room.id, period: 'week', anchor: '2026-12-20' },
    ],
  );
  const html = renderDutyPage('homeroom', c.state);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /data-duty-action="student"[^>]*data-uid="s1"/);
  assert.doesNotMatch(html, /data-duty-action="student"[^>]*data-uid="s2"/);
  const before = calls.length;
  assert.equal(
    c.change({ dataset: { dutyField: 'class', page: 'homeroom' }, value: other.id }),
    true,
  );
  assert.equal(calls.length, before);
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  await flush();
  assert.deepEqual(calls.at(-1).body, {
    action: 'homeroom-student',
    classId: room.id,
    uid: 's1',
    month: '2026-12',
  });
  // The student's month view cannot move past the current month.
  const opened = calls.length;
  c.click({ dataset: { dutyAction: 'month', page: 'homeroom', step: '1' } });
  assert.equal(calls.length, opened);
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  c.ensure('mood');
  await flush();
  assert.deepEqual(calls.at(-1).body, { action: 'subject-mood', classId: other.id, days: 7 });
  const mood = renderDutyPage('mood', c.state);
  // 감정 카드 12개: horizontal bars in card order with each name, count and share as text, and
  // what the share is out of (every emotion chosen: 4). No pie chart any more.
  assert.doesNotMatch(mood, /mood-pie|<svg class="mood/);
  assert.deepEqual(
    [...mood.matchAll(/class="mood-legend-label">([^<]+)</g)].map(match => match[1]),
    ['편안해요', '속상해요', '직접 쓴 감정'],
  );
  assert.deepEqual(
    [...mood.matchAll(/class="mood-legend-value">([^<]+)</g)].map(match => match[1]),
    ['2번 · 50%', '1번 · 25%', '1번 · 25%'],
  );
  assert.equal((mood.match(/class="mood-share-fill"/g) || []).length, 3);
  assert.match(mood, /고른 감정 4번 전체를 기준으로/);
  assert.doesNotMatch(mood, /<b>직접/);
  assert.match(mood, /전기&amp;전자/);
  c.click({ dataset: { dutyAction: 'days', days: '30' } });
  await flush();
  assert.deepEqual(calls.at(-1).body, { action: 'subject-mood', classId: other.id, days: 30 });
  // An answer that arrives after the session ended is dropped.
  const late = Promise.withResolvers();
  hold = late.promise;
  c.click({ dataset: { dutyAction: 'reload', page: 'homeroom' } });
  c.reset();
  hold = null;
  late.resolve();
  await flush();
  assert.equal(c.state.loaded, false);
  assert.equal(c.state.duties, null);
});

test('the class mood keeps one fixed colour per emotion card and groups written words', () => {
  const slices = moodSlices([
    { emotion: '속상해요', count: 3, students: 2 },
    { emotion: '오늘은 그냥', count: 1, students: 1 },
    { emotion: '편안해요', count: 1, students: 1 },
    { emotion: '피곤', count: 2, students: 1 },
  ]);
  assert.deepEqual(
    slices.map(item => [item.label, item.count]),
    [
      ['편안해요', 1],
      ['속상해요', 3],
      ['직접 쓴 감정', 3],
    ],
  );
  const again = moodSlices([{ emotion: '속상해요', count: 9, students: 9 }]);
  assert.equal(again[0].color, slices[1].color);
  assert.equal(kstDateKey(Date.UTC(2026, 11, 19, 15)), '2026-12-20');
});

test('the result of each administrator step is focused where it was asked for', () => {
  const focused = [];
  const element = id => ({
    focus: () => focused.push(id),
    scrollIntoView: () => focused.push('scroll'),
  });
  const saved = globalThis.document;
  globalThis.document = {
    querySelector: selector => (selector === '#staff-apply' ? element('apply') : null),
  };
  try {
    focusStaffResult('preview');
    focusStaffResult('applied');
    focusStaffResult('unknown');
  } finally {
    globalThis.document = saved;
  }
  assert.deepEqual(focused, ['apply', 'scroll']);
  focusStaffResult('preview');
});
