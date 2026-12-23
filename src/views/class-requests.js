import { escapeHtml as esc } from '../ui.js';
import { HIGH_SCHOOL_GRADES, OTHER_GRADES, classGradeLabel } from '../class-grades.js';
import {
  PAPER_ITEMS,
  entryYearRange,
  parseStudentNumber,
  studentNumberLabel,
} from '../school-roster.js';
import { profileSummary, renderFirstLogin } from './first-login.js';

const kinds = {
  'student-role': '학생 이용 신청',
  'teacher-role': '교사 역할 신청',
  'student-assign': '학급 배정 요청',
  'student-move': '학급 변경 요청',
  'teacher-assign': '담당 학급 배정 요청',
  'teacher-move': '담당 학급 변경 요청',
};
const statuses = {
  pending: '검토 대기',
  processing: '처리 중',
  approved: '승인',
  rejected: '반려',
  cancelled: '취소',
  'needs-verification': '처리 결과 확인 필요',
};
const groups = [
  ['신규 가입 승인 요청', ['student-role', 'teacher-role']],
  ['학급 배정 요청', ['student-assign']],
  ['학급 변경 요청', ['student-move']],
  ['교사 담당 학급 요청', ['teacher-assign', 'teacher-move']],
];
const closed = item => ['approved', 'rejected', 'cancelled'].includes(item.status);
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
});
const when = value => (Number.isFinite(value) ? timestamp.format(value) : '');
const className = item =>
  [item.year && item.year + '학년도', classGradeLabel(item.grade), item.name || item.section]
    .filter(Boolean)
    .join(' · ');
const classList = list => list.map(className).join(', ') || '학급 미배정';

// id is the request the button acts on (data-id); domId is the element id, which keeps the
// keyboard focus on the button through a redraw (renderPreservingFocus restores focus by id).
function button(action, label, disabled, { id, domId, kind, style = 'secondary' } = {}) {
  return (
    `<button type="button"${domId ? ` id="${domId}"` : ''} class="button ${style}" data-request-action="${action}"` +
    `${id ? ` data-id="${esc(id)}"` : ''}${kind ? ` data-kind="${esc(kind)}"` : ''}` +
    `${disabled ? ' disabled' : ''}>${esc(label)}</button>`
  );
}

function select(field, label, placeholder, choices, current, locked) {
  return (
    `<label class="field"><span>${label}</span>` +
    `<select id="class-request-${field}" data-request-field="${field}" ${locked ? 'disabled' : ''}>` +
    `<option value="">${placeholder}</option>` +
    choices
      .map(
        ([value, title]) =>
          `<option value="${esc(value)}" ${String(value) === String(current) ? 'selected' : ''}>` +
          `${esc(title)}</option>`,
      )
      .join('') +
    '</select></label>'
  );
}

function assignmentActions({
  role,
  classes = [],
  assigned = [],
  grade,
  fromClassId,
  toClassId,
  busy,
}) {
  const teacher = role === 'teacher';
  const source = teacher ? fromClassId : assigned[0]?.id;
  const kind = role + (source ? '-move' : '-assign');
  const targets = classes.filter(item => !assigned.some(own => own.id === item.id));
  if (!targets.length) return '<p class="muted">지금 신청할 수 있는 다른 학급이 없어요.</p>';
  const grades = [...HIGH_SCHOOL_GRADES, ...OTHER_GRADES]
    .filter(value => targets.some(item => item.grade === value))
    .map(value => [value, classGradeLabel(value)]);
  const options = list => list.map(item => [item.id, className(item)]);
  const matches = targets.filter(item => !grade || String(item.grade) === String(grade));
  const target = matches.find(item => item.id === toClassId);
  return (
    '<div class="request-fields">' +
    (teacher && assigned.length
      ? select(
          'fromClassId',
          '담당 학급 추가 또는 변경',
          '기존 학급 유지 · 추가 배정',
          assigned.map(item => [item.id, className(item) + ' 변경']),
          source,
          busy,
        )
      : '') +
    select('grade', '신청할 학년', '전체 학년', grades, grade, busy) +
    select('toClassId', '신청할 학급', '학급 선택', options(matches), toClassId, busy) +
    '</div>' +
    (target ? `<p class="record-meta">신청할 학급 · ${esc(className(target))}</p>` : '') +
    (kind === 'student-move'
      ? '<p class="record-meta">이동 전에는 이전 학급의 자동 공유와 공유·제출 동의를 철회해 주세요.</p>'
      : '') +
    '<div class="class-editor-actions">' +
    button('submit', kinds[kind], busy || !target, { kind, style: 'primary' }) +
    '</div>'
  );
}

