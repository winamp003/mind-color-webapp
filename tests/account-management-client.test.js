import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountManagementController } from '../src/account-management.js';
import {
  renderAccountManagement,
  syncAccountManagementDialog,
} from '../src/views/account-management.js';

const requestId = '11111111-1111-4111-8111-111111111111';
const target = {
  uid: 'synthetic-student',
  displayName: '가상 계정',
  email: 'student@example.test',
  role: 'student',
  disabled: false,
};
const previewData = {
  uid: target.uid,
  before: { role: 'student', disabled: false },
  after: { role: 'teacher', disabled: false },
  review: 'a'.repeat(64),
};
const operation = (overrides = {}) => ({
  id: requestId,
  actorUid: 'synthetic-admin',
  uid: target.uid,
  before: { role: 'student', disabled: false },
  after: { role: 'teacher', disabled: false },
  reason: 'staff-change',
  type: 'role',
  createdAt: '2026-12-04T00:00:00.000Z',
  status: 'completed',
  ...overrides,
});
const settle = () => new Promise(resolve => setImmediate(resolve));
function client(handler = () => null, hooks = {}) {
  const sent = [];
  const controller = createAccountManagementController({
    getToken: async () => 'synthetic-token',
    makeRequestId: () => requestId,
    ...hooks,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      sent.push({ url, body, signal: options.signal });
      const result = await handler(body, options);
      if (result) return result;
      if (body.action === 'preview') return Response.json(previewData);
      if (body.action === 'history') return Response.json({ operations: [], nextCursor: null });
      return Response.json({ operation: operation() });
    },
  });
  return { controller, sent };
}
async function prepare(controller) {
  controller.selectTarget(target);
  controller.setRole('teacher');
  controller.setReason('staff-change');
  await controller.preview();
}

test('account changes require a reason, server preview and a separate confirmation before apply', async () => {
  const applied = [],
    { controller, sent } = client(() => null, { onApplied: item => applied.push(item) });
  controller.selectTarget(target);
  controller.setRole('teacher');
  assert.equal(await controller.preview(), false);
  assert.equal(sent.length, 0);
  assert.equal(await controller.apply(), false);
  controller.setReason('staff-change');
  assert.equal(await controller.preview(), true);
  assert.equal(await controller.apply(), false);
  assert.equal(controller.openConfirmation(), true);
  controller.setRole('admin');
  assert.equal(controller.state.nextRole, 'teacher');
  assert.equal(await controller.apply(), true);
  await settle();
  const apply = sent.find(row => row.body.action === 'apply');
  assert.match(apply.url, /account-management$/);
  assert.deepEqual(apply.body, {
    action: 'apply',
    uid: target.uid,
    change: { role: 'teacher' },
    reason: 'staff-change',
    review: 'a'.repeat(64),
    requestId,
    confirmedUid: target.uid,
  });
  assert.equal(applied.length, 1);
  assert.equal(controller.state.operation.status, 'completed');
  assert.equal(controller.state.selected.role, 'teacher');
  assert.equal(controller.state.preview, null);
  assert.equal(controller.state.recoveryRequired, false);
});

test('changing a reason or proposed role invalidates the earlier review and cancel never applies', async () => {
  const { controller, sent } = client();
  await prepare(controller);
  controller.setReason('role-correction');
  assert.equal(controller.state.preview, null);
  assert.equal(await controller.apply(), false);
  controller.setReason('staff-change');
  await controller.preview();
  controller.openConfirmation();
  controller.cancelConfirmation();
  assert.equal(controller.state.confirming, false);
  assert.equal(await controller.apply(), false);
  assert.equal(sent.filter(row => row.body.action === 'apply').length, 0);
  controller.setRole('none');
  assert.equal(controller.state.nextRole, null);
  assert.equal(controller.state.preview, null);
});

