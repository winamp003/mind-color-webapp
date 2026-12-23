// Stage 6: "오늘의 마음 정리" card in the conversation. The AI draft, the student's edits and the
// confirmed summary are labelled separately; nothing is saved until the student saves it.
import { escapeHtml as esc, icon } from '../ui.js';
import { privacyText } from '../privacy-text.js';
import {
  MIND_SUMMARY_FIELDS,
  MIND_SUMMARY_LABELS,
  MIND_SUMMARY_LIMITS,
  MIND_SUMMARY_LIST_FIELDS,
  MIND_SUMMARY_PROMPTS,
} from '../mind-summary.js';

function renderColor(target) {
  return target?.color
    ? `<span class="record-swatch" style="background:${esc(target.color)}"></span>` +
        `<span>${esc(target.colorName || '이름 없는 색')}</span>`
    : '<span class="mind-summary-empty">저장한 마음색이 아직 없어요. 색 활동에서 고를 수 있어요.</span>';
}
function renderValue(fields, field, missing) {
  const value = fields?.[field];
  const empty = Array.isArray(value) ? !value.length : !value;
  if (!empty)
    return Array.isArray(value)
      ? value.map(word => `<span class="tag">${esc(word)}</span>`).join('')
      : `<span>${esc(value)}</span>`;
  return (
    '<span class="mind-summary-empty">아직 이야기하지 않았어요</span>' +
    (missing
      ? `<small class="mind-summary-prompt">이어서 생각해 볼 질문 · ${esc(MIND_SUMMARY_PROMPTS[field])}</small>`
      : '')
  );
}
function renderFields(fields, { target, showPrompts = false } = {}) {
  return (
    `<dl class="mind-summary-fields">` +
    `<div><dt>${MIND_SUMMARY_LABELS.color}</dt><dd>${renderColor(target)}</dd></div>` +
    MIND_SUMMARY_FIELDS.map(
      field =>
        `<div><dt>${MIND_SUMMARY_LABELS[field]}</dt>` +
        `<dd>${renderValue(fields, field, showPrompts)}</dd></div>`,
    ).join('') +
    `</dl>`
  );
}
function renderEditor(summary) {
  return (
    `<form id="mind-summary-form" class="mind-summary-form" novalidate>` +
    MIND_SUMMARY_FIELDS.map(field => {
      const id = 'mind-summary-' + field;
      const list = MIND_SUMMARY_LIST_FIELDS.includes(field);
      const value = esc(summary.inputs?.[field] ?? '');
      return (
        `<label class="field" for="${id}"><span>${MIND_SUMMARY_LABELS[field]}</span>` +
        (list
          ? `<input id="${id}" data-summary-field="${field}" type="text" maxlength="160" value="${value}" ` +
            `placeholder="쉼표로 나눠 최대 ${MIND_SUMMARY_LIMITS[field]}개" aria-describedby="${id}-help">` +
            `<small id="${id}-help" class="record-meta">감정 하나당 ${MIND_SUMMARY_LIMITS.word}자까지, 쉼표로 나눠 적어요.</small>`
          : `<textarea id="${id}" data-summary-field="${field}" rows="2" maxlength="${MIND_SUMMARY_LIMITS[field]}" ` +
            `placeholder="${esc(MIND_SUMMARY_PROMPTS[field])}">${value}</textarea>`) +
        `</label>`
      );
    }).join('') +
    `<p class="record-meta">말하지 않은 칸은 비워 두어도 괜찮아요.</p>` +
    `<div class="mind-summary-actions">` +
    `<button class="button primary" type="submit">이대로 확인할래요</button>` +
    `<button type="button" class="button secondary" data-action="summary-continue">더 이야기할래요</button>` +
    `<button type="button" class="button ghost" data-action="summary-discard">저장하지 않을래요</button>` +
    `</div></form>`
  );
}

