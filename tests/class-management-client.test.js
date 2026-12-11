import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  createClassManagementController,
  bindClassManagement,
  bindClassManagementComposition,
} from '../src/class-management.js';
import {
  renderClassManagement,
  syncClassManagementDialog,
  syncClassManagementDraft,
} from '../src/views/class-management.js';

const id = '33333333-3333-4333-8333-333333333333';
const room = {
  id: 'class-one',
  name: '가상 학급',
  year: 2026,
  grade: 5,
  section: 'A',
  status: 'active',
  version: 3,
};
const student = (uid, overrides = {}) => ({
  uid,
  displayName: '가상 학생 ' + uid,
  email: uid + '@example.test',
  role: 'student',
  disabled: false,
  enrollments: [],
  ...overrides,
});
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(handler = () => null, hooks = {}) {
  const sent = [];
  const controller = createClassManagementController({
    getToken: async () => 'synthetic-token',
    makeRequestId: () => id,
    ...hooks,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      sent.push({ url, body, signal: options.signal });
      const result = await handler(body, options);
      if (result) return result;
      if (body.action === 'list')
        return Response.json({ classes: [room], total: 1, page: body.page || 1, pageCount: 1 });
      if (body.action === 'detail')
        return Response.json({
          classroom: { ...room, id: body.classId },
          members: [student('student-one')],
        });
      if (body.action === 'candidates')
        return Response.json({
          users: [student('student-one'), student('student-two')].map(user => ({
            ...user,
            role: body.role,
          })),
          classes: [room, { ...room, id: 'class-old', name: '이전 학급' }],
        });
      if (body.action === 'preview')
        return Response.json({
          review: 'c'.repeat(64),
          before: body.change.kind === 'create' ? null : room,
          after: body.change,
        });
      if (body.action === 'history') return Response.json({ operations: [] });
      return Response.json({
        operation: {
          id: body.requestId,
          status: 'completed',
          actorUid: 'synthetic-admin',
          classId: body.change.classId || room.id,
          type: body.change.kind,
          reason: body.reason,
          before: null,
          after: body.change,
          createdAt: '2026-12-04T00:00:00.000Z',
        },
      });
    },
  });
  return { controller, sent };
}
async function prepareCreate(controller) {
  controller.startCreate();
  controller.setEditor('name', '새 가상 학급');
  controller.setEditor('year', '2026');
  controller.setEditor('grade', '5');
  controller.setEditor('section', 'A');
  controller.setReason('class-setup');
  await controller.previewClass();
}

test('a restarted client recovers a stored operation through its ID without reconstructing or repeating a change', async () => {
  const { controller, sent } = fixture(body => {
    const operation = {
      id,
      actorUid: 'synthetic-admin',
      classId: room.id,
      type: 'update',
      reason: 'class-correction',
      createdAt: '2026-12-04T00:00:00Z',
    };
    if (body.action === 'history')
      return Response.json({ operations: [{ ...operation, status: 'processing' }] });
    if (body.action === 'recover')
      return Response.json({ operation: { ...operation, status: 'completed' } });
  });
  await controller.loadHistory();
  assert.match(renderClassManagement(controller.state), /class-recover/);
  assert.equal(await controller.recover(id), true);
  assert.deepEqual(sent.find(item => item.body.action === 'recover').body, {
    action: 'recover',
    operationId: id,
  });
  assert.equal(
    sent.some(item => item.body.action === 'apply'),
    false,
  );
});

