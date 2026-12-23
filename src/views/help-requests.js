// Stage 8 help request screens (docs/HELP_REQUESTS_20261220.md): the student's 도움 요청하기 page
// and the teacher's 도움 요청 list. Calm and plain for students (one choice, big targets, honest
// status), quick for teachers (new requests first, status chips, one-click steps, a confirmation
// for the steps that widen who sees a request or end it). Every value is escaped.
import { escapeHtml as esc, icon } from '../ui.js';
import { classGradeLabel } from '../class-grades.js';
import {
  HELP_MESSAGE_MAX,
  HELP_NOTE_MAX,
  HELP_PRESETS,
  HELP_STAFF_ACTIONS,
  HELP_STAFF_NOTE_MAX,
  HELP_STAFF_STATUS,
  HELP_STUDENT_STATUS,
  HELP_TYPE_LABELS,
  HELP_TYPE_RECEIVERS,
  HELP_TYPES,
  helpOpen,
  presetLabel,
} from '../help-request-policy.js';
import { HELP_SEND_ERRORS } from '../help-requests.js';
import { renderHelpContacts } from './help-contacts.js';

// Fixed public numbers. Plain tel: links; nothing is dialled or attached automatically.
const EMERGENCY = [
  { tel: '112', label: '경찰' },
  { tel: '119', label: '구급·소방' },
  { tel: '1388', label: '청소년상담' },
  { tel: '109', label: '자살예방상담' },
];
const TYPE_HINTS = {
  homeroom: '담임 선생님께 보내요.',
  counselor: '상담 선생님께 보내요.',
  urgent: '고르면 바로 전화할 수 있는 번호가 보여요.',
};
export function formatHelpTime(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
}
const time = ms =>
  Number.isFinite(ms)
    ? `<time datetime="${esc(new Date(ms).toISOString())}">${esc(formatHelpTime(ms))}` + `</time>`
    : '';
// The emergency numbers and the plain statement that the app is not an emergency service.
export function renderEmergencyContacts({ id = 'help-emergency' } = {}) {
  return (
    `<section class="help-emergency" id="${id}" aria-labelledby="${id}-title">` +
    `<h2 id="${id}-title">급하면 지금 바로 전화해 주세요</h2>` +
    '<p>이 앱은 바로 답하지 못할 수 있어요. 급하면 지금 전화해 주세요. ' +
    '가까운 어른에게 바로 알리는 것도 좋아요.</p>' +
    '<div class="help-emergency-list">' +
    EMERGENCY.map(
      line =>
        `<a class="help-emergency-call" href="tel:${line.tel}">${icon('phone')}` +
        `<strong>${line.tel}</strong><span>${line.label}</span></a>`,
    ).join('') +
    '</div></section>'
  );
}
const closedLine =
  '앱에서 선생님께 도움을 요청하는 기능은 아직 열리지 않았어요. 담임·상담 선생님께 직접 말하거나 아래 번호로 연락해 주세요.';
const timingLine =
  '선생님이 언제 확인할지는 정해져 있지 않아요. 밤이나 주말·휴일에는 늦게 볼 수 있어요.';

function studentChip(status) {
  return (
    `<span class="help-chip help-chip--${esc(status)}">` +
    `${esc(HELP_STUDENT_STATUS[status] || '')}</span>`
  );
}
function presetTags(presets) {
  return presets?.length
    ? '<ul class="help-presets-sent">' +
        presets.map(key => `<li>${esc(presetLabel(key))}</li>`).join('') +
        '</ul>'
    : '';
}
function noteList(notes) {
  return notes?.length
    ? '<ul class="help-notes">' +
        notes
          .map(
            note =>
              `<li><p>${esc(note.text)}</p><span class="record-meta">${time(note.at)}</span>` +
              `</li>`,
          )
          .join('') +
        '</ul>'
    : '';
}

