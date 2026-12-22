import { escapeHtml as esc } from '../ui.js';
import { HIGH_SCHOOL_GRADES, OTHER_GRADES, classGradeLabel } from '../class-grades.js';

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

function button(action, label, disabled, { id, kind, style = 'secondary' } = {}) {
  return (
    `<button type="button" class="button ${style}" data-request-action="${action}"` +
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

function roleActions(busy) {
  return (
    '<p class="muted">관리자가 승인하면 이용할 수 있어요. 학급은 승인 후 따로 신청해 주세요.</p>' +
    '<div class="class-editor-actions">' +
    button('submit', kinds['student-role'], busy, { kind: 'student-role', style: 'primary' }) +
    button('submit', kinds['teacher-role'], busy, { kind: 'teacher-role' }) +
    '</div>'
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
  const after = item.toClass
    ? targetRole + ' · ' + classList([...next, item.toClass])
    : targetRole + ' · 역할만 신청';
  return (
    '<div class="class-change-comparison">' +
    `<section><h4>${preview ? '현재 상태' : '신청 당시'}</h4><p>${esc(before)}</p></section>` +
    `<section><h4>${preview ? '승인 후' : '요청한 상태'}</h4><p>${esc(after)}</p></section>` +
    '</div>'
  );
}

function decision(state, item, preview) {
  const { id } = item;
  const { busy } = state;
  return (
    (preview
      ? '<p class="principle-note">신청자의 이메일과 UID, 승인 후 바뀔 내용을 확인해 주세요. 승인 확정을 누르면 바로 반영돼요.</p>'
      : '') +
    '<label class="field"><span>처리 사유 · 필수</span>' +
    `<input id="request-reason-${esc(id)}" type="text" data-request-field="reason" data-id="${esc(id)}" ` +
    `value="${esc(state.reasons?.[id] || '')}" maxlength="160" autocomplete="off" required ` +
    `${busy ? 'disabled' : ''}></label>` +
    '<p class="record-meta">신청자에게 보이는 내용이에요. 개인정보는 넣지 마세요.</p>' +
    '<div class="class-editor-actions">' +
    (preview
      ? button('approve', '승인 확정', busy, { id, style: 'primary' }) +
        button('back', '돌아가기', busy, { id })
      : button('preview', '승인 미리보기', busy, { id })) +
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
  return (
    `<article data-request-id="${esc(id)}" data-kind="${esc(kind)}" data-status="${esc(status)}"` +
    `${preview ? ' id="class-request-preview" tabindex="-1"' : ''}>` +
    `<strong>${esc(kinds[kind])}</strong> <span class="tag">${esc(statuses[status])}</span>` +
    (admin && requester
      ? `<p>${esc(requester.displayName || '이름 없음')} · ${esc(requester.email || '이메일 없음')}</p>` +
        `<p class="record-meta">UID <code>${esc(requester.uid)}</code></p>`
      : '') +
    `<p class="record-meta">신청 ${when(item.createdAt)}` +
    `${item.decidedAt ? ' · 처리 ' + when(item.decidedAt) : ''}</p>` +
    compare(item, preview) +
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
      : `<p><strong>${role === 'teacher' ? '현재 담당 학급' : '현재 소속 학급'}</strong> · ${esc(classList(assigned))}</p>`) +
    (open.length ? cards(open) : pending ? roleActions(state.busy) : assignmentActions(state)) +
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
    button('refresh', initial ? '신청 및 처리 결과 보기' : '신청 새로고침', busy) +
    '</div>' +
    (initial
      ? '<p class="record-meta">관리자에게 신청하거나 내 신청 상태를 확인할 수 있어요.</p>'
      : '') +
    (busy ? '<p class="record-meta" role="status">신청 정보를 확인하고 있어요.</p>' : '') +
    (error
      ? `<p class="access-note access-error" id="class-request-error" tabindex="-1" role="alert">${esc(error)}</p>`
      : '') +
    (message
      ? `<p class="access-note" id="class-request-message" tabindex="-1" role="status">${esc(message)}</p>`
      : '') +
    (loaded ? content(state) : '') +
    '</section>'
  );
}
