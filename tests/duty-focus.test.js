// Keyboard focus on the teacher duty screens (docs/ROLES_AND_FIRST_LOGIN_20261220.md §11). A redraw
// replaces the pressed button (기록 보기, 학생 목록, 소통 전하기, 최근 30일), so the controller says
// where the focus goes and focusDutyResult puts it there. The page below is the duty screen's real
// HTML, queried by id or attribute the way the browser would; a redraw keeps a focused element
// only by its id, like renderPreservingFocus. Synthetic people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAccessController, focusDutyResult } from '../src/staff-access.js';
import { renderDutyPage } from '../src/views/staff-duties.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const room = { id: 'c2-3', grade: 11, name: '2학년 3반', year: 2026, section: '3' };
const other = { id: 'c1-2', grade: 10, name: '1학년 2반', year: 2026, section: '2' };

function fakePage() {
  const body = { id: '', isConnected: true };
  let html = '';
  let focused = null;
  const attributes = text => {
    const out = {};
    for (const match of text.matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) out[match[1]] = match[2] ?? '';
    return out;
  };
  const elements = () =>
    [...html.matchAll(/<([a-z0-9]+)\b([^>]*)>/gi)].map(match => {
      const attrs = attributes(match[2]);
      const element = {
        tag: match[1],
        attrs,
        id: attrs.id || '',
        disabled: 'disabled' in attrs,
        isConnected: true,
        getAttribute: name => attrs[name] ?? null,
        focus() {
          if (!element.disabled) focused = element;
        },
        scrollIntoView() {},
        getBoundingClientRect: () => ({ top: 0 }),
      };
      return element;
    });
  const matches = (element, selector) => {
    if (selector.startsWith('#')) return element.id === selector.slice(1);
    const parts = [...selector.matchAll(/\[([a-z-]+)="((?:[^"\\]|\\.)*)"\]/g)];
    return (
      parts.length > 0 &&
      parts.every(([, name, value]) => element.attrs[name] === value.replace(/\\(.)/g, '$1'))
    );
  };
  const find = selector => elements().find(element => matches(element, selector)) || null;
  const document = {
    body,
    get activeElement() {
      return focused || body;
    },
    querySelector: find,
    getElementById: id => find('#' + id),
  };
  return {
    document,
    // A redraw: the new HTML replaces everything; only an element with the same id keeps the focus.
    draw(next) {
      const before = focused;
      html = next;
      focused = null;
      if (before?.id) find('#' + before.id)?.focus();
    },
    press(selector) {
      const element = find(selector);
      assert.ok(element, 'no element for ' + selector);
      element.focus();
      assert.equal(focused, element, 'could not focus ' + selector);
    },
    get focused() {
      return focused;
    },
    get html() {
      return html;
    },
  };
}