function typeChoices(s) {
  const busy = s.sending;
  return (
    '<fieldset class="help-types">' +
    '<legend id="help-type-legend" tabindex="-1">어떤 도움이 필요해요?</legend>' +
    HELP_TYPES.map(
      type =>
        `<label class="help-type help-type--${type}" for="help-type-${type}">` +
        `<input type="radio" name="help-type" id="help-type-${type}" value="${type}" ` +
        `data-help-field="type" aria-describedby="help-type-${type}-hint"` +
        `${s.draft.type === type ? ' checked' : ''}${busy ? ' disabled' : ''}>` +
        `<span class="help-type-text"><strong>${HELP_TYPE_LABELS[type]}</strong>` +
        `<small id="help-type-${type}-hint">${TYPE_HINTS[type]}</small></span></label>`,
    ).join('') +
    '</fieldset>'
  );
}
function compose(s) {
  const { draft, sending } = s;
  const off = sending ? ' disabled' : '';
  return (
    '<div class="help-compose">' +
    ('<fieldset class="help-preset-choices">' +
      '<legend>골라서 보낼 말 <small>(고르지 않아도 돼요)</small></legend>') +
    HELP_PRESETS.map(
      ([key, label]) =>
        `<label class="help-preset" for="help-preset-${key}">` +
        `<input type="checkbox" id="help-preset-${key}" value="${key}" data-help-field="preset"` +
        (`${draft.presets.includes(key) ? ' checked' : ''}${off}><span>${label}</span>` +
          `</label>`),
    ).join('') +
    '</fieldset>' +
    '<label class="field help-message-field" for="help-message">' +
    '<span>하고 싶은 말 <small>(쓰지 않아도 돼요)</small></span>' +
    `<textarea id="help-message" rows="4" maxlength="${HELP_MESSAGE_MAX}" data-help-field="message" ` +
    (`aria-describedby="help-message-count help-scope"${off}>${esc(draft.message)}` +
      `</textarea></label>`) +
    `<p class="record-meta help-count" id="help-message-count">` +
    `${draft.message.length} / ${HELP_MESSAGE_MAX}</p>` +
    '<p class="help-scope" id="help-scope">' +
    `${icon('lock')}<span>내가 쓴 내용만 전달돼요. ` +
    '마음 기록, AI 대화, 사진, 색, 감정은 함께 보내지 않아요.</span></p>' +
    (`<p class="help-receiver">받는 사람 · <strong>${HELP_TYPE_RECEIVERS[draft.type]}` +
      `</strong></p>`) +
    `<button type="button" class="button primary help-send" data-help-action="send"${off}>` +
    `${sending ? '보내는 중…' : '보내기'}</button>` +
    '</div>'
  );
}
function existingBox(request) {
  return (
    '<div class="help-existing">' +
    `<p><strong>이미 보낸 요청이 있어요.</strong> ${studentChip(request.status)}</p>` +
    '<p class="record-meta">같은 요청을 또 보내지 않아도 돼요. 더 하고 싶은 말이 있으면 덧붙여 주세요.</p>' +
    (request.canNote
      ? `<button type="button" class="button secondary" data-help-action="note-open" ` +
        `data-id="${esc(request.id)}">말 덧붙이기</button>`
      : '') +
    '</div>'
  );
}
function resultBox(s) {
  const result = s.result;
  if (!result) return '';
  if (result.kind === 'sent')
    return (
      '<div class="help-result is-sent" id="help-result" tabindex="-1" role="status">' +
      `<p class="help-result-title">${icon('check')}<strong>보냈어요.</strong> ` +
      '선생님이 아직 확인하지 않았어요.</p>' +
      `<p>선생님이 확인하면 아래 ‘보낸 요청’의 상태가 바뀌어요. ${timingLine}</p>` +
      (result.type === 'urgent' ? renderEmergencyContacts({ id: 'help-result-emergency' }) : '') +
      '<button type="button" class="button secondary small" data-help-action="again">다른 도움 요청하기</button>' +
      '</div>'
    );
  if (result.kind === 'existing')
    return (
      '<div class="help-result is-existing" id="help-result" tabindex="-1" role="status">' +
      '<p><strong>이미 보낸 같은 요청이 있어요.</strong> 새로 만들지 않았어요. ' +
      '아래 ‘보낸 요청’에서 상태를 보고 말을 덧붙일 수 있어요.</p></div>'
    );
  return (
    '<div class="help-result is-failed" id="help-result" tabindex="-1" role="alert">' +
    `<p class="help-result-title"><strong>보내지 못했어요. 선생님께 전달되지 않았어요.</strong></p>` +
    (`<p>${esc(
      HELP_SEND_ERRORS[result.code] || '서버와 연결하지 못했어요. 잠시 뒤 다시 보내 주세요.',
    )}` +
      `</p>`) +
    (s.unavailable
      ? ''
      : `<button type="button" class="button secondary" data-help-action="retry"` +
        `${s.sending ? ' disabled' : ''}>다시 보내기</button>`) +
    renderEmergencyContacts({ id: 'help-failed-emergency' }) +
    '</div>'
  );
}
function noteComposer(s, request) {
  const note = s.note;
  const off = note.busy ? ' disabled' : '';
  return (
    '<div class="help-note-compose">' +
    (`<label class="field" for="help-note-text-${esc(request.id)}">` + `<span>덧붙일 말</span>`) +
    `<textarea id="help-note-text-${esc(request.id)}" rows="3" maxlength="${HELP_NOTE_MAX}" ` +
    (`data-help-field="note" data-id="${esc(request.id)}"${off}>${esc(note.text)}` +
      `</textarea></label>`) +
    `<p class="record-meta">${HELP_NOTE_MAX}자까지 · 내가 쓴 말만 전달돼요.</p>` +
    (note.error ? `<p class="error-message" role="alert">${esc(note.error)}</p>` : '') +
    '<div class="help-row">' +
    `<button type="button" class="button primary small" data-help-action="note-send"${off}>` +
    `${note.busy ? '보내는 중…' : '덧붙이기'}</button>` +
    `<button type="button" class="button ghost small" data-help-action="note-close"${off}>그만두기</button>` +
    '</div></div>'
  );
}
function cancelConfirm(s, request) {
  const cancel = s.cancel;
  const off = cancel.busy ? ' disabled' : '';
  return (
    `<div class="help-confirm" id="help-cancel-${esc(request.id)}" tabindex="-1" role="group" ` +
    `aria-label="요청 취소 확인">` +
    '<p><strong>이 요청을 취소할까요?</strong> 선생님 화면에는 ‘학생이 취소’로 남아요.</p>' +
    (cancel.error ? `<p class="error-message" role="alert">${esc(cancel.error)}</p>` : '') +
    '<div class="help-row">' +
    `<button type="button" class="button secondary small" data-help-action="cancel-confirm"${off}>` +
    `${cancel.busy ? '취소하는 중…' : '네, 취소할게요'}</button>` +
    `<button type="button" class="button ghost small" data-help-action="cancel-keep"${off}>그대로 둘게요</button>` +
    '</div></div>'
  );
}
function requestCard(s, request) {
  const open = helpOpen(request.status);
  const noting = s.note.id === request.id;
  const cancelling = s.cancel.id === request.id;
  return (
    `<li class="help-card${open ? '' : ' is-finished'}" id="help-card-${esc(request.id)}" tabindex="-1">` +
    '<div class="help-card-head">' +
    (`<strong class="help-card-type">${esc(HELP_TYPE_LABELS[request.type] || '')}` + `</strong>`) +
    studentChip(request.status) +
    '</div>' +
    `<p class="record-meta">보낸 때 ${time(request.createdAt)}` +
    (request.statusAt !== request.createdAt ? ` · 상태 바뀐 때 ${time(request.statusAt)}` : '') +
    '</p>' +
    presetTags(request.presets) +
    (request.message ? `<p class="help-message-text">${esc(request.message)}</p>` : '') +
    noteList(request.notes) +
    (open && request.type === 'urgent'
      ? '<p class="help-urgent-line">급하면 기다리지 말고 112·119·1388·109에 전화해 주세요.</p>'
      : '') +
    (noting ? noteComposer(s, request) : '') +
    (cancelling ? cancelConfirm(s, request) : '') +
    (open && !noting && !cancelling
      ? '<div class="help-row">' +
        (request.canNote
          ? `<button type="button" class="button secondary small" data-help-action="note-open" ` +
            `data-id="${esc(request.id)}">말 덧붙이기</button>`
          : '') +
        (request.canCancel
          ? `<button type="button" class="button ghost small" data-help-action="cancel-ask" ` +
            `data-id="${esc(request.id)}">요청 취소</button>`
          : '') +
        '</div>'
      : '') +
    '</li>'
  );
}
function sentList(s) {
  if (s.loading && !s.loaded)
    return '<p class="record-meta" role="status">보낸 요청을 불러오고 있어요.</p>';
  if (s.error)
    return (
      `<p class="access-note access-error" role="alert">${esc(s.error)}</p>` +
      '<button type="button" class="button secondary small" data-help-action="reload">다시 불러오기</button>'
    );
  if (!s.loaded) return '';
  return (
    '<section class="help-sent" aria-labelledby="help-sent-title">' +
    '<div class="help-sent-head"><h2 id="help-sent-title">보낸 요청</h2>' +
    `<button type="button" class="button ghost small" data-help-action="reload"${s.loading ? ' disabled' : ''}>` +
    `${icon('refresh')}<span>상태 새로 보기</span></button></div>` +
    (s.requests.length
      ? `<ul class="help-cards">` +
        `${s.requests.map(request => requestCard(s, request)).join('')}</ul>`
      : '<p class="record-meta">아직 보낸 요청이 없어요.</p>') +
    '</section>'
  );
}
// The student page. available=false (switch off, or the server says so): the contacts and a
// plain line that in-app requests are not open yet; nothing can be sent or stored.
export function renderStudentHelp(s, { available = true } = {}) {
  const heading =
    '<div class="page-heading"><div><h1 id="help-title">도움 요청하기</h1>' +
    '<p class="muted">필요한 도움을 하나 골라 주세요. 내가 쓴 내용만 전달돼요.</p></div></div>';
  if (!available || s.unavailable)
    return (
      '<section class="panel help-page" id="help-request" aria-labelledby="help-title">' +
      heading +
      (s.result?.kind === 'failed'
        ? '<p class="access-note access-error" role="alert">방금 쓴 내용은 전달되지 않았어요.</p>'
        : '') +
      `<p class="access-note help-closed">${closedLine}</p>` +
      renderEmergencyContacts() +
      '</section>'
    );
  const type = s.draft.type;
  const existing = type
    ? s.requests.find(request => request.type === type && helpOpen(request.status))
    : null;
  return (
    '<section class="panel help-page" id="help-request" aria-labelledby="help-title">' +
    heading +
    typeChoices(s) +
    (type === 'urgent' ? renderEmergencyContacts() : '') +
    (type && s.loading && !s.loaded
      ? '<p class="record-meta" role="status">보낸 요청을 확인하고 있어요.</p>'
      : type && existing
        ? existingBox(existing)
        : type && (s.loaded || s.error)
          ? compose(s)
          : '') +
    resultBox(s) +
    sentList(s) +
    `<p class="help-timing">${timingLine}</p>` +
    '</section>' +
    renderHelpContacts({ compact: true })
  );
}

