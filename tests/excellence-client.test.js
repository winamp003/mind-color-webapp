// 우수작 선정 in the browser (추가 기능 3, docs/EXCELLENCE_SELECTION_20261220.md): the menu, the
// controller against a fake server, the page, the administrator's read-only result and the DEV demo.
// Synthetic people only; the server checks every request again (tests/excellence-core.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXCELLENCE_PAGE,
  createExcellenceController,
  excellenceMessage,
  excellenceNav,
} from '../src/excellence.js';
import { renderExcellence, renderExcellenceAdmin } from '../src/views/excellence.js';
import { renderStaffHistory } from '../src/views/staff-admin.js';
import { createExcellenceDemo } from '../src/demo-excellence.js';
import { appNav, resolveRoute } from '../src/app/routes.js';
import { studentStats } from '../src/excellence-rules.js';
import { EMOTIONS } from '../src/data.js';

const now = () => Date.UTC(2026, 11, 22, 3); // 2026-12-22 KST
const period = { startsOn: '2026-12-19', endsOn: '2026-12-31' };
const duty = { loaded: true, error: '', duties: { tempAdmin: { ...period, active: true } } };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const button = dataset => ({ dataset });
const stats = studentStats(
  [
    { date: '2026-12-01', features: ['color', 'writing'] },
    { date: '2026-12-02', features: ['emotionCard'] },
  ],
  1,
);
const semester = {
  key: '2026-2',
  label: '2026학년도 2학기',
  from: '2026-09-01',
  to: '2027-02-28',
  today: '2026-12-22',
};
const room = { id: 'c1', name: '가상 <b>1반</b>', grade: 10, section: '1' };
// The class list (overview) and one class (overview-class), as the server sends them.
const index = (classes = [room]) => ({
  period,
  semester,
  range: { from: '2026-09-01', to: '2026-12-22' },
  seesAll: true,
  ai: 'mock',
  classes,
});
const part = (name = '가상 학생', classId = 'c1') => ({
  classId,
  rows: [{ uid: 's1', name, label: '1학년 1반 1번', named: true, ai: true, stats }],
});
function fakeServer(handle) {
  const calls = [];
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url: String(url), body, headers: options.headers });
    const [status, data] = await handle(body, String(url));
    return Response.json(data, { status });
  };
  return { calls, send };
}
const answers = {
  'overview': () => [200, index()],
  'overview-class': () => [200, part()],
  'selections': () => [200, { semester, items: [] }],
};
const settle = async () => {
  for (let step = 0; step < 8; step++) await flush();
};
function controller(handle = body => (answers[body.action] || (() => [400, {}]))(body)) {
  const server = fakeServer(handle);
  const hints = [];
  const tokens = { count: 0 };
  const ctrl = createExcellenceController({
    getToken: async () => 'token-' + ++tokens.count,
    send: server.send,
    now,
    print: () => hints.push('printed'),
    onChange: hint => hints.push(hint ?? ''),
  });
  return { ctrl, server, hints, tokens };
}

test('the menu and the page exist only while the temporary administrator duty runs', () => {
  assert.deepEqual(excellenceNav({ tempAdmin: { ...period, active: true } }), [
    [EXCELLENCE_PAGE, 'sun', '우수작 선정'],
  ]);
  assert.deepEqual(excellenceNav({ tempAdmin: { ...period, active: false } }), []);
  assert.deepEqual(excellenceNav(null), []);
  const menu = duties =>
    appNav({ role: 'teacher', classes: true, staff: true, duties }).map(([path]) => path);
  assert.ok(menu({ tempAdmin: { ...period, active: true } }).includes('excellence'));
  assert.equal(menu({ tempAdmin: { ...period, active: false } }).includes('excellence'), false);
  assert.equal(
    appNav({ role: 'teacher', classes: true, duties: { tempAdmin: { active: true } } }).some(
      ([path]) => path === 'excellence',
    ),
    false,
  );
  assert.equal(
    resolveRoute('#/teacher/excellence', 'teacher', { classes: true, staff: true }).page,
    'excellence',
  );
  assert.equal(resolveRoute('#/teacher/excellence', 'teacher', { classes: true }).page, 'overview');
  assert.equal(
    resolveRoute('#/student/excellence', 'student', { classes: true, staff: true }).page,
    'home',
  );
});

