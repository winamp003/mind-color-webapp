// Stage 7: 마음 달력, the student's own history. Built only from the student's saved records already
// in memory and from the "마음 돌아보기" state of src/student-history-controller.js. Every value the
// student wrote is escaped. Empty days stay quiet: nothing marks them as missing.
import { escapeHtml as esc, icon } from '../ui.js';
import { recordLabel } from '../domain.js';
import { MIND_SUMMARY_LABELS } from '../mind-summary.js';
import { staffDutiesMode } from '../privacy-text.js';
import {
  WEEKDAY_LABELS,
  REFLECTION_MAX_LENGTH,
  reflectionWording,
  savedOwnRecords,
  summarizePeriod,
  comparePeriods,
  monthCells,
  weekDays,
  dayColors,
  dayLabel,
  rangeTitle,
  rangeName,
  periodRange,
  shiftAnchor,
} from '../student-history.js';

const isColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
// 받침이 있으면 과/을, 없으면 와/를 ("지난달과", "이번 주를").
function hasFinalConsonant(word) {
  const code = String(word).trim().slice(-1).charCodeAt(0) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0;
}
const withAnd = word => word + (hasFinalConsonant(word) ? '과' : '와');
const withObject = word => word + (hasFinalConsonant(word) ? '을' : '를');
const seoulDay = millis =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(millis));

export function renderRecordViewSwitch(current) {
  return (
    `<nav class="record-view-switch" aria-label="마음 기록 보기 방식">` +
    [
      ['records', '기록 목록', 'book'],
      ['history', '마음 달력', 'palette'],
    ]
      .map(
        ([page, label, glyph]) =>
          `<a class="record-view-link${page === current ? ' is-active' : ''}" href="#/student/${page}"` +
          `${page === current ? ' aria-current="page"' : ''}>${icon(glyph)}${label}</a>`,
      )
      .join('') +
    `</nav>`
  );
}

function groupByDay(records) {
  const days = new Map();
  for (const record of records) {
    if (!days.has(record.date)) days.set(record.date, []);
    days.get(record.date).push(record);
  }
  return days;
}

function renderDayCell(day, state, byDay, withWeekday) {
  const list = byDay.get(day) || [];
  const today = day === state.today;
  const weekday = WEEKDAY_LABELS[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7];
  const number = `<span class="history-date">${Number(day.slice(8, 10))}</span>`;
  const top = withWeekday ? `<span class="history-weekday">${today ? '오늘' : weekday}</span>` : '';
  if (day > state.today)
    return (
      `<span class="history-day is-future">${top}<span aria-hidden="true">${number}</span>` +
      `<span class="sr-only">${esc(dayLabel(day))}, 아직 오지 않은 날</span></span>`
    );
  const colors = dayColors(list);
  const dots =
    colors
      .slice(0, 3)
      .map(item => `<span class="history-dot" style="background:${esc(item.color)}"></span>`)
      .join('') +
    (colors.length > 3 ? `<span class="history-dot-more">+${colors.length - 3}</span>` : '') +
    (!colors.length && list.length ? '<span class="history-dot is-plain"></span>' : '');
  const description = list.length
    ? `기록 ${list.length}개${colors.length ? `, 고른 색 ${colors.length}가지` : ''}`
    : '기록 없음';
  const selected = day === state.day;
  return (
    `<button type="button" id="history-day-${day}" class="history-day` +
    `${list.length ? ' has-records' : ' is-empty'}${today ? ' is-today' : ''}${selected ? ' is-selected' : ''}"` +
    ` data-action="history-day" data-day="${day}" aria-pressed="${selected}"` +
    `${today ? ' aria-current="date"' : ''}` +
    ` aria-label="${esc(`${dayLabel(day)}${today ? ', 오늘' : ''}, ${description}`)}">` +
    `${top}${number}<span class="history-dots" aria-hidden="true">${dots}</span></button>`
  );
}