test('disabled and role withdrawal previews use distinct minimal change objects', async () => {
  const { controller, sent } = client(body =>
    body.action === 'preview'
      ? Response.json({
          uid: target.uid,
          before: previewData.before,
          after: Object.hasOwn(body.change, 'role')
            ? { role: null, disabled: false }
            : { role: 'student', disabled: true },
          review: 'b'.repeat(64),
        })
      : null,
  );
  controller.selectTarget(target);
  controller.setChangeType('disabled');
  controller.setDisabled(true);
  controller.setReason('account-security');
  await controller.preview();
  assert.deepEqual(sent.at(-1).body.change, { disabled: true });
  assert.equal(controller.state.preview.after.disabled, true);
  controller.setChangeType('role');
  controller.setRole(null);
  await controller.preview();
  assert.deepEqual(sent.at(-1).body.change, { role: null });
  assert.equal(controller.state.preview.after.role, null);
});

test('lost apply responses preserve the request ID and permit no retry before a recover-not-found result', async () => {
  let calls = 0;
  const applied = [];
  const { controller, sent } = client(
    body => {
      if (body.action === 'apply' && ++calls === 1) throw Error('private transport detail');
      if (body.action === 'recover')
        return Response.json({ code: 'OPERATION_NOT_FOUND' }, { status: 404 });
      return null;
    },
    { onApplied: item => applied.push(item) },
  );
  await prepare(controller);
  controller.openConfirmation();
  assert.equal(await controller.apply(), false);
  assert.equal(controller.state.recoveryRequired, true);
  assert.equal(controller.state.requestId, requestId);
  assert.equal(await controller.retryApply(), false);
  assert.equal(calls, 1);
  assert.equal(controller.selectTarget({ ...target, uid: 'another-user' }), false);
  assert.doesNotMatch(controller.state.error, /private/);
  await controller.recover();
  assert.equal(controller.state.canRetry, true);
  assert.equal(calls, 1);
  assert.equal(await controller.retryApply(), true);
  await settle();
  assert.equal(calls, 2);
  assert.equal(applied.length, 1);
  assert.deepEqual(
    sent.filter(item => item.body.action === 'apply').map(item => item.body.requestId),
    [requestId, requestId],
  );
});

test('partial operations remain recoverable and do not claim completed until authoritative recovery succeeds', async () => {
  const applied = [],
    { controller } = client(
      body =>
        body.action === 'apply'
          ? Response.json({
              operation: operation({ status: 'needs-verification', code: 'AUTH_OUTCOME_UNKNOWN' }),
            })
          : null,
      { onApplied: item => applied.push(item) },
    );
  await prepare(controller);
  controller.openConfirmation();
  assert.equal(await controller.apply(), false);
  assert.equal(applied.length, 0);
  assert.equal(controller.state.recoveryRequired, true);
  assert.equal(await controller.recover(), true);
  await settle();
  assert.equal(applied.length, 1);
  assert.equal(controller.state.operation.status, 'completed');
  assert.equal(controller.state.recoveryRequired, false);
});

test('a persisted pending history entry can be recovered after a new client session without replaying apply', async () => {
  const applied = [],
    { controller, sent } = client(
      body =>
        body.action === 'history'
          ? Response.json({
              operations: [operation({ status: 'processing' })],
              nextCursor: 'older-page',
            })
          : null,
      { onApplied: item => applied.push(item) },
    );
  await controller.loadHistory();
  assert.equal(controller.state.selected, null);
  assert.equal(controller.state.history[0].status, 'processing');
  await controller.recover(controller.state.history[0].id);
  await settle();
  assert.equal(applied.length, 1);
  assert.equal(
    sent.some(item => item.body.action === 'apply'),
    false,
  );
  await controller.loadHistory({ next: true });
  assert.equal(sent.at(-1).body.cursor, 'older-page');
});

test('business rejection codes do not log out the administrator or automatically retry a change', async () => {
  const denied = [];
  let applyCalls = 0;
  const { controller } = client(
    body =>
      body.action === 'apply'
        ? (applyCalls++, Response.json({ code: 'CLASS_CONFLICT' }, { status: 409 }))
        : null,
    { onAccessDenied: code => denied.push(code) },
  );
  await prepare(controller);
  controller.openConfirmation();
  await controller.apply();
  assert.equal(controller.state.errorCode, 'CLASS_CONFLICT');
  assert.equal(controller.state.recoveryRequired, false);
  assert.equal(controller.state.preview, null);
  assert.equal(applyCalls, 1);
  assert.deepEqual(denied, []);
});