test('the page explains why it is closed: duties loading, no duty, period over, server error', () => {
  const state = createExcellenceController({ getToken: async () => '', onChange() {} }).state;
  assert.match(renderExcellence(state, { duty: { loaded: false } }), /맡은 업무를 확인하고 있어요/);
  assert.match(
    renderExcellence(state, { duty: { loaded: true, duties: {} } }),
    /임시 관리자로 지정되어 있지 않아요/,
  );
  assert.match(
    renderExcellence(state, {
      duty: { loaded: true, duties: { tempAdmin: { ...period, active: false } } },
    }),
    /임시 관리자 기간이 아니에요\. 기간: 2026-12-19 ~ 2026-12-31/,
  );
  assert.match(renderExcellence(state, { duty }), /이번 학기 기록을 세고 있어요/);
  assert.equal(excellenceMessage({ code: 'PERIOD_CLOSED' }), '임시 관리자 기간이 아니에요.');
  assert.match(excellenceMessage({ code: 'SOMETHING_NEW' }), /잠시 뒤 다시/);
});

test('opening the page reads the class list, then one class per request, with one token per loop', async () => {
  const rooms = ['c1', 'c2', 'c3'].map((id, position) => ({
    ...room,
    id,
    section: String(position + 1),
  }));
  const { ctrl, server, hints, tokens } = controller(body =>
    body.action === 'overview'
      ? [200, index(rooms)]
      : body.action === 'overview-class'
        ? [
            200,
            {
              classId: body.classId,
              rows: [{ ...part().rows[0], uid: 'u-' + body.classId, name: '가상 ' + body.classId }],
            },
          ]
        : answers[body.action](body),
  );
  ctrl.ensure();
  ctrl.ensure();
  await settle();
  assert.deepEqual(
    server.calls.map(call => [call.url.split('/').pop(), call.body]),
    [
      ['excellence', { action: 'overview' }],
      ['excellence', { action: 'selections' }],
      ['excellence', { action: 'overview-class', classId: 'c1' }],
      ['excellence', { action: 'overview-class', classId: 'c2' }],
      ['excellence', { action: 'overview-class', classId: 'c3' }],
    ],
  );
  // One token for the numbers loop and one for the selections, not one per class.
  assert.equal(tokens.count, 2);
  assert.equal(server.calls[0].headers.Authorization, 'Bearer token-1');
  assert.equal(server.calls[4].headers.Authorization, 'Bearer token-1');
  assert.equal(ctrl.state.loaded, true);
  assert.deepEqual(ctrl.state.progress, { done: 3, total: 3 });
  assert.deepEqual(ctrl.state.overview.totals, { classes: 3, students: 3, named: 3, ai: 3 });
  assert.deepEqual(
    ctrl.state.overview.students.map(row => [row.uid, row.classId]),
    [
      ['u-c1', 'c1'],
      ['u-c2', 'c2'],
      ['u-c3', 'c3'],
    ],
  );
  assert.deepEqual(ctrl.state.picks.items, []);
  assert.ok(hints.length > 3);
  ctrl.ensure();
  await settle();
  assert.equal(server.calls.length, 5);
});

