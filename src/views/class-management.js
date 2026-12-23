import { escapeHtml as esc } from '../ui.js';
import { HIGH_SCHOOL_GRADES, OTHER_GRADES, classGradeLabel } from '../class-grades.js';
import {
  CLASS_CHANGE_REASONS,
  CLASS_DELETE_REASONS,
  schoolClassCheck,
} from '../class-management.js';

const reasonLabels = Object.fromEntries([...CLASS_CHANGE_REASONS, ...CLASS_DELETE_REASONS]);
// Class status wording: "inactive" is presented as a closed class whose records are kept.
const statusLabel = value =>
  value === 'active' ? '운영 중' : value === 'inactive' ? '운영 종료' : null;
const roleLabel = value => (value === 'teacher' ? '교사' : '학생');
const chosen = (actual, value) => (String(actual) === String(value) ? 'selected' : '');
const option = (value, label, actual) =>
  `<option value="${esc(value)}" ${chosen(actual, value)}>${esc(label)}</option>`;
function gradeOptions(current, placeholder) {
  const options = values =>
    values.map(grade => option(grade, classGradeLabel(grade), current)).join('');
  return (
    option('', placeholder, current) +
    '<optgroup label="고등학교">' +
    options(HIGH_SCHOOL_GRADES) +
    '</optgroup>' +
    '<optgroup label="학교급 미지정">' +
    options(OTHER_GRADES) +
    '</optgroup>'
  );
}
const error = (value, id = '') =>
  value
    ? `<p ${id ? `id="${id}" tabindex="-1"` : ''} class="access-note access-error" role="alert">` +
      `${esc(value)}</p>`
    : '';
const time = value =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(value))
    : '';