test('rejected operation results remain unsuccessful and show no applied callback', async () => {
  const applied = [],
    { controller } = client(
      body =>
        body.action === 'apply'
          ? Response.json({ operation: operation({ status: 'rejected', code: 'TARGET_CHANGED' }) })
          : null,
      { onApplied: item => applied.push(item) },
    );
  await prepare(controller);
  controller.openConfirmation();
  assert.equal(await controller.apply(), false);
  await settle();
  assert.equal(controller.state.operation.status, 'rejected');
  assert.equal(controller.state.selected.role, 'student');
  assert.deepEqual(applied, []);
  const html = renderAccountManagement(controller.state);
  assert.match(html, /拒否|거부됨/);
  assert.match(html, /요청한 상태/);
});

test('hard uncertainty requires manual review without another apply or repeated recovery control', async () => {
  let applyCalls = 0;
  const { controller } = client(body =>
    body.action === 'apply'
      ? (applyCalls++,
        Response.json({
          operation: operation({ status: 'needs-verification', code: 'MANUAL_REVIEW_REQUIRED' }),
        }))
      : null,
  );
  await prepare(controller);
  controller.openConfirmation();
  await controller.apply();
  assert.equal(applyCalls, 1);
  assert.equal(controller.state.manualRequired, true);
  assert.equal(controller.state.recoveryRequired, true);
  assert.match(controller.state.notice, /수동 점검/);
  assert.equal(await controller.retryApply(), false);
  const html = renderAccountManagement({
    ...controller.state,
    historyLoaded: true,
    history: [operation({ status: 'needs-verification' })],
  });
  assert.doesNotMatch(html, /data-action="account-recover"|data-action="account-retry-apply"/);
  assert.match(html, /같은 변경을 반복하지 말고/);
});

test('known self-management and original-actor errors are business failures rather than account access denial', async () => {
  for (const code of [
    'SELF_MANAGEMENT_FORBIDDEN',
    'LAST_ADMIN_REQUIRED',
    'ORIGINAL_ACTOR_REQUIRED',
  ]) {
    const denied = [],
      { controller } = client(
        body => (body.action === 'preview' ? Response.json({ code }, { status: 403 }) : null),
        { onAccessDenied: value => denied.push(value) },
      );
    await prepare(controller);
    assert.equal(controller.state.errorCode, code);
    assert.deepEqual(denied, []);
    assert.equal(controller.state.selected.uid, target.uid);
  }
});

test('a late preview or apply cannot restore target information after logout/reset', async () => {
  for (const action of ['preview', 'apply']) {
    let resolveFetch, activeSignal;
    const applied = [];
    const { controller } = client(
      (body, options) =>
        body.action === action
          ? ((activeSignal = options.signal),
            new Promise(resolve => {
              resolveFetch = resolve;
            }))
          : null,
      { onApplied: item => applied.push(item) },
    );
    let request;
    if (action === 'preview') {
      controller.selectTarget(target);
      controller.setRole('teacher');
      controller.setReason('staff-change');
      request = controller.preview();
    } else {
      await prepare(controller);
      controller.openConfirmation();
      request = controller.apply();
    }
    await settle();
    controller.reset();
    assert.equal(activeSignal.aborted, true);
    resolveFetch(Response.json(action === 'preview' ? previewData : { operation: operation() }));
    await request;
    assert.equal(controller.state.selected, null);
    assert.equal(controller.state.preview, null);
    assert.equal(controller.state.operation, null);
    assert.equal(controller.state.busy, false);
    assert.deepEqual(applied, []);
  }
});

test('a token lookup resolved after reset cannot send account information', async () => {
  let resolveToken,
    calls = 0;
  const controller = createAccountManagementController({
    getToken: () =>
      new Promise(resolve => {
        resolveToken = resolve;
      }),
    fetchImpl: async () => {
      calls++;
      return Response.json(previewData);
    },
  });
  controller.selectTarget(target);
  controller.setRole('teacher');
  controller.setReason('staff-change');
  const request = controller.preview();
  controller.reset();
  resolveToken('synthetic-token');
  await request;
  assert.equal(calls, 0);
  assert.equal(controller.state.selected, null);
});