function renderCalendar(state, byDay) {
  const { period, range } = state;
  const unit = { day: '날', week: '주', month: '달' }[period];
  const nextBlocked = periodRange(period, shiftAnchor(period, state.anchor, 1)).start > state.today;
  const tabs =
    `<div class="history-periods" role="group" aria-label="보기 단위">` +
    [
      ['day', '하루'],
      ['week', '한 주'],
      ['month', '한 달'],
    ]
      .map(
        ([value, label]) =>
          `<button type="button" id="history-period-${value}" class="history-period${value === period ? ' is-active' : ''}"` +
          ` data-action="history-period" data-period="${value}" aria-pressed="${value === period}">${label}</button>`,
      )
      .join('') +
    `</div>`;
  const navigator =
    `<div class="history-nav">` +
    `<button type="button" id="history-prev" class="button secondary small history-step" data-action="history-prev" aria-label="이전 ${unit}">` +
    `${icon('back')}</button>` +
    `<h2 id="history-range-title" class="history-range-title">${esc(rangeTitle(range))}</h2>` +
    `<button type="button" id="history-next" class="button secondary small history-step" data-action="history-next" aria-label="다음 ${unit}"` +
    `${nextBlocked ? ' aria-disabled="true"' : ''}>${icon('chevron')}</button>` +
    `<button type="button" id="history-today" class="button secondary small" data-action="history-today">오늘</button>` +
    `</div>`;
  let grid = '';
  if (period === 'month')
    grid =
      `<div class="history-month">` +
      `<ol class="history-weekdays" aria-hidden="true">` +
      `${WEEKDAY_LABELS.map(label => `<li>${label}</li>`).join('')}</ol>` +
      `<ol class="history-grid" aria-label="${esc(rangeTitle(range))} 마음색 달력">` +
      `${monthCells(range.key)
        .map(day =>
          day
            ? `<li class="history-cell">${renderDayCell(day, state, byDay, false)}</li>`
            : '<li class="history-cell is-blank" aria-hidden="true"></li>',
        )
        .join('')}` +
      `</ol></div>`;
  else if (period === 'week')
    grid =
      `<ol class="history-grid history-grid--week" aria-label="${esc(rangeTitle(range))} 마음색">` +
      `${weekDays(state.anchor)
        .map(day => `<li class="history-cell">${renderDayCell(day, state, byDay, true)}</li>`)
        .join('')}` +
      `</ol>`;
  return (
    `<section class="panel history-calendar" aria-labelledby="history-range-title">` +
    `<div class="history-toolbar">${tabs}${navigator}</div>${grid}` +
    (period === 'day'
      ? ''
      : '<p class="history-note">내가 직접 고른 색만 점으로 보여요. 비어 있는 날도 괜찮아요.</p>') +
    `</section>`
  );
}

function renderDayRecord(record) {
  const emotions = (record.emotions || []).filter(
    value => typeof value === 'string' && value.trim(),
  );
  const body = typeof record.body === 'string' ? record.body.trim().replace(/\s+/g, ' ') : '';
  const excerpt = body.length > 60 ? `${body.slice(0, 60)}…` : body;
  const color = isColor(record.color);
  return (
    `<li><a class="history-record" href="#/student/record/${esc(record.id)}" data-history-record="${esc(record.id)}">` +
    `<span class="record-swatch${color ? '' : ' is-plain'}"${color ? ` style="background:${esc(record.color)}"` : ''} aria-hidden="true"></span>` +
    `<span class="history-record-copy"><strong>${esc(recordLabel(record))}</strong>` +
    `${color && record.colorName ? `<span class="record-meta">${esc(record.colorName)}</span>` : ''}` +
    `${
      emotions.length
        ? `<span class="history-record-emotions">${emotions.map(value => `<span class="tag">${esc(value)}</span>`).join('')}</span>`
        : ''
    }` +
    `${excerpt ? `<span class="history-record-excerpt">${esc(excerpt)}</span>` : ''}` +
    `${record.mindSummary ? `<span class="history-record-flag">${icon('check')}내가 확인한 마음 정리</span>` : ''}` +
    `</span>${icon('chevron')}</a></li>`
  );
}

function renderDayPanel(state, byDay) {
  const day = state.period === 'day' ? state.anchor : state.day;
  if (!day)
    return (
      `<section class="panel history-day-panel" aria-labelledby="history-day-title">` +
      `<h2 id="history-day-title">날짜를 골라 보세요</h2>` +
      `<p class="muted">달력에서 날짜를 누르면 그날 남긴 기록을 볼 수 있어요.</p></section>`
    );
  const list = byDay.get(day) || [];
  return (
    `<section class="panel history-day-panel" aria-labelledby="history-day-title">` +
    `<div class="history-panel-heading"><h2 id="history-day-title">${esc(dayLabel(day))}` +
    `${day === state.today ? ' · 오늘' : ''}</h2>` +
    `${list.length ? `<span class="record-meta">기록 ${list.length}개</span>` : ''}</div>` +
    (list.length
      ? `<ul class="history-record-list">${list.map(renderDayRecord).join('')}</ul>`
      : `<p class="muted history-empty">${
          day === state.today
            ? '오늘은 아직 남긴 기록이 없어요. 원할 때 <a class="text-link" href="#/student/home">홈</a>에서 남길 수 있어요.'
            : '이날은 남긴 기록이 없어요. 비어 있는 날도 괜찮아요.'
        }</p>`) +
    `</section>`
  );
}

