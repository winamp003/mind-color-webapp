// Sign-in, session acceptance and sign-out of the real app (moved unchanged from src/main.js,
// docs/MAIN_JS_SPLIT_PLAN_20261210.md stage 3a). Late responses are dropped by comparing
// appState.sessionVersion and appState.providerRequest exactly as before: keep those checks.
// Functions only: nothing runs when the module is loaded.
import { newDraft } from '../domain.js';
import { STUDENT_FLOW_PAGES } from '../student-flow.js';
import {
  appState,
  photoPreviews,
  feedbackDrafts,
  temporaryRecords,
  photoDescriptions,
} from './state.js';
import {
  login,
  logout,
  observeSession,
  authErrorMessage,
  loginWithGoogle,
  linkGoogleAccount,
} from '../firebase/auth.js';
import { dataErrorMessage } from './messages.js';
import { observeAccountSession } from '../firebase/account-session.js';
import { dateKey } from '../data.js';
import { studentConsentAccount } from '../firebase/student-consent.js';
import { createFirebaseRepository, readNoticePending } from '../firebase/repository.js';
import { schoolYearOf } from '../school-roster.js';
import {
  resetPhotoAnalysis,
  discardPhotoLoad,
  clearExpressionSession,
} from './student-activity.js';
import { route, render, renderPreservingFocus } from './render.js';
import {
  aiConsent,
  noticePreference,
  worksheets,
  chat,
  admin,
  researchAdmin,
  adminDirectory,
  accountManagement,
  classManagement,
  classRequests,
  rosterAdmin,
  research,
  studentStart,
  staffAdmin,
  staffAccess,
  helpRequests,
  excellence,
  accountManagementAvailable,
  classManagementAvailable,
  staffDutiesAvailable,
} from './controllers.js';
export const getStudentToken = async () => {
  if (!appState.session.user || appState.session.role !== 'student')
    throw Error('학생 계정으로 로그인해 주세요.');
  return appState.session.user.getIdToken(true);
};
export const getAdminToken = async () => {
  if (!appState.session.user || appState.session.role !== 'admin')
    throw Error('관리자 계정으로 로그인해 주세요.');
  return appState.session.user.getIdToken(true);
};
export function startAuthSession() {
  appState.accountSession?.stop();
  const checkAccess = accountManagementAvailable();
  appState.accountSession = checkAccess
    ? observeAccountSession(appState.firebase.db, acceptSession)
    : null;
  return observeSession(appState.firebase.auth, appState.accountSession?.accept || acceptSession, {
    includeAccess: checkAccess,
  });
}
function clearSessionData() {
  discardPhotoLoad();
  appState.adminDirectoryDenied = false;
  adminDirectory.reset();
  accountManagement.reset();
  classManagement.reset();
  classRequests.reset();
  // 학생 명렬: the chosen workbook is forgotten with the session.
  rosterAdmin.reset();
  staffAdmin.reset();
  staffAccess.reset();
  excellence.reset();
  // Stage 8: help request drafts and lists are forgotten; late answers are dropped.
  helpRequests.reset();
  studentStart.reset();
  admin.reset();
  research.reset();
  researchAdmin.reset();
  clearExpressionSession();
  resetPhotoAnalysis(true);
  chat.reset();
  aiConsent.bind(null);
  noticePreference.bind(null);
  temporaryRecords.clear();
  photoDescriptions.clear();
  appState.chatCompleted = false;
  appState.chatCompletedAtEntry = false;
  appState.activityKey = '';
  appState.activityPage = '';
  appState.activityBase = '';
  appState.activityLastHash = '';
  appState.activityLeaveTarget = '';
  appState.activityGuardBypass = false;
  appState.repository?.stop();
  appState.repository = null;
  appState.draft = newDraft();
  appState.draftError = '';
  appState.photoRequest++;
  appState.photoBusy = false;
  photoPreviews.clear();
  feedbackDrafts.clear();
  worksheets.reset();
  appState.teacherSelected = '';
  appState.teacherFilter = 'all';
  appState.teacherQuery = '';
  appState.teacherDashboard = { period: 'week', anchor: dateKey(), studentId: '' };
  appState.recordFilter = 'all';
  appState.recordQuery = '';
  appState.dataError = '';
  appState.dataLoading = false;
  appState.teacherClassRequest = null;
  appState.mutationBusy = false;
  appState.savingRoute = '';
}
async function acceptSession(next) {
  if (appState.session.user?.uid !== next.user?.uid) resetProviderState();
  if (
    appState.session.user?.uid === next.user?.uid &&
    appState.session.role === next.role &&
    (appState.repository ||
      next.role === 'admin' ||
      (appState.session.status === 'unapproved' && next.status === 'unapproved'))
  ) {
    appState.session = { ...next };
    renderPreservingFocus();
    return;
  }
  const version = ++appState.sessionVersion;
  clearSessionData();
  appState.session = { ...next };
  if (next.user && classManagementAvailable() && (next.role || next.status === 'unapproved'))
    classRequests.reset(next.role || 'pending');
  if (next.user && next.role === 'student') {
    noticePreference.bind(next.user.uid);
    aiConsent.bind(studentConsentAccount(appState.firebase.db, next.user.uid));
  }
  appState.loginBusy = false;
  appState.loginError = next.error || '';
  if (!next.user || !next.role) {
    render();
    // First login: the request list (and the self-report form) opens without an extra click.
    if (next.user && next.status === 'unapproved' && classManagementAvailable()) {
      void classRequests.act('refresh', undefined, undefined, { silent: true });
      // 3C: an account whose approval was cancelled sees that notice first, once. The users
      // document only hints that one is waiting; the server answers what is there.
      void readNoticePending(appState.firebase.db, next.user.uid)
        .then(waiting => {
          if (waiting && version === appState.sessionVersion) void classRequests.loadNotices();
        })
        .catch(() => {});
    }
    return;
  }
  if (next.role === 'admin') {
    if (
      ![
        '#/admin/users',
        '#/admin/classes',
        '#/admin/research',
        '#/admin/staff',
        '#/admin/consents',
        '#/admin/history',
      ].includes(location.hash)
    )
      history.replaceState(null, '', '#/admin');
    render();
    void admin.load();
    // A previous administrator session may have cached the directory before a new signup.
    void adminDirectory.load({ refresh: true });
    if (classManagementAvailable()) {
      void classManagement.loadList();
      void classRequests.act('refresh', undefined, undefined, { silent: true });
      // 학생 명렬 loads with the rest, not later when the 사용자 page first opens: a late answer
      // would redraw that page while the administrator is already using it.
      rosterAdmin.ensure();
    }
    return;
  }
  if (!location.hash.startsWith('#/' + next.role + '/'))
    history.replaceState(
      null,
      '',
      '#/' + next.role + '/' + (next.role === 'teacher' ? 'overview' : 'home'),
    );
  appState.dataLoading = true;
  const activeRepository = createFirebaseRepository({
    db: appState.firebase.db,
    uid: next.user.uid,
    role: next.role,
    getToken: () => next.user.getIdToken(),
    getConsent: () => aiConsent.state,
    // Homeroom comments on private records exist only where the staff duties are on.
    homeroomComments: staffDutiesAvailable(),
    // 내 학교 정보: an account whose users document already marks this school year as confirmed
    // is not asked again, so it makes no request at sign-in; any other approved student or teacher
    // loads this year's check from the server. Administrators have no such check.
    onProfile: profile => {
      if (version !== appState.sessionVersion || !classManagementAvailable()) return;
      if (profile.schoolInfoYear === schoolYearOf())
        classRequests.markInfoConfirmed(profile.schoolInfoYear);
      else void classRequests.loadInfo();
      // 3C: a notice is waiting (a class move): the server is asked once. Only a hint, never
      // authority: the server answers what it holds for this account.
      if (profile.noticePending === true) void classRequests.loadNotices();
    },
    onChange: () => {
      if (
        version !== appState.sessionVersion ||
        appState.dataLoading ||
        ['chat', 'assist'].includes(route().page)
      )
        return;
      const composing =
        appState.session.role === 'student' && STUDENT_FLOW_PAGES.includes(route().page);
      // Keep the native file picker and active editor DOM alive during unrelated
      // record/feedback snapshots. Approval changes still invalidate the view.
      if (
        composing &&
        appState.repository?.classId === appState.renderedClassId &&
        Boolean(appState.repository?.canShare) === appState.renderedCanShare
      )
        return;
      if (composing && appState.repository?.classId !== appState.renderedClassId) {
        appState.draft.shared = false;
        appState.draft.submitted = false;
      }
      renderPreservingFocus();
    },
    onClassReady: () => {
      if (version === appState.sessionVersion && next.role === 'teacher' && navigator.onLine)
        appState.dataError = '';
    },
    onError: error => {
      if (version === appState.sessionVersion) {
        appState.dataError = dataErrorMessage(error);
        renderPreservingFocus();
      }
    },
  });
  appState.repository = activeRepository;
  render();
  try {
    await activeRepository.start();
  } catch (error) {
    if (version === appState.sessionVersion) appState.dataError = dataErrorMessage(error);
  } finally {
    if (version === appState.sessionVersion) {
      appState.dataLoading = false;
      renderPreservingFocus();
    }
  }
}
export async function submitLogin(form) {
  if (appState.firebase.status !== 'ready' || appState.loginBusy) return;
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  appState.loginBusy = true;
  appState.loginError = '';
  render();
  try {
    await login(appState.firebase.auth, email, password);
    if (!appState.authSession) appState.authSession = startAuthSession();
  } catch (error) {
    appState.loginBusy = false;
    appState.loginError = authErrorMessage(error);
    render();
    document.querySelector('#login-email')?.focus();
  }
}
export async function submitGoogleLogin() {
  if (appState.firebase.status !== 'ready' || appState.loginBusy || studentStart.state.busy) return;
  appState.loginBusy = true;
  appState.loginError = '';
  render();
  try {
    await loginWithGoogle(appState.firebase.auth);
    if (!appState.authSession) appState.authSession = startAuthSession();
  } catch (error) {
    appState.loginError = authErrorMessage(error);
  } finally {
    appState.loginBusy = false;
    renderPreservingFocus();
  }
}
function resetProviderState() {
  appState.providerRequest++;
  appState.providerBusy = false;
  appState.providerError = '';
  appState.providerNotice = '';
}
export async function connectGoogleAccount() {
  if (
    appState.firebase.status !== 'ready' ||
    !appState.session.user ||
    appState.providerBusy ||
    studentStart.state.busy
  )
    return;
  const uid = appState.session.user.uid,
    request = ++appState.providerRequest;
  appState.providerBusy = true;
  appState.providerError = '';
  appState.providerNotice = '';
  renderPreservingFocus();
  try {
    await linkGoogleAccount(appState.firebase.auth);
    if (request !== appState.providerRequest || appState.session.user?.uid !== uid) return;
    await appState.authSession?.refresh({ preserveData: true });
    if (request === appState.providerRequest && appState.session.user?.uid === uid)
      appState.providerNotice = 'Google 계정이 연결되었어요. 다음부터 Google로 로그인할 수 있어요.';
  } catch (error) {
    if (request === appState.providerRequest && appState.session.user?.uid === uid)
      appState.providerError = authErrorMessage(error);
  } finally {
    if (request === appState.providerRequest) {
      appState.providerBusy = false;
      renderPreservingFocus();
    }
  }
}
export async function endSession() {
  resetProviderState();
  appState.authSession?.stop();
  appState.authSession = null;
  appState.accountSession?.stop();
  appState.accountSession = null;
  ++appState.sessionVersion;
  clearSessionData();
  appState.session = { user: null, role: null, status: 'ready' };
  appState.loginError = '';
  render();
  try {
    await logout(appState.firebase.auth);
    history.replaceState(null, '', '#/login');
    window.location.reload();
  } catch {
    appState.loginError = '로그아웃을 완료하지 못했어요. 다시 시도하거나 이 탭을 닫아 주세요.';
    render();
  }
}
// src/main.js calls this after Firebase has started, as before.
export function bindConnectivityEvents() {
  window.addEventListener('offline', () => {
    if (appState.session.role === 'teacher') {
      appState.dataError =
        '서버 연결이 끊겨 기록을 숨겼어요. 연결이 복원되면 권한을 다시 확인해요.';
      appState.repository?.suspend();
      render();
    }
  });
  window.addEventListener('online', () => {
    if (appState.session.role === 'teacher' && appState.repository) {
      const current = appState.repository,
        version = appState.sessionVersion;
      current
        .refresh({ resumeNetwork: true })
        .then(refreshed => {
          if (
            refreshed === true &&
            current === appState.repository &&
            version === appState.sessionVersion &&
            navigator.onLine
          ) {
            appState.dataError = '';
            render();
          }
        })
        .catch(error => {
          if (current === appState.repository && version === appState.sessionVersion) {
            appState.dataError = dataErrorMessage(error);
            render();
          }
        });
    }
  });
}
