// 우수작 선정 page (docs/EXCELLENCE_SELECTION_20261220.md). One page, four steps:
// 1 순위 보기 → 2 기록 보기 → 3 AI 추천 → 4 선정. Every server value is escaped. Numbers are
// counts of saved activity and features only: no emotion score, no ranking by emotion kind, no
// risk wording, and zero records is shown as a plain number.
import { escapeHtml as esc, icon } from '../ui.js';
import { classGradeLabel } from '../class-grades.js';
import { MIND_SUMMARY_LABELS } from '../mind-summary.js';
import { feedbackSticker } from '../feedback-notes.js';
import { currentMonth } from '../staff-access.js';
import { EXCELLENCE_STEPS } from '../excellence.js';
import {
  AI_CLASS_CHOICES,
  AI_LIMITS,
  AI_STUDENT_CHOICES,
  FEATURES,
  FIT_LABELS,
  SELECTION_LIMITS,
  TOP_CHOICES,
  rankClasses,
  rankClassesByFeatures,
  rankStudentsByActivity,
  rankStudentsByFeatures,
  selectionId,
} from '../excellence-rules.js';

const STEP_LABELS = {
  rank: '순위 보기',
  records: '기록 보기',
  ai: 'AI 추천',
  select: '선정',
};
const number = value => (Number.isFinite(value) ? value.toLocaleString('ko-KR') : '0');
const decimal = value => (Number.isFinite(value) ? value.toFixed(1) : '0.0');
const roomName = room =>
  room
    ? room.name || [classGradeLabel(room.grade), room.section && room.section + '반'].join(' ')
    : '';
const monthLabel = month => {
  const [year, value] = String(month).split('-');
  return year + '년 ' + Number(value) + '월';
};
const dayLabel = date => {
  const [, month, day] = String(date || '').split('-');
  return month ? Number(month) + '월 ' + Number(day) + '일' : '';
};
const dateLabel = ms =>
  Number.isFinite(ms) ? dayLabel(new Date(ms + 9 * 3600000).toISOString()) : '';
const periodLabel = item =>
  item.period === 'month'
    ? monthLabel(item.periodKey) + ' 돌아보기'
    : dayLabel(item.periodKey) + '부터 한 주 돌아보기';