function renderEmotionCounts(emotions, limit = 12) {
  if (!emotions.length) return '<p class="muted history-empty">고른 감정이 없어요.</p>';
  const shown = emotions.slice(0, limit);
  return (
    `<ul class="history-counts">` +
    `${shown
      .map(
        item =>
          `<li><span class="tag">${esc(item.label)}</span><span class="history-count">${item.count}번</span></li>`,
      )
      .join('')}` +
    `</ul>` +
    (emotions.length > limit
      ? `<p class="record-meta">그 밖에 ${emotions.length - limit}가지 감정도 있어요.</p>`
      : '')
  );
}

function renderColorCounts(colors, limit = 8) {
  if (!colors.length) return '<p class="muted history-empty">고른 색이 없어요.</p>';
  return (
    `<ul class="history-counts history-color-counts">` +
    `${colors
      .slice(0, limit)
      .map(
        item =>
          `<li><span class="record-swatch" style="background:${esc(item.color)}" aria-hidden="true"></span>` +
          `<span class="history-color-name">${esc(item.colorName || '이름 없는 색')}</span>` +
          `<span class="history-count">${item.count}번</span></li>`,
      )
      .join('')}` +
    `</ul>` +
    (colors.length > limit
      ? `<p class="record-meta">그 밖에 ${colors.length - limit}가지 색도 있어요.</p>`
      : '')
  );
}

const countLine = (summary, period) =>
  `${period === 'day' ? '' : `기록한 날 ${summary.days}일 · `}기록 ${summary.records.length}개`;

function renderInsights(summary, name, period) {
  return (
    `<section class="panel history-insights" aria-labelledby="history-insights-title">` +
    `<div class="history-panel-heading"><h2 id="history-insights-title">${esc(name)} 내가 표현한 마음</h2>` +
    `<span class="record-meta">${countLine(summary, period)}</span></div>` +
    `<div class="history-insight-grid">` +
    `<div><h3>자주 표현한 감정</h3>${renderEmotionCounts(summary.emotions)}</div>` +
    `<div><h3>내가 고른 색</h3>${renderColorCounts(summary.colors)}</div></div>` +
    `<p class="history-note">내가 직접 고른 감정과 색만 세어요. 많고 적음에 좋고 나쁨은 없어요.</p>` +
    `</section>`
  );
}

function renderCompare(comparison, state) {
  const names = [comparison.previous, comparison.current].map(item =>
    rangeName(item.range, state.today),
  );
  const column = (summary, name) =>
    `<div class="history-compare-col"><h3>${esc(name)}</h3>` +
    `<p class="record-meta">${countLine(summary, state.period)}</p>` +
    (summary.records.length
      ? `<p class="history-compare-label">고른 색</p>${renderColorCounts(summary.colors, 6)}` +
        `<p class="history-compare-label">표현한 감정</p>${renderEmotionCounts(summary.emotions, 6)}`
      : '<p class="muted history-empty">남긴 기록이 없어요.</p>') +
    `</div>`;
  return (
    `<section class="panel history-compare" aria-labelledby="history-compare-title">` +
    `<h2 id="history-compare-title">${esc(withAnd(names[0]))} ${esc(names[1])} 나란히 보기</h2>` +
    `<div class="history-compare-grid">${column(comparison.previous, names[0])}${column(comparison.current, names[1])}</div>` +
    (comparison.together.length
      ? `<p class="history-together">두 기간에 모두 표현한 감정 ` +
        `${comparison.together.map(label => `<span class="tag">${esc(label)}</span>`).join('')}</p>`
      : '') +
    `<p class="history-note">그때와 지금의 표현을 나란히 놓아 볼 뿐, 변화를 평가하지 않아요.</p>` +
    `</section>`
  );
}

