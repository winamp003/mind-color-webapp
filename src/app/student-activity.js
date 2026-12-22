// The student activity flow of the real app: the draft of one activity, leaving it (stay,
// discard or save), photo loading and AI consent (moved unchanged from src/main.js, stage 3b).
// The pure activity rules stay in src/student-activities.js. Functions only.
import { newDraft, compareRecordsNewestFirst } from '../domain.js';
import { dateKey } from '../data.js';
import { isStudentActivity, activityDraft, activityFingerprint } from '../student-activities.js';
import { getActivityResearchContext } from '../activity-research.js';
import { appState, photoDescriptions } from './state.js';
import {
  todayExpression,
  expressionChoices,
  selectedExpressionContext,
  chooseExcerpt,
} from '../expression-choices.js';
import { activityPageFor } from './routes.js';
import { readPhoto } from '../photo.js';
import { visibleRecords } from './record-mutations.js';
import { route, toast, render, renderPreservingFocus } from './render.js';
import { aiConsent, photoAnalysis, chat, research } from './controllers.js';
export function openExpressionPicker() {
  const records = visibleRecords(),
    uid = appState.session.user.uid;
  const entry = kind =>
    appState.expressionDrafts[kind]?.draft || todayExpression(records, uid, kind);
  const photo = appState.expressionDrafts.photo;
  appState.expressionPicker = expressionChoices({
    color: entry('color'),
    emotion: entry('emotion'),
    write: entry('write'),
    description: photo ? photo.confirmed : photoDescriptions.get(entry('photo')?.id) || '',
  });
}
// Unsaved drafts the student left in other activities of this tab.
export function hasPendingExpressionDrafts() {
  return Object.values(appState.expressionDrafts).some(row => row.dirty);
}
export function clearExpressionSession() {
  appState.expressionDrafts = {};
  appState.expressionPicker = null;
  appState.expressionLinked = false;
  appState.hasDraftChatContext = false;
}
export function forgetExpressionRecord(id) {
  for (const [kind, row] of Object.entries(appState.expressionDrafts)) {
    if (row.draft.id === id) delete appState.expressionDrafts[kind];
  }
  appState.expressionPicker = null;
  invalidateDraftChatContext();
}
export function chooseExpression(field, checked) {
  const picker = appState.expressionPicker;
  if (
    !picker ||
    !Object.hasOwn(picker.available, field) ||
    chat.state.busy ||
    chat.state.continuation
  )
    return;
  if (checked) picker.selected[field] = true;
  else delete picker.selected[field];
  const selected = selectedExpressionContext(picker);
  appState.hasDraftChatContext = !!selected;
  chat.setExpressionContext(selected);
}
export function applyExcerpt() {
  const source = document.querySelector('#expression-source');
  const picker = appState.expressionPicker;
  if (!source || !picker || chat.state.busy || chat.state.continuation) return;
  if (!chooseExcerpt(picker, source.selectionStart, source.selectionEnd)) {
    toast('보낼 부분을 1~280자 안에서 선택해 주세요.');
    source.focus();
    return;
  }
  chooseExpression('statement', false);
  renderPreservingFocus();
  document.querySelector('#chat-context-statement')?.focus();
}
// Text typed without pressing "add" is kept when the student moves or saves. A full list
// stops that move instead of dropping the text; a refused "add" forgets it as before.
export function commitEmotionInput({ explicit = false } = {}) {
  if (appState.activityPage !== 'emotion') return true;
  const value = appState.draft.pendingEmotion?.trim();
  if (!value) return true;
  if (!appState.draft.emotions.includes(value)) {
    if (appState.draft.emotions.length >= 7) {
      if (explicit) {
        appState.draft.pendingEmotion = '';
        toast('감정은 최대 7개까지 담을 수 있어요.');
      } else toast('감정은 최대 7개까지 담을 수 있어요. 하나를 빼거나 입력한 말을 지워 주세요.');
      return false;
    }
    invalidateDraftChatContext();
    appState.draft.emotions.push(value);
  }
  appState.draft.pendingEmotion = '';
  return true;
}

