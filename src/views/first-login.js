// First-login self-report (추가 기능 4, docs/ROLES_AND_FIRST_LOGIN_20261220.md; 가입·승인 개편 v2
// 1단계). A pending account tells the administrator who it is, and an approved student or teacher
// sends corrections from 내 학교 정보 with the same fields. The answers are request data only: they
// never give a role or a class, and the administrator confirms them before anything changes.
// Classes come from the school class table of this school year (src/school-classes.js); a year
// without a table offers no class at all.
import { escapeHtml as esc } from '../ui.js';
import { privacyText } from '../privacy-text.js';
import {
  MAX_SUBJECTS,
  NAME_MAX,
  SCHOOL_GRADES,
  schoolYearOf,
  studentClassLabel,
  teacherSubjects,
} from '../school-roster.js';
import {
  composeStudentNumber,
  hasSchoolClassTable,
  schoolClassByCode,
  schoolClassesFor,
} from '../school-classes.js';

export const NO_TABLE_TEXT = '이번 학년도 학급표가 아직 없어요. 관리자에게 알려 주세요.';
// What a student sees when the roster did not confirm the signup (가입·승인 개편 v2, 2단계).
export const ROSTER_UNCONFIRMED_TEXT =
  '고른 반의 명단에서 확인되지 않아요. 학년, 반, 번호, 이름을 다시 확인해 주세요. 맞게 적었다면 그대로 승인 요청할 수 있어요.';
export const blankSubject = () => ({ name: '', grade: '1', classes: [] });
export const blankProfileForm = () => ({
  who: 'student',
  name: '',
  grade: '',
  section: '',
  number: '',
  homeroomTeacher: '',
  homeroomGrade: '',
  homeroomSection: '',
  noSubjects: false,
  subjects: [blankSubject()],
});

// 출석번호: 1–99, typed as one or two digits.
export function attendanceNumber(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,2}$/.test(text)) return null;
  const number = Number(text);
  return number >= 1 && number <= 99 ? number : null;
}
const gradeOf = value => (SCHOOL_GRADES.includes(Number(value)) ? Number(value) : null);
// "1학년 신재생에너지과 1반" from the class table of that school year; "1학년 8반" when the year
// has no table or the code is not in it.
export function slotText(slot, year) {
  if (!slot) return '';
  const entry = schoolClassByCode(year, slot.grade, slot.section);
  return slot.grade + '학년 ' + (entry ? entry.label : slot.section + '반');
}
const keyOrder = (a, b) => {
  const [ga, sa] = a.split('-').map(Number),
    [gb, sb] = b.split('-').map(Number);
  return ga - gb || sa - sb;
};
export const sortClassKeys = keys => [...keys].sort(keyOrder);

// The live line under 출석번호: the student number the server will derive. Updated in place
// while typing (no redraw).
export function numberPreview(form, ms = Date.now()) {
  const year = schoolYearOf(ms);
  if (!hasSchoolClassTable(year)) return { text: NO_TABLE_TEXT, state: 'pending' };
  const grade = gradeOf(form.grade);
  const entry = grade ? schoolClassByCode(year, grade, form.section) : null;
  if (!entry)
    return {
      text: '학년과 학과·반을 고르고 출석번호를 적으면 학번이 만들어져요.',
      state: 'hint',
    };
  const typed = String(form.number ?? '').trim();
  if (!typed)
    return { text: grade + '학년 ' + entry.label + ' · 출석번호를 적어 주세요.', state: 'hint' };
  if (!attendanceNumber(typed))
    return { text: '출석번호는 1부터 99까지 숫자로 적어 주세요.', state: 'pending' };
  return { text: studentChoiceLabel(form, ms), state: 'ok' };
}

// The line an administrator checks while correcting a student request: "학번 10805 · 1학년
// 신재생에너지과 1반 5번".
export function studentChoiceLabel(choice, ms = Date.now()) {
  const year = schoolYearOf(ms);
  const grade = gradeOf(choice.grade);
  const entry = grade ? schoolClassByCode(year, grade, choice.section) : null;
  if (!entry) return '학년과 학과·반을 골라 주세요.';
  const number = attendanceNumber(choice.number);
  return number
    ? '학번 ' +
        composeStudentNumber(grade, entry.code, number) +
        ' · ' +
        grade +
        '학년 ' +
        entry.label +
        ' ' +
        number +
        '번'
    : grade + '학년 ' + entry.label + ' · 출석번호를 확인해 주세요.';
}

