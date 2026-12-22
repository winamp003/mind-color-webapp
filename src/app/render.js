import { renderAutomaticSettings } from '../views/auto-sharing.js';
// Drawing the real app: the full re-render of #app, the re-render that keeps focus, the saving
// lock, toasts and the administrator pages (moved unchanged from src/main.js, stage 3e).
// `app` is looked up once when the module loads; everything else runs only when called.
import { renderActivityLeaveDialog } from '../student-activities.js';
import { appState } from './state.js';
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
  classComposition,
  research,
  studentStart,
  accountManagementAvailable,
  classManagementAvailable,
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
      : '<p class="access-note">계정 관리가 꺼져 있어요. 역할 변경과 이용 중지·재활성화는 사용할 수 없어요.</p>')
  );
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
  const nav = appNav({ role, classes: classManagementAvailable() });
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
  const accountControls = renderAccountControls({
    busy: appState.providerBusy,
    googleLinked: hasGoogleProvider(appState.session.user),
  });
  const savePlan =
    role === 'student'
      ? appState.repository?.sharingPlan?.(appState.activityPage, appState.draft)
      : null;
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
          })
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
              : appState.dataLoading ||
                  (isTeacher && appState.teacherClassRequest && !appState.dataError)
                ? renderRecordsLoading()
                : isTeacher && !appState.repository?.classId
                  ? renderNoTeacherClass()
                  : isTeacher
                    ? teacherContent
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
                      })) + requestPanel,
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
export function renderPreservingFocus({ keepResearchForm = true } = {}) {
  // A delayed student snapshot must not replace the search box mid-syllable.
  // The compositionend handler redraws with the latest state. Access changes win.
  const focused = document.activeElement;
  if (
    focused?.matches('[data-request-field="reason"][data-composing="true"]') &&
    appState.session.role === 'admin' &&
    !appState.adminDirectoryDenied &&
    !classRequests.state.busy &&
    classRequests.state.requests.some(
      row => row.id === focused.dataset.id && row.status === 'pending',
    )
  )
    return;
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
    (id === 'research-cancel' && document.getElementById('research-search'));
  if (next) {
    next.focus({ preventScroll: true });
    if (
      typeof position === 'number' &&
      typeof next.setSelectionRange === 'function' &&
      ['text', 'search', 'url', 'tel', 'password'].includes(next.type)
    )
      next.setSelectionRange(position, position);
  }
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