// ---- teacher ----
const roomName = room =>
  room ? [classGradeLabel(room.grade), room.name].filter(Boolean).join(' · ') : '';
const viaLabel = { homeroom: '담임으로 받음', counselor: '상담으로 받음' };
function staffChip(status) {
  return (
    `<span class="help-chip help-chip--${esc(status)}">` +
    `${esc(HELP_STAFF_STATUS[status] || '')}</span>`
  );
}
function staffConfirm(t, row) {
  const pending = t.pending;
  const closing = pending.status === 'closed';
  const busy = t.busyId === row.id;
  const off = busy ? ' disabled' : '';
  return (
    `<div class="help-confirm" id="help-confirm-${esc(row.id)}" tabindex="-1" role="group" ` +
    `aria-label="${esc(HELP_STAFF_ACTIONS[pending.status])} 확인">` +
    (closing
      ? '<p><strong>이 요청을 마무리할까요?</strong> 마무리하면 되돌릴 수 없어요. 학생에게는 ‘마무리됐어요’만 보여요.</p>'
      : '<p>' +
        '<strong>상담 선생님께 연결할까요?</strong> 상담 업무를 맡은 선생님들도 이 요청과 학생이 쓴 내용을 보게 돼요. 학생에게는 ‘상담 선생님께 연결했어요’가 보여요.</p>') +
    `<label class="field" for="help-staff-note-${esc(row.id)}">` +
    `<span>${closing ? '마무리 메모 (필수)' : '메모 (선택)'}</span>` +
    `<textarea id="help-staff-note-${esc(row.id)}" rows="3" maxlength="${HELP_STAFF_NOTE_MAX}" ` +
    `data-help-field="staff-note" data-id="${esc(row.id)}"${closing ? ' required' : ''}${off}>` +
    `${esc(pending.note)}</textarea></label>` +
    '<p class="record-meta">메모는 선생님 화면에만 보여요. 학생 이름 외의 개인 정보는 적지 말아 주세요.</p>' +
    (pending.error ? `<p class="error-message" role="alert">${esc(pending.error)}</p>` : '') +
    '<div class="help-row">' +
    `<button type="button" class="button primary small" data-help-action="status-confirm"${off}>` +
    `${busy ? '저장하는 중…' : esc(HELP_STAFF_ACTIONS[pending.status])}</button>` +
    `<button type="button" class="button ghost small" data-help-action="status-cancel"${off}>그만두기</button>` +
    '</div></div>'
  );
}
function staffCard(t, row) {
  const busy = t.busyId === row.id;
  const confirming = t.pending?.id === row.id;
  const notice = t.notice?.id === row.id ? t.notice : null;
  return (
    `<li class="help-card help-card--staff${row.status === 'open' ? ' is-new' : ''}` +
    `${helpOpen(row.status) ? '' : ' is-finished'}${row.type === 'urgent' ? ' is-urgent' : ''}" ` +
    `id="help-card-${esc(row.id)}" tabindex="-1" aria-labelledby="help-card-title-${esc(row.id)}">` +
    '<div class="help-card-head">' +
    staffChip(row.status) +
    (`<span class="help-type-chip help-type-chip--${esc(row.type)}">` +
      `${esc(HELP_TYPE_LABELS[row.type] || '')}</span>`) +
    (row.newNote ? '<span class="help-chip help-chip--note">학생이 말을 덧붙였어요</span>' : '') +
    '</div>' +
    (`<h3 id="help-card-title-${esc(row.id)}">` +
      `${esc(row.student?.name || '이름 미등록 학생')}`) +
    (row.student?.label ? ` <small>${esc(row.student.label)}</small>` : '') +
    '</h3>' +
    `<p class="record-meta">${time(row.createdAt)}` +
    (row.classroom ? ` · ${esc(roomName(row.classroom))}` : '') +
    ` · ${row.via.map(item => viaLabel[item]).join(', ')}</p>` +
    (row.type === 'urgent' && helpOpen(row.status)
      ? '<p class="help-urgent-line">학생이 ‘지금 도움이 필요해요’를 골랐어요. 학교의 긴급 대응 절차에 따라 직접 확인해 주세요.</p>'
      : '') +
    presetTags(row.presets) +
    (row.message
      ? `<p class="help-message-text">${esc(row.message)}</p>`
      : row.presets?.length
        ? ''
        : '<p class="record-meta">학생이 따로 쓴 말은 없어요.</p>') +
    (row.notes?.length
      ? '<h4 class="help-subtitle">학생이 덧붙인 말</h4>' + noteList(row.notes)
      : '') +
    (notice
      ? notice.ok
        ? `<p class="access-note" role="status">‘${esc(HELP_STAFF_STATUS[notice.status])}’(으)로 바꿨어요.</p>`
        : `<p class="access-note access-error" role="alert">${esc(notice.message)}</p>`
      : '') +
    (confirming ? staffConfirm(t, row) : '') +
    (row.next.length && !confirming
      ? '<div class="help-row help-actions" role="group" aria-label="상태 바꾸기">' +
        row.next
          .map(
            status =>
              `<button type="button" class="button ${status === row.next[0] ? 'primary' : 'secondary'} small" ` +
              `data-help-action="status" data-id="${esc(row.id)}" data-status="${status}"` +
              `${busy || t.busyId ? ' disabled' : ''}>${esc(HELP_STAFF_ACTIONS[status])}` +
              `<span class="sr-only"> · ${esc(row.student?.name || '')}</span></button>`,
          )
          .join('') +
        '</div>'
      : '') +
    (row.history.length || row.staffNotes.length
      ? '<details class="help-history"><summary>처리 기록과 메모</summary><ol>' +
        row.history
          .map(
            item =>
              `<li>${time(item.at)} · ${esc(item.by)} · ` +
              (`${esc(HELP_STAFF_STATUS[item.from] || '')} → <strong>` +
                `${esc(HELP_STAFF_STATUS[item.to] || '')}</strong></li>`),
          )
          .join('') +
        '</ol>' +
        (row.staffNotes.length
          ? '<ul class="help-staff-notes">' +
            row.staffNotes
              .map(
                note =>
                  `<li><p>${esc(note.text)}</p><span class="record-meta">${time(note.at)} · ` +
                  `${esc(note.by)} · ${esc(HELP_STAFF_STATUS[note.status] || '')}</span></li>`,
              )
              .join('') +
            '</ul>'
          : '') +
        '</details>'
      : '') +
    '</li>'
  );
}
export function renderHelpInbox(t, { heading = true } = {}) {
  const duties = t.duties;
  const dutyText = duties
    ? [
        ...(duties.homeroom || []).map(room => '담임 ' + roomName(room)),
        ...(duties.counselor ? ['상담'] : []),
      ].join(' · ')
    : '';
  const open = t.view === 'open';
  const counts = t.requests.filter(row => row.status === 'open').length;
  return (
    (heading
      ? '<div class="page-heading"><div><h1>도움 요청</h1>' +
        '<p class="muted">학생이 직접 보낸 요청이에요. 학생이 고르거나 쓴 내용만 보여요.</p></div></div>'
      : '<h2 class="help-inbox-title">도움 요청</h2>') +
    '<section class="panel help-inbox" id="help-inbox" aria-label="도움 요청 목록">' +
    '<p class="access-note help-inbox-note">앱 밖으로 알림을 보내지 않아요. 새 요청은 이 화면을 열거나 ' +
    '‘다시 불러오기’를 누를 때 보여요. 볼 때마다 관리 이력에 남아요(내용은 남기지 않아요).</p>' +
    '<div class="help-toolbar">' +
    '<div class="help-tabs" role="group" aria-label="보기">' +
    `<button type="button" class="button ${open ? 'primary' : 'secondary'} small" data-help-action="staff-view" ` +
    `data-view="open" aria-pressed="${open}"${t.loading ? ' disabled' : ''}>새 요청·진행 중</button>` +
    `<button type="button" class="button ${open ? 'secondary' : 'primary'} small" data-help-action="staff-view" ` +
    `data-view="done" aria-pressed="${!open}"${t.loading ? ' disabled' : ''}>마무리된 요청</button>` +
    '</div>' +
    `<button type="button" class="button ghost small" data-help-action="staff-reload"${t.loading ? ' disabled' : ''}>` +
    `${icon('refresh')}<span>다시 불러오기</span></button>` +
    '</div>' +
    (t.loadedAt
      ? `<p class="record-meta">마지막으로 불러온 때 ${time(t.loadedAt)}` +
        (dutyText ? ` · 받는 요청: ${esc(dutyText)}` : '') +
        '</p>'
      : '') +
    (t.error ? `<p class="access-note access-error" role="alert">${esc(t.error)}</p>` : '') +
    (t.loading ? '<p class="record-meta" role="status">요청을 불러오고 있어요.</p>' : '') +
    (t.loaded && duties && !duties.homeroom?.length && !duties.counselor
      ? '<p class="access-note">담임 학급이나 상담 업무가 없어서 받을 도움 요청이 없어요.</p>'
      : t.loaded && !t.requests.length
        ? `<div class="empty-state"><h3>${open ? '새 요청이 없어요' : '최근 두 달 동안 마무리된 요청이 없어요'}` +
          `</h3>` +
          '<p class="muted">요청이 없다고 학생이 괜찮다는 뜻은 아니에요.</p></div>'
        : '') +
    (open && counts ? `<p class="help-new-count" role="status">새 요청 ${counts}건</p>` : '') +
    (t.requests.length
      ? `<ul class="help-cards">${t.requests.map(row => staffCard(t, row)).join('')}` + `</ul>`
      : '') +
    '</section>'
  );
}