function compare(item, preview) {
  const current = item.currentClasses || [];
  const role =
    { student: '학생', teacher: '교사', pending: '승인 대기' }[item.currentRole] || '확인 필요';
  const before = item.currentRole === 'pending' ? role : role + ' · ' + classList(current);
  const targetRole = item.kind.startsWith('teacher-') ? '교사' : '학생';
  const next = current.filter(entry => entry.id !== item.fromClass?.id);
  const plan = preview ? preview.plan : null;
  const after = item.toClass
    ? targetRole + ' · ' + classList([...next, item.toClass])
    : plan
      ? targetRole + ' · ' + (plan.classroom ? className(plan.classroom) : '학급 배정 없음')
      : targetRole + ' · 역할만 신청';
  return (
    '<div class="class-change-comparison">' +
    (`<section><h4>${preview ? '현재 상태' : '신청 당시'}</h4><p>${esc(before)}</p>` +
      `</section>`) +
    `<section><h4>${preview ? '승인 후' : '요청한 상태'}</h4><p>${esc(after)}</p></section>` +
    '</div>' +
    planSummary(plan)
  );
}

const suggestionNotes = {
  matched: '입력한 학번(학년·반)과 맞는 학급을 골라 두었어요.',
  missing: '입력한 학년·반과 맞는 학급이 없어요. 직접 고르거나 학급 없이 승인할 수 있어요.',
  ambiguous: '같은 학년·반 학급이 여러 개예요. 직접 골라 주세요.',
  none: '담임 학급이 없다고 적었어요.',
};
function paperNote(paper) {
  if (!paper) return '종이 동의서 · 아직 기록이 없어요. 동의서 메뉴에서 입력할 수 있어요.';
  const items = PAPER_ITEMS.filter(([key]) => paper.items?.[key]).map(([, label]) => label);
  return (
    '종이 동의서 · ' +
    (paper.current ? '' : '지난 학년도 · ') +
    (paper.receivedOn || '') +
    ' 받음 · ' +
    (items.length ? items.join(', ') : '동의 항목 없음')
  );
}
function studentEdit(item, choice, locked) {
  const { min, max } = entryYearRange();
  const years = [];
  for (let year = max; year >= min; year--) years.push(year);
  const parsed = parseStudentNumber(choice.studentNumber);
  const id = esc(item.id);
  return (
    `<label class="field"><span>입학년도</span><select id="request-edit-year-${id}" ` +
    `data-request-field="edit-entryYear" data-id="${id}"${locked ? ' disabled' : ''}>` +
    years
      .map(
        year =>
          `<option value="${year}"${String(year) === choice.entryYear ? ' selected' : ''}>` +
          `${year}년</option>`,
      )
      .join('') +
    '</select></label>' +
    (`<label class="field"><span>학번 다섯 자리</span>` +
      `<input id="request-edit-number-${id}" `) +
    `type="text" inputmode="numeric" maxlength="5" autocomplete="off" ` +
    `data-request-field="edit-studentNumber" data-id="${id}" value="${esc(choice.studentNumber)}"` +
    `${locked ? ' disabled' : ''}></label>` +
    (`<p class="record-meta">` +
      `${esc(parsed ? studentNumberLabel(parsed) : '학번 다섯 자리를 확인해 주세요.')}</p>`)
  );
}
function profileEdit(state, item, choice) {
  const id = esc(item.id);
  const locked = state.busy || Boolean(state.bulk);
  return (
    `<div class="request-edit" id="request-edit-fields-${id}">` +
    (`<label class="field"><span>이름</span>` +
      `<input id="request-edit-name-${id}" type="text" `) +
    `maxlength="20" autocomplete="off" data-request-field="edit-name" data-id="${id}" ` +
    `value="${esc(choice.name)}"${locked ? ' disabled' : ''}></label>` +
    (item.kind === 'student-role'
      ? studentEdit(item, choice, locked)
      : item.profile.subject
        ? `<label class="field"><span>과목</span>` +
          `<input id="request-edit-subject-${id}" type="text" ` +
          `maxlength="20" autocomplete="off" data-request-field="edit-subjectName" data-id="${id}" ` +
          `value="${esc(choice.subjectName)}"${locked ? ' disabled' : ''}></label>`
        : '') +
    '<p class="record-meta">고친 내용은 미리보기와 승인에 함께 쓰여요.</p></div>'
  );
}
// The administrator's choices for a self-reported signup: class, subject classes, corrections.
function profileChoices(state, item) {
  const choice = state.choices?.[item.id];
  if (!choice) return '';
  const id = esc(item.id);
  const locked = state.busy || Boolean(state.bulk);
  const classes = state.classes || [];
  const suggested = item.suggestion?.classId;
  const teacher = item.kind === 'teacher-role';
  const options = classes
    .map(
      room =>
        `<option value="${esc(room.id)}"${room.id === choice.classId ? ' selected' : ''}>` +
        `${esc(className(room))}${room.id === suggested ? ' (추천)' : ''}</option>`,
    )
    .join('');
  const subjectRooms = teacher && item.profile.subject ? classes : [];
  return (
    '<div class="request-choice">' +
    `<label class="field"><span>${teacher ? '담임 학급' : '배정할 학급'}</span>` +
    `<select id="request-class-${id}" data-request-field="choice-class" data-id="${id}"` +
    `${locked ? ' disabled' : ''}>` +
    (`<option value="">${teacher ? '담임 학급 없이 승인' : '학급 없이 승인'}</option>${options}` +
      `</select></label>`) +
    (item.suggestion
      ? `<p class="record-meta">${suggestionNotes[item.suggestion.status] || ''}</p>`
      : '') +
    (item.suggestion?.warning === 'entry-year'
      ? '<p class="record-meta request-warning">입학년도와 학년이 맞지 않아요. 유급·전학이면 그대로 승인해도 돼요.</p>'
      : '') +
    (subjectRooms.length
      ? `<fieldset class="request-subject-classes"><legend>` +
        `${esc(item.profile.subject.name)} 수업 학급</legend>` +
        '<div class="request-chip-grid">' +
        subjectRooms
          .map(
            room =>
              `<label class="first-login-pill"><input type="checkbox" ` +
              `id="request-subject-${id}-${esc(room.id)}" data-request-field="choice-subject" ` +
              `data-id="${id}" value="${esc(room.id)}"` +
              `${
                choice.subjectClassIds.includes(room.id) ? ' checked' : ''
              }${locked ? ' disabled' : ''}>` +
              `<span>${esc(className(room))}</span></label>`,
          )
          .join('') +
        '</div>' +
        (item.suggestion?.subjectMissing
          ? `<p class="record-meta">적어 준 수업 학급 중 ${item.suggestion.subjectMissing}개는 맞는 학급이 없어요.</p>`
          : '') +
        '<p class="record-meta">수업 학급은 학생이 고른 감정 비율만 보는 권한이에요. 기록 원문은 볼 수 없어요.</p>' +
        '</fieldset>'
      : '') +
    (item.kind === 'student-role'
      ? `<p class="record-meta request-paper">${esc(paperNote(item.paperConsent))}</p>`
      : '') +
    `<button type="button" class="button ghost small" id="request-edit-${id}" ` +
    `data-request-action="edit" data-id="${id}" aria-expanded="${choice.editing}"` +
    (`${locked ? ' disabled' : ''}>${choice.editing ? '고치기 닫기' : '입력 내용 고치기'}` +
      `</button>`) +
    (choice.editing ? profileEdit(state, item, choice) : '') +
    '</div>'
  );
}
function planSummary(plan) {
  if (!plan) return '';
  const steps = [];
  if (plan.profile) steps.push('이름·학번 저장');
  steps.push(
    plan.classroom
      ? (plan.role === 'teacher' ? '담임 학급 ' : '학급 배정 ') + className(plan.classroom)
      : plan.role === 'teacher'
        ? '담임 학급 없음'
        : '학급 배정 없음',
  );
  if (plan.subjects)
    steps.push(
      '수업 학급 ' +
        plan.subjects.subject +
        ' · ' +
        plan.subjects.classes.map(item => className(item)).join(', '),
    );
  return `<p class="record-meta">함께 처리돼요 · ${esc(steps.join(' / '))}</p>`;
}
function decision(state, item, preview) {
  const { id } = item;
  const { busy } = state;
  const choices = Boolean(state.choices?.[id]);
  return (
    (preview
      ? '<p class="principle-note">신청자의 이메일과 UID, 승인 후 바뀔 내용을 확인해 주세요. 승인 확정을 누르면 바로 반영돼요.</p>'
      : '') +
    '<label class="field"><span>처리 사유 · 필수</span>' +
    `<input id="request-reason-${esc(id)}" type="text" data-request-field="reason" data-id="${esc(id)}" ` +
    `value="${esc(state.reasons?.[id] || '')}" maxlength="160" autocomplete="off" ` +
    (choices ? 'placeholder="비워 두면 ‘입력한 학교 정보 확인’으로 보내요" ' : 'required ') +
    `${busy ? 'disabled' : ''}></label>` +
    '<p class="record-meta">신청자에게 보이는 내용이에요. 개인정보는 넣지 마세요.</p>' +
    '<div class="class-editor-actions">' +
    (preview
      ? button('approve', '승인 확정', busy, { id, style: 'primary' }) +
        button('back', '돌아가기', busy, { id })
      : button(
          'preview',
          choices ? '확인하고 승인' : '승인 미리보기',
          busy || Boolean(state.bulk),
          {
            id,
            style: choices ? 'primary' : 'secondary',
          },
        )) +
    button('reject', '반려', busy, { id, style: 'danger' }) +
    '</div>'
  );
}

