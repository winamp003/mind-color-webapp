// Pages each role may open, how a location hash becomes a page, and the menu of each role in the
// real app. Pure functions: the caller passes the hash, the signed-in role and whether class
// management is available. Moved unchanged out of src/main.js (MAIN_JS_SPLIT_PLAN stage 1).
import { adminNav } from '../views/admin-overview.js';
import { STUDENT_FLOW_PAGES } from '../student-flow.js';

export const routes = {
  student: [
    'chat',
    'home',
    ...STUDENT_FLOW_PAGES,
    'records',
    'record',
    'sharing',
    'settings',
    'worksheets',
  ],
  teacher: ['overview', 'shared', 'submissions', 'feedback', 'student', 'alerts', 'worksheets'],
};
// A page outside the role's allowed pages, or a hash for another role, opens the role's home.
export function resolveRoute(hash, sessionRole, { classes }) {
  const [, requestedRole, page, id] = hash.split('/');
  const role = sessionRole || 'student';
  const allowed = role === 'admin' ? adminNav({ classes }).map(([path]) => path) : routes[role];
  return requestedRole === role && allowed?.includes(page)
    ? { role, page, id }
    : { role, page: role === 'teacher' ? 'overview' : role === 'admin' ? 'admin' : 'home', id: '' };
}
// The activity a page belongs to: the review step edits the writing, the assist step is the chat.
export function activityPageFor(page) {
  return page === 'review' ? 'write' : page === 'assist' ? 'chat' : page;
}
export function appNav({ role, classes }) {
  return role === 'admin'
    ? adminNav({ classes })
    : role === 'teacher'
      ? [
          ['overview', 'users', '학급 현황'],
          ['shared', 'book', '학생 기록'],
          ['alerts', 'bell', '확인 필요 알림'],
          ['worksheets', 'document', '맞춤 학습지'],
        ]
      : [
          ['home', 'home', '홈'],
          ['records', 'book', '마음 기록'],
          ['chat', 'chat', 'AI 대화'],
          ['worksheets', 'document', '내 학습지'],
        ];
}
// The menu item shown as current: detail pages light up the list they belong to.
export function activeNavPage(role, page) {
  const isTeacher = role === 'teacher';
  const flow = STUDENT_FLOW_PAGES.includes(page);
  return isTeacher && ['student', 'submissions', 'feedback'].includes(page)
    ? 'shared'
    : !isTeacher && flow
      ? 'home'
      : ['record', 'sharing'].includes(page)
        ? 'records'
        : page;
}