test('class creation sends numeric year/grade and string section only after reason, preview and confirmation', async () => {
  const applied = [],
    { controller, sent } = fixture(() => null, { onApplied: value => applied.push(value) });
  controller.startCreate();
  assert.equal(await controller.previewClass(), false);
  assert.equal(sent.length, 0);
  assert.equal(await controller.apply(), false);
  await prepareCreate(controller);
  assert.equal(await controller.apply(), false);
  assert.equal(controller.openConfirmation(), true);
  assert.equal(await controller.apply(), true);
  await tick();
  const request = sent.find(item => item.body.action === 'apply');
  assert.match(request.url, /class-management$/);
  assert.deepEqual(request.body, {
    action: 'apply',
    change: { kind: 'create', name: '새 가상 학급', year: 2026, grade: 5, section: 'A' },
    reason: 'class-setup',
    review: 'c'.repeat(64),
    requestId: id,
  });
  assert.equal(applied.length, 1);
  assert.equal(controller.state.uncertain, false);
  assert.match(controller.state.notice, /서버에서 확인/);
});

test('class updates include the selected class version and clear previous preview after editing', async () => {
  const { controller, sent } = fixture();
  await controller.selectClass(room.id);
  controller.startEdit();
  controller.setEditor('name', '수정 학급');
  controller.setEditor('status', 'inactive');
  controller.setReason('term-ended');
  await controller.previewClass();
  const preview = sent.find(item => item.body.action === 'preview').body;
  assert.equal(preview.change.kind, 'update');
  assert.equal(preview.change.classId, room.id);
  assert.equal(preview.change.version, 3);
  assert.equal(preview.change.status, 'inactive');
  controller.setEditor('section', 'B');
  assert.equal(controller.state.preview, null);
  assert.equal(controller.openConfirmation(), false);
});

test('multi-student assignment includes selected candidates once and excludes disabled or unselected accounts', async () => {
  const { controller, sent } = fixture(body =>
    body.action === 'candidates'
      ? Response.json({
          users: [
            student('a'),
            student('b'),
            student('blocked', { disabled: true }),
            student('not-selected'),
          ],
          classes: [room],
        })
      : null,
  );
  await controller.selectClass(room.id);
  await controller.searchCandidates();
  controller.toggleCandidate('a', true);
  controller.toggleCandidate('b', true);
  controller.toggleCandidate('a', true);
  controller.toggleCandidate('blocked', true);
  controller.toggleCandidate('unknown', true);
  controller.setReason('class-setup');
  await controller.previewMembership();
  const change = sent.filter(item => item.body.action === 'preview').at(-1).body.change;
  assert.deepEqual(change, {
    kind: 'membership',
    classId: room.id,
    version: 3,
    role: 'student',
    uids: ['a', 'b'],
    mode: 'assign',
  });
  controller.setCandidateRole('teacher');
  assert.deepEqual(controller.state.selectedUids, []);
  assert.equal(controller.state.preview, null);
});

test('student transfer requires a distinct source and preserves selected immutable IDs in the preview', async () => {
  const { controller, sent } = fixture();
  await controller.selectClass(room.id);
  controller.setMembershipMode('move');
  await controller.searchCandidates();
  controller.toggleCandidate('student-two', true);
  controller.setReason('student-transfer');
  assert.equal(await controller.previewMembership(), false);
  controller.setFromClass(room.id);
  assert.equal(await controller.previewMembership(), false);
  controller.setFromClass('class-old');
  assert.equal(await controller.previewMembership(), true);
  assert.equal(
    sent.filter(item => item.body.action === 'preview').at(-1).body.change.fromClassId,
    'class-old',
  );
  controller.setMembershipMode('remove');
  assert.equal(controller.state.preview, null);
  assert.deepEqual(controller.state.selectedUids, []);
});

test('duplicate apply clicks are suppressed and uncertain transport retries retain the exact request', async () => {
  let resolveFetch,
    calls = 0;
  const { controller, sent } = fixture(body => {
    if (body.action === 'apply' && ++calls === 1)
      return new Promise((resolve, reject) => {
        resolveFetch = () => reject(Error('private transport error'));
      });
    return null;
  });
  await prepareCreate(controller);
  controller.openConfirmation();
  const first = controller.apply();
  assert.equal(await controller.apply(), false);
  await tick();
  resolveFetch();
  assert.equal(await first, false);
  assert.equal(controller.state.uncertain, true);
  assert.doesNotMatch(controller.state.error, /private/);
  controller.setEditor('name', '다른 이름');
  assert.equal(controller.state.editor.name, '새 가상 학급');
  assert.equal(await controller.retry(), true);
  await tick();
  const applies = sent.filter(item => item.body.action === 'apply');
  assert.equal(applies.length, 2);
  assert.deepEqual(applies[0].body, applies[1].body);
});