function describe(value) {
  if (!value) return '<p class="record-meta">새로 생성합니다.</p>';
  const nested = value.classroom
    ? `<h5>대상 학급</h5>` +
      `${describe(value.classroom)}${
        value.source ? `<h5>이전 학급</h5>${describe(value.source)}` : ''
      }`
    : '';
  const members = Array.isArray(value.members)
    ? `<ul class="class-preview-members">` +
      `${value.members
        .map(
          item =>
            `<li><code>${esc(item.uid)}` +
            `</code> · ${item.role ? roleLabel(item.role) + ' · ' : ''}${
              item.status === 'active'
                ? '활성 배정'
                : item.status === 'inactive'
                  ? '이전 배정'
                  : '대상 학급 미배정'
            }${
              item.sourceStatus
                ? ` · 이전 학급 ${item.sourceStatus === 'active' ? '활성' : '비활성'}`
                : ''
            }` +
            `</li>`,
        )
        .join('')}` +
      `</ul>`
    : '';
  const details = [
    ['학급명', value.name],
    ['학년도', value.year],
    ['학년', value.grade == null ? null : classGradeLabel(value.grade)],
    ['반', value.section],
    ['학급 상태', statusLabel(value.status)],
    ['대상 역할', value.role ? roleLabel(value.role) : null],
    ['배정 방식', { assign: '배정', remove: '배정 해제', move: '학급 이동' }[value.mode]],
    ['학급 ID', value.classId || value.id],
    ['이전 학급 ID', value.fromClassId],
  ].filter(([, item]) => item !== undefined && item !== null && item !== '');
  return (
    `${nested}<dl class="class-change-description">` +
    `${details
      .map(([label, item]) => `<div><dt>${label}</dt><dd>${esc(item)}</dd></div>`)
      .join('')}${
      Array.isArray(value.uids)
        ? `<div><dt>대상 계정</dt><dd>${value.uids.length}명<ul>` +
          `${value.uids.map(id => `<li><code>${esc(id)}</code></li>`).join('')}</ul>` +
          `</dd></div>`
        : ''
    }` +
    `</dl>${members}`
  );
}
function changePreview(preview, kind = '') {
  const after =
    kind === 'delete' && !preview.after
      ? '<p class="record-meta">학급 정보를 삭제합니다. 누가 언제 삭제했는지는 변경 이력에 남습니다.</p>'
      : describe(preview.after);
  return (
    `<div class="class-change-comparison"><section><h4>변경 전</h4>` +
    `${describe(preview.before)}</section><section><h4>변경 후</h4>${after}</section>` +
    `</div>`
  );
}
function renderCleanup(classroom, members, { locked, editor }) {
  const canDelete = !members.length;
  return (
    `<section id="class-cleanup" class="class-cleanup" aria-labelledby="class-cleanup-title">` +
    `<h4 id="class-cleanup-title">학급 정리</h4>` +
    `<p class="record-meta">상황에 맞는 방법을 하나 골라 주세요.</p>` +
    `<div class="class-cleanup-options"><div class="class-cleanup-option">` +
    `<h5>학년이 끝났을 때 · 운영 종료</h5>` +
    `<p>학생과 교사가 이 학급에 더 이상 들어올 수 없어요. 기록·제출물·피드백은 그대로 보관되고, 학급 정보 수정에서 다시 운영할 수 있어요.</p>` +
    `${
      classroom.status === 'active'
        ? `<button id="class-close" type="button" class="button secondary small" data-action="class-close" ${locked || editor ? 'disabled' : ''}>운영 종료하기</button>`
        : '<p class="record-meta">이미 운영 종료된 학급이에요.</p>'
    }` +
    `</div><div class="class-cleanup-option"><h5>잘못 만든 학급일 때 · 학급 삭제</h5>` +
    `<p>아무도 배정된 적 없는 빈 학급만 삭제할 수 있어요. 삭제하면 되돌릴 수 없어요.</p>` +
    `<button id="class-delete-start" type="button" class="button danger small" data-action="class-delete-start" ${locked || editor || !canDelete ? 'disabled' : ''}>학급 삭제하기</button>` +
    `${
      canDelete
        ? ''
        : '<p class="record-meta">구성원이 배정된 적이 있어 삭제할 수 없어요. 학생 기록과 제출물, 피드백을 지키기 위해 대신 운영 종료를 사용해 주세요.</p>'
    }` +
    `</div></div></section>`
  );
}
function renderDeleteForm(classroom, { deleteName, reason, locked }) {
  const matches = deleteName.trim().normalize('NFC') === classroom.name.trim().normalize('NFC');
  return (
    `<form id="class-delete-form" class="class-delete-form" aria-labelledby="class-delete-title">` +
    `<h3 id="class-delete-title">‘${esc(classroom.name)}’ 학급 삭제</h3>` +
    `<dl class="class-delete-scope"><div><dt>지워지는 것</dt>` +
    `<dd>학급 정보 (이름·학년도·학년·반)</dd></div><div><dt>남는 것</dt>` +
    `<dd>이 학급을 누가 언제 만들고 삭제했는지 (변경 이력)</dd></div></dl>` +
    `<label class="field" for="class-delete-reason"><span>삭제하는 이유 · 필수</span>` +
    `<select id="class-delete-reason" ${locked ? 'disabled' : ''}>` +
    `<option value="">이유 선택</option>` +
    `${CLASS_DELETE_REASONS.map(([value, label]) => option(value, label, reason)).join('')}` +
    `</select></label><label class="field" for="class-delete-name">` +
    `<span>확인을 위해 학급 이름을 그대로 입력해 주세요</span>` +
    `<input id="class-delete-name" maxlength="80" autocomplete="off" spellcheck="false" aria-describedby="class-delete-name-help" value="${esc(deleteName)}" ${locked ? 'disabled' : ''}>` +
    `</label><p id="class-delete-name-help" class="record-meta">입력할 이름 · <strong>` +
    `${esc(classroom.name)}</strong></p>` +
    `<p class="record-meta">삭제하는 순간 서버가 빈 학급인지 한 번 더 확인해요. 그사이 누군가 배정되었다면 삭제하지 않아요.</p>` +
    `<div class="class-editor-actions">` +
    `<button id="class-delete-preview" type="submit" class="button danger" ${locked || !reason || !matches ? 'disabled' : ''}>삭제 내용 확인</button>` +
    `<button type="button" class="button secondary" data-action="class-delete-cancel" ${locked ? 'disabled' : ''}>취소</button>` +
    `</div></form>`
  );
}
function candidateRow(user, state) {
  const checked = state.selectedUids.includes(user.uid),
    disabled =
      state.busy ||
      state.confirming ||
      state.uncertain ||
      (user.disabled && state.membershipMode !== 'remove');
  const enrollments = (user.enrollments || []).map(
    item => `${item.className || item.classId}${item.status === 'inactive' ? ' · 이전 학급' : ''}`,
  );
  return (
    `<li class="class-candidate-row"><label class="check-option">` +
    // The id lets the page keep keyboard focus on this box when it re-renders after a check.
    `<input id="class-candidate-${esc(user.uid)}" type="checkbox" data-class-candidate="${esc(user.uid)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>` +
    `<span><strong>${esc(user.displayName || '이름 없음')}</strong>` +
    `<span class="record-meta">${esc(user.email || '이메일 없음')}</span><code>` +
    `${esc(user.uid)}</code><span class="record-meta">` +
    `${user.disabled ? '비활성 계정 · ' : ''}${esc(enrollments.join(', ') || '학급 미배정')}` +
    `</span></span></label></li>`
  );
}

