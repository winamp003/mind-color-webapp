import { COLORS, dateKey } from '../data.js';
import { escapeHtml as esc, icon } from '../ui.js';
import { renderHelpContacts } from './help-contacts.js';

const activities = [
  {
    id: 'color',
    glyph: 'palette',
    title: '색으로 표현하기',
    description: '지금 내 마음과 가까운 색을 선택해요.',
  },
  {
    id: 'emotion',
    glyph: 'heart',
    title: '감정 선택하기',
    description: '지금 느끼는 감정을 골라요.',
  },
  {
    id: 'photo',
    glyph: 'camera',
    title: '사진으로 표현하기',
    description: '오늘의 마음을 사진으로 담아 봐요.',
  },
  {
    id: 'write',
    glyph: 'pen',
    title: '글로 표현하기',
    description: '오늘의 생각을 자유롭게 기록해요.',
  },
  {
    id: 'chat',
    glyph: 'chat',
    title: 'AI와 대화하기',
    description: '누군가에게 이야기하고 싶을 때 이용해요.',
  },
];
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
const DAY_MS = 24 * 60 * 60 * 1000;

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const hasColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const hasExpression = (record, activity) =>
  activity === 'color'
    ? hasColor(record.color)
    : activity === 'emotion'
      ? Array.isArray(record.emotions) && record.emotions.some(hasText)
      : activity === 'write'
        ? hasText(record.title) || hasText(record.body)
        : activity === 'photo'
          ? hasText(record.photo)
          : false;
// Only the signed-in student's own saved records count. Drafts, unsaved and tab-only copies never do.
const ownRecords = (records, studentId) =>
  typeof studentId === 'string' && studentId && Array.isArray(records)
    ? records.filter(record => record && record.studentId === studentId && hasText(record.id))
    : [];
const savedColorOn = (records, key) =>
  records.find(
    record =>
      record.date === key &&
      hasColor(record.color) &&
      record.persisted !== false &&
      record.temporary !== true,
  )?.color || '';

// Seoul calendar day (YYYY-MM-DD) -> the Monday-to-Sunday week that contains it.
function weekOf(day) {
  const base = new Date(`${day}T12:00:00+09:00`);
  if (Number.isNaN(base.getTime())) return [];
  const fromMonday = (base.getUTCDay() + 6) % 7;
  return WEEKDAYS.map((label, index) => ({
    label,
    key: new Date(base.getTime() + (index - fromMonday) * DAY_MS).toISOString().slice(0, 10),
  }));
}

function formatHomeDate(day) {
  const date = new Date(`${day}T12:00:00+09:00`);
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(date);
}

function renderWeekColors(records, day) {
  const days = weekOf(day)
    .map(({ label, key }) => {
      const today = key === day,
        future = key > day,
        color = future ? '' : savedColorOn(records, key);
      const state = future ? 'is-future' : color ? 'is-filled' : 'is-empty';
      const description = future
        ? '아직 오지 않은 날'
        : color
          ? '색을 고른 날'
          : '색을 고르지 않은 날';
      return (
        `<li class="week-color ${state}${today ? ' is-today' : ''}">` +
        `<span class="week-color-dot"${color ? ` style="background:${color}"` : ''} aria-hidden="true">` +
        `</span><span class="week-color-day">${today ? '오늘' : label}</span>` +
        `<span class="sr-only">${label}요일 ${description}</span></li>`
      );
    })
    .join('');
  return (
    `<section class="week-colors" aria-labelledby="week-colors-title">` +
    `<h2 id="week-colors-title">이번 주 나의 마음색</h2><ol class="week-color-list">${days}` +
    `</ol><p class="week-colors-note">직접 고른 색만 모여요. 비어 있는 날도 괜찮아요.</p>` +
    // Stage 7: the whole month and past weeks are on the 마음 달력 screen.
    `<a class="text-link week-colors-link" href="#/student/history">마음 달력에서 돌아보기${icon('chevron')}</a>` +
    `</section>`
  );
}

const moodDots =
  `<span class="activity-mood-dots" aria-hidden="true">` +
  `${COLORS.map(color => `<span style="background:${color.hex}"></span>`).join('')}` +
  `</span>`;
const titleAccent =
  '<span class="title-accent">마음<svg class="title-accent-line" viewBox="0 0 120 12" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
  '<path d="M3 9 C 25 3, 45 12, 70 6 S 108 4, 117 8"/></svg></span>';

export function renderStudentHome({
  records = [],
  studentId,
  day = dateKey(),
  chatCompleted = false,
  expressionDrafts = {},
  // Stage 8: 'open' | 'closed' | undefined (see renderHelpContacts).
  helpRequests,
} = {}) {
  const mine = ownRecords(records, studentId);
  const today = mine.filter(record => record.date === day);
  const cards = activities
    .map(activity => {
      const saved = today.find(
        record =>
          hasExpression(record, activity.id) &&
          record.persisted !== false &&
          (activity.id === 'photo' || record.temporary !== true),
      );
      const temporary = Boolean(
        (saved && activity.id === 'photo') || (activity.id === 'chat' && chatCompleted),
      );
      const complete = Boolean(saved || (activity.id === 'chat' && chatCompleted));
      const pending = expressionDrafts[activity.id];
      const href = pending?.dirty
        ? pending.hash
        : saved
          ? `#/student/${activity.id}/${encodeURIComponent(saved.id)}`
          : `#/student/${activity.id}`;
      let status = activity.id === 'chat' ? '대화 시작하기 →' : '시작하기 →';
      if (pending?.dirty) status = '작성 중 · 이어 쓰기 →';
      else if (temporary)
        status = activity.id === 'chat' ? '대화 마침 · 이 탭에서만' : '이 탭에 임시 보관';
      else if (complete && activity.id === 'color')
        status =
          `<span class="activity-swatch" style="background:${saved.color}" aria-hidden="true">` +
          `</span>${esc(hasText(saved.colorName) ? saved.colorName : '선택한 색')} · 기록 완료`;
      else if (complete && activity.id === 'emotion')
        status = `${esc(saved.emotions.filter(hasText).join(' · '))} · 기록 완료`;
      else if (complete) status = '기록 완료';
      return (
        `<a class="activity-card${complete ? ' is-complete' : ''}${temporary ? ' is-temporary' : ''}${activity.id === 'chat' ? ' activity-card--chat' : ''}" data-activity="${activity.id}" href="${esc(href)}">` +
        `<div class="activity-card-top"><span class="activity-icon">` +
        `${icon(activity.glyph)}</span>` +
        `${activity.id === 'color' ? moodDots : ''}${
          complete ? `<span class="activity-check" aria-hidden="true">${icon('check')}</span>` : ''
        }` +
        `</div><h2>${activity.title}</h2><p>${activity.description}</p>` +
        `<span class="activity-status">${status}</span></a>`
      );
    })
    .join('');
  const dateLabel = formatHomeDate(day);
  return (
    `<section class="activity-home" aria-labelledby="activity-home-title">` +
    `<div class="activity-intro"><div class="activity-heading">` +
    `${dateLabel ? `<p class="activity-date">${dateLabel}</p>` : ''}` +
    `<h1 id="activity-home-title">오늘은 어떤 방식으로 ${titleAccent}을 표현하고 싶나요?</h1>` +
    `<p>하고 싶은 활동만 선택해도 괜찮아요.</p></div>${renderWeekColors(mine, day)}</div>` +
    `<div class="activity-grid">${cards}</div>` +
    `${renderHelpContacts({ requests: helpRequests })}</section>`
  );
}
