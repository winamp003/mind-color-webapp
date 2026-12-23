import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASS_CHECK_STATUSES,
  bindClassManagement,
  createClassManagementController,
  schoolClassCheck,
  schoolClassCreateChange,
} from '../src/class-management.js';
import { renderClassManagement } from '../src/views/class-management.js';
import { allSchoolClasses, schoolClassByCode } from '../src/school-classes.js';
import {
  ClassManagementError,
  createClassManagementHandler,
  validateClassChange,
} from '../server/class-management-core.mjs';

// 가입 개편 v2, 1단계: 학급 확인 on the administrator 학급 page. Synthetic classes only.
const now = Date.UTC(2026, 11, 23, 3); // 2026학년도
const nextYear = Date.UTC(2027, 3, 1, 3); // 2027학년도: no class table yet
const tick = () => new Promise(resolve => setImmediate(resolve));
// Waits for the reloads that follow a change (class list, history, every check page).
async function settle(controller) {
  for (let i = 0; i < 200; i++) {
    await tick();
    const s = controller.state;
    if (!s.checkLoading && !s.listLoading && !s.historyLoading && !s.detailLoading) return;
  }
  throw Error('reloads did not finish');
}
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const klass = (id, overrides = {}) => ({
  id,
  name: '가상 ' + id,
  year: 2026,
  grade: 10,
  section: '01',
  status: 'active',
  version: 1,
  studentCount: 0,
  teacherCount: 0,
  ...overrides,
});
// 1-01 connected, 1-02 connected through "2반", 1-03 year-less, 1-04 two of this year, 1-05 this
// year plus a year-less one, 1-06 closed only, 1-07 last year's class, 1-08 a legacy grade 1.
const sample = [
  klass('c01', { section: '01' }),
  klass('c02', { section: '2반' }),
  klass('c03', { section: '3', year: null }),
  klass('c04a', { section: '04' }),
  klass('c04b', { section: '4' }),
  klass('c05a', { section: '05' }),
  klass('c05b', { section: '5', year: null }),
  klass('c06', { section: '06', status: 'inactive' }),
  klass('c07', { section: '07', year: 2025 }),
  klass('c08', { section: '08', grade: 1 }),
];

// A fake class store behind the real request handler (input validation, review and request ID
// formats, reasons). It mirrors the server rule: one class per year, grade and normalized section.
function server({ classes = [], fail = () => null } = {}) {
  const store = new Map(classes.map(item => [item.id, { ...item }])),
    sent = [],
    operations = new Map();
  const normalized = value => String(value).normalize('NFC').trim().toLowerCase();
  const duplicate = change =>
    [...store.values()].some(
      row =>
        row.year === change.year &&
        row.grade === change.grade &&
        normalized(row.section) === normalized(change.section),
    );
  const handler = createClassManagementHandler({
    authorize: async token => {
      if (token !== 'synthetic-token') throw new ClassManagementError(403, 'ADMIN_REQUIRED');
      return { uid: 'synthetic-admin', role: 'admin' };
    },
    async list(body) {
      const rows = [...store.values()],
        page = body.page || 1;
      return {
        classes: rows.slice((page - 1) * 20, page * 20),
        total: rows.length,
        page,
        pageCount: Math.max(1, Math.ceil(rows.length / 20)),
      };
    },
    async preview(body) {
      if (body.change.kind !== 'create') throw new ClassManagementError(400, 'INVALID_REQUEST');
      if (duplicate(body.change)) throw new ClassManagementError(409, 'DUPLICATE_CLASS');
      return { review: 'e'.repeat(64), before: null, after: body.change };
    },
    async apply(body) {
      if (operations.has(body.requestId)) return { operation: operations.get(body.requestId) };
      if (duplicate(body.change)) throw new ClassManagementError(409, 'DUPLICATE_CLASS');
      const id = 'class-' + store.size;
      store.set(id, { id, ...body.change, status: 'active', version: 1 });
      const operation = {
        id: body.requestId,
        status: 'completed',
        actorUid: 'synthetic-admin',
        classId: id,
        type: 'create',
        reason: body.reason,
        before: null,
        after: body.change,
        createdAt: '2026-12-23T03:00:00.000Z',
      };
      operations.set(body.requestId, operation);
      return { operation };
    },
    async history() {
      return { operations: [] };
    },
    async detail(body) {
      return { classroom: store.get(body.classId), members: [] };
    },
  });
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    const override = await fail(body, sent);
    if (override) return override;
    return handler(
      new Request('https://example.test' + url, {
        method: 'POST',
        headers: { ...options.headers, Origin: 'https://example.test' },
        body: options.body,
      }),
    );
  };
  return { store, sent, fetchImpl };
}
function controllerFor(backend, at = now) {
  let next = 0;
  const applied = [];
  const controller = createClassManagementController({
    getToken: async () => 'synthetic-token',
    fetchImpl: backend.fetchImpl,
    makeRequestId: () => uuid(++next),
    now: () => at,
    onApplied: value => applied.push(value),
  });
  return { controller, applied };
}
const writes = sent => sent.filter(body => ['preview', 'apply'].includes(body.action));

