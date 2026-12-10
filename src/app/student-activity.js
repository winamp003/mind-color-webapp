// The student activity flow of the real app: the draft of one activity, leaving it (stay,
// discard or save), photo loading and AI consent (moved unchanged from src/main.js, stage 3b).
// The pure activity rules stay in src/student-activities.js. Functions only.
import { newDraft } from '../domain.js';
import { isStudentActivity, activityDraft, activityFingerprint } from '../student-activities.js';
import { getActivityResearchContext } from '../activity-research.js';
import { appState, photoDescriptions } from './state.js';
import { normalizeExpressionContext } from '../chat.js';
import { activityPageFor } from './routes.js';
import { readPhoto } from '../photo.js';
import { visibleRecords } from './record-mutations.js';
import { route, toast, render, renderPreservingFocus } from './render.js';
import { aiConsent, photoAnalysis, chat, research } from './controllers.js';
export function availableExpressionContext() {
  return normalizeExpressionContext({
    emotions: appState.draft.emotions,
    colorName: appState.draft.colorName,
    statement: appState.draft.body,
    photoDescription: photoAnalysis.confirmedDescription,
  });
}
export function invalidateDraftChatContext() {
  if (!appState.hasDraftChatContext) return;
  appState.hasDraftChatContext = false;
  if (chat.state.continuation || chat.state.busy) chat.reset(false, { keepConsent: true });
  else chat.setExpressionContext(null);
}
export function resetPhotoAnalysis(newDraft = false) {
  invalidateDraftChatContext();
  photoAnalysis.clear({ newDraft, notify: false });
}
export function applyAiConsent() {
  const choices = aiConsent.state;
  chat.setConsent(choices.text);
  if (!choices.photo && photoAnalysis.state.phase !== 'idle') resetPhotoAnalysis();
}
export function changeAiConsent(kind, checked) {
  if (kind === 'text' && !checked) appState.activityChatRequest++;
  aiConsent.set(kind, checked);
  applyAiConsent();
  renderPreservingFocus();
}
export function discardPhotoLoad() {
  appState.photoLoadAbort?.abort();
  appState.photoLoadAbort = null;
  if (appState.photoBusy) {
    appState.photoRequest++;
    appState.photoBusy = false;
  }
}
export function finishDraft() {
  resetPhotoAnalysis(true);
  discardPhotoLoad();
  appState.draft = newDraft();
  appState.returningToReview = false;
  appState.draftError = '';
  appState.activityKey = '';
  appState.activityPage = '';
  appState.activityBase = '';
  appState.activityLeaveTarget = '';
}
export function currentActivityPage() {
  return activityPageFor(route().page);
}
export function researchContext() {
  return getActivityResearchContext({
    page: currentActivityPage(),
    draft: appState.draft,
    photoAnalysis: photoAnalysis.state,
  });
}
export function prepareActivity() {
  const { page, id } = route(),
    kind = currentActivityPage();
  if (appState.session.role !== 'student' || !isStudentActivity(kind)) {
    appState.activityKey = '';
    appState.activityPage = '';
    return;
  }
  const key = kind + '/' + (id || '');
  if (key === appState.activityKey) return;
  appState.activityKey = key;
  appState.activityPage = kind;
  appState.activityLastHash = location.hash;
  appState.preparingActivity = true;
  try {
    if (kind !== 'chat') {
      resetPhotoAnalysis(true);
      appState.draft = activityDraft({
        activity: kind,
        records: visibleRecords(),
        studentId: appState.session.user.uid,
        recordId: id || '',
      });
      if (kind === 'photo' && id && photoDescriptions.has(id)) {
        photoAnalysis.writeDescription();
        photoAnalysis.setDescription(photoDescriptions.get(id));
        photoAnalysis.confirm();
      }
      appState.activityBase = activityFingerprint(
        appState.draft,
        kind,
        photoAnalysis.state.description,
      );
    } else {
      if (chat.state.ended) chat.reset(false, { keepConsent: true });
      appState.activityBase = JSON.stringify([chat.state.draft, chat.state.turns]);
      appState.chatCompletedAtEntry = appState.chatCompleted;
    }
  } finally {
    appState.preparingActivity = false;
  }
}
export function hasActivityChanges() {
  if (appState.session.role !== 'student' || !appState.activityKey) return false;
  if (appState.activityPage === 'chat')
    return Boolean(
      chat.state.draft.trim() ||
      chat.state.busy ||
      (chat.state.turns > 0 && !appState.chatCompleted),
    );
  return (
    activityFingerprint(appState.draft, appState.activityPage, photoAnalysis.state.description) !==
      appState.activityBase || appState.photoBusy
  );
}
export function navigateActivity(target) {
  appState.activityLeaveTarget = '';
  appState.activityGuardBypass = true;
  if (target === location.hash) {
    appState.activityGuardBypass = false;
    render(true);
  } else location.hash = target;
}
export function requestActivityLeave(target = '#/student/home') {
  if (appState.mutationBusy) return;
  if (hasActivityChanges()) {
    appState.activityLeaveTarget = target;
    render();
    return;
  }
  finishDraft();
  navigateActivity(target);
}
export function finishChatActivity() {
  const completed = chat.state.turns > 0;
  const previouslyCompleted = appState.chatCompleted;
  appState.activityChatRequest++;
  research.reset({ keepConsent: true });
  appState.hasDraftChatContext = false;
  chat.reset(true, { keepConsent: true });
  appState.chatCompleted = previouslyCompleted || completed;
  finishDraft();
  navigateActivity('#/student/home');
}
export function discardActivity() {
  const target = appState.activityLeaveTarget || '#/student/home';
  if (appState.activityPage === 'chat') {
    appState.activityChatRequest++;
    chat.reset(true, { keepConsent: true });
    appState.chatCompleted = appState.chatCompletedAtEntry;
  }
  finishDraft();
  navigateActivity(target);
}
export function saveLeavingActivity() {
  if (appState.activityPage === 'chat') {
    finishChatActivity();
    return;
  }
  const form = document.querySelector('#journal-save-form');
  if (form) {
    appState.activityLeaveTarget = '';
    document.querySelector('#activity-leave-dialog')?.close();
    form.requestSubmit();
  }
}
export async function loadPhoto(file) {
  discardPhotoLoad();
  resetPhotoAnalysis();
  const cancellation = new AbortController();
  appState.photoLoadAbort = cancellation;
  const targetDraft = appState.draft,
    request = ++appState.photoRequest;
  appState.photoBusy = true;
  toast('사진을 준비하고 있어요.');
  try {
    const photo = await readPhoto(file, { signal: cancellation.signal });
    if (appState.draft === targetDraft && request === appState.photoRequest) {
      Object.assign(appState.draft, photo);
      render();
      toast('사진을 담았어요.');
    }
  } catch (error) {
    if (appState.draft === targetDraft && request === appState.photoRequest) toast(error.message);
  } finally {
    if (request === appState.photoRequest) {
      appState.photoBusy = false;
      appState.photoLoadAbort = null;
    }
  }
}
