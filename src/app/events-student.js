// Student clicks, changes and chat sending of the real app (moved unchanged from src/main.js,
// stage 3d). Called by src/app/events.js in the original order; returns CONTINUE when nothing
// stopped the event.
import { STUDENT_FLOW_PAGES } from '../student-flow.js';
import { isStudentActivity } from '../student-activities.js';
import { toggleActivityResearch } from '../activity-research.js';
import { appState } from './state.js';
import {
  availableExpressionContext,
  invalidateDraftChatContext,
  resetPhotoAnalysis,
  changeAiConsent,
  discardPhotoLoad,
  finishDraft,
  currentActivityPage,
  researchContext,
  navigateActivity,
  requestActivityLeave,
  finishChatActivity,
  loadPhoto,
} from './student-activity.js';
import { visibleRecords } from './record-mutations.js';
import {
  route,
  go,
  toast,
  render,
  renderPreservingFocus,
  restoreSelectionFocus,
} from './render.js';
import { aiConsent, photoAnalysis, chat, research } from './controllers.js';
import { CONTINUE } from './events.js';
export async function handleStudentClick(button, action) {
  if (
    action === 'research-toggle' &&
    appState.session.role === 'student' &&
    isStudentActivity(currentActivityPage())
  ) {
    toggleActivityResearch(research, researchContext());
    return;
  }
  if (
    action === 'research-cancel' &&
    appState.session.role === 'student' &&
    isStudentActivity(currentActivityPage())
  ) {
    research.cancel();
    return;
  }
  if (action === 'dismiss-consent-notice' && appState.session.role === 'student') {
    aiConsent.markNoticeRead();
    renderPreservingFocus();
    return;
  }
  if (
    action === 'finish-without-record' &&
    appState.session.role === 'student' &&
    route().page === 'review'
  ) {
    finishDraft();
    chat.reset(false, { keepConsent: true });
    go('/student/home');
    return;
  }
  if (appState.session.role === 'student' && route().page === 'photo') {
    if (action === 'write-photo-description') {
      photoAnalysis.writeDescription();
      return;
    }
    if (action === 'analyze-photo') {
      if (!appState.photoBusy && aiConsent.state.photo) {
        photoAnalysis.setConsent(true);
        await photoAnalysis.analyze(appState.draft.photo);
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
    appState.activityChatRequest++;
    appState.chatCompleted = false;
    research.reset({ keepConsent: true });
    appState.hasDraftChatContext = false;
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
  if (action === 'start') {
    requestActivityLeave();
  }
  if (action === 'view-record') go(`/student/record/${button.dataset.id}`);
  if (action === 'delete-record') {
    const record = visibleRecords().find(
      item =>
        item.id === button.dataset.id &&
        item.studentId === appState.session.user.uid &&
        !item.temporary,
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
      r => r.id === button.dataset.id && r.studentId === appState.session.user.uid,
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
    appState.draft.color = button.dataset.color;
    appState.draft.colorName = button.dataset.name;
    render();
    restoreSelectionFocus(action, button);
  }
  if (action === 'toggle-emotion') {
    invalidateDraftChatContext();
    const label = button.dataset.emotion;
    if (appState.draft.emotions.includes(label))
      appState.draft.emotions = appState.draft.emotions.filter(x => x !== label);
    else if (appState.draft.emotions.length < 7) appState.draft.emotions.push(label);
    else toast('감정은 최대 7개까지 담을 수 있어요.');
    render();
    restoreSelectionFocus(action, button);
  }
  if (action === 'add-emotion') {
    const input = document.querySelector('#custom-emotion');
    const label = input.value.trim();
    if (!label) return toast('내 마음을 표현하는 말을 적어 주세요.');
    if (!appState.draft.emotions.includes(label) && appState.draft.emotions.length < 7) {
      invalidateDraftChatContext();
      appState.draft.emotions.push(label);
    } else if (appState.draft.emotions.length >= 7)
      return toast('감정은 최대 7개까지 담을 수 있어요.');
    render();
    document.querySelector('#custom-emotion')?.focus();
  }
  if (action === 'clear-color') {
    invalidateDraftChatContext();
    appState.draft.color = '';
    appState.draft.colorName = '';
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
    appState.photoRequest++;
    appState.photoBusy = false;
    appState.draft.photo = '';
    appState.draft.photoName = '';
    render();
  }
  return CONTINUE;
}
export function handleStudentChange(target) {
  if (
    appState.session.role === 'student' &&
    route().page === 'photo' &&
    target.id === 'photo-analysis-consent'
  ) {
    changeAiConsent('photo', target.checked);
    if (aiConsent.state.photo)
      document.querySelector('[data-action="analyze-photo"]')?.focus({ preventScroll: true });
    return;
  }
  if (
    appState.session.role === 'student' &&
    route().page === 'assist' &&
    target.hasAttribute('data-expression-context')
  ) {
    const field = target.dataset.expressionContext,
      available = availableExpressionContext();
    if (!Object.hasOwn(available || {}, field)) return;
    const next = { ...chat.state.expressionContext };
    if (target.checked) next[field] = available[field];
    else delete next[field];
    appState.hasDraftChatContext = Object.keys(next).length > 0;
    chat.setExpressionContext(next);
    return;
  }
  if (appState.session.role === 'student' && isStudentActivity(currentActivityPage())) {
    if (target.id === 'research-topic') {
      research.setTopic(target.value);
      return;
    }
    if (target.id === 'research-consent') {
      research.setConsent(target.checked);
      return;
    }
  }
  if (appState.session.role === 'student' && target.id === 'chat-consent') {
    changeAiConsent('text', target.checked);
    if (aiConsent.state.text) document.querySelector('#chat-input')?.focus({ preventScroll: true });
    return;
  }
  if (
    appState.session.role === 'student' &&
    route().page === 'settings' &&
    target.dataset.aiConsent
  ) {
    changeAiConsent(target.dataset.aiConsent, target.checked);
    return;
  }
  if (target.id === 'custom-color') {
    invalidateDraftChatContext();
    appState.draft.color = target.value.toUpperCase();
    appState.draft.colorName = '내가 만든 색';
    render();
  }
  if (target.id === 'record-filter') {
    appState.recordFilter = target.value;
    render();
  }
  if (target.id === 'photo-file' || target.id === 'camera-file') {
    const file = target.files?.[0];
    target.value = '';
    if (file) loadPhoto(file);
  }
  return CONTINUE;
}
// The chat form of the submit listener, after event.preventDefault().
export async function sendChatMessage() {
  if (appState.session.role !== 'student') return;
  const chatSessionVersion = appState.sessionVersion,
    chatSessionUid = appState.session.user?.uid,
    chatRequest = ++appState.activityChatRequest;
  chat.setConsent(aiConsent.state.text);
  const previousTurns = chat.state.turns;
  appState.chatCompleted = false;
  const pending = chat.send();
  document.querySelector('#chat-input')?.focus({ preventScroll: true });
  await pending;
  if (
    chatRequest !== appState.activityChatRequest ||
    chatSessionVersion !== appState.sessionVersion ||
    appState.session.role !== 'student' ||
    appState.session.user?.uid !== chatSessionUid
  )
    return;
  if (chat.state.ended) {
    appState.chatCompleted = previousTurns > 0;
    research.reset({ keepConsent: true, notify: true });
    appState.hasDraftChatContext = false;
    finishDraft();
    navigateActivity('#/student/home');
  }
}