test('each class of the 2026 table gets one status from the classes on the server', () => {
  const check = schoolClassCheck(sample, 2026);
  assert.equal(check.table, true);
  assert.equal(check.rows.length, 40);
  const status = Object.fromEntries(check.rows.map(row => [row.key, row.status]));
  assert.deepEqual(
    ['1-01', '1-02', '1-03', '1-04', '1-05', '1-06', '1-07', '1-08'].map(key => status[key]),
    [
      'connected',
      'connected',
      'year-check',
      'duplicate',
      'duplicate',
      'inactive',
      'missing',
      'missing',
    ],
  );
  assert.deepEqual(check.counts, {
    connected: 2,
    'year-check': 1,
    duplicate: 2,
    inactive: 1,
    missing: 34,
  });
  assert.equal(check.review, 4);
  assert.deepEqual(CLASS_CHECK_STATUSES, Object.keys(check.counts));
  const rows = Object.fromEntries(check.rows.map(row => [row.key, row]));
  assert.deepEqual(
    rows['1-04'].classes.map(item => item.id),
    ['c04a', 'c04b'],
  );
  assert.deepEqual(
    rows['1-05'].classes.map(item => item.id),
    ['c05a', 'c05b'],
  );
  assert.deepEqual(
    rows['1-03'].classes.map(item => item.id),
    ['c03'],
  );
  assert.deepEqual(
    rows['1-06'].classes.map(item => item.id),
    ['c06'],
  );
  // Grouped 1·2·3학년 in table order.
  assert.deepEqual(
    check.rows.map(row => row.key),
    allSchoolClasses(2026).map(entry => entry.grade + '-' + entry.codeText),
  );
  // A closed class with a section written as a bare number still reads as that row, closed.
  assert.equal(
    schoolClassCheck([klass('a', { section: '9', status: 'inactive' })], 2026).rows[8].status,
    'inactive',
  );
});

test('a school year without a class table has no rows and offers nothing to create', async () => {
  assert.deepEqual(schoolClassCheck(sample, 2027), {
    year: 2027,
    table: false,
    rows: [],
    counts: { connected: 0, 'year-check': 0, duplicate: 0, inactive: 0, missing: 0 },
    review: 0,
  });
  const backend = server({ classes: sample }),
    { controller } = controllerFor(backend, nextYear);
  let view = renderClassManagement(controller.state);
  assert.match(view, /2027학년도 학급 확인/);
  assert.match(view, /이번 학년도 학급표가 없어요\. 학급표를 먼저 추가해야 해요\./);
  assert.doesNotMatch(view, /class-check-load|class-check-plan|class-check-create/);
  assert.equal(await controller.loadCheck(), true);
  assert.equal(controller.planCreate('all'), false);
  view = renderClassManagement(controller.state);
  assert.doesNotMatch(view, /class-check-plan|없는 학급 모두 만들기/);
  assert.equal(backend.sent.length, 0);
});

