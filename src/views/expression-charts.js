// Stage 7: small charts of student-chosen expressions in native HTML/CSS. They take plain lists
// (from src/teacher-dashboard.js expressionDistributions, dailyExpressions and expressionFlow), so
// the same charts can show any record list the caller is allowed to show: today the teacher's
// consented copies, later other permitted sources. Counts are counts of records and words the
// students chose. Nothing here turns a colour or a word into a mood, a score or a ranking.
import { escapeHtml as esc, formatDate } from '../ui.js';

const hexColor = value =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : '';

// The share of each chosen colour as one strip, in the order given (the list beside it).
export function renderColorStrip(colors = []) {
  const items = (Array.isArray(colors) ? colors : []).filter(
    item => hexColor(item.color) && item.count > 0,
  );
  if (!items.length) return '';
  return (
    `<div class="expression-color-strip" aria-hidden="true">` +
    items
      .map(
        item =>
          `<span style="background:${hexColor(item.color)};flex-grow:${Number(item.count)}" ` +
          `title="${esc(item.colorName || '')} ${Number(item.count)}회"></span>`,
      )
      .join('') +
    `</div>`
  );
}

const weekdays = ['월', '화', '수', '목', '금', '토', '일'];
const weekdayOf = date => (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7;
const dayText = day =>
  day.recordCount
    ? `기록 ${day.recordCount}개` +
      (Number.isFinite(day.participantCount) ? `, 학생 ${day.participantCount}명` : '')
    : '기록 없음';
// A day is one cell; a week is one row and a month a Monday-first calendar. Each cell shows the
// number of records and up to four chosen colours. An empty day stays quiet ("—"). The bar is the
// day's count relative to the busiest day of the period, not a mood level.
export function renderDayCalendar({ period = 'week', days = [], label = '날짜별 기록 수' } = {}) {
  const list = Array.isArray(days) ? days.filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day?.date)) : [];
  if (!list.length) return '';
  const max = Math.max(1, ...list.map(day => Number(day.recordCount) || 0));
  const lead = period === 'month' ? weekdayOf(list[0].date) : 0;
  const cells = list.map(day => {
    const count = Number(day.recordCount) || 0;
    const colors = (Array.isArray(day.colors) ? day.colors : []).filter(item =>
      hexColor(item.color),
    );
    const swatches = colors.slice(0, 4);
    return (
      `<li class="expression-day${count ? '' : ' is-empty'}" data-date="${day.date}">` +
      `<span class="expression-day-date" aria-hidden="true">${Number(day.date.slice(8))}</span>` +
      `<span class="expression-day-count" aria-hidden="true">${count ? count + '개' : '—'}</span>` +
      `<span class="expression-day-bar" aria-hidden="true">` +
      `<span style="width:${Math.round((count / max) * 100)}%"></span></span>` +
      (swatches.length
        ? `<span class="expression-day-colors" aria-hidden="true">` +
          swatches
            .map(
              item =>
                `<span class="record-swatch" style="background:${hexColor(item.color)}"></span>`,
            )
            .join('') +
          (colors.length > swatches.length
            ? `<small>+${colors.length - swatches.length}</small>`
            : '') +
          `</span>`
        : '') +
      `<span class="sr-only">${formatDate(day.date)} · ${dayText({ ...day, recordCount: count })}</span>` +
      `</li>`
    );
  });
  return (
    `<div class="expression-calendar expression-calendar-${period === 'month' ? 'month' : period === 'day' ? 'day' : 'week'}">` +
    (period === 'day'
      ? ''
      : `<ol class="expression-calendar-head" aria-hidden="true">` +
        weekdays.map(day => `<li>${day}</li>`).join('') +
        `</ol>`) +
    `<ol class="expression-calendar-days" aria-label="${esc(label)}">` +
    '<li class="expression-day is-blank" aria-hidden="true"></li>'.repeat(lead) +
    cells.join('') +
    `</ol></div>`
  );
}

// Words with how many records used them, in the order given.
export function renderCountList(items = [], emptyText = '표현이 없어요.') {
  const list = Array.isArray(items) ? items : [];
  return list.length
    ? `<ul class="expression-count-list">` +
        list
          .map(
            item =>
              `<li><span>${esc(item.label)}</span><strong>${Number(item.count) || 0}회</strong></li>`,
          )
          .join('') +
        `</ul>`
    : `<p class="empty-note">${esc(emptyText)}</p>`;
}

// Chosen colours with their own swatch, so two colours a student gave the same name (or no name)
// stay apart. Same list style as renderCountList.
export function renderColorCountList(colors = [], emptyText = '고른 색이 없어요.') {
  const list = (Array.isArray(colors) ? colors : []).filter(item => Number(item?.count) > 0);
  return list.length
    ? `<ul class="expression-count-list expression-color-list">` +
        list
          .map(item => {
            const color = hexColor(item.color);
            return (
              `<li><span class="expression-color-name">` +
              (color
                ? `<span class="record-swatch" style="background:${color}" aria-hidden="true"></span>`
                : '') +
              `<span>${esc(item.colorName || '학생이 선택한 색')}</span></span>` +
              `<strong>${Number(item.count) || 0}회</strong></li>`
            );
          })
          .join('') +
        `</ul>`
    : `<p class="empty-note">${esc(emptyText)}</p>`;
}

// Records in date order: date, chosen colour, the student's own words and a mark when the record
// carries a summary the student confirmed.
export function renderExpressionFlow(items = [], emptyText = '이 기간에 기록이 없어요.') {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return `<p class="empty-note">${esc(emptyText)}</p>`;
  return (
    `<ol class="expression-flow">` +
    list
      .map(item => {
        const color = hexColor(item.color);
        const emotions = Array.isArray(item.emotions) ? item.emotions : [];
        return (
          `<li><span class="record-meta">${formatDate(item.date)}</span>` +
          (color
            ? `<span class="record-swatch" style="background:${color}" aria-hidden="true"></span>` +
              `<span class="sr-only">학생이 고른 색 ${esc(item.colorName || color)}</span>`
            : '') +
          emotions.map(label => `<span class="tag">${esc(label)}</span>`).join('') +
          (item.mindSummary ? '<span class="tag lilac">마음 정리</span>' : '') +
          (!color && !emotions.length && !item.mindSummary
            ? '<span class="record-meta">글 기록</span>'
            : '') +
          `</li>`
        );
      })
      .join('') +
    `</ol>`
  );
}