export function renderMindSummary(summary, { target = null, canSave = true } = {}) {
  if (!summary) return '';
  const heading =
    `<div class="panel-heading"><h2 id="mind-summary-title" tabindex="-1">${icon('heart')}오늘의 마음 정리</h2>` +
    `<span class="tag ${summary.phase === 'confirmed' ? 'green' : 'lilac'}">` +
    `${
      summary.phase === 'loading'
        ? '정리하는 중'
        : summary.phase === 'confirmed'
          ? '내가 확인한 정리'
          : summary.source === 'manual'
            ? '내가 직접 쓰는 정리'
            : summary.phase === 'edit'
              ? '내가 고치는 중'
              : 'AI가 정리한 초안'
    }</span></div>`;
  const open = `<section id="mind-summary" class="panel mind-summary" aria-labelledby="mind-summary-title" aria-busy="${summary.phase === 'loading'}">`;
  if (summary.phase === 'loading')
    return (
      open +
      heading +
      `<p class="chat-status chat-typing" role="status">대화에서 내가 한 말을 정리하고 있어요…</p>` +
      `<div class="mind-summary-actions"><button type="button" class="button secondary small" data-action="summary-discard">정리 취소</button></div>` +
      `</section>`
    );
  const error = summary.error
    ? `<p class="form-error" role="alert">${esc(summary.error)}</p>`
    : '<p class="form-error" role="alert"></p>';
  if (summary.phase === 'edit')
    return (
      open +
      heading +
      `<p class="muted">${
        summary.source === 'manual'
          ? 'AI 없이도 내 말로 정리할 수 있어요.'
          : 'AI 초안을 내 말로 고쳐 주세요. 마지막 결정은 내가 해요.'
      }</p>` +
      error +
      `<p class="record-meta">${MIND_SUMMARY_LABELS.color}: ${renderColor(target)}</p>` +
      renderEditor(summary) +
      `</section>`
    );
  if (summary.phase === 'review')
    return (
      open +
      heading +
      `<p class="muted">AI가 대화에서 내가 직접 한 말만 옮겼어요. 내가 말하지 않은 칸은 비워 두었어요. ` +
      `색이나 사진으로 마음을 정하지 않았어요.</p>` +
      error +
      renderFields(summary.fields, { target, showPrompts: true }) +
      `<div class="mind-summary-actions" role="group" aria-label="마음 정리 확인">` +
      `<button type="button" class="button primary" data-action="summary-confirm">내 마음과 맞아요</button>` +
      `<button type="button" class="button secondary" data-action="summary-edit">조금 수정할래요</button>` +
      `<button type="button" class="button secondary" data-action="summary-continue">더 이야기할래요</button>` +
      `<button type="button" class="button ghost" data-action="summary-discard">저장하지 않을래요</button>` +
      `</div></section>`
    );
  return (
    open +
    heading +
    `<p class="muted">내가 확인한 마음 정리예요. 저장하기 전에는 기록에 남지 않아요.</p>` +
    error +
    renderFields(summary.saved, { target }) +
    (canSave
      ? `<form id="journal-save-form" data-activity="chat" class="mind-summary-save">` +
        `<p class="save-note">${
          target?.id
            ? '오늘 가장 최근 기록에 이 정리를 함께 저장해요. 이미 공유하거나 제출한 사본은 바뀌지 않아요.'
            : privacyText().summaryNew
        }${privacyText().summaryTail} 대화 원문과 AI 초안은 저장하지 않아요.</p>` +
        `<div class="mind-summary-actions">` +
        `<button class="button primary" type="submit">${icon('check')}기록에 저장하기</button>` +
        `<button type="button" class="button secondary" data-action="summary-edit">다시 고칠래요</button>` +
        `<button type="button" class="button ghost" data-action="summary-discard">저장하지 않을래요</button>` +
        `</div></form>`
      : `<p class="record-meta">이 화면에서는 저장하지 않아요.</p>`) +
    `</section>`
  );
}

// The saved summary in a record view (student record detail and teacher copy detail).
export function renderSavedMindSummary(record, { audience = 'student' } = {}) {
  if (!record?.mindSummary) return '';
  return (
    `<section class="mind-summary saved-mind-summary" aria-label="학생이 확인한 마음 정리">` +
    `<h3>${audience === 'teacher' ? '학생이 확인한 마음 정리' : '내가 확인한 마음 정리'}</h3>` +
    renderFields(record.mindSummary, {
      target: { color: record.color, colorName: record.colorName },
    }) +
    `<p class="record-meta">${
      record.mindSummary.origin === 'manual'
        ? '학생이 직접 쓴 정리예요.'
        : record.mindSummary.origin === 'edited'
          ? 'AI 초안을 학생이 고쳐 확인한 정리예요.'
          : 'AI 초안을 학생이 확인한 정리예요.'
    } 대화 원문과 AI 분석은 포함하지 않아요.</p></section>`
  );
}
