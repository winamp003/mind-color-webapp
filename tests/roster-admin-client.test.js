// 학생 명렬 browser controller and view (src/roster-admin.js, src/views/roster-admin.js): the
// file stays in memory, wrong files never reach the server, a repeated 저장 reuses its request ID
// and every value on the page is escaped. Fake server answers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRosterAdminController, toBase64 } from '../src/roster-admin.js';
import { renderRosterAdmin } from '../src/views/roster-admin.js';

const file = (name, bytes = new Uint8Array([0x50, 0x4b, 3, 4])) => ({
  name,
  size: bytes.length,
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
});
const preview = {
  review: 'a'.repeat(64),
  canSave: true,
  sheets: [
    { index: 1, name: '<b>전체</b>', state: 'skipped', reason: 'SUMMARY_SHEET', excluded: '' },
    {
      index: 2,
      name: '시트<script>',
      state: 'unreadable',
      reason: 'TITLE_NOT_FOUND',
      excluded: '',
    },
  ],
  duplicates: [],
  sets: [
    {
      schoolYear: 2026,
      grade: 1,
      version: 0,
      totals: { added: 6, changed: 0, unchanged: 0, removed: 0, check: 1, left: 0, count: 6 },
      classes: [
        {
          code: 1,
          label: '스마트기계과 1반',
          count: 6,
          added: 6,
          changed: [],
          removed: [],
          check: [3],
          left: 0,
        },
      ],
      missing: [{ code: 2, label: '스마트용접설비과 1반', kept: 0 }],
    },
  ],
};
function setup(answers) {
  const calls = [];
  const hints = [];
  const controller = createRosterAdminController({
    getToken: async () => 'token',
    onChange: hint => hints.push(hint),
    onDenied: () => hints.push('denied'),
    send: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return { ok: answer.status === 200, status: answer.status, json: async () => answer.body };
    },
  });
  return { controller, calls, hints };
}
const change = (controller, value) =>
  controller.change({ dataset: { rosterField: 'file' }, files: [value], value: 'x' });

test('a wrong type or a file over 1 MB never reaches the server', async () => {
  const { controller, calls } = setup([]);
  await change(controller, file('명렬.xls'));
  assert.match(controller.state.error, /\.xlsx/);
  await change(controller, { ...file('명렬.xlsx'), size: 1024 * 1024 + 1 });
  assert.match(controller.state.error, /1MB/);
  assert.equal(controller.state.file, null);
  assert.equal(calls.length, 0);
});

test('preview then 저장 sends the same file, review and one request ID, also when repeated', async () => {
  const { controller, calls } = setup([
    { status: 200, body: preview },
    new TypeError('network'),
    {
      status: 200,
      body: {
        operation: {
          status: 'completed',
          result: { sets: [{ added: 6, changed: 0, removed: 0 }] },
        },
      },
    },
    { status: 200, body: { sets: [], stuck: null } },
  ]);
  await change(controller, file('명렬.xlsx'));
  assert.equal(controller.state.file.data, toBase64(new Uint8Array([0x50, 0x4b, 3, 4])));
  await controller.click({ dataset: { action: 'roster-preview' } });
  assert.equal(calls[0].action, 'preview');
  assert.deepEqual(calls[0].file, { name: '명렬.xlsx', data: 'UEsDBA==' });
  await controller.click({ dataset: { action: 'roster-save' } });
  // No answer: the preview stays and the same request ID is sent again.
  assert.equal(controller.state.uncertain, true);
  assert.ok(controller.state.preview);
  await controller.click({ dataset: { action: 'roster-save' } });
  assert.equal(calls[1].requestId, calls[2].requestId);
  assert.equal(calls[1].review, preview.review);
  assert.equal(controller.state.file, null);
  assert.match(controller.state.message, /추가 6명/);
});

test('a changed roster asks for a new preview and a denial hands over', async () => {
  const { controller, hints } = setup([
    { status: 200, body: preview },
    { status: 409, body: { code: 'ROSTER_CHANGED' } },
    { status: 403, body: { code: 'ADMIN_REQUIRED' } },
  ]);
  await change(controller, file('명렬.xlsx'));
  await controller.click({ dataset: { action: 'roster-preview' } });
  await controller.click({ dataset: { action: 'roster-save' } });
  assert.equal(controller.state.preview, null);
  assert.match(controller.state.error, /다시 미리보기/);
  await controller.click({ dataset: { action: 'roster-preview' } });
  assert.ok(hints.includes('denied'));
});

test('the page escapes file and sheet names and shows no save button without a preview', () => {
  const html = renderRosterAdmin({
    loaded: true,
    busy: false,
    error: '',
    message: '',
    sets: [],
    stuck: null,
    file: { name: '<img src=x>.xlsx', size: 2048, data: '' },
    preview,
    requestId: 'r',
    uncertain: false,
    remove: { year: '', preview: null, confirmed: false, busy: false, error: '', message: '' },
  });
  assert.equal(html.includes('<img src=x>'), false);
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('&lt;img src=x&gt;.xlsx'));
  assert.ok(html.includes('확인 필요 3번'));
  assert.ok(html.includes('파일에 없는 반'));
  assert.ok(html.includes('id="roster-save"'));
  const empty = renderRosterAdmin({
    loaded: true,
    busy: false,
    error: '',
    message: '',
    sets: [],
    stuck: null,
    file: null,
    preview: null,
    requestId: '',
    uncertain: false,
    remove: { year: '', preview: null, confirmed: false, busy: false, error: '', message: '' },
  });
  assert.equal(empty.includes('id="roster-save"'), false);
  assert.ok(empty.includes('아직 저장된 명렬이 없어요.'));
});
