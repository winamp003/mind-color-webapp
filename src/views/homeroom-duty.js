// "우리 반 기록" additions (docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md): the class overview
// "우리 반 한눈에", the per-student line in the list, and the comments under each record. Used by
// src/views/staff-duties.js. Every value from the server is escaped; stickers come only from the
// fixed list. Counts are counts of records and chosen words: no score, no ranking, no "미참여".
import { escapeHtml as esc, icon } from '../ui.js';
import { FEEDBACK_TEXT_MAX } from '../feedback-notes.js';
import { renderFeedbackThread, renderStickerPicker } from './feedback-notes.js';
import {
  renderColorCountList,
  renderColorStrip,
  renderCountList,
  renderDayCalendar,
} from './expression-charts.js';
import {
  OVERVIEW_PERIODS,
  buildHomeroomOverview,
  periodStartsAfter,
  shiftOverviewAnchor,
} from '../homeroom-overview.js';
import { kstDateKey } from '../school-roster.js';

const dayLabel = date => {
  const [, month, day] = String(date).split('-');
  return Number(month) + '월 ' + Number(day) + '일';
};
const rangeText = range =>
  range.start === range.end
    ? dayLabel(range.start)
    : dayLabel(range.start) + ' ~ ' + dayLabel(range.end);
const hexColor = value => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '');
const alert = message =>
  message ? `<p class="access-note access-error" role="alert">${esc(message)}</p>` : '';

export function renderHomeroomOverview(target, today = kstDateKey()) {
  if (!target?.classId) return '';
  const summary = target.summary;
  const busy = summary.loading;
  const data = buildHomeroomOverview(summary.data);
  const anchor = summary.anchor || today;
  const atLatest = periodStartsAfter(
    summary.period,
    shiftOverviewAnchor(summary.period, anchor, 1),
    today,
  );
  const button = (action, label, extra = '', disabled = busy) =>
    `<button type="button" class="button secondary small" data-duty-action="${action}"${extra}` +
    `${disabled ? ' disabled' : ''}>${label}</button>`;
  return (
    '<section class="homeroom-overview" id="homeroom-overview" tabindex="-1" aria-labelledby="homeroom-overview-title">' +
    ('<div class="homeroom-overview-head">' +
      '<h2 id="homeroom-overview-title">우리 반 한눈에</h2>') +
    '<div class="homeroom-periods" role="group" aria-label="보기 단위">' +
    OVERVIEW_PERIODS.map(
      ([value, label]) =>
        `<button type="button" class="button ${summary.period === value ? 'primary' : 'secondary'} small" ` +
        `data-duty-action="summary-period" data-period="${value}" aria-pressed="${summary.period === value}"` +
        `${busy ? ' disabled' : ''}>${label}</button>`,
    ).join('') +
    '</div></div>' +
    '<div class="homeroom-overview-nav" role="group" aria-label="기간 옮기기">' +
    button('summary-step', '이전', ' data-step="-1"') +
    (`<strong aria-live="polite">` +
      `${data ? esc(rangeText(data.range)) : esc(dayLabel(anchor))}</strong>`) +
    button('summary-step', '다음', ' data-step="1"', busy || atLatest) +
    button('summary-today', '오늘') +
    '</div>' +
    // Which screen shows what, so the two class screens are not confused.
    '<p class="record-meta homeroom-overview-note">종이 동의서에 ‘담임 열람’이 있는 학생의 모든 기록(공유하지 않은 기록 포함)을 기록마다 한 번씩 세요. ' +
    '학생이 공유·제출한 사본과 그 피드백은 <a class="text-link" href="#/teacher/overview">학급 현황</a>에서 봐요.</p>' +
    alert(summary.error) +
    (busy ? '<p class="record-meta" role="status">우리 반 기록을 세고 있어요.</p>' : '') +
    (data
      ? '<ul class="homeroom-stats">' +
        (`<li><strong>${data.participantCount}명</strong>` +
          `<span>기록한 학생 · 동의서 ${data.consentCount}명 중</span></li>`) +
        `<li><strong>${data.recordCount}개</strong><span>이 기간 기록</span></li>` +
        `<li><strong>${data.activeDays}일</strong><span>기록이 있는 날</span></li>` +
        '</ul>' +
        renderDayCalendar({
          period: data.period,
          days: data.days,
          label: '우리 반 날짜별 기록 수',
        }) +
        '<div class="homeroom-overview-lists">' +
        '<div><h3>학생이 고른 색</h3>' +
        renderColorStrip(data.colors) +
        renderColorCountList(data.colors, '고른 색이 없어요.') +
        '</div><div><h3>학생이 고른 감정</h3>' +
        renderCountList(data.emotions, '고른 감정이 없어요.') +
        '</div></div>' +
        '<p class="record-meta">학생이 직접 고른 색과 감정을 센 횟수예요. 점수나 순위가 아니고, 기록이 없다고 해서 참여하지 않았다는 뜻은 아니에요.</p>' +
        (data.truncated
          ? '<p class="record-meta">기록이 아주 많은 학생은 최근 기록부터 200개까지만 셌어요.</p>'
          : '')
      : '') +
    '</section>'
  );
}

