import { newDraft, validateDraft, hasPersistentContent } from './domain.js';
import { dateKey } from './data.js';
import { escapeHtml as esc } from './ui.js';

export const ACTIVITY_PAGES = Object.freeze(['color', 'emotion', 'photo', 'write', 'chat']);
export const isStudentActivity = page => ACTIVITY_PAGES.includes(page);
const labels = { color: '색상', emotion: '감정', photo: '사진', write: '글', chat: '대화' };

export function activityDraft({
  activity,
  records = [],
  studentId,
  recordId = '',
  day = dateKey(),
} = {}) {
  const existing =
    recordId && records.find(record => record.id === recordId && record.studentId === studentId);
  if (existing)
    return {
      ...newDraft(),
      ...structuredClone(existing),
      emotions: [...(existing.emotions || [])],
    };
  return { ...newDraft(), date: day };
}

export function activityFingerprint(draft, activity, photoDescription = '') {
  const value = draft || {};
  const fields =
    activity === 'color'
      ? [value.color || '', value.colorName || '']
      : activity === 'emotion'
        ? [...(value.emotions || [])]
        : activity === 'photo'
          ? [value.photo || '', photoDescription]
          : activity === 'write'
            ? [value.title || '', value.body || '']
            : activity === 'chat'
              ? [JSON.stringify(value.mindSummary ?? null)]
              : [];
  if (value.privateOnly === true && (activity === 'color' || activity === 'emotion'))
    fields.push(true);
  return JSON.stringify(fields);
}

export function activityHasContent(draft, activity) {
  if (activity === 'color') return /^#[0-9a-f]{6}$/i.test(draft?.color || '');
  if (activity === 'emotion')
    return (
      Array.isArray(draft?.emotions) &&
      draft.emotions.some(value => typeof value === 'string' && value.trim())
    );
  if (activity === 'photo') return typeof draft?.photo === 'string' && Boolean(draft.photo);
  if (activity === 'write') return Boolean(draft?.title?.trim() || draft?.body?.trim());
  // A conversation itself is never saved; only the summary the student confirmed.
  if (activity === 'chat') return draft?.mindSummary !== undefined;
  return false;
}

export const SAVED_RECORD_NEEDS_CONTENT =
  '저장한 기록에는 색, 감정, 글 중 하나를 남겨 주세요. 사진은 이 탭에만 보관돼요. ' +
  '기록을 지우고 싶다면 나의 기록에서 삭제할 수 있어요.';

export function validateActivity(draft, activity) {
  if (
    !ACTIVITY_PAGES.includes(activity) ||
    (activity === 'chat' && !activityHasContent(draft, activity))
  )
    return '이 활동은 기록으로 저장하지 않아요.';
  // Removing one field from a mixed existing record may keep the other original
  // fields. A new record must contain this activity's own expression.
  if (!draft?.id && !activityHasContent(draft, activity))
    return `${labels[activity]}에 남길 내용을 선택하거나 작성해 주세요.`;
  // A saved record keeps one saveable expression: a photo stays only in this tab, so emptying the
  // rest cannot be stored. Without this the save path stopped with no message (2026-12-19).
  if (draft?.id && !draft.temporary && activity !== 'photo' && !hasPersistentContent(draft))
    return SAVED_RECORD_NEEDS_CONTENT;
  return validateDraft(draft);
}

export function renderActivityLeaveDialog({
  activity = 'color',
  error = '',
  summaryConfirmed = false,
} = {}) {
  // A summary the student confirmed is saved by the save button, unlike the conversation.
  const savesSummary = activity === 'chat' && summaryConfirmed;
  const temporary = activity === 'photo' || (activity === 'chat' && !savesSummary);
  const save =
    activity === 'photo'
      ? '이 탭에 보관하고 홈으로'
      : savesSummary
        ? '마음 정리 저장하고 홈으로'
        : activity === 'chat'
          ? '대화 마치고 홈으로'
          : '저장하고 홈으로';
  return (
    `<dialog id="activity-leave-dialog" aria-labelledby="activity-leave-title">` +
    `<h2 id="activity-leave-title">작성 중인 ${esc(labels[activity] || '내용')}을 어떻게 할까요?</h2>` +
    `<p>` +
    `${
      savesSummary
        ? '확인한 마음 정리는 저장해야 기록에 남아요. 대화 원문은 저장하지 않아요.'
        : temporary
          ? '이 활동은 서버에 영구 저장하지 않아요. 이 탭에서만 이용할 수 있어요.'
          : '저장하지 않고 나가면 이번에 바꾼 내용은 남지 않아요. 이전에 저장한 기록은 그대로예요.'
    }` +
    `</p>${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}` +
    `<div class="dialog-actions">` +
    `<button type="button" class="button primary" data-action="activity-leave-save">` +
    `${save}</button>` +
    `<button type="button" class="button secondary" data-action="activity-leave-discard">저장하지 않고 나가기</button>` +
    `<button type="button" class="button secondary" data-action="activity-leave-cancel">계속 작성하기</button>` +
    `</div></dialog>`
  );
}
