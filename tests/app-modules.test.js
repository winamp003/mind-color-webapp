// Pure pieces moved out of src/main.js in stage 1 of docs/MAIN_JS_SPLIT_PLAN_20261210.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dataErrorMessage } from '../src/app/messages.js';
import { resolveRoute, activityPageFor, appNav, activeNavPage } from '../src/app/routes.js';
import { adminOverviewState } from '../src/app/admin-pages.js';
import {
  renderAccountControls,
  renderAppFrame,
  renderClassNotice,
  renderClassPicker,
  renderDataStatus,
  renderPrivacyNotice,
  renderProviderFeedback,
} from '../src/views/app-layout.js';
import { renderAdminAccessDenied } from '../src/views/admin-overview.js';

test('data errors map Firestore codes to fixed Korean messages', () => {
  assert.match(dataErrorMessage({ code: 'permission-denied' }), /접근할 권한이 없어요/);
  assert.match(dataErrorMessage({ code: 'firestore/unavailable' }), /서버에 연결할 수 없어요/);
  assert.match(dataErrorMessage({ code: 'network-request-failed' }), /서버에 연결할 수 없어요/);
  assert.match(dataErrorMessage({ code: 'failed-precondition' }), /색인을 확인해 주세요/);
  // An unknown code never shows the error's own text.
  assert.equal(
    dataErrorMessage({ code: 'internal', message: 'RAW_UPSTREAM_DETAIL' }),
    '요청을 완료하지 못했어요. 연결과 접근 권한을 확인해 주세요.',
  );
  assert.equal(
    dataErrorMessage({ message: '학급을 다시 선택해 주세요.' }),
    '학급을 다시 선택해 주세요.',
  );
  assert.equal(dataErrorMessage(null), '요청을 완료하지 못했어요.');
});

test('routes open only pages of the signed-in role and fall back to its home', () => {
  const off = { classes: false },
    on = { classes: true };
  assert.deepEqual(resolveRoute('#/student/records', 'student', off), {
    role: 'student',
    page: 'records',
    id: undefined,
  });
  assert.deepEqual(resolveRoute('#/student/record/r1', 'student', off), {
    role: 'student',
    page: 'record',
    id: 'r1',
  });
  for (const hash of ['#/teacher/overview', '#/student/unknown', '#/admin', '', '#/student'])
    assert.deepEqual(resolveRoute(hash, 'student', off), { role: 'student', page: 'home', id: '' });
  assert.deepEqual(resolveRoute('#/student/home', 'teacher', off), {
    role: 'teacher',
    page: 'overview',
    id: '',
  });
  assert.equal(resolveRoute('#/teacher/student/s1', 'teacher', off).id, 's1');
  // Signed out or not yet restored: treated as a student route.
  assert.equal(resolveRoute('#/student/chat', null, off).page, 'chat');
  assert.equal(resolveRoute('#/admin/classes', 'admin', on).page, 'classes');
  assert.equal(resolveRoute('#/admin/classes', 'admin', off).page, 'admin');
  assert.equal(resolveRoute('#/admin/research', 'admin', off).page, 'research');
  for (const page of ['color', 'emotion', 'photo', 'write', 'review', 'assist'])
    assert.equal(resolveRoute('#/student/' + page, 'student', off).page, page);
});

test('activity pages, menus and the current menu item', () => {
  assert.equal(activityPageFor('review'), 'write');
  assert.equal(activityPageFor('assist'), 'chat');
  assert.equal(activityPageFor('color'), 'color');
  assert.deepEqual(
    appNav({ role: 'student', classes: true }).map(([page]) => page),
    ['home', 'records', 'chat', 'worksheets'],
  );
  assert.deepEqual(
    appNav({ role: 'teacher', classes: true }).map(([page]) => page),
    ['overview', 'shared', 'alerts', 'worksheets'],
  );
  assert.deepEqual(
    appNav({ role: 'admin', classes: false }).map(([page]) => page),
    ['admin', 'users', 'research'],
  );
  assert.deepEqual(
    appNav({ role: 'admin', classes: true }).map(([page]) => page),
    ['admin', 'users', 'classes', 'research'],
  );
  assert.equal(activeNavPage('teacher', 'student'), 'shared');
  assert.equal(activeNavPage('teacher', 'feedback'), 'shared');
  assert.equal(activeNavPage('student', 'emotion'), 'home');
  assert.equal(activeNavPage('student', 'sharing'), 'records');
  assert.equal(activeNavPage('student', 'chat'), 'chat');
  assert.equal(activeNavPage('admin', 'users'), 'users');
  // 관리 이력 is the administrator's own 'history' page, not the student's 마음 달력 (마음 기록).
  for (const page of ['staff', 'consents', 'history'])
    assert.equal(activeNavPage('admin', page), page);
  assert.equal(activeNavPage('student', 'history'), 'records');
  assert.equal(activeNavPage('student', 'record'), 'records');
});

