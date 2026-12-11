// Safety net for splitting src/main.js (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 0): the real
// app keeps dispatching on exactly the same action names, element ids and attributes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handlerFiles, inventory, unrendered } from '../scripts/readability/handler-inventory.mjs';

import expected from './fixtures/app-handler-inventory.js';

test('the real app dispatches on the same names, each checked the same number of times', () => {
  assert.ok(handlerFiles().some(path => /[\\/]src[\\/]main\.js$/.test(path)));
  assert.deepEqual(inventory(), expected.handlers);
});

test('every handled name is rendered by some real-app screen', () => {
  // The seven unused handlers left over from earlier screens (finish-without-record, next-color,
  // next-emotion, next-photo, review-edit, skip-assist and the journal-form submit) were removed
  // on 2026-12-10. A new handler with no matching screen is dead code and fails here.
  assert.deepEqual(unrendered(), expected.unrendered);
  assert.deepEqual(expected.unrendered, { actions: [], ids: [] });
});

test('the inventory reader recognises every dispatch pattern main.js uses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'handler-inventory-'));
  try {
    const sample = join(dir, 'sample.js');
    writeFileSync(
      sample,
      [
        "app.addEventListener('click', event => {",
        '  const action = event.target.dataset.action;',
        "  if (action === 'one') run();",
        "  if ('two' !== action) run();",
        "  if (['three', 'four'].includes(action)) run();",
        "  if (action.startsWith('prefix-')) run();",
        "  const operations = { 'five': run, six: run };",
        '  if (Object.hasOwn(operations, action)) run();',
        "  if (id === 'not-a-handler' || page === 'not-a-handler') run();",
        '});',
        "app.addEventListener('change', event => {",
        '  const target = event.target;',
        "  if (target.id === 'seven' || event.target.id === 'seven') run();",
        "  const field = { 'eight': 'a' }[target.id];",
        "  if (['nine'].includes(form.id) && target.hasAttribute('data-ten')) run();",
        '  if (target.dataset.eleven) run();',
        '});',
      ].join('\n'),
    );
    assert.deepEqual(inventory([sample]), [
      { kind: 'action', name: 'five', count: 1 },
      { kind: 'action', name: 'four', count: 1 },
      { kind: 'action', name: 'one', count: 1 },
      { kind: 'action', name: 'six', count: 1 },
      { kind: 'action', name: 'three', count: 1 },
      { kind: 'action', name: 'two', count: 1 },
      { kind: 'action-prefix', name: 'prefix-', count: 1 },
      { kind: 'attribute', name: 'data-ten', count: 1 },
      { kind: 'dataset', name: 'eleven', count: 1 },
      { kind: 'id', name: 'eight', count: 1 },
      { kind: 'id', name: 'nine', count: 1 },
      { kind: 'id', name: 'seven', count: 2 },
    ]);
    const view = join(dir, 'view.js');
    writeFileSync(
      view,
      [
        'export const a = `<button data-action="one">`;',
        "export const b = `<button data-action=\"${busy ? 'two' : 'three'}\">`;",
        'export const c = \'<form id="seven">\';',
      ].join('\n'),
    );
    assert.deepEqual(unrendered(inventory([sample]), [view]), {
      actions: ['five', 'four', 'six'],
      ids: ['eight', 'nine'],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
