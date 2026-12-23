// Stage 7 add-on 1: "선생님과 소통". The teacher's comment form (text and/or one sticker), the
// list of sent comments and the student's section under a dated record. Every value from a
// record goes through escapeHtml; stickers come only from the fixed list.
import { escapeHtml as esc, icon } from '../ui.js';
import {
  FEEDBACK_STICKERS,
  FEEDBACK_TEXT_MAX,
  feedbackSticker,
  feedbackTimeIso,
  formatFeedbackTime,
  hasRecentFeedback,
  isFeedbackSticker,
} from '../feedback-notes.js';
import { staffDutiesMode } from '../privacy-text.js';

function stickerBadge(id) {
  const sticker = feedbackSticker(id);
  return sticker
    ? `<span class="feedback-sticker" data-sticker="${sticker.id}">` +
        `<span class="feedback-sticker-emoji" aria-hidden="true">${sticker.emoji}</span>` +
        `${esc(sticker.label)}</span>`
    : '';
}
function entryMeta(item, audience, mixedSources) {
  const iso = feedbackTimeIso(item.at);
  const parts = [
    iso
      ? `<time datetime="${iso}">${esc(formatFeedbackTime(item.at))}</time>`
      : `<span>${esc(formatFeedbackTime(item.at))}</span>`,
  ];
  if (audience === 'teacher') parts.push(item.mine ? '내가 남김' : '다른 선생님');
  // A comment on the private record itself is always the homeroom teacher's (staff-access server).
  else if (audience === 'reviewer' || item.source === 'record') parts.push('담임 선생님');
  else parts.push('선생님');
  if (mixedSources)
    parts.push(
      item.source === 'submission'
        ? '수행평가 제출물에'
        : item.source === 'record'
          ? audience === 'student'
            ? '내 기록에'
            : '우리 반 기록에서'
          : '공유한 기록에',
    );
  return `<p class="record-meta feedback-entry-meta">${parts.join(' · ')}</p>`;
}
// The author's hide button (user decision C1). The staff-access server checks the author again;
// the button only appears for the signed-in teacher's own comments that carry a hide reference.
function hideButton(item) {
  const ref = item.ref || {};
  const target = ref.commentId
    ? `data-kind="record" data-comment-id="${esc(ref.commentId)}"`
    : `data-kind="copy" data-feedback-id="${esc(ref.feedbackId)}" data-note-id="${esc(ref.noteId || '')}"`;
  return (
    `<button type="button" class="button ghost small feedback-hide" data-duty-action="comment-hide" ${target}>` +
    `가리기<span class="sr-only"> · ${esc(formatFeedbackTime(item.at))}에 남긴 소통</span></button>`
  );
}
export function renderFeedbackThread(entries = [], { audience = 'teacher', hide = false } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const mixed = new Set(list.map(item => item.source).filter(Boolean)).size > 1;
  return (
    `<ol class="feedback-thread">` +
    list
      .map(
        item =>
          `<li class="feedback-entry">` +
          stickerBadge(item.sticker) +
          (item.text ? `<p class="feedback-text">${esc(item.text)}</p>` : '') +
          entryMeta(item, audience, mixed) +
          (hide && audience === 'teacher' && item.mine && item.ref ? hideButton(item) : '') +
          `</li>`,
      )
      .join('') +
    `</ol>`
  );
}

// `prefix` and `attribute` let another form (우리 반 기록) reuse the picker with its own ids.
export function renderStickerPicker({
  selected = '',
  disabled = false,
  prefix = 'feedback-sticker',
  attribute = 'data-feedback-sticker',
} = {}) {
  const chosen = isFeedbackSticker(selected) ? selected : '';
  const option = (value, face, label) =>
    `<label class="sticker-option" for="${prefix}-${value || 'none'}">` +
    `<input type="radio" id="${prefix}-${value || 'none'}" name="sticker" value="${value}" ${attribute} ` +
    `${chosen === value ? 'checked' : ''}>` +
    `<span class="sticker-face" aria-hidden="true">${face}</span><span>${esc(label)}</span></label>`;
  return (
    `<fieldset class="sticker-picker"${disabled ? ' disabled' : ''}>` +
    `<legend>스티커 <small>(하나 고르거나 고르지 않아도 돼요)</small></legend>` +
    `<div class="sticker-options">` +
    option('', '·', '스티커 없음') +
    FEEDBACK_STICKERS.map(sticker => option(sticker.id, sticker.emoji, sticker.label)).join('') +
    `</div></fieldset>`
  );
}