function rememberExpression() {
  const kind = appState.activityPage;
  if (kind === 'chat' || !isStudentActivity(kind)) return;
  const photo = kind === 'photo' ? photoAnalysis.state : null;
  appState.expressionDrafts[kind] = {
    draft: appState.draft,
    base: appState.activityBase,
    hash: appState.activityLastHash,
    dirty: hasActivityChanges(),
    photo,
    confirmed: photo?.phase === 'confirmed' ? photo.description : '',
  };
}
export function switchExpression(kind) {
  if (
    appState.session.role !== 'student' ||
    !isStudentActivity(kind) ||
    appState.mutationBusy ||
    !isStudentActivity(appState.activityPage) ||
    kind === appState.activityPage
  )
    return;
  if (appState.photoBusy) {
    toast('사진을 준비한 뒤 이동해 주세요.');
    return;
  }
  // Moving would cancel the request; the student would think the message was sent.
  if (appState.activityPage === 'chat' && chat.state.busy) {
    toast('AI의 답을 받은 뒤 이동해 주세요.');
    return;
  }
  if (!commitEmotionInput()) return;
  rememberExpression();
  const previous = appState.expressionDrafts[kind];
  const saved =
    kind === 'chat' ? null : todayExpression(visibleRecords(), appState.session.user.uid, kind);
  const target =
    previous?.hash || '#/student/' + kind + (saved ? '/' + encodeURIComponent(saved.id) : '');
  appState.expressionLinked = kind === 'chat';
  navigateActivity(target);
}
export function invalidateDraftChatContext() {
  appState.expressionPicker = null;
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
  if (!choices.text && chat.state.consent) {
    appState.activityChatRequest++;
    appState.expressionPicker = null;
    appState.hasDraftChatContext = false;
  }
  chat.setConsent(choices.text);
  research.setConsent(choices.research);
  if (!choices.photo) photoAnalysis.cancel({ notify: false });
}
export async function changeAiConsent(kind, checked) {
  if (!aiConsent.state.service && kind !== 'service') {
    toast('먼저 개인정보와 AI 이용에서 기본 기록 저장 여부를 선택해 주세요.');
    renderPreservingFocus();
    return;
  }
  const session = appState.sessionVersion;
  const saved = await aiConsent.set(kind, checked);
  if (session !== appState.sessionVersion) return;
  if (!saved) {
    renderPreservingFocus();
    return;
  }
  if (checked && kind === 'text')
    document.querySelector('#chat-input')?.focus({ preventScroll: true });
  if (checked && kind === 'photo')
    document.querySelector('[data-action="analyze-photo"]')?.focus({ preventScroll: true });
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
  const kind = appState.activityPage;
  if (appState.expressionDrafts[kind]?.hash === appState.activityLastHash)
    delete appState.expressionDrafts[kind];
  appState.expressionPicker = null;
  appState.expressionLinked = false;
  if (kind === 'photo') resetPhotoAnalysis(true);
  discardPhotoLoad();
  appState.draft = newDraft();
  appState.draftError = '';
  appState.activityKey = '';
  appState.activityPage = '';
  appState.activityBase = '';
  appState.activityLastHash = '';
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
// Stage 6: a confirmed "오늘의 마음 정리" joins today's most recent saved record (the record the
// home card opens) or starts today's record. Unsaved drafts of other activities are not saved.
export function summaryTargetDraft() {
  const uid = appState.session.user?.uid,
    records = visibleRecords();
  const latest = records
    .filter(record => record.studentId === uid && !record.temporary && record.date === dateKey())
    .sort(compareRecordsNewestFirst)[0];
  return activityDraft({ activity: 'chat', records, studentId: uid, recordId: latest?.id || '' });
}
// Prepares the save of the chat activity: only a summary the student confirmed is saved.
export function prepareSummarySave() {
  const saved = chat.state.summary?.phase === 'confirmed' ? chat.state.summary.saved : null;
  if (!saved) return false;
  appState.draft = { ...summaryTargetDraft(), mindSummary: saved };
  return true;
}
export function prepareActivity() {
  const { page, id } = route(),
    kind = currentActivityPage();
  // Other activities build their draft from the records, so they wait until the records load.
  // The chat page can be used while they load, so its leave guard is armed right away.
  if (appState.dataLoading && kind !== 'chat') return;
  if (appState.session.role !== 'student' || !isStudentActivity(kind)) {
    appState.activityKey = '';
    appState.activityPage = '';
    return;
  }
  const key = kind + '/' + (id || '');
  if (key === appState.activityKey) {
    // A picker asked for while the records were loading opens once they are in.
    if (kind === 'chat' && appState.expressionLinked && !appState.dataLoading) {
      appState.expressionLinked = false;
      if (!chat.state.continuation) openExpressionPicker();
    }
    return;
  }
  appState.activityKey = key;
  appState.activityPage = kind;
  appState.activityLastHash = location.hash;
  appState.preparingActivity = true;
  try {
    if (kind !== 'chat') {
      const saved = appState.expressionDrafts[kind];
      const cached = saved?.hash === location.hash ? saved : null;
      const draft = activityDraft({
        activity: kind,
        records: visibleRecords(),
        studentId: appState.session.user.uid,
        recordId: id || '',
      });
      appState.draft = draft;
      if (cached && (!id || draft.id === cached.draft.id)) {
        // Do not restore unrelated fields from an older snapshot of a mixed record.
        const fields = {
          color: ['color', 'colorName'],
          emotion: ['emotions', 'pendingEmotion'],
          write: ['title', 'body'],
          photo: ['photo', 'photoName'],
        };
        for (const field of [...fields[kind], 'privateOnly'])
          if (Object.hasOwn(cached.draft, field)) draft[field] = cached.draft[field];
      }
      if (kind === 'photo') {
        photoAnalysis.clear({ newDraft: !cached, notify: false });
        const desc = cached?.photo;
        if (
          desc?.phase === 'review' ||
          desc?.phase === 'confirmed' ||
          (!cached && id && photoDescriptions.has(id))
        ) {
          photoAnalysis.writeDescription();
          photoAnalysis.setDescription(desc?.description ?? photoDescriptions.get(id));
          if (desc?.phase !== 'review') photoAnalysis.confirm();
        }
      }
      appState.activityBase =
        cached?.base ?? activityFingerprint(draft, kind, photoAnalysis.state.description);
      appState.draftError = '';
    } else {
      if (chat.state.ended) chat.reset(false, { keepConsent: true });
      const wantsPicker =
        (appState.expressionLinked || page === 'assist') && !chat.state.continuation;
      // The picker lists today's records: while they load, keep the request for later.
      if (wantsPicker && appState.dataLoading) appState.expressionLinked = true;
      else {
        if (wantsPicker) openExpressionPicker();
        appState.expressionLinked = false;
      }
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
      chat.state.summary ||
      (chat.state.turns > 0 && !appState.chatCompleted),
    );
  return (
    activityFingerprint(appState.draft, appState.activityPage, photoAnalysis.state.description) !==
      appState.activityBase ||
    appState.photoBusy ||
    !!appState.draft.pendingEmotion?.trim()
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
// After the confirmed summary is saved the conversation ends, as "대화 마치고 홈으로" does.
export function closeChatAfterSummary() {
  appState.activityChatRequest++;
  research.reset({ keepConsent: true });
  appState.hasDraftChatContext = false;
  chat.reset(true, { keepConsent: true });
  appState.chatCompleted = true;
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
  // A confirmed summary is saved through its form; otherwise the conversation just ends.
  if (appState.activityPage === 'chat' && chat.state.summary?.phase !== 'confirmed') {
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