function requestCard(state, original) {
  const admin = state.role === 'admin';
  const preview =
    admin && original.status === 'pending' && state.preview?.request?.id === original.id;
  const item = preview ? state.preview.request : original;
  const { id, kind, status, requester } = item;
  const controls =
    status !== 'pending'
      ? ''
      : admin
        ? decision(state, item, preview)
        : button('cancel', '신청 취소', state.busy, { id });
  const selectable =
    admin && status === 'pending' && kind === 'student-role' && state.choices?.[id] && !preview;
  return (
    `<article data-request-id="${esc(id)}" data-kind="${esc(kind)}" data-status="${esc(status)}"` +
    `${preview ? ' id="class-request-preview" tabindex="-1"' : ''}>` +
    (selectable
      ? `<label class="request-select">` +
        `<input type="checkbox" id="request-select-${esc(id)}" ` +
        `data-request-field="select" data-id="${esc(id)}"` +
        `${state.selected?.includes(id) ? ' checked' : ''}${state.busy || state.bulk?.running ? ' disabled' : ''}>` +
        '<span>한꺼번에 승인에 넣기</span></label>'
      : '') +
    (`<strong>${esc(kinds[kind])}</strong> <span class="tag">` +
      `${esc(statuses[status])}</span>`) +
    (admin && requester
      ? `<p>` +
        `${esc(requester.displayName || '이름 없음')} · ${esc(requester.email || '이메일 없음')}` +
        `</p>` +
        `<p class="record-meta">UID <code>${esc(requester.uid)}</code></p>`
      : '') +
    `<p class="record-meta">신청 ${when(item.createdAt)}` +
    `${item.decidedAt ? ' · 처리 ' + when(item.decidedAt) : ''}</p>` +
    (item.profile
      ? `<p class="request-profile">${admin ? '' : '보낸 내용 · '}<strong>` +
        `${esc(profileSummary(kind, item.profile))}</strong></p>`
      : '') +
    compare(item, preview ? state.preview : null) +
    (admin && status === 'pending' && !preview && item.profile ? profileChoices(state, item) : '') +
    (item.reason ? `<p>처리 사유 · ${esc(item.reason)}</p>` : '') +
    (admin && item.actorUid
      ? `<p class="record-meta">처리자 UID <code>${esc(item.actorUid)}</code></p>`
      : '') +
    (status === 'needs-verification'
      ? '<p class="access-note">처리 결과 확인이 필요해요. 같은 신청을 다시 보내지 마세요.</p>'
      : '') +
    controls +
    '</article>'
  );
}