// The teacher's side under one shared or submitted copy. Keeps the ids the app listens to
// (#feedback-form, #teacher-feedback) and the existing label and button names.
export function renderTeacherComments(copy, { heading = 'h3' } = {}) {
  const thread = Array.isArray(copy.feedbackThread) ? copy.feedbackThread : [];
  const editable = copy.feedbackEditable !== false;
  const tag = heading === 'h2' ? 'h2' : 'h3';
  return (
    `<section class="teacher-talk" aria-label="학생과 소통">` +
    `<${tag}>학생과 소통 <span class="tag">${thread.length ? `${thread.length}개` : '아직 없음'}</span></${tag}>` +
    (thread.length
      ? renderFeedbackThread(thread, { audience: 'teacher', hide: staffDutiesMode() })
      : '<p class="empty-note">아직 남긴 피드백이 없어요. 한 줄이나 스티커 하나로 시작해도 좋아요.</p>') +
    `<form id="feedback-form" data-id="${esc(copy.id)}" class="teacher-comment-form">` +
    renderStickerPicker({ selected: copy.feedbackStickerDraft, disabled: !editable }) +
    `<label class="field" for="teacher-feedback"><span>학생에게 전할 피드백</span>` +
    `<textarea id="teacher-feedback" name="feedback" maxlength="${FEEDBACK_TEXT_MAX}" rows="4" ` +
    `placeholder="표현에서 발견한 점이나 함께 나누고 싶은 이야기를 적어 주세요." ${editable ? '' : 'disabled'}>` +
    `${esc(copy.feedbackDraft ?? '')}</textarea></label>` +
    `<p class="record-meta">글이나 스티커 중 하나만 있어도 보낼 수 있어요. 보낸 피드백은 고치거나 지울 수 없고, 이 기록을 공유·제출한 학생에게만 보여요. 최대 1,000자.${
      staffDutiesMode() ? ' 잘못 보낸 내 피드백은 가릴 수 있어요.' : ''
    }</p>` +
    `<button class="button primary" type="submit" ${editable ? '' : 'disabled'}>` +
    `${icon('chat')}피드백 전하기</button></form></section>`
  );
}

const demoPreview = [
  {
    id: 'demo-preview-1',
    sticker: 'read',
    text: '오늘 기록 잘 읽었어요. 이 색을 고른 이유가 궁금해요.',
    at: null,
  },
  { id: 'demo-preview-2', sticker: 'support', text: '', at: null },
];
// With the staff duties on, the preview also shows a homeroom comment on a record not shared.
const demoHomeroomPreview = {
  id: 'demo-preview-3',
  sticker: 'pat',
  text: '오늘 하루도 수고했어요.',
  at: null,
  source: 'record',
};
function studentThread(record) {
  if (Array.isArray(record.feedbackThread) && record.feedbackThread.length)
    return record.feedbackThread;
  const legacy = typeof record.feedback === 'string' ? record.feedback.trim() : '';
  return legacy ? [{ id: 'first', text: legacy, sticker: '', at: null }] : [];
}
// The student's "선생님과 소통" under a dated record. It appears once a teacher has written.
// In the DEV demo it shows a labelled synthetic preview instead.
export function renderTeacherTalk(record, { demo = false } = {}) {
  const thread = studentThread(record);
  if (!thread.length && !(demo && !record.temporary)) return '';
  const preview = !thread.length;
  const staff = staffDutiesMode();
  const shown = preview
    ? staff
      ? [...demoPreview.map(item => ({ ...item, source: 'shared' })), demoHomeroomPreview]
      : demoPreview
    : thread;
  const onRecord = shown.some(item => item.source === 'record');
  const onCopy = shown.some(item => item.source !== 'record');
  return (
    `<section class="feedback-note teacher-talk" aria-label="선생님과 소통">` +
    `<h2>${icon('chat')}선생님과 소통</h2>` +
    (preview
      ? staff
        ? '<p class="record-meta">체험 미리보기 · 가상 예시예요. 실제로는 공유하거나 제출한 기록에 선생님이 글과 스티커를 남길 수 있고, 학교 동의서가 있으면 담임 선생님은 공유하지 않은 기록에도 남길 수 있어요.</p>'
        : '<p class="record-meta">체험 미리보기 · 가상 예시예요. 실제로는 선생님께 공유하거나 제출한 기록에만 선생님이 글과 스티커를 남길 수 있어요.</p>'
      : '') +
    renderFeedbackThread(shown, { audience: 'student' }) +
    (!preview && onCopy
      ? '<p class="record-meta">공유나 제출을 취소하면 선생님의 이야기도 함께 보이지 않아요. 다시 공유하면 다시 보여요.</p>'
      : '') +
    (!preview && onRecord
      ? '<p class="record-meta">담임 선생님이 기록을 보고 남긴 이야기는 공유와 상관없이 보여요.</p>'
      : '') +
    `</section>`
  );
}

// The small mark on a record card in the student's list.
export function renderFeedbackBadge(record, now = Date.now()) {
  const thread = studentThread(record);
  if (!thread.length) return '';
  return hasRecentFeedback(thread, now)
    ? '<span class="feedback-dot is-new">새 소통 도착</span>'
    : `<span class="feedback-dot">선생님과 소통 ${thread.length}</span>`;
}