test('the administrator overview shows totals only from complete answers', () => {
  const approvals = { users: [{ uid: 'a' }, { uid: 'b' }], loading: false, error: '', cursor: '' };
  assert.deepEqual(
    adminOverviewState({ directoryCounts: { pending: 4 }, approvals, classList: null }),
    { pending: { count: 4 }, counts: { pending: 4 }, classes: null },
  );
  assert.deepEqual(
    adminOverviewState({ directoryCounts: null, approvals, classList: null }).pending,
    {
      count: 2,
      more: false,
      error: false,
    },
  );
  assert.equal(
    adminOverviewState({
      directoryCounts: null,
      approvals: { ...approvals, loading: true },
      classList: null,
    }).pending.count,
    null,
  );
  assert.deepEqual(
    adminOverviewState({
      directoryCounts: null,
      approvals: { ...approvals, cursor: 'next' },
      classList: null,
    }).pending,
    { count: 2, more: true, error: false },
  );
  const list = {
    listQuery: '',
    filters: { status: 'all' },
    listLoading: false,
    listError: '',
    page: 1,
    pageCount: 1,
    total: 3,
    classes: [
      { status: 'active', teacherCount: 1 },
      { status: 'active', teacherCount: 0 },
      { status: 'inactive', teacherCount: 0 },
    ],
  };
  assert.deepEqual(
    adminOverviewState({ directoryCounts: null, approvals, classList: list }).classes,
    {
      total: 3,
      active: 2,
      noTeacher: 1,
      error: false,
    },
  );
  assert.deepEqual(
    adminOverviewState({ directoryCounts: null, approvals, classList: { ...list, pageCount: 2 } })
      .classes,
    { total: 3, active: null, noTeacher: null, error: false },
  );
  assert.deepEqual(
    adminOverviewState({
      directoryCounts: null,
      approvals,
      classList: { ...list, listQuery: '가' },
    }).classes,
    { total: null, active: null, noTeacher: null, error: false },
  );
  assert.equal(
    adminOverviewState({ directoryCounts: null, approvals, classList: { ...list, listError: 'x' } })
      .classes.error,
    true,
  );
});

test('the app frame escapes user text and keeps its notices and controls', () => {
  assert.equal(renderProviderFeedback({ error: '', notice: '' }), '');
  assert.match(renderProviderFeedback({ error: '<b>', notice: 'x' }), /role="alert">&lt;b&gt;</);
  assert.match(renderProviderFeedback({ error: '', notice: '<i>' }), /role="status">&lt;i&gt;</);
  assert.match(renderDataStatus({ error: '<e>', loading: true }), /&lt;e&gt;.*불러오고 있어요/);
  assert.equal(renderDataStatus({ error: '', loading: false }), '');
  assert.match(
    renderPrivacyNotice({ role: 'student', page: 'home', noticeRead: false }),
    /dismiss-consent-notice/,
  );
  assert.equal(renderPrivacyNotice({ role: 'student', page: 'settings', noticeRead: false }), '');
  assert.equal(renderPrivacyNotice({ role: 'student', page: 'home', noticeRead: true }), '');
  assert.equal(renderPrivacyNotice({ role: 'teacher', page: 'overview', noticeRead: false }), '');
  const picker = renderClassPicker(
    [
      { id: 'c1', className: '<1반>' },
      { classId: 'c2', name: '2반', status: 'inactive' },
    ],
    'c2',
  );
  assert.match(picker, /<option value="c1" >&lt;1반&gt;<\/option>/);
  assert.match(picker, /<option value="c2" selected>2반 · 이전 학급\(철회 가능\)<\/option>/);
  assert.equal(renderClassPicker([], 'c1'), '');
  assert.equal(renderClassPicker(undefined, ''), '');
  assert.match(
    renderClassNotice({ role: 'student', classId: '', loading: false, error: '', consentEpoch: 0 }),
    /class-pending-note/,
  );
  assert.equal(
    renderClassNotice({ role: 'student', classId: '', loading: true, error: '', consentEpoch: 0 }),
    '',
  );
  assert.match(
    renderClassNotice({
      role: 'student',
      classId: 'c1',
      loading: false,
      error: '',
      consentEpoch: 2,
    }),
    /자동으로 공개되지 않아요/,
  );
  assert.equal(
    renderClassNotice({ role: 'teacher', classId: '', loading: false, error: '', consentEpoch: 3 }),
    '',
  );
  assert.match(renderAccountControls({ busy: true, googleLinked: false }), /Google 연결 중…/);
  assert.match(
    renderAccountControls({ busy: false, googleLinked: true }),
    /disabled>Google 연결됨/,
  );
  assert.match(
    renderAccountControls({ busy: false, googleLinked: false }),
    /data-action="google-link" >Google 계정 연결.*data-action="logout" >로그아웃/,
  );
  const frame = renderAppFrame({
    role: 'teacher',
    activePage: 'overview',
    nav: appNav({ role: 'teacher', classes: false }),
    accountName: 'teacher@example.test',
    accountControls: '[controls]',
    notices: '[notices]',
    content: '[content]',
    className: '가상 학급',
    classNotice: '',
    leaveDialog: '[leave]',
  });
  assert.ok(frame.startsWith('<div class="ui-preview">') && frame.endsWith('[leave]</div>'));
  assert.match(frame, /<main id="main-content" tabindex="-1">\[notices\]\[content\]<\/main>/);
  assert.match(frame, /\[controls\]/);
  assert.match(frame, /<dialog id="guide-dialog"/);
  assert.ok(frame.indexOf('</main>') < frame.indexOf('guide-dialog'));
  assert.match(
    renderAdminAccessDenied({ error: '<x>', loading: true }),
    /&lt;x&gt;.*disabled>관리자 권한 다시 확인/s,
  );
  assert.match(renderAdminAccessDenied({ error: '', loading: false }), /사용자 정보를 숨겼습니다/);
});