test('create values follow the table: name with the grade, high school grade, two-digit code', () => {
  assert.deepEqual(schoolClassCreateChange(schoolClassByCode(2026, 1, 8)), {
    kind: 'create',
    name: '1학년 신재생에너지과 1반',
    year: 2026,
    grade: 10,
    section: '08',
  });
  assert.deepEqual(schoolClassCreateChange(schoolClassByCode(2026, 3, 13)), {
    kind: 'create',
    name: '3학년 신소재세라믹과 1반',
    year: 2026,
    grade: 12,
    section: '13',
  });
  for (const entry of allSchoolClasses(2026)) {
    const change = schoolClassCreateChange(entry);
    // The server accepts every value unchanged.
    assert.deepEqual(validateClassChange(change), change);
    // Once created, the row reads as connected.
    const row = schoolClassCheck([{ id: 'made', ...change, status: 'active' }], 2026).rows.find(
      item => item.entry === entry,
    );
    assert.equal(row.status, 'connected');
  }
});

test('the check reads every class page and shows the statuses with escaped names', async () => {
  const many = [
    ...sample,
    ...Array.from({ length: 15 }, (_, i) =>
      klass('old-' + i, { year: 2024, section: String(i + 1) }),
    ),
    klass('named', { grade: 11, section: '03', name: '<img src=x onerror=alert(1)>' }),
  ];
  const backend = server({ classes: many }),
    { controller } = controllerFor(backend);
  assert.equal(await controller.loadCheck(), true);
  assert.deepEqual(backend.sent, [
    { action: 'list', query: '', page: 1 },
    { action: 'list', query: '', page: 2 },
  ]);
  assert.equal(controller.state.checkClasses.length, many.length);
  const view = renderClassManagement(controller.state);
  assert.match(view, /2026학년도 학급 확인/);
  assert.match(view, /연결됨 3 · 없음 33 · 확인 필요 4/);
  assert.match(view, /없는 학급 모두 만들기 \(33개\)/);
  assert.match(view, /id="class-check-create-1-07"/);
  assert.doesNotMatch(view, /id="class-check-create-1-01"/);
  assert.doesNotMatch(view, /id="class-check-create-1-03"/);
  assert.doesNotMatch(view, /id="class-check-create-1-06"/);
  assert.match(view, /연도 확인 필요/);
  assert.match(view, /중복/);
  assert.match(view, /운영 종료/);
  assert.doesNotMatch(view, /<img src=x/);
  assert.match(view, /&lt;img src=x onerror=alert\(1\)&gt;/);
  // Listed classes open through the existing class detail, never an edit here.
  assert.match(view, /data-action="class-select" data-class-id="c03"/);
  assert.equal(writes(backend.sent).length, 0);
});

