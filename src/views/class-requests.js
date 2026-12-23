import { escapeHtml as esc } from '../ui.js';
import { HIGH_SCHOOL_GRADES, OTHER_GRADES, classGradeLabel } from '../class-grades.js';
import {
  PAPER_ITEMS,
  SCHOOL_GRADES,
  entryYearRange,
  profileKind,
  schoolYearOf,
  studentClassLabel,
  teacherSubjects,
} from '../school-roster.js';
import { schoolClassByCode, schoolClassesFor } from '../school-classes.js';
import {
  classChoices,
  classNeedsConfirm,
  choiceProblem,
  profileRoleOf,
  requestPlacement,
  rosterNeedsCheck,
} from '../class-requests.js';
import { profileSummary, renderFirstLogin, slotText, studentChoiceLabel } from './first-login.js';
import { renderSchoolInfo } from './school-info.js';

const kinds = {
  'student-role': '학생 이용 신청',
  'teacher-role': '교사 역할 신청',
  'student-assign': '학급 배정 요청',
  'student-move': '학급 변경 요청',
  'teacher-assign': '담당 학급 배정 요청',
  'teacher-move': '담당 학급 변경 요청',
  'profile-update': '학교 정보 변경 요청',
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
  ['학교 정보 변경 요청', ['profile-update']],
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
// In a class picker the class name comes first: a narrow select cuts the end of its text.
const pickerLabel = (item, recommended) =>
  [
    (item.name || item.section) + (recommended ? ' (추천)' : ''),
    item.year && item.year + '학년도',
    classGradeLabel(item.grade),
  ]
    .filter(Boolean)
    .join(' · ');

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

// A 학교 정보 변경 요청: what the roster holds now and what was sent. Only the roster changes
// (name, and for a student the 학번 of the same class); classes and duties keep their own pages.
const notAppliedLabels = {
  class: '학급 배정',
  classroom: '학급',
  homeroom: '담임 학급',
  subjects: '수업 과목·학급',
};
const notAppliedText = list =>
  [...new Set(list.map(key => notAppliedLabels[key] || '그 밖의 정보'))].join(', ');
const changeLabels = {
  name: '이름',
  studentNumber: '학번',
  grade: '학년',
  section: '학과·반',
  number: '출석번호',
  entryYear: '입학년도',
};
function changeValue(field, value, grade, year) {
  if (value === null || value === undefined || value === '') return '없음';
  if (field === 'grade') return value + '학년';
  if (field === 'section')
    return schoolClassByCode(year, Number(grade), Number(value))?.label || value + '반';
  if (field === 'number') return value + '번';
  if (field === 'entryYear') return value + '년';
  return String(value);
}
function changeList(item, plan, ms) {
  const changes = Array.isArray(plan?.changes) ? plan.changes : null;
  if (!changes) return '';
  if (!changes.length)
    return '<p class="record-meta">저장된 정보와 같아요. 승인해도 바뀌는 것이 없어요.</p>';
  const year = plan.profile?.schoolYear || schoolYearOf(ms);
  return (
    '<ul class="request-changes">' +
    changes
      .map(
        change =>
          `<li><span>${esc(changeLabels[change.field] || change.field)}</span> ` +
          `${esc(changeValue(change.field, change.before, item.before?.grade, year))} → ` +
          `<strong>${esc(changeValue(change.field, change.after, plan.profile?.grade, year))}</strong></li>`,
      )
      .join('') +
    '</ul>'
  );
}
function profileCompare(item, preview, admin, ms) {
  const kind = profileKind(item.profile);
  // The applicant sees what they sent; the stored details are on their 내 학교 정보 card.
  if (!admin)
    return (
      `<p class="request-profile">보낸 내용 · ` +
      `<strong>${esc(profileSummary(kind, item.profile, ms))}</strong></p>`
    );
  const student = profileRoleOf(item) === 'student';
  const plan = preview?.plan;
  const notApplied = Array.isArray(plan?.notApplied) ? plan.notApplied : [];
  return (
    '<div class="class-change-comparison">' +
    (`<section><h4>지금 정보</h4><p>` +
      `${esc(item.before ? profileSummary(kind, item.before, ms) : '저장된 정보 없음')}</p></section>`) +
    `<section><h4>고친 정보</h4><p>${esc(profileSummary(kind, plan?.profile || item.profile, ms))}</p></section>` +
    '</div>' +
    (plan
      ? `<p class="record-meta">함께 처리돼요 · ${student ? '이름·학번 저장' : '이름 저장'}</p>` +
        changeList(item, plan, ms)
      : '') +
    (notApplied.length
      ? `<p class="record-meta request-warning">이번 승인으로 바뀌지 않아요 · ` +
        `${esc(notAppliedText(notApplied))}. ` +
        `${student ? '학급 배정과 반 이동은 학급 메뉴에서 해요.' : '담임·수업 학급은 학급 메뉴와 교사 업무 메뉴에서 바꿔요.'}</p>`
      : '')
  );
}

function compare(item, preview, admin, ms) {
  if (item.kind === 'profile-update') return profileCompare(item, preview, admin, ms);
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
    planSummary(plan, ms)
  );
}

