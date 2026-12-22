// Feature controllers of the real app (worksheets, chat, photo analysis, research, administrator
// tools, student start), moved unchanged from src/main.js (stage 3f). createControllers() builds
// them once, in the original order, and only src/main.js calls it, before any app listener is
// bound. They are exported as `let` so other modules see them once created (ES module live
// bindings); only this module assigns them.
import { isStudentActivity } from '../student-activities.js';
import { appState } from './state.js';
import { createChatController } from '../chat.js';
import { syncClassManagementDraft } from '../views/class-management.js';
import { createLearningWorksheetController } from '../learning-worksheets.js';
import { createClassRequestsController, focusRequestResult } from '../class-requests.js';
import { createAdminController } from '../admin.js';
import { createAdminDirectoryController } from '../admin-directory.js';
import { createAccountManagementController } from '../account-management.js';
import {
  createClassManagementController,
  bindClassManagement,
  bindClassManagementComposition,
} from '../class-management.js';
import { createStudentStartController } from '../student-start.js';
import { createPhotoAnalysisController } from '../photo-analysis.js';
import { createResearchController } from '../research.js';
import { createResearchAdminController } from '../research-admin.js';
import { createAiConsentStore } from '../ai-consent.js';
import { getStudentToken, getAdminToken } from './session.js';
import { createConsentController } from '../consent-controller.js';
import { currentActivityPage, applyAiConsent } from './student-activity.js';
import { app, route, go, renderPreservingFocus } from './render.js';
export let aiConsent;
export let noticePreference;
export let worksheets;
export let photoAnalysis;
export let chat;
export let admin;
export let researchAdmin;
export let adminDirectory;
export let accountManagement;
export let classManagement;
export let classRequests;
export let classComposition;
export let research;
export let studentStart;
// Called once by src/main.js. The order is the original one: the class-management input
// guards are bound here, before src/app/events.js binds the app listeners.
export function createControllers() {
  noticePreference = createAiConsentStore({ noticeOnly: true });
  aiConsent = createConsentController({
    onChange: () => {
      if (appState.session.role !== 'student') return;
      applyAiConsent();
      renderPreservingFocus();
    },
  });
  // The SDK refreshes expired tokens automatically. Forcing every worksheet call
  // restarts live teacher snapshots and can cancel a valid request while sources
  // are temporarily unconfirmed. The server still verifies revocation, current
  // Auth role, class membership and consent on every request.
  worksheets = createLearningWorksheetController({
    canGrantLearning: () => aiConsent.state.learning,
    getToken: async () => {
      if (!appState.session.user || !['teacher', 'student'].includes(appState.session.role))
        throw Error('AUTH_REQUIRED');
      return appState.session.user.getIdToken();
    },
    onChange: () => {
      if (['worksheets', 'settings'].includes(route().page)) renderPreservingFocus();
    },
  });
  photoAnalysis = createPhotoAnalysisController({
    getToken: getStudentToken,
    onChange: () => {
      if (
        !appState.preparingActivity &&
        appState.session.role === 'student' &&
        route().page === 'photo'
      )
        renderPreservingFocus();
    },
  });
  chat = createChatController({
    getToken: getStudentToken,
    onChange: () => {
      if (!appState.preparingActivity && ['chat', 'assist'].includes(route().page))
        renderPreservingFocus();
    },
  });
  admin = createAdminController({
    getToken: getAdminToken,
    onChange: onAdminChange,
    onAccessDenied: () => denyAdminAccess(),
  });
  researchAdmin = createResearchAdminController({
    getToken: getAdminToken,
    onChange: () => {
      if (appState.session.role === 'admin') renderPreservingFocus({ keepResearchForm: false });
    },
    onAccessDenied: () => denyAdminAccess(),
  });
  adminDirectory = createAdminDirectoryController({
    getToken: getAdminToken,
    onAccessDenied: () => denyAdminAccess(true),
    onChange: state => {
      if (appState.session.role !== 'admin') return;
      if (appState.adminDirectoryDenied && state.counts && !state.loading && !state.error) {
        appState.adminDirectoryDenied = false;
        void admin.load();
      }
      renderPreservingFocus();
    },
  });
  accountManagement = createAccountManagementController({
    getToken: getAdminToken,
    onChange: onAdminChange,
    onAccessDenied: () => denyAdminAccess(),
    onApplied: () => {
      if (appState.session.role === 'admin' && !appState.adminDirectoryDenied) {
        void adminDirectory.load({ refresh: true });
        void admin.load();
      }
    },
  });
  classManagement = createClassManagementController({
    getToken: getAdminToken,
    onChange: (state, detail) => {
      if (appState.session.role !== 'admin') return;
      if (detail?.inputOnly && !appState.adminDirectoryDenied && syncClassManagementDraft(state))
        return;
      renderPreservingFocus();
    },
    onAccessDenied: () => denyAdminAccess(),
    onApplied: () => {
      void adminDirectory.load({ refresh: true });
    },
  });
  classRequests = createClassRequestsController({
    getToken: () => {
      if (!appState.session.user || !classManagementAvailable() || appState.adminDirectoryDenied)
        throw Error('AUTH_REQUIRED');
      return appState.session.user.getIdToken();
    },
    onChange: (action, id) => {
      if (!appState.session.user || appState.adminDirectoryDenied) return;
      if (!document.querySelector('#class-requests')) return;
      renderPreservingFocus();
      focusRequestResult(action, id);
    },
    onAssigned: assigned => appState.repository?.reconcileAssignments(assigned),
    onDenied: () => denyAdminAccess(),
    onApplied: () => {
      void admin.load();
      void adminDirectory.load({ refresh: true });
      void classManagement.loadList();
    },
  });
  bindClassManagement(app, classManagement);
  classComposition = bindClassManagementComposition(app, {
    getIdentity: () =>
      appState.session.role === 'admin' && !appState.adminDirectoryDenied
        ? appState.session.user?.uid
        : '',
    canDefer: () =>
      classManagementAvailable() &&
      !classManagement.state.busy &&
      !classManagement.state.confirming &&
      !classManagement.state.uncertain,
    onEnd: () => renderPreservingFocus(),
  });
  research = createResearchController({
    getToken: getStudentToken,
    onChange: () => {
      if (appState.session.role === 'student' && isStudentActivity(currentActivityPage()))
        renderPreservingFocus();
    },
  });
  studentStart = createStudentStartController({
    getIdentity: () => ({
      uid: appState.session.user?.uid,
      role: appState.session.role,
      status: appState.session.status,
    }),
    refreshSession: () => appState.authSession?.refresh({ preserveData: true }),
    onApproved: () => go('/student/home'),
    onChange: () => {
      if (appState.session.user && !appState.session.role) renderPreservingFocus();
    },
  });
}

const onAdminChange = () => {
  if (appState.session.role === 'admin') renderPreservingFocus();
};
function denyAdminAccess(fromDirectory = false) {
  appState.adminDirectoryDenied = true;
  admin.reset();
  researchAdmin.reset();
  accountManagement.reset();
  classManagement.reset();
  classRequests.reset();
  if (!fromDirectory) adminDirectory.reset();
  renderPreservingFocus();
}
export function accountManagementAvailable() {
  return import.meta.env.VITE_ACCOUNT_MANAGEMENT_ENABLED === 'true' || appState.firebase.emulator;
}
export function classManagementAvailable() {
  return import.meta.env.VITE_CLASS_MANAGEMENT_ENABLED === 'true' || appState.firebase.emulator;
}
