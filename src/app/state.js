// Mutable state of the real app, shared by src/main.js and the modules split out of it
// (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 2). One object, because an ES module cannot assign
// to another module's `let`: write `appState.draft = …`, never a copy. Leaf module: it imports
// only the pure helpers that build initial values and runs no app code when loaded.
import { dateKey } from '../data.js';
import { newDraft } from '../domain.js';

export const appState = {
  firebase: { status: 'restoring' },
  session: { user: null, role: null, status: 'restoring' },
  authSession: null,
  accountSession: null,
  repository: null,
  sessionVersion: 0,
  loginBusy: false,
  loginError: '',
  providerBusy: false,
  providerError: '',
  providerNotice: '',
  providerRequest: 0,
  adminDirectoryDenied: false,
  dataError: '',
  dataLoading: false,
  teacherClassRequest: null,
  renderedClassId: '',
  renderedCanShare: false,
  mutationBusy: false,
  savingRoute: '',
  draft: newDraft(),
  draftError: '',
  activityKey: '',
  activityPage: '',
  activityBase: '',
  activityLastHash: '',
  activityLeaveTarget: '',
  activityGuardBypass: false,
  preparingActivity: false,
  chatCompleted: false,
  chatCompletedAtEntry: false,
  activityChatRequest: 0,
  teacherSelected: '',
  teacherFilter: 'all',
  teacherQuery: '',
  teacherDashboard: { period: 'week', anchor: dateKey(), studentId: '' },
  recordFilter: 'all',
  recordQuery: '',
  toastTimeout: undefined,
  photoBusy: false,
  photoRequest: 0,
  photoLoadAbort: null,
  hasDraftChatContext: false,
  expressionDrafts: {},
  expressionPicker: null,
  expressionLinked: false,
};
// Per-tab memory shared by several handlers; cleared on logout or account change.
export const photoPreviews = new Map();
export const temporaryRecords = new Map();
export const feedbackDrafts = new Map();
export const photoDescriptions = new Map();