test('late detail and preview results cannot restore data after reset', async () => {
  for (const action of ['detail', 'preview']) {
    let finish, signal;
    const { controller } = fixture((body, options) =>
      body.action === action
        ? new Promise(resolve => {
            finish = resolve;
            signal = options.signal;
          })
        : null,
    );
    let request;
    if (action === 'detail') request = controller.selectClass(room.id);
    else {
      controller.startCreate();
      controller.setEditor('name', '가상 학급');
      controller.setEditor('year', '2026');
      controller.setEditor('grade', '5');
      controller.setEditor('section', '1');
      controller.setReason('class-setup');
      request = controller.previewClass();
    }
    await tick();
    controller.reset();
    assert.equal(signal.aborted, true);
    finish(
      Response.json(
        action === 'detail'
          ? { classroom: room, members: [] }
          : { review: 'c'.repeat(64), before: null, after: room },
      ),
    );
    await request;
    assert.equal(controller.state.classroom, null);
    assert.equal(controller.state.preview, null);
    assert.equal(controller.state.editor, null);
    assert.equal(controller.state.busy, false);
  }
});

test('a late old class selection cannot overwrite a more recent selected class', async () => {
  const pending = [],
    { controller } = fixture(body =>
      body.action === 'detail' ? new Promise(resolve => pending.push({ body, resolve })) : null,
    );
  const old = controller.selectClass('class-old');
  await tick();
  const current = controller.selectClass('class-current');
  await tick();
  pending[1].resolve(Response.json({ classroom: { ...room, id: 'class-current' }, members: [] }));
  await current;
  pending[0].resolve(Response.json({ classroom: { ...room, id: 'class-old' }, members: [] }));
  await old;
  assert.equal(controller.state.classroom.id, 'class-current');
});

test('access denial clears roster, candidates, history and previews while business errors remain safe', async () => {
  let deny = false;
  const denied = [],
    { controller } = fixture(
      body =>
        deny
          ? Response.json(
              { code: 'ADMIN_REQUIRED', message: 'private error detail' },
              { status: 403 },
            )
          : null,
      { onAccessDenied: code => denied.push(code) },
    );
  await controller.selectClass(room.id);
  await controller.searchCandidates();
  deny = true;
  await controller.loadHistory();
  assert.deepEqual(denied, ['ADMIN_REQUIRED']);
  assert.equal(controller.state.classroom, null);
  assert.deepEqual(controller.state.members, []);
  assert.deepEqual(controller.state.candidates, []);
  assert.deepEqual(controller.state.operations, []);
  assert.doesNotMatch(controller.state.error, /private/);
});

test('list search and filters remain request-only state without account or storage fields', async () => {
  const { controller, sent } = fixture();
  controller.setListQuery(' 가상 ');
  await controller.setFilter('section', 'A');
  await controller.setFilter('year', '2026');
  const request = sent.at(-1).body;
  assert.equal(request.action, 'list');
  assert.equal(request.query, '가상');
  assert.equal(request.year, 2026);
  assert.equal(request.section, 'A');
  assert.equal(request.page, 1);
  assert.equal('role' in request, false);
  assert.equal('uid' in request, false);
});

