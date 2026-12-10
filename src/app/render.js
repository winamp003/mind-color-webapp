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
import { renderChat, renderAiConsentSettings } from '../views/chat.js';
import { renderResearch } from '../views/research.js';
import { renderResearchAdmin } from '../views/research-admin.js';
import { renderAuth, renderAdmin } from '../views/auth.js';
import {
  renderAdminOverview,
  renderAdminPageHeading,
  renderAdminAccessDenied,
} from '../views/admin-overview.js';
import { adminOverviewState } from './admin-pages.js';
import { renderStudent } from '../views/student.js';
import { renderTeacher } from '../views/teacher.js';
import {
  availableExpressionContext,
  researchContext,
  prepareActivity,
} from './student-activity.js';
import { visibleRecords } from './record-mutations.js';
import {
  aiConsent,
  worksheets,
  photoAnalysis,
  chat,
  admin,
  researchAdmin,
  adminDirectory,
  accountManagement,
  classManagement,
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
    }) + (enabled ? renderAccountManagement(accountManagement.state) : '')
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
  return renderAdminOverview({
    ...adminOverviewState({
      directoryCounts: adminDirectory.state.counts,
      approvals: admin.state,
      classList: classManagementAvailable() ? classManagement.state : null,
    }),
    research: true,
  });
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
      studentStartBusy: studentStart.state.busy,
      studentStartError: studentStart.state.error,
      demoAvailable: import.meta.env.DEV,
    });
    return;
  }
  if (!appState.dataLoading) prepareActivity();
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
        : records.filter(r => r.shared),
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
  const consent = aiConsent.state;
  const privacyNotice = renderPrivacyNotice({ role, page, noticeRead: consent.noticeRead });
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
  const accountControls = renderAccountControls({
    busy: appState.providerBusy,
    googleLinked: hasGoogleProvider(appState.session.user),
  });
  app.innerHTML = renderAppFrame({
    role,
    activePage,
    nav,
    accountName: appState.session.user.email || '',
    accountControls,
    notices:
      providerFeedback +
      privacyNotice +
      classPicker +
      renderDataStatus({ error: appState.dataError, loading: appState.dataLoading }),
    content:
      role === 'student' && page === 'chat'
        ? renderChat(chat.state, {
            activity: true,
            referencePanel: renderResearch(research.state, researchContext()),
          })
        : role === 'student' && page === 'settings'
          ? renderAiConsentSettings(consent) + renderLearningConsent(worksheets.state)
          : page === 'worksheets' && ['teacher', 'student'].includes(role)
            ? renderLearningWorksheets(worksheets.state)
            : isAdmin
              ? appState.adminDirectoryDenied
                ? renderAdminAccessDenied({
                    error: adminDirectory.state.error,
                    loading: adminDirectory.state.loading,
                  })
                : renderAdminPage(page)
              : appState.dataLoading
                ? renderRecordsLoading()
                : isTeacher && !appState.repository?.classId
                  ? renderNoTeacherClass()
                  : isTeacher
                    ? teacherContent
                    : renderStudent({
                        page,
                        records,
                        draft: appState.draft,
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
                                availableExpressionContext: availableExpressionContext(),
                                referencePanel: renderResearch(research.state),
                              })
                            : '',
                        returnToReview: appState.returningToReview,
                        photoAnalysis: photoAnalysis.state,
                        photoConsent: consent.photo,
                        researchContent: renderResearch(research.state, researchContext()),
                        chatCompleted: appState.chatCompleted,
                      }),
    className,
    classNotice,
    leaveDialog: renderActivityLeaveDialog({
      activity: appState.activityPage,
      error: appState.draftError,
    }),
  });
  syncMutationLock();
  if (appState.activityLeaveTarget && !appState.mutationBusy)
    document.querySelector('#activity-leave-dialog')?.showModal();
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
  if (render() === false) return;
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