test('the numbers stop at the first error, keep what was read and continue from there', async () => {
  const rooms = ['c1', 'c2', 'c3', 'c4'].map(id => ({ ...room, id }));
  let failOnce = true;
  const { ctrl, server } = controller(body => {
    if (body.action === 'overview') return [200, index(rooms)];
    if (body.action === 'overview-class') {
      if (body.classId === 'c2' && failOnce) {
        failOnce = false;
        return [503, { code: 'EXCELLENCE_UNAVAILABLE' }];
      }
      // A class that ended meanwhile is left out, like a fresh start would do.
      if (body.classId === 'c4') return [404, { code: 'CLASS_NOT_FOUND' }];
      return [
        200,
        { classId: body.classId, rows: [{ ...part().rows[0], uid: 'u-' + body.classId }] },
      ];
    }
    return answers[body.action](body);
  });
  ctrl.ensure();
  await settle();
  assert.equal(ctrl.state.loaded, false);
  assert.match(ctrl.state.error, /잠시 뒤 다시/);
  // c1 and c3 were already on their way (three at once); c4 never started.
  assert.deepEqual(Object.keys(ctrl.state.parts).sort(), ['c1', 'c3']);
  const stopped = renderExcellence(ctrl.state, { duty });
  assert.match(stopped, /2\/4반까지 계산했어요/);
  assert.match(stopped, /id="excellence-resume"/);
  ctrl.click(button({ excellenceAction: 'resume' }));
  await settle();
  const classCalls = server.calls
    .filter(call => call.body.action === 'overview-class')
    .map(call => call.body.classId);
  assert.deepEqual(classCalls, ['c1', 'c2', 'c3', 'c2', 'c4']);
  assert.equal(server.calls.filter(call => call.body.action === 'overview').length, 1);
  assert.equal(ctrl.state.loaded, true);
  assert.deepEqual(
    ctrl.state.overview.classes.map(item => item.id),
    ['c1', 'c2', 'c3'],
  );
  assert.equal(ctrl.state.overview.totals.students, 3);
});

test('a late answer after sign-out or reload is dropped', async () => {
  let release;
  const { ctrl } = controller(
    body =>
      new Promise(resolve => {
        release = () => resolve(answers[body.action](body));
      }),
  );
  ctrl.ensure();
  await flush();
  ctrl.reset();
  release();
  await flush();
  await flush();
  assert.equal(ctrl.state.overview, null);
  assert.equal(ctrl.state.loaded, false);
});

test('AI recommendation: criteria are checked first, then small requests of one class are sent', async () => {
  const { ctrl, server, hints } = controller(body =>
    body.action === 'recommend'
      ? [
          200,
          {
            fits: body.uids.map(uid => ({
              uid,
              fits: body.criteria.map((_, position) => ({
                level: position ? 'none' : 'strong',
                reason: '',
              })),
            })),
            skipped: 0,
            noText: 0,
            failed: 0,
            provider: 'mock',
            usage: null,
          },
        ]
      : answers[body.action](body),
  );
  ctrl.ensure();
  await settle();
  const type = (position, value) =>
    ctrl.input({
      type: 'input',
      target: { value, dataset: { excellenceField: 'criterion', index: String(position) } },
    });
  const before = server.calls.length;
  type(0, '긍정적인 감정이 많은 글');
  ctrl.click(button({ excellenceAction: 'recommend' }));
  assert.equal(server.calls.length, before);
  assert.match(ctrl.state.ai.error, /감정의 좋고 나쁨이나 위험은 기준으로 쓸 수 없어요/);
  assert.equal(hints.at(-1), 'ai-error');
  type(0, '  친구를 도운 경험 ');
  type(2, '꾸준한 노력');
  ctrl.change({ dataset: { excellenceField: 'ai-students' }, value: '10' });
  ctrl.change({ dataset: { excellenceField: 'ai-classes' }, value: '4' }); // not a choice
  ctrl.change({ dataset: { excellenceField: 'ai-grade' }, value: '10' });
  ctrl.click(button({ excellenceAction: 'recommend' }));
  ctrl.click(button({ excellenceAction: 'recommend' }));
  await settle();
  // Only the criteria, one class and pseudonym-free UIDs the server checks again: no names.
  assert.deepEqual(
    server.calls.slice(before).map(call => call.body),
    [
      {
        action: 'recommend',
        criteria: ['친구를 도운 경험', '꾸준한 노력'],
        classId: 'c1',
        uids: ['s1'],
      },
    ],
  );
  const result = ctrl.state.ai.result;
  assert.deepEqual(result.criteria, ['친구를 도운 경험', '꾸준한 노력']);
  assert.deepEqual(
    result.students.map(row => [row.uid, row.name, row.total]),
    [['s1', '가상 학생', 2]],
  );
  assert.deepEqual([result.eligible, result.read, result.noText, result.trimmed], [1, 1, 0, 0]);
  assert.equal(ctrl.state.ai.run, null);
  assert.equal(hints.at(-1), 'ai-result');
  // Another grade has nobody to read: no request at all.
  ctrl.change({ dataset: { excellenceField: 'ai-grade' }, value: '11' });
  ctrl.click(button({ excellenceAction: 'recommend' }));
  await settle();
  assert.equal(server.calls.length, before + 1);
  assert.equal(ctrl.state.ai.error, '');
  assert.deepEqual([ctrl.state.ai.result.eligible, ctrl.state.ai.result.students.length], [0, 0]);
  // At most 10 criteria.
  for (let step = 0; step < 12; step++) ctrl.click(button({ excellenceAction: 'criterion-add' }));
  assert.equal(ctrl.state.ai.criteria.length, 10);
});

