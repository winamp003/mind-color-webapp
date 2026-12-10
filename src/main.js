import { createLearningWorksheetController } from './learning-worksheets.js';
import { renderLearningWorksheets, renderLearningConsent } from './views/learning-worksheets.js';
import './style.css';
import './ui-preview.css';
import './theme.css';
import { renderAppHeader, renderAppFooter } from './views/shell.js';
import { createAdminController } from './admin.js';
import { createAdminDirectoryController } from './admin-directory.js';
import { renderAdminDirectory } from './views/admin-directory.js';
import { createAccountManagementController } from './account-management.js';
import {
  renderAccountManagement,
  syncAccountManagementDialog,
} from './views/account-management.js';
import {
  createClassManagementController,
  bindClassManagement,
  bindClassManagementComposition,
} from './class-management.js';
import {
  renderClassManagement,
  syncClassManagementDialog,
  syncClassManagementDraft,
} from './views/class-management.js';
import { observeAccountSession } from './firebase/account-session.js';
import { createStudentStartController } from './student-start.js';
import { createChatController, normalizeExpressionContext } from './chat.js';
import { createPhotoAnalysisController } from './photo-analysis.js';
import { renderChat, renderAiConsentSettings } from './views/chat.js';
import { createResearchController } from './research.js';
import { renderResearch } from './views/research.js';
import { createResearchAdminController } from './research-admin.js';
import { renderResearchAdmin } from './views/research-admin.js';
import { createAiConsentStore } from './ai-consent.js';
import { dateKey } from './data.js';
import { newDraft, validateDraft, hasPersistentContent } from './domain.js';
import { initializeFirebase } from './firebase/client.js';
import {
  login,
  logout,
  observeSession,
  authErrorMessage,
  loginWithGoogle,
  linkGoogleAccount,
  hasGoogleProvider,
} from './firebase/auth.js';
import { createFirebaseRepository } from './firebase/repository.js';
import { renderAuth, renderAdmin } from './views/auth.js';
import { adminNav, renderAdminOverview, renderAdminPageHeading } from './views/admin-overview.js';
import { icon, flower, escapeHtml as esc, formatDate } from './ui.js';
import { STUDENT_FLOW_PAGES } from './student-flow.js';
import { readPhoto } from './photo.js';
import { renderStudent } from './views/student.js';
import { renderTeacher } from './views/teacher.js';
import { deletePrivateRecord } from './record-delete.js';
import {
  isStudentActivity,
  activityDraft,
  activityFingerprint,
  validateActivity,
  renderActivityLeaveDialog,
} from './student-activities.js';
import {
  getActivityResearchContext,
  toggleActivityResearch,
  searchActivityResearch,
} from './activity-research.js';
let firebase = { status: 'restoring' };
let session = { user: null, role: null, status: 'restoring' };
let authSession = null;
let accountSession = null;
let repository = null;
let sessionVersion = 0;
let loginBusy = false;
let loginError = '';
let providerBusy = false,
  providerError = '',
  providerNotice = '',
  providerRequest = 0;
let adminDirectoryDenied = false;
let dataError = '';
let dataLoading = false;
let renderedClassId = '';
let renderedCanShare = false;
let mutationBusy = false;
let savingRoute = '';
const photoPreviews = new Map();
const temporaryRecords = new Map();
const aiConsent = createAiConsentStore();
const feedbackDrafts = new Map();
const emptyAssignment = {
  id: '',
  title: '등록된 수행평가가 없어요',
  description: '승인된 학급에 활동이 등록되면 제출할 수 있어요.',
  dueDate: '',
};
function visibleRecords() {
  const records = (repository?.records || []).map(record => ({
    ...record,
    persistedFeedback: record.feedback || '',
    photo: session.role === 'student' ? photoPreviews.get(record.id) || '' : '',
    feedback: feedbackDrafts.has(record.id) ? feedbackDrafts.get(record.id) : record.feedback,
  }));
  return session.role === 'student' ? records.concat([...temporaryRecords.values()]) : records;
}
let draft = newDraft();
let returningToReview = false;
let draftError = '';
let activityKey = '',
  activityPage = '',
  activityBase = '',
  activityLastHash = '',
  activityLeaveTarget = '',
  activityGuardBypass = false,
  preparingActivity = false;
let chatCompleted = false,
  chatCompletedAtEntry = false,
  activityChatRequest = 0;