// 학급 확인 (가입 개편 v2, 1단계). Shown only with the real controller's state (the DEV demo keeps
// its own class page). It lists and creates; existing classes are only opened, never changed here.
const checkStatus = {
  connected: ['연결됨', 'green'],
  'year-check': ['연도 확인 필요', 'peach'],
  duplicate: ['중복', 'peach'],
  inactive: ['운영 종료', ''],
  missing: ['없음', 'peach'],
};
const checkOutcome = {
  created: '만들었어요',
  skipped: '건너뛰었어요',
  stopped: '멈췄어요',
  unsent: '보내지 않았어요',
};
function renderCheckPanel(state, locked) {
  const { checkPlan: plan, checkProgress: progress, checkResults: results = [] } = state;
  if (plan?.items?.length)
    return (
      `<div id="class-check-panel" class="class-change-recovery">` +
      `<h4 id="class-check-confirm-title" tabindex="-1">학급 ${plan.items.length}개를 만들까요?</h4>` +
      `<ul>` +
      plan.items
        .map(
          item =>
            `<li>${esc(item.label)} → 학급명 ‘${esc(item.change.name)}’ · ` +
            `${esc(item.change.year)}학년도 · ${esc(classGradeLabel(item.change.grade))} · ` +
            `반 ${esc(item.change.section)}</li>`,
        )
        .join('') +
      `</ul>` +
      `<p class="record-meta">사유는 ‘학급 구성’이에요. 서버에서 하나씩 확인한 뒤 차례로 만들어요. 기존 학급은 바꾸지 않아요.</p>` +
      `<div class="class-editor-actions">` +
      `<button id="class-check-confirm" type="button" class="button primary" data-action="class-check-create" ${locked ? 'disabled' : ''}>` +
      `${plan.items.length}개 만들기</button>` +
      `<button id="class-check-cancel" type="button" class="button secondary" data-action="class-check-cancel" ${state.checkCreating ? 'disabled' : ''}>취소</button>` +
      `</div></div>`
    );
  if (state.checkCreating && progress)
    return (
      `<div id="class-check-panel" class="class-change-recovery">` +
      `<p id="class-check-progress" class="record-meta" role="status" tabindex="-1">` +
      `${progress.done + 1}/${progress.total} 만드는 중 · ${esc(progress.label)}</p></div>`
    );
  if (!results.length) return '';
  const stopped = results.some(item => item.outcome === 'stopped');
  return (
    `<div id="class-check-panel" class="class-change-recovery">` +
    `<p id="class-check-result" class="access-note${stopped ? ' access-error' : ''}" role="${stopped ? 'alert' : 'status'}" tabindex="-1">` +
    `${esc(state.checkNotice)}</p>` +
    `<ul>` +
    results
      .map(
        item =>
          `<li>${esc(item.label)} · ${checkOutcome[item.outcome] || ''}` +
          `${item.message ? ' · ' + esc(item.message) : ''}</li>`,
      )
      .join('') +
    `</ul>` +
    `${
      state.uncertain
        ? '<p class="record-meta">결과를 확인하기 전에는 다른 학급을 만들지 않아요.</p>' +
          '<button id="class-check-retry" type="button" class="button secondary" data-action="class-retry">같은 요청으로 결과 확인</button>'
        : ''
    }` +
    `</div>`
  );
}
function renderCheckRow(row, { locked, loading }) {
  const [label, tone] = checkStatus[row.status];
  const action =
    row.status === 'missing'
      ? `<button id="class-check-create-${esc(row.key)}" type="button" class="button secondary small" data-action="class-check-plan" data-class-check="${esc(row.key)}" aria-label="${esc(row.entry.grade + '학년 ' + row.entry.codeText + ' ' + row.entry.label)} 만들기" ${locked || loading ? 'disabled' : ''}>만들기</button>`
      : row.status === 'connected'
        ? esc(row.classes[0]?.name || '')
        : row.classes
            .map(item => {
              const text = item.name + (item.year ? '' : ' · 학년도 없음');
              return (
                `<button type="button" class="button secondary small" data-action="class-select" data-class-id="${esc(item.id)}" aria-label="${esc(text)} 학급 열기" ${locked ? 'disabled' : ''}>` +
                `${esc(text)}</button>`
              );
            })
            .join(' ');
  return (
    `<tr id="class-check-row-${esc(row.key)}"><th scope="row">${esc(row.entry.codeText)}</th>` +
    `<td><span class="class-check-name">${esc(row.entry.label)} ` +
    `<span class="tag ${tone}">${label}</span></span></td><td>${action}</td></tr>`
  );
}
function renderClassCheck(state, locked) {
  const year = state.checkYear,
    loading = Boolean(state.checkLoading),
    check = schoolClassCheck(state.checkLoaded ? state.checkClasses : [], year);
  const panel = renderCheckPanel(state, locked),
    origin = state.checkOrigin || '';
  const originGrade = origin === 'all' ? 0 : Number(origin.split('-')[0]) || 0;
  const loaded = state.checkLoaded && check.table;
  // A result whose place is not on screen (the check was closed or failed) shows under the title.
  const panelPlaced = loaded && (origin === 'all' || originGrade > 0);
  const heading =
    `<div class="panel-heading"><div>` +
    `<h3 id="class-check-title">${esc(year)}학년도 학급 확인</h3>` +
    `<p class="record-meta">학교 학급표와 만들어 둔 학급을 맞춰 봐요. 이 화면은 기존 학급을 바꾸지 않아요.</p>` +
    `</div>` +
    `${
      check.table
        ? `<div class="class-assignment-actions">` +
          `<button id="class-check-load" type="button" class="button secondary small" data-action="class-check-load" ${loading || state.checkCreating ? 'disabled' : ''}>` +
          `${state.checkLoaded ? '다시 확인' : '학급 확인하기'}</button>` +
          `${
            state.checkLoaded
              ? `<button id="class-check-close" type="button" class="button secondary small" data-action="class-check-close" ${state.checkCreating ? 'disabled' : ''}>닫기</button>`
              : ''
          }` +
          `</div>`
        : ''
    }` +
    `</div>`;
  if (!check.table)
    return (
      `<section id="class-check" class="class-history" aria-labelledby="class-check-title">` +
      heading +
      `<p id="class-check-no-table" class="access-note">이번 학년도 학급표가 없어요. 학급표를 먼저 추가해야 해요.</p>` +
      `</section>`
    );
  const grades = [1, 2, 3]
    .map(grade => {
      const rows = check.rows.filter(row => row.entry.grade === grade);
      return (
        `<h4 id="class-check-grade-${grade}">${grade}학년</h4>` +
        `<div class="table-wrap"><table class="data-table" aria-labelledby="class-check-grade-${grade}">` +
        `<thead><tr><th scope="col">코드</th><th scope="col">학급 · 상태</th>` +
        `<th scope="col">연결된 학급 · 할 일</th></tr></thead><tbody>` +
        rows.map(row => renderCheckRow(row, { locked, loading })).join('') +
        `</tbody></table></div>` +
        `${panelPlaced && originGrade === grade ? panel : ''}`
      );
    })
    .join('');
  return (
    `<section id="class-check" class="class-history" aria-labelledby="class-check-title">` +
    heading +
    `${panelPlaced ? '' : panel}` +
    error(state.checkError, 'class-check-error') +
    `${loading ? '<p role="status" class="record-meta">학급을 확인하고 있어요.</p>' : ''}` +
    `${
      loaded
        ? `<p id="class-check-summary" class="record-meta">` +
          `연결됨 ${check.counts.connected} · 없음 ${check.counts.missing} · 확인 필요 ${check.review}</p>` +
          `<p class="record-meta">연도 확인 필요는 학년도가 비어 있는 학급, 중복은 같은 반으로 보이는 학급이 여럿, 운영 종료는 닫힌 학급만 있는 경우예요. 학급 이름을 눌러 열고 직접 고쳐 주세요.</p>` +
          `${
            check.counts.missing
              ? `<div class="class-editor-actions">` +
                `<button id="class-check-create-all" type="button" class="button secondary" data-action="class-check-plan" data-class-check="all" ${locked || loading ? 'disabled' : ''}>` +
                `없는 학급 모두 만들기 (${check.counts.missing}개)</button></div>`
              : ''
          }` +
          `${panelPlaced && origin === 'all' ? panel : ''}` +
          grades
        : ''
    }` +
    `</section>`
  );
}

