import { escapeHtml as esc, formatDate } from '../ui.js';
import { recordLabel } from '../domain.js';
import { dateKey } from '../data.js';
import {
  buildTeacherDashboard,
  expressionFlow,
  isDateInTeacherPeriod,
} from '../teacher-dashboard.js';
import {
  renderColorStrip,
  renderCountList,
  renderDayCalendar,
  renderExpressionFlow,
} from './expression-charts.js';
import { renderSavedMindSummary } from './mind-summary.js';
import { renderTeacherComments } from './feedback-notes.js';
import { formatFeedbackTime } from '../feedback-notes.js';

export function renderTeacherPeriodControls({ period = 'week', anchor = dateKey() } = {}) {
  return (
    `<div class="toolbar teacher-period-controls">` +
    `<label class="field" for="teacher-period"><span>조회 기간</span>` +
    `<select id="teacher-period">` +
    `${[
      ['day', '일별'],
      ['week', '주별'],
      ['month', '월별'],
    ]
      .map(
        ([value, label]) =>
          `<option value="${value}" ${period === value ? 'selected' : ''}>${label}` + `</option>`,
      )
      .join('')}` +
    `</select></label><label class="field" for="teacher-date"><span>기준 날짜</span>` +
    `<input type="date" id="teacher-date" value="${esc(anchor)}"></label></div>`
  );
}
export function renderTeacherRecordLinks() {
  return (
    '<nav class="teacher-record-links" aria-label="학생 기록 메뉴">' +
    '<a class="button secondary small" href="#/teacher/shared">공유 기록</a>' +
    '<a class="button secondary small" href="#/teacher/submissions">수행평가 제출물</a>' +
    '<a class="button secondary small" href="#/teacher/feedback">피드백</a></nav>'
  );
}
const number = value => (Number.isFinite(value) ? String(value) : '0');
// Counts that ask the teacher to act link to the page where they act, only while there is something to do.
const summaryLinks = {
  'pending-feedback': ['#/teacher/feedback', '피드백 쓰러 가기'],
  'help-requests': ['#/teacher/alerts', '확인하러 가기'],
};
function summary(model) {
  const s = model.summary;
  return (
    `<div class="teacher-dashboard-summary stats-grid">` +
    `${[
      ['students', '학급 전체 인원', s.studentCount, '명'],
      ['participants', '표현을 공유한 학생', s.participantCount, '명'],
      ['records', '동의한 표현 기록', s.recordCount, '개'],
      ['pending-feedback', '피드백 대기 기록', s.pendingFeedbackCount, '개'],
      ['help-requests', '교사 확인 요청', s.helpRequestCount, '건'],
    ]
      .map(([metric, label, count, unit]) => {
        const link = summaryLinks[metric] && count > 0 ? summaryLinks[metric] : null;
        return (
          `<section class="stat-card${link ? ' has-action' : ''}" data-metric="${metric}"><p class="muted">${label}` +
          `</p>` +
          `${
            count === null
              ? '<strong>시범 미활성</strong>'
              : `<strong data-count="${count}">${count}<small>${unit}</small></strong>`
          }` +
          `${link ? `<a class="stat-card-link" href="${link[0]}">${link[1]} →</a>` : ''}` +
          `</section>`
        );
      })
      .join('')}` +
    `</div>`
  );
}
function distributions(model) {
  const emotionTotal = model.emotionDistribution.reduce((sum, item) => sum + item.count, 0),
    colorTotal = model.colorDistribution.reduce((sum, item) => sum + item.count, 0);
  return (
    `<div class="teacher-distributions"><section class="panel">` +
    `<h2>학생이 직접 표현한 감정</h2><p class="record-meta">기록 기준 · 복수 감정은 각각 집계합니다.</p>` +
    `${
      emotionTotal
        ? `<ul class="teacher-distribution-list">` +
          `${model.emotionDistribution
            .map(
              item =>
                `<li><span>${esc(item.label)}</span>` +
                `<meter min="0" max="${emotionTotal}" value="${item.count}" aria-label="${esc(item.label)} ${item.count}회">` +
                `${item.count}</meter><strong>${item.count}회</strong></li>`,
            )
            .join('')}` +
          `</ul>`
        : '<p class="empty-note">선택한 기간에 공유된 감정 표현이 없습니다.</p>'
    }` +
    `</section><section class="panel"><h2>학생이 선택한 색</h2>` +
    `<p class="record-meta">실제 색과 학생이 적은 이름·의미만 표시합니다.</p>` +
    `${
      colorTotal
        ? renderColorStrip(model.colorDistribution) +
          `<ul class="teacher-distribution-list">` +
          `${model.colorDistribution
            .map(
              item =>
                `<li>` +
                `<span class="record-swatch" style="background:${item.color}" aria-hidden="true">` +
                `</span><span>${esc(item.colorName)} <small>${item.color}</small></span>` +
                `<strong>${item.count}회</strong></li>`,
            )
            .join('')}` +
          `</ul>`
        : '<p class="empty-note">선택한 기간에 공유된 색 표현이 없습니다.</p>'
    }` +
    `</section></div>`
  );
}
function trend(model) {
  const comparison = model.comparison,
    delta = comparison.recordDelta;
  return (
    `<section class="panel"><h2>기간별 자기표현 기록</h2>` +
    `<p class="record-meta">이전 같은 기간 ${comparison.previousRecordCount}개 → 현재 ${comparison.recordCount}개 · 기록 수 ${
      delta === 0 ? '변화 없음' : `${delta > 0 ? '+' : ''}${delta}개`
    }` +
    `</p><p class="record-meta">기록 수의 변화는 감정 상태나 위험 점수가 아닙니다.</p>` +
    renderDayCalendar({
      period: model.period,
      days: model.daily,
      label: '날짜별 동의한 기록 수',
    }) +
    // A month is read on the calendar first; its 28-31 rows open on request. Day and week stay open.
    (model.period === 'month'
      ? `<details class="teacher-trend-details"><summary>날짜별 표로 자세히 보기</summary>`
      : '') +
    `<div class="table-wrap"><table class="data-table teacher-trend-table">` +
    `<caption class="sr-only">현재 조회 기간 날짜별 동의한 기록과 직접 표현</caption><thead><tr>` +
    `<th scope="col">날짜</th><th scope="col">기록</th><th scope="col">학생</th>` +
    `<th scope="col">직접 표현한 감정</th><th scope="col">선택한 색</th></tr></thead><tbody>` +
    `${model.daily
      .map(
        day =>
          // Days without a consented record stay listed, in a quieter style (not a sign of anything).
          `<tr${day.recordCount ? '' : ' class="is-empty"'}><th scope="row">${day.date}</th>` +
          `<td>${day.recordCount}개</td><td>` +
          `${day.participantCount}명</td><td>` +
          `${day.emotions.map(item => `${esc(item.label)} ${item.count}회`).join(' · ') || '—'}` +
          `</td><td>` +
          `${
            day.colors
              .map(
                item =>
                  `<span class="teacher-inline-color">` +
                  `<span class="record-swatch" style="background:${item.color}" aria-hidden="true">` +
                  `</span>${esc(item.colorName)} ${item.count}회</span>`,
              )
              .join(' ') || '—'
          }` +
          `</td></tr>`,
      )
      .join('')}` +
    `</tbody></table></div>` +
    (model.period === 'month' ? '</details>' : '') +
    `</section>`
  );
}
function studentList(model) {
  return (
    `<section class="panel" id="teacher-student-list"><h2>학생별 공유 현황</h2>` +
    `<p class="record-meta">공유 기록 없음은 학생의 미참여나 위험을 뜻하지 않습니다.</p>` +
    `<div class="table-wrap"><table class="data-table teacher-student-table">` +
    `<caption class="sr-only">현재 학급 학생별 기간 내 동의한 표현 현황</caption><thead><tr>` +
    `<th scope="col">학생</th><th scope="col">기록</th><th scope="col">공유</th>` +
    `<th scope="col">제출</th><th scope="col">피드백 대기</th>` +
    `<th scope="col">최근 공유 날짜</th><th scope="col">상세</th></tr></thead><tbody>` +
    `${model.students
      .map(
        student =>
          `<tr data-student-id="${esc(student.id)}"><th scope="row">` +
          `<span class="student-number">${esc(student.number)}</span>${esc(student.name)}` +
          `</th><td>${student.recordCount}개</td><td>${student.sharedCount}개</td><td>` +
          `${student.submissionCount}개</td><td>${student.pendingFeedbackCount}개</td><td>` +
          `${student.lastRecordDate || '집계 기록 없음'}</td><td>` +
          `<button type="button" class="button secondary small" data-action="teacher-select-student" data-student-id="${esc(student.id)}">학생 상세</button>` +
          `</td></tr>`,
      )
      .join('')}` +
    `</tbody></table></div>` +
    `${
      !model.students.length ? '<p class="empty-note">현재 학급에 배정된 학생이 없습니다.</p>' : ''
    }` +
    `</section>`
  );
}
export function renderAutomaticCopy(copy, studentName = '') {
  const standalone = Boolean(studentName);
  const style = standalone ? 'panel detail-panel' : 'teacher-copy-card';
  const title = copy.color ? (copy.emotions.length ? '마음색과 감정' : '마음색') : '감정';
  return (
    `<article class="${style}" data-copy-id="${esc(copy.id)}">` +
    `<div class="panel-heading"><h3>${title}</h3><span class="tag">자동 공유</span></div>` +
    `<p class="record-meta">${standalone ? esc(studentName) + ' · ' : ''}${formatDate(copy.date, true)}</p>` +
    `<div class="detail-color">` +
    (copy.color
      ? `<span class="record-swatch" style="background:${esc(copy.color)}" aria-hidden="true"></span>` +
        `<span>${esc(copy.color)}</span>`
      : '') +
    copy.emotions.map(label => `<span class="tag">${esc(label)}</span>`).join(' ') +
    `</div><p class="record-meta">열람 전용 · ${copy.statistics ? '통계 포함' : '통계 제외'}</p>` +
    `</article>`
  );
}
function copyArticle(copy, selectedId) {
  if (copy.autoShared) return renderAutomaticCopy(copy);
  const selected = copy.id === selectedId;
  return (
    `<article class="teacher-copy-card" data-copy-id="${esc(copy.id)}">` +
    `<div class="panel-heading"><h3>${esc(recordLabel(copy))}</h3>` +
    `<span class="tag">${copy.sourceType === 'submission' ? '제출 사본' : '공유 사본'}` +
    `</span></div><p class="record-meta">${formatDate(copy.date, true)}</p>` +
    `${
      copy.color
        ? `<p class="detail-color">` +
          `<span class="record-swatch" style="background:${copy.color}" aria-hidden="true">` +
          `</span>${esc(copy.colorName || '학생이 선택한 색')}</p>`
        : ''
    }${
      copy.emotions.length
        ? `<p>` +
          `${copy.emotions.map(label => `<span class="tag">${esc(label)}</span>`).join(' ')}` +
          `</p>`
        : ''
    }${copy.body ? `<div class="record-body">${esc(copy.body)}</div>` : ''}${
      copy.photoDescription
        ? `<section class="teacher-photo-description"><h4>학생이 공유한 사진 설명</h4><p>` +
          `${esc(copy.photoDescription)}</p>` +
          `<p class="record-meta">학생이 확인한 공유 사본의 설명입니다. 사진 원본이나 인물의 감정 분석은 제공하지 않습니다.</p>` +
          `</section>`
        : '<p class="record-meta">이 공유 사본에는 사진 설명이 없습니다. 학생의 사진 원본을 조회하지 않습니다.</p>'
    }` +
    renderSavedMindSummary(copy, { audience: 'teacher' }) +
    `<section class="teacher-existing-feedback"><h4>학생과 소통</h4><p>` +
    `${
      copy.feedbackThread.length
        ? `피드백 ${copy.feedbackThread.length}개 · 마지막 ${esc(formatFeedbackTime(copy.feedbackThread[copy.feedbackThread.length - 1].at))}`
        : '아직 남긴 피드백이 없습니다.'
    }</p></section>` +
    `<button type="button" class="button secondary small" data-action="select-record" data-id="${esc(copy.id)}" aria-pressed="${selected}">` +
    `${selected ? '선택한 피드백 대상' : '이 사본에 피드백 남기기'}</button>` +
    `${
      copy.sourceType === 'submission'
        ? '<p class="record-meta">제출 당시의 내용입니다. 공유 사본의 이후 수정과 별도로 보존합니다.</p>'
        : ''
    }` +
    `</article>`
  );
}
function studentSupport(model, studentId, { alerts = null, demo = false } = {}) {
  const title = '<h2>상담·도움 요청과 후속 상태</h2>';
  const link = '<a class="text-link" href="#/teacher/alerts">도움 요청·후속 조치 목록</a>';
  if (!demo || !Array.isArray(alerts))
    return (
      `<section class="panel" id="teacher-student-support-summary">${title}` +
      `<p>도움 요청 연동 미활성</p>` +
      `<p class="record-meta">실제 학생의 알림 전달이나 상담 확인을 집계한 상태가 아닙니다.</p>${link}` +
      `</section>`
    );
  const statuses = {
    unreviewed: '확인 전',
    acknowledged: '교사 확인',
    counseling: '후속 조치 중',
    completed: '확인 완료',
  };
  const sourceIds = new Set(
    model.copies
      .filter(copy => copy.studentId === studentId && !copy.autoShared)
      .map(copy => copy.id),
  );
  const visible = alerts.filter(
    alert =>
      alert?.studentId === studentId &&
      isDateInTeacherPeriod(alert.date, model.range) &&
      Object.hasOwn(statuses, alert.status) &&
      (alert.sourceKind === 'help' || sourceIds.has(alert.sourceId)),
  );
  return (
    `<section class="panel" id="teacher-student-support-summary">${title}` +
    `<p class="record-meta">현재 기간과 동의 범위의 모의 확인 이력입니다. 실제 알림 전달·교사 확인을 뜻하지 않습니다.</p>` +
    `${
      visible.length
        ? `<ul class="teacher-student-support-list">` +
          `${visible
            .map(
              alert =>
                `<li><strong>${esc(String(alert.label || '학생 확인 요청').slice(0, 80))}</strong><p>` +
                `${formatDate(alert.date)} · ${statuses[alert.status]}</p>` +
                `<p class="record-meta">학생 직접 도움 요청 · ${alert.requestedHelp === true ? '예' : '아니요'} · 교사 확인 · ${alert.status === 'unreviewed' ? '확인 전' : '확인함'}` +
                `</p></li>`,
            )
            .join('')}` +
          `</ul>`
        : '<p>이 기간에 표시할 도움 요청 이력이 없습니다.</p>'
    }${link}` +
    `</section>`
  );
}
// Stage 7: one student's consented expressions in date order, and the words they used this period
// next to the previous period. Read-only automatic copies appear in the flow like in the list
// below, but only copies counted in statistics enter the counts.
function studentFlow(student, copies) {
  return (
    `<section class="panel teacher-student-flow" aria-labelledby="teacher-student-flow-title">` +
    `<h2 id="teacher-student-flow-title">기간 안 표현의 흐름</h2>` +
    `<p class="record-meta">학생이 공유·제출한 기록만 날짜순으로 보여요. 같은 기록의 공유·제출은 한 번만 나와요.</p>` +
    renderExpressionFlow(expressionFlow(copies), '이 기간에 공유·제출된 기록이 없어요.') +
    `<div class="teacher-flow-compare"><section><h3>이번 기간에 쓴 감정 표현</h3>` +
    renderCountList(student.emotionCounts || [], '공유된 감정 표현이 없어요.') +
    `</section><section><h3>이전 같은 기간</h3>` +
    renderCountList(student.previousEmotionCounts || [], '공유된 감정 표현이 없어요.') +
    `</section></div>` +
    `<p class="record-meta">횟수는 학생이 직접 고른 낱말을 기록마다 센 것이에요. 감정 상태, 점수, 순위가 아니에요.</p>` +
    `</section>`
  );
}
function detail(model, studentId, selectedId, supportOptions) {
  const student = model.students.find(item => item.id === studentId);
  if (!student)
    return (
      `<section class="panel" id="teacher-student-detail"><h1>학생을 다시 선택해 주세요</h1>` +
      `<p>현재 담당 학급에서 확인할 수 있는 학생이 아닙니다.</p>` +
      `<button type="button" class="button secondary" data-action="teacher-dashboard-home">학급 현황으로</button>` +
      `</section>`
    );
  const copies = student.records.flatMap(record => record.copies);
  const readOnly = model.copies.filter(
    copy => copy.studentId === student.id && copy.autoShared && !copy.statistics,
  );
  if (readOnly.length) {
    copies.push(...readOnly);
    copies.sort((a, b) => b.date.localeCompare(a.date));
  }
  const targets = copies.filter(copy => !copy.autoShared);
  const selected = targets.find(copy => copy.id === selectedId) || targets[0];
  return (
    `<section id="teacher-student-detail"><div class="page-heading"><div><h1>` +
    `${esc(student.name)} 학생의 공유 기록</h1><p class="muted">` +
    `${model.range.label} · ${copies.some(copy => copy.autoShared) ? `통계에 포함된 기록 ${student.recordCount}개` : `${student.recordCount}개 기록 · ${copies.length}개 동의 사본`}</p>` +
    `</div>` +
    `<button type="button" class="button secondary" data-action="teacher-dashboard-home">학급 현황으로</button>` +
    `</div><p class="principle-note">${model.privacyNote}</p>` +
    studentFlow(student, copies) +
    `${studentSupport(model, student.id, supportOptions)}` +
    `<div class="teacher-copy-list">` +
    `${
      copies.map(copy => copyArticle(copy, selected?.id)).join('') ||
      '<section class="panel"><h2>공유 기록 없음</h2>' +
        '<p>선택한 기간에 이 학생이 공유하거나 제출한 기록이 없습니다. 비공개 활동이나 감정을 판단하지 않습니다.</p></section>'
    }` +
    `</div>` +
    `${
      selected
        ? `<section class="panel teacher-detail-feedback"><h2>선택한 사본에 피드백</h2>` +
          `<p class="record-meta">` +
          `${esc(recordLabel(selected))} · ${selected.sourceType === 'submission' ? '제출 사본' : '공유 사본'}` +
          `</p>${renderTeacherComments(selected)}</section>`
        : ''
    }` +
    `</section>`
  );
}

export function renderTeacherDashboard({
  records = [],
  students = [],
  dashboard = {},
  selectedId = '',
  page = 'overview',
} = {}) {
  const model = buildTeacherDashboard({
    records,
    students,
    period: dashboard.period || 'week',
    anchor: dashboard.anchor ?? dateKey(),
    alerts: dashboard.alerts ?? null,
  });
  const controls = renderTeacherPeriodControls(model);
  return (
    `<div id="teacher-dashboard" class="teacher-dashboard">` +
    `${
      page === 'student'
        ? renderTeacherRecordLinks() +
          controls +
          detail(model, dashboard.studentId, selectedId, {
            alerts: dashboard.alerts ?? null,
            demo: dashboard.demo === true,
          })
        : `<div class="page-heading"><div><h1>담당 학급 학생 관찰</h1><p class="muted">` +
          `${model.range.label}</p></div></div>` +
          `${controls}${
            model.range.error
              ? `<p class="access-note access-error" role="alert">${esc(model.range.error)}</p>`
              : ''
          }` +
          `<p class="principle-note">${model.privacyNote}</p>` +
          `${summary(model)}${distributions(model)}${trend(model)}${studentList(model)}`
    }` +
    `</div>`
  );
}
