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
  BULK_LIMIT,
  JOB_STEPS,
  LIST_SIZES,
  approvalState,
  blankList,
  classChoices,
  classNeedsConfirm,
  choiceProblem,
  exactMatch,
  profileRoleOf,
  requestErrorText,
  requestPlacement,
  rosterNeedsCheck,
  rowSteps,
  runLeft,
  runOpen,
  stepCode,
  stepLabel,
  stepReason,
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

// inline: the card opened under its row of the one-line list, where the row holds the selection.
function requestCard(state, original, ms, { inline = false } = {}) {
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
        : inline
          ? ''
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
    (admin && ['needs-verification', 'processing'].includes(status)
      ? verifyBlock(state, item)
      : '') +
    (admin && status === 'approved' ? jobBlock(state, item, ms) : '') +
    controls +
    '</article>'
  );
}

// 가입·승인 개편 v2 3B ------------------------------------------------------------------------
// A bulk preview or a running bulk approval holds the other buttons of the list.
const bulkOpen = state => Boolean(state.bulk) && !state.bulk.result;
// 결과 확인하기 for an approval whose result is unknown, or one still processing after a minute.
function verifyBlock(state, item) {
  const id = esc(item.id);
  return (
    (item.status === 'processing'
      ? '<p class="record-meta">처리 중이에요. 1분이 지나도 그대로면 ‘결과 확인하기’를 눌러 주세요.</p>'
      : '') +
    '<div class="class-editor-actions">' +
    button('verify', '결과 확인하기', state.busy || bulkOpen(state), {
      id: item.id,
      domId: 'request-verify-' + id,
    }) +
    '</div>'
  );
}
// "2학년 미래자동차과 1반" from the 학년 and 학급 code of a row's details.
function classPlace(shown, year) {
  if (!shown.grade || !shown.section) return '';
  const entry = schoolClassByCode(year, shown.grade, shown.section);
  return shown.grade + '학년 ' + (entry ? entry.label : shown.section + '반');
}
// What a step does for this request: the class, the subjects, the name.
function stepDetail(item, step, ms) {
  const year = item.profile?.schoolYear || schoolYearOf(ms);
  const shown = displayOf(item);
  if (step === 'classroom') {
    if (profileRoleOf(item) !== 'teacher') return classPlace(shown, year);
    const homeroom = item.profile?.homeroom;
    return homeroom ? '담임 ' + slotText(homeroom, year) : '';
  }
  if (step === 'subjects')
    return item.profile
      ? teacherSubjects(item.profile)
          .map(subject => subject.name)
          .join(', ')
      : '';
  if (step === 'roster') return shown.name || '';
  return '';
}
const stepState = value =>
  value === 'done' || value === 'pending' ? value : String(value).split(':')[0];
const stepWords = value =>
  value === 'done'
    ? '완료'
    : value === 'pending'
      ? '아직 못 함'
      : value.startsWith('unknown:')
        ? '결과 확인 필요'
        : '실패 · ' + stepReason(stepCode(value));