test('an AI run stops at the first error and 이어서 하기 sends only what is left', async () => {
  const rooms = ['c1', 'c2'].map(id => ({ ...room, id }));
  const rows = classId =>
    Array.from({ length: 8 }, (_, position) => ({
      ...part().rows[0],
      uid: classId + '-s' + position,
      name: '가상 ' + classId + '-' + position,
    }));
  let failOnce = true;
  const { ctrl, server, hints } = controller(body => {
    if (body.action === 'overview') return [200, index(rooms)];
    if (body.action === 'overview-class')
      return [200, { classId: body.classId, rows: rows(body.classId) }];
    if (body.action === 'recommend') {
      if (body.classId === 'c1' && body.uids.includes('c1-s4') && failOnce) {
        failOnce = false;
        return [502, { code: 'AI_UNAVAILABLE' }];
      }
      return [
        200,
        {
          fits: body.uids.map(uid => ({
            uid,
            fits: body.criteria.map(() => ({ level: 'some', reason: '' })),
          })),
          skipped: 0,
          noText: 0,
          failed: 0,
          provider: 'live',
          usage: { inputTokens: 100, cachedTokens: 0, outputTokens: 10 },
        },
      ];
    }
    return answers[body.action](body);
  });
  ctrl.ensure();
  await settle();
  ctrl.state.ai.criteria = ['첫째 기준', '둘째 기준', '셋째 기준'];
  ctrl.click(button({ excellenceAction: 'recommend' }));
  await settle();
  // Three criteria: four students per request → c1: 4 + 4, c2: 4 + 4.
  const sent = () =>
    server.calls
      .filter(call => call.body.action === 'recommend')
      .map(call => call.body.classId + ':' + call.body.uids.length);
  assert.deepEqual(sent(), ['c1:4', 'c1:4', 'c2:4']);
  assert.equal(ctrl.state.ai.result, null);
  assert.match(ctrl.state.ai.error, /AI가 지금 답하지 못했어요/);
  assert.equal(hints.at(-1), 'ai-error');
  ctrl.click(button({ excellenceAction: 'step', step: 'ai' }));
  const stopped = renderExcellence(ctrl.state, { duty });
  assert.match(stopped, /2\/4번째 묶음까지 읽었어요/);
  assert.match(stopped, /id="excellence-ai-resume"/);
  ctrl.click(button({ excellenceAction: 'ai-resume' }));
  await settle();
  assert.deepEqual(sent(), ['c1:4', 'c1:4', 'c2:4', 'c1:4', 'c2:4']);
  const result = ctrl.state.ai.result;
  assert.equal(result.read, 16);
  assert.equal(result.provider, 'live');
  assert.deepEqual(result.usage, {
    calls: 4,
    inputTokens: 400,
    cachedTokens: 0,
    outputTokens: 40,
    known: true,
  });
  assert.equal(result.students.length, 5);
  assert.equal(hints.at(-1), 'ai-result');
});