test('history and preview requests have independent cancellation and both clear on access denial', async () => {
  const pending = [],
    denied = [];
  const { controller } = client(
    (body, options) =>
      new Promise(resolve => pending.push({ body, resolve, signal: options.signal })),
    { onAccessDenied: code => denied.push(code) },
  );
  const history = controller.loadHistory();
  await settle();
  controller.selectTarget(target);
  controller.setRole('teacher');
  controller.setReason('staff-change');
  const preview = controller.preview();
  await settle();
  assert.equal(pending[0].signal.aborted, false);
  assert.equal(pending[1].signal.aborted, false);
  pending
    .find(item => item.body.action === 'history')
    .resolve(Response.json({ operations: [operation()], nextCursor: null }));
  await history;
  pending
    .find(item => item.body.action === 'preview')
    .resolve(Response.json({ code: 'ADMIN_REQUIRED' }, { status: 403 }));
  await preview;
  assert.deepEqual(denied, ['ADMIN_REQUIRED']);
  assert.equal(controller.state.selected, null);
  assert.equal(controller.state.history.length, 0);
  assert.equal(controller.state.operation, null);
});

test('unrecognized roles and malformed responses never become approved pending accounts', async () => {
  const { controller } = client(body =>
    body.action === 'preview'
      ? Response.json({ ...previewData, before: { role: 'legacy-role', disabled: false } })
      : null,
  );
  controller.selectTarget({ ...target, role: 'legacy-role' });
  assert.equal(controller.state.selected.role, 'other');
  controller.setRole('teacher');
  controller.setReason('staff-change');
  await controller.preview();
  assert.equal(controller.state.preview, null);
  assert.equal(controller.state.selected.role, 'other');
  assert.equal(controller.state.errorCode, 'ACCOUNT_MANAGEMENT_UNAVAILABLE');
});

test('history discards unexpected fields and fails closed on unsupported audit records', async () => {
  let round = 0;
  const { controller } = client(body =>
    body.action === 'history'
      ? Response.json({
          operations: [
            round++ === 0
              ? operation({ privateRecord: 'never-retain', customClaims: { role: 'admin' } })
              : operation({ before: { role: 'unknown', disabled: false } }),
          ],
          nextCursor: null,
        })
      : null,
  );
  await controller.loadHistory();
  assert.equal('privateRecord' in controller.state.history[0], false);
  assert.equal('customClaims' in controller.state.history[0], false);
  await controller.loadHistory();
  assert.equal(controller.state.history.length, 0);
  assert.notEqual(controller.state.historyError, '');
});

test('confirmation and history escape account metadata, preserve fixed reasons and contain no immediate role-grant control', () => {
  const hostile = {
    ...target,
    uid: '<uid>',
    displayName: '<script>name</script>',
    email: '" onclick="bad',
  };
  const html = renderAccountManagement({
    selected: hostile,
    nextRole: 'teacher',
    reason: 'staff-change',
    preview: { ...previewData, uid: hostile.uid },
    confirming: true,
    historyLoaded: true,
    history: [operation({ uid: '<target>', actorUid: '<actor>' })],
  });
  assert.doesNotMatch(html, /<script>| onclick="bad/);
  assert.match(html, /&lt;script&gt;name&lt;\/script&gt;/);
  assert.match(html, /&lt;target&gt;/);
  assert.match(html, /&lt;actor&gt;/);
  assert.match(html, /<dialog[^>]*id="account-change-confirm-dialog"/);
  assert.match(html, /確認|확인하고 적용/);
  assert.match(html, /data-action="account-cancel-confirm"/);
  assert.doesNotMatch(html, /<textarea|id="account-change-confirm"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('native dialog sync uses modal APIs and prevents Escape from bypassing controller cancellation', () => {
  const original = globalThis.document;
  let cancel,
    shown = 0,
    closed = 0,
    cancelled = 0,
    prevented = false;
  const dialog = {
    open: false,
    addEventListener: (name, handler) => {
      if (name === 'cancel') cancel = handler;
    },
    showModal() {
      shown++;
      this.open = true;
    },
    close() {
      closed++;
      this.open = false;
    },
  };
  try {
    globalThis.document = { getElementById: () => dialog };
    syncAccountManagementDialog({ confirming: true }, { onCancel: () => cancelled++ });
    assert.equal(shown, 1);
    cancel({
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(cancelled, 1);
    syncAccountManagementDialog({ confirming: false });
    assert.equal(closed, 1);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});
