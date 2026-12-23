// First-login self-report (추가 기능 4, docs/ROLES_AND_FIRST_LOGIN_20261220.md). A pending
// account tells the administrator who it is. The answers are request data only: they never give
// a role or a class, and the administrator confirms them before anything changes.
import { escapeHtml as esc } from '../ui.js';
import { privacyText } from '../privacy-text.js';
import {
  MAX_SECTIONS,
  SCHOOL_GRADES,
  entryYearMismatch,
  entryYearRange,
  parseStudentNumber,
  schoolYearOf,
  studentNumberLabel,
} from '../school-roster.js';

export const blankProfileForm = () => ({
  who: 'student',
  name: '',
  entryYear: '',
  studentNumber: '',
  homeroom: false,
  homeroomGrade: '',
  homeroomSection: '',
  teaches: false,
  subjectName: '',
  subjectGrade: '1',
  subjectClasses: [],
});

const sections = Array.from({ length: MAX_SECTIONS }, (_, index) => index + 1);
const slotLabel = key => {
  const [grade, section] = key.split('-');
  return grade + '학년 ' + section + '반';
};

// The live line under the student number. Updated in place while typing (no redraw).
export function numberPreview(form, ms = Date.now()) {
  const text = String(form.studentNumber || '').trim();
  if (!text) return { text: '예: 20312 → 2학년 3반 12번', state: 'hint' };
  const parsed = parseStudentNumber(text);
  if (!parsed)
    return {
      text:
        text.length < 5
          ? '학번 다섯 자리를 적어 주세요.'
          : '학번을 다시 확인해 주세요. 첫 자리는 학년(1~3)이에요.',
      state: 'pending',
    };
  const year = Number(form.entryYear);
  const mismatch =
    year && entryYearMismatch({ entryYear: year, grade: parsed.grade }, ms)
      ? ' · 입학년도로 보면 ' +
        (schoolYearOf(ms) - year + 1) +
        '학년이에요. 맞다면 그대로 신청해도 돼요.'
      : '';
  return { text: studentNumberLabel(parsed) + mismatch, state: mismatch ? 'warn' : 'ok' };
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

function textInput(key, form, busy, error, extra = '') {
  return (
    `<input id="first-login-${key}" type="text" data-request-field="${key}" ` +
    `value="${esc(form[key])}" ${extra}${invalid(error, key)}${busy ? ' disabled' : ''}>`
  );
}

function choiceSelect(key, form, busy, error, placeholder, options) {
  return (
    `<select id="first-login-${key}" data-request-field="${key}"` +
    `${invalid(error, key)}${busy ? ' disabled' : ''}>` +
    `<option value="">${placeholder}</option>` +
    options
      .map(
        ([value, title]) =>
          `<option value="${value}"${String(form[key]) === String(value) ? ' selected' : ''}>` +
          `${title}</option>`,
      )
      .join('') +
    '</select>'
  );
}

function studentFields(form, busy, error, ms) {
  const { min, max } = entryYearRange(ms);
  const years = [];
  for (let year = max; year >= min; year--) years.push([year, year + '년']);
  const preview = numberPreview(form, ms);
  return (
    field(
      'entryYear',
      '입학년도',
      choiceSelect('entryYear', form, busy, error, '입학한 해를 골라 주세요', years),
    ) +
    field(
      'studentNumber',
      '학번 다섯 자리',
      `<input id="first-login-studentNumber" type="text" inputmode="numeric" pattern="[0-9]*" ` +
        `maxlength="5" autocomplete="off" data-request-field="studentNumber" ` +
        `value="${esc(form.studentNumber)}"${invalid(error, 'studentNumber')}` +
        ` aria-describedby="first-login-number-preview"${busy ? ' disabled' : ''}>`,
      `<p id="first-login-number-preview" class="first-login-preview" data-state="${preview.state}" ` +
        `aria-live="polite">${esc(preview.text)}</p>`,
    )
  );
}

function classChecks(form, busy, error) {
  const grade = Number(form.subjectGrade) || 1;
  const chosen = new Set(form.subjectClasses);
  return (
    `<fieldset class="first-login-classes"${invalid(error, 'subjectClass')}>` +
    '<legend>수업하는 학급 (여러 개 고를 수 있어요)</legend>' +
    '<div class="first-login-grade-tabs" role="radiogroup" aria-label="학년">' +
    SCHOOL_GRADES.map(
      value =>
        `<label class="first-login-pill">` +
        `<input type="radio" name="first-login-subject-grade" ` +
        `id="first-login-subjectGrade-${value}" data-request-field="subjectGrade" value="${value}"` +
        `${value === grade ? ' checked' : ''}${busy ? ' disabled' : ''}>` +
        `<span>${value}학년</span></label>`,
    ).join('') +
    '</div><div class="first-login-section-grid">' +
    sections
      .map(section => {
        const key = grade + '-' + section;
        return (
          `<label class="first-login-pill">` +
          `<input type="checkbox" id="first-login-class-${key}" ` +
          `data-request-field="subjectClass" value="${key}"${chosen.has(key) ? ' checked' : ''}` +
          `${busy ? ' disabled' : ''}><span>${section}반</span></label>`
        );
      })
      .join('') +
    '</div>' +
    (`<p class="record-meta" id="first-login-class-summary">` +
      `${
        chosen.size
          ? '고른 학급 · ' + esc(form.subjectClasses.map(slotLabel).join(', '))
          : '아직 고른 학급이 없어요.'
      }` +
      `</p>`) +
    '</fieldset>'
  );
}

function teacherFields(form, busy, error) {
  const grades = SCHOOL_GRADES.map(value => [value, value + '학년']);
  const sectionOptions = sections.map(value => [value, value + '반']);
  return (
    '<fieldset class="first-login-duty"><legend>맡은 일 (해당하는 것을 모두 골라 주세요)</legend>' +
    (`<label class="first-login-check">` + `<input type="checkbox" id="first-login-homeroom" `) +
    `data-request-field="homeroom"${form.homeroom ? ' checked' : ''}${busy ? ' disabled' : ''}>` +
    '<span>학급 담임이에요</span></label>' +
    (form.homeroom
      ? '<div class="first-login-row">' +
        field(
          'homeroomGrade',
          '담임 학년',
          choiceSelect('homeroomGrade', form, busy, error, '학년', grades),
        ) +
        field(
          'homeroomSection',
          '담임 반',
          choiceSelect('homeroomSection', form, busy, error, '반', sectionOptions),
        ) +
        '</div>'
      : '') +
    (`<label class="first-login-check">` + `<input type="checkbox" id="first-login-teaches" `) +
    `data-request-field="teaches"${form.teaches ? ' checked' : ''}${busy ? ' disabled' : ''}>` +
    '<span>교과를 가르쳐요 (교과 담임)</span></label>' +
    (form.teaches
      ? field(
          'subjectName',
          '과목',
          textInput(
            'subjectName',
            form,
            busy,
            error,
            'maxlength="20" autocomplete="off" placeholder="예: 전기전자"',
          ),
        ) + classChecks(form, busy, error)
      : '') +
    '<p class="record-meta">상담 선생님처럼 담임·교과가 아니면 이름만 적고 신청해도 돼요.</p>' +
    '</fieldset>'
  );
}

export function renderFirstLogin(state, ms = Date.now()) {
  const form = state.profile || blankProfileForm();
  const { busy } = state;
  const error = state.profileError;
  const student = form.who !== 'teacher';
  const kind = student ? 'student-role' : 'teacher-role';
  return (
    '<div class="first-login" role="group" aria-labelledby="first-login-title">' +
    '<h3 id="first-login-title">처음 오셨네요</h3>' +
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
    '</div>' +
    field(
      'name',
      '이름',
      textInput(
        'name',
        form,
        busy,
        error,
        'maxlength="20" autocomplete="name" placeholder="예: 김하늘"',
      ),
      `<p class="record-meta">${privacyText().nameNote}</p>`,
    ) +
    (student ? studentFields(form, busy, error, ms) : teacherFields(form, busy, error)) +
    (error
      ? `<p id="first-login-error" class="form-error" role="alert">` + `${esc(error.message)}</p>`
      : '') +
    '<div class="class-editor-actions">' +
    `<button type="button" class="button primary" data-request-action="submit" data-kind="${kind}"` +
    `${busy ? ' disabled' : ''}>${student ? '학생 이용 신청' : '교사 역할 신청'}</button>` +
    '</div></div>'
  );
}

// Typing in the student number updates only its own line, so focus and Korean input stay put.
export function syncProfilePreview(root, state, ms = Date.now()) {
  const line = root?.querySelector?.('#first-login-number-preview');
  if (!line || !state.profile) return;
  const preview = numberPreview(state.profile, ms);
  line.textContent = preview.text;
  line.dataset.state = preview.state;
}

// What the applicant sent, shown back on their own pending card and to the administrator.
export function profileSummary(kind, profile) {
  if (!profile) return '';
  if (kind === 'student-role')
    return [
      profile.name,
      studentNumberLabel(profile),
      profile.entryYear ? profile.entryYear + '년 입학' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  const parts = [profile.name];
  if (profile.homeroom)
    parts.push('담임 ' + profile.homeroom.grade + '학년 ' + profile.homeroom.section + '반');
  if (profile.subject)
    parts.push(
      '교과 ' +
        profile.subject.name +
        ' (' +
        profile.subject.classes.map(item => item.grade + '-' + item.section).join(', ') +
        ')',
    );
  if (!profile.homeroom && !profile.subject) parts.push('담임·교과 없음');
  return parts.join(' · ');
}
