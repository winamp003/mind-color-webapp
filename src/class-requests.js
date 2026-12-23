import { apiEndpoint } from './api.js';
import {
  MAX_SUBJECTS,
  MAX_SUBJECT_CLASSES,
  classFits,
  findClass,
  normalizeName,
  normalizeSubject,
  requestProfile,
  schoolYearOf,
  studentProfile,
  teacherProfile,
  teacherSubjects,
} from './school-roster.js';
import { hasSchoolClassTable, schoolClassByCode } from './school-classes.js';
import {
  NO_TABLE_TEXT,
  ROSTER_UNCONFIRMED_TEXT,
  attendanceNumber,
  blankProfileForm,
  blankSubject,
  formFromProfile,
  sortClassKeys,
  studentChoiceLabel,
  syncProfilePreview,
} from './views/first-login.js';
import { blankSchoolInfo, schoolInfoShown } from './views/school-info.js';

const errors = {
  AUTH_REQUIRED: '권한이 달라졌을 수 있어요. 권한을 다시 확인하거나 다시 로그인해 주세요.',
  NOT_ALLOWED: '현재 계정에서는 이 신청을 처리할 수 없어요.',
  REQUEST_PENDING: '이미 처리 중인 신청이 있어요. 신청 상태를 새로고침해 주세요.',
  REQUEST_NOT_FOUND: '신청 내역을 확인할 수 없어요.',
  REQUEST_CLOSED: '이미 처리하거나 취소한 신청이에요. 신청 상태를 새로고침해 주세요.',
  CONSENT_WITHDRAWAL_REQUIRED:
    '학생이 이전 학급의 자동 공유와 공유·제출 동의를 먼저 철회해야 이동할 수 있어요.',
  MEMBERSHIP_MISMATCH: '현재 소속 정보가 일치하지 않아요. 관리자가 학급 배정을 확인해 주세요.',
  STALE_REQUEST:
    '신청 당시와 정보가 달라졌어요. 현재 상태를 확인하고 필요하면 반려 후 다시 신청해 주세요.',
  CLASS_CHANGED: '학급 정보가 바뀌었어요. 다시 검토해 주세요.',
  ACCOUNT_CHANGE_BUSY: '다른 관리 작업이 진행 중이에요. 완료 후 다시 검토해 주세요.',
  VERIFY_REQUIRED: '처리 결과 확인이 필요해요. 다시 신청하지 말고 관리 이력을 확인해 주세요.',
  APPROVAL_LOCKED: '다른 관리 작업이 진행 중이에요. 잠시 뒤 다시 승인해 주세요.',
  NOT_PENDING: '이미 승인됐거나 승인 대기 계정이 아니에요. 신청 상태를 새로고침해 주세요.',
  TARGET_CHANGED: '신청한 계정 정보가 바뀌었어요. 다시 검토해 주세요.',
  ADMIN_REQUIRED: '관리자 권한을 다시 확인해 주세요. 필요하면 다시 로그인해 주세요.',
  CLASS_NOT_FOUND: '고른 학급이 없거나 운영이 끝났어요. 학급을 다시 골라 주세요.',
  CLASS_REQUIRED:
    '학급 확인이 필요해요. 학생의 학급을 고르고 ‘이 학급으로 연결할게요’를 확인해 주세요. 맞는 학급이 없으면 학급 메뉴의 학급 확인에서 먼저 만들어 주세요.',
  CLASS_MISMATCH:
    '고른 학급이 신청한 학년·학과·반과 맞지 않거나 연결 확인이 없어요. 학급을 다시 고르고 ‘이 학급으로 연결할게요’를 확인해 주세요.',
  CLASS_MOVE_LATER:
    '반이 바뀌는 변경은 여기서 승인하지 않아요. 반 이동은 학급 메뉴의 이동 절차로 해 주세요.',
  SUBJECT_LIMIT:
    '과목은 5개까지 둘 수 있어요. 교사 업무 메뉴에서 과목을 정리한 뒤 다시 승인해 주세요.',
  PROFILE_MISSING: '저장된 학교 정보가 없어요. ‘고칠 게 있어요’로 정보를 보내 주세요.',
  CLASS_TABLE_MISSING:
    '이번 학년도 학급표가 아직 없어 학급을 고를 수 없어요. 관리자에게 알려 주세요.',
  SUBJECT_CLASS_LIMIT:
    '한 과목의 수업 학급은 30개까지예요. 교사 업무 메뉴에서 수업 학급을 정리한 뒤 다시 승인해 주세요.',
  REFRESH_REQUIRED: '화면이 예전 버전이에요. 페이지를 새로고침한 뒤 다시 해 주세요.',
  BULK_STUDENTS_ONLY: '한꺼번에 승인은 학생 신청만 할 수 있어요.',
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
  ROSTER_CHANGED:
    '학생 명렬이 바뀌었어요. 바뀐 명렬과 다시 맞춰 봤어요. 확인하고 다시 승인해 주세요.',
  ROSTER_TAKEN: '이 학번은 이미 다른 계정이 쓰고 있어요. 먼저 계정을 정리해야 승인할 수 있어요.',
  ROSTER_CHECK_REQUIRED:
    '명렬과 다른 점이 있어요. 확인한 뒤 ‘명렬과 다른 점을 확인했어요’를 체크해 주세요.',
  ROSTER_LIMIT: '명렬을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.',
};
// A student's signup the roster did not confirm (가입·승인 개편 v2, 2단계). Never which field, never
// another class: the student checks again or sends it as it is for the administrator to check.
export { ROSTER_UNCONFIRMED_TEXT };
// The administrator checks every match but an exact one; another account's number is never
// approved by a check (same rule as server/roster-match.mjs, which the browser does not load).
export const rosterNeedsCheck = match =>
  Boolean(match) && (!['match', 'no-roster'].includes(match.status) || match.ambiguous === true);