function dutyScreen({ failFirstComment = false, failMine = false } = {}) {
  const page = fakePage();
  globalThis.document = page.document;
  let screen = 'homeroom';
  let commentTries = 0;
  let minesTried = 0;
  const duties = {
    homeroom: [room],
    subjects: [{ subject: '전기전자', classes: [other] }],
    counselor: false,
    tempAdmin: null,
  };
  const answers = {
    mine: () => (failMine && !minesTried++ ? [503, { code: 'UNAVAILABLE' }] : { duties }),
    'homeroom-class': () => ({
      classroom: room,
      students: [
        { uid: 's1', name: '가상 하나', label: '2학년 3반 1번', consent: true, recentCount: 1 },
        { uid: 's2', name: '가상 두리', label: '2학년 3반 2번', consent: true, recentCount: 0 },
      ],
    }),
    'homeroom-student': body => ({
      student: { uid: body.uid, name: '가상 하나', label: '2학년 3반 1번' },
      month: body.month,
      allowed: { first: '2026-11', last: '2026-12' },
      records: [
        {
          id: 'r1',
          date: body.month + '-10',
          color: '#257de0',
          colorName: '파랑',
          emotions: ['편안해요'],
          title: '가상 기록',
          body: '가상 내용',
          comments: [],
        },
      ],
      reflections: [],
    }),
    'homeroom-comment': body => {
      commentTries++;
      if (failFirstComment && commentTries === 1) return [503, { code: 'UNAVAILABLE' }];
      return {
        comment: { id: 'k' + commentTries, text: body.text, sticker: body.sticker, createdAt: 1 },
      };
    },
    'homeroom-summary': body => ({
      period: body.period,
      anchor: body.anchor,
      students: [{ uid: 's1', consent: true }],
      records: [{ id: 'r1', studentId: 's1', date: body.anchor, emotions: ['편안해요'] }],
    }),
    'subject-mood': body => ({
      classroom: other,
      days: body.days,
      range: { from: '2026-12-14', to: '2026-12-20' },
      total: 1,
      included: 1,
      distribution: [{ emotion: '편안해요', count: 1, students: 1 }],
      students: [],
    }),
  };
  const send = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const answer = answers[body.action]?.(body) ?? [403, { code: 'NOT_ALLOWED' }];
    const [status, data] = Array.isArray(answer) ? answer : [200, answer];
    return Response.json(data, { status });
  };
  const c = createStaffAccessController({
    getToken: async () => 'synthetic',
    send,
    now: () => Date.UTC(2026, 11, 20, 3),
    onChange: hint => {
      page.draw(renderDutyPage(screen, c.state));
      focusDutyResult(hint);
    },
  });
  return {
    c,
    page,
    show(next) {
      screen = next;
      page.draw(renderDutyPage(screen, c.state));
    },
  };
}
const studentButton = uid => `[data-duty-action="student"][data-uid="${uid}"]`;
const commentOpen = '[data-duty-action="comment-open"][data-record="r1"]';

test('기록 보기, the month buttons and 학생 목록 keep the keyboard focus on the screen', async () => {
  const { c, page, show } = dutyScreen();
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  show('homeroom');
  page.press(studentButton('s1'));
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  // The list is replaced by the record view at once; the view takes the focus while it loads.
  assert.equal(page.focused?.id, 'duty-detail');
  await flush();
  assert.equal(page.focused?.id, 'duty-detail');
  assert.match(page.html, /가상 기록/);
  // 이전 달: the month buttons are disabled while loading, so the record view keeps the focus.
  page.press('[data-duty-action="month"][data-step="-1"]');
  c.click({ dataset: { dutyAction: 'month', page: 'homeroom', step: '-1' } });
  assert.equal(page.focused?.id, 'duty-detail');
  await flush();
  assert.equal(c.state.homeroom.month, '2026-11');
  assert.equal(page.focused?.id, 'duty-detail');
  // 학생 목록: back to the same student's 기록 보기.
  page.press('[data-duty-action="close"]');
  c.click({ dataset: { dutyAction: 'close', page: 'homeroom' } });
  assert.equal(page.focused?.attrs['data-duty-action'], 'student');
  assert.equal(page.focused?.attrs['data-uid'], 's1');
});

test('sending, failing and closing a homeroom comment keep the focus beside that record', async () => {
  const { c, page, show } = dutyScreen({ failFirstComment: true });
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  show('homeroom');
  c.click({ dataset: { dutyAction: 'student', page: 'homeroom', uid: 's1' } });
  await flush();
  page.press(commentOpen);
  c.click({ dataset: { dutyAction: 'comment-open', record: 'r1' } });
  assert.equal(page.focused?.id, 'duty-comment-text');
  c.state.homeroom.drafts.set('r1', { text: '잘 읽었어요.', sticker: '' });
  // 소통 전하기 is pressed; it is disabled while sending, so the read-only text takes the focus.
  page.press('[type="submit"]');
  const form = { id: 'duty-comment-form', dataset: { record: 'r1' } };
  const sending = c.send(form);
  assert.match(page.html, /<button type="submit"[^>]* disabled/);
  assert.equal(page.focused?.id, 'duty-comment-text');
  await sending;
  // The first answer was lost: the form stays open with its text focused.
  assert.ok(c.state.homeroom.commentError);
  assert.equal(page.focused?.id, 'duty-comment-text');
  await c.send(form);
  // Sent: the form is gone, so the focus is on this record's 소통 남기기 again.
  assert.equal(c.state.homeroom.commentNotice, 'r1');
  assert.equal(page.focused?.attrs['data-duty-action'], 'comment-open');
  assert.equal(page.focused?.attrs['data-record'], 'r1');
  // 닫기 on an open form does the same.
  c.click({ dataset: { dutyAction: 'comment-open', record: 'r1' } });
  page.press('[data-duty-action="comment-cancel"]');
  c.click({ dataset: { dutyAction: 'comment-cancel' } });
  assert.equal(page.focused?.attrs['data-duty-action'], 'comment-open');
  assert.equal(page.focused?.attrs['data-record'], 'r1');
});

