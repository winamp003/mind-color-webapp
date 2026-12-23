// 우수작 선정 rankings on a phone (docs/EXCELLENCE_SELECTION_20261220.md): the wide tables scroll
// inside their own region and the page never scrolls sideways (tests/firebase-e2e/excellence.spec.js
// checks the page width at 360px). The tables carry absolutely positioned screen-reader labels
// (the caption and the student or class name inside each button). An absolute box escapes an
// overflow box that is not its containing block, so the scrolling wrap must be positioned:
// otherwise those labels sit far to the right and widen the whole page. The same rule as
// `.table-wrap` in src/ui-preview.css. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createExcellenceController } from '../src/excellence.js';
import { renderExcellence } from '../src/views/excellence.js';
import { studentStats } from '../src/excellence-rules.js';

const declarations = (css, selector) => {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, selector + ' rule exists');
  return css.slice(start + selector.length + 2, css.indexOf('}', start));
};

test('the scrolling 우수작 tables keep their screen-reader labels inside the scroll box', async () => {
  const period = { startsOn: '2026-12-21', endsOn: '2026-12-29' };
  const semester = {
    key: '2026-2',
    label: '2026학년도 2학기',
    from: '2026-09-01',
    to: '2027-02-28',
  };
  const stats = studentStats([{ date: '2026-12-22', features: ['color', 'writing'] }], 1);
  const send = async (url, options) => {
    const { action, classId } = JSON.parse(options.body);
    const data =
      action === 'overview'
        ? {
            period,
            semester,
            range: { from: '2026-09-01', to: '2026-12-22' },
            ai: 'mock',
            classes: [{ id: 'c1', name: '가상 1반', grade: 10, section: '1' }],
          }
        : action === 'overview-class'
          ? { classId, rows: [{ uid: 's1', name: '가상 학생', named: true, ai: false, stats }] }
          : { semester, items: [] };
    return Response.json(data, { status: 200 });
  };
  const ctrl = createExcellenceController({
    getToken: async () => 'token',
    send,
    now: () => Date.UTC(2026, 11, 22, 3),
    onChange() {},
  });
  ctrl.ensure();
  for (let step = 0; step < 12; step++) await new Promise(resolve => setTimeout(resolve, 0));
  const html = renderExcellence(ctrl.state, {
    duty: { loaded: true, error: '', duties: { tempAdmin: { ...period, active: true } } },
  });
  // The rank tables are inside the scrolling wrap, with absolute labels in them.
  const wraps = html.split('<div class="excellence-table-wrap"').slice(1);
  assert.equal(wraps.length, 2);
  for (const wrap of wraps) {
    const table = wrap.slice(0, wrap.indexOf('</table>'));
    assert.match(table, /<caption class="sr-only">/);
    assert.match(table, /<span class="sr-only"> · /);
  }
  const rule = declarations(
    readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8'),
    '.ui-preview .excellence-table-wrap',
  );
  assert.match(rule, /overflow-x:\s*auto/);
  assert.match(rule, /(^|;)\s*position:\s*relative\s*(;|$)/);
});

// The 360px AI step: the page grid may shrink below its widest child and the criteria fieldset
// drops its min-content default, so the page never scrolls sideways (excellence.spec.js, 2026-12-22).
test('the excellence page and its criteria fieldset may shrink to a phone width', () => {
  const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');
  assert.match(
    declarations(css, '.ui-preview .excellence-page'),
    /grid-template-columns:\s*minmax\(0,\s*1fr\)/,
  );
  assert.match(
    declarations(css, '.ui-preview .excellence-criteria'),
    /(^|;)\s*min-width:\s*0\s*(;|$)/,
  );
});