const ROSTER_STATUSES = [
  'match',
  'number',
  'other-class',
  'similar',
  'not-found',
  'left',
  'check',
  'no-roster',
  'taken',
];
// A match as the server sent it, or null when it is not one.
function rosterOf(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    !ROSTER_STATUSES.includes(value.status) ||
    typeof value.version !== 'string'
  )
    return null;
  return {
    status: value.status,
    ambiguous: value.ambiguous === true,
    version: value.version,
    candidates: Array.isArray(value.candidates) ? value.candidates.slice(0, 5) : [],
  };
}
// Approving a self-reported signup may leave the reason empty; this is what the applicant sees.
export const DEFAULT_APPROVAL_REASON = '입력한 학교 정보 확인';
const followUpLabels = {
  roster: '이름·학번 저장',
  classroom: '학급 배정',
  subjects: '수업 학급 등록',
};
const followUpHelp = {
  roster: '교사 업무·동의서 화면에서 이름이 비어 보일 수 있어요.',
  classroom: '학급 메뉴에서 직접 배정해 주세요.',
  subjects: '교사 업무 메뉴에서 수업 학급을 다시 등록해 주세요.',
};
// A teacher has no 학번: their roster step is only the name.
export function followUpMessage(result, role = 'student') {
  if (!result || typeof result !== 'object') return '';
  const label = key => (key === 'roster' && role === 'teacher' ? '이름 저장' : followUpLabels[key]);
  const entries = Object.entries(result).filter(([key]) => followUpLabels[key]);
  const done = entries.filter(([, value]) => value === 'done').map(([key]) => label(key));
  const failed = entries.filter(([, value]) => value !== 'done').map(([key]) => key);
  return (
    (done.length ? ' ' + done.join('·') + '까지 마쳤어요.' : '') +
    failed.map(key => ' ' + label(key) + '은 하지 못했어요. ' + followUpHelp[key]).join('')
  );
}
// The same plan always gives the same text, whatever order the server wrote its keys in.
const canonical = value =>
  Array.isArray(value)
    ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object'
      ? '{' +
        Object.keys(value)
          .sort()
          .map(key => JSON.stringify(key) + ':' + canonical(value[key]))
          .join(',') +
        '}'
      : JSON.stringify(value ?? null);
const slotOf = key => {
  const [grade, section] = String(key).split('-').map(Number);
  return { grade, section };
};
const subjectKey = name => name.toLocaleLowerCase('ko-KR').replace(/\s+/g, '');

// The first-login form (or a 내 학교 정보 correction) as the profile the server checks
// (src/school-roster.js). Students send 학년, 학급 코드 and 출석번호; never an entry year.
export function profileRequest(form) {
  if (form.who === 'teacher')
    return {
      kind: 'teacher-role',
      profile: {
        name: form.name,
        homeroom:
          form.homeroomTeacher === 'yes'
            ? { grade: Number(form.homeroomGrade), section: Number(form.homeroomSection) }
            : null,
        subjects: form.noSubjects
          ? []
          : form.subjects.map(subject => ({
              name: subject.name,
              classes: subject.classes.map(slotOf),
            })),
      },
    };
  return {
    kind: 'student-role',
    profile: {
      grade: Number(form.grade),
      section: Number(form.section),
      number: attendanceNumber(form.number) ?? 0,
      name: form.name,
    },
  };
}
// The first problem in the form, with the field to focus. Null when the server would accept it.
export function profileProblem(form, ms = Date.now()) {
  const teacher = form.who === 'teacher';
  const table = hasSchoolClassTable(schoolYearOf(ms));
  const nameProblem = () =>
    !String(form.name ?? '').trim()
      ? { field: 'name', message: '이름을 적어 주세요.' }
      : !normalizeName(form.name)
        ? {
            field: 'name',
            message: '이름은 글자로 60자까지 적을 수 있어요. 쉼표와 괄호도 쓸 수 있어요.',
          }
        : null;
  if (teacher) {
    const problem = nameProblem();
    if (problem) return problem;
    if (!['yes', 'no'].includes(form.homeroomTeacher))
      return { field: 'homeroomTeacher', message: '담임교사인지 비담임교사인지 골라 주세요.' };
    if (form.homeroomTeacher === 'yes') {
      if (!table)
        return {
          field: 'homeroomTeacher',
          message: NO_TABLE_TEXT + ' 지금은 비담임교사로 신청해 주세요.',
        };
      if (!form.homeroomGrade)
        return { field: 'homeroomGrade', message: '담임 학급의 학년을 골라 주세요.' };
      if (!form.homeroomSection)
        return { field: 'homeroomSection', message: '담임 학급의 학과·반을 골라 주세요.' };
    }
    if (!form.noSubjects) {
      if (!table)
        return {
          field: 'noSubjects',
          message: NO_TABLE_TEXT + ' 지금은 ‘수업 학급 없음’으로 신청해 주세요.',
        };
      if (form.subjects.length > MAX_SUBJECTS)
        return { field: 'subjectName-0', message: '과목은 5개까지 적을 수 있어요.' };
      const seen = new Set();
      for (const [index, subject] of form.subjects.entries()) {
        const name = normalizeSubject(subject.name);
        if (!String(subject.name ?? '').trim())
          return {
            field: 'subjectName-' + index,
            message: '과목 이름을 적어 주세요. 수업이 없으면 ‘수업 학급 없음’을 골라 주세요.',
          };
        if (!name)
          return { field: 'subjectName-' + index, message: '과목 이름은 20자까지 적을 수 있어요.' };
        if (seen.has(subjectKey(name)))
          return {
            field: 'subjectName-' + index,
            message: '같은 과목을 두 번 적었어요. 한 과목에 학급을 모아 주세요.',
          };
        seen.add(subjectKey(name));
        if (!subject.classes.length)
          return {
            field: 'subjectClass-' + index,
            message: name + ' 수업 학급을 하나 이상 골라 주세요.',
          };
        if (subject.classes.length > MAX_SUBJECT_CLASSES)
          return {
            field: 'subjectClass-' + index,
            message: '과목마다 수업 학급은 30개까지 고를 수 있어요.',
          };
      }
    }
  } else {
    if (!table) return { field: 'grade', message: NO_TABLE_TEXT };
    if (!form.grade) return { field: 'grade', message: '학년을 골라 주세요.' };
    if (!form.section) return { field: 'section', message: '학과·반을 골라 주세요.' };
    if (!attendanceNumber(form.number))
      return { field: 'number', message: '출석번호를 1부터 99까지 숫자로 적어 주세요.' };
    const problem = nameProblem();
    if (problem) return problem;
  }
  const { kind, profile } = profileRequest(form);
  return requestProfile(kind, profile, ms)
    ? null
    : { field: teacher ? 'name' : 'section', message: '입력한 내용을 다시 확인해 주세요.' };
}

// Administrator review of a self-reported signup or a 학교 정보 변경 요청 (가입·승인 개편 v2
// 1단계). A profile-update carries the requester's role in currentRole.
const reviewKinds = ['student-role', 'teacher-role', 'profile-update'];
export const profileRoleOf = row =>
  row?.kind === 'profile-update' ? row.currentRole : row?.kind?.split('-')[0];
