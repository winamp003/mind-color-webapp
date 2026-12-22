import test from 'node:test';
import assert from 'node:assert/strict';
import { createClassManagementController } from '../src/class-management.js';
import { renderClassManagement } from '../src/views/class-management.js';
import {
  createClassManagementHandler,
  validateClassChange,
} from '../server/class-management-core.mjs';

const origin = 'https://example.test';
const room = {
  id: 'room',
  name: '가상 학급',
  year: 2026,
  section: 'A',
  status: 'active',
  version: 2,
};
function fixture(grade) {
  const item = { ...room, grade },
    calls = [];
  const handler = createClassManagementHandler({
    authorize: async () => ({ uid: 'test-admin', role: 'admin' }),
    list: async body => {
      calls.push(body);
      return { classes: [item], total: 1, page: 1, pageCount: 1 };
    },
    detail: async () => ({ classroom: item, members: [] }),
    history: async () => ({ operations: [] }),
    preview: async body => {
      calls.push(body);
      return {
        review: 'a'.repeat(64),
        before: body.change.kind === 'create' ? null : item,
        after: body.change,
      };
    },
  });
  const controller = createClassManagementController({
    getToken: async () => 'synthetic-admin',
    fetchImpl: (url, options) =>
      handler(
        new Request(origin + url, { ...options, headers: { ...options.headers, Origin: origin } }),
      ),
  });
  return { controller, calls, handler };
}

test('high school choices share the same numeric grade across create, preview, list, filter, detail, and edit', async () => {
  for (const grade of [10, 11, 12]) {
    const { controller, calls } = fixture(grade);
    const label = '고등학교 ' + (grade - 9) + '학년';
    controller.startCreate();
    controller.setEditor('name', room.name);
    controller.setEditor('grade', String(grade));
    controller.setEditor('section', room.section);
    assert.equal(await controller.previewClass(), true);
    assert.equal(calls.at(-1).change.grade, grade);
    const preview = renderClassManagement(controller.state);
    assert.ok(preview.includes('<option value="' + grade + '" selected>' + label + '</option>'));
    assert.ok(preview.includes('<dt>학년</dt><dd>' + label + '</dd>'));
    controller.cancelEditor();
    assert.equal(await controller.setFilter('grade', String(grade)), true);
    assert.equal(calls.at(-1).grade, grade);
    await controller.selectClass(room.id);
    const view = renderClassManagement(controller.state);
    assert.ok(view.includes('<option value="' + grade + '" selected>' + label + '</option>'));
    assert.equal(view.split('2026 · ' + label + ' · A반').length - 1, 2);
    assert.doesNotMatch(view, /(10|11|12)학년/);
    controller.startEdit();
    assert.equal(controller.state.editor.grade, String(grade));
    controller.setEditor('section', 'B');
    controller.setReason('class-correction');
    assert.equal(await controller.previewClass(), true);
    assert.equal(calls.at(-1).change.grade, grade);
  }
});

test('existing 1–9 grades stay unchanged on edits and closure and require a deliberate choice to change', async () => {
  for (let grade = 1; grade <= 9; grade++) {
    const { controller, calls } = fixture(grade);
    await controller.selectClass(room.id);
    controller.startClose();
    const view = renderClassManagement(controller.state);
    assert.ok(
      view.includes(
        '<option value="' + grade + '" selected>' + grade + '학년 (학교급 미지정)</option>',
      ),
    );
    assert.equal(await controller.previewClass(), true);
    assert.equal(calls.at(-1).change.grade, grade);
    controller.setEditor('grade', '10');
    assert.equal(controller.openConfirmation(), false);
    assert.equal(await controller.previewClass(), true);
    assert.equal(calls.at(-1).change.grade, 10);
    assert.equal(controller.state.classroom.grade, grade);
  }
});

test('server rejects invalid grades for writes and filters before querying classes', async () => {
  const { handler, calls } = fixture(10);
  const list = grade =>
    handler(
      new Request(origin + '/api/class-management', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Authorization: 'Bearer synthetic-admin',
        },
        body: JSON.stringify({ action: 'list', grade }),
      }),
    );
  const change = { kind: 'create', name: room.name, year: room.year, section: room.section };
  for (const grade of [true, null, [10], 0, 13, 2100, 10.5, '고등학교 1학년']) {
    assert.throws(() => validateClassChange({ ...change, grade }));
    assert.equal((await list(grade)).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.throws(() => validateClassChange({ ...change, grade: '10' }));
  for (const grade of ['', '10', 1, 10, 11, 12]) assert.equal((await list(grade)).status, 200);
});