// Each step of an approval with where it stands.
function stepList(steps, role) {
  const shown = JOB_STEPS.filter(step => steps[step] && steps[step] !== 'skip');
  if (!shown.length) return '';
  return (
    '<ul class="request-job-steps">' +
    shown
      .map(
        step =>
          `<li data-step="${step}" data-state="${esc(stepState(steps[step]))}">` +
          `${esc(stepLabel(step, role))} · ${esc(stepWords(steps[step]))}</li>`,
      )
      .join('') +
    '</ul>'
  );
}
// What 다시 하기 확정 would do: the ready steps run, the steps found done are only recorded, and a
// step that cannot run says why. The confirm button shows when anything would happen.
function retryBox(state, item, retry, ms) {
  const id = esc(item.id);
  const role = profileRoleOf(item);
  const runnable = retry.runnable === true;
  const lines = JOB_STEPS.filter(step => retry.steps[step]).map(step => {
    const value = retry.steps[step];
    const label = stepLabel(step, role);
    const detail = stepDetail(item, step, ms);
    const text =
      value === 'ready'
        ? label + (detail ? ' · ' + detail : '')
        : value === 'done'
          ? label + ' · 이미 됨'
          : label + ' · 지금은 할 수 없어요: ' + stepReason(stepCode(value));
    return (
      `<li data-step="${step}" data-state="${value === 'ready' || value === 'done' ? value : 'failed'}">` +
      `${esc(text)}</li>`
    );
  });
  return (
    `<div class="request-retry" id="request-retry-box-${id}" tabindex="-1" ` +
    `aria-labelledby="request-retry-title-${id}">` +
    `<p class="request-retry-title" id="request-retry-title-${id}"><strong>다시 할 처리</strong></p>` +
    (lines.length ? `<ul class="request-retry-steps">${lines.join('')}</ul>` : '') +
    (runnable && !retry.ready.length
      ? '<p class="record-meta">이미 끝난 처리예요. 확정하면 기록만 고쳐요.</p>'
      : '') +
    (runnable
      ? ''
      : '<p class="record-meta">지금 다시 할 수 있는 처리가 없어요. 이유를 해결한 뒤 ‘남은 처리 다시 하기’를 다시 눌러 주세요.</p>') +
    '<div class="class-editor-actions">' +
    (runnable
      ? button('retry-confirm', '다시 하기 확정', state.busy, {
          id: item.id,
          domId: 'request-retry-confirm-' + id,
          style: 'primary',
        })
      : '') +
    button('retry-cancel', '닫기', state.busy, {
      id: item.id,
      domId: 'request-retry-cancel-' + id,
    }) +
    '</div></div>'
  );
}
// The result of an approval with steps left (or of unknown result): each step, and 남은 처리 다시
// 하기. An approval from before 3B is only pointed to the class and roster pages.
function jobBlock(state, item, ms) {
  const approval = approvalState(item);
  if (!approval || approval.kind === 'complete') return '';
  const id = esc(item.id);
  const retry = state.retry?.id === item.id ? state.retry : null;
  return (
    `<div class="request-job" id="request-job-${id}" data-job="${approval.kind}">` +
    `<p class="request-job-state"><strong>처리 결과 · ${esc(approval.text)}</strong></p>` +
    stepList(rowSteps(item), profileRoleOf(item)) +
    (approval.kind === 'legacy'
      ? '<p class="record-meta">예전 방식으로 승인한 신청이라 여기서 다시 할 수 없어요. 학급·명단 화면에서 확인해 주세요.</p>'
      : '<div class="class-editor-actions">' +
        button('retry', '남은 처리 다시 하기', state.busy || bulkOpen(state), {
          id: item.id,
          domId: 'request-retry-' + id,
        }) +
        '</div>' +
        (retry ? retryBox(state, item, retry, ms) : '')) +
    '</div>'
  );
}
// 지난 한꺼번에 승인이 다 끝나지 않았어요: the counts of the last bulk approval, the students whose
// result is unknown (each with 결과 확인하기), those refused, and 남은 학생 다시 확인하기.
function runPerson(item, ms) {
  const shown = displayOf({ display: item.display || {} });
  return [
    shown.name || '이름 없음',
    classPlace(shown, schoolYearOf(ms)),
    shown.number ? shown.number + '번' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function runBanner(state, ms) {
  const run = state.run;
  if (!runOpen(run)) return '';
  const counts = run.counts;
  const locked = state.busy || bulkOpen(state);
  const checks = run.items.filter(item => item.outcome === 'verify');
  const refused = run.items.filter(item => item.outcome === 'failed');
  return (
    '<section id="class-request-run" class="request-run" aria-labelledby="class-request-run-title">' +
    `<p class="request-run-counts" id="class-request-run-title">` +
    '<strong>지난 한꺼번에 승인이 다 끝나지 않았어요</strong>' +
    ` · ${run.total}명 중 완료 ${counts.complete} · 일부 완료 ${counts.partial}` +
    ` · 확인 필요 ${counts.verify} · 실패 ${counts.failed} · 건너뜀 ${counts.skipped}` +
    ` · 남은 ${counts.notRun}${counts.running ? ` · 처리 중 ${counts.running}` : ''}</p>` +
    (checks.length
      ? `<div class="request-run-group"><p><strong>결과를 확인할 학생 ${checks.length}명</strong> · ` +
        '같은 학생을 다시 승인하지 말고 결과부터 확인해 주세요.</p>' +
        '<ul class="request-run-people">' +
        checks
          .map(
            item =>
              `<li><span>${esc(runPerson(item, ms))}</span>` +
              button('verify', '결과 확인하기', locked, {
                id: item.id,
                domId: 'request-run-verify-' + esc(item.id),
                style: 'secondary small',
              }) +
              '</li>',
          )
          .join('') +
        '</ul></div>'
      : '') +
    (refused.length
      ? `<div class="request-run-group"><p><strong>승인하지 못한 학생 ${refused.length}명</strong> · ` +
        '다시 확인할 때 함께 들어가요.</p>' +
        '<ul class="request-run-people">' +
        refused
          .map(
            item =>
              `<li><span>${esc(runPerson(item, ms))} — ${esc(bulkReason(item.code))}</span></li>`,
          )
          .join('') +
        '</ul></div>'
      : '') +
    (counts.partial
      ? '<p class="record-meta">일부 완료 학생은 승인됨 탭에서 ‘처리할 것이 남은 것만’을 고른 뒤 ‘남은 처리 다시 하기’로 마칠 수 있어요.</p>'
      : '') +
    '<div class="class-editor-actions">' +
    (runLeft(run).length
      ? `<button type="button" class="button primary" id="class-request-run-resume" ` +
        `data-request-action="run-resume"${locked ? ' disabled' : ''}>남은 학생 다시 확인하기</button>`
      : '') +
    `<button type="button" class="button secondary" id="class-request-run-close" ` +
    `data-request-action="run-close"${locked ? ' disabled' : ''}>닫기</button>` +
    '</div></section>'
  );
}

// The administrator's list (가입·승인 개편 v2 3A) -------------------------------------------------
const tabLabels = { pending: '승인 대기', approved: '승인됨', closed: '취소·반려' };
// A short tag next to the name in the one-line list; a student signup needs none.
const kindTags = {
  'teacher-role': '교사 가입',
  'student-assign': '학급 배정',
  'student-move': '학급 변경',
  'teacher-assign': '담당 학급',
  'teacher-move': '담당 학급 변경',
  'profile-update': '정보 수정',
  account: '신청서 없음',
};
const rowStatuses = { ...statuses, approved: '승인됨', 'needs-verification': '결과 확인 필요' };
const day = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric',
  day: 'numeric',
  timeZone: 'Asia/Seoul',
});
const shortDay = value => (Number.isFinite(value) ? day.format(value) : '');
const isoDay = value => (Number.isFinite(value) ? new Date(value).toISOString() : '');
// 학년·반·번호·이름 of a row: the server's display, or (an answer from before 3A) the request's
// own profile.
function displayOf(row) {
  const shown = row.display;
  if (shown && typeof shown === 'object')
    return {
      grade: Number.isInteger(shown.grade) ? shown.grade : null,
      section: Number.isInteger(shown.section) ? shown.section : null,
      number: Number.isInteger(shown.number) ? shown.number : null,
      name: typeof shown.name === 'string' ? shown.name : '',
    };
  const profile = row.profile || {};
  const student = profileRoleOf(row) === 'student' && row.kind !== 'account';
  return {
    grade: student && Number.isInteger(profile.grade) ? profile.grade : null,
    section: student && Number.isInteger(profile.section) ? profile.section : null,
    number: student && Number.isInteger(profile.number) ? profile.number : null,
    name: profile.name || '',
  };
}
const rowName = (row, shown) => shown.name || row.requester?.displayName || '이름 없음';
// The roster finding a row shows: the card's (it follows the administrator's corrections) for a
// waiting student signup, otherwise the server's.
function rowRoster(state, row) {
  const choice = state.choices?.[row.id];
  if (choice && 'rosterMatch' in choice)
    return choice.rosterMatch
      ? { match: choice.rosterMatch }
      : choice.rosterEdited
        ? { text: '다시 맞춰 봐요' }
        : null;
  const match = row.rosterMatch;
  return match && rosterLabels[match.status] ? { match } : null;
}
// Why a waiting student cannot go into a bulk approval, in a word for the row.
const holdWords = {
  edit: '입력 확인',
  roster: '명렬 확인',
  class: '학급 확인',
  confirm: '학급 확인',
};
function rowHold(state, row, ms) {
  const choice = state.choices?.[row.id];
  if (row.status !== 'pending' || row.kind !== 'student-role' || !choice) return '';
  const problem = choiceProblem(row, choice, state.classes, ms);
  if (!problem) return '';
  return problem.field === 'roster' && choice.rosterMatch?.status === 'taken'
    ? '승인 불가'
    : holdWords[problem.field] || '';
}
// A student the bulk approval can take: a waiting signup with a class and nothing to check.
const selectable = (state, row, ms) =>
  row.status === 'pending' &&
  row.kind === 'student-role' &&
  Boolean(row.profile) &&
  Boolean(state.choices?.[row.id]) &&
  !choiceProblem(row, state.choices[row.id], state.classes, ms);

