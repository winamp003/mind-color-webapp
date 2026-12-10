import { escapeHtml as esc, icon, formatDate } from '../ui.js';
import { canTeacherRead, recordLabel } from '../domain.js';
import { buildTeacherDashboard } from '../teacher-dashboard.js';
import {
  renderTeacherDashboard,
  renderTeacherPeriodControls,
  renderTeacherRecordLinks,
} from './teacher-dashboard.js';
export function renderTeacher({
  page,
  records,
  students,
  assignment,
  selectedId,
  filter = 'all',
  query = '',
  dashboard = {},
}) {
  if (page === 'overview' || page === 'student')
    return renderTeacherDashboard({ page, records, students, dashboard, selectedId });
  const periodModel = buildTeacherDashboard({
    records,
    students,
    period: dashboard.period,
    anchor: dashboard.anchor,
    alerts: dashboard.alerts ?? null,
  });
  records = periodModel.copies.map(copy => ({
    ...copy,
    feedback: copy.feedbackDraft ?? copy.feedback,
    persistedFeedback: copy.feedback,
  }));
  const periodControls = renderTeacherPeriodControls(periodModel);
  const permitted = records.filter(canTeacherRead);
  const studentFor = record =>
    students.find(student => student.id === record.studentId) || { name: '학생', number: '' };
  const hasFeedback = record => Boolean((record.persistedFeedback ?? record.feedback)?.trim());
  const pending = permitted.filter(record => !hasFeedback(record));
  const shared = permitted.filter(record => record.shared);
  const submitted = permitted.filter(record => record.submitted);
  const submittedStudents = new Set(submitted.map(record => record.studentId));
  const heading = (label, title, description, extra = '') =>
    `<div class="page-heading"><div><p class="eyebrow">${label}</p><h1>${title}` +
    `</h1><p class="muted">${description}</p></div>${extra}</div>`;
  const assignmentPanel =
    `<section class="panel assignment-panel"><div class="panel-heading">` +
    `<h2>진행 중인 수행평가</h2><span class="tag lilac">표현 과정</span></div><h3>` +
    `${esc(assignment.title)}</h3><p class="muted">${esc(assignment.description)}` +
    `</p><p class="record-meta">제출 마감 · ${formatDate(assignment.dueDate)}</p>` +
    `<div class="principle-note"><strong>우리가 살펴볼 과정</strong><ul><li>` +
    `<strong>관찰</strong> · 일상에서 발견한 점을 구체적으로 기록했나요?</li><li>` +
    `<strong>표현</strong> · 색과 감정의 의미를 자신의 말로 설명했나요?</li><li>` +
    `<strong>성찰</strong> · 표현을 돌아보고 덧붙이거나 수정했나요?</li></ul>` +
    `<p>감정의 종류, 색상, 긍정적인 정도는 평가하지 않습니다.</p></div>` +
    `<a class="button secondary" href="#/teacher/submissions">제출물 살펴보기</a>` +
    `</section>`;
  if (page === 'overview')
    return (
      `${heading(
        'OUR CLASSROOM',
        '우리 반의 마음을 만나는 시간',
        '학생이 나누기로 선택한 표현을 차근차근 살펴보세요.',
      )}` +
      `<div class="stats-grid">` +
      `${[
        ['학급 학생', students.length, '명', 'users'],
        ['공유한 기록', shared.length, '개', 'book'],
        ['제출한 학생', submittedStudents.size, '명', 'clipboard'],
        ['피드백 기다리는 기록', pending.length, '개', 'chat'],
      ]
        .map(
          ([label, count, unit, glyph]) =>
            `<section class="stat-card"><span class="stat-icon">${icon(glyph)}</span>` +
            `<p class="muted">${label}</p><h2>${count}<small>${unit}</small></h2></section>`,
        )
        .join('')}` +
      `</div><div class="split-layout overview-layout"><section class="panel">` +
      `<div class="panel-heading"><h2>학급 현황</h2><span class="tag green">승인된 학급</span>` +
      `</div><p class="muted">공유 여부와 제출 상태만 확인할 수 있어요.</p><div class="table-wrap">` +
      `<table class="data-table">` +
      `<caption class="sr-only">학생별 공유 기록과 수행평가 제출 현황</caption><thead><tr>` +
      `<th scope="col">학생</th><th scope="col">공유 기록</th><th scope="col">수행평가</th>` +
      `<th scope="col">피드백 대기</th></tr></thead><tbody>` +
      `${students
        .map(student => {
          const accessible = permitted.filter(r => r.studentId === student.id);
          const shareCount = accessible.filter(r => r.shared).length;
          const isSubmitted = accessible.some(r => r.submitted);
          const waiting = accessible.filter(r => !hasFeedback(r)).length;
          return (
            `<tr><th scope="row"><span class="student-number">${student.number}</span>` +
            `${esc(student.name)}</th><td>${shareCount ? `${shareCount}개` : '—'}</td><td>` +
            `<span class="tag ${isSubmitted ? 'green' : ''}">` +
            `${isSubmitted ? '제출 완료' : '제출물 없음'}</span></td><td>` +
            `${waiting ? `${waiting}개` : '—'}</td></tr>`
          );
        })
        .join('')}` +
      `</tbody></table></div>` +
      `<p class="principle-note">공유 기록이 없다는 이유로 학생의 참여나 감정을 판단하지 않아요.</p></section>` +
      `${assignmentPanel}</div>`
    );
  const definitions = {
    shared: [
      'SHARED STORIES',
      '학생이 나눈 마음색',
      '학생이 교사에게 공유하기로 동의한 기록입니다.',
    ],
    submissions: [
      'EXPRESSION & REFLECTION',
      '수행평가 제출물',
      '학생이 제출한 표현과 성찰의 과정을 살펴보세요.',
    ],
    feedback: [
      'A THOUGHTFUL RESPONSE',
      '표현에 답하는 피드백',
      '학생의 관찰과 표현에 귀 기울여 주세요.',
    ],
  };
  const [label, title, description] = definitions[page] || definitions.shared;
  const base = page === 'shared' ? shared : page === 'submissions' ? submitted : permitted;
  const needle = query.trim().toLocaleLowerCase('ko-KR');
  const visible = base
    .filter(
      r =>
        (filter !== 'pending' || !hasFeedback(r)) &&
        (filter !== 'done' || hasFeedback(r)) &&
        (!needle ||
          [studentFor(r).name, r.title, r.body].some(value =>
            value.toLocaleLowerCase('ko-KR').includes(needle),
          )),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const selected = visible.find(r => r.id === selectedId) || visible[0];
  const toolbar =
    `<div class="toolbar"><label class="field" for="teacher-search">` +
    `<span>기록 검색</span>` +
    `<input id="teacher-search" type="search" value="${esc(query)}" placeholder="학생 이름이나 기록 내용" autocomplete="off">` +
    `</label><label class="field" for="teacher-filter"><span>피드백 상태</span>` +
    `<select id="teacher-filter">` +
    `${[
      ['all', '전체'],
      ['pending', '피드백 대기'],
      ['done', '피드백 완료'],
    ]
      .map(
        ([value, label]) =>
          `<option value="${value}" ${filter === value ? 'selected' : ''}>${label}` + `</option>`,
      )
      .join('')}` +
    `</select></label></div>`;
  const list =
    `<section class="panel"><div class="panel-heading"><h2>` +
    `${page === 'submissions' ? '제출된 기록' : '기록 목록'}</h2><span class="tag">` +
    `${visible.length}개</span></div><div class="record-list">` +
    `${
      visible
        .map(
          record =>
            `<button class="record-row ${selected?.id === record.id ? 'selected' : ''}" data-action="select-record" data-id="${esc(record.id)}" aria-pressed="${selected?.id === record.id}">` +
            `${
              record.color
                ? `<span class="record-swatch" style="background:${esc(record.color)}"></span>`
                : ''
            }` +
            `<span class="record-content"><strong>${esc(recordLabel(record))}</strong>` +
            `<span class="record-meta">` +
            `${esc(studentFor(record).name)} · ${formatDate(record.date)}</span>` +
            `<span class="tag ${hasFeedback(record) ? 'green' : 'peach'}">` +
            `${hasFeedback(record) ? '피드백 완료' : '피드백 대기'}</span></span>${icon('chevron')}` +
            `</button>`,
        )
        .join('') ||
      `<div class="empty-state">${icon('book')}<h3>` +
        `${base.length ? '검색 결과가 없어요' : '아직 도착한 기록이 없어요'}</h3><p class="muted">` +
        `${
          base.length
            ? '검색어나 피드백 상태를 바꿔 보세요.'
            : '학생이 공유하거나 제출하면 이곳에서 확인할 수 있어요.'
        }` +
        `</p></div>`
    }` +
    `</div></section>`;
  const detail = selected
    ? `<article class="panel detail-panel"><div class="panel-heading">` +
      `<span class="record-meta">` +
      `${esc(studentFor(selected).name)} · ${formatDate(selected.date)}</span>` +
      `<span class="tag ${selected.submitted ? 'lilac' : 'green'}">` +
      `${selected.submitted ? '수행평가 제출' : '교사에게 공유'}</span></div><h2>` +
      `${esc(recordLabel(selected))}</h2>` +
      `${
        selected.photo
          ? `<img class="detail-image" src="${esc(selected.photo)}" alt="학생이 직접 선택한 사진">`
          : ''
      }${
        selected.color || selected.emotions.length
          ? `<div class="detail-color">` +
            `${
              selected.color
                ? `<span class="record-swatch" style="background:${esc(selected.color)}"></span>` +
                  `<span>${esc(selected.colorName)}</span>`
                : ''
            }${selected.emotions.map(e => `<span class="tag">${esc(e)}</span>`).join('')}` +
            `</div>`
          : ''
      }${selected.body ? `<div class="record-body">${esc(selected.body)}</div>` : ''}${
        selected.submitted
          ? '<p class="record-meta">제출 당시의 사본입니다. 학생의 이후 개인 기록 수정과 분리해 보존합니다.</p>'
          : ''
      }` +
      `<p class="principle-note">색과 감정의 의미는 학생이 직접 선택한 표현입니다. 사진이나 색만으로 감정을 해석하지 않아요.</p>` +
      `<form id="feedback-form" data-id="${esc(selected.id)}">` +
      `<label class="field" for="teacher-feedback"><span>학생에게 전할 피드백</span>` +
      `<textarea ${selected.feedbackEditable === false ? 'disabled' : ''} id="teacher-feedback" name="feedback" required maxlength="1000" rows="5" placeholder="표현에서 발견한 점과 더 나누고 싶은 질문을 적어 주세요.">` +
      `${esc(selected.feedback)}</textarea></label>` +
      `<p class="record-meta">이 기록의 학생에게만 전달됩니다. 최대 1,000자. 다른 교사가 작성한 피드백은 수정할 수 없어요.</p>` +
      `<button class="button primary" type="submit" ${selected.feedbackEditable === false ? 'disabled' : ''}>` +
      `${icon('chat')}${hasFeedback(selected) ? '피드백 수정하기' : '피드백 전하기'}</button>` +
      `</form></article>`
    : `<section class="panel detail-panel"><div class="empty-state">${icon('leaf')}` +
      `<h2>기록을 기다리고 있어요</h2><p class="muted">공유 또는 제출된 기록을 선택하면 여기에 표시됩니다.</p></div>` +
      `</section>`;
  return (
    `${heading(
      label,
      title,
      description,
      `<span class="tag green">${base.length}개의 기록</span>`,
    )}${renderTeacherRecordLinks()}${periodControls}${
      periodModel.range.error
        ? `<p class="access-note access-error" role="alert">` +
          `${esc(periodModel.range.error)}</p>`
        : ''
    }${toolbar}` +
    `<div class="split-layout teacher-record-layout">${list}${detail}</div>` +
    `${page === 'submissions' ? assignmentPanel : ''}`
  );
}