function renderSummaries(summary, name) {
  const items = summary.summaries.map(record => {
    const value = record.mindSummary;
    const words = [...(value.mainEmotions || []), ...(value.otherEmotions || [])];
    const text = value.summary || value.situation || value.wish || '';
    return (
      `<li class="history-summary"><div class="history-panel-heading">` +
      `<h3>${esc(dayLabel(record.date))}</h3>` +
      `<a class="text-link" href="#/student/record/${esc(record.id)}" data-history-record="${esc(record.id)}">기록 열기</a></div>` +
      (words.length
        ? `<p class="history-summary-words"><span class="sr-only">${esc(MIND_SUMMARY_LABELS.mainEmotions)}: </span>` +
          `${words.map(word => `<span class="tag">${esc(word)}</span>`).join('')}</p>`
        : '') +
      (text ? `<p class="history-summary-text">${esc(text)}</p>` : '') +
      `</li>`
    );
  });
  return (
    `<section class="panel history-summaries" aria-labelledby="history-summaries-title">` +
    `<h2 id="history-summaries-title">${esc(name)} 내가 확인한 마음 정리</h2>` +
    (items.length
      ? `<ul class="history-summary-list">${items.join('')}</ul>` +
        `<p class="history-note">AI 초안을 내가 확인하거나 고친 정리, 직접 쓴 정리만 모여요. 대화 원문은 저장하지 않아요.</p>`
      : `<p class="muted history-empty">저장한 마음 정리가 없어요. AI와 이야기한 뒤 내가 확인해 저장한 정리만 이곳에 모여요.</p>`) +
    `</section>`
  );
}

function renderReflection(reflection, name) {
  if (!reflection) return '';
  const r = reflection;
  const open =
    `<section class="panel history-reflection" aria-labelledby="history-reflection-title">` +
    `<h2 id="history-reflection-title">${esc(name)} 마음 돌아보기</h2>` +
    `<p class="history-private">${icon('lock')}${reflectionWording(staffDutiesMode()).visibility} 공유나 제출에는 들어가지 않아요.</p>`;
  const errorLine = message =>
    `<p id="history-reflection-error" class="form-error" role="alert" tabindex="-1">${esc(message)}</p>`;
  if (r.status === 'unavailable')
    return open + '<p class="muted">로그인한 뒤에 쓸 수 있어요.</p></section>';
  if (r.status === 'loading')
    return open + '<p class="record-meta" role="status">돌아보기를 불러오고 있어요.</p></section>';
  if (r.status === 'error')
    return (
      open +
      errorLine('마음 돌아보기를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.') +
      `<button type="button" id="history-reflection-retry" class="button secondary small" data-action="history-reflection-retry">다시 불러오기</button>` +
      `</section>`
    );
  if (r.saved && !r.editing) {
    const when = r.saved.updatedAt
      ? `${dayLabel(seoulDay(r.saved.updatedAt), false)}에 저장했어요`
      : '방금 저장했어요';
    const actions = r.confirming
      ? `<div class="history-reflection-confirm" role="group" aria-label="돌아보기 지우기 확인">` +
        `<p>이 돌아보기를 지울까요? 지운 글은 되돌릴 수 없어요.</p>` +
        `<button type="button" id="history-reflection-delete-confirm" class="button danger small" data-action="history-reflection-delete-confirm"${r.busy ? ' disabled' : ''}>지우기</button>` +
        `<button type="button" id="history-reflection-delete-cancel" class="button secondary small" data-action="history-reflection-delete-cancel">취소</button>` +
        `</div>`
      : `<div class="history-reflection-actions">` +
        (r.canWrite
          ? `<button type="button" id="history-reflection-edit" class="button secondary small" data-action="history-reflection-edit"${r.busy ? ' disabled' : ''}>${icon('pen')}고치기</button>`
          : '') +
        `<button type="button" id="history-reflection-delete" class="button secondary small" data-action="history-reflection-delete"${r.busy ? ' disabled' : ''}>지우기</button>` +
        `</div>`;
    return (
      open +
      (r.error ? errorLine(r.error) : '') +
      `<div id="history-reflection-saved" class="history-reflection-saved" tabindex="-1">` +
      `<p class="history-reflection-text">${esc(r.saved.text)}</p>` +
      `<p class="record-meta">${when}</p></div>${actions}` +
      (r.canWrite
        ? ''
        : '<p class="record-meta">고치려면 <a class="text-link" href="#/student/settings">개인정보와 AI 이용</a>에서 기본 기록 저장에 동의해 주세요.</p>') +
      `</section>`
    );
  }
  const locked = !r.canWrite || r.busy;
  return (
    open +
    (r.canWrite
      ? ''
      : '<p class="principle-note">기본 기록 저장에 동의하면 쓸 수 있어요. <a class="text-link" href="#/student/settings">개인정보와 AI 이용</a></p>') +
    (r.error ? errorLine(r.error) : '') +
    `<form id="history-reflection-form" class="history-reflection-form" data-period-id="${esc(r.id)}">` +
    `<label class="field" for="history-reflection-text"><span>${esc(withObject(name))} 돌아보며 떠오르는 것을 자유롭게 적어 보세요.</span>` +
    `<textarea id="history-reflection-text" name="text" rows="5" maxlength="${REFLECTION_MAX_LENGTH}"` +
    ` placeholder="예: 기억에 남는 순간, 자주 고른 색을 보며 든 생각, 나에게 해 주고 싶은 말"${locked ? ' disabled' : ''}>` +
    `${esc(r.draft)}</textarea></label>` +
    `<span class="record-meta character-count"><span id="history-reflection-count">${r.draft.length}</span> /1,000자</span>` +
    `<div class="history-reflection-actions">` +
    `<button class="button primary" type="submit"${locked ? ' disabled' : ''}>${r.busy ? '저장하고 있어요' : reflectionWording(staffDutiesMode()).button}</button>` +
    (r.saved
      ? `<button type="button" id="history-reflection-cancel" class="button secondary" data-action="history-reflection-cancel"${r.busy ? ' disabled' : ''}>취소</button>`
      : '') +
    `</div></form></section>`
  );
}

