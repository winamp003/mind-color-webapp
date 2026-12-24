import { renderAutomaticSettings } from '../views/auto-sharing.js';
// Drawing the real app: the full re-render of #app, the re-render that keeps focus, the saving
// lock, toasts and the administrator pages (moved unchanged from src/main.js, stage 3e).
// `app` is looked up once when the module loads; everything else runs only when called.
import { renderActivityLeaveDialog } from '../student-activities.js';
import { appState } from './state.js';
import { keepFilePicks } from '../file-picks.js';
import { hasGoogleProvider } from '../firebase/auth.js';
import { resolveRoute, appNav, activeNavPage } from './routes.js';
import { renderClassManagement, syncClassManagementDialog } from '../views/class-management.js';
import { renderLearningWorksheets, renderLearningConsent } from '../views/learning-worksheets.js';
import {
  renderAppFrame,
  renderAccountControls,
  renderClassNotice,
  renderClassPicker,
  renderDataStatus,
  renderNoTeacherClass,
  renderPrivacyNotice,
  renderProviderFeedback,
  renderRecordsLoading,
  renderTeacherAlertsInactive,
  renderTeacherDataError,
} from '../views/app-layout.js';
import { renderAdminDirectory } from '../views/admin-directory.js';
import {
  renderAccountManagement,
  syncAccountManagementDialog,
} from '../views/account-management.js';
import { renderConsentStart, renderAccountConsent } from '../views/consent.js';
import { renderChat } from '../views/chat.js';
import { renderResearch } from '../views/research.js';
import { renderResearchAdmin } from '../views/research-admin.js';
import { renderAuth, renderAdmin, syncApprovalFocus } from '../views/auth.js';
import {
  renderAdminOverview,
  renderAdminPageHeading,
  renderAdminAccessDenied,
} from '../views/admin-overview.js';
import { adminOverviewState } from './admin-pages.js';
import { renderClassRequests } from '../views/class-requests.js';
import { renderRosterAdmin } from '../views/roster-admin.js';
import { schoolInfoFirst } from '../class-requests.js';
import {
  renderStaffDuties,
  renderPaperConsents,
  renderStaffHistory,
} from '../views/staff-admin.js';
import { renderDutyPage } from '../views/staff-duties.js';
import { DUTY_PAGES } from '../staff-access.js';
import { setHelpRequestsMode, setStaffDutiesMode } from '../privacy-text.js';
import { renderExcellence, renderExcellenceAdmin } from '../views/excellence.js';
import { EXCELLENCE_PAGE } from '../excellence.js';
import { renderStudentHelp, renderHelpInbox } from '../views/help-requests.js';
import { renderExpressionSwitch } from '../views/expression-switch.js';
import { renderStudent } from '../views/student.js';
import { renderTeacher } from '../views/teacher.js';
import { researchContext, prepareActivity, summaryTargetDraft } from './student-activity.js';
import { renderMindSummary } from '../views/mind-summary.js';
import { visibleRecords } from './record-mutations.js';
import {
  aiConsent,
  noticePreference,
  worksheets,
  photoAnalysis,
  chat,
  admin,
  researchAdmin,
  adminDirectory,
  accountManagement,
  classManagement,
  classRequests,
  rosterAdmin,
  classComposition,
  research,
  studentStart,
  studentHistory,
  staffAdmin,
  staffAccess,
  helpRequests,
  excellence,
  helpRequestsAvailable,
  accountManagementAvailable,
  classManagementAvailable,
  staffDutiesAvailable,
} from './controllers.js';
const emptyAssignment = {
  id: '',
  title: '등록된 수행평가가 없어요',
  description: '승인된 학급에 활동이 등록되면 제출할 수 있어요.',
  dueDate: '',
};
export const app = document.querySelector('#app');
function renderAdminUserManagement() {
  const enabled = accountManagementAvailable();
  return (
    renderAdminDirectory(adminDirectory.state, {
      manage: enabled,
      currentUid: appState.session.user.uid,
    }) +
    (enabled
      ? renderAccountManagement(accountManagement.state)
      : '<p class="access-note">계정 관리가 꺼져 있어요. 역할 변경과 이용 중지·재활성화는 사용할 수 없어요.</p>') +
    rosterSection()
  );
}
// 학생 명렬 (가입·승인 개편 v2 2단계) belongs to class management and shows on the 사용자 page.
function rosterSection() {
  if (!classManagementAvailable()) return '';
  rosterAdmin.ensure();
  return renderRosterAdmin(rosterAdmin.state);
}
function renderAdminPage(page) {
  if (page === 'users')
    return renderAdmin(appState.session.user, admin.state, renderAdminUserManagement(), {
      heading: renderAdminPageHeading(
        '사용자',
        '가입한 사람을 승인하고, 역할과 사용 상태를 관리해요.',
      ),
    });
  if (page === 'classes' && classManagementAvailable())
    return (
      renderAdminPageHeading(
        '학급',
        '학급을 만들고, 담당 교사와 학생을 배정하고, 학년이 끝나면 정리해요.',
      ) + renderClassManagement(classManagement.state)
    );
  // <staff-admin-pages> Teacher duties, paper consent registry, 관리 이력 (ROLES_AND_FIRST_LOGIN).
  if (staffDutiesAvailable() && ['staff', 'consents', 'history'].includes(page)) {
    staffAdmin.ensure(page);
    if (page === 'staff')
      return (
        renderAdminPageHeading(
          '교사 업무',
          '담임·교과·상담·임시 관리자 업무를 정해요. 교사 역할은 그대로예요.',
        ) + renderStaffDuties(staffAdmin.state)
      );
    if (page === 'consents')
      return (
        renderAdminPageHeading('동의서', '학생에게 받은 종이 동의서를 학급별로 기록해요.') +
        renderPaperConsents(staffAdmin.state)
      );
    // 우수작 선정 결과, read-only for the administrator (추가 기능 3).
    excellence.ensureAdmin();
    return (
      renderAdminPageHeading(
        '관리 이력',
        '업무 배정, 동의서, 가입 승인, 기록 열람 이력을 확인해요.',
      ) +
      renderStaffHistory(staffAdmin.state) +
      renderExcellenceAdmin(excellence.state)
    );
  }
  // </staff-admin-pages>
  if (page === 'research')
    return (
      renderAdminPageHeading('연구 자료', '학생에게 보여줄 논문 근거를 확인하고 관리해요.') +
      renderResearchAdmin(researchAdmin.state)
    );
  return (
    renderAdminOverview({
      ...adminOverviewState({
        directoryCounts: adminDirectory.state.counts,
        approvals: admin.state,
        classList: classManagementAvailable() ? classManagement.state : null,
      }),
      research: true,
      directTasks: true,
    }) + renderClassRequests(classRequests.state)
  );
}
export function route() {
  return resolveRoute(location.hash, appState.session.role, {
    classes: classManagementAvailable(),
    staff: staffDutiesAvailable(),
  });
}
export function go(path) {
  if (location.hash === `#${path}`) render();
  else location.hash = path;
}
export function toast(message) {
  const node = document.querySelector('#toast');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(appState.toastTimeout);
  appState.toastTimeout = setTimeout(() => node.classList.remove('visible'), 5000);
}
export function syncMutationLock() {
  const feedback = document.querySelector('#feedback-form');
  const send = feedback?.querySelector('button[type=submit]');
  if (send) send.disabled = appState.mutationBusy || feedback.elements.feedback.disabled;
  const locked = Boolean(appState.mutationBusy && appState.savingRoute);
  const main = document.querySelector('#main-content');
  if (main) {
    main.inert = locked;
    if (locked) main.setAttribute('aria-busy', 'true');
    else main.removeAttribute('aria-busy');
  }
  for (const link of app.querySelectorAll('a[href^="#/"]')) {
    if (locked) {
      link.dataset.mutationLocked = 'true';
      link.setAttribute('aria-disabled', 'true');
      link.tabIndex = -1;
    } else if (link.dataset.mutationLocked) {
      delete link.dataset.mutationLocked;
      link.removeAttribute('aria-disabled');
      link.removeAttribute('tabindex');
    }
  }
}
export function render(focusMain = false) {
  // Student-facing privacy wording follows the staff-duty switch (src/privacy-text.js).
  setStaffDutiesMode(staffDutiesAvailable());
  setHelpRequestsMode(helpRequestsAvailable());
  if (classComposition.deferRender()) return false;
  if (appState.firebase.status !== 'ready' || !appState.session.user || !appState.session.role) {
    const status =
      appState.firebase.status !== 'ready'
        ? appState.firebase.status
        : appState.session.status === 'restoring'
          ? 'restoring'
          : appState.session.status === 'error'
            ? 'auth-error'
            : appState.session.user
              ? 'unassigned'
              : 'anonymous';
    keepFilePicks(app);
    app.innerHTML = renderAuth({
      status,
      error: appState.session.error || appState.loginError,
      busy: appState.loginBusy,
      user: appState.session.user,
      providerBusy: appState.providerBusy,
      providerError: appState.providerError,
      providerNotice: appState.providerNotice,
      requestPanel: status === 'unassigned' ? renderClassRequests(classRequests.state) : '',
      studentStartBusy: studentStart.state.busy,
      studentStartError: studentStart.state.error,
      demoAvailable: import.meta.env.DEV,
    });
    return;
  }
  prepareActivity();
  appState.renderedClassId = appState.repository?.classId || '';
  appState.renderedCanShare = Boolean(appState.repository?.canShare);
  const providerFeedback = renderProviderFeedback({
    error: appState.providerError,
    notice: appState.providerNotice,
  });
  const records = visibleRecords();
  worksheets.context({
    role: appState.session.role,
    classId: !appState.dataLoading && !appState.dataError ? appState.repository?.classId || '' : '',
    students: appState.repository?.students || [],
    sources:
      appState.session.role === 'student'
        ? records.filter(r => r.sharedForCurrentTeacher)
        : records.filter(r => r.shared && !r.autoShared),
  });
  worksheets.setActive(route().page === 'worksheets' || route().page === 'settings', route().page);
  if (route().page === 'worksheets') worksheets.ensureLoaded();
  if (route().page === 'history' && appState.session.role === 'student')
    studentHistory.ensureLoaded();
  if (appState.session.role === 'student') studentHistory.visit(route().page, route().id);
  // Teacher duties decide the duty menus; a duty page loads its own data (ROLES_AND_FIRST_LOGIN).
  if (appState.session.role === 'teacher' && staffDutiesAvailable())
    staffAccess.ensure(route().page);
  // 우수작 선정 loads only while the temporary administrator duty runs (the server checks again).
  if (
    appState.session.role === 'teacher' &&
    staffDutiesAvailable() &&
    route().page === EXCELLENCE_PAGE &&
    staffAccess.state.duties?.tempAdmin?.active
  )
    excellence.ensure();
  // Stage 8: the student help page and the teacher help list load their own data.
  if (['student', 'teacher'].includes(appState.session.role) && helpRequestsAvailable())
    helpRequests.ensure(route().page);
  const students = appState.repository?.students || [];
  const assignment = appState.repository?.assignment?.id
    ? appState.repository.assignment
    : emptyAssignment;
  const profileName =
    appState.repository?.profile?.displayName || appState.session.user.displayName || '학생';
  const className =
    appState.repository?.className ||
    appState.repository?.classes?.find(item => item.id === appState.repository.classId)
      ?.className ||
    '학급 배정 없음';
  const classNotice = renderClassNotice({
    role: appState.session.role,
    classId: appState.repository?.classId,
    loading: appState.dataLoading,
    error: appState.dataError,
    consentEpoch: appState.repository?.consentEpoch,
  });
  const classPicker = renderClassPicker(appState.repository?.classes, appState.repository?.classId);
  const { role, page, id } = route();
  const isTeacher = role === 'teacher';
  const isAdmin = role === 'admin';
  // Do not expose a choice until the initial account view can retain its focus.
  const consent = appState.dataLoading
    ? { ...aiConsent.state, ready: false, loading: true }
    : aiConsent.state;
  const privacyNotice =
    role === 'student'
      ? renderConsentStart(consent, page) +
        (consent.service
          ? renderPrivacyNotice({ role, page, noticeRead: noticePreference.state.noticeRead })
          : '')
      : '';
  const nav = appNav({
    role,
    classes: classManagementAvailable(),
    staff: staffDutiesAvailable(),
    duties: staffAccess.state.duties,
    help: helpRequestsAvailable(),
  });
  // A duty page works without a homeroom class (a subject teacher may have none).
  const dutyContent =
    isTeacher && staffDutiesAvailable() && DUTY_PAGES.includes(page)
      ? renderDutyPage(page, staffAccess.state)
      : isTeacher && staffDutiesAvailable() && page === EXCELLENCE_PAGE
        ? renderExcellence(excellence.state, { duty: staffAccess.state })
        : // Stage 8: the help list too (a counselor may have no homeroom class).
          isTeacher && page === 'alerts' && helpRequestsAvailable()
          ? renderHelpInbox(helpRequests.state.staff)
          : '';
  const activePage = activeNavPage(role, page);
  const teacherContent = !isTeacher
    ? ''
    : appState.dataError
      ? renderTeacherDataError()
      : page === 'alerts'
        ? renderTeacherAlertsInactive()
        : renderTeacher({
            page,
            records,
            students,
            assignment,
            selectedId: appState.teacherSelected,
            filter: appState.teacherFilter,
            query: appState.teacherQuery,
            dashboard: {
              ...appState.teacherDashboard,
              studentId: id || appState.teacherDashboard.studentId,
              alerts: null,
              demo: false,
            },
          });
  const requestPanel =
    (role === 'student' && ['home', 'settings'].includes(page)) ||
    (isTeacher && page === 'overview')
      ? renderClassRequests(classRequests.state)
      : '';
  // 내 학교 정보: while this school year's check is showing, the panel goes above the page.
  const panelFirst = Boolean(requestPanel) && schoolInfoFirst(classRequests.state);
  const accountControls = renderAccountControls({
    busy: appState.providerBusy,
    googleLinked: hasGoogleProvider(appState.session.user),
  });
  const savePlan =
    role === 'student'
      ? appState.repository?.sharingPlan?.(appState.activityPage, appState.draft)
      : null;
  // A file picker still open on the old page passes its choice on (src/file-picks.js).
  keepFilePicks(app);
  app.innerHTML = renderAppFrame({
    role,
    activePage,
    nav,
    accountName: appState.session.user.email || '',
    accountControls,
    notices:
      providerFeedback +
      privacyNotice +
      (isTeacher && appState.repository?.autoUnavailable
        ? '<p class="access-note" role="alert">자동 공유 기록을 확인하지 못해 숨겼어요. 연결과 학급 권한을 확인해 주세요.</p>'
        : '') +
      classPicker +
      renderDataStatus({ error: appState.dataError, loading: appState.dataLoading }),
    content:
      (panelFirst ? requestPanel : '') +
      (role === 'student' && page === 'chat'
        ? renderChat(chat.state, {
            activity: true,
            expressionPicker: appState.expressionPicker,
            expressionSwitch: renderExpressionSwitch('chat', appState.expressionDrafts),
            referencePanel: renderResearch(research.state, {
              ...researchContext(),
              attach: {
                attached: Boolean(chat.state.research),
                locked: Boolean(chat.state.continuation) && !chat.state.researchUsed,
                used: chat.state.researchUsed,
              },
            }),
            summaryPanel: renderMindSummary(chat.state.summary, {
              target: chat.state.summary ? summaryTargetDraft() : null,
            }),
            summaryAvailable: true,
            helpRequests: helpRequestsAvailable() ? 'open' : 'closed',
          })
        : role === 'student' && page === 'help'
          ? renderStudentHelp(helpRequests.state.student, { available: helpRequestsAvailable() })
          : role === 'student' && page === 'settings'
            ? renderAccountConsent(consent) +
              renderAutomaticSettings(consent, appState.repository?.autoScope) +
              renderLearningConsent(worksheets.state, consent.learning)
            : page === 'worksheets' && ['teacher', 'student'].includes(role)
              ? renderLearningWorksheets(worksheets.state)
              : isAdmin
                ? appState.adminDirectoryDenied
                  ? renderAdminAccessDenied({
                      error: adminDirectory.state.error,
                      loading: adminDirectory.state.loading,
                    })
                  : renderAdminPage(page)
                : !dutyContent &&
                    (appState.dataLoading ||
                      (isTeacher && appState.teacherClassRequest && !appState.dataError))
                  ? renderRecordsLoading()
                  : isTeacher && !appState.repository?.classId && !dutyContent
                    ? renderNoTeacherClass()
                    : isTeacher
                      ? dutyContent || teacherContent
                      : renderStudent({
                          page,
                          records,
                          draft: appState.draft,
                          expressionDrafts: appState.expressionDrafts,
                          expressionSwitch: renderExpressionSwitch(
                            appState.activityPage,
                            appState.expressionDrafts,
                          ),
                          recordId: id,
                          recordFilter: appState.recordFilter,
                          recordQuery: appState.recordQuery,
                          studentId: appState.session.user.uid,
                          studentName: profileName,
                          assignment,
                          canShare: Boolean(appState.repository?.canShare),
                          error: appState.draftError,
                          assistContent:
                            page === 'assist'
                              ? renderChat(chat.state, {
                                  embedded: true,
                                  expressionPicker: appState.expressionPicker,
                                  referencePanel: renderResearch(research.state),
                                })
                              : '',
                          photoAnalysis: photoAnalysis.state,
                          photoConsent: consent.photo,
                          teacherPermission: consent.teacher,
                          savePlan,
                          researchContent: renderResearch(research.state, researchContext()),
                          chatCompleted: appState.chatCompleted,
                          history: page === 'history' ? studentHistory.state : null,
                          fromHistory: studentHistory.cameFromCalendar(id),
                          helpRequests: helpRequestsAvailable() ? 'open' : 'closed',
                        })) +
      (panelFirst ? '' : requestPanel),
    className,
    classNotice,
    leaveDialog: renderActivityLeaveDialog({
      activity: appState.activityPage,
      error: appState.draftError,
      summaryConfirmed: chat.state.summary?.phase === 'confirmed',
    }),
  });
  // Bind the notice to this form. A later grant cannot turn an old save into a share.
  const editor = app.querySelector('#journal-save-form');
  if (editor) editor.displayedAutoGrant = savePlan?.grant ?? null;
  syncMutationLock();
  if (appState.activityLeaveTarget && !appState.mutationBusy)
    document.querySelector('#activity-leave-dialog')?.showModal();
  // Stage 7: the 마음 달력 leave question (an unsaved 마음 돌아보기), drawn only while it is asked.
  document.querySelector('#history-leave-dialog:not([open])')?.showModal();
  if (isAdmin && !appState.adminDirectoryDenied) syncApprovalFocus(admin.state);
  // <admin-confirmation-sync> tests/class-management-client.test.js runs this block on its own.
  if (isAdmin && !appState.adminDirectoryDenied) {
    if (accountManagementAvailable())
      syncAccountManagementDialog(accountManagement.state, {
        onCancel: () => accountManagement.cancelConfirmation(),
      });
    if (classManagementAvailable())
      syncClassManagementDialog(classManagement.state, {
        onCancel: () => classManagement.cancelConfirmation(),
      });
  }
  // </admin-confirmation-sync>
  if (focusMain && !appState.mutationBusy) {
    document.querySelector('#main-content').focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}
// keepControl: a late answer with no result to show (no focus hint) keeps a keyboard user on an
// id-less control too, found again by its tag and data-* attributes when exactly one matches.
// Without it (a redraw that answers the user's own action) a controller's focus hint decides.
export function renderPreservingFocus({ keepResearchForm = true, keepControl = false } = {}) {
  // A delayed student snapshot must not replace the search box mid-syllable.
  // The compositionend handler redraws with the latest state. Access changes win.
  const focused = document.activeElement;
  // The reason, the bulk reason, the list search box and a corrected name or number of a pending
  // request; the redraw runs on compositionend (src/class-requests.js).
  if (
    focused?.matches('#class-requests [data-request-field][data-composing="true"]') &&
    appState.session.role === 'admin' &&
    !appState.adminDirectoryDenied &&
    !classRequests.state.busy &&
    ([
      'bulkReason',
      'list-query',
      // 3C: a name, 출석번호 or subject typed in an approved account's box.
      'manage-name',
      'manage-number',
      'manage-subject-name',
    ].includes(focused.dataset.requestField) ||
      classRequests.state.requests.some(
        row => row.id === focused.dataset.id && row.status === 'pending',
      ))
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // <first-login-composition> A name typed on the first-login form keeps its Korean syllable. A
  // session change (role granted, sign-out, error) clears the pending state and redraws at once.
  if (
    focused?.matches('#class-requests [data-request-field][data-composing="true"]') &&
    appState.session.user &&
    !appState.session.role &&
    appState.session.status === 'unapproved' &&
    classRequests.state.role === 'pending' &&
    !classRequests.state.busy
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // Teacher search and subject names on the administrator staff pages (src/staff-admin.js).
  if (
    focused?.matches('[data-staff-field][data-composing="true"]') &&
    appState.session.role === 'admin' &&
    !appState.adminDirectoryDenied &&
    !staffAdmin.state.editor?.busy
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  if (
    focused?.id === 'record-search' &&
    focused.dataset.composing === 'true' &&
    appState.session.role === 'student' &&
    route().page === 'records' &&
    !appState.dataError &&
    appState.repository?.classId === appState.renderedClassId &&
    Boolean(appState.repository?.canShare) === appState.renderedCanShare &&
    !appState.mutationBusy
  )
    return;
  // 내 학교 정보: a name or subject typed while correcting it keeps its Korean syllable. A session
  // change (sign-out, another account or role) redraws at once.
  if (
    focused?.matches('#class-requests [data-request-field][data-composing="true"]') &&
    ['student', 'teacher'].includes(appState.session.role) &&
    classRequests.state.role === appState.session.role &&
    classRequests.state.info?.editing &&
    !classRequests.state.busy &&
    !classRequests.state.info.busy
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // 가입·승인 개편 v2 4단계: a new subject name on 내 수업 학급 keeps its Korean syllable. A session
  // change (sign-out, another account or role) redraws at once.
  if (
    focused?.matches(
      '#class-requests [data-request-field="subject-update-name"][data-composing="true"]',
    ) &&
    appState.session.role === 'teacher' &&
    classRequests.state.role === 'teacher' &&
    classRequests.state.subjectUpdate?.loaded &&
    !classRequests.state.subjectUpdate.busy
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // <student-reflection-composition> Stage 7: a late snapshot must not cut a Korean syllable in the
  // student's own "마음 돌아보기". The draft is kept as typed; the next render shows the rest.
  if (
    focused?.id === 'history-reflection-text' &&
    focused.dataset.composing === 'true' &&
    appState.session.role === 'student' &&
    route().page === 'history' &&
    !appState.dataError &&
    appState.repository?.classId === appState.renderedClassId &&
    Boolean(appState.repository?.canShare) === appState.renderedCanShare &&
    !appState.mutationBusy
  )
    return;
  // <excellence-composition> A late answer must not cut a Korean syllable in a 우수작 선정
  // criterion or note (src/excellence.js redraws on compositionend). Sign-out redraws at once.
  if (
    focused?.matches('[data-excellence-field][data-composing="true"]') &&
    ['teacher', 'admin'].includes(appState.session.role)
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // <teacher-comment-composition> Stage 7 add-on 1: a class snapshot must not cut a Korean
  // syllable in the teacher's comment. It redraws on compositionend (events.js). A withdrawn copy,
  // a class change, an error or a sending comment still redraws at once.
  if (
    focused?.id === 'teacher-feedback' &&
    focused.dataset.composing === 'true' &&
    appState.session.role === 'teacher' &&
    !appState.dataError &&
    appState.repository?.classId === appState.renderedClassId &&
    !appState.mutationBusy &&
    (appState.repository?.records || []).some(
      record => record.id === focused.closest('form')?.dataset.id,
    )
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // <homeroom-comment-composition> 우리 반 기록: the homeroom comment keeps its Korean syllable; the
  // redraw runs on compositionend (src/staff-access.js holdRender and input).
  if (appState.session.role === 'teacher' && staffAccess.holdRender(focused)) return;
  // <help-request-composition> Stage 8: a help request text keeps its Korean syllable; the redraw
  // runs on compositionend (src/help-requests.js). A session change redraws at once.
  if (
    focused?.matches('[data-help-field][data-composing="true"]') &&
    ['student', 'teacher'].includes(appState.session.role) &&
    !appState.mutationBusy
  ) {
    focused.dataset.renderDeferred = 'true';
    return;
  }
  // Keep an unchanged administrator editor through unrelated directory/class renders.
  // A controller draft, target, busy transition or session change always uses the new view.
  const researchForm =
    appState.session.role === 'admin' ? document.querySelector('#research-admin-form') : null;
  const researchDraft = researchAdmin.state.draft,
    researchTarget = researchAdmin.state.selectedId;
  const preserveResearchForm =
    keepResearchForm &&
    !appState.adminDirectoryDenied &&
    researchForm &&
    !researchForm.querySelector('fieldset')?.disabled;
  const active = document.activeElement;
  const id = active?.id;
  const position = active?.selectionStart;
  // The header links have no id. Late answers redraw the page several times right after login
  // (classes, duties, help requests), so keep a keyboard user on the same link, found by its
  // place and address (docs/FLAKY_NAV_FOCUS_20261222.md, tests/firebase-e2e/nav-focus.spec.js).
  const headerScope = id
    ? ''
    : active?.matches?.('.main-nav a[href^="#/"]')
      ? '.main-nav a[href^="#/"]'
      : active?.matches?.('a.brand[href^="#/"]')
        ? 'a.brand[href^="#/"]'
        : '';
  const headerHref = headerScope ? active.getAttribute('href') : '';
  // 우리 반 기록: a late 한눈에 answer must not take the keyboard off a 기록 보기 button
  // (docs/FLAKY_NAV_FOCUS_20261222.md, tests/firebase-e2e/homeroom-comments.spec.js).
  const control = keepControl && !id && !headerScope ? controlKey(active) : null;
  const log = document.querySelector('#chat-messages');
  const scrollTop = log?.scrollTop || 0;
  const atBottom = !log || log.scrollHeight - log.clientHeight - scrollTop < 32;
  // The approval queue and directory can finish loading between opening the
  // account menu and clicking Google link. Restore only its disclosure state.
  const openMenu = !appState.adminDirectoryDenied && app.querySelector('.account-menu[open]');
  const menuFocus =
    openMenu &&
    ['summary', '[data-action="google-link"]', '[data-action="logout"]'].find(
      selector => openMenu.querySelector(selector) === active,
    );
  const session = appState.sessionVersion;
  if (render() === false) return;
  if (openMenu && session === appState.sessionVersion && !appState.adminDirectoryDenied) {
    const menu = app.querySelector('.account-menu');
    if (menu) {
      menu.open = true;
      if (menuFocus) menu.querySelector(menuFocus)?.focus({ preventScroll: true });
    }
  }
  const nextResearchForm =
    appState.session.role === 'admin' ? document.querySelector('#research-admin-form') : null;
  if (
    preserveResearchForm &&
    nextResearchForm &&
    !nextResearchForm.querySelector('fieldset')?.disabled &&
    researchAdmin.state.draft === researchDraft &&
    researchAdmin.state.selectedId === researchTarget &&
    !researchAdmin.state.loading &&
    !researchAdmin.state.busy
  )
    nextResearchForm.replaceWith(researchForm);
  const nextLog = document.querySelector('#chat-messages');
  if (nextLog) nextLog.scrollTop = atBottom ? nextLog.scrollHeight : scrollTop;
  const next =
    (id && document.getElementById(id)) ||
    (id === 'research-cancel' && document.getElementById('research-search')) ||
    (headerScope &&
      Array.from(app.querySelectorAll(headerScope)).find(
        link => link.getAttribute('href') === headerHref,
      )) ||
    (control && sameControl(control));
  if (next) {
    next.focus({ preventScroll: true });
    if (
      typeof position === 'number' &&
      typeof next.setSelectionRange === 'function' &&
      (['text', 'search', 'url', 'tel', 'password'].includes(next.type) ||
        next.id === 'teacher-feedback' ||
        Boolean(next.dataset?.helpField && next.tagName === 'TEXTAREA'))
    )
      next.setSelectionRange(position, position);
  }
}
// The data-* attributes that name an id-less control; state flags are left out.
const transientData = name => name === 'data-composing' || name === 'data-render-deferred';
const controlData = node =>
  Array.from(node.attributes)
    .filter(a => a.name.startsWith('data-') && !transientData(a.name))
    .map(a => [a.name, a.value]);
function controlKey(node) {
  if (!node || node === document.body || !app.contains(node)) return null;
  if (!node.matches('button, a[href], input, select, textarea, summary')) return null;
  const data = controlData(node);
  return data.length ? { tag: node.tagName, data } : null;
}
// The redrawn control with the same tag and the same data-* attributes, only if it is the only one.
function sameControl({ tag, data }) {
  const found = Array.from(app.getElementsByTagName(tag)).filter(node => {
    const own = controlData(node);
    return (
      own.length === data.length && data.every(([name, value]) => node.getAttribute(name) === value)
    );
  });
  return found.length === 1 && !found[0].disabled ? found[0] : null;
}
// Puts focus back on the re-rendered button that has the same action and data.
export function restoreSelectionFocus(action, button) {
  const next = Array.from(app.querySelectorAll('[data-action]')).find(
    node =>
      node.dataset.action === action &&
      node.dataset.color === button.dataset.color &&
      node.dataset.emotion === button.dataset.emotion &&
      node.dataset.id === button.dataset.id,
  );
  next?.focus({ preventScroll: true });
}