const placementNotes = {
  matched: '학번의 학년·학과·반과 맞는 올해 학급을 골라 두었어요.',
  ambiguous: '같은 학년·학과·반 학급이 여러 개예요. 하나를 골라 연결해 주세요.',
  confirm: '학년도가 적히지 않은 학급만 맞아요. 맞는 학급이면 골라서 연결해 주세요.',
  missing: '맞는 학급이 아직 없어요. 학급 메뉴의 학급 확인에서 먼저 만들어 주세요.',
  'no-table': '이번 학년도 학급표가 없어 학급을 맞출 수 없어요.',
};
const warnings = {
  'school-year': '지난 학년도에 보낸 신청이에요. 올해 학년·학과·반이 맞는지 확인해 주세요.',
  'entry-year': '입학년도와 학년이 맞지 않아요. 유급·전학이면 그대로 승인해도 돼요.',
};
const takenNote =
  '이 학급에는 이미 담임 선생님이 있어요. 승인해도 지금 담임은 바뀌지 않고 담임이 두 명이 돼요. 정리가 필요하면 학급 메뉴에서 직접 바꿔 주세요.';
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
function editSelect(item, field, label, value, options, placeholder, locked) {
  const id = esc(item.id);
  return (
    `<label class="field"><span>${label}</span>` +
    `<select id="request-edit-${field}-${id}" data-request-field="edit-${field}" data-id="${id}"` +
    `${locked ? ' disabled' : ''}>` +
    (placeholder ? `<option value="">${placeholder}</option>` : '') +
    options
      .map(
        ([option, title]) =>
          `<option value="${esc(option)}"${String(option) === String(value) ? ' selected' : ''}>` +
          `${esc(title)}</option>`,
      )
      .join('') +
    '</select></label>'
  );
}
// The entry year the server will store: derived from 학년 unless the administrator changed it.
function shownEntryYear(choice, ms) {
  if (choice.entryYearTouched) return choice.entryYear;
  const grade = Number(choice.grade);
  return SCHOOL_GRADES.includes(grade) ? String(schoolYearOf(ms) - grade + 1) : choice.entryYear;
}
function studentEdit(item, choice, locked, ms) {
  const id = esc(item.id);
  const { min, max } = entryYearRange(ms);
  const years = [];
  for (let year = max; year >= min; year--) years.push([year, year + '년']);
  const classes = schoolClassesFor(schoolYearOf(ms), Number(choice.grade)) || [];
  return (
    editSelect(
      item,
      'grade',
      '학년',
      choice.grade,
      SCHOOL_GRADES.map(value => [value, value + '학년']),
      '학년',
      locked,
    ) +
    editSelect(
      item,
      'section',
      '학과·반',
      choice.section,
      classes.map(entry => [entry.code, entry.label]),
      '학과·반',
      locked,
    ) +
    (`<label class="field"><span>출석번호</span>` + `<input id="request-edit-number-${id}" `) +
    `type="text" inputmode="numeric" maxlength="2" autocomplete="off" ` +
    `data-request-field="edit-number" data-id="${id}" value="${esc(choice.number)}"` +
    `${locked ? ' disabled' : ''}></label>` +
    editSelect(
      item,
      'entryYear',
      '입학년도 · 유급·전학일 때만 고쳐요',
      shownEntryYear(choice, ms),
      years,
      '',
      locked,
    )
  );
}
function profileEdit(state, item, choice, ms) {
  const id = esc(item.id);
  const locked = state.busy || Boolean(state.bulk);
  return (
    `<div class="request-edit" id="request-edit-fields-${id}">` +
    (`<label class="field"><span>이름</span>` +
      `<input id="request-edit-name-${id}" type="text" `) +
    `maxlength="60" autocomplete="off" data-request-field="edit-name" data-id="${id}" ` +
    `value="${esc(choice.name)}"${locked ? ' disabled' : ''}></label>` +
    (profileRoleOf(item) === 'student' ? studentEdit(item, choice, locked, ms) : '') +
    (item.kind === 'profile-update'
      ? '<p class="record-meta">고친 내용은 미리보기와 승인에 함께 쓰여요.</p></div>'
      : '<p class="record-meta">고친 내용은 미리보기와 승인에 함께 쓰여요. ' +
        '고치면 학급 연결 확인과 한꺼번에 승인 선택을 다시 해야 해요.</p></div>')
  );
}
// The class of a student, or a teacher's homeroom class: only classes that fit the slot.
function classPicker(state, item, choice, locked, ms) {
  const id = esc(item.id);
  const teacher = item.kind === 'teacher-role';
  if (teacher && !item.profile.homeroom)
    return '<p class="record-meta">비담임교사로 신청했어요.</p>';
  const classes = state.classes || [];
  const slot = teacher
    ? item.profile.homeroom
    : { grade: Number(choice.grade), section: Number(choice.section) };
  const placement = requestPlacement(item, choice, classes, ms);
  const options = classChoices(classes, slot, ms);
  const needsConfirm = classNeedsConfirm(classes, slot, choice.classId, ms);
  const taken =
    teacher &&
    item.suggestion?.homeroomTaken === true &&
    choice.classId &&
    choice.classId === item.suggestion.classId;
  return (
    `<label class="field"><span>${teacher ? '담임 학급' : '배정할 학급'}</span>` +
    `<select id="request-class-${id}" data-request-field="choice-class" data-id="${id}"` +
    `${locked ? ' disabled' : ''}>` +
    `<option value="">` +
    `${options.length ? (teacher ? '담임 학급을 골라 주세요' : '학급을 골라 주세요') : '맞는 학급이 없어요'}` +
    '</option>' +
    options
      .map(
        room =>
          `<option value="${esc(room.id)}"${room.id === choice.classId ? ' selected' : ''}>` +
          `${esc(pickerLabel(room, placement.status === 'matched' && room.id === placement.classId))}` +
          '</option>',
      )
      .join('') +
    '</select></label>' +
    `<p class="record-meta">${esc(placementNotes[placement.status] || '')}</p>` +
    (needsConfirm
      ? `<label class="first-login-check request-confirm">` +
        `<input type="checkbox" id="request-confirm-${id}" data-request-field="choice-confirm" ` +
        `data-id="${id}"${choice.classConfirmed ? ' checked' : ''}${locked ? ' disabled' : ''}>` +
        '<span>이 학급으로 연결할게요</span></label>'
      : '') +
    (taken ? `<p class="access-note request-warning">${takenNote}</p>` : '')
  );
}
// Each subject with its own classes. A subject left without classes is not registered.
function subjectPicker(state, item, choice, locked, ms) {
  const id = esc(item.id);
  const classes = state.classes || [];
  const year = item.profile.schoolYear || schoolYearOf(ms);
  const subjects = teacherSubjects(item.profile);
  if (!subjects.length) return '<p class="record-meta">수업 학급이 없다고 적었어요.</p>';
  return (
    subjects
      .map((subject, index) => {
        const rooms = [
          ...new Map(
            subject.classes
              .flatMap(slot => classChoices(classes, slot, ms))
              .map(room => [room.id, room]),
          ).values(),
        ];
        const picked = choice.subjects?.[index]?.classIds || [];
        const missing = subject.classes.filter(
          slot => !classChoices(classes, slot, ms).length,
        ).length;
        return (
          `<fieldset class="request-subject-classes"><legend>` +
          `${esc(subject.name)} 수업 학급</legend>` +
          (`<p class="record-meta">신청한 학급 · ` +
            `${esc(subject.classes.map(slot => slotText(slot, year)).join(', '))}</p>`) +
          (rooms.length
            ? '<div class="request-chip-grid">' +
              rooms
                .map(
                  room =>
                    `<label class="first-login-pill"><input type="checkbox" ` +
                    `id="request-subject-${id}-${index}-${esc(room.id)}" ` +
                    `data-request-field="choice-subject" data-id="${id}" data-index="${index}" ` +
                    `value="${esc(room.id)}"${picked.includes(room.id) ? ' checked' : ''}` +
                    `${locked ? ' disabled' : ''}><span>${esc(className(room))}</span></label>`,
                )
                .join('') +
              '</div>'
            : '') +
          (missing
            ? `<p class="record-meta">신청한 학급 중 ${missing}개는 맞는 학급이 없어요.</p>`
            : '') +
          '</fieldset>'
        );
      })
      .join('') +
    '<p class="record-meta">수업 학급은 학생이 고른 감정 비율만 보는 권한이에요. ' +
    '기록 원문은 볼 수 없어요. 학급을 고르지 않은 과목은 등록하지 않아요.</p>'
  );
}
// The roster match of a student signup (가입·승인 개편 v2, 2단계), for the administrator only.
const rosterLabels = {
  match: '일치',
  number: '번호 다름',
  'other-class': '다른 반에 있음',
  similar: '비슷한 이름',
  'not-found': '명단에 없음',
  left: '떠난 학생',
  check: '확인 필요',
  'no-roster': '명렬 없음',
  taken: '이미 다른 계정이 사용 중',
};
const rosterEntryStatus = { enrolled: '재학', left: '떠남', check: '확인 필요' };
const submitNotes = {
  'as-is': '학생이 명단 확인 안내를 보고 그대로 신청했어요.',
  limit: '대조 횟수를 넘겨 결과 없이 신청됐어요.',
  'no-roster': '신청할 때 이 학년 명렬이 없었어요.',
};
export const rosterLabel = status => rosterLabels[status] || '';
function candidateText(entry, ms) {
  const grade = Number(String(entry.studentNumber || '')[0]);
  return [
    entry.studentNumber,
    studentClassLabel({ grade, section: entry.code, number: entry.number }, ms),
    (entry.names || []).join(' / '),
    rosterEntryStatus[entry.status] || '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function rosterBlock(item, choice, locked, ms) {
  if (!choice || !('rosterMatch' in choice)) return '';
  const id = esc(item.id);
  const match = choice.rosterMatch;
  const note = submitNotes[item.submitCheck];
  if (!match)
    return choice.rosterEdited
      ? `<p class="record-meta request-roster" id="request-roster-status-${id}" tabindex="-1">` +
          '명렬 확인 · 고친 내용은 미리보기에서 명렬과 다시 맞춰 봐요.</p>'
      : '';
  const taken = match.status === 'taken';
  const check = rosterNeedsCheck(match) && !taken;
  return (
    `<div class="request-roster-box" data-roster="${esc(match.status)}">` +
    `<p class="request-roster" id="request-roster-status-${id}" tabindex="-1">` +
    `명렬 확인 · <strong>${esc(rosterLabel(match.status))}</strong>` +
    `${match.ambiguous ? ' · 같은 이름이나 같은 학번이 더 있어요' : ''}</p>` +
    (match.candidates?.length
      ? '<ul class="request-roster-list">' +
        match.candidates.map(entry => `<li>명렬 · ${esc(candidateText(entry, ms))}</li>`).join('') +
        '</ul>'
      : '') +
    (note ? `<p class="record-meta">${note}</p>` : '') +
    (taken
      ? '<p class="access-note request-warning">이 학번은 이미 다른 계정이 쓰고 있어 승인할 수 없어요. ' +
        '먼저 계정을 정리해야 해요.</p>'
      : '') +
    (check
      ? `<label class="first-login-check request-confirm">` +
        `<input type="checkbox" id="request-roster-${id}" data-request-field="choice-roster" ` +
        `data-id="${id}"${choice.rosterConfirmed ? ' checked' : ''}${locked ? ' disabled' : ''}>` +
        '<span>명렬과 다른 점을 확인했어요</span></label>'
      : '') +
    '</div>'
  );
}
// The administrator's choices for a self-reported signup: class, subject classes, corrections.
function profileChoices(state, item, ms) {
  const choice = state.choices?.[item.id];
  if (!choice) return '';
  const id = esc(item.id);
  const locked = state.busy || Boolean(state.bulk);
  const student = profileRoleOf(item) === 'student';
  const update = item.kind === 'profile-update';
  const warning = warnings[item.suggestion?.warning];
  return (
    '<div class="request-choice">' +
    (student
      ? `<p class="request-number" id="request-label-${id}">` +
        `${esc(studentChoiceLabel(choice, ms))}</p>` +
        (`<p class="record-meta">입학년도 ${esc(shownEntryYear(choice))}` +
          `${choice.entryYearTouched ? ' · 관리자가 고침' : ''}</p>`)
      : '') +
    // A 학교 정보 변경 요청 changes the roster only: no class, subject or paper choice.
    (update ? '' : classPicker(state, item, choice, locked, ms)) +
    (student && !update ? rosterBlock(item, choice, locked, ms) : '') +
    (warning ? `<p class="record-meta request-warning">${warning}</p>` : '') +
    (update
      ? ''
      : student
        ? `<p class="record-meta request-paper">${esc(paperNote(item.paperConsent))}</p>`
        : subjectPicker(state, item, choice, locked, ms)) +
    `<button type="button" class="button ghost small" id="request-edit-${id}" ` +
    `data-request-action="edit" data-id="${id}" aria-expanded="${choice.editing}"` +
    (`${locked ? ' disabled' : ''}>${choice.editing ? '고치기 닫기' : '입력 내용 고치기'}` +
      `</button>`) +
    (choice.editing ? profileEdit(state, item, choice, ms) : '') +
    '</div>'
  );
}
function planSummary(plan, ms) {
  if (!plan) return '';
  const teacher = plan.role === 'teacher';
  const steps = [];
  if (plan.profile) steps.push(teacher ? '이름 저장' : '이름·학번 저장');
  steps.push(
    plan.classroom
      ? (teacher ? '담임 학급 ' : '학급 배정 ') + className(plan.classroom)
      : teacher
        ? '담임 학급 없음'
        : '학급 배정 없음',
  );
  // One entry per subject; a plan of an older server held one subject.
  const subjects = Array.isArray(plan.subjects)
    ? plan.subjects
    : plan.subjects
      ? [{ name: plan.subjects.subject, classes: plan.subjects.classes }]
      : [];
  for (const subject of subjects)
    steps.push(
      '수업 학급 ' + subject.name + ' · ' + (subject.classes || []).map(className).join(', '),
    );
  const profile = plan.profile;
  return (
    (!teacher && profile?.studentNumber
      ? `<p class="request-number">학번 ${esc(profile.studentNumber)} · ` +
        `${esc(slotText(profile, profile.schoolYear || schoolYearOf(ms)))}</p>`
      : '') +
    `<p class="record-meta">함께 처리돼요 · ${esc(steps.join(' / '))}</p>` +
    (plan.connection === 'confirmed'
      ? '<p class="record-meta">관리자가 확인한 학급으로 연결해요.</p>'
      : '') +
    (plan.roster
      ? `<p class="record-meta request-roster">명렬 확인 · ${esc(rosterLabel(plan.roster.status))}` +
        `${plan.roster.confirmed ? ' · 관리자가 확인했어요' : ''}</p>`
      : '') +
    (teacher && plan.homeroomTaken ? `<p class="access-note request-warning">${takenNote}</p>` : '')
  );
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
    (item.profile ? 'placeholder="비워 두면 ‘입력한 학교 정보 확인’으로 보내요" ' : 'required ') +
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

function requestCard(state, original, ms) {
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
  const reviewable =
    admin && status === 'pending' && kind === 'student-role' && state.choices?.[id] && !preview;
  const problem = reviewable ? choiceProblem(item, state.choices[id], state.classes, ms) : null;
  return (
    `<article data-request-id="${esc(id)}" data-kind="${esc(kind)}" data-status="${esc(status)}"` +
    `${preview ? ' id="class-request-preview" tabindex="-1"' : ''}>` +
    (reviewable
      ? problem
        ? `<p class="request-select request-select-blocked">` +
          `${
            problem.field === 'edit'
              ? '입력 내용 확인 필요'
              : problem.field === 'roster'
                ? '명렬 확인 필요'
                : '학급 확인 필요'
          } · ` +
          '한 명씩 확인하고 승인해 주세요</p>'
        : `<label class="request-select">` +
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
    (item.profile && kind !== 'profile-update'
      ? `<p class="request-profile">${admin ? '' : '보낸 내용 · '}<strong>` +
        `${esc(profileSummary(kind, item.profile, ms))}</strong></p>`
      : '') +
    compare(item, preview ? state.preview : null, admin, ms) +
    (admin && status === 'pending' && !preview && item.profile
      ? profileChoices(state, item, ms)
      : '') +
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

function bulkTools(state, items, ms) {
  const rows = items.filter(
    item => item.kind === 'student-role' && item.status === 'pending' && state.choices?.[item.id],
  );
  if (!rows.length) return '';
  const ready = rows.filter(row => !choiceProblem(row, state.choices[row.id], state.classes, ms));
  const rosterHeld = rows.some(
    row => choiceProblem(row, state.choices[row.id], state.classes, ms)?.field === 'roster',
  );
  const selected = (state.selected || []).filter(id => ready.some(row => row.id === id));
  const all = ready.length > 0 && selected.length >= Math.min(ready.length, 25);
  const bulk = state.bulk;
  const busy = state.busy;
  const nameOf = id => {
    const row = rows.find(item => item.id === id);
    const choice = state.choices[id];
    return (
      (choice?.name || row?.profile?.name || '') +
      (choice ? ' · ' + studentChoiceLabel(choice, ms) : '')
    );
  };
  const approvable = bulk ? bulk.items.filter(item => item.review && !item.code) : [];
  return (
    '<div class="request-bulk-bar">' +
    `<button type="button" class="button secondary" id="class-request-select-all" ` +
    `data-request-action="select-all"${busy || bulk || !ready.length ? ' disabled' : ''}>` +
    `${all ? '선택 해제' : '학생 신청 모두 선택'}</button>` +
    `<span class="record-meta" aria-live="polite">선택 ${selected.length}명` +
    `${ready.length > 25 ? ' · 한 번에 25명까지' : ''}` +
    `${ready.length < rows.length ? ' · 학급 확인이 필요한 학생은 한 명씩 승인해요' : ''}` +
    `${rosterHeld ? ' · 명렬 확인이 필요한 학생도 한 명씩 확인해요' : ''}</span>` +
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
        `${busy || !approvable.length ? ' disabled' : ''}>${approvable.length}명 승인 확정</button>` +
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
  CLASS_REQUIRED: '학급 확인이 필요해요. 한 명씩 확인하고 승인해 주세요.',
  CLASS_MISMATCH: '고른 학급이 학년·학과·반과 맞지 않아요.',
  REFRESH_REQUIRED: '화면이 예전 버전이에요. 페이지를 새로고침해 주세요.',
  NOT_ALLOWED: '내 계정의 신청은 승인할 수 없어요.',
  BULK_STUDENTS_ONLY: '학생 신청만 한꺼번에 승인할 수 있어요.',
  ROSTER_CHANGED: '명렬이 바뀌었어요. 다시 확인해 주세요.',
  ROSTER_TAKEN: '이 학번은 이미 다른 계정이 쓰고 있어요.',
  ROSTER_CHECK_REQUIRED: '명렬과 달라요. 한 명씩 확인하고 승인해 주세요.',
};

function content(state, ms) {
  const { role, requests = [], assigned = [] } = state;
  const open = requests.filter(item => !closed(item));
  const history = requests.filter(closed);
  const cards = items => items.map(item => requestCard(state, item, ms)).join('');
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
            (types.includes('student-role') ? bulkTools(state, items, ms) : '') +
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
    (open.length ? cards(open) : pending ? renderFirstLogin(state, ms) : assignmentActions(state)) +
    (pending
      ? '<p class="record-meta">승인 후 ‘권한 다시 확인’을 누르거나 다시 로그인해 주세요.</p>'
      : '<p class="record-meta">관리자가 승인한 뒤에 학급이 바뀌어요.</p>') +
    past
  );
}

// ms: the time the school year and class table are read for (tests pin it; the app uses now).
export function renderClassRequests(state = {}, ms = Date.now()) {
  const { role, busy, loaded, error, message } = state;
  if (!['pending', 'student', 'teacher', 'admin'].includes(role)) return '';
  const initial = role !== 'admin' && !loaded;
  const heading = {
    pending: '학생·교사 이용 신청',
    student: '학급 배정과 변경',
    teacher: '담당 학급 배정과 변경',
    admin: '가입·학급 신청 관리',
  }[role];
  // 내 학교 정보 (approved students and teachers): the yearly check card goes first.
  const info = renderSchoolInfo(state, ms);
  return (
    `<section id="class-requests" class="${role === 'pending' ? '' : 'panel'}" aria-labelledby="class-request-title">` +
    info.top +
    '<div class="panel-heading">' +
    `<h2 id="class-request-title">${heading}</h2>` +
    // Right after sign-in several lists finish loading and each redraws the page. The id keeps a
    // keyboard user's focus on this button through those redraws, so Enter still reaches it.
    button('refresh', initial ? '신청 및 처리 결과 보기' : '신청 새로고침', busy, {
      domId: 'class-request-refresh',
    }) +
    '</div>' +
    info.entry +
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
    (loaded ? content(state, ms) : '') +
    '</section>'
  );
}