test('records open through the staff-access server; picks go one at a time', async () => {
  let releasePick;
  const { ctrl, server, hints } = controller((body, url) => {
    if (url.endsWith('staff-access'))
      return [200, { student: { uid: body.uid, name: '가상 학생' }, records: [], reflections: [] }];
    if (body.action === 'select')
      return new Promise(resolve => {
        releasePick = () =>
          resolve([
            200,
            {
              semester,
              items: [
                {
                  id: 'student_s1',
                  kind: 'student',
                  classId: 'c1',
                  className: '가상 1반',
                  uid: 's1',
                  name: '가상 학생',
                  note: '',
                  selectedByName: '가상 선생님',
                  selectedAt: null,
                },
              ],
            },
          ]);
      });
    return answers[body.action](body);
  });
  ctrl.ensure();
  await settle();
  ctrl.click(button({ excellenceAction: 'view', classId: 'c1', uid: 's1' }));
  await settle();
  const opened = server.calls.find(call => call.url.endsWith('staff-access'));
  assert.deepEqual(opened.body, {
    action: 'temp-admin-student',
    classId: 'c1',
    uid: 's1',
    month: '2026-12',
  });
  assert.equal(ctrl.state.step, 'records');
  assert.equal(hints.at(-1), 'viewer');
  const pick = button({
    excellenceAction: 'pick',
    kind: 'student',
    classId: 'c1',
    uid: 's1',
    selected: 'true',
  });
  ctrl.click(pick);
  ctrl.click(pick);
  await flush();
  assert.equal(server.calls.filter(call => call.body.action === 'select').length, 1);
  assert.deepEqual(server.calls.at(-1).body, {
    action: 'select',
    kind: 'student',
    classId: 'c1',
    selected: true,
    note: '',
    uid: 's1',
  });
  releasePick();
  await flush();
  await flush();
  assert.equal(ctrl.state.picks.busy, '');
  assert.equal(ctrl.state.picks.message, '선정 목록에 넣었어요.');
  ctrl.click(button({ excellenceAction: 'print' }));
  assert.equal(hints.at(-1), 'printed');
});

test('Korean typing in a criterion keeps its draft without a redraw until composition ends', () => {
  const { ctrl, hints } = controller();
  const target = { value: '친', dataset: { excellenceField: 'criterion', index: '0' } };
  assert.equal(ctrl.input({ type: 'input', isComposing: true, target }), true);
  assert.equal(target.dataset.composing, 'true');
  assert.equal(ctrl.state.ai.criteria[0], '친');
  assert.deepEqual(hints, []);
  target.dataset.renderDeferred = 'true';
  target.value = '친구';
  ctrl.input({ type: 'compositionend', target });
  assert.equal(target.dataset.composing, undefined);
  assert.equal(ctrl.state.ai.criteria[0], '친구');
  assert.deepEqual(hints, ['']);
  assert.equal(ctrl.input({ type: 'input', target: { dataset: {} } }), false);
});

test('the page escapes every server value and never shows emotion words or scores', async () => {
  const { ctrl } = controller(body =>
    body.action === 'overview-class'
      ? [200, part('<img src=x onerror=alert(1)>')]
      : answers[body.action](body),
  );
  ctrl.ensure();
  await settle();
  for (const kind of ['activity', 'feature']) {
    ctrl.click(button({ excellenceAction: 'rank-kind', kind }));
    const html = renderExcellence(ctrl.state, { duty });
    assert.equal(html.includes('<img'), false);
    assert.equal(html.includes('<b>1반</b>'), false);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    for (const { label } of EMOTIONS) assert.equal(html.includes(label), false, label);
    assert.match(html, /감정에는 점수를 매기지 않고/);
    assert.equal(/위험|문제 학생|미참여/.test(html), false);
  }
  ctrl.click(button({ excellenceAction: 'step', step: 'ai' }));
  const ai = renderExcellence(ctrl.state, { duty });
  assert.equal(ai.split('AI 추천은 참고용이에요. 최종 선정은 선생님이 해요.').length - 1, 1);
  assert.match(ai, /aria-current="step"/);
  assert.match(ai, /id="excellence-recommend"/);
});