export function renderClassManagement(state = {}) {
  const {
    classes = [],
    total = 0,
    page = 1,
    pageCount = 1,
    listQuery = '',
    filters = { year: '', grade: '', section: '', status: 'all' },
    listLoading = false,
    listError = '',
    classroom = null,
    members = [],
    detailLoading = false,
    detailError = '',
    editor = null,
    candidateRole = 'student',
    candidateQuery = '',
    candidates = [],
    candidateClasses = [],
    candidatesLoading = false,
    candidatesError = '',
    candidatesLoaded = false,
    selectedUids = [],
    membershipMode = 'assign',
    fromClassId = '',
    reason = '',
    preview = null,
    previewChange = null,
    deleting = false,
    deleteName = '',
    confirming = false,
    busy = false,
    error: changeError = '',
    notice = '',
    uncertain = false,
    operation = null,
    operations = [],
    historyLoading = false,
    historyError = '',
    historyLoaded = false,
    checkCreating = false,
  } = state;
  const previewKind = previewChange?.kind || '';
  // Creating classes from 학급 확인 holds the rest of the page like any other change in progress.
  const locked = busy || confirming || uncertain || checkCreating;
  const choices = [
    ...new Map(
      [...classes, ...candidateClasses]
        .filter(item => item.id !== classroom?.id)
        .map(item => [item.id, item]),
    ).values(),
  ];
  const reasonControl =
    `<label class="field class-change-reason" for="class-change-reason">` +
    `<span>변경 사유 · 필수</span>` +
    `<select id="class-change-reason" ${locked ? 'disabled' : ''}>` +
    `<option value="">변경 사유 선택</option>` +
    `${CLASS_CHANGE_REASONS.map(([value, label]) => option(value, label, reason)).join('')}` +
    `</select></label>`;
  const previewContent = preview
    ? `<article id="class-change-preview" class="class-change-preview">` +
      `<h3>서버에서 확인한 변경 내용</h3>${changePreview(preview, previewKind)}` +
      `<p class="record-meta">사유 · ${esc(reasonLabels[reason] || '확인 필요')}</p>` +
      `<button id="class-open-confirm" type="button" class="button primary" data-action="class-open-confirm" ${locked ? 'disabled' : ''}>` +
      `${previewKind === 'delete' ? '삭제 확인으로 이동' : '학급 변경 확인으로 이동'}</button>` +
      `</article>`
    : '';
  const selectableMembers = members.filter(item => item.role === candidateRole);
  // Errors, notices and progress appear next to the form the administrator just used. The page
  // is long, and at the top of the section they were off-screen, so a change looked ignored.
  const resultArea =
    error(changeError, 'class-change-error') +
    (notice
      ? `<p id="class-change-notice" class="access-note" role="status" tabindex="-1">` +
        `${esc(notice)}</p>`
      : '') +
    (busy ? '<p role="status" class="record-meta">학급 변경 내용을 확인하고 있습니다.</p>' : '');
  const resultPlace = editor ? 'editor' : classroom && !detailLoading ? 'class' : 'top';
  const roleWithParticle = candidateRole === 'teacher' ? '교사로' : '학생으로';
  const emptyCandidates =
    candidatesLoaded && !candidatesLoading && !candidatesError
      ? `<li class="muted">조건에 맞는 승인된 ${roleLabel(candidateRole)} 계정이 없어요. ` +
        `가입을 기다리는 계정은 사용자 화면에서 먼저 ${roleWithParticle} 승인해 주세요.</li>`
      : '<li class="muted">대상 계정을 조회한 뒤 선택해 주세요.</li>';
  return (
    `<section id="class-management-section" class="panel class-management" aria-labelledby="class-management-title">\n` +
    `  <div class="panel-heading"><div>` +
    `<h2 id="class-management-title">학급과 구성원 관리</h2>` +
    `<p class="muted">학급 정보를 확인하고 교사와 학생의 배정을 관리합니다.</p></div>` +
    `<button id="class-create" class="button secondary small" type="button" data-action="class-create" aria-controls="class-editor-form" aria-expanded="${editor?.kind === 'create'}" ${locked ? 'disabled' : ''}>새 학급 만들기</button>` +
    `</div>\n` +
    `  ${resultPlace === 'top' ? resultArea : ''}\n` +
    `  ${
      editor
        ? `<form id="class-editor-form" class="class-editor"><h3>` +
          `${editor.kind === 'create' ? '새 학급 만들기' : '학급 정보 수정'}</h3>` +
          `<div class="class-editor-fields"><label class="field" for="class-editor-name">` +
          `<span>학급명</span>` +
          `<input id="class-editor-name" required maxlength="80" value="${esc(editor.name)}" ${locked ? 'disabled' : ''}>` +
          `</label><label class="field" for="class-editor-year"><span>학년도</span>` +
          `<input id="class-editor-year" type="number" min="2000" max="2100" required value="${esc(editor.year)}" ${locked ? 'disabled' : ''}>` +
          `</label><label class="field" for="class-editor-grade"><span>학년</span>` +
          `<select id="class-editor-grade" required aria-describedby="class-grade-note" ${locked ? 'disabled' : ''}>` +
          gradeOptions(editor.grade, '학년 선택') +
          `</select>` +
          `</label><label class="field" for="class-editor-section"><span>반</span>` +
          `<input id="class-editor-section" required maxlength="20" value="${esc(editor.section)}" ${locked ? 'disabled' : ''}>` +
          `</label>` +
          `${
            editor.kind === 'update'
              ? `<label class="field" for="class-editor-status"><span>학급 상태</span>` +
                `<select id="class-editor-status" ${locked ? 'disabled' : ''}>` +
                `${option('active', '운영 중', editor.status)}${option('inactive', '운영 종료', editor.status)}` +
                `</select></label>`
              : ''
          }` +
          `</div>` +
          `<p id="class-grade-note" class="record-meta">고등학교 1~3학년은 각각 10~12로 저장돼요. 학교급 미지정 학년은 직접 변경할 때만 바뀌어요.</p>` +
          reasonControl +
          `<p class="record-meta">필수 항목을 입력하고 등록 내용을 확인한 뒤 최종 적용해 주세요.</p>` +
          `<div class="class-editor-actions">` +
          `<button id="class-editor-preview" type="submit" class="button secondary" ${locked || !reason ? 'disabled' : ''}>` +
          `${editor.kind === 'create' ? '학급 등록 내용 확인' : '학급 변경 내용 확인'}</button>` +
          `<button type="button" class="button secondary" data-action="class-cancel-editor" ${locked ? 'disabled' : ''}>취소</button>` +
          `</div></form>`
        : ''
    }\n` +
    `  ${editor ? resultArea + previewContent : ''}\n` +
    `  ${Object.hasOwn(state, 'checkClasses') ? renderClassCheck(state, locked) : ''}\n` +
    `  <form id="class-list-search-form" class="class-management-search" role="search" aria-label="학급 검색">` +
    `<label class="field" for="class-list-query"><span>학급명 검색</span>` +
    `<input id="class-list-query" type="search" value="${esc(listQuery)}" maxlength="120" autocomplete="off">` +
    `</label>` +
    `<button class="button secondary" type="submit" ${listLoading ? 'disabled' : ''}>학급 검색</button>` +
    `</form>\n` +
    `  <div class="class-management-filters">` +
    `<label class="field" for="class-filter-year"><span>학년도</span>` +
    `<input id="class-filter-year" type="number" min="2000" max="2100" value="${esc(filters.year)}" placeholder="전체">` +
    `</label><label class="field" for="class-filter-grade"><span>학년</span>` +
    `<select id="class-filter-grade">` +
    gradeOptions(filters.grade, '전체') +
    `</select>` +
    `</label><label class="field" for="class-filter-section"><span>반</span>` +
    `<input id="class-filter-section" maxlength="20" value="${esc(filters.section)}" placeholder="전체">` +
    `</label><label class="field" for="class-filter-status"><span>학급 상태</span>` +
    `<select id="class-filter-status">` +
    `${option('all', '전체', filters.status)}${option('active', '운영 중', filters.status)}${option('inactive', '운영 종료', filters.status)}${option('no-teacher', '운영 중 · 담당 교사 없음', filters.status)}` +
    `</select></label></div>\n` +
    `  ${state.assignmentTask === 'move' ? '<p id="class-assignment-step" class="access-note">학생이 옮겨 갈 학급을 선택해 주세요. 다음 화면에서 이전 학급과 학생을 선택할 수 있어요.</p>' : ''}
      ${error(listError, 'class-list-error')}${
        listLoading
          ? '<p role="status" class="record-meta">학급 목록을 확인하고 있습니다.</p>'
          : `<p id="class-list-count" class="record-meta">조건에 맞는 학급 ${Number.isSafeInteger(total) ? total : 0}개</p>` +
            `<div class="class-management-list">` +
            `${
              classes
                .map(
                  item =>
                    `<button type="button" class="class-management-row ${classroom?.id === item.id ? 'selected' : ''}" data-action="class-select" data-class-id="${esc(item.id)}" ${locked ? 'disabled' : ''}>` +
                    `<strong>${esc(item.name)}</strong><span class="record-meta">` +
                    `${esc(item.year || '학년도 미등록')} · ${esc(classGradeLabel(item.grade))} · ${esc(item.section || '반 미등록')}반</span>` +
                    `<span class="record-meta">학생 ${item.studentCount || 0}명 · 교사 ${item.teacherCount || 0}명</span>` +
                    `<span class="tag ${item.status === 'active' ? 'green' : ''}">` +
                    `${item.status === 'active' && item.teacherCount === 0 ? '운영 중 · 담당 교사 없음' : statusLabel(item.status)}</span></button>`,
                )
                .join('') ||
              '<p class="class-management-empty muted">조회된 학급이 없습니다. 검색 조건을 바꾸거나 새 학급을 만들어 주세요.</p>'
            }` +
            `</div><nav class="class-management-pagination" aria-label="학급 목록 페이지">` +
            `<span class="record-meta">${page} / ${pageCount}페이지</span><div>` +
            `<button id="class-prev" type="button" class="button secondary small" data-action="class-prev" ${page <= 1 ? 'disabled' : ''}>이전 학급 목록</button>` +
            `<button id="class-next" type="button" class="button secondary small" data-action="class-next" ${page >= pageCount ? 'disabled' : ''}>다음 학급 목록</button>` +
            `</div></nav>`
      }\n` +
    `  ${error(detailError, 'class-detail-error')} ${
      detailLoading
        ? '<p role="status" class="access-note">학급 구성원을 확인하고 있습니다.</p>'
        : ''
    }\n` +
    `  ${
      classroom && !detailLoading
        ? `<article id="class-detail" tabindex="-1" class="class-management-detail">` +
          `<div class="panel-heading"><div><h3>${esc(classroom.name)}</h3>` +
          `<p class="record-meta">` +
          `${esc(classroom.year || '학년도 미등록')} · ${esc(classGradeLabel(classroom.grade))} · ${esc(classroom.section || '반 미등록')}반</p>` +
          `</div>` +
          `<button id="class-edit" class="button secondary small" type="button" data-action="class-edit" ${locked ? 'disabled' : ''}>학급 정보 수정</button>` +
          `</div><p class="record-meta">` +
          `${classroom.status === 'active' ? '운영 중인 학급' : '운영 종료된 학급'} · 학급 ID <code>` +
          `${esc(classroom.id)}</code></p><div class="class-assignment-actions">` +
          `<button type="button" class="button secondary small" data-action="class-assign-teacher" ${locked || editor ? 'disabled' : ''}>담당 교사 배정</button>` +
          `<button type="button" class="button secondary small" data-action="class-assign-student" ${locked || editor ? 'disabled' : ''}>학생 배정</button>` +
          `</div><div id="class-roster" class="class-roster">` +
          `<h4>구성원 ${members.length}명</h4>` +
          `${
            members.length
              ? `<ul>` +
                `${members
                  .map(
                    item =>
                      `<li><strong>${esc(item.displayName || item.uid)}</strong>` +
                      `<span class="tag ${item.status === 'active' ? 'green' : ''}">` +
                      `${roleLabel(item.role)} · ${item.status === 'active' ? '활성' : '이전 배정'}</span>` +
                      `<code>${esc(item.uid)}</code></li>`,
                  )
                  .join('')}` +
                `</ul>`
              : '<p class="muted">아직 배정된 구성원이 없습니다.</p>'
          }` +
          `</div>` +
          `${editor || deleting ? '' : renderCleanup(classroom, members, { locked, editor })}` +
          `</article>`
        : ''
    }\n` +
    `  ${
      classroom && !detailLoading && !editor && deleting
        ? renderDeleteForm(classroom, { deleteName, reason, locked })
        : ''
    }\n` +
    `  ${
      classroom && !editor && !deleting
        ? `<section id="class-membership" class="class-membership"><h3>교사·학생 배정</h3>` +
          `<p class="record-meta">담당 교사는 이 학급의 학생 명단과 학생이 동의한 공유·제출 자료를 확인할 수 있습니다.</p>` +
          `${reasonControl}` +
          `<p class="record-meta">배정 해제와 이동은 이전 배정 이력을 보존합니다. 기록과 공유 동의는 새 학급으로 옮기지 않습니다.</p>` +
          `<form id="class-candidates-form" class="class-management-search">` +
          `<label class="field" for="class-candidate-role"><span>대상 역할</span>` +
          `<select id="class-candidate-role" ${locked ? 'disabled' : ''}>` +
          `${option('student', '학생', candidateRole)}${option('teacher', '교사', candidateRole)}` +
          `</select></label><label class="field" for="class-candidate-query">` +
          `<span>이름 또는 이메일 검색</span>` +
          `<input id="class-candidate-query" type="search" maxlength="120" autocomplete="off" value="${esc(candidateQuery)}" ${locked ? 'disabled' : ''}>` +
          `</label>` +
          `<button id="class-candidate-search" type="submit" class="button secondary" ${locked || candidatesLoading ? 'disabled' : ''}>배정 대상 조회</button>` +
          `</form>` +
          `<p class="record-meta">사용자 화면에서 가입을 승인한 계정만 배정할 수 있어요.</p>\n` +
          `    ${error(candidatesError, 'class-candidate-error')}${
            candidatesLoading
              ? '<p role="status" class="record-meta">배정 대상 계정을 확인하고 있습니다.</p>'
              : ''
          }\n` +
          `    <form id="class-membership-form"><div class="class-membership-controls">` +
          `<label class="field" for="class-membership-mode"><span>배정 방식</span>` +
          `<select id="class-membership-mode" ${locked ? 'disabled' : ''}>` +
          `${option('assign', '이 학급에 배정', membershipMode)}${option('remove', '이 학급 배정 해제', membershipMode)}${option('move', '이전 학급에서 이동', membershipMode)}` +
          `</select></label>` +
          `${
            membershipMode === 'move'
              ? `<label class="field" for="class-membership-source"><span>이전 학급</span>` +
                `<select id="class-membership-source" ${locked ? 'disabled' : ''}>` +
                `<option value="">이전 학급 선택</option>` +
                `${choices.map(item => option(item.id, item.name, fromClassId)).join('')}` +
                `</select></label>`
              : ''
          }` +
          `</div>\n` +
          `    <p id="class-selected-count" class="record-meta">선택한 ${roleLabel(candidateRole)} ${selectedUids.length}명</p>` +
          `<ul class="class-candidates">` +
          `${
            (membershipMode === 'remove' && selectableMembers.length
              ? selectableMembers
              : candidates
            )
              .map(item => candidateRow(item, { ...state, selectedUids, membershipMode }))
              .join('') || emptyCandidates
          }` +
          `</ul>` +
          `<button id="class-membership-preview" type="submit" class="button secondary" ${
            locked || !reason || !selectedUids.length ? 'disabled' : ''
          }>배정 변경 미리 확인</button>` +
          `</form>\n` +
          `   </section>`
        : ''
    }\n` +
    `  ${resultPlace === 'class' ? resultArea : ''}${!editor ? previewContent : ''}\n` +
    `  ${
      operation
        ? `<p class="record-meta">최근 요청 · ${
            operation.status === 'completed'
              ? '완료'
              : operation.status === 'rejected'
                ? '거부됨'
                : '결과 확인 필요'
          }` + `</p>`
        : ''
    }${
      uncertain
        ? '<div class="class-change-recovery">' +
          '<p>처리 결과가 확인되지 않아 새 변경을 잠시 막았습니다. 같은 요청으로 결과를 다시 확인해 주세요.</p>' +
          '<button id="class-change-retry" type="button" class="button secondary" data-action="class-retry">같은 요청으로 결과 확인</button>' +
          '</div>'
        : ''
    }\n` +
    `  ${
      confirming && preview
        ? `<dialog id="class-change-confirm-dialog" class="class-change-dialog" aria-labelledby="class-change-confirm-title">` +
          `<h2 id="class-change-confirm-title">` +
          `${
            previewKind === 'delete'
              ? `‘${esc(classroom?.name || '')}’ 학급을 삭제할까요?`
              : '학급 변경을 확인해 주세요'
          }` +
          `</h2>` +
          `${
            previewKind === 'delete'
              ? '<p class="access-note access-error">삭제하면 되돌릴 수 없어요.</p>'
              : ''
          }${changePreview(preview, previewKind)}` +
          `<p>변경 사유 · <strong>${esc(reasonLabels[reason] || '확인 필요')}</strong></p>` +
          `<p class="principle-note">위 학급과 대상 계정, 변경 내용을 확인한 뒤 적용해 주세요. 배정 해제와 이동 후에도 이전 기록과 제출 이력은 보존됩니다.</p>` +
          `<div class="class-change-dialog-actions">` +
          `<button id="class-change-cancel" type="button" class="button secondary" data-action="class-cancel-confirm" autofocus>취소</button>` +
          `<button id="class-change-apply" type="button" class="button ${previewKind === 'delete' ? 'danger' : 'primary'}" data-action="class-apply">` +
          `${previewKind === 'delete' ? '삭제하기' : '확인하고 적용'}</button></div></dialog>`
        : ''
    }\n` +
    `  <section id="class-history" tabindex="-1" class="class-history">` +
    `<div class="panel-heading"><h3>학급 변경 이력</h3>` +
    `<button id="class-history-reload" type="button" class="button secondary small" data-action="class-history" ${historyLoading ? 'disabled' : ''}>학급 이력 조회</button>` +
    `</div>` +
    `${error(historyError, 'class-history-error')}${
      historyLoading
        ? '<p role="status" class="record-meta">변경 이력을 확인하고 있습니다.</p>'
        : ''
    }${
      historyLoaded && !historyLoading && !historyError
        ? `<ul class="class-history-list">` +
          `${
            operations
              .map(
                item =>
                  `<li data-class-operation="${esc(item.id)}"><strong>` +
                  `${
                    {
                      create: '학급 생성',
                      update: '학급 수정',
                      membership: '구성원 배정',
                      delete: '학급 삭제',
                    }[item.type] || '학급 변경'
                  }` +
                  `</strong><span class="tag ${item.status === 'completed' ? 'green' : ''}">` +
                  `${
                    item.status === 'completed'
                      ? '완료'
                      : item.status === 'rejected'
                        ? '거부됨'
                        : '확인 필요'
                  }` +
                  `</span><p class="record-meta">` +
                  `${esc(time(item.createdAt))} · ${esc(reasonLabels[item.reason] || '운영 조치')}` +
                  `</p><p class="record-meta">수행자 <code>${esc(item.actorUid)}</code> · 학급 <code>` +
                  `${esc(item.classId)}</code></p><details><summary>변경 전후 확인</summary>` +
                  `${changePreview(item, item.type)}</details></li>`,
              )
              .join('') || '<li class="muted">조회된 학급 변경 이력이 없습니다.</li>'
          }` +
          `</ul>`
        : ''
    }` +
    `</section>\n` +
    ` ${operations
      .filter(item => item.status === 'processing')
      .map(
        item =>
          `<p class="record-meta">중단된 요청 <code>${esc(item.id)}` +
          `</code> <button type="button" class="button secondary small" data-action="class-recover" data-operation-id="${esc(item.id)}" ${locked ? 'disabled' : ''}>원래 수행자로 결과 확인</button>` +
          `</p>`,
      )
      .join('')}\n` +
    ` </section>`
  );
}