function field(id, label, control, note = '') {
  return (
    `<div class="field first-login-field"><label for="first-login-${id}">${label}` +
    `</label>` +
    control +
    note +
    '</div>'
  );
}
function invalid(error, key) {
  return error?.field === key ? ' aria-invalid="true" aria-describedby="first-login-error"' : '';
}
function choiceSelect(key, value, disabled, error, placeholder, options) {
  return (
    `<select id="first-login-${key}" data-request-field="${key}"` +
    `${invalid(error, key)}${disabled ? ' disabled' : ''}>` +
    `<option value="">${placeholder}</option>` +
    options
      .map(
        ([option, title]) =>
          `<option value="${esc(option)}"${String(value) === String(option) ? ' selected' : ''}>` +
          `${esc(title)}</option>`,
      )
      .join('') +
    '</select>'
  );
}
const gradeOptions = SCHOOL_GRADES.map(value => [value, value + '학년']);
const classOptions = (year, grade) =>
  (gradeOf(grade) ? schoolClassesFor(year, gradeOf(grade)) || [] : []).map(entry => [
    entry.code,
    entry.label,
  ]);

function nameField(form, busy, error, label) {
  return field(
    'name',
    label,
    `<input id="first-login-name" type="text" data-request-field="name" ` +
      `value="${esc(form.name)}" maxlength="${NAME_MAX}" autocomplete="name" ` +
      `placeholder="예: 김하늘"${invalid(error, 'name')}${busy ? ' disabled' : ''}>`,
    '<p class="record-meta">외국 이름은 여권에 적힌 대로 적어도 돼요. ' +
      '60자까지, 쉼표와 괄호도 쓸 수 있어요.</p>' +
      `<p class="record-meta">${privacyText().nameNote}</p>`,
  );
}

// Student: 학년 → 학과·반 → 출석번호 → 본명. No entry year: the server derives it.
function studentFields(form, busy, error, ms) {
  const year = schoolYearOf(ms);
  if (!hasSchoolClassTable(year))
    return `<p class="access-note" id="first-login-no-table" role="status">${NO_TABLE_TEXT}</p>`;
  const grade = gradeOf(form.grade);
  const preview = numberPreview(form, ms);
  const numberInvalid = error?.field === 'number';
  return (
    field(
      'grade',
      '학년',
      choiceSelect('grade', form.grade, busy, error, '학년을 골라 주세요', gradeOptions),
    ) +
    field(
      'section',
      '학과·반',
      choiceSelect(
        'section',
        form.section,
        busy || !grade,
        error,
        grade ? '학과·반을 골라 주세요' : '학년을 먼저 골라 주세요',
        classOptions(year, grade),
      ),
    ) +
    field(
      'number',
      '출석번호',
      `<input id="first-login-number" type="text" inputmode="numeric" pattern="[0-9]*" ` +
        `maxlength="2" autocomplete="off" data-request-field="number" ` +
        `value="${esc(form.number)}"${numberInvalid ? ' aria-invalid="true"' : ''} ` +
        `aria-describedby="first-login-number-preview${numberInvalid ? ' first-login-error' : ''}"` +
        `${busy ? ' disabled' : ''}>`,
      `<p id="first-login-number-preview" class="first-login-preview" data-state="${preview.state}" ` +
        `aria-live="polite">${esc(preview.text)}</p>`,
    ) +
    nameField(form, busy, error, '이름 (본명)')
  );
}

