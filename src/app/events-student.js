// Student clicks, changes and chat sending of the real app (moved unchanged from src/main.js,
// stage 3d). Called by src/app/events.js in the original order; returns CONTINUE when nothing
// stopped the event.
import { appState } from './state.js';
import { isStudentActivity } from '../student-activities.js';
import { toggleActivityResearch } from '../activity-research.js';
import {
  chooseExpression,
  commitEmotionInput,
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
import {
  aiConsent,
  noticePreference,
  photoAnalysis,
  chat,
  research,
  studentHistory,
} from './controllers.js';
import { CONTINUE } from './events.js';
export async function handleStudentClick(button, action) {
  // Stage 7: 마음 달력 (period, step, day) and "마음 돌아보기" buttons.
  if (action.startsWith('history-') && appState.session.role === 'student') {
    await studentHistory.click(action, button);
    return;
  }
  if (
    action === 'research-toggle' &&
    appState.session.role === 'student' &&
    isStudentActivity(currentActivityPage())
  ) {
    toggleActivityResearch(research, researchContext());
    research.setConsent(aiConsent.state.research);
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
    noticePreference.markNoticeRead();
    renderPreservingFocus();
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
  // Stage 6: research reference and "오늘의 마음 정리" in the real conversation.
  if (appState.session.role === 'student' && currentActivityPage() === 'chat') {
    const focus = selector => document.querySelector(selector)?.focus({ preventScroll: false });
    if (action === 'research-attach') {
      chat.setResearch(research.state.reference);
      focus('#chat-input');
      return;
    }
    if (action === 'research-detach') {
      chat.setResearch(null);
      focus('#research-toggle');
      return;
    }
    if (action === 'summary-request') {
      chat.setConsent(aiConsent.state.text);
      const pending = chat.requestSummary();
      focus('#mind-summary-title');
      await pending;
      focus(
        chat.state.summary?.phase === 'edit'
          ? '#mind-summary-mainEmotions'
          : '[data-action="summary-confirm"]',
      );
      return;
    }
    if (action === 'summary-confirm') {
      chat.confirmSummary();
      focus('#journal-save-form button[type=submit]');
      return;
    }
    if (action === 'summary-edit') {
      chat.editSummary();
      focus('#mind-summary-mainEmotions');
      return;
    }
    if (action === 'summary-continue' || action === 'summary-discard') {
      if (action === 'summary-continue') chat.continueTalking();
      else chat.discardSummary();
      focus('#chat-input');
      if (action === 'summary-discard') toast('마음 정리를 저장하지 않았어요.');
      return;
    }
  }
  if (action === 'chat-reset') {
    appState.activityChatRequest++;
    appState.chatCompleted = false;
    appState.expressionPicker = null;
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
    if (record.shared || record.autoShared || record.submitted)
      return toast('모든 공유와 제출을 먼저 철회해 주세요.');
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
    appState.draft.pendingEmotion = label;
    if (!commitEmotionInput({ explicit: true })) return;
    render();
    document.querySelector('#custom-emotion')?.focus();
  }
  if (action === 'clear-color') {
    invalidateDraftChatContext();
    appState.draft.color = '';
    appState.draft.colorName = '';
    render();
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

    return;
  }
  if (
    appState.session.role === 'student' &&
    currentActivityPage() === 'chat' &&
    target.hasAttribute('data-expression-context')
  ) {
    chooseExpression(target.dataset.expressionContext, target.checked);
    return;
  }
  if (appState.session.role === 'student' && isStudentActivity(currentActivityPage())) {
    if (target.id === 'research-topic') {
      research.setTopic(target.value);
      return;
    }
    if (target.id === 'research-consent') {
      changeAiConsent('research', target.checked);
      return;
    }
  }
  if (appState.session.role === 'student' && target.id === 'chat-consent') {
    changeAiConsent('text', target.checked);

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