test('missing classes are created one by one after confirmation, then the lists reload', async () => {
  const backend = server({ classes: sample }),
    { controller, applied } = controllerFor(backend);
  await controller.loadCheck();
  const listed = backend.sent.length;
  // Nothing is sent before the explicit confirmation.
  assert.equal(controller.planCreate('1-07'), true);
  assert.equal(controller.state.checkOrigin, '1-07');
  assert.deepEqual(
    controller.state.checkPlan.items.map(item => item.change),
    [{ kind: 'create', name: '1학년 전자과 1반', year: 2026, grade: 10, section: '07' }],
  );
  controller.cancelCreatePlan();
  assert.equal(controller.state.checkPlan, null);
  assert.equal(writes(backend.sent).length, 0);
  assert.equal(controller.planCreate('all'), true);
  assert.equal(controller.state.checkPlan.items.length, 34);
  const view = renderClassManagement(controller.state);
  assert.match(view, /학급 34개를 만들까요\?/);
  assert.match(view, /1학년 08 신재생에너지과 1반 → 학급명 ‘1학년 신재생에너지과 1반’/);
  const running = controller.createPlanned();
  assert.equal(controller.state.checkCreating, true);
  assert.equal(controller.planCreate('all'), false);
  assert.match(renderClassManagement(controller.state), /1\/34 만드는 중 · 1학년 07 전자과 1반/);
  assert.equal(await running, true);
  await settle(controller);
  const calls = writes(backend.sent.slice(listed));
  assert.equal(calls.length, 68);
  calls.forEach((body, index) => {
    assert.equal(body.action, index % 2 ? 'apply' : 'preview');
    assert.equal(body.reason, 'class-setup');
    assert.equal(body.change.kind, 'create');
    assert.equal(Object.hasOwn(body.change, 'classId'), false);
    if (body.action === 'apply') {
      assert.deepEqual(body.change, calls[index - 1].change);
      assert.equal(body.review, 'e'.repeat(64));
      assert.equal(body.requestId, uuid((index + 1) / 2));
    }
  });
  assert.equal(controller.state.checkResults.length, 34);
  assert.ok(controller.state.checkResults.every(item => item.outcome === 'created'));
  assert.equal(controller.state.checkNotice, '만든 학급 34개');
  assert.equal(applied.length, 1);
  // The class list, the history and the check are read again; existing classes stay as they were.
  const after = backend.sent.slice(listed + 68).map(body => body.action);
  assert.ok(after.includes('list') && after.includes('history'));
  assert.equal(backend.store.size, sample.length + 34);
  for (const item of sample) assert.deepEqual(backend.store.get(item.id), item);
  assert.equal(schoolClassCheck(controller.state.checkClasses, 2026).counts.missing, 0);
  assert.equal(controller.state.uncertain, false);
});

test('a refusal about one class is skipped and reported; the next classes are still created', async () => {
  const backend = server({
    classes: sample,
    // Another administrator made 1학년 09 between the check and the preview.
    fail: body =>
      body.action === 'preview' && body.change.section === '09'
        ? Response.json({ code: 'DUPLICATE_CLASS' }, { status: 409 })
        : null,
  });
  const { controller } = controllerFor(backend);
  await controller.loadCheck();
  controller.planCreate('all');
  controller.state.checkPlan.items.splice(4);
  assert.equal(await controller.createPlanned(), true);
  assert.deepEqual(
    controller.state.checkResults.map(item => [item.label, item.outcome]),
    [
      ['1학년 07 전자과 1반', 'created'],
      ['1학년 08 신재생에너지과 1반', 'created'],
      ['1학년 09 토목건축과 1반', 'skipped'],
      ['1학년 10 토목건축과 2반', 'created'],
    ],
  );
  assert.match(controller.state.checkResults[2].message, /이미 있습니다/);
  assert.equal(controller.state.checkNotice, '만든 학급 3개 · 건너뛴 학급 1개');
  assert.equal(writes(backend.sent).filter(body => body.action === 'apply').length, 3);
  // A stored rejection of the same kind is skipped as well.
  const rejected = server({
    classes: sample,
    fail: body =>
      body.action === 'apply' && body.change.section === '07'
        ? Response.json({
            operation: {
              id: body.requestId,
              status: 'rejected',
              code: 'DUPLICATE_CLASS',
              actorUid: 'synthetic-admin',
              classId: 'class-x',
              type: 'create',
              reason: 'class-setup',
              createdAt: '2026-12-23T03:00:00.000Z',
            },
          })
        : null,
  });
  const second = controllerFor(rejected).controller;
  await second.loadCheck();
  second.planCreate('all');
  second.state.checkPlan.items.splice(2);
  assert.equal(await second.createPlanned(), true);
  assert.deepEqual(
    second.state.checkResults.map(item => item.outcome),
    ['skipped', 'created'],
  );
});

