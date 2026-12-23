// Pages each role may open, how a location hash becomes a page, and the menu of each role in the
// real app. Pure functions: the caller passes the hash, the signed-in role and whether class
// management is available. Moved unchanged out of src/main.js (MAIN_JS_SPLIT_PLAN stage 1).
import { adminNav } from '../views/admin-overview.js';
import { STUDENT_FLOW_PAGES } from '../student-flow.js';
import { DUTY_PAGES, dutyNav } from '../staff-access.js';
import { EXCELLENCE_PAGE, excellenceNav } from '../excellence.js';

export const routes = {
  student: [
    'chat',
    'home',
    ...STUDENT_FLOW_PAGES,
    'records',
    'history',
    'record',
    'sharing',
    'settings',
    'worksheets',
    // Stage 8 도움 요청하기; it shows the contacts only while the feature is off.
    'help',
  ],
  teacher: ['overview', 'shared', 'submissions', 'feedback', 'student', 'alerts', 'worksheets'],
};
// A page outside the role's allowed pages, or a hash for another role, opens the role's home.
// staff: teacher duty pages (homeroom, mood, browse) and the administrator staff pages open only
// where the staff-duty feature is on; the duty pages check the duty themselves on the server.
export function resolveRoute(hash, sessionRole, { classes, staff = false }) {
  const [, requestedRole, page, id] = hash.split('/');
  const role = sessionRole || 'student';
  const allowed =
    role === 'admin'
      ? adminNav({ classes, staff }).map(([path]) => path)
      : role === 'teacher' && staff
        ? [...routes.teacher, ...DUTY_PAGES, EXCELLENCE_PAGE]
        : routes[role];
  return requestedRole === role && allowed?.includes(page)
    ? { role, page, id }
    : { role, page: role === 'teacher' ? 'overview' : role === 'admin' ? 'admin' : 'home', id: '' };
}
// The activity a page belongs to: the review step edits the writing, the assist step is the chat.
export function activityPageFor(page) {
  return page === 'review' ? 'write' : page === 'assist' ? 'chat' : page;
}
// duties: the signed-in teacher's current duties; only the menus for held duties are added.
// help: stage 8 help requests are on, so the teacher alerts page is the 도움 요청 list.
export function appNav({ role, classes, staff = false, duties = null, help = false }) {
  return role === 'admin'
    ? adminNav({ classes, staff })
    : role === 'teacher'
      ? [
          ['overview', 'users', '학급 현황'],
          ['shared', 'book', '학생 기록'],
          // 우수작 선정 shows only while the temporary administrator duty runs (추가 기능 3).
          ...(staff ? [...dutyNav(duties), ...excellenceNav(duties)] : []),
          ['alerts', 'bell', help ? '도움 요청' : '확인 필요 알림'],
          ['worksheets', 'document', '맞춤 학습지'],
        ]
      : [
          ['home', 'home', '홈'],
          ['records', 'book', '마음 기록'],
          ['chat', 'chat', 'AI 대화'],
          ['worksheets', 'document', '내 학습지'],
        ];
}
// The menu item shown as current: detail pages light up the list they belong to. Only the student's
// record, sharing and 마음 달력 (history) pages belong to 마음 기록; the administrator's own
// 관리 이력 page is also called 'history' and lights up itself.
export function activeNavPage(role, page) {
  const isTeacher = role === 'teacher';
  const flow = STUDENT_FLOW_PAGES.includes(page);
  return isTeacher && ['student', 'submissions', 'feedback'].includes(page)
    ? 'shared'
    : !isTeacher && flow
      ? 'home'
      : role === 'student' && ['record', 'sharing', 'history'].includes(page)
        ? 'records'
        : page;
}