// The last result brought into sight for each controller state (state.reveal counts results).
const revealed = new WeakMap();
// Brings a finished preview or apply into sight once: the confirm button after a preview,
// otherwise the error or the notice. It waits for the render that shows the final result
// (nothing loading), and runs on the next frame so that it comes after the app has
// restored focus to the button that was pressed.
function revealClassChangeResult(state) {
  const document = globalThis.document;
  if (!document || !state || typeof state !== 'object') return;
  if (!state.reveal) {
    revealed.set(state, 0);
    return;
  }
  if (revealed.get(state) === state.reveal) return;
  if (state.busy || state.confirming || state.detailLoading || state.listLoading) return;
  revealed.set(state, state.reveal);
  const later = globalThis.requestAnimationFrame || (callback => callback());
  later(() => {
    const target =
      document.getElementById('class-change-error') ||
      document.getElementById('class-open-confirm') ||
      document.getElementById('class-change-notice');
    if (!target?.isConnected) return;
    if (target.id === 'class-open-confirm') {
      document.getElementById('class-change-preview')?.scrollIntoView?.({ block: 'nearest' });
      target.scrollIntoView?.({ block: 'nearest' });
    } else target.scrollIntoView?.({ block: 'center' });
    target.focus?.({ preventScroll: true });
  });
}

