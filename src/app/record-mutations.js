// Records in the real app: the list a student sees, and saving, sharing, deleting and sending
// feedback (moved unchanged from src/main.js, stage 3c). One mutation at a time
// (appState.mutationBusy); a late response of a previous account never releases the lock.
import { newDraft, hasPersistentContent } from '../domain.js';
import { validateActivity, SAVED_RECORD_NEEDS_CONTENT } from '../student-activities.js';
import {
  appState,
  photoPreviews,
  feedbackDrafts,
  temporaryRecords,
  photoDescriptions,
} from './state.js';
import { dataErrorMessage } from './messages.js';
import { stickerDraftKey } from '../feedback-notes.js';
import { privacyText } from '../privacy-text.js';
import { deletePrivateRecord } from '../record-delete.js';
import { getStudentToken } from './session.js';
import {
  finishDraft,
  navigateActivity,
  commitEmotionInput,
  forgetExpressionRecord,
  prepareSummarySave,
  closeChatAfterSummary,
} from './student-activity.js';
import { go, toast, syncMutationLock, render, renderPreservingFocus } from './render.js';
import { photoAnalysis, aiConsent } from './controllers.js';
export function visibleRecords() {
  const records = (appState.repository?.records || []).map(record => ({
    ...record,
    persistedFeedback: record.feedback || '',
    photo: appState.session.role === 'student' ? photoPreviews.get(record.id) || '' : '',
    feedback: feedbackDrafts.has(record.id) ? feedbackDrafts.get(record.id) : record.feedback,
    // Stage 7 add-on 1: the teacher's unsent comment (text and sticker) for this copy.
    ...(appState.session.role === 'teacher'
      ? {
          feedbackInput: feedbackDrafts.get(record.id) ?? '',
          feedbackStickerInput: feedbackDrafts.get(stickerDraftKey(record.id)) ?? '',
        }
      : {}),
  }));
  return appState.session.role === 'student'
    ? records.concat([...temporaryRecords.values()])
    : records;
}
function persistenceMessage(persisted, success) {
  if (persisted) toast(success);
}
// The record forms of the submit listener (journal-save-form, sharing-form, feedback-form,
// record-delete-form), after the listener has checked form.id.
export async function submitRecordMutation(event, form) {
  event.preventDefault();
  if (!appState.session.user || !appState.repository || appState.mutationBusy) return;
  if (form.id === 'journal-save-form' && !commitEmotionInput()) return;
  const version = appState.sessionVersion;
  appState.mutationBusy = true;
  const savedEditor = ['journal-save-form', 'record-delete-form'].includes(form.id)
    ? document.querySelector('#main-content')
    : null;
  if (form.id === 'record-delete-form') form.closest('dialog')?.close();
  if (savedEditor) {
    appState.savingRoute = location.hash;
    syncMutationLock();
  }
  const submitButton = form.querySelector('button[type=submit]');
  if (submitButton) submitButton.disabled = true;
  try {
    if (form.id === 'journal-save-form') {
      const kind = appState.activityPage || form.dataset.activity || 'write';
      // Stage 6: the chat activity saves only the summary the student confirmed.
      if (kind === 'chat' && !prepareSummarySave()) {
        toast('확인한 마음 정리가 있을 때만 저장할 수 있어요.');
        return;
      }
      const removingPhoto = kind === 'photo' && appState.draft.id && !appState.draft.photo;
      const validation = removingPhoto ? '' : validateActivity(appState.draft, kind);
      if (validation) {
        appState.draftError = validation;
        // The message sits above the editor; a phone shows the save bar at the bottom, so the
        // emptied-record reason is also shown as a toast (2026-12-19).
        if (kind === 'chat' || validation === SAVED_RECORD_NEEDS_CONTENT) toast(validation);
        renderPreservingFocus();
        return;
      }
      if (appState.photoBusy) {
        appState.draftError = '사진을 준비한 뒤 다시 보관해 주세요.';
        renderPreservingFocus();
        return;
      }
      const savedDraft = structuredClone(appState.draft);
      if (kind === 'photo') {
        const existing = appState.repository.records.find(
          record => record.id === savedDraft.id && record.studentId === appState.session.user.uid,
        );
        const id = savedDraft.id || crypto.randomUUID();
        if (existing) {
          if (savedDraft.photo) photoPreviews.set(id, savedDraft.photo);
          else photoPreviews.delete(id);
        } else if (savedDraft.photo)
          temporaryRecords.set(id, {
            ...newDraft(),
            id,
            studentId: appState.session.user.uid,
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
        // A saved record is never emptied (validateActivity stops this first). Say why instead of
        // returning silently, which looked like a save that never finished (2026-12-19).
        if (savedDraft.id && !savedDraft.temporary) {
          appState.draftError = SAVED_RECORD_NEEDS_CONTENT;
          toast(SAVED_RECORD_NEEDS_CONTENT);
          renderPreservingFocus();
          return;
        }
        const id = savedDraft.id || crypto.randomUUID();
        temporaryRecords.set(id, {
          ...savedDraft,
          id,
          studentId: appState.session.user.uid,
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
      if (!aiConsent.state.service) {
        appState.draftError =
          '기록을 저장하려면 개인정보와 AI 이용에서 기본 기록 저장에 동의해 주세요.';
        renderPreservingFocus();
        return;
      }
      const plan = appState.repository.sharingPlan(kind, savedDraft);
      const privacy = form.elements.privateOnly;
      const result = await appState.repository.save(
        {
          ...savedDraft,
          id: savedDraft.temporary ? '' : savedDraft.id,
        },
        {
          activity: kind,
          shownGrant: privacy ? form.displayedAutoGrant : null,
          privateOnly: !privacy || privacy.checked || savedDraft.privateOnly === true,
        },
      );
      if (version !== appState.sessionVersion) return;
      if (savedDraft.temporary) temporaryRecords.delete(savedDraft.id);
      if (savedDraft.photo) photoPreviews.set(result.record.id, savedDraft.photo);
      else photoPreviews.delete(result.record.id);
      if (kind === 'chat') closeChatAfterSummary();
      finishDraft();
      navigateActivity('#/student/home');
      persistenceMessage(
        result.persisted,
        result.autoShared
          ? '저장하고 선택한 항목만 담당 선생님께 공유했어요.'
          : plan.manual || (plan.existingAuto && !plan.field)
            ? '기록을 저장했어요. 기존 공유·제출은 별도로 관리해요.'
            : privacyText().savedPrivate,
      );
    }
    if (form.id === 'sharing-form') {
      const current = appState.repository.records.find(
        r => r.id === form.dataset.id && r.studentId === appState.session.user.uid,
      );
      if (!current) throw new Error('기록을 찾을 수 없어요.');
      const result = await appState.repository.setVisibility(current.id, {
        shared: form.elements.shared.checked,
        revokeAutomatic: form.elements.automatic?.checked === false,
        keepExistingShare: !aiConsent.state.teacher,
        submitted: form.elements.submitted.checked,
      });
      if (version !== appState.sessionVersion) return;
      render();
      persistenceMessage(result.persisted, '공유 범위를 저장했어요.');
    }
    if (form.id === 'record-delete-form') {
      const recordId = form.dataset.id;
      const current = appState.repository.records.find(
        record => record.id === recordId && record.studentId === appState.session.user.uid,
      );
      if (!current) throw new Error('삭제할 개인 기록을 찾을 수 없어요.');
      if (current.shared || current.autoShared || current.submitted)
        throw new Error('모든 공유와 제출을 먼저 철회해 주세요.');
      await deletePrivateRecord({ recordId, getToken: getStudentToken });
      if (version !== appState.sessionVersion) return;
      await appState.repository.refresh();
      if (version !== appState.sessionVersion) return;
      photoPreviews.delete(recordId);
      photoDescriptions.delete(recordId);
      forgetExpressionRecord(recordId);
      temporaryRecords.delete(recordId);
      feedbackDrafts.delete(recordId);
      if (appState.draft.id === recordId) finishDraft();
      appState.savingRoute = '';
      go('/student/records');
      toast('개인 기록을 삭제했어요. 삭제한 기록은 복구할 수 없어요.');
    }
    if (form.id === 'feedback-form') {
      const id = form.dataset.id,
        submitted = form.elements.feedback.value,
        sticker = form.elements.sticker?.value || '';
      const persisted = await appState.repository.feedback(id, submitted, sticker);
      if (version !== appState.sessionVersion) return;
      // The first save may finish after the next edit has already started. A sent comment is
      // final, so the form starts empty for the next one unless the teacher kept typing.
      if ((feedbackDrafts.get(id) ?? '') === submitted) {
        feedbackDrafts.delete(id);
        if ((feedbackDrafts.get(stickerDraftKey(id)) ?? '') === sticker)
          feedbackDrafts.delete(stickerDraftKey(id));
      }
      render();
      persistenceMessage(persisted, '학생에게 피드백을 전했어요.');
    }
  } catch (error) {
    if (version === appState.sessionVersion) {
      const message = dataErrorMessage(error);
      // draftError is shown only above an activity editor, so keep only the save form's error;
      // a sharing, deletion or feedback error would otherwise reappear on a later editor.
      if (form.id === 'journal-save-form') appState.draftError = message;
      toast(message);
      renderPreservingFocus();
    }
  } finally {
    // A previous account's late response must not release the current mutation.
    if (version === appState.sessionVersion) {
      appState.savingRoute = '';
      appState.mutationBusy = false;
      if (submitButton?.isConnected) submitButton.disabled = false;
      syncMutationLock();
    }
  }
}