// The class slot a request is placed by: the student's 학년·학급 코드 (as corrected) or the
// teacher's homeroom.
function requestSlot(row, choice) {
  if (profileRoleOf(row) === 'student') {
    const grade = Number(choice.grade),
      section = Number(choice.section);
    return [1, 2, 3].includes(grade) && Number.isInteger(section) && section > 0
      ? { grade, section }
      : null;
  }
  const homeroom = row.profile?.homeroom;
  return homeroom ? { grade: homeroom.grade, section: homeroom.section } : null;
}
// The classes an administrator may connect for a slot: active classes of this school year, or
// with no year, that have the same grade and class code.
export function classChoices(classes, slot, ms = Date.now()) {
  if (!slot) return [];
  const year = schoolYearOf(ms);
  return (classes || []).filter(
    item => classFits(item, slot) && (!item.year || item.year === year),
  );
}
// Anything but the one exact match of this school year is connected only after the administrator
// confirms it (이 학급으로 연결할게요).
export function classNeedsConfirm(classes, slot, classId, ms = Date.now()) {
  if (!classId) return false;
  const found = findClass(classes, slot, ms);
  return !(found.status === 'matched' && found.classId === classId);
}
export const requestPlacement = (row, choice, classes, ms = Date.now()) =>
  findClass(classes, requestSlot(row, choice), ms);
// The administrator's editable copy of a self-reported request, with the suggested classes.
function choiceFor(row) {
  const { profile, suggestion } = row;
  const classId =
    row.kind !== 'profile-update' && suggestion?.status === 'matched'
      ? suggestion.classId || ''
      : '';
  if (profileRoleOf(row) === 'student')
    return {
      grade: profile.grade ? String(profile.grade) : '',
      section: profile.section ? String(profile.section) : '',
      number: profile.number ? String(profile.number) : '',
      name: profile.name || '',
      entryYear: profile.entryYear ? String(profile.entryYear) : '',
      entryYearTouched: false,
      classId,
      classConfirmed: false,
      editing: false,
      // The roster match of the details as shown (null once the administrator changes them, until
      // the next preview matches them again), the stamp of the list's match, and the check.
      ...(row.kind === 'student-role' ? rosterChoice(row) : {}),
    };
  const subjects = teacherSubjects(profile);
  const suggested = (subject, index) =>
    suggestion?.subjects?.[index]?.name === subject.name
      ? suggestion.subjects[index].classIds || []
      : subjects.length === 1 && !suggestion?.subjects
        ? suggestion?.subjectClassIds || []
        : [];
  return {
    name: profile.name || '',
    classId,
    classConfirmed: false,
    subjects: subjects.map((subject, index) => ({
      name: subject.name,
      classIds: [...suggested(subject, index)],
    })),
    editing: false,
  };
}
const rosterChoice = row => {
  const match = rosterOf(row.rosterMatch);
  return {
    rosterMatch: match,
    rosterBase: match?.version ?? null,
    rosterConfirmed: false,
    rosterEdited: false,
  };
};
// The roster the administrator saw goes with a preview and an approval, and the check with it.
const withRoster = (extras, choice) => {
  if (choice.rosterMatch?.version) {
    extras.rosterVersion = choice.rosterMatch.version;
    if (choice.rosterConfirmed) extras.rosterConfirmed = true;
  }
  return extras;
};
const withClass = (extras, choice) => {
  if (choice.classId) {
    extras.classId = choice.classId;
    if (choice.classConfirmed) extras.classConfirmed = true;
  }
  return extras;
};
// What the administrator confirms with a preview or an approval: always the reviewed profile
// (the server refuses a profiled request without it). Null when an edit is invalid. A student's
// entry year goes only when the administrator changed it (repeaters, transfers). A profile-update
// sends nothing else: it never changes a class or a duty.
export function approvalExtras(row, choice, ms = Date.now()) {
  if (!row?.profile || !choice || !reviewKinds.includes(row.kind)) return null;
  const update = row.kind === 'profile-update';
  if (profileRoleOf(row) === 'student') {
    const profile = {
      grade: Number(choice.grade),
      section: Number(choice.section),
      number: attendanceNumber(choice.number),
      name: choice.name,
    };
    if (choice.entryYearTouched) profile.entryYear = Number(choice.entryYear);
    if (!studentProfile(profile, ms, { admin: true })) return null;
    return update ? { profile } : withRoster(withClass({ profile }, choice), choice);
  }
  if (profileRoleOf(row) !== 'teacher') return null;
  const profile = {
    name: choice.name,
    homeroom: row.profile.homeroom
      ? { grade: row.profile.homeroom.grade, section: row.profile.homeroom.section }
      : null,
    subjects: teacherSubjects(row.profile).map(subject => ({
      name: subject.name,
      classes: subject.classes.map(({ grade, section }) => ({ grade, section })),
    })),
  };
  if (!teacherProfile(profile, ms)) return null;
  if (update) return { profile };
  const extras = withClass({ profile }, choice);
  // Every subject of the profile goes, by name; one left without classes is not registered.
  if (profile.subjects.length)
    extras.subjects = profile.subjects.map((subject, index) => ({
      name: subject.name,
      classIds: [...(choice.subjects?.[index]?.classIds || [])],
    }));
  return extras;
}
// Why a reviewed request cannot be previewed yet, with what to focus. A student needs a class;
// a class that is not the one exact match needs the administrator's confirmation.
export function choiceProblem(row, choice, classes = [], ms = Date.now()) {
  const student = profileRoleOf(row) === 'student';
  if (!approvalExtras(row, choice, ms))
    return {
      field: 'edit',
      message: student
        ? '고친 학년·학과·반·출석번호·이름을 다시 확인해 주세요.'
        : '고친 이름을 다시 확인해 주세요. 신청한 학급이 올해 학급표에 없으면 반려하고 다시 신청하게 해 주세요.',
    };
  if (row.kind === 'profile-update') return null;
  // A student goes into a class, and a homeroom teacher into the homeroom class (the duty comes
  // only with an approved class).
  if (!choice.classId && (student || row.profile.homeroom))
    return {
      field: 'class',
      message:
        (student ? '배정할 학급을 골라 주세요.' : '담임 학급을 골라 주세요.') +
        ' 맞는 학급이 없으면 학급 메뉴의 학급 확인에서 먼저 만들어 주세요.',
    };
  if (
    choice.classId &&
    !choice.classConfirmed &&
    classNeedsConfirm(classes, requestSlot(row, choice), choice.classId, ms)
  )
    return { field: 'confirm', message: '이 학급으로 연결할지 확인해 주세요.' };
  if (student && choice.rosterMatch?.status === 'taken')
    return { field: 'roster', message: errors.ROSTER_TAKEN };
  if (student && rosterNeedsCheck(choice.rosterMatch) && !choice.rosterConfirmed)
    return { field: 'roster', message: errors.ROSTER_CHECK_REQUIRED };
  return null;
}
const messages = {
  submit: '신청을 접수했어요. 관리자 승인 전에는 권한과 학급이 바뀌지 않아요.',
  cancel: '신청을 취소했어요.',
  approve: '승인을 완료했어요.',
  reject: '신청을 반려했어요.',
};
const infoMessages = {
  'info-confirm': '학교 정보를 확인했어요. 고마워요.',
  'info-submit': '고친 정보를 보냈어요. 관리자가 확인하기 전에는 지금 권한과 학급이 그대로예요.',
  'info-cancel': '고친 정보 신청을 취소했어요.',
};
const initial = role => ({
  role,
  loaded: false,
  busy: false,
  requests: [],
  assigned: [],
  classes: [],
  reasons: {},
  grade: '',
  fromClassId: '',
  toClassId: '',
  preview: null,
  error: '',
  message: '',
  profile: blankProfileForm(),
  profileError: null,
  choices: {},
  selected: [],
  bulk: null,
  bulkReason: '',
  info: blankSchoolInfo(),
  // The roster did not confirm the student's signup: 다시 확인하기 / 그대로 승인 요청.
  rosterAsk: false,
});
const textFields = ['reason', 'name', 'number', 'subjectName', 'bulkReason'];
const editFields = ['edit-name', 'edit-number'];
const classFields = ['grade', 'toClassId', 'fromClassId'];
const profileFields = [
  'who',
  'grade',
  'section',
  'homeroomTeacher',
  'homeroomGrade',
  'homeroomSection',
  'noSubjects',
  'subjectGrade',
  'subjectClass',
];
const adminFields = [
  'select',
  'choice-class',
  'choice-confirm',
  'choice-subject',
  'edit-grade',
  'edit-section',
  'edit-entryYear',
  'choice-roster',
];
const BULK_LIMIT = 25;
const approvedRole = role => ['student', 'teacher'].includes(role);
// The profile form is open for a pending account and while an approved user corrects 내 학교 정보.
const formOpen = current =>
  current.role === 'pending' || (approvedRole(current.role) && current.info.editing);