function bulkTools(state, items) {
  const rows = items.filter(
    item => item.kind === 'student-role' && item.status === 'pending' && state.choices?.[item.id],
  );
  if (!rows.length) return '';
  const selected = (state.selected || []).filter(id => rows.some(row => row.id === id));
  const all = selected.length >= Math.min(rows.length, 25);
  const bulk = state.bulk;
  const busy = state.busy;
  const nameOf = id => {
    const row = rows.find(item => item.id === id);
    const choice = state.choices[id];
    const parsed = parseStudentNumber(choice?.studentNumber);
    return (
      (choice?.name || row?.profile?.name || '') +
      (parsed ? ' · ' + studentNumberLabel(parsed) : '')
    );
  };
  const ready = bulk ? bulk.items.filter(item => item.review && !item.code) : [];
  return (
    '<div class="request-bulk-bar">' +
    `<button type="button" class="button secondary" id="class-request-select-all" ` +
    `data-request-action="select-all"${busy || bulk ? ' disabled' : ''}>` +
    `${all ? '선택 해제' : '학생 신청 모두 선택'}</button>` +
    `<span class="record-meta" aria-live="polite">선택 ${selected.length}명` +
    `${rows.length > 25 ? ' · 한 번에 25명까지' : ''}</span>` +
    `<button type="button" class="button primary" id="class-request-bulk-start" ` +
    `data-request-action="bulk-preview"${busy || bulk || !selected.length ? ' disabled' : ''}>` +
    `선택한 ${selected.length}명 한꺼번에 확인</button>` +
    '</div>' +
    (bulk
      ? '<section id="class-request-bulk" class="request-bulk" tabindex="-1" aria-labelledby="class-request-bulk-title">' +
        '<h4 id="class-request-bulk-title">한꺼번에 승인 미리보기</h4>' +
        '<ul class="request-bulk-list">' +
        bulk.items
          .map(
            item =>
              `<li data-state="${item.code ? 'blocked' : 'ready'}"><strong>` +
              `${esc(nameOf(item.id))}</strong> · ` +
              esc(
                item.code
                  ? '승인할 수 없어요 · ' +
                      (bulkCodes[item.code] || '신청 상태를 다시 확인해 주세요.')
                  : item.plan?.classroom
                    ? className(item.plan.classroom) + ' 배정'
                    : '학급 없이 승인',
              ) +
              '</li>',
          )
          .join('') +
        '</ul>' +
        '<label class="field"><span>처리 사유</span>' +
        `<input id="class-request-bulk-reason" type="text" data-request-field="bulkReason" ` +
        `value="${esc(state.bulkReason || '')}" maxlength="160" autocomplete="off" ` +
        `placeholder="비워 두면 ‘입력한 학교 정보 확인’으로 보내요"${busy ? ' disabled' : ''}></label>` +
        (bulk.running
          ? `<p class="record-meta" role="status">승인하고 있어요 · ${bulk.done}/${bulk.total}</p>`
          : '') +
        '<div class="class-editor-actions">' +
        `<button type="button" class="button primary" data-request-action="bulk-approve"` +
        `${busy || !ready.length ? ' disabled' : ''}>${ready.length}명 승인 확정</button>` +
        `<button type="button" class="button secondary" data-request-action="bulk-cancel"` +
        `${busy ? ' disabled' : ''}>닫기</button>` +
        '</div></section>'
      : '')
  );
}
const bulkCodes = {
  REQUEST_CLOSED: '이미 처리했거나 취소한 신청이에요.',
  STALE_REQUEST: '신청 뒤 계정 정보가 바뀌었어요.',
  CLASS_NOT_FOUND: '고른 학급이 없거나 운영이 끝났어요.',
  NOT_ALLOWED: '내 계정의 신청은 승인할 수 없어요.',
  BULK_STUDENTS_ONLY: '학생 신청만 한꺼번에 승인할 수 있어요.',
};

