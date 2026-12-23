// Teacher duty pages (docs/ROLES_AND_FIRST_LOGIN_20261220.md): 우리 반 기록 (homeroom),
// 수업 분위기 (subject), 기록 둘러보기 (temporary administrator). Everything comes from the
// staff-access server after its checks; every value is escaped. Emotions are counted as the
// student chose them: no score, no ranking, no good-or-bad colouring.
import { escapeHtml as esc, face, icon } from '../ui.js';
import { EMOTIONS } from '../data.js';
import { classGradeLabel } from '../class-grades.js';
import { MIND_SUMMARY_LABELS } from '../mind-summary.js';
import { currentMonth, dutyClasses } from '../staff-access.js';
import { homeroomStudentLines, renderHomeroomOverview, renderRecordTalk } from './homeroom-duty.js';

// Fixed categorical order (one hue per emotion card, never by rank); validated as an adjacent set
// with the dataviz palette check. Words a student wrote are grouped as one neutral slice.
const SLOT_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const OTHER_COLOR = '#8c8a86';
const OTHER_LABEL = '직접 쓴 감정';
const emotionIndex = new Map(EMOTIONS.map((item, index) => [item.label, index]));
const colorOf = label =>
  emotionIndex.has(label) ? SLOT_COLORS[emotionIndex.get(label)] : OTHER_COLOR;
const faceOf = label => EMOTIONS.find(item => item.label === label)?.face || 'unsure';
const roomName = room =>
  room ? [classGradeLabel(room.grade), room.name || room.section].filter(Boolean).join(' · ') : '';
const monthLabel = month => {
  const [year, value] = String(month).split('-');
  return year + '년 ' + Number(value) + '월';
};
const dayLabel = date => {
  const [, month, day] = String(date).split('-');
  return Number(month) + '월 ' + Number(day) + '일';
};
const periodLabel = item =>
  item.period === 'month'
    ? monthLabel(item.periodKey) + ' 돌아보기'
    : dayLabel(item.periodKey) + '부터 한 주 돌아보기';