function listSelect(name, label, choices, value, disabled) {
  return (
    `<label class="field request-filter"><span>${label}</span>` +
    `<select id="class-request-${name}" data-request-field="list-${name}"` +
    `${disabled ? ' disabled' : ''}>` +
    choices
      .map(
        ([option, title]) =>
          `<option value="${esc(option)}"${String(option) === String(value) ? ' selected' : ''}>` +
          `${esc(title)}</option>`,
      )
      .join('') +
    '</select></label>'
  );
}
function listTabs(state) {
  const list = state.list;
  return (
    '<div class="request-tabs" role="group" aria-label="신청 목록">' +
    Object.entries(tabLabels)
      .map(
        ([tab, label]) =>
          `<button type="button" id="class-request-tab-${tab}" class="request-tab" ` +
          `data-request-action="list-tab" data-id="${tab}" aria-pressed="${list.tab === tab}"` +
          `${state.busy ? ' disabled' : ''}>${label}` +
          (list.tab === tab && state.loaded
            ? ` <span class="request-tab-count">${list.total}</span>`
            : '') +
          '</button>',
      )
      .join('') +
    '</div>'
  );
}
function listToolbar(state, ms) {
  const list = state.list;
  const locked = state.busy;
  const year = schoolYearOf(ms);
  const grade = Number(list.grade);
  const classes = grade ? schoolClassesFor(year, grade) : null;
  const filtered = Boolean(
    list.grade || list.roster || list.kind || list.query || list.draft || list.attention,
  );
  const closedTab = list.tab === 'closed';
  return (
    '<div class="request-toolbar">' +
    `<form id="class-request-search" class="request-search" role="search">` +
    `<label class="field"><span>이름·이메일·학번 검색</span>` +
    `<input id="class-request-query" type="search" data-request-field="list-query" ` +
    `maxlength="60" autocomplete="off" enterkeyhint="search" placeholder="이름, 이메일 또는 학번" ` +
    `value="${esc(list.draft)}"${locked ? ' disabled' : ''}></label>` +
    `<button type="submit" class="button secondary" id="class-request-search-button"` +
    `${locked ? ' disabled' : ''}>검색</button>` +
    '</form>' +
    '<div class="request-filters">' +
    listSelect(
      'grade',
      '학년',
      [['', '전체 학년'], ...SCHOOL_GRADES.map(value => [value, value + '학년'])],
      list.grade,
      locked,
    ) +
    listSelect(
      'section',
      '반',
      grade
        ? [
            ['', classes ? '전체 반' : '학급표 없음'],
            ...(classes || []).map(entry => [entry.code, entry.codeText + ' ' + entry.label]),
          ]
        : [['', '학년 먼저 고르기']],
      list.section,
      locked || !classes,
    ) +
    listSelect(
      'roster',
      '명렬 확인',
      list.tab === 'closed'
        ? [['', '해당 없음']]
        : [
            ['', '전체'],
            ['match', '일치'],
            ['needs-check', '확인 필요'],
            ['no-roster', '명렬 없음'],
            ['taken', '다른 계정이 사용 중'],
          ],
      list.roster,
      locked || list.tab === 'closed',
    ) +
    listSelect(
      'kind',
      '종류',
      [
        ['', '전체'],
        ['student', '학생 가입'],
        ['teacher', '교사 가입'],
        ['class', '학급 배정·변경'],
        ['profile', '학교 정보 변경'],
        ...(list.tab === 'approved' ? [['account', '신청서 없는 계정']] : []),
      ],
      list.kind,
      locked,
    ) +
    listSelect(
      'sort',
      '정렬',
      [
        ['class', '학년·반·번호 순'],
        ['newest', '최근 것부터'],
        ['oldest', '오래된 것부터'],
      ],
      list.sort,
      locked,
    ) +
    listSelect(
      'size',
      '한 번에 보기',
      LIST_SIZES.map(size => [size, size + '건씩']),
      list.size,
      locked,
    ) +
    '</div>' +
    '<div class="request-view-row">' +
    '<div class="request-view" role="group" aria-label="보기 방식">' +
    [
      ['compact', '간단히'],
      ['full', '자세히'],
    ]
      .map(
        ([view, label]) =>
          `<button type="button" id="class-request-view-${view}" class="request-view-button" ` +
          `data-request-action="list-view" data-id="${view}" aria-pressed="${list.view === view}"` +
          `${state.bulk?.running ? ' disabled' : ''}>${label}</button>`,
      )
      .join('') +
    '</div>' +
    // 3B: 승인 대기 shows unclear results and old processing; 승인됨 the approvals with steps left.
    `<label class="request-attention"><input type="checkbox" id="class-request-attention" ` +
    `data-request-field="list-attention"${list.attention && !closedTab ? ' checked' : ''}` +
    `${locked || closedTab ? ' disabled' : ''}><span>처리할 것이 남은 것만</span></label>` +
    `<button type="button" class="button ghost small" id="class-request-clear" ` +
    `data-request-action="list-clear"${locked || !filtered ? ' disabled' : ''}>` +
    '거르기 지우기</button>' +
    '</div></div>'
  );
}
// "전체 812건 · 51–100", with the search the list was loaded with.
function rangeText(list, count) {
  if (!list.total) return '전체 0건';
  return '전체 ' + list.total + '건 · ' + (list.start + 1) + '–' + (list.start + count);
}
function listSummary(state) {
  const list = state.list;
  const count = (state.requests || []).length;
  return (
    `<p class="request-summary" id="class-request-summary" tabindex="-1">` +
    `${esc(rangeText(list, count))}` +
    `${list.query ? ` · ‘${esc(list.query)}’ 검색` : ''}</p>`
  );
}
function listPager(state) {
  const list = state.list;
  const count = (state.requests || []).length;
  if (!list.total && !list.stack.length) return '';
  return (
    '<nav class="request-pager" aria-label="신청 목록 쪽">' +
    `<button type="button" class="button secondary small" id="class-request-prev" ` +
    `data-request-action="list-prev"${state.busy || !list.stack.length ? ' disabled' : ''}>` +
    '이전</button>' +
    `<span class="request-pager-range">${esc(rangeText(list, count))}</span>` +
    `<button type="button" class="button secondary small" id="class-request-next" ` +
    `data-request-action="list-next"${state.busy || !list.next ? ' disabled' : ''}>` +
    '다음</button>' +
    '</nav>'
  );
}
function emptyText(list) {
  const filtered = list.grade || list.roster || list.kind || list.query;
  if (filtered) return '조건에 맞는 신청이 없어요. 거르기를 바꾸거나 지워 보세요.';
  if (list.attention && list.tab !== 'closed')
    return list.tab === 'approved'
      ? '남은 처리가 있는 승인이 없어요.'
      : '결과를 확인할 신청이 없어요.';
  if (list.start > 0 || list.stack.length) return '이 쪽에 남은 신청이 없어요. 이전 쪽을 보세요.';
  return {
    pending: '승인을 기다리는 신청이 없어요.',
    approved: '승인된 신청이 없어요.',
    closed: '취소하거나 반려한 신청이 없어요.',
  }[list.tab];
}
// One line of the list: 선택 | 학년 | 반 | 번호 | 이름 | 아이디(이메일) | 명렬 확인 | 상태 | 신청일.
// The name opens the full card under the row. A phone shows two lines (src/theme.css).
function listRow(state, row, ms) {
  const id = esc(row.id);
  const list = state.list;
  const shown = displayOf(row);
  const name = rowName(row, shown);
  const account = row.kind === 'account';
  const open = !account && list.expanded === row.id;
  const year = row.profile?.schoolYear || schoolYearOf(ms);
  const entry = shown.grade ? schoolClassByCode(year, shown.grade, shown.section) : null;
  const classText = shown.section ? (entry ? entry.label : shown.section + '반') : '';
  const place = shown.grade
    ? [shown.grade + '학년', classText, shown.number ? shown.number + '번' : '']
        .filter(Boolean)
        .join(' ')
    : '';
  const roster = rowRoster(state, row);
  const hold = rowHold(state, row, ms);
  const pick = selectable(state, row, ms);
  const email = row.requester?.email || '';
  const tag = kindTags[row.kind];
  // 3B: an approved request says what is left (계정 승인 완료 · 학급 배정 실패, 결과 확인 필요).
  const approval = approvalState(row);
  return (
    `<tr data-row-id="${id}" data-kind="${esc(row.kind)}" data-status="${esc(row.status)}"` +
    `${open ? ' class="is-open"' : ''}>` +
    '<td class="request-cell-select">' +
    (pick
      ? `<input type="checkbox" id="request-select-${id}" data-request-field="select" ` +
        `data-id="${id}" aria-label="${esc(name)} 한꺼번에 승인에 넣기"` +
        `${state.selected?.includes(row.id) ? ' checked' : ''}` +
        `${state.busy || state.bulk?.running ? ' disabled' : ''}>`
      : '') +
    '</td>' +
    `<td class="request-cell-grade">${shown.grade ? shown.grade : '<span aria-hidden="true">—</span>'}</td>` +
    `<td class="request-cell-class">${classText ? esc(classText) : '<span aria-hidden="true">—</span>'}</td>` +
    `<td class="request-cell-number">${shown.number ? shown.number : '<span aria-hidden="true">—</span>'}</td>` +
    '<th scope="row" class="request-cell-name">' +
    (account
      ? `<span class="request-name-text">${esc(name)}</span>`
      : `<button type="button" class="request-name" id="request-open-${id}" ` +
        `data-request-action="row-open" data-id="${id}" aria-expanded="${open}"` +
        `${open ? ` aria-controls="request-card-${id}"` : ''}` +
        `${state.busy ? ' disabled' : ''}>${esc(name)}</button>`) +
    (tag ? ` <span class="request-kind">${tag}</span>` : '') +
    (place ? `<span class="request-row-place">${esc(place)}</span>` : '') +
    '</th>' +
    `<td class="request-cell-email"${email ? ` title="${esc(email)}"` : ''}>` +
    `${email ? esc(email) : '<span aria-hidden="true">—</span>'}</td>` +
    '<td class="request-cell-roster">' +
    (roster?.match
      ? `<span class="request-roster-tag" data-roster="${esc(roster.match.status)}">` +
        `${esc(rosterLabel(roster.match.status))}${roster.match.ambiguous ? ' · 여러 명' : ''}</span>`
      : roster?.text
        ? `<span class="request-roster-tag">${roster.text}</span>`
        : '<span aria-hidden="true">—</span>') +
    '</td>' +
    '<td class="request-cell-status">' +
    `<span class="request-status" data-status="${esc(row.status)}"` +
    `${approval && approval.kind !== 'complete' ? ` data-job="${approval.kind}"` : ''}>` +
    `${esc(approval ? approval.text : rowStatuses[row.status] || '')}</span>` +
    (hold ? `<span class="request-row-hint">${hold}</span>` : '') +
    '</td>' +
    '<td class="request-cell-date">' +
    (account
      ? '<span aria-hidden="true">—</span>'
      : `<time datetime="${isoDay(row.createdAt)}">${esc(shortDay(row.createdAt))}</time>`) +
    '</td>' +
    '</tr>' +
    (open
      ? `<tr class="request-detail" id="request-card-${id}"><td colspan="9">` +
        requestCard(state, row, ms, { inline: true }) +
        '</td></tr>'
      : '')
  );
}
function compactList(state, ms) {
  const rows = state.requests || [];
  return (
    '<div class="request-table-wrap">' +
    '<table class="request-table" id="class-request-list">' +
    `<caption class="sr-only">${tabLabels[state.list.tab]} 목록</caption>` +
    '<thead><tr>' +
    '<th scope="col" class="request-cell-select"><span class="sr-only">선택</span></th>' +
    '<th scope="col" class="request-cell-grade">학년</th>' +
    '<th scope="col" class="request-cell-class">반</th>' +
    '<th scope="col" class="request-cell-number">번호</th>' +
    '<th scope="col" class="request-cell-name">이름</th>' +
    '<th scope="col" class="request-cell-email">아이디(이메일)</th>' +
    '<th scope="col" class="request-cell-roster">명렬 확인</th>' +
    '<th scope="col" class="request-cell-status">상태</th>' +
    '<th scope="col" class="request-cell-date">신청일</th>' +
    '</tr></thead><tbody>' +
    rows.map(row => listRow(state, row, ms)).join('') +
    '</tbody></table></div>'
  );
}
// An approved account without a request (3A shows it; managing it comes later).
function accountCard(row) {
  const shown = displayOf(row);
  return (
    `<article data-request-id="${esc(row.id)}" data-kind="account" data-status="approved">` +
    '<strong>신청서 없이 승인된 계정</strong> <span class="tag">승인됨</span>' +
    `<p>${esc(rowName(row, shown))} · ${esc(row.requester?.email || '이메일 없음')}</p>` +
    `<p class="record-meta">UID <code>${esc(row.requester?.uid || '')}</code></p>` +
    '<p class="record-meta">이 계정은 신청서가 없어 여기서 처리할 일이 없어요.</p>' +
    '</article>'
  );
}
function fullList(state, ms) {
  return (
    '<div class="request-cards" id="class-request-list">' +
    (state.requests || [])
      .map(row => (row.kind === 'account' ? accountCard(row) : requestCard(state, row, ms)))
      .join('') +
    '</div>'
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
  PLAN_CHANGED: '미리보기 뒤에 학생 정보나 학급, 명렬 확인 결과가 바뀌었어요. 다시 확인해 주세요.',
  EDIT_REQUIRED: '입력 내용을 다시 확인해야 해요. 한 명씩 확인하고 승인해 주세요.',
  TOO_LONG: '정보가 길어 한꺼번에 보낼 수 없어요. 한 명씩 승인해 주세요.',
  NO_PREVIEW: '미리보기 결과를 받지 못했어요. 다시 확인해 주세요.',
  REFUSED: '서버가 승인하지 않았어요. 신청 상태를 다시 확인해 주세요.',
};
const bulkReason = code =>
  bulkCodes[code] || requestErrorText(code) || '신청 상태를 다시 확인해 주세요.';
const personText = item => [item.name, item.label].filter(Boolean).join(' · ');
// state: ready or blocked in a preview (the same marks as before the stage 3A list).
const peopleList = (people, extra = () => '', state = '') =>
  '<ul class="request-bulk-people">' +
  people
    .map(
      item =>
        `<li${state ? ` data-state="${state}"` : ''}>${esc(personText(item))}${extra(item)}</li>`,
    )
    .join('') +
  '</ul>';
// People grouped by the reason they were left out: "학급 확인이 필요해요 · 2명" and their names.
function reasonGroups(people) {
  const groups = new Map();
  for (const item of people) {
    const text = bulkReason(item.code);
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text).push(item);
  }
  return (
    '<ul class="request-bulk-reasons">' +
    [...groups]
      .map(
        ([text, list]) =>
          `<li><strong>${esc(text)} · ${list.length}명</strong>` +
          peopleList(list, () => '', 'blocked') +
          '</li>',
      )
      .join('') +
    '</ul>'
  );
}
const waitLine = state =>
  state.wait > 0
    ? `<p class="request-wait" role="status">요청이 몰리지 않게 잠시 기다리고 있어요 · ${state.wait}초</p>`
    : '';