function content(state) {
  const { role, requests = [], assigned = [] } = state;
  const open = requests.filter(item => !closed(item));
  const history = requests.filter(closed);
  const cards = items => items.map(item => requestCard(state, item)).join('');
  const past = history.length
    ? '<details id="class-request-history"><summary>신청 처리 이력</summary>' +
      '<p class="record-meta">최근 신청 이력을 최대 50건까지 표시해요.</p>' +
      cards(history) +
      '</details>'
    : '';
  if (role === 'admin') {
    const limited = open.length >= 250;
    return (
      (limited
        ? '<p class="access-note">한 번에 신청 250건까지 보여요. 처리한 뒤 새로고침해서 남은 신청을 확인해 주세요.</p>'
        : '') +
      groups
        .map(([title, types]) => {
          const items = open.filter(item => types.includes(item.kind));
          return (
            `<section class="request-group"><h3>${title}</h3>` +
            (types.includes('student-role') ? bulkTools(state, items) : '') +
            (items.length
              ? cards(items)
              : limited
                ? '<p class="record-meta">현재 목록에 표시할 신청이 없어요.</p>'
                : '<p class="record-meta">대기 중인 신청이 없어요.</p>') +
            '</section>'
          );
        })
        .join('') +
      past
    );
  }
  const pending = role === 'pending';
  return (
    (pending
      ? ''
      : `<p><strong>${role === 'teacher' ? '현재 담당 학급' : '현재 소속 학급'}` +
        `</strong> · ${esc(classList(assigned))}</p>`) +
    (open.length ? cards(open) : pending ? renderFirstLogin(state) : assignmentActions(state)) +
    (pending
      ? '<p class="record-meta">승인 후 ‘권한 다시 확인’을 누르거나 다시 로그인해 주세요.</p>'
      : '<p class="record-meta">관리자가 승인한 뒤에 학급이 바뀌어요.</p>') +
    past
  );
}

