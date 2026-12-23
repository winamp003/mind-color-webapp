import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClassRequestsController } from '../src/class-requests.js';
import { renderClassRequests } from '../src/views/class-requests.js';
const first = { id: 'c1', grade: 10, name: '전기 1반', year: 2026, section: '1' };
const next = { id: 'c2', grade: 11, name: '전자 2반', year: 2026, section: '2' };
function controller(send) {
  return createClassRequestsController({
    getToken: async () => 'synthetic',
    send,
    onChange() {},
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
  });
}
test('a late request list cannot cross a session boundary', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const c = controller(async () => promise);
  c.reset('admin');
  const pending = c.act('refresh');
  await Promise.resolve();
  c.reset('student');
  resolve(Response.json({ role: 'admin', requests: [{ id: 'old' }] }));
  await pending;
  assert.equal(c.state.role, 'student');
  assert.deepEqual(c.state.requests, []);
  assert.equal(c.state.loaded, false);
});
test('request refresh and a Korean reason are kept separate from the decision and the session', async () => {
  const calls = [];
  const row = {
    kind: 'student-role',
    id: 'a',
    status: 'pending',
    currentRole: 'pending',
    currentClasses: [],
    requester: { uid: 'user', displayName: '<img onerror=bad>', email: 'a@example.test' },
  };
  const c = controller(async (url, opts) => {
    assert.ok(url.endsWith('/class-requests'));
    const body = JSON.parse(opts.body);
    // A 3B server with no unfinished bulk approval (read once with the first list).
    if (body.action === 'run-status') return Response.json({ run: null });
    calls.push(body);
    if (body.action === 'list') return Response.json({ role: 'admin', requests: [row] });
    if (body.action === 'preview') return Response.json({ request: row, review: 'review' });
    return Response.json({ ok: true });
  });
  c.reset('admin');
  await c.act('refresh');
  await c.act('preview', 'a');
  await c.act('approve', 'a');
  assert.equal(calls.length, 2);
  assert.match(c.state.error, /사유/);
  const input = { dataset: { requestField: 'reason', id: 'a' }, value: '등록 확인' };
  c.input({ target: input, isComposing: true });
  assert.equal(input.dataset.composing, 'true');
  assert.doesNotMatch(renderClassRequests(c.state), /<img onerror/);
  await c.act('approve', 'a');
  assert.deepEqual(calls[2], { action: 'approve', id: 'a', review: 'review', reason: '등록 확인' });
  c.reset();
  assert.equal(renderClassRequests(c.state), '');
  assert.deepEqual(c.state.reasons, {});
});
test('a second teacher assignment does not send a replacement source and a double click is ignored', async () => {
  const calls = [];
  const c = controller(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'mine')
      return Response.json({
        role: 'teacher',
        assigned: [first],
        classes: [first, next],
        requests: [],
      });
    return Response.json({ ok: true });
  });
  c.reset('teacher');
  await c.act('refresh');
  const select = (field, value) =>
    c.change({ target: { dataset: { requestField: field }, value } });
  select('toClassId', next.id);
  assert.match(renderClassRequests(c.state), /data-kind="teacher-assign"/);
  select('fromClassId', first.id);
  assert.match(renderClassRequests(c.state), /data-kind="teacher-move"/);
  select('fromClassId', '');
  await Promise.all([
    c.act('submit', null, 'teacher-assign'),
    c.act('submit', null, 'teacher-assign'),
  ]);
  assert.deepEqual(
    calls.filter(row => row.action === 'submit'),
    [{ action: 'submit', kind: 'teacher-assign', toClassId: next.id }],
  );
});
// Right after an administrator signs in, several lists finish loading and each one redraws the page.
// The redraw keeps the keyboard focus only on elements with an id (renderPreservingFocus), so the
// refresh button has one in every state; otherwise an Enter pressed on it could land on the page.
test('the refresh button keeps one element id while idle, busy and loaded', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const c = controller(async () => promise);
  const refreshButton = () => {
    const html = renderClassRequests(c.state);
    const buttons = html.match(/<button[^>]*data-request-action="refresh"[^>]*>/g) || [];
    assert.equal(buttons.length, 1);
    assert.equal(html.split('id="class-request-refresh"').length, 2);
    return buttons[0];
  };
  for (const role of ['pending', 'student', 'teacher']) {
    c.reset(role);
    assert.match(refreshButton(), /^<button type="button" id="class-request-refresh" /);
  }
  c.reset('admin');
  assert.doesNotMatch(refreshButton(), / disabled/);
  const pending = c.act('refresh');
  assert.match(refreshButton(), /id="class-request-refresh".* disabled/);
  resolve(Response.json({ role: 'admin', requests: [], classes: [] }));
  await pending;
  assert.equal(c.state.loaded, true);
  assert.doesNotMatch(refreshButton(), / disabled/);
  assert.match(refreshButton(), /id="class-request-refresh"/);
});