test('최근 30일 moves the focus to the mood region while it counts', async () => {
  const { c, page, show } = dutyScreen();
  c.ensure('mood');
  await flush();
  c.ensure('mood');
  await flush();
  show('mood');
  assert.match(page.html, /id="duty-mood" tabindex="-1"/);
  page.press('[data-duty-action="days"][data-days="30"]');
  c.click({ dataset: { dutyAction: 'days', days: '30' } });
  assert.equal(page.focused?.id, 'duty-mood');
  await flush();
  assert.equal(c.state.mood.days, 30);
  assert.equal(page.focused?.id, 'duty-mood');
  assert.match(page.html, /data-days="30" aria-pressed="true"/);
});

test('우리 반 한눈에 period, 이전 and 오늘 keep the focus on the overview while it counts', async () => {
  const { c, page, show } = dutyScreen();
  c.ensure('homeroom');
  await flush();
  c.ensure('homeroom');
  await flush();
  show('homeroom');
  await flush();
  show('homeroom');
  assert.match(page.html, /id="homeroom-overview" tabindex="-1"/);
  for (const [dataset, selector] of [
    [
      { dutyAction: 'summary-period', period: 'week' },
      '[data-duty-action="summary-period"][data-period="week"]',
    ],
    [
      { dutyAction: 'summary-step', step: '-1' },
      '[data-duty-action="summary-step"][data-step="-1"]',
    ],
    [{ dutyAction: 'summary-today' }, '[data-duty-action="summary-today"]'],
  ]) {
    page.press(selector);
    c.click({ dataset });
    // The pressed button is disabled while counting: the overview region has the focus.
    assert.equal(page.focused?.id, 'homeroom-overview', dataset.dutyAction);
    await flush();
    assert.equal(page.focused?.id, 'homeroom-overview', dataset.dutyAction);
  }
  assert.equal(c.state.homeroom.summary.period, 'week');
  assert.ok(c.state.homeroom.summary.data);
});

test('다시 불러오기 after a failed duty answer leaves the focus on the page region', async () => {
  const { c, page, show } = dutyScreen({ failMine: true });
  c.ensure('homeroom');
  await flush();
  show('homeroom');
  assert.ok(c.state.error);
  assert.match(page.html, /id="duty-homeroom" tabindex="-1"/);
  page.press('[data-duty-action="reload"][data-page="homeroom"]');
  c.click({ dataset: { dutyAction: 'reload', page: 'homeroom' } });
  assert.equal(page.focused?.id, 'duty-homeroom');
  await flush();
  assert.equal(c.state.loaded, true);
  assert.equal(page.focused?.id, 'duty-homeroom');
});

test('focus is moved only when it fell to the page, to the first control that can take it', () => {
  const page = fakePage();
  globalThis.document = page.document;
  page.draw(
    '<section id="duty-homeroom" tabindex="-1">' +
      '<select id="duty-class-homeroom" disabled></select>' +
      '<button type="button" id="other">다른 버튼</button></section>',
  );
  // A disabled control is skipped.
  focusDutyResult(['#duty-class-homeroom', '#duty-homeroom']);
  assert.equal(page.focused?.id, 'duty-homeroom');
  // A teacher who already moved on keeps their place.
  page.press('#other');
  focusDutyResult(['#duty-homeroom']);
  assert.equal(page.focused?.id, 'other');
  // No hint, nothing to do.
  page.draw('<div></div>');
  focusDutyResult(undefined);
  assert.equal(page.focused, null);
});