test('an unknown outcome stops the rest unsent and keeps the request for the same-request check', async () => {
  let down = true;
  const backend = server({
    classes: sample,
    fail: body =>
      down && body.action === 'apply' && body.change.section === '09'
        ? Response.json({ code: 'CLASS_MANAGEMENT_UNAVAILABLE' }, { status: 503 })
        : null,
  });
  const { controller } = controllerFor(backend);
  await controller.loadCheck();
  controller.planCreate('all');
  assert.equal(await controller.createPlanned(), false);
  const outcomes = controller.state.checkResults.map(item => item.outcome);
  assert.deepEqual(outcomes.slice(0, 4), ['created', 'created', 'stopped', 'unsent']);
  assert.equal(outcomes.filter(item => item === 'unsent').length, 31);
  assert.equal(controller.state.uncertain, true);
  assert.match(
    controller.state.checkNotice,
    /^중간에 멈췄어요\. 만든 학급 2개 · 보내지 않은 학급 31개$/,
  );
  // No preview or apply after the unknown one.
  const sent = writes(backend.sent);
  assert.deepEqual(sent.at(-1), {
    action: 'apply',
    change: { kind: 'create', name: '1학년 토목건축과 1반', year: 2026, grade: 10, section: '09' },
    reason: 'class-setup',
    review: 'e'.repeat(64),
    requestId: uuid(3),
  });
  // Every other change is held until the outcome is known.
  assert.equal(controller.planCreate('all'), false);
  controller.startCreate();
  assert.equal(controller.state.editor, null);
  let view = renderClassManagement(controller.state);
  assert.match(view, /id="class-check-result"[^>]*role="alert"/);
  assert.match(view, /id="class-check-retry"[^>]*data-action="class-retry"/);
  // The same request is sent again, not a new class.
  down = false;
  assert.equal(await controller.retry(), true);
  await settle(controller);
  assert.equal(writes(backend.sent).filter(body => body.requestId === uuid(3)).length, 2);
  assert.equal(controller.state.uncertain, false);
  assert.equal(
    schoolClassCheck(controller.state.checkClasses, 2026).rows.find(row => row.key === '1-09')
      .status,
    'connected',
  );
  view = renderClassManagement(controller.state);
  assert.doesNotMatch(view, /id="class-check-retry"/);
});

test('a network error, a processing operation or a repeating refusal also stops the rest', async () => {
  const cases = [
    [body => (body.action === 'preview' && body.change.section === '08' ? 'throw' : null), false],
    [
      body =>
        body.action === 'apply' && body.change.section === '08'
          ? Response.json({
              operation: {
                id: body.requestId,
                status: 'processing',
                actorUid: 'synthetic-admin',
                classId: 'class-x',
                type: 'create',
                reason: 'class-setup',
                createdAt: '2026-12-23T03:00:00.000Z',
              },
            })
          : null,
      true,
    ],
    [
      body =>
        body.action === 'apply' && body.change.section === '08'
          ? Response.json({ code: 'ACCOUNT_CHANGE_BUSY' }, { status: 409 })
          : null,
      false,
    ],
    [body => (body.action === 'apply' && body.change.section === '08' ? 'throw' : null), true],
  ];
  for (const [rule, uncertain] of cases) {
    const backend = server({
      classes: sample,
      fail: body => {
        const result = rule(body);
        if (result === 'throw') throw new TypeError('synthetic network failure');
        return result;
      },
    });
    const { controller } = controllerFor(backend);
    await controller.loadCheck();
    controller.planCreate('all');
    assert.equal(await controller.createPlanned(), false);
    assert.deepEqual(
      controller.state.checkResults.slice(0, 3).map(item => item.outcome),
      ['created', 'stopped', 'unsent'],
    );
    assert.equal(controller.state.uncertain, uncertain);
    const last = writes(backend.sent).at(-1);
    assert.equal(last.change.section, '08');
  }
});