// Leaving the calendar with a note not saved (AGENTS.md §6 leave guard). Same dialog markup as the
// activity editor's leave question; staying is the first button, so Enter keeps the writing.
function renderLeaveDialog() {
  return (
    `<dialog id="history-leave-dialog" aria-labelledby="history-leave-title">` +
    `<h2 id="history-leave-title">쓰고 있던 마음 돌아보기를 어떻게 할까요?</h2>` +
    `<p>아직 저장하지 않았어요. 저장하지 않고 나가면 이번에 쓴 내용은 남지 않아요. 전에 저장한 돌아보기는 그대로예요.</p>` +
    `<div class="dialog-actions">` +
    `<button type="button" class="button primary" data-action="history-leave-stay">계속 쓰기</button>` +
    `<button type="button" class="button secondary" data-action="history-leave-discard">저장하지 않고 나가기</button>` +
    `</div></dialog>`
  );
}

export function renderStudentHistory({
  records = [],
  studentId,
  history,
  demo = false,
  demoSamples = false,
}) {
  const state = history;
  const mine = savedOwnRecords(records, studentId);
  const byDay = groupByDay(
    // Newest first inside each day: summarizePeriod sorts the same way.
    summarizePeriod(mine, { start: '0000-01-01', end: '9999-12-31' }).records,
  );
  const comparison = comparePeriods(mine, state.period, state.anchor);
  const name = rangeName(state.range, state.today);
  return (
    `<div class="page-heading"><div><p class="eyebrow">MY CALENDAR</p><h1>마음 달력</h1>` +
    `<p class="muted">내가 고른 색과 감정으로 지난 마음을 돌아봐요.</p></div></div>` +
    renderRecordViewSwitch('history') +
    (demo && demoSamples
      ? `<section class="panel history-demo"><p>체험 기록이 비어 있으면 달력이 조용해요. 가상 기록으로 달력·마음 정리·돌아보기를 살펴볼 수 있어요.</p>` +
        `<button type="button" class="button secondary small" data-action="demo-history-samples">체험용 가상 기록 채우기</button></section>`
      : '') +
    `<div class="history-layout"><div class="history-main">` +
    renderCalendar(state, byDay) +
    renderDayPanel(state, byDay) +
    `</div><div class="history-side">` +
    renderInsights(comparison.current, name, state.period) +
    renderReflection(state.reflection, name) +
    `</div></div>` +
    renderCompare(comparison, state) +
    renderSummaries(comparison.current, name) +
    (state.leaving ? renderLeaveDialog() : '')
  );
}