const dialogs = new WeakSet();
// Called after every administrator render. It also brings a new class change result into sight.
export function syncClassManagementDialog(state, { onCancel = () => {} } = {}) {
  revealClassChangeResult(state);
  const dialog = globalThis.document?.getElementById('class-change-confirm-dialog');
  if (!dialog) return;
  if (!dialogs.has(dialog)) {
    dialog.addEventListener('cancel', event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      onCancel();
    });
    dialogs.add(dialog);
  }
  if (state.confirming && !dialog.open) dialog.showModal();
  else if (!state.confirming && dialog.open) dialog.close();
}

// Draft input updates invalidate old reviews without replacing the focused input node.
export function syncClassManagementDraft(state) {
  const root = globalThis.document?.getElementById('class-management-section');
  const locked = Boolean(state.busy || state.confirming || state.uncertain);
  if (state.deleting && state.classroom && root?.querySelector('#class-delete-form')) {
    const button = root.querySelector('#class-delete-preview');
    if (button)
      button.disabled =
        locked ||
        !state.reason ||
        state.deleteName.trim().normalize('NFC') !== state.classroom.name.trim().normalize('NFC');
    for (const id of ['class-change-preview', 'class-change-error', 'class-change-notice'])
      root.querySelector('#' + id)?.remove();
    return true;
  }
  if (!root?.querySelector('#class-editor-form') || !state.editor) return false;
  const button = root.querySelector('#class-editor-preview');
  if (button) button.disabled = locked || !state.reason;
  for (const id of ['class-change-preview', 'class-change-error', 'class-change-notice'])
    root.querySelector('#' + id)?.remove();
  return true;
}
