// 내 학교 정보 (가입·승인 개편 v2 1단계). An approved student or teacher checks their school
// details once a school year: 정보가 맞아요 records the check, 고칠 게 있어요 sends a
// profile-update request (the administrator approves it; until then nothing changes), and 나중에
// 하기 hides the card for this tab only. While a correction waits, the server never asks again.
// Administrators are never asked.
import { escapeHtml as esc } from '../ui.js';
import { NO_TABLE_TEXT, profileSummary, renderFirstLogin } from './first-login.js';

export const blankSchoolInfo = () => ({
  loaded: false,
  busy: false,
  failed: false,
  schoolYear: null,
  // The school year the account's users document marks as confirmed: nothing is loaded at sign-in.
  markedYear: null,
  hasTable: true,
  confirmed: false,
  current: null,
  pending: null,
  dismissed: false,
  open: false,
  editing: false,
  error: '',
  message: '',
});
// idle · loading · failed · pending · confirmed · needs
export function schoolInfoStatus(info) {
  if (!info) return 'idle';
  if (!info.loaded) return info.busy ? 'loading' : info.failed ? 'failed' : 'idle';
  if (info.pending) return 'pending';
  return info.confirmed ? 'confirmed' : 'needs';
}
// The card shows when it was opened, while correcting, or when this year's check is still due
// and was not put off in this tab.
export const schoolInfoShown = info =>
  Boolean(info?.loaded) &&
  (info.open || info.editing || (schoolInfoStatus(info) === 'needs' && !info.dismissed));

function button(action, label, disabled, domId, style = 'secondary') {
  return (
    `<button type="button" id="${domId}" class="button ${style}" data-request-action="${action}"` +
    `${disabled ? ' disabled' : ''}>${esc(label)}</button>`
  );
}
function notes(info, place) {
  return (
    (info.error
      ? `<p class="access-note access-error" id="school-info-error" tabindex="-1" role="alert">` +
        `${esc(info.error)}</p>`
      : '') +
    (info.message
      ? `<p class="access-note" id="school-info-message" tabindex="-1" role="status" ` +
        `data-place="${place}">${esc(info.message)}</p>`
      : '')
  );
}

// What the server holds for this school year: the roster details (a teacher's is the name only)
// and the classes the account is assigned to now.
function currentText(state, ms) {
  const { profile, classes } = state.info.current;
  const teacher = state.role === 'teacher';
  const rooms = classes.map(room => room.name || room.section).filter(Boolean);
  return (
    (teacher ? profile.name : profileSummary('student-role', profile, ms)) +
    (rooms.length
      ? ' · ' + (teacher ? '담임 학급 ' : '지금 학급 ') + rooms.join(', ')
      : teacher
        ? ' · 비담임'
        : ' · 아직 배정된 학급 없음')
  );
}
function card(state, ms) {
  const info = state.info;
  const status = schoolInfoStatus(info);
  const kind = state.role === 'teacher' ? 'teacher-role' : 'student-role';
  const busy = state.busy || info.busy;
  const year = info.schoolYear;
  const title = status === 'needs' ? year + '학년도 학교 정보를 확인해 주세요' : '내 학교 정보';
  const pendingText = info.pending?.profile ? profileSummary(kind, info.pending.profile, ms) : '';
  return (
    `<section id="school-info" class="school-info" aria-labelledby="school-info-title" tabindex="-1">` +
    `<h3 id="school-info-title">${esc(title)}</h3>` +
    notes(info, 'card') +
    (info.current
      ? `<p class="school-info-current"><span>지금 저장된 정보</span> ` +
        `<strong>${esc(currentText(state, ms))}</strong></p>`
      : '<p class="record-meta">올해 저장된 학교 정보가 아직 없어요. ‘고칠 게 있어요’를 눌러 보내 주세요.</p>') +
    (info.hasTable ? '' : `<p class="access-note">${NO_TABLE_TEXT}</p>`) +
    (status === 'pending'
      ? '<p class="record-meta">고친 정보를 보냈어요. 관리자가 확인하기 전에는 지금 권한과 학급이 그대로예요.</p>' +
        (pendingText
          ? `<p class="school-info-current"><span>보낸 내용</span> <strong>${esc(pendingText)}</strong></p>`
          : '')
      : status === 'confirmed'
        ? `<p class="record-meta">${esc(year + '학년도 확인을 마쳤어요.')}</p>`
        : '<p class="record-meta">학년이 올라갔거나 바뀐 게 있으면 고쳐서 보내 주세요. ' +
          '관리자가 확인하기 전에는 지금 권한과 학급이 그대로예요.</p>') +
    (info.editing
      ? renderFirstLogin(state, ms, { mode: 'update' })
      : '<div class="class-editor-actions">' +
        (status === 'pending'
          ? button('info-cancel', '신청 취소', busy, 'school-info-cancel', 'danger') +
            button('info-close', '닫기', busy, 'school-info-close')
          : status === 'confirmed'
            ? button('info-edit', '고칠 게 있어요', busy, 'school-info-edit') +
              button('info-close', '닫기', busy, 'school-info-close')
            : button(
                'info-confirm',
                '정보가 맞아요',
                busy || !info.current,
                'school-info-confirm',
                'primary',
              ) +
              button('info-edit', '고칠 게 있어요', busy, 'school-info-edit') +
              button('info-later', '나중에 하기', busy, 'school-info-later')) +
        '</div>') +
    '</section>'
  );
}

function row(state) {
  const info = state.info;
  const status = schoolInfoStatus(info);
  const busy = state.busy || info.busy;
  const marked = status === 'idle' && Number.isInteger(info.markedYear);
  const text = {
    idle: marked ? info.markedYear + '학년도 확인함' : '아직 불러오지 않았어요',
    loading: '확인하고 있어요',
    failed: '불러오지 못했어요',
    pending: '고친 정보 승인 대기 중',
    confirmed: info.schoolYear + '학년도 확인함',
    needs: '아직 확인하지 않았어요',
  }[status];
  return (
    '<div class="school-info-row" id="school-info-row">' +
    `<span>내 학교 정보 · ${esc(text)}</span>` +
    (status === 'loading'
      ? ''
      : marked
        ? button('info-view', '내 학교 정보 보기', busy, 'school-info-open')
        : ['idle', 'failed'].includes(status)
          ? button(
              'info-retry',
              status === 'idle' ? '확인하기' : '다시 확인',
              busy,
              'school-info-retry',
            )
          : button('info-open', '내 학교 정보 보기', busy, 'school-info-open')) +
    '</div>' +
    notes(info, 'row')
  );
}

// The card (first, above the panel heading) or a one-line entry that opens it again.
export function renderSchoolInfo(state, ms = Date.now()) {
  if (!['student', 'teacher'].includes(state.role) || !state.info) return { top: '', entry: '' };
  return schoolInfoShown(state.info)
    ? { top: card(state, ms), entry: '' }
    : { top: '', entry: row(state) };
}