function bulkPreviewSection(state) {
  const bulk = state.bulk;
  const busy = state.busy;
  const building = bulk.sent < bulk.chunks && !bulk.items.length;
  const ready = bulk.items.filter(item => item.review && !item.code);
  const held = bulk.items.filter(item => !item.review || item.code);
  const counts = bulk.counts;
  return (
    '<section id="class-request-bulk" class="request-bulk" tabindex="-1" aria-labelledby="class-request-bulk-title">' +
    '<h4 id="class-request-bulk-title">한꺼번에 승인 미리보기</h4>' +
    (bulk.runId && !bulk.running
      ? '<p class="record-meta">지난 한꺼번에 승인에 이어서 해요. 이미 처리한 학생은 빠졌어요.</p>'
      : '') +
    (building
      ? `<p class="record-meta" role="status">미리보기를 만들고 있어요 · ${bulk.sent}/${bulk.chunks}</p>` +
        waitLine(state)
      : `<p class="request-bulk-counts"><strong>선택 ${bulk.items.length}명</strong> · ` +
        `승인할 수 있어요 ${ready.length}명` +
        `${held.length ? ` · 빠지는 학생 ${held.length}명` : ''}</p>` +
        (held.length ? reasonGroups(held) : '') +
        (ready.length
          ? `<details class="request-bulk-ready"><summary>승인할 학생 ${ready.length}명 보기</summary>` +
            peopleList(
              ready,
              item =>
                esc(
                  ' · ' +
                    (item.plan?.classroom
                      ? className(item.plan.classroom) + ' 배정'
                      : '학급 없이 승인'),
                ),
              'ready',
            ) +
            '</details>'
          : '<p class="record-meta">지금 승인할 수 있는 학생이 없어요.</p>') +
        '<label class="field"><span>처리 사유</span>' +
        `<input id="class-request-bulk-reason" type="text" data-request-field="bulkReason" ` +
        `value="${esc(state.bulkReason || '')}" maxlength="160" autocomplete="off" ` +
        `placeholder="비워 두면 ‘입력한 학교 정보 확인’으로 보내요"${busy ? ' disabled' : ''}></label>` +
        (bulk.running
          ? `<p class="request-progress" id="class-request-progress" role="status">` +
            `${bulk.done}/${bulk.total}명 처리 중 · 완료 ${counts.complete.length}` +
            `${counts.roleOnly.length ? ` · 계정만 승인 ${counts.roleOnly.length}` : ''}` +
            ` · 건너뜀 ${counts.skipped.length}</p>` +
            waitLine(state) +
            '<p class="record-meta">끝날 때까지 이 화면에서 기다려 주세요. 목록은 끝난 뒤에 새로 불러와요.</p>'
          : '<p class="record-meta">한 명씩 최신 정보를 다시 확인한 뒤 승인해요. ' +
            '그사이 바뀐 학생은 건너뛰고, 결과를 알 수 없는 오류가 나면 나머지는 멈춰요.</p>') +
        '<div class="class-editor-actions">' +
        `<button type="button" class="button primary" id="class-request-bulk-approve" ` +
        `data-request-action="bulk-approve"${busy || !ready.length ? ' disabled' : ''}>` +
        `${ready.length}명 승인 확정</button>` +
        `<button type="button" class="button secondary" data-request-action="bulk-cancel"` +
        `${busy ? ' disabled' : ''}>닫기</button>` +
        '</div>') +
    '</section>'
  );
}
const stopTexts = {
  UNKNOWN:
    '결과를 알 수 없는 승인이 있어 남은 학생은 처리하지 않았어요. 그 학생을 다시 승인하지 말고 신청 상태와 관리 이력을 먼저 확인해 주세요.',
  PREVIEW:
    '최신 정보를 확인하지 못해 남은 학생은 처리하지 않았어요. 목록을 새로고침한 뒤 다시 골라 주세요.',
  RATE_LIMITED:
    '요청이 많아 서버가 잠시 받지 않아 남은 학생은 처리하지 않았어요. 1분쯤 뒤에 다시 골라 승인해 주세요.',
  RUN: '승인 기록을 시작하지 못해 아무도 승인하지 않았어요. 잠시 뒤 다시 해 주세요.',
};
// With a run (3B) the students left can be taken up again from the notice above the list.
const resumeHint = ' 남은 학생은 위 안내의 ‘남은 학생 다시 확인하기’로 이어서 할 수 있어요.';
// The summary after a bulk approval; every selected student is in exactly one group.
export function bulkResultSection(state) {
  const { result, runId } = state.bulk;
  const approved =
    result.complete.length +
    result.roleOnly.length +
    result.verify.filter(item => item.approved).length;
  const retryable = result.roleOnly.some(item => item.job);
  const group = (key, title, people, body = '') =>
    people.length
      ? `<li data-outcome="${key}"><strong>${title} · ${people.length}명</strong>${body}</li>`
      : '';
  return (
    '<section id="class-request-bulk" class="request-bulk request-bulk-result" tabindex="-1" aria-labelledby="class-request-bulk-title">' +
    '<h4 id="class-request-bulk-title">한꺼번에 승인 결과</h4>' +
    `<p class="request-bulk-counts" role="status">선택한 ${result.total}명 중 ${approved}명을 승인했어요.</p>` +
    '<ul class="request-bulk-outcome">' +
    group(
      'complete',
      '배정까지 완료',
      result.complete,
      result.complete.length
        ? '<details><summary>학생 보기</summary>' + peopleList(result.complete) + '</details>'
        : '',
    ) +
    group(
      'role-only',
      '계정만 승인됨(남은 처리 있음)',
      result.roleOnly,
      (retryable
        ? '<p class="record-meta">계정은 승인됐지만 뒤따르는 처리가 끝나지 않았어요. ' +
          '승인됨 탭에서 ‘처리할 것이 남은 것만’을 고르면 ‘남은 처리 다시 하기’를 할 수 있어요.</p>'
        : '<p class="record-meta">승인은 됐지만 뒤따르는 처리가 끝나지 않았어요. 학급 배정은 학급 메뉴에서 직접 해 주세요.</p>') +
        peopleList(result.roleOnly, item => esc(' — ' + (item.failed || []).join('·') + ' 못 함')),
    ) +
    group('skipped', '건너뜀', result.skipped, reasonGroups(result.skipped)) +
    group(
      'verify',
      '결과 확인 필요',
      result.verify,
      '<p class="record-meta">결과를 다 받지 못한 학생이에요. 같은 학생을 다시 승인하지 말고 신청 목록에서 지금 상태를 먼저 확인해 주세요.</p>' +
        peopleList(result.verify, item =>
          item.approved
            ? esc(' — 계정 승인됨 · ' + (item.failed || []).join('·') + ' 결과 확인 필요')
            : '',
        ),
    ) +
    group(
      'not-run',
      '처리 안 함',
      result.notRun,
      `<p class="record-meta">멈춘 뒤 남은 학생이에요. ${
        runId
          ? '위 안내의 ‘남은 학생 다시 확인하기’로 이어서 하거나 목록에서 다시 골라 승인할 수 있어요.'
          : '목록에서 다시 골라 승인할 수 있어요.'
      }</p>` + peopleList(result.notRun),
    ) +
    '</ul>' +
    (result.stop
      ? `<p class="access-note request-warning">` +
        `${esc((stopTexts[result.stop] || stopTexts.UNKNOWN) + (runId && result.notRun.length && result.stop !== 'RUN' ? resumeHint : ''))}</p>`
      : '') +
    '<div class="class-editor-actions">' +
    `<button type="button" class="button secondary" id="class-request-bulk-close" ` +
    `data-request-action="bulk-cancel"${state.busy ? ' disabled' : ''}>결과 닫기</button>` +
    '</div></section>'
  );
}
function bulkTools(state, ms) {
  const rows = (state.requests || []).filter(
    item => item.kind === 'student-role' && item.status === 'pending' && state.choices?.[item.id],
  );
  const bulk = state.bulk;
  const section = bulkSection(state);
  if (!rows.length) return section;
  const ready = rows.filter(row => selectable(state, row, ms));
  const matches = ready.filter(row => exactMatch(state.choices[row.id].rosterMatch));
  const held = rows.length - ready.length;
  const selected = (state.selected || []).filter(id => ready.some(row => row.id === id));
  const all =
    ready.length > 0 && ready.slice(0, BULK_LIMIT).every(row => selected.includes(row.id));
  const busy = state.busy;
  const locked = busy || Boolean(bulk);
  return (
    '<div class="request-bulk-bar">' +
    `<p class="request-bulk-status" aria-live="polite"><strong>선택 ${selected.length}명</strong>` +
    ` · 한 번에 ${BULK_LIMIT}명까지` +
    `${held ? ` · 학급이나 명렬을 확인할 학생 ${held}명은 한 명씩 승인해요` : ''}` +
    `${state.bulkNote ? ' · ' + esc(state.bulkNote) : ''}</p>` +
    '<div class="request-bulk-actions">' +
    `<button type="button" class="button secondary small" id="class-request-select-all" ` +
    `data-request-action="select-all"${locked || !ready.length ? ' disabled' : ''}>` +
    `${all ? '선택 해제' : '이 페이지 모두 선택'}</button>` +
    `<button type="button" class="button secondary small" id="class-request-select-match" ` +
    `data-request-action="select-match"${locked || !matches.length ? ' disabled' : ''}>` +
    '명렬과 일치하는 학생만 선택</button>' +
    `<button type="button" class="button primary small" id="class-request-bulk-start" ` +
    `data-request-action="bulk-preview"${locked || !selected.length ? ' disabled' : ''}>` +
    `선택한 ${selected.length}명 한꺼번에 확인</button>` +
    '</div></div>' +
    section
  );
}
const bulkSection = state =>
  state.bulk ? (state.bulk.result ? bulkResultSection(state) : bulkPreviewSection(state)) : '';
function adminContent(state, ms) {
  const list = state.list || blankList();
  const rows = state.requests || [];
  return (
    listTabs({ ...state, list }) +
    listToolbar({ ...state, list }, ms) +
    runBanner(state, ms) +
    // A resumed run's preview opens from any tab; selecting students is on 승인 대기 only.
    (list.tab === 'pending' ? bulkTools(state, ms) : bulkSection(state)) +
    (state.bulk && !state.bulk.result ? '' : waitLine(state)) +
    listSummary({ ...state, list }) +
    (rows.length
      ? list.view === 'full'
        ? fullList(state, ms)
        : compactList({ ...state, list }, ms)
      : `<p class="record-meta request-empty">${esc(emptyText(list))}</p>`) +
    listPager({ ...state, list })
  );
}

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
  if (role === 'admin') return adminContent(state, ms);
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
    (loaded
      ? content(state, ms)
      : // A bulk approval's summary stays even when the list could not be read again after it.
        role === 'admin' && state.bulk?.result
        ? bulkResultSection(state)
        : '') +
    '</section>'
  );
}