function subjectBlock(form, index, busy, error, year) {
  const subject = form.subjects[index];
  const grade = gradeOf(subject.grade) || 1;
  const chosen = new Set(subject.classes);
  const nameKey = 'subjectName-' + index;
  const classKey = 'subjectClass-' + index;
  return (
    `<div class="first-login-subject" data-subject-index="${index}">` +
    '<div class="first-login-subject-head">' +
    field(
      nameKey,
      '과목 ' + (index + 1),
      `<input id="first-login-${nameKey}" type="text" data-request-field="subjectName" ` +
        `data-index="${index}" value="${esc(subject.name)}" maxlength="20" autocomplete="off" ` +
        `placeholder="예: 전기전자"${invalid(error, nameKey)}${busy ? ' disabled' : ''}>`,
    ) +
    (form.subjects.length > 1
      ? `<button type="button" class="button ghost small" id="first-login-subject-remove-${index}" ` +
        `data-request-action="subject-remove" data-id="${index}"${busy ? ' disabled' : ''}>` +
        '이 과목 빼기</button>'
      : '') +
    '</div>' +
    `<fieldset class="first-login-classes" id="first-login-${classKey}"${invalid(error, classKey)}>` +
    '<legend>이 과목을 수업하는 학급 (여러 개 고를 수 있어요)</legend>' +
    `<div class="first-login-grade-tabs" role="radiogroup" aria-label="과목 ${index + 1} 학년">` +
    SCHOOL_GRADES.map(
      value =>
        `<label class="first-login-pill">` +
        `<input type="radio" name="first-login-subject-grade-${index}" ` +
        `id="first-login-subjectGrade-${index}-${value}" data-request-field="subjectGrade" ` +
        `data-index="${index}" value="${value}"` +
        `${value === grade ? ' checked' : ''}${busy ? ' disabled' : ''}>` +
        `<span>${value}학년</span></label>`,
    ).join('') +
    '</div><div class="first-login-section-grid">' +
    (schoolClassesFor(year, grade) || [])
      .map(entry => {
        const key = grade + '-' + entry.code;
        return (
          `<label class="first-login-pill">` +
          `<input type="checkbox" id="first-login-class-${index}-${key}" ` +
          `data-request-field="subjectClass" data-index="${index}" value="${key}"` +
          `${chosen.has(key) ? ' checked' : ''}${busy ? ' disabled' : ''}>` +
          `<span>${esc(entry.label)}</span></label>`
        );
      })
      .join('') +
    '</div>' +
    `<p class="record-meta" id="first-login-class-summary-${index}">` +
    esc(
      chosen.size
        ? '고른 학급 · ' +
            sortClassKeys(chosen)
              .map(key => {
                const [g, code] = key.split('-').map(Number);
                return slotText({ grade: g, section: code }, year);
              })
              .join(', ')
        : '아직 고른 학급이 없어요.',
    ) +
    '</p></fieldset></div>'
  );
}

// Teacher: 이름 → 담임/비담임 → 담임 학급 → 과목마다 수업 학급 (또는 수업 학급 없음).
function teacherFields(form, busy, error, ms) {
  const year = schoolYearOf(ms);
  const table = hasSchoolClassTable(year);
  const homeroom = form.homeroomTeacher === 'yes';
  return (
    nameField(form, busy, error, '이름') +
    `<fieldset class="first-login-duty" id="first-login-homeroomTeacher"` +
    `${invalid(error, 'homeroomTeacher')}><legend>담임 여부</legend>` +
    '<div class="first-login-who" role="radiogroup" aria-label="담임 여부">' +
    [
      ['yes', '담임교사'],
      ['no', '비담임교사'],
    ]
      .map(
        ([value, label]) =>
          `<label class="first-login-pill">` +
          `<input type="radio" name="first-login-homeroom-teacher" ` +
          `id="first-login-homeroomTeacher-${value}" data-request-field="homeroomTeacher" ` +
          `value="${value}"${form.homeroomTeacher === value ? ' checked' : ''}` +
          `${busy ? ' disabled' : ''}><span>${label}</span></label>`,
      )
      .join('') +
    '</div>' +
    (homeroom
      ? table
        ? '<div class="first-login-row">' +
          field(
            'homeroomGrade',
            '담임 학년',
            choiceSelect('homeroomGrade', form.homeroomGrade, busy, error, '학년', gradeOptions),
          ) +
          field(
            'homeroomSection',
            '담임 학과·반',
            choiceSelect(
              'homeroomSection',
              form.homeroomSection,
              busy || !gradeOf(form.homeroomGrade),
              error,
              gradeOf(form.homeroomGrade) ? '학과·반' : '학년을 먼저 골라 주세요',
              classOptions(year, form.homeroomGrade),
            ),
          ) +
          '</div>'
        : `<p class="access-note">${NO_TABLE_TEXT}</p>`
      : '') +
    '</fieldset>' +
    '<fieldset class="first-login-subjects"><legend>수업하는 과목과 학급</legend>' +
    `<label class="first-login-check"><input type="checkbox" id="first-login-noSubjects" ` +
    `data-request-field="noSubjects"${form.noSubjects ? ' checked' : ''}` +
    `${busy ? ' disabled' : ''}><span>수업 학급 없음</span></label>` +
    (form.noSubjects
      ? ''
      : table
        ? form.subjects.map((_, index) => subjectBlock(form, index, busy, error, year)).join('') +
          `<button type="button" class="button secondary small" id="first-login-subject-add" ` +
          `data-request-action="subject-add"` +
          `${busy || form.subjects.length >= MAX_SUBJECTS ? ' disabled' : ''}>과목 더하기</button>` +
          '<p class="record-meta">과목은 5개까지, 과목마다 학급은 30개까지 고를 수 있어요.</p>'
        : `<p class="access-note">${NO_TABLE_TEXT}</p>`) +
    '</fieldset>' +
    '<p class="record-meta">상담 선생님처럼 담임·수업이 없으면 비담임교사와 ‘수업 학급 없음’을 골라 신청해요.</p>'
  );
}