test('the administrator sees the saved result read-only', () => {
  const { ctrl } = controller();
  ctrl.state.admin.items = [
    {
      id: 'class_c1',
      kind: 'class',
      classId: 'c1',
      className: '가상 <i>1반</i>',
      uid: '',
      name: '',
      note: '꾸준히 기록한 반',
      selectedByName: '가상 선생님',
      selectedAt: Date.UTC(2026, 11, 21),
    },
    {
      id: 'student_s1',
      kind: 'student',
      classId: 'c1',
      className: '가상 <i>1반</i>',
      uid: 's1',
      name: '가상 학생',
      note: '',
      selectedByName: '가상 선생님',
      selectedAt: null,
    },
  ];
  ctrl.state.admin.semester = { label: '2026학년도 2학기' };
  const html = renderExcellenceAdmin(ctrl.state);
  assert.match(html, /2026학년도 2학기 우수작 선정 결과/);
  assert.match(html, /이 화면에서는 볼 수만 있어요/);
  assert.equal(html.includes('data-excellence-action="pick"'), false);
  assert.equal(html.includes('data-excellence-field="note"'), false);
  assert.equal(html.includes('<i>'), false);
  assert.match(html, /꾸준히 기록한 반/);
});

test('DEV demo: 3 synthetic classes and 30 students, mock AI, records, picks, print list', async () => {
  let redraws = 0;
  const demo = createExcellenceDemo({ now, period: () => period, onChange: () => redraws++ });
  const click = dataset => demo.click({ closest: () => ({ dataset }) });
  demo.render(duty);
  await settle();
  let html = demo.render(duty);
  assert.match(html, /학급 3개 · 학생 30명/);
  assert.match(html, /학급 활동 순위/);
  click({ excellenceAction: 'step', step: 'ai' });
  demo.input({
    type: 'input',
    target: { value: '친구 도움', dataset: { excellenceField: 'criterion', index: '0' } },
  });
  click({ excellenceAction: 'recommend' });
  await settle();
  html = demo.render(duty);
  assert.match(html, /체험용 가상 추천이에요/);
  assert.ok((html.match(/class="excellence-ai-card"/g) || []).length > 0);
  const view = html.match(
    /data-excellence-action="view" data-class-id="([^"]+)" data-uid="([^"]+)"/,
  );
  click({ excellenceAction: 'view', classId: view[1], uid: view[2] });
  await flush();
  await flush();
  html = demo.render(duty);
  assert.match(html, /id="excellence-viewer"/);
  click({
    excellenceAction: 'pick',
    kind: 'student',
    classId: view[1],
    uid: view[2],
    selected: 'true',
  });
  await flush();
  await flush();
  click({ excellenceAction: 'step', step: 'select' });
  html = demo.render(duty);
  assert.match(html, /선정 \(1\)/);
  assert.match(html, /class="excellence-final"/);
  assert.match(html, /인쇄하기/);
  assert.ok(redraws > 0);
  // Outside the period the demo server refuses like the real one.
  demo.reset();
  const closed = { loaded: true, duties: { tempAdmin: { ...period, active: false } } };
  assert.match(demo.render(closed), /임시 관리자 기간이 아니에요/);
});

test('관리 이력 names the excellence reads and selection changes, without any content', () => {
  const html = renderStaffHistory({
    history: {
      busy: false,
      loaded: true,
      type: 'all',
      error: '',
      rows: [
        {
          id: 'a1',
          type: 'access',
          at: Date.UTC(2026, 11, 21),
          actorName: '가상 선생님',
          action: 'excellence-recommend',
          count: 12,
        },
        {
          id: 'a2',
          type: 'access',
          at: Date.UTC(2026, 11, 21),
          actorName: '가상 선생님',
          action: 'excellence-overview',
          count: 30,
        },
        {
          id: 'c1',
          type: 'excellence',
          at: Date.UTC(2026, 11, 21),
          actorName: '가상 선생님',
          targetName: '가상 학생',
          summary: { semester: '2026-2', kind: 'student', classId: 'c1', selected: true },
        },
        {
          id: 'c2',
          type: 'excellence',
          at: Date.UTC(2026, 11, 21),
          actorName: '가상 선생님',
          summary: { semester: '2026-2', kind: 'class', classId: 'c1', selected: false },
        },
      ],
    },
  });
  assert.match(html, /임시 관리자 · 우수작 AI 추천 · 12건/);
  assert.match(html, /임시 관리자 · 우수작 숫자 순위 · 30건/);
  assert.match(html, /우수작 선정 · 학생 넣기/);
  assert.match(html, /우수작 선정 · 학급 빼기/);
});