// The student list line for this period: how many records, the previous period beside it, and the
// chosen colours in date order. Roster order is kept by the caller.
export function homeroomStudentLines(target) {
  const data = buildHomeroomOverview(target?.summary?.data);
  const lines = new Map();
  if (!data) return lines;
  for (const row of data.students) {
    if (!row.consent) continue;
    const dots = row.flow.slice(0, 7);
    lines.set(
      row.uid,
      `<span class="record-meta homeroom-student-line">` +
        (row.count ? `이 기간 기록 ${row.count}개` : '이 기간 기록 없음') +
        ` · 지난 기간 ${row.previousCount}개` +
        (dots.length
          ? '<span class="homeroom-dots" aria-hidden="true">' +
            dots
              .map(item =>
                hexColor(item.color)
                  ? `<span class="record-swatch" style="background:${hexColor(item.color)}"></span>`
                  : '<span class="record-swatch is-empty"></span>',
              )
              .join('') +
            (row.flow.length > dots.length
              ? `<small>+${row.flow.length - dots.length}</small>`
              : '') +
            '</span>'
          : '') +
        '</span>',
    );
  }
  return lines;
}

// Comments under one record. 우리 반 기록: the list, the author's hide buttons and one form at a
// time. 기록 둘러보기 (temporary administrator): read-only.
export function renderRecordTalk(page, target, record) {
  const comments = (Array.isArray(record.comments) ? record.comments : []).map(item => ({
    ...item,
    ref: { commentId: item.id },
  }));
  if (page !== 'homeroom')
    return comments.length
      ? '<section class="duty-talk" aria-label="담임 선생님의 소통">' +
          `<h4>담임 선생님의 소통 <span class="tag">${comments.length}개</span></h4>` +
          renderFeedbackThread(comments, { audience: 'reviewer' }) +
          '</section>'
      : '';
  const open = target.commentFor === record.id;
  const busy = target.commentBusy;
  const draft = target.drafts?.get(record.id) || { text: '', sticker: '' };
  return (
    '<section class="duty-talk" aria-label="학생과 소통">' +
    (`<h4>학생과 소통 <span class="tag">` +
      `${comments.length ? comments.length + '개' : '아직 없음'}</span></h4>`) +
    (comments.length ? renderFeedbackThread(comments, { audience: 'teacher', hide: true }) : '') +
    (target.commentNotice === record.id
      ? '<p class="record-meta" role="status">학생에게 전했어요. 학생은 이 기록 아래 ‘선생님과 소통’에서 봐요.</p>'
      : '') +
    (open
      ? `<form id="duty-comment-form" class="teacher-comment-form duty-comment-form" data-record="${esc(record.id)}">` +
        renderStickerPicker({
          selected: draft.sticker,
          disabled: busy,
          prefix: 'duty-sticker',
          attribute: 'data-duty-sticker',
        }) +
        '<label class="field" for="duty-comment-text"><span>학생에게 전할 말</span>' +
        `<textarea id="duty-comment-text" name="comment" data-duty-field="comment" rows="3" ` +
        (`maxlength="${FEEDBACK_TEXT_MAX}"${busy ? ' readonly' : ''}>${esc(draft.text)}` +
          `</textarea></label>`) +
        (`<p class="record-meta"><span id="duty-comment-count">${draft.text.length}` +
          `</span>/1000 · `) +
        '글이나 스티커 하나만 있어도 돼요. 보낸 뒤에는 고칠 수 없고, 잘못 보냈다면 가릴 수 있어요.</p>' +
        alert(target.commentError) +
        '<div class="duty-comment-actions">' +
        `<button type="submit" class="button primary small"${busy ? ' disabled' : ''}>` +
        `${icon('chat')}${busy ? '보내고 있어요' : '소통 전하기'}</button>` +
        `<button type="button" class="button ghost small" data-duty-action="comment-cancel"` +
        `${busy ? ' disabled' : ''}>닫기</button></div></form>`
      : `<button type="button" class="button secondary small" data-duty-action="comment-open" ` +
        `data-record="${esc(record.id)}"${busy ? ' disabled' : ''}>` +
        (`소통 남기기<span class="sr-only"> · ${esc(dayLabel(record.date))} 기록</span>` +
          `</button>`)) +
    '</section>'
  );
}