// The 내 학교 정보 answer of the server: this school year, whether it has a class table, whether
// this year's details were confirmed, the stored details of this school year with the assigned
// classes (or null), and a waiting profile-update (or null).
function infoResult(result) {
  const year = result?.schoolYear;
  const current = result?.current ?? null;
  const pending = result?.pending ?? null;
  if (
    !Number.isInteger(year) ||
    typeof result.confirmed !== 'boolean' ||
    typeof result.hasTable !== 'boolean' ||
    (current !== null &&
      (typeof current !== 'object' ||
        typeof current.profile !== 'object' ||
        !current.profile ||
        !Array.isArray(current.classes))) ||
    (pending !== null && (typeof pending !== 'object' || typeof pending.id !== 'string'))
  )
    throw Error('INVALID_RESULT');
  return {
    schoolYear: year,
    hasTable: result.hasTable,
    confirmed: result.confirmed,
    current: current && { profile: current.profile, classes: current.classes },
    pending: pending && {
      id: pending.id,
      profile: pending.profile || null,
      createdAt: pending.createdAt ?? null,
    },
  };
}
// The 내 학교 정보 card goes first on the page while it is showing.
export const schoolInfoFirst = state => approvedRole(state?.role) && schoolInfoShown(state.info);

export function createClassRequestsController({
  getToken,
  onChange,
  onApplied,
  onAssigned,
  onDenied,
  send = fetch,
  now = Date.now,
}) {
  let state = initial(null);
  const reset = (role = null) => {
    state = initial(role);
  };
  async function call(current, body) {
    const token = await getToken();
    if (current !== state) return;
    const response = await send(apiEndpoint('class-requests'), {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(Error('REQUEST_FAILED'), {
        code: data.code,
        status: response.status,
        roster: rosterOf(data.roster),
      });
    return data;
  }
  // Keeps what the user was typing or choosing across a list reload.
  function carry(current, result) {
    const pending = result.requests.filter(row => row.status === 'pending');
    const reasons = Object.fromEntries(
      pending.filter(row => current.reasons[row.id]).map(row => [row.id, current.reasons[row.id]]),
    );
    const rosterMoved = new Set();
    const choices = Object.fromEntries(
      pending
        .filter(row => row.profile && reviewKinds.includes(row.kind))
        .map(row => {
          const choice = current.choices[row.id];
          if (!choice) return [row.id, choiceFor(row)];
          if (row.kind === 'student-role' && refreshRoster(choice, row)) rosterMoved.add(row.id);
          return [row.id, choice];
        }),
    );
    const classes = Array.isArray(result.classes) ? result.classes : [];
    const bulkable = new Set(
      pending
        .filter(
          row =>
            row.kind === 'student-role' &&
            choices[row.id] &&
            !choiceProblem(row, choices[row.id], classes, now()),
        )
        .map(row => row.id),
    );
    return {
      reasons,
      choices,
      selected: current.selected.filter(id => bulkable.has(id) && !rosterMoved.has(id)),
      profile: current.profile,
      bulkReason: current.bulkReason,
      info: current.info,
    };
  }
  // A new roster (another stamp) or a new match leaves nothing checked from before: the match, the
  // administrator's check and the bulk selection. True when that happened.
  function refreshRoster(choice, row) {
    const match = rosterOf(row.rosterMatch);
    const moved = (match?.version ?? null) !== choice.rosterBase;
    const shown = choice.rosterEdited ? choice.rosterMatch : match;
    const changed = moved || canonical(shown) !== canonical(choice.rosterMatch);
    if (!changed) return false;
    Object.assign(choice, {
      rosterMatch: choice.rosterEdited ? null : match,
      rosterBase: match?.version ?? null,
      rosterConfirmed: false,
    });
    return true;
  }
  async function reload(current, action) {
    const result = await call(current, { action: current.role === 'admin' ? 'list' : 'mine' });
    if (current !== state) return false;
    if (result?.role !== current.role || !Array.isArray(result.requests))
      throw Error('INVALID_RESULT');
    if (action === 'refresh' && approvedRole(current.role)) {
      await onAssigned?.(result.assigned);
      if (current !== state) return false;
    }
    Object.assign(current, initial(current.role), result, carry(current, result), {
      loaded: true,
    });
    return true;
  }
  async function act(action, id, kind, { silent = false } = {}) {
    const current = state,
      admin = current.role === 'admin';
    if (typeof action !== 'string') return;
    if (action.startsWith('info-')) return infoTool(current, action);
    if (action === 'subject-add' || action === 'subject-remove')
      return subjectTool(current, action, id);
    if (action === 'roster-recheck') {
      if (current.role !== 'pending' || current.busy) return;
      current.rosterAsk = false;
      return onChange('roster-recheck');
    }
    if (action === 'roster-as-is') {
      if (current.role !== 'pending' || !current.rosterAsk) return;
      return act('submit', 'as-is', 'student-role');
    }
    if (!current.role || current.busy || (!current.loaded && action !== 'refresh')) return;
    if (['edit', 'select-all', 'bulk-preview', 'bulk-approve', 'bulk-cancel'].includes(action))
      return adminTool(current, action, id);
    const preview = current.preview;
    Object.assign(current, { message: '', error: '', preview: null, profileError: null });
    if (action === 'submit') current.rosterAsk = false;
    if (action === 'back') return onChange('back', id);
    const body = { action };
    const row = current.requests.find(item => item.id === id);
    if (action === 'submit') {
      body.kind = kind;
      if (kind.endsWith('-role')) {
        // The first-login self-report goes with the signup. It is checked again on the server.
        const form = { ...current.profile, who: kind === 'teacher-role' ? 'teacher' : 'student' };
        const problem = profileProblem(form, now());
        if (problem) {
          current.profileError = problem;
          return onChange('profile', problem.field);
        }
        body.profile = profileRequest(form).profile;
        // 그대로 승인 요청 after the roster did not confirm it: taken for the administrator to check.
        if (kind === 'student-role' && id === 'as-is') body.asIs = true;
      } else body.toClassId = current.toClassId;
      if (kind.endsWith('-move'))
        body.fromClassId =
          current.role === 'student' ? current.assigned[0]?.id : current.fromClassId;
    } else if (action !== 'refresh') body.id = id;
    let extras = null;
    if (action === 'preview' && admin && row?.profile && reviewKinds.includes(row.kind)) {
      current.choices[id] ||= choiceFor(row);
      const choice = current.choices[id];
      const problem = choiceProblem(row, choice, current.classes, now());
      if (problem) {
        if (problem.field === 'edit') choice.editing = true;
        current.error = problem.message;
        return onChange('choice', id + ':' + problem.field);
      }
      extras = approvalExtras(row, choice, now());
      Object.assign(body, extras);
    }
    if (action === 'approve' || action === 'reject') {
      body.reason =
        current.reasons[id]?.trim() ||
        (action === 'approve' && row?.profile ? DEFAULT_APPROVAL_REASON : '');
      if (!body.reason) {
        current.preview = preview;
        current.error = '신청자에게 전달할 처리 사유를 입력해 주세요.';
        return onChange('reason', id);
      }
      if (action === 'approve') {
        if (preview?.request.id !== id) return;
        body.review = preview.review;
        if (preview.extras) Object.assign(body, preview.extras);
      }
    }
    current.busy = true;
    onChange();
    let committed = false,
      notes = '',
      focusNext = '',
      focusId = id;
    try {
      if (action !== 'refresh') {
        const result = await call(current, body);
        if (current !== state) return;
        if (action === 'preview') {
          current.preview = extras ? { ...result, extras } : result;
          // The preview matched the details with the latest roster: the card shows that match.
          const fresh = rosterOf(result?.plan?.roster);
          if (fresh && current.choices[id]) current.choices[id].rosterMatch = fresh;
          return;
        }
        if (result?.ok !== true) throw Error('UNCONFIRMED');
        committed = true;
        notes = followUpMessage(
          result.followUps,
          kind?.startsWith('teacher') ? 'teacher' : 'student',
        );
        if (admin) onApplied(kind);
      }
      if (!(await reload(current, action))) return;
      current.message = (messages[action] || '') + notes;
    } catch (error) {
      if (current !== state) return;
      if (admin && [401, 403].includes(error.status)) return onDenied();
      // The roster did not confirm the signup: no request was made, the student decides.
      if (error.code === 'ROSTER_UNCONFIRMED' && action === 'submit' && !committed) {
        current.rosterAsk = true;
        focusNext = 'roster-ask';
        return;
      }
      // A refused preview carries the current roster match of the details the administrator sent.
      if (admin && action === 'preview' && error.roster && current.choices[id]) {
        rosterRefused(current.choices[id], error.roster, current, id);
        focusNext = 'choice';
        focusId = id + ':roster';
      }
      if ([401, 403].includes(error.status) || committed || action === 'refresh')
        Object.assign(current, initial(current.role), {
          profile: current.profile,
          info: current.info,
        });
      current.error = committed
        ? '처리는 완료됐지만 목록을 불러오지 못했어요. 신청 상태를 새로고침해 주세요.'
        : errors[error.code] ||
          '신청 결과를 확인할 수 없어요. 다시 제출하기 전에 신청 상태를 새로고침해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(
          silent ? undefined : focusNext || (current.error ? 'error' : action),
          focusNext ? focusId : id,
        );
      }
    }
  }
  // The match the server answered with: what the card shows now. A new roster also drops the
  // administrator's earlier check and takes the request out of a bulk selection.
  function rosterRefused(choice, match, current, id) {
    if (match.version !== choice.rosterBase) {
      choice.rosterBase = match.version;
      choice.rosterConfirmed = false;
      current.selected = current.selected.filter(item => item !== id);
    }
    choice.rosterMatch = match;
  }
  // Students who can go into a bulk approval: a class is chosen and needs no confirmation.
  const bulkRows = current =>
    current.requests.filter(
      row =>
        row.status === 'pending' &&
        row.kind === 'student-role' &&
        row.profile &&
        current.choices[row.id] &&
        !choiceProblem(row, current.choices[row.id], current.classes, now()),
    );
  // Administrator tools for self-reported signups: edit, select, preview several, approve several.
  async function adminTool(current, action, id) {
    if (current.role !== 'admin') return;
    current.error = current.message = '';
    if (action === 'edit') {
      const choice = current.choices[id];
      if (!choice) return;
      choice.editing = !choice.editing;
      if (current.preview?.request?.id === id) current.preview = null;
      current.bulk = null;
      return onChange('edit', id);
    }
    if (action === 'select-all') {
      const ids = bulkRows(current)
        .map(row => row.id)
        .slice(0, BULK_LIMIT);
      current.selected = current.selected.length >= ids.length && ids.length ? [] : ids;
      current.bulk = null;
      return onChange('select-all');
    }
    if (action === 'bulk-cancel') {
      current.bulk = null;
      return onChange('bulk-cancel');
    }
    if (action === 'bulk-preview') return bulkPreview(current);
    return bulkApprove(current);
  }
  async function bulkPreview(current) {
    const chosen = current.requests.filter(
      row => current.selected.includes(row.id) && current.choices[row.id],
    );
    if (!chosen.length) {
      current.error = '한꺼번에 승인할 학생을 먼저 골라 주세요.';
      return onChange('error');
    }
    if (chosen.length > BULK_LIMIT) {
      current.error = '한 번에 ' + BULK_LIMIT + '명까지 승인할 수 있어요.';
      return onChange('error');
    }
    const items = [];
    for (const row of chosen) {
      const choice = current.choices[row.id];
      const problem = choiceProblem(row, choice, current.classes, now());
      if (problem) {
        if (problem.field === 'edit') choice.editing = true;
        current.error = problem.message;
        return onChange('choice', row.id + ':' + problem.field);
      }
      items.push({ id: row.id, ...approvalExtras(row, choice, now()) });
    }
    Object.assign(current, { preview: null, bulk: null, busy: true });
    onChange();
    try {
      const result = await call(current, { action: 'bulk-preview', items });
      if (current !== state) return;
      if (!Array.isArray(result?.items)) throw Error('INVALID_RESULT');
      const sent = new Map(items.map(({ id, ...extras }) => [id, extras]));
      for (const item of result.items) {
        const match = sent.has(item?.id) ? rosterOf(item.roster) : null;
        if (match && current.choices[item.id])
          rosterRefused(current.choices[item.id], match, current, item.id);
      }
      current.bulk = {
        items: result.items
          .filter(item => sent.has(item?.id))
          .map(item => ({
            id: item.id,
            review: typeof item.review === 'string' ? item.review : '',
            plan: item.plan || null,
            code: typeof item.code === 'string' ? item.code : '',
            extras: sent.get(item.id),
          })),
        running: false,
        done: 0,
        total: 0,
      };
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      current.error =
        errors[error.code] || '미리보기를 만들지 못했어요. 신청 목록을 새로고침해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'bulk-preview');
      }
    }
  }
  // A fresh review for one student, taken right before approving them. Approving a student assigns
  // them to the class, which moves the class version that every review binds; so the review from the
  // preview the administrator accepted is stale for the next student of the same class. The server
  // recomputes the plan and its review; it is used only when what the administrator saw (student,
  // name and number, class) is unchanged.
  async function freshReview(current, item) {
    const result = await call(current, {
      action: 'bulk-preview',
      items: [{ id: item.id, ...item.extras }],
    });
    if (current !== state) return null;
    const fresh = Array.isArray(result?.items)
      ? result.items.find(row => row?.id === item.id)
      : null;
    if (!fresh) throw Error('INVALID_RESULT');
    // A new roster since the preview: what the administrator checked is no longer what is there.
    if (fresh.code === 'ROSTER_CHANGED') return { changed: true };
    if (typeof fresh.code === 'string' && fresh.code) return { code: fresh.code };
    if (typeof fresh.review !== 'string' || !fresh.review) throw Error('INVALID_RESULT');
    if (canonical(fresh.plan || null) !== canonical(item.plan || null)) return { changed: true };
    return { review: fresh.review };
  }
  // One approval at a time, each with its own reviewed preview. A business refusal (for example a
  // request cancelled meanwhile) skips that student; a plan that changed since the preview or an
  // unknown result stops the rest.
  async function bulkApprove(current) {
    const bulk = current.bulk;
    const ready = bulk?.items.filter(item => item.review && !item.code) || [];
    if (!ready.length) return;
    const reason = current.bulkReason.trim() || DEFAULT_APPROVAL_REASON;
    if (reason.length > 160) {
      current.error = '처리 사유는 160자까지 적을 수 있어요.';
      return onChange('error');
    }
    Object.assign(bulk, { running: true, done: 0, total: ready.length });
    current.busy = true;
    onChange();
    let approved = 0,
      partial = 0,
      stopped = false,
      changed = false,
      denied = false;
    const failed = [];
    try {
      for (const item of ready) {
        try {
          const fresh = await freshReview(current, item);
          if (current !== state) return;
          if (fresh.changed) {
            failed.push(item.id);
            changed = true;
            break;
          }
          if (fresh.code) throw Object.assign(Error('REFUSED'), { code: fresh.code, status: 409 });
          const result = await call(current, {
            action: 'approve',
            id: item.id,
            review: fresh.review,
            reason,
            ...item.extras,
          });
          if (current !== state) return;
          if (result?.ok !== true) throw Error('UNCONFIRMED');
          approved++;
          if (followUpMessage(result.followUps).includes('하지 못했어요')) partial++;
        } catch (error) {
          if (current !== state) return;
          if ([401, 403].includes(error.status)) {
            denied = true;
            break;
          }
          failed.push(item.id);
          if (!error.status || error.status >= 500) {
            stopped = true;
            break;
          }
        }
        bulk.done++;
        onChange();
      }
      if (denied) return onDenied();
      if (approved) onApplied('student-role');
      if (!(await reload(current, 'bulk'))) return;
      current.message =
        approved +
        '명을 승인했어요.' +
        (partial ? ' ' + partial + '명은 학급 배정 같은 후속 처리를 확인해 주세요.' : '') +
        (failed.length
          ? ' ' + failed.length + '명은 승인하지 못했어요. 목록에서 다시 확인해 주세요.'
          : '') +
        (changed
          ? ' 미리보기 뒤에 학생 정보나 배정할 학급, 명렬이 바뀐 신청이 있어 남은 신청은 처리하지 않았어요. 다시 미리보기를 해 주세요.'
          : '') +
        (stopped ? ' 결과를 확인하지 못해 남은 신청은 처리하지 않았어요.' : '');
    } catch (error) {
      if (current !== state) return;
      Object.assign(current, initial(current.role));
      current.error = approved
        ? '승인은 진행됐지만 목록을 불러오지 못했어요. 신청 상태를 새로고침해 주세요.'
        : errors[error.code] || '승인 결과를 확인할 수 없어요. 신청 상태를 새로고침해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'bulk-approve');
      }
    }
  }

  // 내 학교 정보 for an approved student or teacher (never an administrator).
  // An account whose users document marks this school year as confirmed: no request now, only the
  // line that loads and opens the card when asked.
  function markInfoConfirmed(year) {
    const info = state.info;
    if (!approvedRole(state.role) || info.loaded || info.busy || !Number.isInteger(year)) return;
    info.markedYear = year;
    onChange();
  }
  async function loadInfo({ silent = true, open = false } = {}) {
    const current = state;
    const info = current.info;
    if (!approvedRole(current.role) || info.busy || current.busy) return;
    Object.assign(info, { busy: true, error: '', message: '' });
    if (!silent) onChange();
    try {
      const result = await call(current, { action: 'profile-status' });
      if (current !== state) return;
      Object.assign(info, infoResult(result), { loaded: true, failed: false });
      if (open) info.open = true;
    } catch (error) {
      if (current !== state) return;
      info.failed = true;
      if (!silent || info.loaded)
        info.error =
          errors[error.code] || '학교 정보를 불러오지 못했어요. 잠시 뒤 다시 확인해 주세요.';
    } finally {
      if (current === state) {
        info.busy = false;
        onChange(silent ? undefined : info.error ? 'info-error' : 'info-loaded');
      }
    }
  }
  async function infoTool(current, action) {
    const info = current.info;
    if (!approvedRole(current.role) || current.busy || info.busy) return;
    info.error = info.message = '';
    if (action === 'info-retry') return loadInfo({ silent: false });
    if (action === 'info-view') return loadInfo({ silent: false, open: true });
    if (!info.loaded) return;
    if (action === 'info-later' || action === 'info-close') {
      Object.assign(info, { dismissed: true, open: false, editing: false });
      current.profileError = null;
      return onChange(action);
    }
    if (action === 'info-open') {
      info.open = true;
      return onChange(action);
    }
    if (action === 'info-edit') {
      current.profile = formFromProfile(current.role, info.current, now());
      current.profileError = null;
      Object.assign(info, { editing: true, open: true });
      return onChange(action);
    }
    if (action === 'info-edit-cancel') {
      info.editing = false;
      current.profileError = null;
      return onChange(action);
    }
    let body;
    if (action === 'info-confirm') {
      if (!info.current || info.pending) return;
      body = { action: 'profile-confirm' };
    } else if (action === 'info-cancel') {
      if (!info.pending?.id) return;
      body = { action: 'cancel', id: info.pending.id };
    } else if (action === 'info-submit') {
      if (!info.editing) return;
      const form = { ...current.profile, who: current.role === 'teacher' ? 'teacher' : 'student' };
      const problem = profileProblem(form, now());
      if (problem) {
        current.profileError = problem;
        return onChange('profile', problem.field);
      }
      body = { action: 'submit', kind: 'profile-update', profile: profileRequest(form).profile };
    } else return;
    current.profileError = null;
    info.busy = true;
    onChange();
    let committed = false;
    try {
      const result = await call(current, body);
      if (current !== state) return;
      if (result?.ok !== true) throw Error('UNCONFIRMED');
      committed = true;
      const status = infoResult(await call(current, { action: 'profile-status' }));
      if (current !== state) return;
      Object.assign(info, status, { loaded: true, failed: false, editing: false, open: true });
      info.message = infoMessages[action];
      // The request list (when open) shows the new or cancelled correction too.
      if (current.loaded && action !== 'info-confirm') {
        info.busy = false;
        current.busy = true;
        try {
          await reload(current, 'info');
        } finally {
          if (current === state) current.busy = false;
        }
      }
    } catch (error) {
      if (current !== state) return;
      if (committed) {
        // What the server holds now is unknown: no stale card, only the way to check again.
        Object.assign(info, { loaded: false, failed: true, editing: false, open: false });
        info.error =
          '처리는 됐지만 학교 정보를 다시 불러오지 못했어요. 잠시 뒤 ‘다시 확인’을 눌러 주세요.';
      } else
        info.error =
          (error.code === 'REQUEST_PENDING'
            ? '보낸 고친 정보가 아직 확인을 기다리고 있어요. 관리자가 확인할 때까지 기다리거나 그 신청을 취소해 주세요.'
            : errors[error.code]) || '학교 정보를 처리하지 못했어요. 잠시 뒤 다시 해 주세요.';
    } finally {
      if (current === state) {
        info.busy = false;
        onChange(info.error ? 'info-error' : action);
      }
    }
  }
  function subjectTool(current, action, id) {
    if (!formOpen(current) || current.busy || current.info.busy) return;
    const form = current.profile;
    current.profileError = null;
    if (action === 'subject-add') {
      if (form.subjects.length >= MAX_SUBJECTS) return;
      form.subjects.push(blankSubject());
      return onChange('subject-add', String(form.subjects.length - 1));
    }
    const index = Number(id);
    if (!Number.isInteger(index) || index < 0 || index >= form.subjects.length) return;
    if (form.subjects.length <= 1) return;
    form.subjects.splice(index, 1);
    return onChange('subject-remove', String(Math.max(0, index - 1)));
  }

  // An administrator's correction leaves nothing confirmed from before: the class connection,
  // the preview and the bulk selection of that request. True when something visible changed.
  function invalidate(current, id, choice) {
    let visible = false;
    if (choice.classConfirmed) {
      choice.classConfirmed = false;
      visible = true;
    }
    if (current.preview?.request?.id === id) {
      current.preview = null;
      visible = true;
    }
    if (current.bulk) {
      current.bulk = null;
      visible = true;
    }
    if (current.selected.includes(id)) {
      current.selected = current.selected.filter(item => item !== id);
      visible = true;
    }
    return visible;
  }
  // Changed details are matched with the roster again at the next preview: until then no match is
  // shown and the administrator's earlier check is gone. True when something visible changed.
  function forgetRoster(choice) {
    if (!('rosterMatch' in choice)) return false;
    const visible = Boolean(choice.rosterMatch) || choice.rosterConfirmed;
    Object.assign(choice, { rosterMatch: null, rosterConfirmed: false, rosterEdited: true });
    return visible;
  }
  // A new 학년 or 학급 code: the class is found again (only the one exact match is kept).
  function replace(current, row, choice) {
    const found = requestPlacement(row, choice, current.classes, now());
    choice.classId = found.status === 'matched' ? found.classId : '';
  }
  const subjectIndex = (form, value) => {
    const index = Number(value);
    return Number.isInteger(index) && index >= 0 && index < form.subjects.length ? index : null;
  };
  function input(event) {
    const target = event.target;
    const { requestField: field, id } = target.dataset || {};
    if (!field) return false;
    if (!textFields.includes(field) && !editFields.includes(field)) return false;
    if (state.busy || state.info.busy) return true;
    const composing = String(event.isComposing === true);
    let redraw = false;
    if (field === 'reason' || field === 'bulkReason') {
      if (state.role !== 'admin') return true;
      if (field === 'reason') state.reasons[id] = target.value;
      else state.bulkReason = target.value;
    } else if (editFields.includes(field)) {
      const choice = state.role === 'admin' ? state.choices[id] : null;
      const row = state.requests.find(item => item.id === id);
      if (!choice || !row) return true;
      if (field === 'edit-number' && profileRoleOf(row) !== 'student') return true;
      choice[field.slice(5)] = target.value;
      redraw = invalidate(state, id, choice);
      if (forgetRoster(choice)) redraw = true;
      if (profileRoleOf(row) === 'student') {
        const line = target.closest?.('[data-request-id]')?.querySelector?.('.request-number');
        if (line) line.textContent = studentChoiceLabel(choice, now());
      }
    } else {
      if (!formOpen(state)) return true;
      if (field === 'subjectName') {
        const index = subjectIndex(state.profile, target.dataset.index);
        if (index === null) return true;
        state.profile.subjects[index].name = target.value;
      } else state.profile[field] = target.value;
      if (field === 'number') syncProfilePreview(target.closest?.('#class-requests'), state, now());
    }
    target.dataset.composing = composing;
    // A redraw held back while a Korean syllable was being composed runs now.
    if (event.type === 'compositionend' && target.dataset.renderDeferred === 'true') {
      delete target.dataset.renderDeferred;
      redraw = true;
    }
    if (redraw) onChange();
    return true;
  }
  const slotKey = /^[1-3]-\d{1,2}$/;
  function change(event) {
    const target = event.target;
    const { requestField: field, id } = target.dataset || {};
    if (![...classFields, ...profileFields, ...adminFields].includes(field)) return false;
    if (state.busy || state.info.busy) return true;
    // The class picker's 학년 filter and the first-login 학년 share a field name: a control inside
    // the profile form belongs to the form.
    const formGrade =
      field === 'grade' &&
      (typeof target.closest === 'function'
        ? Boolean(target.closest('.first-login'))
        : formOpen(state));
    if (classFields.includes(field) && !formGrade) {
      state[field] = target.value;
      if (field === 'grade') state.toClassId = '';
    } else if (profileFields.includes(field)) {
      if (!formOpen(state) || (field === 'who' && state.role !== 'pending')) return true;
      const form = state.profile;
      if (field === 'noSubjects') form.noSubjects = target.checked;
      else if (field === 'subjectGrade' || field === 'subjectClass') {
        const index = subjectIndex(form, target.dataset.index);
        if (index === null) return true;
        const subject = form.subjects[index];
        if (field === 'subjectGrade') subject.grade = target.value;
        else {
          if (!slotKey.test(target.value)) return true;
          const { grade, section } = slotOf(target.value);
          if (!schoolClassByCode(schoolYearOf(now()), grade, section)) return true;
          const chosen = new Set(subject.classes);
          if (target.checked) chosen.add(target.value);
          else chosen.delete(target.value);
          subject.classes = sortClassKeys(chosen);
        }
      } else {
        form[field] = target.value;
        // A class code means a different class in another grade.
        if (field === 'grade') form.section = '';
        if (field === 'homeroomGrade') form.homeroomSection = '';
      }
      state.profileError = null;
      // A changed answer is matched again with the next 승인 요청.
      state.rosterAsk = false;
    } else {
      if (state.role !== 'admin') return true;
      if (field === 'select') {
        const row = bulkRows(state).find(item => item.id === id);
        state.selected =
          target.checked && row
            ? [...new Set([...state.selected, id])]
            : state.selected.filter(item => item !== id);
      } else {
        const choice = state.choices[id];
        const row = state.requests.find(item => item.id === id);
        if (!choice || !row) return true;
        if (field === 'choice-class') {
          choice.classId = target.value;
          choice.classConfirmed = false;
        } else if (field === 'choice-confirm') choice.classConfirmed = target.checked;
        else if (field === 'choice-roster') {
          if (!rosterNeedsCheck(choice.rosterMatch) || choice.rosterMatch.status === 'taken')
            return true;
          choice.rosterConfirmed = target.checked;
          if (!target.checked) state.selected = state.selected.filter(item => item !== id);
        } else if (field === 'choice-subject') {
          const subject = choice.subjects?.[Number(target.dataset.index)];
          if (!subject) return true;
          subject.classIds = target.checked
            ? [...new Set([...subject.classIds, target.value])]
            : subject.classIds.filter(item => item !== target.value);
        } else {
          if (profileRoleOf(row) !== 'student') return true;
          invalidate(state, id, choice);
          if (field === 'edit-entryYear') {
            choice.entryYear = target.value;
            choice.entryYearTouched = true;
          } else {
            choice[field.slice(5)] = target.value;
            if (field === 'edit-grade') choice.section = '';
            replace(state, row, choice);
            forgetRoster(choice);
          }
        }
        if (field !== 'choice-confirm' && field !== 'choice-roster') {
          if (state.preview?.request?.id === id) state.preview = null;
          // A changed class or subject choice is a different approval: select it again.
          if (field !== 'choice-subject')
            state.selected = state.selected.filter(item => item !== id);
        }
      }
      state.bulk = null;
    }
    state.error = state.message = '';
    onChange();
    return true;
  }
  return {
    get state() {
      return state;
    },
    reset,
    input,
    change,
    act,
    loadInfo,
    markInfoConfirmed,
  };
}