// mode 'signup': a pending account (학생이에요 / 선생님이에요). mode 'update': an approved student
// or teacher corrects 내 학교 정보; the role stays what it is.
export function renderFirstLogin(state, ms = Date.now(), { mode = 'signup' } = {}) {
  const update = mode === 'update';
  const form = state.profile || blankProfileForm();
  const busy = state.busy || state.info?.busy;
  const error = state.profileError;
  const student = update ? state.role !== 'teacher' : form.who !== 'teacher';
  const kind = student ? 'student-role' : 'teacher-role';
  const noTable = student && !hasSchoolClassTable(schoolYearOf(ms));
  return (
    '<div class="first-login" role="group" aria-labelledby="first-login-title">' +
    (update
      ? '<h3 id="first-login-title">내 학교 정보 고치기</h3>' +
        '<p class="muted">고친 정보는 관리자가 확인한 뒤에 바뀌어요. ' +
        '그동안 지금 권한과 학급은 그대로예요. 반이 바뀌는 일은 학급 이동 절차로 따로 처리돼요.</p>'
      : '<h3 id="first-login-title">처음 오셨네요</h3>' +
        '<p class="muted">아래 내용을 적어 보내면 관리자가 확인하고 승인해요. ' +
        '승인 전에는 권한과 학급이 바뀌지 않아요.</p>' +
        '<div class="first-login-who" role="radiogroup" aria-label="나는">' +
        [
          ['student', '학생이에요'],
          ['teacher', '선생님이에요'],
        ]
          .map(
            ([value, label]) =>
              `<label class="first-login-pill large">` +
              `<input type="radio" name="first-login-who" ` +
              `id="first-login-who-${value}" data-request-field="who" value="${value}"` +
              `${(value === 'teacher') !== student ? ' checked' : ''}` +
              `${busy ? ' disabled' : ''}><span>${label}</span></label>`,
          )
          .join('') +
        '</div>') +
    (student ? studentFields(form, busy, error, ms) : teacherFields(form, busy, error, ms)) +
    (error
      ? `<p id="first-login-error" class="form-error" role="alert">` + `${esc(error.message)}</p>`
      : '') +
    (!update && student && state.rosterAsk
      ? rosterAsk(busy) + '</div>'
      : '<div class="class-editor-actions">' +
        (update
          ? `<button type="button" class="button primary" id="school-info-submit" ` +
            `data-request-action="info-submit"${busy || noTable ? ' disabled' : ''}>` +
            '고친 정보 보내기</button>' +
            `<button type="button" class="button secondary" id="school-info-edit-cancel" ` +
            `data-request-action="info-edit-cancel"${busy ? ' disabled' : ''}>고치기 취소</button>`
          : `<button type="button" class="button primary" data-request-action="submit" ` +
            `data-kind="${kind}"${busy || noTable ? ' disabled' : ''}>승인 요청</button>`) +
        '</div></div>')
  );
}
// The roster did not confirm a student's signup (가입·승인 개편 v2, 2단계). It says nothing about
// which field or class: the student checks again or sends it as it is.
function rosterAsk(busy) {
  return (
    '<div class="first-login-roster" id="first-login-roster" role="group" tabindex="-1" ' +
    'aria-labelledby="first-login-roster-text">' +
    `<p id="first-login-roster-text">${ROSTER_UNCONFIRMED_TEXT}</p>` +
    '<div class="class-editor-actions">' +
    `<button type="button" class="button secondary" id="first-login-roster-recheck" ` +
    `data-request-action="roster-recheck"${busy ? ' disabled' : ''}>다시 확인하기</button>` +
    `<button type="button" class="button primary" id="first-login-roster-as-is" ` +
    `data-request-action="roster-as-is" data-kind="student-role"${busy ? ' disabled' : ''}>` +
    '그대로 승인 요청</button>' +
    '</div></div>'
  );
}