const photoDescriptions = new Map();
let teacherSelected = '';
let teacherFilter = 'all';
let teacherQuery = '';
let teacherDashboard = { period: 'week', anchor: dateKey(), studentId: '' };
let recordFilter = 'all';
let recordQuery = '';
let toastTimeout;
let photoBusy = false;
let photoRequest = 0;
let photoLoadAbort = null;
const app = document.querySelector('#app');
// The SDK refreshes expired tokens automatically. Forcing every worksheet call
// restarts live teacher snapshots and can cancel a valid request while sources
// are temporarily unconfirmed. The server still verifies revocation, current
// Auth role, class membership and consent on every request.
const worksheets = createLearningWorksheetController({
  getToken: async () => {
    if (!session.user || !['teacher', 'student'].includes(session.role))
      throw Error('AUTH_REQUIRED');
    return session.user.getIdToken();
  },
  onChange: () => {
    if (['worksheets', 'settings'].includes(route().page)) renderPreservingFocus();
  },
});
const getStudentToken = async () => {
  if (!session.user || session.role !== 'student') throw Error('학생 계정으로 로그인해 주세요.');
  return session.user.getIdToken(true);
};
const photoAnalysis = createPhotoAnalysisController({
  getToken: getStudentToken,
  onChange: () => {
    if (!preparingActivity && session.role === 'student' && route().page === 'photo')
      renderPreservingFocus();
  },
});
let hasDraftChatContext = false;
const chat = createChatController({
  getToken: getStudentToken,
  onChange: () => {
    if (!preparingActivity && ['chat', 'assist'].includes(route().page)) renderPreservingFocus();
  },
});
const getAdminToken = async () => {
  if (!session.user || session.role !== 'admin') throw Error('관리자 계정으로 로그인해 주세요.');
  return session.user.getIdToken(true);
};
const onAdminChange = () => {
  if (session.role === 'admin') renderPreservingFocus();
};
function denyAdminAccess(fromDirectory = false) {
  adminDirectoryDenied = true;
  admin.reset();
  researchAdmin.reset();
  accountManagement.reset();
  classManagement.reset();
  if (!fromDirectory) adminDirectory.reset();
  renderPreservingFocus();
}
const admin = createAdminController({
  getToken: getAdminToken,
  onChange: onAdminChange,
  onAccessDenied: () => denyAdminAccess(),
});
const researchAdmin = createResearchAdminController({
  getToken: getAdminToken,
  onChange: () => {
    if (session.role === 'admin') renderPreservingFocus({ keepResearchForm: false });
  },
  onAccessDenied: () => denyAdminAccess(),
});
const adminDirectory = createAdminDirectoryController({
  getToken: getAdminToken,
  onAccessDenied: () => denyAdminAccess(true),
  onChange: state => {
    if (session.role !== 'admin') return;
    if (adminDirectoryDenied && state.counts && !state.loading && !state.error) {
      adminDirectoryDenied = false;
      void admin.load();
    }
    renderPreservingFocus();
  },
});
const accountManagement = createAccountManagementController({
  getToken: getAdminToken,
  onChange: onAdminChange,
  onAccessDenied: () => denyAdminAccess(),
  onApplied: () => {
    if (session.role === 'admin' && !adminDirectoryDenied) {
      void adminDirectory.load({ refresh: true });
      void admin.load();
    }
  },
});
function accountManagementAvailable() {
  return firebase.emulator || import.meta.env.VITE_ACCOUNT_MANAGEMENT_ENABLED === 'true';
}
const classManagement = createClassManagementController({
  getToken: getAdminToken,
  onChange: (state, detail) => {
    if (session.role !== 'admin') return;
    if (detail?.inputOnly && !adminDirectoryDenied && syncClassManagementDraft(state)) return;
    renderPreservingFocus();
  },
  onAccessDenied: () => denyAdminAccess(),
  onApplied: () => {
    void adminDirectory.load({ refresh: true });
  },
});
function classManagementAvailable() {
  return firebase.emulator || import.meta.env.VITE_CLASS_MANAGEMENT_ENABLED === 'true';
}
bindClassManagement(app, classManagement);
const classComposition = bindClassManagementComposition(app, {
  getIdentity: () => (session.role === 'admin' && !adminDirectoryDenied ? session.user?.uid : ''),
  canDefer: () =>
    classManagementAvailable() &&
    !classManagement.state.busy &&
    !classManagement.state.confirming &&
    !classManagement.state.uncertain,
  onEnd: () => renderPreservingFocus(),
});
function startAuthSession() {
  accountSession?.stop();
  const checkAccess = accountManagementAvailable();
  accountSession = checkAccess ? observeAccountSession(firebase.db, acceptSession) : null;
  return observeSession(firebase.auth, accountSession?.accept || acceptSession, {
    includeAccess: checkAccess,
  });
}
function renderAdminUserManagement() {
  const enabled = accountManagementAvailable();
  return (
    renderAdminDirectory(adminDirectory.state, { manage: enabled, currentUid: session.user.uid }) +
    (enabled ? renderAccountManagement(accountManagement.state) : '')
  );
}
// Totals for the overview come only from complete server answers; partial pages show no number.
function adminOverviewState() {
  const counts = adminDirectory.state.counts || null,
    pendingList = admin.state.users || [];
  const pending = counts
    ? { count: counts.pending }
    : {
        count: admin.state.loading || admin.state.error ? null : pendingList.length,
        more: Boolean(admin.state.cursor),
        error: Boolean(admin.state.error),
      };
  if (!classManagementAvailable()) return { pending, counts, classes: null };
  const list = classManagement.state,
    unfiltered =
      !list.listQuery &&
      Object.values(list.filters || {}).every(value => !value || value === 'all');
  const complete =
    unfiltered && !list.listLoading && !list.listError && list.page === 1 && list.pageCount === 1;
  return {
    pending,
    counts,
    classes: {
      total: unfiltered && !list.listLoading && !list.listError ? list.total : null,
      active: complete ? list.classes.filter(item => item.status === 'active').length : null,
      noTeacher: complete
        ? list.classes.filter(item => item.status === 'active' && !item.teacherCount).length
        : null,
      error: Boolean(list.listError),
    },
  };
}
function renderAdminPage(page) {
  if (page === 'users')
    return renderAdmin(session.user, admin.state, renderAdminUserManagement(), {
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
  return renderAdminOverview({ ...adminOverviewState(), research: true });
}
function renderAdminAccessDenied() {
  return (
    `<section class="panel"><h1>운영자 권한을 확인해 주세요</h1>` +
    `<p class="access-note access-error" role="alert">` +
    `${esc(
      adminDirectory.state.error || '현재 관리자 권한을 확인할 수 없어 사용자 정보를 숨겼습니다.',
    )}` +
    `</p>` +
    `<button class="button secondary" data-action="directory-reload" ${adminDirectory.state.loading ? 'disabled' : ''}>관리자 권한 다시 확인</button>` +
    `</section>`
  );
}
const research = createResearchController({
  getToken: getStudentToken,
  onChange: () => {
    if (session.role === 'student' && isStudentActivity(currentActivityPage()))
      renderPreservingFocus();
  },
});
const studentStart = createStudentStartController({
  getIdentity: () => ({ uid: session.user?.uid, role: session.role, status: session.status }),
  refreshSession: () => authSession?.refresh({ preserveData: true }),
  onApproved: () => go('/student/home'),
  onChange: () => {
    if (session.user && !session.role) renderPreservingFocus();
  },
});
const routes = {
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
function availableExpressionContext() {
  return normalizeExpressionContext({
    emotions: draft.emotions,
    colorName: draft.colorName,
    statement: draft.body,
    photoDescription: photoAnalysis.confirmedDescription,
  });
}
function invalidateDraftChatContext() {
  if (!hasDraftChatContext) return;
  hasDraftChatContext = false;
  if (chat.state.continuation || chat.state.busy) chat.reset(false, { keepConsent: true });
  else chat.setExpressionContext(null);
}
function resetPhotoAnalysis(newDraft = false) {
  invalidateDraftChatContext();
  photoAnalysis.clear({ newDraft, notify: false });
}
function applyAiConsent() {
  const choices = aiConsent.state;
  chat.setConsent(choices.text);
  if (!choices.photo && photoAnalysis.state.phase !== 'idle') resetPhotoAnalysis();
}
function changeAiConsent(kind, checked) {
  if (kind === 'text' && !checked) activityChatRequest++;
  aiConsent.set(kind, checked);
  applyAiConsent();
  renderPreservingFocus();
}
function discardPhotoLoad() {
  photoLoadAbort?.abort();
  photoLoadAbort = null;
  if (photoBusy) {
    photoRequest++;
    photoBusy = false;
  }
}
function finishDraft() {
  resetPhotoAnalysis(true);
  discardPhotoLoad();
  draft = newDraft();
  returningToReview = false;
  draftError = '';
  activityKey = '';
  activityPage = '';
  activityBase = '';
  activityLeaveTarget = '';
}
function currentActivityPage() {
  const page = route().page;
  return page === 'review' ? 'write' : page === 'assist' ? 'chat' : page;
}
function researchContext() {
  return getActivityResearchContext({
    page: currentActivityPage(),
    draft,
    photoAnalysis: photoAnalysis.state,
  });
}
function prepareActivity() {
  const { page, id } = route(),
    kind = currentActivityPage();
  if (session.role !== 'student' || !isStudentActivity(kind)) {
    activityKey = '';
    activityPage = '';
    return;
  }
  const key = kind + '/' + (id || '');
  if (key === activityKey) return;
  activityKey = key;
  activityPage = kind;
  activityLastHash = location.hash;
  preparingActivity = true;
  try {
    if (kind !== 'chat') {
      resetPhotoAnalysis(true);
      draft = activityDraft({
        activity: kind,
        records: visibleRecords(),
        studentId: session.user.uid,
        recordId: id || '',
      });
      if (kind === 'photo' && id && photoDescriptions.has(id)) {
        photoAnalysis.writeDescription();
        photoAnalysis.setDescription(photoDescriptions.get(id));
        photoAnalysis.confirm();
      }
      activityBase = activityFingerprint(draft, kind, photoAnalysis.state.description);
    } else {
      if (chat.state.ended) chat.reset(false, { keepConsent: true });
      activityBase = JSON.stringify([chat.state.draft, chat.state.turns]);
      chatCompletedAtEntry = chatCompleted;
    }
  } finally {
    preparingActivity = false;
  }
}
function hasActivityChanges() {
  if (session.role !== 'student' || !activityKey) return false;
  if (activityPage === 'chat')
    return Boolean(
      chat.state.draft.trim() || chat.state.busy || (chat.state.turns > 0 && !chatCompleted),
    );
  return (
    activityFingerprint(draft, activityPage, photoAnalysis.state.description) !== activityBase ||
    photoBusy
  );
}
function navigateActivity(target) {
  activityLeaveTarget = '';
  activityGuardBypass = true;
  if (target === location.hash) {
    activityGuardBypass = false;
    render(true);
  } else location.hash = target;
}
function requestActivityLeave(target = '#/student/home') {
  if (mutationBusy) return;
  if (hasActivityChanges()) {
    activityLeaveTarget = target;
    render();
    return;
  }
  finishDraft();
  navigateActivity(target);
}
function finishChatActivity() {
  const completed = chat.state.turns > 0;
  const previouslyCompleted = chatCompleted;
  activityChatRequest++;
  research.reset({ keepConsent: true });
  hasDraftChatContext = false;
  chat.reset(true, { keepConsent: true });
  chatCompleted = previouslyCompleted || completed;
  finishDraft();
  navigateActivity('#/student/home');
}
function discardActivity() {
  const target = activityLeaveTarget || '#/student/home';
  if (activityPage === 'chat') {
    activityChatRequest++;
    chat.reset(true, { keepConsent: true });
    chatCompleted = chatCompletedAtEntry;
  }
  finishDraft();
  navigateActivity(target);
}
function saveLeavingActivity() {
  if (activityPage === 'chat') {
    finishChatActivity();
    return;
  }
  const form = document.querySelector('#journal-save-form');
  if (form) {
    activityLeaveTarget = '';
    document.querySelector('#activity-leave-dialog')?.close();
    form.requestSubmit();
  }
}

function route() {
  const [, requestedRole, page, id] = location.hash.split('/');
  const role = session.role || 'student';
  const allowed =
    role === 'admin'
      ? adminNav({ classes: classManagementAvailable() }).map(([path]) => path)
      : routes[role];
  return requestedRole === role && allowed?.includes(page)
    ? { role, page, id }
    : { role, page: role === 'teacher' ? 'overview' : role === 'admin' ? 'admin' : 'home', id: '' };
}
function go(path) {
  if (location.hash === `#${path}`) render();
  else location.hash = path;
}
function toast(message) {
  const node = document.querySelector('#toast');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => node.classList.remove('visible'), 5000);
}
function syncMutationLock() {
  const locked = Boolean(mutationBusy && savingRoute);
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
function render(focusMain = false) {
  if (classComposition.deferRender()) return false;
  if (firebase.status !== 'ready' || !session.user || !session.role) {
    const status =
      firebase.status !== 'ready'
        ? firebase.status
        : session.status === 'restoring'
          ? 'restoring'
          : session.status === 'error'
            ? 'auth-error'
            : session.user
              ? 'unassigned'
              : 'anonymous';
    app.innerHTML = renderAuth({
      status,
      error: session.error || loginError,
      busy: loginBusy,
      user: session.user,
      providerBusy,
      providerError,
      providerNotice,
      studentStartBusy: studentStart.state.busy,
      studentStartError: studentStart.state.error,
      demoAvailable: import.meta.env.DEV,
    });
    return;
  }
  if (!dataLoading) prepareActivity();
  renderedClassId = repository?.classId || '';
  renderedCanShare = Boolean(repository?.canShare);
  const providerFeedback = providerError
    ? `<p class="access-note access-error" role="alert">${esc(providerError)}</p>`
    : providerNotice
      ? `<p class="access-note" role="status">${esc(providerNotice)}</p>`
      : '';
  const records = visibleRecords();
  worksheets.context({
    role: session.role,
    classId: !dataLoading && !dataError ? repository?.classId || '' : '',
    students: repository?.students || [],
    sources:
      session.role === 'student'
        ? records.filter(r => r.sharedForCurrentTeacher)
        : records.filter(r => r.shared),
  });
  worksheets.setActive(route().page === 'worksheets' || route().page === 'settings', route().page);
  if (route().page === 'worksheets') worksheets.ensureLoaded();
  const students = repository?.students || [];
  const assignment = repository?.assignment?.id ? repository.assignment : emptyAssignment;
  const profileName = repository?.profile?.displayName || session.user.displayName || '학생';
  const className =
    repository?.className ||
    repository?.classes?.find(item => item.id === repository.classId)?.className ||
    '학급 배정 없음';
  const classNotice =
    (session.role === 'student' && !repository?.classId && !dataLoading && !dataError
      ? '<p class="access-note" id="class-pending-note">학급 미배정 · 개인 기록부터 시작해요. 학급·반·번호는 나중에 관리자가 배정해요. 공유와 제출은 학급 배정 후 직접 동의할 때만 가능해요.</p>'
      : '') +
    (session.role === 'student' && repository?.consentEpoch > 0
      ? '<p class="access-note">담당 교사 변경 전의 기록은 새 교사에게 자동으로 공개되지 않아요. 공유·제출 관리에서 현재 교사에게 공유할지 다시 확인해 주세요. 이전 제출 사본은 그대로 보존되며 새 활동에서 따로 제출할 수 있어요.</p>'
      : '');
  const classPicker = repository?.classes?.length
    ? `<label class="class-selector" for="class-selector"><span>승인된 학급</span>` +
      `<select id="class-selector">` +
      `${repository.classes
        .map(
          item =>
            `<option value="${esc(item.id || item.classId)}" ${
              (item.id || item.classId) === repository.classId ? 'selected' : ''
            }>` +
            `${esc(
              item.className || item.name || item.id || item.classId,
            )}${item.status === 'inactive' ? ' · 이전 학급(철회 가능)' : ''}` +
            `</option>`,
        )
        .join('')}` +
      `</select></label>`
    : '';
  const { role, page, id } = route();
  const isTeacher = role === 'teacher';
  const isAdmin = role === 'admin';
  const consent = aiConsent.state;
  const privacyNotice =
    role === 'student' && page !== 'settings' && !consent.noticeRead
      ? '<aside class="access-note privacy-notice" aria-label="개인정보 이용 안내">' +
        '<p>내 기록은 기본 비공개예요. AI를 사용할 때는 텍스트와 사진 전송을 각각 선택할 수 있어요.</p>' +
        '<a class="text-link" href="#/student/settings">개인정보와 AI 이용 안내</a>' +
        '<button type="button" class="button secondary small" data-action="dismiss-consent-notice">확인</button>' +
        '</aside>'
      : '';
  const nav = isAdmin
    ? adminNav({ classes: classManagementAvailable() })
    : isTeacher
      ? [
          ['overview', 'users', '학급 현황'],
          ['shared', 'book', '학생 기록'],
          ['alerts', 'chat', '확인 필요 알림'],
          ['worksheets', 'book', '맞춤 학습지'],
        ]
      : [
          ['home', 'home', '홈'],
          ['records', 'book', '마음 기록'],
          ['chat', 'chat', 'AI 대화'],
          ['worksheets', 'book', '내 학습지'],
        ];
  const flow = STUDENT_FLOW_PAGES.includes(page);
  const activePage =
    isTeacher && ['student', 'submissions', 'feedback'].includes(page)
      ? 'shared'
      : !isTeacher && flow
        ? 'home'
        : ['record', 'sharing'].includes(page)
          ? 'records'
          : page;
  const teacherContent = !isTeacher
    ? ''
    : dataError
      ? '<section class="panel empty-state"><h1>학급 데이터를 확인할 수 없어요</h1>' +
        '<p class="muted">서버에서 접근 권한과 기록을 확인할 때까지 통계와 학생 상세를 숨깁니다. 연결과 담당 학급 배정을 확인해 주세요.</p>' +
        '</section>'
      : page === 'alerts'
        ? '<section class="panel teacher-support-inactive"><h1>확인 필요 알림</h1>' +
          '<p class="access-note">알림 시범 기능은 실제 서비스에서 활성화되지 않았습니다.</p>' +
          '<p>비공개 기록이나 AI 대화를 자동으로 감시하지 않습니다. 전달 범위·사전 안내·학교 대응 절차·담당자·보존 기간을 확정한 뒤 별도 승인으로 적용합니다.</p>' +
          '<p class="principle-note">교사 알림만으로 긴급 대응이 보장되지 않습니다. 급한 도움이 필요하면 가까운 신뢰할 수 있는 성인에게 바로 알려 주세요.</p>' +
          '</section>'
        : renderTeacher({
            page,
            records,
            students,
            assignment,
            selectedId: teacherSelected,
            filter: teacherFilter,
            query: teacherQuery,
            dashboard: {
              ...teacherDashboard,
              studentId: id || teacherDashboard.studentId,
              alerts: null,
              demo: false,
            },
          });
  const accountControls =
    `<button class="button secondary small google-link-button" data-action="google-link" ${
      providerBusy || hasGoogleProvider(session.user) ? 'disabled' : ''
    }>` +
    `${
      providerBusy
        ? 'Google 연결 중…'
        : hasGoogleProvider(session.user)
          ? 'Google 연결됨'
          : 'Google 계정 연결'
    }` +
    `</button>` +
    `<button class="button secondary small" data-action="logout" ${providerBusy ? 'disabled' : ''}>로그아웃</button>`;
  app.innerHTML =
    `<div class="ui-preview">` +
    `${renderAppHeader({
      role,
      activePage,
      nav,
      accountName: session.user.email || '',
      accountControls,
    })}` +
    `<div class="app-layout ui-layout"><div class="workspace">` +
    `<main id="main-content" tabindex="-1">` +
    `${providerFeedback}${privacyNotice}${classPicker}${
      dataError ? `<p class="access-note access-error" role="alert">${esc(dataError)}</p>` : ''
    }${
      dataLoading ? '<p class="access-note" role="status">승인된 기록을 불러오고 있어요.</p>' : ''
    }${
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
              ? adminDirectoryDenied
                ? renderAdminAccessDenied()
                : renderAdminPage(page)
              : dataLoading
                ? '<section class="panel empty-state"><h1>기록을 준비하고 있어요</h1>' +
                  '<p class="muted">인증된 사용자와 승인된 학급 정보를 확인하고 있어요.</p></section>'
                : isTeacher && !repository?.classId
                  ? '<section class="panel empty-state"><h1>승인된 학급이 없어요</h1>' +
                    '<p class="muted">관리자에게 교사 배정을 요청해 주세요. 다른 학급의 기록에는 접근할 수 없습니다.</p></section>'
                  : isTeacher
                    ? teacherContent
                    : renderStudent({
                        page,
                        records,
                        draft,
                        recordId: id,
                        recordFilter,
                        recordQuery,
                        studentId: session.user.uid,
                        studentName: profileName,
                        assignment,
                        canShare: Boolean(repository?.canShare),
                        error: draftError,
                        assistContent:
                          page === 'assist'
                            ? renderChat(chat.state, {
                                embedded: true,
                                availableExpressionContext: availableExpressionContext(),
                                referencePanel: renderResearch(research.state),
                              })
                            : '',
                        returnToReview: returningToReview,
                        photoAnalysis: photoAnalysis.state,
                        photoConsent: consent.photo,
                        researchContent: renderResearch(research.state, researchContext()),
                        chatCompleted,
                      })
    }` +
    `</main>` +
    `${renderAppFooter({
      role,
      accountLabel: isAdmin ? '운영자' : isTeacher ? '교사' : '학생',
      className,
      classNotice,
    })}` +
    `</div></div><dialog id="guide-dialog" aria-labelledby="guide-title">` +
    `<form method="dialog">` +
    `<button class="dialog-close button ghost small" aria-label="안내 닫기">` +
    `${icon('close')}</button></form><span class="tiny-icon">${icon('leaf')}</span>` +
    `<h2 id="guide-title">내 마음의 주인은 나예요</h2>` +
    `<p>사진이나 색으로 감정을 단정하지 않아요. 나의 감정은 직접 선택하고 언제든 바꿀 수 있어요.</p>` +
    `<p>기록은 기본 비공개예요. 공유와 수행평가 제출은 각각 동의한 기록에만 적용되며, 두 항목을 모두 해제하면 현재 선택한 학급의 교사 화면에서 숨겨져요. 다른 학급의 동의는 학급을 바꿔 각각 확인해요.</p>` +
    `<p>감정의 종류나 긍정적인 정도로 점수를 매기지 않아요. 관찰하고 표현하며 돌아보는 과정을 함께 살펴봐요.</p>` +
    `<div class="principle-note"><strong>현재는 테스트 계정으로 이용해요.</strong>` +
    `<p>인증된 계정과 승인된 학급에 따라 접근을 제한합니다. 실제 학생 정보는 입력하지 마세요. 글·색·감정은 Firestore에 저장하며 사진 설명을 요청할 때 별도로 동의한 사진만 OpenAI로 보내요. 사진과 설명은 기록에 자동으로 저장되지 않아요. 사진 미리보기와 작성 중인 초안은 새로고침이나 로그아웃 시 사라집니다.</p>` +
    `</div></dialog>` +
    `${renderActivityLeaveDialog({ activity: activityPage, error: draftError })}` +
    `</div>`;
  syncMutationLock();
  if (activityLeaveTarget && !mutationBusy)
    document.querySelector('#activity-leave-dialog')?.showModal();
  // <admin-confirmation-sync> tests/class-management-client.test.js runs this block on its own.
  if (isAdmin && !adminDirectoryDenied) {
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
  if (focusMain && !mutationBusy) {
    document.querySelector('#main-content').focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}
function renderPreservingFocus({ keepResearchForm = true } = {}) {
  // Keep an unchanged administrator editor through unrelated directory/class renders.
  // A controller draft, target, busy transition or session change always uses the new view.
  const researchForm =
    session.role === 'admin' ? document.querySelector('#research-admin-form') : null;
  const researchDraft = researchAdmin.state.draft,
    researchTarget = researchAdmin.state.selectedId;
  const preserveResearchForm =
    keepResearchForm &&
    !adminDirectoryDenied &&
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
    session.role === 'admin' ? document.querySelector('#research-admin-form') : null;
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
app.addEventListener(
  'click',
  event => {
    const link = event.target.closest('a[href^="#/"]');
    if (
      link &&
      !mutationBusy &&
      link.getAttribute('href') !== location.hash &&
      hasActivityChanges()
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      requestActivityLeave(link.getAttribute('href'));
    }
  },
  true,
);
app.addEventListener(
  'cancel',
  event => {
    if (event.target.id === 'activity-leave-dialog') {
      event.preventDefault();
      activityLeaveTarget = '';
      render();
    }
  },
  true,
);
window.addEventListener('beforeunload', event => {
  if (hasActivityChanges()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
function persistenceMessage(persisted, success) {
  if (persisted) toast(success);
}
app.addEventListener('click', async event => {
  if (mutationBusy && event.target.closest('a[href^="#/"]')) {
    event.preventDefault();
    toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');
    return;
  }

  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'logout') {
    await endSession();
    return;
  }
  if (mutationBusy) {
    event.preventDefault();
    toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');
    return;
  }
  if (action === 'activity-home') {
    requestActivityLeave();
    return;
  }
  if (action === 'activity-chat-finish') {
    if (chat.state.draft.trim()) {
      requestActivityLeave();
    } else finishChatActivity();
    return;
  }
  if (action === 'activity-leave-cancel') {
    activityLeaveTarget = '';
    render();
    return;
  }
  if (action === 'activity-leave-discard') {
    discardActivity();
    return;
  }
  if (action === 'activity-leave-save') {
    saveLeavingActivity();
    return;
  }
  if (action === 'google-login') {
    await submitGoogleLogin();
    return;
  }
  if (action === 'google-link') {
    await connectGoogleAccount();
    return;
  }
  if (action === 'student-start') {
    if (!providerBusy) await studentStart.start();
    return;
  }
  if (action === 'refresh-role') {
    if (session.status !== 'restoring' && !studentStart.state.busy) await authSession?.refresh();
    return;
  }
  if (session.role === 'admin') {
    if (accountManagementAvailable() && !adminDirectoryDenied) {
      const operations = {
        'account-open-confirm': () => accountManagement.openConfirmation(),
        'account-cancel-confirm': () => accountManagement.cancelConfirmation(),
        'account-apply': () => accountManagement.apply(),
        'account-retry-apply': () => accountManagement.retryApply(),
        'account-recover': () => accountManagement.recover(button.dataset.operationId),
        'account-history-reload': () => accountManagement.loadHistory(),
        'account-history-next': () => accountManagement.loadHistory({ next: true }),
        'account-clear-target': () => accountManagement.clearTarget(),
      };
      if (action === 'account-management-open') {
        const user = adminDirectory.state.users.find(
          item => item.uid === button.dataset.uid && item.uid !== session.user.uid,
        );
        if (user) {
          accountManagement.selectTarget(user);
          document.getElementById('account-change-type')?.focus();
        }
        return;
      }
      if (Object.hasOwn(operations, action)) {
        await operations[action]();
        return;
      }
    }
    if (action === 'directory-reload' && !adminDirectory.state.loading)
      await adminDirectory.load({ refresh: true });
    if (action === 'directory-prev' && !adminDirectory.state.loading)
      await adminDirectory.load({ page: adminDirectory.state.page - 1 });
    if (action === 'directory-next' && !adminDirectory.state.loading)
      await adminDirectory.load({ page: adminDirectory.state.page + 1 });
    if (action === 'directory-approval') {
      const user = adminDirectory.state.users.find(
        item => item.uid === button.dataset.uid && item.approvalEligible,
      );
      if (user) {
        await admin.openTarget(user.uid);
        const target =
          document.querySelector('#approval-form') ||
          document.querySelector('#admin-approval-section');
        target?.scrollIntoView({ block: 'start', behavior: 'instant' });
        target?.querySelector('select,button')?.focus({ preventScroll: true });
      }
    }
    if (action === 'research-admin-load') await researchAdmin.load();
    if (action === 'research-admin-choose') researchAdmin.choose(button.dataset.id);
    if (action === 'research-admin-new') researchAdmin.choose('');
    if (action === 'research-admin-refresh')
      await researchAdmin.refresh(button.dataset.id, Number(button.dataset.version));
    if (action === 'research-admin-withdraw')
      await researchAdmin.withdraw(button.dataset.id, Number(button.dataset.version));
    if (action === 'admin-reload') await admin.load();
    if (action === 'admin-next') await admin.load(true);
    if (action === 'admin-select') admin.select(button.dataset.uid);
    if (action === 'admin-verify') await admin.verify(button.dataset.uid);
  }
  if (!session.user || !session.role || mutationBusy) return;
  if (action.startsWith('worksheet-')) {
    await worksheets.click(action, button);
    return;
  }
  if (
    action === 'research-toggle' &&
    session.role === 'student' &&
    isStudentActivity(currentActivityPage())
  ) {
    toggleActivityResearch(research, researchContext());
    return;
  }
  if (
    action === 'research-cancel' &&
    session.role === 'student' &&
    isStudentActivity(currentActivityPage())
  ) {
    research.cancel();
    return;
  }
  if (action === 'dismiss-consent-notice' && session.role === 'student') {
    aiConsent.markNoticeRead();
    renderPreservingFocus();
    return;
  }
  if (
    action === 'finish-without-record' &&
    session.role === 'student' &&
    route().page === 'review'
  ) {
    finishDraft();
    chat.reset(false, { keepConsent: true });
    go('/student/home');
    return;
  }
  if (session.role === 'student' && route().page === 'photo') {
    if (action === 'write-photo-description') {
      photoAnalysis.writeDescription();
      return;
    }
    if (action === 'analyze-photo') {
      if (!photoBusy && aiConsent.state.photo) {
        photoAnalysis.setConsent(true);
        await photoAnalysis.analyze(draft.photo);
      }
      return;
    }
    if (action === 'confirm-photo-description') {
      photoAnalysis.confirm();
      return;
    }
    if (action === 'edit-photo-description') {
      invalidateDraftChatContext();
      photoAnalysis.edit();
      return;
    }
    if (action === 'clear-photo-description') {
      invalidateDraftChatContext();
      photoAnalysis.clear();
      return;
    }
    if (action === 'skip-photo-analysis') {
      resetPhotoAnalysis();
      render();
      return;
    }
  }
  if (action === 'chat-reset') {
    activityChatRequest++;
    chatCompleted = false;
    research.reset({ keepConsent: true });
    hasDraftChatContext = false;
    chat.reset(false, { keepConsent: true });
    return;
  }
  if (action === 'chat-end') {
    finishChatActivity();
    return;
  }
  if (action === 'chat-cancel') {
    chat.cancel();
    return;
  }
  const restoreSelectionFocus = () => {
    const next = Array.from(app.querySelectorAll('[data-action]')).find(
      node =>
        node.dataset.action === action &&
        node.dataset.color === button.dataset.color &&
        node.dataset.emotion === button.dataset.emotion &&
        node.dataset.id === button.dataset.id,
    );
    next?.focus({ preventScroll: true });
  };
  if (action === 'start') {
    requestActivityLeave();
  }
  if (action === 'view-record') go(`/student/record/${button.dataset.id}`);
  if (action === 'delete-record') {
    const record = visibleRecords().find(
      item =>
        item.id === button.dataset.id && item.studentId === session.user.uid && !item.temporary,
    );
    if (!record) return toast('삭제할 개인 기록을 찾을 수 없어요.');
    if (record.shared || record.submitted) return toast('모든 공유와 제출을 먼저 철회해 주세요.');
    document.querySelector('#record-delete-dialog')?.showModal();
    return;
  }
  if (action === 'cancel-record-delete') {
    document.querySelector('#record-delete-dialog')?.close();
    return;
  }
  if (action === 'edit-record') {
    const record = visibleRecords().find(
      r => r.id === button.dataset.id && r.studentId === session.user.uid,
    );
    if (record) {
      const page = ['color', 'emotion', 'photo', 'write'].includes(button.dataset.page)
        ? button.dataset.page
        : record.temporary
          ? 'photo'
          : 'write';
      go('/student/' + page + '/' + encodeURIComponent(record.id));
    }
  }
  if (action === 'select-color') {
    invalidateDraftChatContext();
    draft.color = button.dataset.color;
    draft.colorName = button.dataset.name;
    render();
    restoreSelectionFocus();
  }
  if (action === 'toggle-emotion') {
    invalidateDraftChatContext();
    const label = button.dataset.emotion;
    if (draft.emotions.includes(label)) draft.emotions = draft.emotions.filter(x => x !== label);
    else if (draft.emotions.length < 7) draft.emotions.push(label);
    else toast('감정은 최대 7개까지 담을 수 있어요.');
    render();
    restoreSelectionFocus();
  }
  if (action === 'add-emotion') {
    const input = document.querySelector('#custom-emotion');
    const label = input.value.trim();
    if (!label) return toast('내 마음을 표현하는 말을 적어 주세요.');
    if (!draft.emotions.includes(label) && draft.emotions.length < 7) {
      invalidateDraftChatContext();
      draft.emotions.push(label);
    } else if (draft.emotions.length >= 7) return toast('감정은 최대 7개까지 담을 수 있어요.');
    render();
    document.querySelector('#custom-emotion')?.focus();
  }
  if (action === 'clear-color') {
    invalidateDraftChatContext();
    draft.color = '';
    draft.colorName = '';
    render();
  }
  if (['next-color', 'next-emotion', 'next-photo'].includes(action))
    document.querySelector('#journal-save-form')?.requestSubmit();
  if (action === 'skip-assist') {
    finishChatActivity();
  }
  if (action === 'review-edit' && STUDENT_FLOW_PAGES.includes(button.dataset.page)) {
    requestActivityLeave('#/student/' + button.dataset.page);
  }
  if (action === 'remove-photo') {
    resetPhotoAnalysis();
    discardPhotoLoad();
    photoRequest++;
    photoBusy = false;
    draft.photo = '';
    draft.photoName = '';
    render();
  }
  if (action === 'select-record') {
    teacherSelected = button.dataset.id;
    render();
    restoreSelectionFocus();
  }
  if (action === 'teacher-dashboard-home' && session.role === 'teacher') {
    teacherSelected = '';
    teacherDashboard.studentId = '';
    go('/teacher/overview');
    return;
  }
  if (
    action === 'teacher-select-student' &&
    session.role === 'teacher' &&
    repository?.students.some(student => student.id === button.dataset.studentId)
  ) {
    teacherSelected = '';
    teacherDashboard.studentId = button.dataset.studentId;
    go('/teacher/student/' + encodeURIComponent(button.dataset.studentId));
    return;
  }
  if (action === 'guide') document.querySelector('#guide-dialog').showModal();
});
app.addEventListener('input', event => {
  if (worksheets.input(event)) return;
  const target = event.target;
  if (session.role === 'admin' && target.id === 'admin-directory-search') {
    adminDirectory.setQuery(target.value);
    return;
  }
  if (target.id === 'color-meaning') {
    draft.colorName = target.value;
    return;
  }
  if (target.id === 'chat-input') {
    chatCompleted = false;
    chat.setDraft(target.value);
    document.querySelector('#chat-count').textContent = target.value.length;
  }
  if (target.id === 'photo-description') {
    photoAnalysis.setDescription(target.value);
    return;
  }
  if (target.id === 'journal-title') draft.title = target.value;
  if (target.id === 'journal-body') {
    if (draft.body !== target.value) invalidateDraftChatContext();
    draft.body = target.value;
    document.querySelector('#body-count').textContent = target.value.length;
  }
  if (target.id === 'teacher-search') {
    teacherQuery = target.value;
    renderPreservingFocus();
  }
  if (target.id === 'record-search') {
    recordQuery = target.value;
    renderPreservingFocus();
  }
  if (target.id === 'teacher-feedback')
    feedbackDrafts.set(target.closest('form').dataset.id, target.value);
});
app.addEventListener('change', async event => {
  if (await worksheets.change(event)) return;
  const target = event.target;
  if (session.role === 'admin') {
    if (accountManagementAvailable() && !adminDirectoryDenied) {
      if (target.id === 'account-change-type') {
        accountManagement.setChangeType(target.value);
        return;
      }
      if (target.id === 'account-next-role') {
        accountManagement.setRole(target.value);
        return;
      }
      if (target.id === 'account-next-disabled') {
        accountManagement.setDisabled(target.value === 'disabled');
        return;
      }
      if (target.id === 'account-change-reason') {
        accountManagement.setReason(target.value);
        return;
      }
    }
    const field = {
      'admin-directory-role': 'role',
      'admin-directory-status': 'status',
      'admin-directory-sort': 'sort',
      'admin-directory-direction': 'direction',
      'admin-directory-page-size': 'pageSize',
    }[target.id];
    if (field) {
      await adminDirectory.updateFilters({
        [field]: field === 'pageSize' ? Number(target.value) : target.value,
      });
      return;
    }
  }
  if (
    session.role === 'student' &&
    route().page === 'photo' &&
    target.id === 'photo-analysis-consent'
  ) {
    changeAiConsent('photo', target.checked);
    if (aiConsent.state.photo)
      document.querySelector('[data-action="analyze-photo"]')?.focus({ preventScroll: true });
    return;
  }
  if (
    session.role === 'student' &&
    route().page === 'assist' &&
    target.hasAttribute('data-expression-context')
  ) {
    const field = target.dataset.expressionContext,
      available = availableExpressionContext();
    if (!Object.hasOwn(available || {}, field)) return;
    const next = { ...chat.state.expressionContext };
    if (target.checked) next[field] = available[field];
    else delete next[field];
    hasDraftChatContext = Object.keys(next).length > 0;
    chat.setExpressionContext(next);
    return;
  }
  if (session.role === 'student' && isStudentActivity(currentActivityPage())) {
    if (target.id === 'research-topic') {
      research.setTopic(target.value);
      return;
    }
    if (target.id === 'research-consent') {
      research.setConsent(target.checked);
      return;
    }
  }
  if (target.id === 'approval-role' && session.role === 'admin') {
    admin.setRole(target.value);
    return;
  }
  if (target.id === 'approval-confirm' && session.role === 'admin') {
    admin.confirm(target.checked);
    return;
  }
  if (session.role === 'student' && target.id === 'chat-consent') {
    changeAiConsent('text', target.checked);
    if (aiConsent.state.text) document.querySelector('#chat-input')?.focus({ preventScroll: true });
    return;
  }
  if (session.role === 'student' && route().page === 'settings' && target.dataset.aiConsent) {
    changeAiConsent(target.dataset.aiConsent, target.checked);
    return;
  }
  if (target.id === 'class-selector') {
    if (hasActivityChanges()) {
      target.value = repository.classId;
      requestActivityLeave();
      return;
    }
    if (mutationBusy) {
      target.value = repository.classId;
      return;
    }
    resetPhotoAnalysis(true);
    chat.reset(false, { keepConsent: true });
    draft = newDraft();
    photoPreviews.clear();
    photoRequest++;
    photoBusy = false;
    feedbackDrafts.clear();
    teacherSelected = '';
    teacherDashboard.studentId = '';
    teacherQuery = '';
    teacherFilter = 'all';
    dataError = '';
    try {
      await repository.selectClass(target.value);
      render();
    } catch {
      dataError = '승인된 학급을 불러올 수 없어요.';
      render();
    }
    return;
  }
  if (target.id === 'custom-color') {
    invalidateDraftChatContext();
    draft.color = target.value.toUpperCase();
    draft.colorName = '내가 만든 색';
    render();
  }
  if (target.id === 'teacher-filter') {
    teacherFilter = target.value;
    render();
  }
  if (
    session.role === 'teacher' &&
    target.id === 'teacher-period' &&
    ['day', 'week', 'month'].includes(target.value)
  ) {
    teacherDashboard.period = target.value;
    teacherSelected = '';
    renderPreservingFocus();
  }
  if (session.role === 'teacher' && target.id === 'teacher-date') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(target.value)) {
      teacherDashboard.anchor = target.value;
      teacherSelected = '';
    }
    renderPreservingFocus();
  }
  if (target.id === 'record-filter') {
    recordFilter = target.value;
    render();
  }
  if (target.id === 'photo-file' || target.id === 'camera-file') {
    const file = target.files?.[0];
    target.value = '';
    if (file) loadPhoto(file);
  }
});
app.addEventListener('keydown', event => {
  const input = event.target;
  if (
    input.id !== 'chat-input' ||
    event.key !== 'Enter' ||
    event.shiftKey ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.isComposing ||
    event.keyCode === 229
  )
    return;
  event.preventDefault();
  if (event.repeat) return;
  if (!input.readOnly && !input.disabled && !chat.state.busy) input.form.requestSubmit();
});
window.addEventListener('storage', event => {
  if (session.role === 'student' && aiConsent.ownsStorageKey(event.key)) {
    applyAiConsent();
    renderPreservingFocus();
  }
});
app.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'account-change-preview-form') {
    event.preventDefault();
    if (session.role === 'admin' && !adminDirectoryDenied && accountManagementAvailable())
      await accountManagement.preview();
    return;
  }
  if (form.id === 'admin-directory-search-form') {
    event.preventDefault();
    if (session.role === 'admin' && !adminDirectory.state.loading)
      await adminDirectory.load({ page: 1 });
    return;
  }
  if (form.id === 'research-search-form') {
    event.preventDefault();
    if (session.role === 'student' && isStudentActivity(currentActivityPage())) {
      const pending = searchActivityResearch(research, researchContext());
      if (research.state.busy)
        document.querySelector('#research-cancel')?.focus({ preventScroll: true });
      await pending;
    }
    return;
  }
  if (form.id === 'research-admin-form') {
    event.preventDefault();
    if (session.role === 'admin') await researchAdmin.submit(new FormData(form));
    return;
  }
  if (form.id === 'chat-form') {
    event.preventDefault();
    if (session.role !== 'student') return;
    const chatSessionVersion = sessionVersion,
      chatSessionUid = session.user?.uid,
      chatRequest = ++activityChatRequest;
    chat.setConsent(aiConsent.state.text);
    const previousTurns = chat.state.turns;
    chatCompleted = false;
    const pending = chat.send();
    document.querySelector('#chat-input')?.focus({ preventScroll: true });
    await pending;
    if (
      chatRequest !== activityChatRequest ||
      chatSessionVersion !== sessionVersion ||
      session.role !== 'student' ||
      session.user?.uid !== chatSessionUid
    )
      return;
    if (chat.state.ended) {
      chatCompleted = previousTurns > 0;
      research.reset({ keepConsent: true, notify: true });
      hasDraftChatContext = false;
      finishDraft();
      navigateActivity('#/student/home');
    }
    return;
  }
  if (form.id === 'approval-form') {
    event.preventDefault();
    if (session.role === 'admin') {
      await admin.approve();
      if (session.role === 'admin' && !admin.state.error)
        await adminDirectory.load({ refresh: true });
    }
    return;
  }
  if (form.id === 'login-form') {
    event.preventDefault();
    await submitLogin(form);
    return;
  }
  if (form.id === 'journal-form') {
    event.preventDefault();
    if (!session.user || session.role !== 'student') return;
    document.querySelector('#journal-save-form')?.requestSubmit();
    return;
  }
  if (form.id.startsWith('worksheet-')) {
    event.preventDefault();
    if (session.user && repository && !mutationBusy) await worksheets.submit(form);
    return;
  }
  if (
    !['journal-save-form', 'sharing-form', 'feedback-form', 'record-delete-form'].includes(form.id)
  )
    return;
  event.preventDefault();
  if (!session.user || !repository || mutationBusy) return;
  const version = sessionVersion;
  mutationBusy = true;
  const savedEditor = ['journal-save-form', 'record-delete-form'].includes(form.id)
    ? document.querySelector('#main-content')
    : null;
  if (form.id === 'record-delete-form') form.closest('dialog')?.close();
  if (savedEditor) {
    savingRoute = location.hash;
    syncMutationLock();
  }
  const submitButton = form.querySelector('button[type=submit]');
  if (submitButton) submitButton.disabled = true;
  try {
    if (form.id === 'journal-save-form') {
      const kind = activityPage || form.dataset.activity || 'write';
      const removingPhoto = kind === 'photo' && draft.id && !draft.photo;
      const validation = removingPhoto ? '' : validateActivity(draft, kind);
      if (validation) {
        draftError = validation;
        renderPreservingFocus();
        return;
      }
      if (photoBusy) {
        draftError = '사진을 준비한 뒤 다시 보관해 주세요.';
        renderPreservingFocus();
        return;
      }
      const savedDraft = structuredClone(draft);
      if (kind === 'photo') {
        const existing = repository.records.find(
          record => record.id === savedDraft.id && record.studentId === session.user.uid,
        );
        const id = savedDraft.id || crypto.randomUUID();
        if (existing) {
          if (savedDraft.photo) photoPreviews.set(id, savedDraft.photo);
          else photoPreviews.delete(id);
        } else if (savedDraft.photo)
          temporaryRecords.set(id, {
            ...newDraft(),
            id,
            studentId: session.user.uid,
            photo: savedDraft.photo,
            temporary: true,
            shared: false,
            submitted: false,
            feedback: '',
          });
        else temporaryRecords.delete(id);
        if (photoAnalysis.confirmedDescription && savedDraft.photo)
          photoDescriptions.set(id, photoAnalysis.confirmedDescription);
        else photoDescriptions.delete(id);
        finishDraft();
        navigateActivity('#/student/home');
        toast('사진은 이 탭에만 보관해요. 새로고침하면 사라져요.');
        return;
      }
      if (!hasPersistentContent(savedDraft)) {
        if (savedDraft.id && !savedDraft.temporary) return;
        const id = savedDraft.id || crypto.randomUUID();
        temporaryRecords.set(id, {
          ...savedDraft,
          id,
          studentId: session.user.uid,
          temporary: true,
          shared: false,
          submitted: false,
          feedback: '',
        });
        finishDraft();
        navigateActivity('#/student/home');
        toast('이 탭에서만 사진을 볼 수 있어요.');
        return;
      }
      const result = await repository.save({
        ...savedDraft,
        id: savedDraft.temporary ? '' : savedDraft.id,
      });
      if (version !== sessionVersion) return;
      if (savedDraft.temporary) temporaryRecords.delete(savedDraft.id);
      if (savedDraft.photo) photoPreviews.set(result.record.id, savedDraft.photo);
      else photoPreviews.delete(result.record.id);
      finishDraft();
      navigateActivity('#/student/home');
      persistenceMessage(result.persisted, '나만 볼 수 있는 기록으로 저장했어요.');
    }
    if (form.id === 'sharing-form') {
      const current = repository.records.find(
        r => r.id === form.dataset.id && r.studentId === session.user.uid,
      );
      if (!current) throw new Error('기록을 찾을 수 없어요.');
      const result = await repository.setVisibility(current.id, {
        shared: form.elements.shared.checked,
        submitted: form.elements.submitted.checked,
      });
      if (version !== sessionVersion) return;
      render();
      persistenceMessage(result.persisted, '공유 범위를 저장했어요.');
    }
    if (form.id === 'record-delete-form') {
      const recordId = form.dataset.id;
      const current = repository.records.find(
        record => record.id === recordId && record.studentId === session.user.uid,
      );
      if (!current) throw new Error('삭제할 개인 기록을 찾을 수 없어요.');
      if (current.shared || current.submitted)
        throw new Error('모든 공유와 제출을 먼저 철회해 주세요.');
      await deletePrivateRecord({ recordId, getToken: getStudentToken });
      if (version !== sessionVersion) return;
      await repository.refresh();
      if (version !== sessionVersion) return;
      photoPreviews.delete(recordId);
      photoDescriptions.delete(recordId);
      temporaryRecords.delete(recordId);
      feedbackDrafts.delete(recordId);
      if (draft.id === recordId) finishDraft();
      savingRoute = '';
      go('/student/records');
      toast('개인 기록을 삭제했어요. 삭제한 기록은 복구할 수 없어요.');
    }
    if (form.id === 'feedback-form') {
      const persisted = await repository.feedback(form.dataset.id, form.elements.feedback.value);
      if (version !== sessionVersion) return;
      feedbackDrafts.delete(form.dataset.id);
      render();
      persistenceMessage(persisted, '학생에게 피드백을 전했어요.');
    }
  } catch (error) {
    if (version === sessionVersion) {
      draftError = dataErrorMessage(error);
      toast(draftError);
      renderPreservingFocus();
    }
  } finally {
    // A previous account's late response must not release the current mutation.
    if (version === sessionVersion) {
      savingRoute = '';
      mutationBusy = false;
      syncMutationLock();
      if (submitButton?.isConnected) submitButton.disabled = false;
    }
  }
});
async function loadPhoto(file) {
  discardPhotoLoad();
  resetPhotoAnalysis();
  const cancellation = new AbortController();
  photoLoadAbort = cancellation;
  const targetDraft = draft,
    request = ++photoRequest;
  photoBusy = true;
  toast('사진을 준비하고 있어요.');
  try {
    const photo = await readPhoto(file, { signal: cancellation.signal });
    if (draft === targetDraft && request === photoRequest) {
      Object.assign(draft, photo);
      render();
      toast('사진을 담았어요.');
    }
  } catch (error) {
    if (draft === targetDraft && request === photoRequest) toast(error.message);
  } finally {
    if (request === photoRequest) {
      photoBusy = false;
      photoLoadAbort = null;
    }
  }
}

document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#main-content').focus();
});
window.addEventListener('hashchange', () => {
  if (mutationBusy && savingRoute && location.hash !== savingRoute) {
    history.replaceState(null, '', savingRoute);
    toast('저장 중에는 현재 화면에서 기다려 주세요.');
    return;
  }
  if (
    !activityGuardBypass &&
    activityLastHash &&
    location.hash !== activityLastHash &&
    hasActivityChanges()
  ) {
    const target = location.hash;
    history.replaceState(null, '', activityLastHash);
    activityLeaveTarget = target;
    render();
    return;
  }
  activityGuardBypass = false;
  const page = route().page;
  if (page !== 'photo') {
    discardPhotoLoad();
    photoAnalysis.cancel({ notify: false });
  }
  if (page !== 'assist') invalidateDraftChatContext();
  research.reset({ keepConsent: true });
  if (!['chat', 'assist'].includes(page)) chat.cancel();
  render(true);
});

if (!location.hash) history.replaceState(null, '', '#/student/home');
render();

function dataErrorMessage(error) {
  if (error?.code?.includes('permission-denied'))
    return '이 기록이나 학급에 접근할 권한이 없어요. 관리자에게 배정을 확인해 주세요.';
  if (error?.code?.includes('unavailable') || error?.code?.includes('network'))
    return '서버에 연결할 수 없어요. 연결을 확인한 뒤 다시 시도해 주세요.';
  if (error?.code?.includes('failed-precondition'))
    return '데이터 설정이나 색인을 확인해 주세요. 관리자에게 문의해 주세요.';
  return error?.code
    ? '요청을 완료하지 못했어요. 연결과 접근 권한을 확인해 주세요.'
    : error?.message || '요청을 완료하지 못했어요.';
}

function clearSessionData() {
  discardPhotoLoad();
  adminDirectoryDenied = false;
  adminDirectory.reset();
  accountManagement.reset();
  classManagement.reset();
  studentStart.reset();
  admin.reset();
  research.reset();
  researchAdmin.reset();
  resetPhotoAnalysis(true);
  chat.reset();
  aiConsent.bind(null);
  temporaryRecords.clear();
  photoDescriptions.clear();
  chatCompleted = false;
  chatCompletedAtEntry = false;
  activityKey = '';
  activityPage = '';
  activityBase = '';
  activityLastHash = '';
  activityLeaveTarget = '';
  activityGuardBypass = false;
  repository?.stop();
  repository = null;
  draft = newDraft();
  returningToReview = false;
  draftError = '';
  photoRequest++;
  photoBusy = false;
  photoPreviews.clear();
  feedbackDrafts.clear();
  worksheets.reset();
  teacherSelected = '';
  teacherFilter = 'all';
  teacherQuery = '';
  teacherDashboard = { period: 'week', anchor: dateKey(), studentId: '' };
  recordFilter = 'all';
  recordQuery = '';
  dataError = '';
  dataLoading = false;
  mutationBusy = false;
  savingRoute = '';
}
async function acceptSession(next) {
  if (session.user?.uid !== next.user?.uid) resetProviderState();
  if (
    session.user?.uid === next.user?.uid &&
    session.role === next.role &&
    (repository ||
      next.role === 'admin' ||
      (session.status === 'unapproved' && next.status === 'unapproved'))
  ) {
    session = { ...next };
    renderPreservingFocus();
    return;
  }
  const version = ++sessionVersion;
  clearSessionData();
  session = { ...next };
  if (next.user && next.role === 'student') chat.setConsent(aiConsent.bind(next.user.uid).text);
  loginBusy = false;
  loginError = next.error || '';
  if (!next.user || !next.role) {
    render();
    return;
  }
  if (next.role === 'admin') {
    if (!['#/admin/users', '#/admin/classes', '#/admin/research'].includes(location.hash))
      history.replaceState(null, '', '#/admin');
    render();
    void admin.load();
    void adminDirectory.load();
    if (classManagementAvailable()) void classManagement.loadList();
    return;
  }
  if (!location.hash.startsWith('#/' + next.role + '/'))
    history.replaceState(
      null,
      '',
      '#/' + next.role + '/' + (next.role === 'teacher' ? 'overview' : 'home'),
    );
  dataLoading = true;
  const activeRepository = createFirebaseRepository({
    db: firebase.db,
    uid: next.user.uid,
    role: next.role,
    onChange: () => {
      if (version !== sessionVersion || dataLoading || ['chat', 'assist'].includes(route().page))
        return;
      const composing = session.role === 'student' && STUDENT_FLOW_PAGES.includes(route().page);
      // Keep the native file picker and active editor DOM alive during unrelated
      // record/feedback snapshots. Approval changes still invalidate the view.
      if (
        composing &&
        repository?.classId === renderedClassId &&
        Boolean(repository?.canShare) === renderedCanShare
      )
        return;
      if (composing && repository?.classId !== renderedClassId) {
        draft.shared = false;
        draft.submitted = false;
      }
      renderPreservingFocus();
    },
    onError: error => {
      if (version === sessionVersion) {
        dataError = dataErrorMessage(error);
        renderPreservingFocus();
      }
    },
  });
  repository = activeRepository;
  render();
  try {
    await activeRepository.start();
  } catch (error) {
    if (version === sessionVersion) dataError = dataErrorMessage(error);
  } finally {
    if (version === sessionVersion) {
      dataLoading = false;
      renderPreservingFocus();
    }
  }
}
async function submitLogin(form) {
  if (firebase.status !== 'ready' || loginBusy) return;
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  loginBusy = true;
  loginError = '';
  render();
  try {
    await login(firebase.auth, email, password);
    if (!authSession) authSession = startAuthSession();
  } catch (error) {
    loginBusy = false;
    loginError = authErrorMessage(error);
    render();
    document.querySelector('#login-email')?.focus();
  }
}
async function submitGoogleLogin() {
  if (firebase.status !== 'ready' || loginBusy || studentStart.state.busy) return;
  loginBusy = true;
  loginError = '';
  render();
  try {
    await loginWithGoogle(firebase.auth);
    if (!authSession) authSession = startAuthSession();
  } catch (error) {
    loginError = authErrorMessage(error);
  } finally {
    loginBusy = false;
    renderPreservingFocus();
  }
}
function resetProviderState() {
  providerRequest++;
  providerBusy = false;
  providerError = '';
  providerNotice = '';
}
async function connectGoogleAccount() {
  if (firebase.status !== 'ready' || !session.user || providerBusy || studentStart.state.busy)
    return;
  const uid = session.user.uid,
    request = ++providerRequest;
  providerBusy = true;
  providerError = '';
  providerNotice = '';
  renderPreservingFocus();
  try {
    await linkGoogleAccount(firebase.auth);
    if (request !== providerRequest || session.user?.uid !== uid) return;
    await authSession?.refresh({ preserveData: true });
    if (request === providerRequest && session.user?.uid === uid)
      providerNotice = 'Google 계정이 연결되었어요. 다음부터 Google로 로그인할 수 있어요.';
  } catch (error) {
    if (request === providerRequest && session.user?.uid === uid)
      providerError = authErrorMessage(error);
  } finally {
    if (request === providerRequest) {
      providerBusy = false;
      renderPreservingFocus();
    }
  }
}

async function endSession() {
  resetProviderState();
  authSession?.stop();
  authSession = null;
  accountSession?.stop();
  accountSession = null;
  ++sessionVersion;
  clearSessionData();
  session = { user: null, role: null, status: 'ready' };
  loginError = '';
  render();
  try {
    await logout(firebase.auth);
    history.replaceState(null, '', '#/login');
    window.location.reload();
  } catch {
    loginError = '로그아웃을 완료하지 못했어요. 다시 시도하거나 이 탭을 닫아 주세요.';
    render();
  }
}
try {
  firebase = await initializeFirebase();
  if (firebase.status === 'ready') authSession = startAuthSession();
  else render();
} catch {
  firebase = { status: 'error' };
  render();
}
window.addEventListener('offline', () => {
  if (session.role === 'teacher') {
    dataError = '서버 연결이 끊겨 기록을 숨겼어요. 연결이 복원되면 권한을 다시 확인해요.';
    repository?.suspend();
    render();
  }
});
window.addEventListener('online', () => {
  if (session.role === 'teacher' && repository) {
    const current = repository,
      version = sessionVersion;
    current
      .refresh({ resumeNetwork: true })
      .then(refreshed => {
        if (
          refreshed === true &&
          current === repository &&
          version === sessionVersion &&
          navigator.onLine
        ) {
          dataError = '';
          render();
        }
      })
      .catch(error => {
        if (current === repository && version === sessionVersion) {
          dataError = dataErrorMessage(error);
          render();
        }
      });
  }
});
