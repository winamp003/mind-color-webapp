// Administrator pages: 교사 업무, 동의서, 관리 이력 (docs/ROLES_AND_FIRST_LOGIN_20261220.md).
// Every value from the server is escaped. No record content ever reaches these pages.
import { escapeHtml as esc } from '../ui.js';
import { classGradeLabel } from '../class-grades.js';
import { PAPER_ITEMS, PAPER_KEYS, kstDateKey } from '../school-roster.js';
import { PENDING_GROUP } from '../staff-admin.js';

const roomName = room =>
  room ? [classGradeLabel(room.grade), room.name || room.section].filter(Boolean).join(' · ') : '';
const nameOf = (classes, id) =>
  roomName((classes || []).find(room => room.id === id)) || '학급 정보 없음';
const period = value => (value ? value.startsOn + ' ~ ' + value.endsOn : '');
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
});
const when = value => (Number.isFinite(value) ? timestamp.format(value) : '');
const button = (action, label, { disabled, style = 'secondary', data = {}, id } = {}) =>
  `<button type="button" class="button ${style}" data-staff-action="${action}"` +
  `${id ? ` id="${esc(id)}"` : ''}` +
  Object.entries(data)
    .map(([key, value]) => ` data-${key}="${esc(value)}"`)
    .join('') +
  `${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
const notice = (error, message, id) =>
  (error
    ? `<p class="access-note access-error" id="${id}-error" tabindex="-1" role="alert">` +
      `${esc(error)}</p>`
    : '') +
  (message
    ? `<p class="access-note" id="${id}-message" tabindex="-1" role="status">` +
      `${esc(message)}</p>`
    : '');

function subjectText(subjects, classes) {
  return subjects?.length
    ? subjects
        .map(
          item =>
            item.subject + ' (' + item.classIds.map(id => nameOf(classes, id)).join(', ') + ')',
        )
        .join(' / ')
    : '없음';
}
function dutyTags(teacher, classes) {
  return (
    '<dl class="staff-duty-tags">' +
    (`<div><dt>담임</dt><dd>` +
      `${esc(
        teacher.homeroom?.length
          ? teacher.homeroom.map(id => nameOf(classes, id)).join(', ')
          : '없음',
      )}` +
      `</dd></div>`) +
    `<div><dt>교과</dt><dd>${esc(subjectText(teacher.subjects, classes))}</dd></div>` +
    `<div><dt>상담</dt><dd>${teacher.counselor ? '맡음' : '없음'}</dd></div>` +
    `<div><dt>임시 관리자</dt><dd>${esc(period(teacher.tempAdmin) || '없음')}</dd></div>` +
    '</dl>'
  );
}
function classOptions(classes, selected, empty) {
  return (
    `<option value="">${esc(empty)}</option>` +
    classes
      .map(
        room =>
          `<option value="${esc(room.id)}"${room.id === selected ? ' selected' : ''}>` +
          `${esc(roomName(room))}</option>`,
      )
      .join('')
  );
}
function editorFields(editor, classes, teachers) {
  const { kind, draft, busy } = editor;
  const off = busy ? ' disabled' : '';
  if (kind === 'homeroom')
    return (
      '<label class="field"><span>담임 학급</span>' +
      `<select id="staff-homeroom-class" data-staff-field="homeroom-class"${off}>` +
      classOptions(classes, draft.classId, '담임 학급 없음') +
      '</select></label>' +
      '<p class="record-meta">학급 메뉴의 담당 교사 배정과 같아요. 담임을 바꾸면 학생이 예전 담임에게 공유한 기록은 새 담임에게 자동으로 보이지 않아요.</p>'
    );
  if (kind === 'subjects')
    return (
      draft.subjects
        .map(
          (item, index) =>
            '<fieldset class="staff-subject">' +
            `<legend>과목 ${index + 1}</legend>` +
            (`<label class="field"><span>과목 이름</span>` +
              `<input id="staff-subject-name-${index}" `) +
            `type="text" maxlength="20" autocomplete="off" data-staff-field="subject-name" ` +
            (`data-index="${index}" value="${esc(item.subject)}" placeholder="예: 전기전자"${off}>` +
              `</label>`) +
            '<div class="request-chip-grid" role="group" aria-label="수업 학급">' +
            classes
              .map(
                room =>
                  `<label class="first-login-pill"><input type="checkbox" ` +
                  `id="staff-subject-class-${index}-${esc(room.id)}" data-staff-field="subject-class" ` +
                  `data-index="${index}" value="${esc(room.id)}"` +
                  `${item.classIds.includes(room.id) ? ' checked' : ''}${off}>` +
                  `<span>${esc(roomName(room))}</span></label>`,
              )
              .join('') +
            '</div>' +
            button('subject-remove', '이 과목 빼기', { disabled: busy, data: { index } }) +
            '</fieldset>',
        )
        .join('') +
      (draft.subjects.length < 5
        ? button('subject-add', '과목 추가', { disabled: busy, id: 'staff-subject-add' })
        : '') +
      '<p class="record-meta">교과 담임은 수업 학급에서 학생이 직접 고른 감정의 비율만 봐요. 글·사진·AI 대화는 볼 수 없어요. 모든 과목을 비우면 교과 업무가 없어져요.</p>'
    );
  if (kind === 'counselor')
    return (
      '<fieldset class="staff-radio"><legend>상담 업무</legend>' +
      [
        ['on', '맡겨요', draft.value],
        ['off', '맡기지 않아요', !draft.value],
      ]
        .map(
          ([value, label, checked]) =>
            `<label class="first-login-pill"><input type="radio" name="staff-counselor" ` +
            `id="staff-counselor-${value}" data-staff-field="counselor" value="${value}"` +
            `${checked ? ' checked' : ''}${off}><span>${label}</span></label>`,
        )
        .join('') +
      '</fieldset>' +
      '<p class="record-meta">지금은 업무 표시만 해요. 학생 도움 요청 전달은 따로 승인받은 뒤에 켜요.</p>'
    );
  const teacher = teachers.find(row => row.uid === editor.uid);
  return (
    (draft.remove
      ? '<p class="access-note">임시 관리자 지정을 해제해요.</p>'
      : '<div class="first-login-row">' +
        '<label class="field"><span>시작하는 날</span>' +
        `<input id="staff-temp-start" type="date" data-staff-field="temp-start" ` +
        `value="${esc(draft.startsOn)}" min="${kstDateKey()}"${off}></label>` +
        '<label class="field"><span>끝나는 날</span>' +
        `<input id="staff-temp-end" type="date" data-staff-field="temp-end" ` +
        `value="${esc(draft.endsOn)}" min="${kstDateKey()}"${off}></label>` +
        '</div>') +
    (teacher?.tempAdmin
      ? button('temp-remove', draft.remove ? '기간 바꾸기로 돌아가기' : '임시 관리자 해제', {
          disabled: busy,
          id: 'staff-temp-remove',
        })
      : '') +
    '<p class="record-meta">기간 동안 모든 학생의 기록(비공개 기록 포함)과 마음 돌아보기를 볼 수 있어요. 볼 때마다 관리 이력에 남아요.</p>'
  );
}
function previewSummary(preview, classes) {
  const { before, after } = preview;
  const lines = [];
  if (after.subjects)
    lines.push([
      '교과',
      subjectText(before.subjects, classes),
      subjectText(after.subjects, classes),
    ]);
  if ('counselor' in after)
    lines.push(['상담', before.counselor ? '맡음' : '없음', after.counselor ? '맡음' : '없음']);
  if ('tempAdmin' in after)
    lines.push([
      '임시 관리자',
      period(before.tempAdmin) || '없음',
      period(after.tempAdmin) || '없음',
    ]);
  if (after.membership)
    lines.push([
      '담임',
      before.homeroom?.length ? before.homeroom.map(id => nameOf(classes, id)).join(', ') : '없음',
      after.membership.mode === 'remove' ? '없음' : nameOf(classes, after.membership.classId),
    ]);
  return (
    '<div class="class-change-comparison" id="staff-preview" tabindex="-1">' +
    lines
      .map(
        ([label, from, to]) =>
          `<section><h4>${esc(label)} · 지금</h4><p>${esc(from)}</p></section>` +
          `<section><h4>${esc(label)} · 바꾼 뒤</h4><p>${esc(to)}</p></section>`,
      )
      .join('') +
    '</div>'
  );
}
const editorTitles = {
  homeroom: '담임 정하기',
  subjects: '교과 정하기',
  counselor: '상담 업무',
  'temp-admin': '임시 관리자 기간',
};
function editorPanel(state, teacher) {
  const editor = state.editor;
  const classes = state.teachers.classes;
  return (
    `<div class="staff-editor" id="staff-editor" aria-labelledby="staff-editor-title">` +
    (`<h4 id="staff-editor-title">` + `${esc(teacher.name)} · ${editorTitles[editor.kind]}</h4>`) +
    editorFields(editor, classes, state.teachers.rows) +
    (editor.error
      ? `<p class="form-error" id="staff-editor-error" tabindex="-1" role="alert">` +
        `${esc(editor.error)}</p>`
      : '') +
    (editor.preview ? previewSummary(editor.preview, classes) : '') +
    // 가입·승인 개편 v2 4단계: the teacher asked to change their 수업 학급 and waits for approval.
    (editor.preview?.openSubjectRequest === true
      ? '<p class="access-note request-warning" id="staff-open-subject-request">' +
        '이 교사의 교과 학급 변경 신청이 열려 있어요. 저장하면 그 신청은 승인할 때 다시 확인해야 해요.</p>'
      : '') +
    '<div class="class-editor-actions">' +
    (editor.preview
      ? button('apply', '바꾸기 확정', {
          disabled: editor.busy,
          style: 'primary',
          id: 'staff-apply',
        })
      : button('preview', '미리보기', {
          disabled: editor.busy,
          style: 'primary',
          id: 'staff-preview-button',
        })) +
    button('edit-cancel', '닫기', { disabled: editor.busy, data: { uid: teacher.uid } }) +
    '</div></div>'
  );
}
export function renderStaffDuties(state) {
  const { teachers, editor } = state;
  const needle = teachers.query.trim().normalize('NFC').toLocaleLowerCase('ko-KR');
  const rows = teachers.rows.filter(
    row =>
      !needle ||
      row.name.toLocaleLowerCase('ko-KR').includes(needle) ||
      row.email.toLocaleLowerCase('ko-KR').includes(needle),
  );
  const actions = teacher =>
    [
      ['homeroom', '담임'],
      ['subjects', '교과'],
      ['counselor', '상담'],
      ['temp-admin', '임시 관리자'],
    ]
      .map(([kind, label]) =>
        button('edit', label, {
          disabled: teachers.busy || editor?.busy,
          data: { uid: teacher.uid, kind },
          id: 'staff-edit-' + teacher.uid + '-' + kind,
        }),
      )
      .join('');
  return (
    '<section class="panel staff-page" id="staff-duties" aria-labelledby="staff-duties-title">' +
    '<div class="panel-heading"><h2 id="staff-duties-title">교사 업무 배정</h2>' +
    button('teachers-load', '새로고침', { disabled: teachers.busy, id: 'staff-teachers-load' }) +
    '</div>' +
    '<p class="muted">교사 역할은 그대로 두고 맡은 업무만 정해요. 업무마다 미리보기 뒤에 확정해요.</p>' +
    (teachers.loaded
      ? `<p class="record-meta">임시 관리자 ${esc(teachers.tempAdminCount)}/${esc(teachers.tempAdminMax)}명 (예정 포함)</p>`
      : '') +
    notice(teachers.error, state.message, 'staff') +
    (teachers.busy && !teachers.loaded
      ? '<p class="record-meta" role="status">교사 목록을 불러오고 있어요.</p>'
      : '') +
    (teachers.loaded
      ? '<label class="field staff-search"><span>교사 찾기</span>' +
        `<input id="staff-query" type="search" data-staff-field="query" value="${esc(teachers.query)}" ` +
        'placeholder="이름이나 이메일" autocomplete="off"></label>' +
        (rows.length
          ? '<ul class="staff-teacher-list">' +
            rows
              .map(
                teacher =>
                  `<li class="staff-teacher" data-uid="${esc(teacher.uid)}">` +
                  `<div class="staff-teacher-head"><strong>${esc(teacher.name)}</strong>` +
                  `<span class="record-meta">${esc(teacher.email)}</span></div>` +
                  dutyTags(teacher, teachers.classes) +
                  '<div class="staff-teacher-actions" role="group" aria-label="바꿀 업무">' +
                  actions(teacher) +
                  '</div>' +
                  (editor?.uid === teacher.uid ? editorPanel(state, teacher) : '') +
                  '</li>',
              )
              .join('') +
            '</ul>'
          : `<p class="record-meta">` +
            `${teachers.rows.length ? '찾는 교사가 없어요.' : '교사 계정이 아직 없어요.'}</p>`)
      : '') +
    '</section>'
  );
}

export function renderPaperConsents(state) {
  const consents = state.consents;
  const classes = state.classes || [];
  const busy = consents.busy;
  const today = kstDateKey();
  const rows = consents.rows;
  const changed = rows.filter(row => consents.touched?.includes(row.uid)).length;
  const status = row =>
    !row.consent
      ? '기록 없음'
      : row.consent.current
        ? row.consent.receivedOn + ' 받음'
        : '지난 학년도 기록';
  return (
    '<section class="panel staff-page" id="paper-consents" aria-labelledby="paper-consents-title">' +
    '<div class="panel-heading"><h2 id="paper-consents-title">종이 동의서 기록</h2>' +
    (consents.classId
      ? button('consent-load', '새로고침', { disabled: busy, id: 'paper-consent-load' })
      : '') +
    '</div>' +
    '<p class="muted">학생에게 받은 종이 동의서를 학급별로 표시해요. 이번 학년도(3월~다음 해 2월)에만 효력이 있고, 서버가 열람할 때마다 확인해요.</p>' +
    '<details class="paper-legend"><summary>동의 항목 설명</summary><dl>' +
    PAPER_ITEMS.map(
      ([, label, text]) => `<div><dt>${esc(label)}</dt><dd>${esc(text)}</dd></div>`,
    ).join('') +
    '</dl></details>' +
    '<div class="first-login-row">' +
    '<label class="field"><span>학급</span>' +
    `<select id="paper-consent-class" data-staff-field="consent-class"${busy ? ' disabled' : ''}>` +
    `<option value="">학급을 골라 주세요</option>` +
    `<option value="${PENDING_GROUP}"${consents.classId === PENDING_GROUP ? ' selected' : ''}>승인 대기 학생</option>` +
    classes
      .map(
        room =>
          `<option value="${esc(room.id)}"${room.id === consents.classId ? ' selected' : ''}>` +
          `${esc(roomName(room))}</option>`,
      )
      .join('') +
    '</select></label>' +
    '<label class="field"><span>동의서를 받은 날</span>' +
    `<input id="paper-consent-date" type="date" data-staff-field="consent-date" ` +
    (`value="${esc(consents.receivedOn || today)}" max="${today}"${busy ? ' disabled' : ''}>` +
      `</label>`) +
    '</div>' +
    notice(consents.error, consents.message, 'paper-consent') +
    (busy ? '<p class="record-meta" role="status">동의서 정보를 확인하고 있어요.</p>' : '') +
    (consents.loaded
      ? rows.length
        ? '<div class="paper-grid-wrap" role="region" aria-label="동의서 표" tabindex="0">' +
          '<table class="paper-grid"><thead><tr><th scope="col">학생</th>' +
          PAPER_ITEMS.map(
            ([key, label]) =>
              `<th scope="col"><span>${esc(label)}</span>` +
              button('consent-column', '모두', {
                disabled: busy,
                data: { item: key },
                id: 'paper-column-' + key,
              }) +
              '</th>',
          ).join('') +
          '<th scope="col">상태</th></tr></thead><tbody>' +
          rows
            .map(row => {
              const draft = consents.drafts[row.uid] || {};
              return (
                `<tr data-uid="${esc(row.uid)}"><th scope="row"><strong>${esc(row.name)}` +
                `</strong>` +
                `${row.label ? `<small>${esc(row.label)}</small>` : ''}` +
                button('consent-row', '모두', {
                  disabled: busy,
                  data: { uid: row.uid },
                  id: 'paper-row-' + row.uid,
                }) +
                '</th>' +
                PAPER_KEYS.map(
                  (key, index) =>
                    `<td><input type="checkbox" id="paper-${esc(row.uid)}-${key}" ` +
                    `data-staff-field="consent-item" data-uid="${esc(row.uid)}" data-item="${key}" ` +
                    `aria-label="${esc(row.name)} · ${esc(PAPER_ITEMS[index][1])}"` +
                    `${draft[key] ? ' checked' : ''}${busy ? ' disabled' : ''}></td>`,
                ).join('') +
                `<td class="record-meta">${esc(status(row))}</td></tr>`
              );
            })
            .join('') +
          '</tbody></table></div>' +
          '<div class="class-editor-actions">' +
          button('consent-save', changed ? '표시한 ' + changed + '명 저장' : '저장', {
            disabled: busy || !changed,
            style: 'primary',
            id: 'paper-consent-save',
          }) +
          '</div>' +
          '<p class="record-meta">체크하지 않은 항목은 동의하지 않은 것으로 저장돼요. 저장 내용은 관리 이력에 남아요.</p>'
        : '<p class="record-meta">이 학급에 표시할 학생이 없어요.</p>'
      : '') +
    '</section>'
  );
}

// The server groups runs of 우수작 선정 reads into one row before its 50-row limit
// (server/staff-history.mjs), so changes stay in sight under 전체.
const historyTypes = [
  ['all', '전체'],
  ['changes', '업무·동의서 변경'],
  ['access', '열람 기록'],
];
const clock = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Seoul',
});
const clockSeconds = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Seoul',
});
const hhmm = value => (Number.isFinite(value) ? clock.format(value) : '');
// "07:12–07:13", or "07:12" when the run fits in one minute.
const span = row =>
  hhmm(row.from) === hhmm(row.at) ? hhmm(row.at) : hhmm(row.from) + '–' + hhmm(row.at);
function groupText(row) {
  const entries = row.entries?.length || 0;
  const students = '학생 ' + (Number(row.count) || 0) + '명';
  if (row.action === 'excellence-overview')
    return ['우수작 선정 · 숫자 순위', (row.classes || 0) + '개 학급', students, span(row)].join(
      ' · ',
    );
  if (row.action === 'excellence-recommend')
    return ['우수작 선정 · AI 추천', '묶음 ' + entries + '개', students, span(row)].join(' · ');
  return [accessLabels[row.action] || '열람', entries + '번', span(row)].join(' · ');
}
// The individual entries of a grouped row, behind a native expand control.
const groupEntries = row =>
  '<details class="staff-history-group"><summary>' +
  `하나씩 보기 (${row.entries.length}건)</summary><ol>` +
  row.entries
    .map(
      entry =>
        `<li><time>${esc(Number.isFinite(entry.at) ? clockSeconds.format(entry.at) : '')}</time> ` +
        esc(
          [entry.className, '학생 ' + (Number(entry.count) || 0) + '명']
            .filter(Boolean)
            .join(' · '),
        ) +
        '</li>',
    )
    .join('') +
  '</ol></details>';
const dutyLabels = {
  homeroom: '담임',
  subjects: '교과',
  counselor: '상담',
  'temp-admin': '임시 관리자',
};
const accessLabels = {
  'homeroom-class': '담임 · 우리 반 목록',
  'homeroom-student': '담임 · 학생 기록',
  'subject-mood': '교과 · 수업 분위기',
  'temp-admin-class': '임시 관리자 · 학급 목록',
  'temp-admin-student': '임시 관리자 · 학생 기록',
  // 우리 반 한눈에 and 담임 소통 (no text, sticker or record content is logged).
  'homeroom-summary': '담임 · 우리 반 한눈에',
  'homeroom-comment': '담임 · 소통 남기기',
  // Stage 8: help request list and status changes (no student and no content are logged).
  'help-inbox': '도움 요청 · 목록',
  'help-update': '도움 요청 · 상태 변경',
  // 추가 기능 3 우수작 선정: how many students were counted or sent (pseudonymous) to the AI.
  'excellence-overview': '임시 관리자 · 우수작 숫자 순위',
  'excellence-recommend': '임시 관리자 · 우수작 AI 추천',
};
const kindLabels = { 'student-role': '학생 이용 신청', 'teacher-role': '교사 역할 신청' };
// Where a hidden comment was (user decision C1). The hidden text itself is never shown here.
const hiddenKinds = {
  record: '우리 반 기록',
  shared: '공유한 기록',
  submission: '수행평가 제출물',
};
// A one-line description of a change or an access. Never record content (the server keeps none).
function historyText(row) {
  const summary = row.summary || {};
  if (row.type === 'access-group') return groupText(row);
  if (row.type === 'access')
    return [accessLabels[row.action] || '열람', row.className, (Number(row.count) || 0) + '건']
      .filter(Boolean)
      .join(' · ');
  if (row.type === 'consent') {
    const items = PAPER_ITEMS.filter(([key]) => summary.items?.[key]).map(([, label]) => label);
    return (
      '동의서 ' +
      (summary.receivedOn || '') +
      ' · ' +
      (items.length ? items.join(', ') : '동의 없음')
    );
  }
  if (row.type === 'approval') {
    const steps = Object.entries(summary.followUps || {}).map(
      ([key, value]) =>
        ({ roster: '이름 저장', classroom: '학급 배정', subjects: '수업 학급' })[key] +
        (value === 'done' ? ' 완료' : ' 실패'),
    );
    return (
      (kindLabels[summary.kind] || '신청') +
      (summary.reapply ? ' 다시 승인' : ' 승인') +
      (steps.length ? ' · ' + steps.join(', ') : '')
    );
  }
  // 승인 취소 (가입·승인 개편 v2, 3C): counts only, never names or classes.
  if (row.type === 'approval-cancel') {
    const closes = summary.closes || {};
    const closed = [
      closes.shares ? '공유 ' + closes.shares + '건' : '',
      closes.submissions ? '제출 ' + closes.submissions + '건' : '',
    ].filter(Boolean);
    return (
      (summary.role === 'teacher' ? '교사' : '학생') +
      ' 승인 취소' +
      (Number(summary.classes) ? ' · 학급 ' + Number(summary.classes) + '개 해제' : '') +
      (closed.length ? ' · ' + closed.join(', ') + ' 닫음' : '') +
      (closes.auto ? ' · 자동 공유 끔' : '')
    );
  }
  if (row.type === 'roster') {
    const sets = Array.isArray(summary.sets) ? summary.sets : [];
    const grades = sets
      .map(set => (Number.isInteger(set.grade) ? set.grade + '학년' : ''))
      .filter(Boolean)
      .join(', ');
    if (summary.kind === 'delete')
      return (
        '학생 명렬 지우기' +
        (Number.isInteger(summary.schoolYear) ? ' · ' + summary.schoolYear + '학년도' : '')
      );
    const count = key => sets.reduce((sum, set) => sum + (Number(set[key]) || 0), 0);
    return (
      '학생 명렬 저장' +
      (grades ? ' · ' + grades : '') +
      ' · 추가 ' +
      count('added') +
      ', 수정 ' +
      count('changed') +
      ', 빠짐 ' +
      count('removed')
    );
  }
  if (row.type === 'comment-hide')
    return '학생 소통 가리기 · ' + (hiddenKinds[summary.kind] || '소통');
  if (row.type === 'excellence')
    return (
      '우수작 선정 · ' +
      (summary.kind === 'class' ? '학급 ' : '학생 ') +
      (summary.selected ? '넣기' : '빼기')
    );
  if (row.type === 'duty') {
    const after = summary.after || {};
    const label = dutyLabels[summary.kind] || '업무';
    // 가입·승인 개편 v2 4단계: an approved 교과 학급 변경 says only how many classes changed.
    if (summary.kind === 'subjects' && summary.source === 'request') {
      const counts = [
        Number(summary.added) > 0 ? '더함 ' + Number(summary.added) + '개' : '',
        Number(summary.removed) > 0 ? '뺌 ' + Number(summary.removed) + '개' : '',
      ].filter(Boolean);
      return ['교과 학급 변경 승인', ...counts].join(' · ');
    }
    if (summary.source === 'approval')
      return '교과 ' + (summary.subject || '') + ' · 승인과 함께 등록';
    if (summary.kind === 'clear') return '교사 업무 모두 해제 · 승인 취소';
    if ('counselor' in after) return label + ' · ' + (after.counselor ? '맡김' : '해제');
    if ('tempAdmin' in after) return label + ' · ' + (period(after.tempAdmin) || '해제');
    if (after.subjects)
      return label + ' · ' + (after.subjects.map(item => item.subject).join(', ') || '모두 해제');
    if (after.membership)
      return (
        label +
        ' · ' +
        ({ assign: '배정', move: '변경', remove: '해제' }[after.membership.mode] || '변경')
      );
    return label + ' 변경';
  }
  return '변경';
}
export function renderStaffHistory(state) {
  const history = state.history;
  return (
    '<section class="panel staff-page" id="staff-history" aria-labelledby="staff-history-title">' +
    '<div class="panel-heading"><h2 id="staff-history-title">관리 이력</h2>' +
    button('history-load', '새로고침', { disabled: history.busy, id: 'staff-history-load' }) +
    '</div>' +
    '<p class="muted">누가 언제 무엇을 바꾸거나 열람했는지만 보여 줘요. 학생 기록 내용은 남기지 않아요. 최근 50줄까지 보여요. ' +
    '우수작 선정처럼 한 번에 여러 번 열람한 기록은 한 줄로 묶고, 펼쳐서 하나씩 볼 수 있어요.</p>' +
    '<label class="field staff-search"><span>보기</span>' +
    `<select id="staff-history-type" data-staff-field="history-type"${history.busy ? ' disabled' : ''}>` +
    historyTypes
      .map(
        ([value, label]) =>
          `<option value="${value}"${history.type === value ? ' selected' : ''}>${label}` +
          `</option>`,
      )
      .join('') +
    '</select></label>' +
    notice(history.error, '', 'staff-history') +
    (history.busy ? '<p class="record-meta" role="status">이력을 불러오고 있어요.</p>' : '') +
    (history.loaded
      ? history.rows.length
        ? '<ol class="staff-history-list">' +
          history.rows
            .map(
              row =>
                `<li><time>${esc(when(row.at))}</time>` +
                `<p><strong>${esc(row.actorName || '알 수 없음')}</strong>` +
                `${row.targetName ? ' → ' + esc(row.targetName) : ''}</p>` +
                `<p class="record-meta">${esc(historyText(row))}</p>` +
                (row.type === 'access-group' && row.entries?.length ? groupEntries(row) : '') +
                '</li>',
            )
            .join('') +
          '</ol>'
        : '<p class="record-meta">아직 이력이 없어요.</p>'
      : '') +
    '</section>'
  );
}