export function focusRequestResult(action, id) {
  const panel = document.querySelector('#class-requests');
  if (!panel || !action) return;
  const card = [...panel.querySelectorAll('[data-request-id]')].find(
    item => item.dataset.requestId === String(id).split(':')[0],
  );
  // Buttons with an id keep their focus through the redraw (renderPreservingFocus).
  if (action === 'select-all') return;
  const firstControl = box =>
    box?.matches?.('input,select,textarea,button')
      ? box
      : box?.querySelector?.('input:not(:disabled),select:not(:disabled)');
  const choiceTarget = () => {
    const part = String(id).split(':')[1];
    return (
      (part === 'class' && card?.querySelector('[data-request-field="choice-class"]')) ||
      (part === 'confirm' && card?.querySelector('[data-request-field="choice-confirm"]')) ||
      (part === 'roster' &&
        (card?.querySelector('[data-request-field="choice-roster"]') ||
          card?.querySelector('.request-roster'))) ||
      card?.querySelector('[data-request-field^="edit-"]')
    );
  };
  const special = {
    reason: () => card?.querySelector('[data-request-field="reason"]'),
    edit: () =>
      card?.querySelector('[data-request-field^="edit-"]') ||
      card?.querySelector('[data-request-action="edit"]'),
    choice: choiceTarget,
    profile: () => firstControl(panel.querySelector('#first-login-' + id)),
    'subject-add': () => panel.querySelector('#first-login-subjectName-' + id),
    'subject-remove': () => panel.querySelector('#first-login-subjectName-' + id),
    'bulk-preview': () => panel.querySelector('#class-request-bulk'),
    'roster-ask': () => panel.querySelector('#first-login-roster'),
    'roster-recheck': () => panel.querySelector('#first-login-grade'),
    'bulk-cancel': () => panel.querySelector('#class-request-bulk-start'),
    'info-edit': () => firstControl(panel.querySelector('#school-info .first-login')),
    'info-edit-cancel': () => panel.querySelector('#school-info-edit'),
    'info-later': () => panel.querySelector('#school-info-open'),
    'info-close': () => panel.querySelector('#school-info-open'),
    'info-open': () => panel.querySelector('#school-info'),
    'info-error': () => panel.querySelector('#school-info-error'),
    'info-loaded': () => panel.querySelector('#school-info,#school-info-row button'),
    'info-confirm': () => panel.querySelector('#school-info-message'),
    'info-submit': () => panel.querySelector('#school-info-message'),
    'info-cancel': () => panel.querySelector('#school-info-message'),
  }[action]?.();
  const target =
    special ||
    (action === 'back'
      ? card?.querySelector('[data-request-action="preview"]') || card?.querySelector('button')
      : action.startsWith('info-')
        ? null
        : panel.querySelector(
            '#class-request-error,#class-request-message,#class-request-preview',
          ) ||
          panel.querySelector(
            '[data-request-field]:not(:disabled),[data-request-action="submit"],[data-request-action="cancel"]',
          ) ||
          panel.querySelector('[data-request-action="refresh"]'));
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: action === 'preview' ? 'start' : 'center', behavior: 'instant' });
}