const safeColor = value => (/^#[0-9a-f]{6}$/i.test(value || '') ? value : '');
const alert = (message, id = '') =>
  message
    ? `<p class="access-note access-error"${id ? ` id="${id}" tabindex="-1"` : ''} role="alert">` +
      `${esc(message)}</p>`
    : '';
const status = text => `<p class="record-meta" role="status">${esc(text)}</p>`;
const heading =
  '<div class="page-heading duty-heading"><div><h1>우수작 선정</h1>' +
  '<p class="muted">이번 학기 기록을 숫자로 살펴보고, 기록을 읽어 본 뒤 우수 작성자와 우수 학급을 골라요. ' +
  '기록을 열면 관리 이력에 남아요.</p></div></div>';
const reload = busy =>
  `<button type="button" class="button secondary small" data-excellence-action="reload"` +
  `${busy ? ' disabled' : ''}>${icon('refresh')}<span>다시 불러오기</span></button>`;

function toggle(action, key, options, current, label) {
  return (
    `<div class="excellence-toggle" role="group" aria-label="${esc(label)}">` +
    options
      .map(
        ([value, text]) =>
          `<button type="button" class="button ${value === current ? 'primary' : 'secondary'} small" ` +
          `data-excellence-action="${action}" data-${key}="${value}" ` +
          `aria-pressed="${value === current}">${esc(text)}</button>`,
      )
      .join('') +
    '</div>'
  );
}
function select(field, id, label, options, current, disabled = false) {
  return (
    `<label class="field excellence-select" for="${id}"><span>${esc(label)}</span>` +
    `<select id="${id}" data-excellence-field="${field}"${disabled ? ' disabled' : ''}>` +
    options
      .map(
        ([value, text]) =>
          `<option value="${esc(value)}"${String(value) === String(current) ? ' selected' : ''}>` +
          `${esc(text)}</option>`,
      )
      .join('') +
    '</select></label>'
  );
}
// A table that scrolls sideways on a phone, with its first column kept in view.
function table(caption, head, rows, empty) {
  if (!rows.length) return `<p class="record-meta">${esc(empty)}</p>`;
  return (
    `<div class="excellence-table-wrap" role="region" aria-label="${esc(caption)}" tabindex="0">` +
    `<table class="excellence-table"><caption class="sr-only">${esc(caption)}</caption>` +
    '<thead><tr>' +
    head.map(text => `<th scope="col">${esc(text)}</th>`).join('') +
    '</tr></thead><tbody>' +
    rows.join('') +
    '</tbody></table></div>'
  );
}
const rankCell = (rank, name, small = '') =>
  '<th scope="row">' +
  (rank
    ? `<span class="excellence-rank">${rank}</span>`
    : '<span class="excellence-rank">–</span>') +
  `<span class="excellence-name"><strong>${esc(name)}</strong>` +
  `${small ? `<small>${esc(small)}</small>` : ''}</span></th>`;
const cell = value => `<td>${value}</td>`;

function pickButton(ctx, { kind, classId, uid = '', name, id, from = '' }) {
  const key = selectionId(kind, classId, uid);
  const on = ctx.picked.has(key);
  return (
    `<button type="button" id="${id}" class="button ${on ? 'primary' : 'secondary'} small excellence-pick" ` +
    `data-excellence-action="pick" data-kind="${kind}" data-class-id="${esc(classId)}"` +
    `${uid ? ` data-uid="${esc(uid)}"` : ''} data-selected="${!on}"` +
    `${from ? ` data-from="${from}"` : ''} aria-pressed="${on}"` +
    `${ctx.busy === key ? ' aria-busy="true"' : ''}>` +
    `${on ? icon('check') + '<span>선정됨</span>' : '<span>선정하기</span>'}` +
    `<span class="sr-only"> · ${esc(name)}</span></button>`
  );
}
const viewButton = (row, id) =>
  `<button type="button" id="${id}" class="button ghost small" data-excellence-action="view" ` +
  `data-class-id="${esc(row.classId)}" data-uid="${esc(row.uid)}">` +
  `기록 보기<span class="sr-only"> · ${esc(row.name)}</span></button>`;

// ---- 1 순위 보기 ----
function activityRanks(state, ctx) {
  const { overview } = state;
  const classes = rankClasses(overview.classes, state.classSort);
  const students = rankStudentsByActivity(overview.students, state.top);
  return (
    '<section class="excellence-section" aria-labelledby="excellence-class-title">' +
    '<div class="excellence-section-head"><h3 id="excellence-class-title">학급 활동 순위</h3>' +
    toggle(
      'class-sort',
      'sort',
      [
        ['total', '전체 합계 순'],
        ['average', '학생 1명당 순'],
      ],
      state.classSort,
      '학급 순위 정렬',
    ) +
    '</div>' +
    '<p class="record-meta">반마다 학생 수가 달라요. ‘학생 1명당’으로 보면 큰 반과 작은 반을 공평하게 비교할 수 있어요.</p>' +
    table(
      '학급 활동 순위',
      [
        '학급',
        '학생',
        '기록한 학생',
        '기록',
        '기록한 날',
        '1명당 기록',
        '1명당 기록한 날',
        '우수 학급',
      ],
      classes.map(
        (room, index) =>
          '<tr>' +
          rankCell(room.rank, roomName(room)) +
          cell(number(room.students) + '명') +
          cell(number(room.writers) + '명') +
          cell(number(room.records) + '개') +
          cell(number(room.activeDays) + '일') +
          cell(decimal(room.perStudent.records) + '개') +
          cell(decimal(room.perStudent.activeDays) + '일') +
          cell(
            pickButton(ctx, {
              kind: 'class',
              classId: room.id,
              name: roomName(room),
              id: 'excellence-pick-class-' + index,
            }),
          ) +
          '</tr>',
      ),
      '운영 중인 학급이 없어요.',
    ) +
    '</section>' +
    '<section class="excellence-section" aria-labelledby="excellence-student-title">' +
    '<div class="excellence-section-head"><h3 id="excellence-student-title">활동 많은 학생</h3>' +
    select(
      'top',
      'excellence-top',
      '몇 명까지',
      TOP_CHOICES.map(value => [value, value + '명']),
      state.top,
    ) +
    '</div>' +
    table(
      '활동 많은 학생',
      ['학생', '학급', '기록', '기록한 날', '기록 보기', '우수 작성자'],
      students.map(
        (row, index) =>
          '<tr>' +
          rankCell(row.rank, row.name, row.label) +
          cell(esc(ctx.roomName(row.classId))) +
          cell(number(row.records) + '개') +
          cell(number(row.activeDays) + '일') +
          cell(viewButton(row, 'excellence-view-activity-' + index)) +
          cell(
            pickButton(ctx, {
              kind: 'student',
              classId: row.classId,
              uid: row.uid,
              name: row.name,
              id: 'excellence-pick-activity-' + index,
            }),
          ) +
          '</tr>',
      ),
      '이번 학기에 기록한 학생이 아직 없어요.',
    ) +
    '</section>'
  );
}

function featureRanks(state, ctx) {
  const { overview } = state;
  const classes = rankClassesByFeatures(overview.classes);
  const students = rankStudentsByFeatures(overview.students, state.top);
  const featureHeads = FEATURES.map(([, label]) => label);
  return (
    '<details class="excellence-fields"><summary>무엇을 세나요?</summary><ul>' +
    FEATURES.map(
      ([, label, description]) => `<li><strong>${esc(label)}</strong> · ${esc(description)}</li>`,
    ).join('') +
    '</ul><p class="record-meta">사진 설명과 AI 대화 횟수는 저장하지 않아서 세지 않아요.</p></details>' +
    '<section class="excellence-section" aria-labelledby="excellence-feature-class-title">' +
    '<h3 id="excellence-feature-class-title">학급 기능 활용</h3>' +
    '<p class="record-meta">‘쓴 기능’은 여섯 가지 중 학생 한 명이 써 본 기능 수의 평균이에요.</p>' +
    table(
      '학급 기능 활용 순위',
      ['학급', '학생', '1명당 쓴 기능', '1명당 사용 횟수', ...featureHeads, '우수 학급'],
      classes.map(
        (room, index) =>
          '<tr>' +
          rankCell(room.rank, roomName(room)) +
          cell(number(room.named) + '명') +
          cell(decimal(room.kindsAverage) + '가지') +
          cell(decimal(room.usesPerStudent) + '번') +
          FEATURES.map(([key]) => cell(number(room.features[key]))).join('') +
          cell(
            pickButton(ctx, {
              kind: 'class',
              classId: room.id,
              name: roomName(room),
              id: 'excellence-pick-feature-class-' + index,
            }),
          ) +
          '</tr>',
      ),
      '운영 중인 학급이 없어요.',
    ) +
    '</section>' +
    '<section class="excellence-section" aria-labelledby="excellence-feature-student-title">' +
    '<div class="excellence-section-head"><h3 id="excellence-feature-student-title">기능을 많이 쓴 학생</h3>' +
    select(
      'top',
      'excellence-top',
      '몇 명까지',
      TOP_CHOICES.map(value => [value, value + '명']),
      state.top,
    ) +
    '</div>' +
    table(
      '기능을 많이 쓴 학생',
      ['학생', '학급', '쓴 기능', '사용 횟수', ...featureHeads, '기록 보기', '우수 작성자'],
      students.map(
        (row, index) =>
          '<tr>' +
          rankCell(row.rank, row.name, row.label) +
          cell(esc(ctx.roomName(row.classId))) +
          cell(number(row.kinds) + '가지') +
          cell(number(row.uses) + '번') +
          FEATURES.map(([key]) => cell(number(row.features[key]))).join('') +
          cell(viewButton(row, 'excellence-view-feature-' + index)) +
          cell(
            pickButton(ctx, {
              kind: 'student',
              classId: row.classId,
              uid: row.uid,
              name: row.name,
              id: 'excellence-pick-feature-' + index,
            }),
          ) +
          '</tr>',
      ),
      '이번 학기에 기록한 학생이 아직 없어요.',
    ) +
    '</section>'
  );
}

function rankStep(state, ctx) {
  return (
    toggle(
      'rank-kind',
      'kind',
      [
        ['activity', '활동 순위'],
        ['feature', '기능 활용 순위'],
      ],
      state.rankKind,
      '순위 종류',
    ) +
    (state.rankKind === 'feature' ? featureRanks(state, ctx) : activityRanks(state, ctx)) +
    '<p class="record-meta excellence-footnote">숫자는 기록한 횟수일 뿐이에요. 감정에는 점수를 매기지 않고, 기록이 적다고 문제가 있다는 뜻도 아니에요.</p>'
  );
}

// ---- 2 기록 보기 ----
function mindSummary(summary) {
  if (!summary) return '';
  const words = list => (list || []).map(word => `<span class="tag">${esc(word)}</span>`).join('');
  return (
    '<div class="duty-summary"><h5>오늘의 마음 정리</h5><dl>' +
    ['mainEmotions', 'otherEmotions']
      .filter(key => summary[key]?.length)
      .map(key => `<div><dt>${MIND_SUMMARY_LABELS[key]}</dt><dd>${words(summary[key])}</dd></div>`)
      .join('') +
    ['situation', 'wish', 'summary']
      .filter(key => summary[key])
      .map(key => `<div><dt>${MIND_SUMMARY_LABELS[key]}</dt><dd>${esc(summary[key])}</dd></div>`)
      .join('') +
    '</dl></div>'
  );
}
function comments(list) {
  if (!list?.length) return '';
  return (
    '<div class="excellence-comments"><h5>담임 선생님 코멘트</h5><ul>' +
    list
      .map(item => {
        const sticker = feedbackSticker(item.sticker);
        return (
          '<li>' +
          (sticker
            ? `<span class="excellence-sticker">${esc(sticker.emoji)} ${esc(sticker.label)}</span>`
            : '') +
          (item.text ? `<p class="duty-body">${esc(item.text)}</p>` : '') +
          (item.at ? `<small>${esc(dateLabel(item.at))}</small>` : '') +
          '</li>'
        );
      })
      .join('') +
    '</ul></div>'
  );
}
function recordList(detail) {
  return (
    (detail.records?.length
      ? '<ol class="duty-records">' +
        detail.records
          .map(record => {
            const color = safeColor(record.color);
            return (
              '<li class="duty-record">' +
              `<p class="record-meta"><time>${esc(dayLabel(record.date))}</time></p>` +
              (color
                ? '<p class="duty-color">' +
                  `<span class="record-swatch" style="background:${color}" aria-hidden="true"></span>` +
                  `${esc(record.colorName || '고른 색')}</p>`
                : '') +
              (record.emotions?.length
                ? '<p class="duty-emotions">' +
                  record.emotions.map(word => `<span class="tag">${esc(word)}</span>`).join('') +
                  '</p>'
                : '') +
              (record.title ? `<h4>${esc(record.title)}</h4>` : '') +
              (record.body ? `<p class="duty-body">${esc(record.body)}</p>` : '') +
              mindSummary(record.mindSummary) +
              comments(record.comments) +
              '</li>'
            );
          })
          .join('') +
        '</ol>'
      : '<p class="record-meta">이 달에 저장한 기록이 없어요.</p>') +
    (detail.reflections?.length
      ? '<section class="duty-reflections"><h4>마음 돌아보기</h4><ul>' +
        detail.reflections
          .map(
            item =>
              `<li><strong>${esc(periodLabel(item))}</strong>` +
              `<p class="duty-body">${esc(item.text)}</p></li>`,
          )
          .join('') +
        '</ul></section>'
      : '')
  );
}
function recordsStep(state, ctx) {
  const v = state.viewer;
  const classes = state.overview.classes;
  const pickClass = v.pickClass || classes[0]?.id || '';
  const students = state.overview.students.filter(row => row.classId === pickClass);
  const picker =
    '<div class="excellence-picker">' +
    select(
      'viewer-class',
      'excellence-viewer-class',
      '학급',
      classes.map(room => [room.id, roomName(room)]),
      pickClass,
      v.loading,
    ) +
    select(
      'viewer-student',
      'excellence-viewer-student',
      '학생',
      [['', '학생을 골라 주세요'], ...students.map(row => [row.uid, row.name])],
      v.pickUid,
      v.loading,
    ) +
    `<button type="button" class="button primary small" data-excellence-action="viewer-open"` +
    `${!v.pickUid || v.loading ? ' disabled' : ''}>기록 보기</button></div>`;
  if (!v.uid)
    return (
      picker +
      '<p class="record-meta">순위표나 AI 추천에서 ‘기록 보기’를 눌러도 여기에서 열려요.</p>'
    );
  const student = v.detail?.student || state.overview.students.find(row => row.uid === v.uid);
  const first = (state.overview.semester?.from || '').slice(0, 7);
  return (
    picker +
    '<article class="excellence-viewer" id="excellence-viewer" tabindex="-1" aria-labelledby="excellence-viewer-name">' +
    '<div class="excellence-viewer-head">' +
    `<h3 id="excellence-viewer-name">${esc(student?.name || '학생 기록')}` +
    `${student?.label ? ` <small>${esc(student.label)}</small>` : ''}` +
    ` <small>${esc(ctx.roomName(v.classId))}</small></h3>` +
    pickButton(ctx, {
      kind: 'student',
      classId: v.classId,
      uid: v.uid,
      name: student?.name || '',
      id: 'excellence-pick-viewer',
    }) +
    '</div>' +
    '<div class="duty-month" role="group" aria-label="달 바꾸기">' +
    `<button type="button" class="button secondary small" data-excellence-action="month" data-step="-1"` +
    `${v.loading || (first && v.month <= first) ? ' disabled' : ''}>이전 달</button>` +
    `<strong aria-live="polite">${esc(monthLabel(v.month))}</strong>` +
    `<button type="button" class="button secondary small" data-excellence-action="month" data-step="1"` +
    `${v.loading || v.month >= ctx.month ? ' disabled' : ''}>다음 달</button>` +
    '</div>' +
    alert(v.error) +
    (v.loading ? status('기록을 불러오고 있어요.') : '') +
    (v.detail ? recordList(v.detail) : '') +
    '</article>'
  );
}

// ---- 3 AI 추천 ----
function aiResult(state, ctx) {
  const result = state.ai.result;
  if (!result) return '';
  const notes = [
    `학생 ${number(result.read)}명의 글을 읽었어요.`,
    result.noText ? `글이 없는 ${number(result.noText)}명은 빼고 읽었어요.` : '',
    result.trimmed
      ? `한 번에 ${AI_LIMITS.pool}명까지 읽어서 글이 적은 ${number(result.trimmed)}명은 이번에 읽지 않았어요. 학년을 골라 범위를 좁혀 보세요.`
      : '',
    result.failed ? `${number(result.failed)}명은 AI가 답하지 못해 빠졌어요.` : '',
  ].filter(Boolean);
  return (
    '<section class="excellence-ai-result" id="excellence-ai-result" tabindex="-1" aria-labelledby="excellence-ai-result-title">' +
    '<h3 id="excellence-ai-result-title">AI 추천 결과</h3>' +
    (result.provider === 'mock'
      ? '<p class="access-note">체험용 가상 추천이에요. 실제 AI를 부르지 않았어요.</p>'
      : '') +
    `<p class="record-meta">${esc(notes.join(' '))}</p>` +
    '<ol class="excellence-criteria-key">' +
    result.criteria.map(text => `<li>${esc(text)}</li>`).join('') +
    '</ol>' +
    '<h4>추천 학생</h4>' +
    (result.students.length
      ? '<ol class="excellence-ai-list">' +
        result.students
          .map(
            (row, index) =>
              '<li class="excellence-ai-card">' +
              '<div class="excellence-ai-card-head">' +
              `<span class="excellence-rank">${row.rank}</span>` +
              `<span class="excellence-name"><strong>${esc(row.name)}</strong>` +
              `<small>${esc([row.label, ctx.roomName(row.classId)].filter(Boolean).join(' · '))}</small></span>` +
              `<span class="record-meta">잘 맞아요 ${row.strong} · 조금 맞아요 ${row.some}</span>` +
              '</div>' +
              '<ul class="excellence-fits">' +
              row.fits
                .map(
                  (fit, position) =>
                    `<li class="is-${fit.level}"><span class="excellence-fit-label">` +
                    `기준 ${position + 1} · ${esc(FIT_LABELS[fit.level])}</span>` +
                    `${fit.reason ? `<span>${esc(fit.reason)}</span>` : ''}</li>`,
                )
                .join('') +
              '</ul>' +
              '<div class="excellence-ai-actions">' +
              viewButton(row, 'excellence-view-ai-' + index) +
              pickButton(ctx, {
                kind: 'student',
                classId: row.classId,
                uid: row.uid,
                name: row.name,
                id: 'excellence-pick-ai-' + index,
              }) +
              '</div></li>',
          )
          .join('') +
        '</ol>'
      : '<p class="record-meta">기준에 맞는 글을 찾지 못했어요. 기준을 조금 넓게 적어 보세요.</p>') +
    (state.ai.classes
      ? '<h4>추천 학급</h4>' +
        (result.classes.length
          ? '<ol class="excellence-ai-list">' +
            result.classes
              .map(
                (room, index) =>
                  '<li class="excellence-ai-card"><div class="excellence-ai-card-head">' +
                  `<span class="excellence-rank">${room.rank}</span>` +
                  `<span class="excellence-name"><strong>${esc(roomName(room))}</strong>` +
                  `<small>읽은 학생 ${number(room.read)}명</small></span>` +
                  `<span class="record-meta">잘 맞아요 ${room.strong} · 조금 맞아요 ${room.some}</span>` +
                  pickButton(ctx, {
                    kind: 'class',
                    classId: room.id,
                    name: roomName(room),
                    id: 'excellence-pick-ai-class-' + index,
                  }) +
                  '</div></li>',
              )
              .join('') +
            '</ol>'
          : '<p class="record-meta">추천할 학급이 없어요.</p>') +
        `<p class="record-meta">학급은 읽은 학생이 ${AI_LIMITS.classMinimum}명 이상인 곳만, 학생들의 평균으로 골라요.</p>`
      : '') +
    '</section>'
  );
}
// "AI가 글을 읽고 있어요. 4/17" — requests of a few students each.
function aiProgress(ai, stopped = false) {
  const requests = ai.run?.requests || [];
  const done = requests.filter(request => request.done).length;
  if (stopped)
    return `${done}/${requests.length}번째 묶음까지 읽었어요. 이어서 하면 남은 학생만 읽어요.`;
  return (
    'AI가 글을 읽고 있어요.' +
    (requests.length ? ` ${done}/${requests.length}` : '') +
    ' 학생이 많으면 몇 분 걸릴 수 있어요.'
  );
}
function aiStep(state, ctx) {
  const { overview, ai } = state;
  const grades = [
    ...new Set(overview.classes.map(room => room.grade).filter(Number.isInteger)),
  ].sort((a, b) => a - b);
  return (
    '<p class="excellence-reminder">AI 추천은 참고용이에요. 최종 선정은 선생님이 해요.</p>' +
    (!overview.ai
      ? '<p class="access-note">AI 추천이 아직 켜져 있지 않아요. 숫자 순위와 기록을 보고 골라 주세요.</p>'
      : `<p class="record-meta">AI가 읽을 수 있는 학생은 ${number(overview.totals.ai)}명이에요. ` +
        '종이 동의서에 ‘AI 평가 활용’을 표시한 학생의 글만 이름·학번·학급 없이 보내요. 사진과 감정 낱말은 보내지 않아요.</p>' +
        (overview.ai === 'mock'
          ? '<p class="access-note">지금은 체험용 가상 AI예요. 실제 AI를 부르지 않아요.</p>'
          : '') +
        `<fieldset class="excellence-criteria"${ai.loading ? ' disabled' : ''}>` +
        `<legend>평가 기준 (${ai.criteria.length}/${AI_LIMITS.criteria})</legend>` +
        '<p class="record-meta">예: 자기 생각을 솔직하게 쓴 글, 친구를 도운 경험을 자세히 쓴 글</p>' +
        '<ol>' +
        ai.criteria
          .map(
            (text, index) =>
              '<li class="excellence-criterion">' +
              `<label class="sr-only" for="excellence-criterion-${index}">기준 ${index + 1}</label>` +
              `<input id="excellence-criterion-${index}" type="text" maxlength="${AI_LIMITS.criterionChars}" ` +
              `data-excellence-field="criterion" data-index="${index}" value="${esc(text)}" ` +
              `placeholder="기준 ${index + 1}" autocomplete="off">` +
              (ai.criteria.length > 1
                ? `<button type="button" class="button ghost small" data-excellence-action="criterion-remove" ` +
                  `data-index="${index}">지우기<span class="sr-only"> · 기준 ${index + 1}</span></button>`
                : '') +
              '</li>',
          )
          .join('') +
        '</ol>' +
        (ai.criteria.length < AI_LIMITS.criteria
          ? `<button type="button" class="button secondary small" data-excellence-action="criterion-add">` +
            `${icon('plus')}<span>기준 더하기</span></button>`
          : '') +
        '</fieldset>' +
        '<div class="excellence-options">' +
        select(
          'ai-grade',
          'excellence-ai-grade',
          '범위',
          [
            [0, '전체 학년'],
            ...grades.map(grade => [grade, classGradeLabel(grade) || grade + '학년']),
          ],
          ai.grade,
          ai.loading,
        ) +
        select(
          'ai-students',
          'excellence-ai-students',
          '추천받을 학생 수',
          AI_STUDENT_CHOICES.map(value => [value, value + '명']),
          ai.students,
          ai.loading,
        ) +
        select(
          'ai-classes',
          'excellence-ai-classes',
          '추천받을 학급 수',
          AI_CLASS_CHOICES.map(value => [value, value ? value + '개 반' : '학급은 안 받기']),
          ai.classes,
          ai.loading,
        ) +
        '</div>' +
        `<button type="button" class="button primary" id="excellence-recommend" data-excellence-action="recommend"` +
        `${ai.loading ? ' disabled' : ''}>AI에게 추천받기</button>` +
        (ai.loading ? status(aiProgress(ai)) : '') +
        alert(ai.error, 'excellence-ai-error') +
        (ai.run && !ai.loading
          ? `<p class="record-meta">${esc(aiProgress(ai, true))}</p>` +
            '<button type="button" class="button secondary" id="excellence-ai-resume" ' +
            'data-excellence-action="ai-resume">이어서 하기</button>'
          : '') +
        aiResult(state, ctx))
  );
}

// ---- 4 선정 ----
function noteField(state, item) {
  const value = state.picks.notes[item.id] ?? item.note;
  const id = 'excellence-note-' + item.id.replace(/[^A-Za-z0-9_-]/g, '_');
  return (
    '<div class="excellence-note excellence-noprint">' +
    `<label class="sr-only" for="${id}">메모 · ${esc(item.name || item.className)}</label>` +
    `<input id="${id}" type="text" maxlength="${SELECTION_LIMITS.note}" data-excellence-field="note" ` +
    `data-id="${esc(item.id)}" value="${esc(value)}" placeholder="선정 이유 메모 (선택)" autocomplete="off">` +
    `<button type="button" class="button secondary small" data-excellence-action="note-save" data-id="${esc(item.id)}"` +
    `${state.picks.busy ? ' disabled' : ''}>메모 저장</button>` +
    '</div>'
  );
}
function pickedItem(state, ctx, item, index) {
  return (
    '<li class="excellence-picked">' +
    '<div class="excellence-picked-head">' +
    `<strong>${esc(item.kind === 'class' ? item.className : item.name)}</strong>` +
    (item.kind === 'student' ? `<small>${esc(item.className)}</small>` : '') +
    `<button type="button" class="button ghost small excellence-noprint" data-excellence-action="pick" ` +
    `data-kind="${item.kind}" data-class-id="${esc(item.classId)}"` +
    `${item.kind === 'student' ? ` data-uid="${esc(item.uid)}"` : ''} data-selected="false" data-from="select" ` +
    `id="excellence-unpick-${index}"${state.picks.busy ? ' disabled' : ''}>빼기` +
    `<span class="sr-only"> · ${esc(item.name || item.className)}</span></button>` +
    '</div>' +
    (item.note ? `<p class="excellence-print-note">${esc(item.note)}</p>` : '') +
    noteField(state, item) +
    `<p class="record-meta">${esc(item.selectedByName)} 선생님 · ${esc(dateLabel(item.selectedAt))}</p>` +
    '</li>'
  );
}
function finalList(state, ctx, { readOnly = false } = {}) {
  const items = (readOnly ? state.admin.items : state.picks.items) || [];
  const semester = (readOnly ? state.admin.semester : state.picks.semester) || {};
  const classes = items.filter(item => item.kind === 'class');
  const students = items.filter(item => item.kind === 'student');
  const groups = [...new Set(students.map(item => item.className))];
  const plain = item =>
    `<li class="excellence-picked"><strong>${esc(item.kind === 'class' ? item.className : item.name)}</strong>` +
    (item.note ? `<p>${esc(item.note)}</p>` : '') +
    `<p class="record-meta">${esc(item.selectedByName)} 선생님 · ${esc(dateLabel(item.selectedAt))}</p></li>`;
  const line = (item, index) => (readOnly ? plain(item) : pickedItem(state, ctx, item, index));
  return (
    `<section class="excellence-final" aria-labelledby="excellence-final-title${readOnly ? '-admin' : ''}">` +
    `<h3 id="excellence-final-title${readOnly ? '-admin' : ''}">${esc(semester.label || '이번 학기')} 우수작 선정 결과</h3>` +
    (items.length
      ? '<h4>우수 학급</h4>' +
        (classes.length
          ? '<ul class="excellence-picked-list">' + classes.map(line).join('') + '</ul>'
          : '<p class="record-meta">아직 고른 학급이 없어요.</p>') +
        '<h4>우수 작성자</h4>' +
        (groups.length
          ? groups
              .map(
                group =>
                  `<h5 class="excellence-group">${esc(group)}</h5><ul class="excellence-picked-list">` +
                  students
                    .filter(item => item.className === group)
                    .map(item => line(item, items.indexOf(item)))
                    .join('') +
                  '</ul>',
              )
              .join('')
          : '<p class="record-meta">아직 고른 학생이 없어요.</p>')
      : '<p class="record-meta">아직 고른 학생이나 학급이 없어요. 순위표, 기록 보기, AI 추천에서 ‘선정하기’를 눌러 주세요.</p>') +
    '</section>'
  );
}
function selectStep(state, ctx) {
  const picks = state.picks;
  return (
    (picks.items === null && picks.loading ? status('선정 목록을 불러오고 있어요.') : '') +
    alert(picks.error, 'excellence-picks-error') +
    (picks.items ? finalList(state, ctx) : '') +
    `<p class="record-meta" id="excellence-picks-message" tabindex="-1" role="status">${esc(picks.message)}</p>` +
    '<div class="excellence-actions excellence-noprint">' +
    `<button type="button" class="button primary" data-excellence-action="print"` +
    `${picks.items?.length ? '' : ' disabled'}>${icon('document')}<span>인쇄하기</span></button>` +
    '</div>' +
    `<p class="record-meta excellence-noprint">한 학급에서 우수 작성자는 ${SELECTION_LIMITS.studentsPerClass}명, 우수 학급은 ${SELECTION_LIMITS.classes}개까지 고를 수 있어요. ` +
    '선정 결과에는 학생 이름이 있으니 인쇄물은 학교 규정대로 보관해 주세요.</p>'
  );
}

function stepsNav(state) {
  const count = state.picks.items?.length || 0;
  return (
    '<nav class="excellence-steps" aria-label="우수작 선정 단계"><ol>' +
    EXCELLENCE_STEPS.map(
      (step, index) =>
        '<li>' +
        `<button type="button" id="excellence-step-${step}" class="excellence-step${state.step === step ? ' is-current' : ''}" ` +
        `data-excellence-action="step" data-step="${step}"${state.step === step ? ' aria-current="step"' : ''}>` +
        `<span class="excellence-step-number" aria-hidden="true">${index + 1}</span>` +
        `<span>${STEP_LABELS[step]}${step === 'select' && count ? ` (${count})` : ''}</span></button></li>`,
    ).join('') +
    '</ol></nav>'
  );
}

// duty: the staff-access controller state (the teacher's duties, read from the server).
export function renderExcellence(state, { duty = null } = {}) {
  const tempAdmin = duty?.duties?.tempAdmin || null;
  const note = text =>
    heading +
    `<section class="panel excellence-page"><p class="access-note">${esc(text)}</p></section>`;
  if (duty?.error)
    return heading + '<section class="panel excellence-page">' + alert(duty.error) + '</section>';
  if (duty && !duty.loaded) return note('맡은 업무를 확인하고 있어요.');
  if (duty && !tempAdmin) return note('임시 관리자로 지정되어 있지 않아요.');
  if (tempAdmin && !tempAdmin.active)
    return (
      heading +
      '<section class="panel excellence-page"><p class="access-note">' +
      esc('임시 관리자 기간이 아니에요. 기간: ' + tempAdmin.startsOn + ' ~ ' + tempAdmin.endsOn) +
      '</p></section>'
    );
  const progress = state.progress || { done: 0, total: 0 };
  if (state.error)
    return (
      heading +
      '<section class="panel excellence-page">' +
      alert(state.error) +
      // The classes already counted are kept: continue from the class that failed.
      (state.index && progress.total
        ? `<p class="record-meta">${number(progress.done)}/${number(progress.total)}반까지 계산했어요.</p>` +
          '<button type="button" class="button primary small" id="excellence-resume" ' +
          `data-excellence-action="resume"${state.loading ? ' disabled' : ''}>이어서 계산하기</button>`
        : '') +
      reload(state.loading) +
      '</section>'
    );
  if (!state.loaded)
    return (
      heading +
      '<section class="panel excellence-page">' +
      status(
        '이번 학기 기록을 세고 있어요.' +
          (progress.total ? ` ${progress.done}/${progress.total}반 계산 중` : ''),
      ) +
      '</section>'
    );
  const overview = state.overview;
  const rooms = new Map(overview.classes.map(room => [room.id, room]));
  const ctx = {
    picked: new Set((state.picks.items || []).map(item => item.id)),
    busy: state.picks.busy,
    roomName: id => roomName(rooms.get(id)),
    month: currentMonth(),
  };
  const body =
    state.step === 'records'
      ? recordsStep(state, ctx)
      : state.step === 'ai'
        ? aiStep(state, ctx)
        : state.step === 'select'
          ? selectStep(state, ctx)
          : rankStep(state, ctx);
  const period = overview.period || tempAdmin;
  return (
    heading +
    '<div class="excellence-period">' +
    `<p class="access-note">${icon('info')}<span>` +
    esc(
      [
        period ? '임시 관리자 기간 ' + period.startsOn + ' ~ ' + period.endsOn : '',
        overview.semester
          ? overview.semester.label +
            ' (' +
            dayLabel(overview.range.from) +
            '부터 ' +
            dayLabel(overview.range.to) +
            '까지)'
          : '',
        '학급 ' + overview.totals.classes + '개 · 학생 ' + overview.totals.students + '명',
      ]
        .filter(Boolean)
        .join(' · '),
    ) +
    '</span></p>' +
    reload(state.loading) +
    '</div>' +
    stepsNav(state) +
    `<section class="panel excellence-page" aria-labelledby="excellence-step-title">` +
    `<h2 id="excellence-step-title" class="excellence-step-title">${EXCELLENCE_STEPS.indexOf(state.step) + 1}. ${STEP_LABELS[state.step]}</h2>` +
    body +
    '</section>'
  );
}

// The administrator's read-only view of the saved result (관리 이력 page).
export function renderExcellenceAdmin(state) {
  const admin = state.admin;
  return (
    '<section class="panel excellence-admin" aria-labelledby="excellence-admin-title">' +
    '<div class="panel-heading"><h2 id="excellence-admin-title">우수작 선정 결과</h2>' +
    `<button type="button" class="button secondary small" data-excellence-action="admin-reload"` +
    `${admin.loading ? ' disabled' : ''}>다시 불러오기</button></div>` +
    '<p class="record-meta">임시 관리자가 고른 결과예요. 이 화면에서는 볼 수만 있어요.</p>' +
    alert(admin.error) +
    (admin.loading && !admin.items ? status('선정 결과를 불러오고 있어요.') : '') +
    (admin.items ? finalList(state, null, { readOnly: true }) : '') +
    '</section>'
  );
}