// Typing 출석번호 updates only its own line, so focus and Korean input stay put.
export function syncProfilePreview(root, state, ms = Date.now()) {
  const line = root?.querySelector?.('#first-login-number-preview');
  if (!line || !state.profile) return;
  const preview = numberPreview(state.profile, ms);
  line.textContent = preview.text;
  line.dataset.state = preview.state;
}

// The form filled from stored details, for 내 학교 정보 → 고칠 게 있어요.
export function formFromProfile(role, current, ms = Date.now()) {
  const form = blankProfileForm();
  const profile = current?.profile ?? null;
  if (role === 'teacher') {
    form.who = 'teacher';
    if (!profile) return form;
    // The roster keeps a teacher's name only; the homeroom comes from the class the teacher is
    // assigned to now, when there is exactly one and the table of this school year knows it.
    // Subject classes are not part of the status, so the teacher picks them again.
    const subjects = teacherSubjects(profile);
    const rooms = Array.isArray(current?.classes) ? current.classes : [];
    const year = schoolYearOf(ms);
    const room = rooms.length === 1 ? rooms[0] : null;
    const grade = room ? Number(room.grade) - 9 : 0;
    const code = room ? Number(room.section) : 0;
    const known =
      SCHOOL_GRADES.includes(grade) &&
      (room.year == null || Number(room.year) === year) &&
      Boolean(schoolClassByCode(year, grade, code));
    const homeroom = profile.homeroom || (known ? { grade, section: code } : null);
    return {
      ...form,
      name: profile.name || '',
      homeroomTeacher: homeroom ? 'yes' : rooms.length ? '' : 'no',
      homeroomGrade: homeroom ? String(homeroom.grade) : '',
      homeroomSection: homeroom ? String(homeroom.section) : '',
      noSubjects: false,
      subjects: subjects.length
        ? subjects.map(subject => ({
            name: subject.name,
            grade: String(subject.classes[0]?.grade || 1),
            classes: sortClassKeys(subject.classes.map(slot => slot.grade + '-' + slot.section)),
          }))
        : [blankSubject()],
    };
  }
  if (!profile) return form;
  return {
    ...form,
    name: profile.name || '',
    grade: profile.grade ? String(profile.grade) : '',
    section: profile.section ? String(profile.section) : '',
    number: profile.number ? String(profile.number) : '',
  };
}

// What the applicant sent, shown back on their own card and to the administrator.
export function profileSummary(kind, profile, ms = Date.now()) {
  if (!profile) return '';
  const year = profile.schoolYear || schoolYearOf(ms);
  if (kind === 'student-role')
    return [
      profile.name,
      profile.studentNumber ? '학번 ' + profile.studentNumber : '',
      studentClassLabel(profile, ms),
    ]
      .filter(Boolean)
      .join(' · ');
  const subjects = teacherSubjects(profile);
  return [
    profile.name,
    profile.homeroom ? '담임 ' + slotText(profile.homeroom, year) : '비담임',
    subjects.length
      ? subjects
          .map(
            subject =>
              subject.name +
              ' (' +
              subject.classes.map(slot => slotText(slot, year)).join(', ') +
              ')',
          )
          .join(' · ')
      : '수업 학급 없음',
  ]
    .filter(Boolean)
    .join(' · ');
}