test('class views escape metadata and provide a modal confirmation without immediate writes', () => {
  const html = renderClassManagement({
    classes: [{ ...room, name: '<script>class</script>' }],
    filters: { year: '', grade: '', section: '', status: 'all' },
    selectedUids: [],
    reason: 'class-setup',
    preview: { before: null, after: { name: '<img src=x>', uids: ['<uid>'] } },
    confirming: true,
    operations: [
      {
        id: 'op',
        actorUid: '<actor>',
        classId: '<class>',
        type: 'create',
        reason: 'class-setup',
        status: 'completed',
        createdAt: '2026-12-04T00:00:00.000Z',
      },
    ],
    historyLoaded: true,
  });
  assert.doesNotMatch(html, /<script>|<img src=x>/);
  assert.match(html, /&lt;script&gt;class/);
  assert.match(html, /&lt;uid&gt;/);
  assert.match(html, /&lt;actor&gt;/);
  assert.match(html, /<dialog id="class-change-confirm-dialog"/);
  assert.match(html, /data-action="class-apply"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('native class dialog uses showModal and Escape invokes cancellation once', () => {
  const original = globalThis.document;
  let cancel,
    shown = 0,
    cancelled = 0;
  const dialog = {
    open: false,
    addEventListener: (name, handler) => {
      cancel = handler;
    },
    showModal() {
      this.open = true;
      shown++;
    },
    close() {
      this.open = false;
    },
  };
  try {
    globalThis.document = { getElementById: () => dialog };
    syncClassManagementDialog({ confirming: true }, { onCancel: () => cancelled++ });
    assert.equal(shown, 1);
    cancel({ defaultPrevented: false, preventDefault() {} });
    assert.equal(cancelled, 1);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});

test('class event bindings attach once to a stable parent and detach all handlers', () => {
  const added = [],
    removed = [];
  const root = {
    addEventListener: (...args) => added.push(args),
    removeEventListener: (...args) => removed.push(args),
  };
  const unbind = bindClassManagement(root, {});
  assert.deepEqual(
    added.map(([name]) => name),
    ['input', 'change', 'click', 'submit', 'cancel'],
  );
  unbind();
  assert.equal(removed.length, added.length);
  for (let i = 0; i < added.length; i++) assert.deepEqual(removed[i], added[i]);
});

// Exercise the real render integration with the production feature flags independent.
test('administrator render opens class confirmation independently of account-management enablement', () => {
  // render() moved from src/main.js to src/app/render.js in stage 3e of the main.js split.
  const source = fs.readFileSync(new URL('../src/app/render.js', import.meta.url), 'utf8');
  // The block is marked with comments in render.js so that formatting cannot move the boundaries.
  const open = '// <admin-confirmation-sync>',
    close = '// </admin-confirmation-sync>';
  const start = source.indexOf(open),
    end = source.indexOf(close, start);
  assert.ok(start >= 0 && end > start && source.indexOf(open, start + 1) < 0);
  const block = source.slice(source.indexOf('\n', start) + 1, end);
  assert.match(block, /syncAccountManagementDialog/);
  assert.match(block, /syncClassManagementDialog/);
  for (const isAdmin of [false, true])
    for (const adminDirectoryDenied of [false, true])
      for (const accountEnabled of [false, true])
        for (const classEnabled of [false, true]) {
          const calls = [],
            cancelled = [];
          const controller = name => ({
            state: { confirming: true },
            cancelConfirmation: () => cancelled.push(name),
          });
          vm.runInNewContext(block, {
            isAdmin,
            // Since stage 2 of the main.js split the flag lives on the shared appState object.
            appState: { adminDirectoryDenied },
            accountManagementAvailable: () => accountEnabled,
            classManagementAvailable: () => classEnabled,
            accountManagement: controller('account'),
            classManagement: controller('class'),
            syncAccountManagementDialog: (_state, options) => {
              calls.push('account');
              options.onCancel();
            },
            syncClassManagementDialog: (_state, options) => {
              calls.push('class');
              options.onCancel();
            },
          });
          const expected =
            !isAdmin || adminDirectoryDenied
              ? []
              : [...(accountEnabled ? ['account'] : []), ...(classEnabled ? ['class'] : [])];
          assert.deepEqual(calls, expected);
          assert.deepEqual(cancelled, expected);
        }
});

test('new class form precedes search/list, defaults its reason and cancels without writes', () => {
  const { controller, sent } = fixture();
  controller.startCreate();
  assert.equal(controller.state.reason, 'class-setup');
  const html = renderClassManagement(controller.state);
  assert.ok(html.indexOf('id="class-editor-form"') > html.indexOf('id="class-create"'));
  assert.ok(html.indexOf('id="class-editor-form"') < html.indexOf('id="class-list-search-form"'));
  assert.match(html, /학급 등록 내용 확인/);
  controller.cancelEditor();
  assert.equal(controller.state.editor, null);
  assert.equal(sent.length, 0);
});

test('draft input invalidates a verified preview with an input-only notification', async () => {
  const changes = [],
    { controller } = fixture(() => null, { onChange: (_state, detail) => changes.push(detail) });
  await prepareCreate(controller);
  assert.ok(controller.state.preview);
  controller.setEditor('name', '신재생에너지 한글 학급');
  assert.deepEqual(changes.at(-1), { inputOnly: true });
  assert.equal(controller.state.preview, null);
  assert.equal(controller.openConfirmation(), false);
  assert.equal(await controller.apply(), false);
});

test('input-only view synchronization never detaches the form or input', () => {
  const original = globalThis.document,
    removed = [];
  const form = {},
    button = { disabled: true };
  const root = {
    querySelector: selector =>
      selector === '#class-editor-form'
        ? form
        : selector === '#class-editor-preview'
          ? button
          : { remove: () => removed.push(selector) },
  };
  try {
    globalThis.document = { getElementById: () => root };
    assert.equal(
      syncClassManagementDraft({ editor: { name: '한글' }, reason: 'class-setup' }),
      true,
    );
    assert.equal(button.disabled, false);
    assert.deepEqual(removed, [
      '#class-change-preview',
      '#class-change-error',
      '#class-change-notice',
    ]);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});

test('Korean composition defers unrelated renders and flushes after commit, but never delays access denial or locks', () => {
  const listeners = {},
    root = {
      addEventListener: (name, fn) => (listeners[name] = fn),
      removeEventListener: name => delete listeners[name],
      contains: target => target.isConnected,
    };
  let identity = 'synthetic-admin',
    allowed = true,
    flushed = 0;
  const scheduled = [];
  const guard = bindClassManagementComposition(root, {
    getIdentity: () => identity,
    canDefer: () => allowed,
    onEnd: () => flushed++,
    schedule: fn => scheduled.push(fn),
  });
  const target = { isConnected: true, matches: () => true, closest: () => true };
  listeners.compositionstart({ target });
  assert.equal(guard.deferRender(), true);
  assert.equal(flushed, 0);
  listeners.compositionend({ target });
  assert.equal(flushed, 0);
  scheduled.shift()();
  assert.equal(flushed, 1);
  assert.equal(guard.deferRender(), false);
  for (const revoke of [
    () => (identity = 'other-user'),
    () => (allowed = false),
    () => (target.isConnected = false),
  ]) {
    identity = 'synthetic-admin';
    allowed = true;
    target.isConnected = true;
    listeners.compositionstart({ target });
    revoke();
    assert.equal(guard.deferRender(), false);
  }
  guard.dispose();
  assert.deepEqual(Object.keys(listeners), []);
});

test('class details expose explicit teacher/student assignment actions and only one reason control during editing', async () => {
  const { controller } = fixture();
  await controller.selectClass(room.id);
  assert.match(
    renderClassManagement(controller.state),
    /data-action="class-assign-teacher"[^>]*>담당 교사 배정/,
  );
  controller.startEdit();
  const html = renderClassManagement(controller.state);
  assert.equal([...html.matchAll(/id="class-change-reason"/g)].length, 1);
});

test('assignment shortcuts reset a previous removal or move intent before choosing the role', () => {
  for (const role of ['teacher', 'student']) {
    const handlers = {},
      calls = [],
      state = { reason: '' };
    const root = {
      addEventListener: (event, fn) => (handlers[event] = fn),
      removeEventListener() {},
      contains: () => true,
      querySelector: () => ({ focus() {}, scrollIntoView() {} }),
    };
    const controller = {
      state,
      setMembershipMode: mode => calls.push(['mode', mode]),
      setCandidateRole: value => calls.push(['role', value]),
      setReason: value => {
        state.reason = value;
      },
      searchCandidates: () => calls.push(['search']),
    };
    bindClassManagement(root, controller);
    handlers.click({
      target: { closest: () => ({ dataset: { action: 'class-assign-' + role } }) },
      preventDefault() {},
    });
    assert.deepEqual(calls, [['mode', 'assign'], ['role', role], ['search']]);
  }
});
test('an empty class can be deleted only after a deletion reason, the exact name, server preview and confirmation', async () => {
  const { controller, sent } = fixture(body => {
    if (body.action === 'detail')
      return Response.json({ classroom: { ...room, id: body.classId }, members: [] });
    if (body.action === 'preview' && body.change.kind === 'delete')
      return Response.json({ review: 'd'.repeat(64), before: room, after: null });
    return null;
  });
  await controller.selectClass(room.id);
  controller.startDelete();
  assert.equal(controller.state.deleting, true);
  controller.setReason('term-ended');
  assert.equal(controller.state.reason, '');
  controller.setReason('duplicate-class');
  controller.setDeleteName('가상 학급 ');
  controller.setDeleteName('다른 학급');
  assert.equal(await controller.previewDelete(), false);
  assert.match(controller.state.error, /학급 이름/);
  assert.equal(
    sent.some(item => item.body.action === 'preview'),
    false,
  );
  controller.setDeleteName(' 가상 학급 ');
  assert.equal(await controller.previewDelete(), true);
  assert.deepEqual(sent.find(item => item.body.action === 'preview').body, {
    action: 'preview',
    change: { kind: 'delete', classId: room.id, version: 3, name: '가상 학급' },
    reason: 'duplicate-class',
  });
  const dialog = renderClassManagement({ ...controller.state, confirming: true });
  assert.match(dialog, /삭제하기/);
  assert.match(dialog, /되돌릴 수 없어요/);
  assert.match(dialog, /누가 언제 삭제했는지는 변경 이력에 남습니다/);
  assert.doesNotMatch(dialog, /새로 생성합니다/);
  assert.equal(controller.openConfirmation(), true);
  assert.equal(await controller.apply(), true);
  await tick();
  assert.deepEqual(sent.find(item => item.body.action === 'apply').body, {
    action: 'apply',
    change: { kind: 'delete', classId: room.id, version: 3, name: '가상 학급' },
    reason: 'duplicate-class',
    review: 'd'.repeat(64),
    requestId: id,
  });
  assert.equal(controller.state.classroom, null);
  assert.equal(controller.state.deleting, false);
  assert.match(controller.state.notice, /삭제/);
  const after = sent.slice(sent.findIndex(item => item.body.action === 'apply') + 1);
  assert.ok(after.some(item => item.body.action === 'list'));
  assert.ok(after.some(item => item.body.action === 'history' && !item.body.classId));
  assert.equal(
    after.some(item => item.body.action === 'detail'),
    false,
  );
});

test('a class with any member, including a past member, never opens deletion and offers closing instead', async () => {
  const { controller, sent } = fixture(body =>
    body.action === 'detail'
      ? Response.json({
          classroom: { ...room, id: body.classId },
          members: [{ ...student('past'), status: 'inactive' }],
        })
      : null,
  );
  await controller.selectClass(room.id);
  const html = renderClassManagement(controller.state);
  assert.match(html, /id="class-cleanup"/);
  assert.match(html, /id="class-delete-start"[^>]*disabled/);
  assert.match(html, /대신 운영 종료를 사용해/);
  controller.startDelete();
  assert.equal(controller.state.deleting, false);
  assert.equal(await controller.previewDelete(), false);
  assert.equal(
    sent.some(item => item.body.action === 'preview'),
    false,
  );
  controller.startClose();
  assert.equal(controller.state.editor.kind, 'update');
  assert.equal(controller.state.editor.status, 'inactive');
  assert.equal(controller.state.reason, 'term-ended');
});

test('server refusal of a non-empty class keeps the class and explains closing instead', async () => {
  const { controller } = fixture(body => {
    if (body.action === 'detail')
      return Response.json({ classroom: { ...room, id: body.classId }, members: [] });
    if (body.action === 'preview')
      return Response.json({ code: 'CLASS_NOT_EMPTY' }, { status: 409 });
    return null;
  });
  await controller.selectClass(room.id);
  controller.startDelete();
  controller.setReason('created-by-mistake');
  controller.setDeleteName('가상 학급');
  assert.equal(await controller.previewDelete(), false);
  assert.match(controller.state.error, /운영 종료/);
  assert.equal(controller.state.preview, null);
  assert.equal(controller.state.classroom.id, room.id);
});

// 2026-12-12: in production a preview, its error and the saved notice appeared off-screen
// (the confirm button below the fold, messages at the top of a long page), so assignments
// looked ignored. Results now sit next to the form that was used and are brought into sight once.
function fakeDocument(ids) {
  const nodes = Object.fromEntries(
    ids.map(name => [
      name,
      {
        id: name,
        isConnected: true,
        scrolls: [],
        focused: 0,
        scrollIntoView(options) {
          this.scrolls.push(options.block);
        },
        focus() {
          this.focused++;
        },
      },
    ]),
  );
  return { nodes, getElementById: name => nodes[name] || null };
}
function withDocument(document, run) {
  const original = globalThis.document;
  globalThis.document = document;
  try {
    return run();
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
}
async function prepareAssignment(controller, uid = 'student-two') {
  await controller.selectClass(room.id);
  await tick();
  controller.setReason('class-setup');
  await controller.searchCandidates();
  controller.toggleCandidate(uid, true);
}

test('an assignment preview appears after the assignment form and its confirm button is focused once', async () => {
  const { controller } = fixture();
  await prepareAssignment(controller);
  assert.equal(controller.state.reveal, 0);
  // A checked box keeps an id, so keyboard focus survives the re-render that follows a check.
  assert.match(
    renderClassManagement(controller.state),
    /<input id="class-candidate-student-two" type="checkbox" data-class-candidate="student-two" checked/,
  );
  assert.equal(await controller.previewMembership(), true);
  assert.equal(controller.state.reveal, 1);
  const html = renderClassManagement(controller.state);
  assert.ok(html.indexOf('id="class-membership"') < html.indexOf('id="class-change-preview"'));
  const document = fakeDocument(['class-change-preview', 'class-open-confirm']);
  withDocument(document, () => {
    syncClassManagementDialog(controller.state);
    syncClassManagementDialog(controller.state);
  });
  assert.equal(document.nodes['class-open-confirm'].focused, 1);
  assert.deepEqual(document.nodes['class-change-preview'].scrolls, ['nearest']);
  assert.deepEqual(document.nodes['class-open-confirm'].scrolls, ['nearest']);
});

test('a refused assignment shows its error next to the assignment form, not at the top of the page', async () => {
  const { controller } = fixture(body =>
    body.action === 'preview'
      ? Response.json({ code: 'STUDENT_ALREADY_ASSIGNED' }, { status: 409 })
      : null,
  );
  await prepareAssignment(controller);
  assert.equal(await controller.previewMembership(), false);
  assert.match(controller.state.error, /학급 이동/);
  const html = renderClassManagement(controller.state);
  assert.equal([...html.matchAll(/id="class-change-error"/g)].length, 1);
  assert.ok(html.indexOf('id="class-change-error"') > html.indexOf('id="class-membership"'));
  assert.ok(html.indexOf('id="class-change-error"') > html.indexOf('id="class-list-search-form"'));
  assert.match(html, /id="class-change-error" tabindex="-1"/);
  const document = fakeDocument(['class-change-error']);
  withDocument(document, () => syncClassManagementDialog(controller.state));
  assert.equal(document.nodes['class-change-error'].focused, 1);
  assert.deepEqual(document.nodes['class-change-error'].scrolls, ['center']);
});

test('the saved notice is brought into sight after the class reloads, next to the assignment form', async () => {
  const { controller } = fixture();
  await prepareAssignment(controller);
  await controller.previewMembership();
  withDocument(fakeDocument([]), () => syncClassManagementDialog(controller.state));
  assert.equal(controller.openConfirmation(), true);
  assert.equal(await controller.apply(), true);
  // The class detail is still reloading: nothing is moved yet.
  assert.equal(controller.state.detailLoading, true);
  const early = fakeDocument(['class-change-notice']);
  withDocument(early, () => syncClassManagementDialog(controller.state));
  assert.equal(early.nodes['class-change-notice'].focused, 0);
  await tick();
  await tick();
  assert.equal(controller.state.detailLoading, false);
  assert.equal(controller.state.classroom.id, room.id);
  assert.match(controller.state.notice, /배정 변경을 적용했습니다/);
  const html = renderClassManagement(controller.state);
  assert.ok(html.indexOf('id="class-change-notice"') > html.indexOf('id="class-membership"'));
  const late = fakeDocument(['class-change-notice']);
  withDocument(late, () => {
    syncClassManagementDialog(controller.state);
    syncClassManagementDialog(controller.state);
  });
  assert.equal(late.nodes['class-change-notice'].focused, 1);
  assert.deepEqual(late.nodes['class-change-notice'].scrolls, ['center']);
});

test('class form errors stay next to the class form and page-level errors stay at the top', async () => {
  const { controller } = fixture(body =>
    body.action === 'preview' ? Response.json({ code: 'DUPLICATE_CLASS' }, { status: 409 }) : null,
  );
  await prepareCreate(controller);
  let html = renderClassManagement(controller.state);
  assert.ok(html.indexOf('id="class-change-error"') > html.indexOf('id="class-editor-form"'));
  assert.ok(html.indexOf('id="class-change-error"') < html.indexOf('id="class-list-search-form"'));
  const { controller: other } = fixture();
  other.state.error = '가상 오류';
  html = renderClassManagement(other.state);
  assert.ok(html.indexOf('id="class-change-error"') < html.indexOf('id="class-list-search-form"'));
});

test('an empty candidate search says that only approved accounts can be assigned', async () => {
  const { controller } = fixture(body =>
    body.action === 'candidates' ? Response.json({ users: [], classes: [] }) : null,
  );
  await controller.selectClass(room.id);
  await tick();
  let html = renderClassManagement(controller.state);
  assert.match(html, /대상 계정을 조회한 뒤 선택해 주세요/);
  assert.match(html, /가입을 승인한 계정만 배정할 수 있어요/);
  await controller.searchCandidates();
  html = renderClassManagement(controller.state);
  assert.match(html, /조건에 맞는 승인된 학생 계정이 없어요/);
  assert.match(html, /학생으로 승인해 주세요/);
  controller.setCandidateRole('teacher');
  assert.match(renderClassManagement(controller.state), /대상 계정을 조회한 뒤 선택해 주세요/);
  await controller.searchCandidates();
  assert.match(renderClassManagement(controller.state), /교사로 승인해 주세요/);
});