test('existing classes are never changed: only missing rows can be planned', async () => {
  const backend = server({ classes: sample }),
    { controller } = controllerFor(backend);
  await controller.loadCheck();
  for (const key of ['1-01', '1-02', '1-03', '1-04', '1-05', '1-06'])
    assert.equal(controller.planCreate(key), false, key);
  assert.equal(controller.state.checkPlan, null);
  controller.planCreate('all');
  const planned = controller.state.checkPlan.items.map(item => item.key);
  for (const key of ['1-01', '1-02', '1-03', '1-04', '1-05', '1-06'])
    assert.equal(planned.includes(key), false, key);
  // Last year's class and a legacy grade are left alone; a new class is planned beside them.
  assert.ok(planned.includes('1-07') && planned.includes('1-08'));
  controller.state.checkPlan.items.splice(2);
  await controller.createPlanned();
  await settle(controller);
  for (const item of sample) assert.deepEqual(backend.store.get(item.id), item);
  for (const body of writes(backend.sent)) assert.equal(body.change.kind, 'create');
});

test('the confirmation and the results appear next to the button that was pressed', async () => {
  const backend = server({ classes: sample }),
    { controller } = controllerFor(backend);
  await controller.loadCheck();
  controller.planCreate('2-05');
  let view = renderClassManagement(controller.state);
  const panel = view.indexOf('id="class-check-panel"');
  assert.ok(panel > view.indexOf('id="class-check-grade-2"'));
  assert.ok(panel < view.indexOf('id="class-check-grade-3"'));
  assert.match(view, /id="class-check-confirm"[^>]*data-action="class-check-create"/);
  controller.planCreate('all');
  view = renderClassManagement(controller.state);
  assert.ok(view.indexOf('id="class-check-panel"') > view.indexOf('id="class-check-create-all"'));
  assert.ok(view.indexOf('id="class-check-panel"') < view.indexOf('id="class-check-grade-1"'));
  // After all are made the bulk button is gone; the results stay in the same place.
  await controller.createPlanned();
  await settle(controller);
  view = renderClassManagement(controller.state);
  assert.doesNotMatch(view, /id="class-check-create-all"/);
  assert.ok(view.indexOf('id="class-check-result"') > view.indexOf('id="class-check-summary"'));
  assert.ok(view.indexOf('id="class-check-result"') < view.indexOf('id="class-check-grade-1"'));
  // Closing the check removes the tables; the DEV demo state shows no check at all.
  controller.closeCheck();
  view = renderClassManagement(controller.state);
  assert.doesNotMatch(view, /class-check-grade-1|class-check-result/);
  assert.match(view, /학급 확인하기/);
  assert.doesNotMatch(renderClassManagement({ classes: [] }), /class-check/);
});

test('the class check actions are bound in the class management binding and move the keyboard', async () => {
  const handlers = {},
    calls = [],
    focused = [];
  const body = { id: '' };
  const doc = { body, activeElement: body };
  const root = {
    addEventListener: (event, fn) => (handlers[event] = fn),
    removeEventListener() {},
    contains: () => true,
    querySelector: selector =>
      selector === '#class-check'
        ? { contains: () => false }
        : {
            focus() {
              focused.push(selector);
            },
            scrollIntoView() {},
          },
  };
  const controller = {
    state: { checkOrigin: '1-08', checkError: '' },
    loadCheck: async () => calls.push('load'),
    closeCheck: () => calls.push('close'),
    planCreate: key => (calls.push(['plan', key]), true),
    cancelCreatePlan: () => calls.push('cancel'),
    createPlanned: async () => calls.push('create'),
  };
  bindClassManagement(root, controller);
  const click = async (action, dataset = {}) => {
    handlers.click({
      target: { closest: () => ({ dataset: { action, ...dataset }, ownerDocument: doc }) },
      preventDefault() {},
    });
    await tick();
  };
  await click('class-check-load');
  await click('class-check-plan', { classCheck: '1-08' });
  await click('class-check-cancel');
  await click('class-check-create');
  await click('class-check-close');
  assert.deepEqual(calls, ['load', ['plan', '1-08'], 'cancel', 'create', 'close']);
  assert.deepEqual(focused, [
    '#class-check-confirm-title',
    '#class-check-create-1-08',
    '#class-check-progress',
    '#class-check-result',
    '#class-check-load',
  ]);
});