export function renderClassRequests(state = {}) {
  const { role, busy, loaded, error, message } = state;
  if (!['pending', 'student', 'teacher', 'admin'].includes(role)) return '';
  const initial = role !== 'admin' && !loaded;
  const heading = {
    pending: '학생·교사 이용 신청',
    student: '학급 배정과 변경',
    teacher: '담당 학급 배정과 변경',
    admin: '가입·학급 신청 관리',
  }[role];
  return (
    `<section id="class-requests" class="${role === 'pending' ? '' : 'panel'}" aria-labelledby="class-request-title">` +
    '<div class="panel-heading">' +
    `<h2 id="class-request-title">${heading}</h2>` +
    // Right after sign-in several lists finish loading and each redraws the page. The id keeps a
    // keyboard user's focus on this button through those redraws, so Enter still reaches it.
    button('refresh', initial ? '신청 및 처리 결과 보기' : '신청 새로고침', busy, {
      domId: 'class-request-refresh',
    }) +
    '</div>' +
    (initial
      ? '<p class="record-meta">관리자에게 신청하거나 내 신청 상태를 확인할 수 있어요.</p>'
      : '') +
    (busy ? '<p class="record-meta" role="status">신청 정보를 확인하고 있어요.</p>' : '') +
    (error
      ? `<p class="access-note access-error" id="class-request-error" tabindex="-1" role="alert">` +
        `${esc(error)}</p>`
      : '') +
    (message
      ? `<p class="access-note" id="class-request-message" tabindex="-1" role="status">` +
        `${esc(message)}</p>`
      : '') +
    (loaded ? content(state) : '') +
    '</section>'
  );
}