const safeColor = value => (/^#[0-9a-f]{6}$/i.test(value || '') ? value : '');
const heading = (title, description) =>
  `<div class="page-heading duty-heading"><div><h1>${esc(title)}</h1>` +
  `<p class="muted">${esc(description)}</p></div></div>`;
const reload = (page, busy) =>
  `<button type="button" class="button secondary" data-duty-action="reload" data-page="${page}"` +
  `${busy ? ' disabled' : ''}>다시 불러오기</button>`;
const alert = message =>
  message ? `<p class="access-note access-error" role="alert">${esc(message)}</p>` : '';
const loading = text => `<p class="record-meta" role="status">${esc(text)}</p>`;

const roomText = room => `${esc(roomName(room))}${room.subject ? ' · ' + esc(room.subject) : ''}`;
// One class: its name as plain text, so the teacher always sees which class the page is about.
function classPicker(page, rooms, selected, busy, placeholder = '') {
  if (!rooms.length && !placeholder) return '';
  if (rooms.length === 1 && !placeholder)
    return `<p class="duty-class-name"><span>학급</span> <strong>${roomText(rooms[0])}</strong></p>`;
  return (
    '<label class="field duty-class-picker"><span>학급</span>' +
    `<select id="duty-class-${page}" data-duty-field="class" data-page="${page}"` +
    `${busy ? ' disabled' : ''}>` +
    (placeholder ? `<option value="">${esc(placeholder)}</option>` : '') +
    rooms
      .map(
        room =>
          `<option value="${esc(room.id)}"${room.id === selected ? ' selected' : ''}>` +
          `${roomText(room)}</option>`,
      )
      .join('') +
    '</select></label>'
  );
}

function mindSummary(summary) {
  if (!summary) return '';
  const words = list => (list || []).map(word => `<span class="tag">${esc(word)}</span>`).join('');
  return (
    '<div class="duty-summary"><h4>오늘의 마음 정리</h4><dl>' +
    (summary.mainEmotions?.length
      ? `<div><dt>${MIND_SUMMARY_LABELS.mainEmotions}</dt><dd>` +
        `${words(summary.mainEmotions)}</dd></div>`
      : '') +
    (summary.otherEmotions?.length
      ? `<div><dt>${MIND_SUMMARY_LABELS.otherEmotions}</dt><dd>` +
        `${words(summary.otherEmotions)}</dd></div>`
      : '') +
    ['situation', 'wish', 'summary']
      .filter(key => summary[key])
      .map(key => `<div><dt>${MIND_SUMMARY_LABELS[key]}</dt><dd>${esc(summary[key])}</dd></div>`)
      .join('') +
    '</dl></div>'
  );
}

function studentDetail(page, target) {
  const detail = target.detail;
  const student = detail?.student;
  const month = target.month;
  // The server says which months may be read (this school year, since the student joined).
  const allowed = target.allowed;
  const latest = month >= (allowed?.last || currentMonth());
  const earliest = Boolean(allowed) && month <= allowed.first;
  return (
    '<div class="duty-detail" id="duty-detail" tabindex="-1">' +
    `<button type="button" class="button ghost small" data-duty-action="close" data-page="${page}"` +
    (`${target.loading ? ' disabled' : ''}>${icon('back')}<span>학생 목록</span>` + `</button>`) +
    (`<h2>` +
      `${esc(student?.name || '학생 기록')}${
        student?.label ? ` <small>${esc(student.label)}</small>` : ''
      }` +
      `</h2>`) +
    '<div class="duty-month" role="group" aria-label="달 바꾸기">' +
    `<button type="button" class="button secondary small" data-duty-action="month" data-page="${page}" ` +
    `data-step="-1"${target.loading || earliest ? ' disabled' : ''}>이전 달</button>` +
    `<strong aria-live="polite">${esc(monthLabel(month))}</strong>` +
    `<button type="button" class="button secondary small" data-duty-action="month" data-page="${page}" ` +
    `data-step="1"${target.loading || latest ? ' disabled' : ''}>다음 달</button>` +
    '</div>' +
    (allowed
      ? `<p class="record-meta">${esc(monthLabel(allowed.first))}부터 볼 수 있어요. ` +
        (page === 'browse'
          ? '이번 학년도 기록만 보여요.</p>'
          : '이번 학년도에, 이 학급에 들어온 뒤 쓴 기록만 보여요.</p>')
      : '') +
    alert(target.error) +
    (target.loading ? loading('기록을 불러오고 있어요.') : '') +
    (detail
      ? (detail.records.length
          ? '<ol class="duty-records">' +
            detail.records
              .map(record => {
                const color = safeColor(record.color);
                return (
                  '<li class="duty-record">' +
                  `<p class="record-meta"><time>${esc(dayLabel(record.date))}</time></p>` +
                  (color
                    ? `<p class="duty-color">` +
                      `<span class="record-swatch" style="background:${color}" aria-hidden="true">` +
                      `</span>` +
                      `${esc(record.colorName || '고른 색')}</p>`
                    : '') +
                  (record.emotions.length
                    ? `<p class="duty-emotions">` +
                      `${record.emotions
                        .map(word => `<span class="tag">${esc(word)}</span>`)
                        .join('')}` +
                      `</p>`
                    : '') +
                  (record.title ? `<h3>${esc(record.title)}</h3>` : '') +
                  (record.body ? `<p class="duty-body">${esc(record.body)}</p>` : '') +
                  mindSummary(record.mindSummary) +
                  // Homeroom comments (우리 반 기록: write and hide; 기록 둘러보기: read only).
                  renderRecordTalk(page, target, record) +
                  '</li>'
                );
              })
              .join('') +
            '</ol>'
          : '<p class="record-meta">이 달에 저장한 기록이 없어요.</p>') +
        (detail.reflections?.length
          ? '<section class="duty-reflections"><h3>마음 돌아보기</h3><ul>' +
            detail.reflections
              .map(
                item =>
                  `<li><strong>${esc(periodLabel(item))}</strong>` +
                  `<p class="duty-body">${esc(item.text)}</p></li>`,
              )
              .join('') +
            '</ul></section>'
          : '')
      : '') +
    '</div>'
  );
}

function studentList(page, target) {
  const overview = target.overview;
  if (!overview) return '';
  const rows = overview.students || [];
  if (!rows.length) return '<p class="record-meta">이 학급에 학생이 없어요.</p>';
  const allowed = rows.filter(row => row.consent).length;
  // 우리 반 한눈에: this period's count and colours per student, when the overview has loaded.
  const lines = page === 'homeroom' ? homeroomStudentLines(target) : new Map();
  return (
    // The temporary administrator needs no paper consent item (decision D5).
    (page === 'browse'
      ? `<p class="record-meta">학생 ${rows.length}명</p>`
      : `<p class="record-meta">동의서를 낸 학생 ${allowed}명 / 전체 ${rows.length}명</p>`) +
    '<ul class="duty-student-list">' +
    rows
      .map(
        row =>
          `<li class="duty-student${row.consent ? '' : ' is-locked'}">` +
          `<span class="duty-student-name"><strong>${esc(row.name)}</strong>` +
          `${row.label ? `<small>${esc(row.label)}</small>` : ''}</span>` +
          (row.consent
            ? (lines.get(row.uid) ||
                `<span class="record-meta">최근 30일 기록 ${esc(row.recentCount ?? 0)}개</span>`) +
              `<button type="button" class="button secondary small" data-duty-action="student" ` +
              `data-page="${page}" data-uid="${esc(row.uid)}"${target.loading ? ' disabled' : ''}>` +
              `기록 보기<span class="sr-only"> · ${esc(row.name)}</span></button>`
            : '<span class="record-meta">종이 동의서가 없어 볼 수 없어요</span>') +
          '</li>',
      )
      .join('') +
    '</ul>'
  );
}

function recordsPage(page, state, rooms, placeholder) {
  const target = state[page];
  return (
    `<section class="panel duty-page" id="duty-${page}" tabindex="-1">` +
    classPicker(page, rooms, target.classId, target.loading, placeholder) +
    (target.studentUid
      ? studentDetail(page, target)
      : alert(target.error) +
        (target.error ? reload(page, target.loading) : '') +
        (target.loading ? loading('학생 목록을 불러오고 있어요.') : '') +
        (page === 'homeroom' ? renderHomeroomOverview(target) : '') +
        studentList(page, target)) +
    '</section>'
  );
}

// The same page id as the loaded page, so 다시 불러오기 can leave the focus on the region.
function dutyState(page, state, missing) {
  const open = `<section class="panel duty-page" id="duty-${page}" tabindex="-1">`;
  if (state.error) return open + alert(state.error) + reload(page, state.loading) + '</section>';
  if (!state.loaded) return open + loading('맡은 업무를 확인하고 있어요.') + '</section>';
  return missing
    ? open +
        `<p class="access-note">${esc(missing)}</p>` +
        `${reload(page, state.loading)}</section>`
    : '';
}

export function renderHomeroomRecords(state) {
  const rooms = dutyClasses('homeroom', state.duties);
  return (
    heading(
      '우리 반 기록',
      '종이 동의서에 ‘담임 열람’을 표시한 학생의 기록과 마음 돌아보기를 볼 수 있어요. 볼 때마다 관리 이력에 남아요.',
    ) +
    (dutyState('homeroom', state, state.loaded && !rooms.length ? '담임 학급이 없어요.' : '') ||
      recordsPage('homeroom', state, rooms))
  );
}

function pie(distribution) {
  const total = distribution.reduce((sum, item) => sum + item.count, 0);
  if (!total) return '';
  let angle = -Math.PI / 2;
  const point = value =>
    [60 + 56 * Math.cos(value), 60 + 56 * Math.sin(value)].map(n => n.toFixed(2));
  const slices = distribution
    .map(item => {
      const share = item.count / total;
      const title = `<title>${esc(item.label)} ${item.count}번 (${Math.round(share * 100)}%)</title>`;
      if (share >= 0.9999)
        return (
          `<circle cx="60" cy="60" r="56" fill="${item.color}" stroke="#fff" stroke-width="2">` +
          `${title}</circle>`
        );
      const start = point(angle);
      angle += share * Math.PI * 2;
      const end = point(angle);
      return (
        `<path d="M60 60 L${start[0]} ${start[1]} A56 56 0 ${share > 0.5 ? 1 : 0} 1 ${end[0]} ${end[1]} Z" ` +
        `fill="${item.color}" stroke="#fff" stroke-width="2">${title}</path>`
      );
    })
    .join('');
  return (
    '<svg class="mood-pie" viewBox="0 0 120 120" role="img" aria-labelledby="mood-pie-text">' +
    slices +
    '</svg>'
  );
}
// Standard emotion cards keep their own slice and colour; written words share one slice.
export function moodSlices(distribution) {
  const slices = [],
    other = { label: OTHER_LABEL, color: OTHER_COLOR, count: 0, words: [] };
  for (const item of distribution || []) {
    if (emotionIndex.has(item.emotion))
      slices.push({
        label: item.emotion,
        color: colorOf(item.emotion),
        count: item.count,
        students: item.students,
      });
    else {
      other.count += item.count;
      other.words.push(item);
    }
  }
  slices.sort((a, b) => emotionIndex.get(a.label) - emotionIndex.get(b.label));
  return other.count ? [...slices, other] : slices;
}

export function renderSubjectMood(state) {
  const rooms = dutyClasses('mood', state.duties);
  const mood = state.mood;
  const data = mood.data;
  const missing = state.loaded && !rooms.length ? '수업 학급이 등록되어 있지 않아요.' : '';
  const slices = data ? moodSlices(data.distribution) : [];
  const total = slices.reduce((sum, item) => sum + item.count, 0);
  const percent = count => (total ? Math.round((count / total) * 100) : 0);
  const other = slices.find(item => item.words);
  return (
    heading(
      '수업 학급 분위기',
      '종이 동의서에 ‘교과담임 감정 열람’을 표시한 학생이 직접 고른 감정만 세어요. 글·사진·AI 대화는 볼 수 없고, 감정에 점수를 매기지 않아요.',
    ) +
    (dutyState('mood', state, missing) ||
      '<section class="panel duty-page" id="duty-mood" tabindex="-1">' +
        '<div class="duty-toolbar">' +
        classPicker('mood', rooms, mood.classId, mood.loading) +
        '<div class="duty-days" role="group" aria-label="기간">' +
        [7, 30]
          .map(
            days =>
              `<button type="button" class="button ${mood.days === days ? 'primary' : 'secondary'} small" ` +
              `data-duty-action="days" data-days="${days}" aria-pressed="${mood.days === days}"` +
              `${mood.loading ? ' disabled' : ''}>최근 ${days}일</button>`,
          )
          .join('') +
        '</div></div>' +
        alert(mood.error) +
        (mood.error ? reload('mood', mood.loading) : '') +
        // 추가 기능 2: a class emotion worksheet for this class (the worksheet page checks the duty).
        (mood.classId && !mood.loading
          ? '<div class="worksheet-actions cohort-from-mood">' +
            `<button type="button" class="button secondary" data-action="worksheet-cohort-from-mood" ` +
            `data-class-id="${esc(mood.classId)}">이 학급 감정 학습지 만들기</button></div>`
          : '') +
        (mood.loading ? loading('감정 비율을 세고 있어요.') : '') +
        (data
          ? `<p class="record-meta">동의서를 낸 학생 ${esc(data.included)}명 / 전체 ${esc(data.total)}명 · ` +
            `${esc(dayLabel(data.range?.from))}~${esc(dayLabel(data.range?.to))}</p>` +
            (total
              ? '<div class="mood-chart">' +
                pie(slices) +
                `<p id="mood-pie-text" class="sr-only">학생이 고른 감정 ${total}번 가운데 ` +
                esc(slices.map(item => item.label + ' ' + percent(item.count) + '%').join(', ')) +
                '</p>' +
                '<ul class="mood-legend">' +
                slices
                  .map(
                    item =>
                      `<li>` +
                      `<span class="mood-swatch" style="background:${item.color}" aria-hidden="true">` +
                      `</span>` +
                      `<span class="mood-legend-label">${esc(item.label)}</span>` +
                      (`<span class="mood-legend-value">` +
                        `${item.count}번 · ${percent(item.count)}%</span></li>`),
                  )
                  .join('') +
                '</ul></div>' +
                (other
                  ? `<p class="record-meta">` +
                    `${OTHER_LABEL} · ${esc(
                      other.words
                        .slice(0, 8)
                        .map(item => item.emotion + ' ' + item.count)
                        .join(', '),
                    )}` +
                    `</p>`
                  : '')
              : '<p class="record-meta">이 기간에 고른 감정이 없어요.</p>') +
            (data.students?.length
              ? '<h2 class="duty-subheading">학생별로 고른 감정</h2><ul class="mood-students">' +
                data.students
                  .map(row => {
                    const top = row.top || [];
                    const main = top[0]?.emotion;
                    return (
                      '<li class="mood-student">' +
                      (`<span class="mood-face" aria-hidden="true">` +
                        `${face(main ? faceOf(main) : 'unsure')}</span>`) +
                      `<span class="duty-student-name"><strong>${esc(row.name)}</strong>` +
                      `${row.label ? `<small>${esc(row.label)}</small>` : ''}` +
                      `<small>기록 ${esc(row.recordCount)}개</small></span>` +
                      (top.length
                        ? '<ul class="mood-bars">' +
                          top
                            .map(
                              item =>
                                `<li><span class="mood-bar-label">${esc(item.emotion)}</span>` +
                                (`<span class="mood-bar">` +
                                  `<span style="width:${Math.max(
                                    8,
                                    Math.round((item.count / Math.max(1, row.recordCount)) * 100),
                                  )}%;background:${colorOf(item.emotion)}">` +
                                  `</span></span>`) +
                                `<span class="mood-bar-value">${item.count}번</span></li>`,
                            )
                            .join('') +
                          '</ul>'
                        : '<p class="record-meta">고른 감정이 없어요.</p>') +
                      '</li>'
                    );
                  })
                  .join('') +
                '</ul>'
              : '')
          : '') +
        '</section>')
  );
}

export function renderTempAdminReview(state) {
  const tempAdmin = state.duties?.tempAdmin;
  const period = state.period || tempAdmin;
  const missing =
    state.loaded && !tempAdmin?.active
      ? tempAdmin
        ? '임시 관리자 기간이 아니에요. 기간: ' + tempAdmin.startsOn + ' ~ ' + tempAdmin.endsOn
        : '임시 관리자로 지정되어 있지 않아요.'
      : '';
  return (
    heading(
      '학생 기록 둘러보기',
      '임시 관리자 기간에만 열려요. 기간 동안 모든 학생의 기록(비공개 기록 포함)과 마음 돌아보기를 볼 수 있고, 볼 때마다 관리 이력에 남아요.',
    ) +
    (dutyState('browse', state, missing) ||
      (period
        ? `<p class="access-note duty-period">${icon('info')}<span>임시 관리자 기간 · ` +
          `${esc(period.startsOn)} ~ ${esc(period.endsOn)}</span></p>`
        : '') +
        recordsPage('browse', state, state.browseClasses || [], '학급을 골라 주세요') +
        (state.browseClasses && !state.browse.classId && !state.browse.loading
          ? '<p class="record-meta">학급을 고르면 학생 목록이 보여요.</p>'
          : ''))
  );
}

export function renderDutyPage(page, state) {
  if (page === 'homeroom') return renderHomeroomRecords(state);
  if (page === 'mood') return renderSubjectMood(state);
  return renderTempAdminReview(state);
}
