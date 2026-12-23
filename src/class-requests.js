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
  RATE_LIMITED:
    '요청이 많아 서버가 잠시 받지 않아요. 1분쯤 기다린 뒤 다시 해 주세요. 처리하지 않은 학생은 목록에 그대로 있어요.',
  LIST_LIMIT:
    '신청이 너무 많아 한 번에 불러올 수 없어요. 학년이나 반으로 걸러서 다시 불러와 주세요.',
  // 가입·승인 개편 v2 3B: result checks and the steps done again.
  NOTHING_TO_VERIFY: '확인할 결과가 없어요. 신청 새로고침을 눌러 지금 상태를 봐 주세요.',
  STILL_PROCESSING: '아직 처리 중일 수 있어요. 1분쯤 뒤에 다시 확인해 주세요.',
  NOTHING_TO_RETRY: '다시 할 남은 처리가 없어요. 신청 새로고침을 눌러 지금 상태를 봐 주세요.',
  RETRY_BUSY: '이미 다시 하는 중이에요.',
  ALREADY_APPROVED:
    '이 계정은 다른 메뉴에서 이미 승인됐어요. 학급은 학급 화면에서 정하고, 이 신청은 반려해 주세요.',
  ROLE_UNCONFIRMED:
    '계정 승인 기록은 있는데 결과를 확인하지 못했어요. 사용자 화면의 계정 관리에서 이 계정의 역할을 확인해 주세요.',
  ORIGINAL_ACTOR_REQUIRED: '처음 승인한 관리자가 확인해야 해요.',
};
// Codes that tell the administrator what to do next rather than that something failed.
const guidanceCodes = ['ALREADY_APPROVED'];
// The message for a server code, or '' when there is none (the view uses it for bulk results).
export const requestErrorText = code => errors[code] || '';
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
// An exact roster match: the only one a bulk approval takes without the administrator's check.
export const exactMatch = match => match?.status === 'match' && match.ambiguous !== true;

// The administrator's list (가입·승인 개편 v2 3A): the server sends one page at a time, after it
// filtered and sorted every request of the tab, and a cursor for the next page. 이전 goes back
// through the cursors already used.
export const LIST_TABS = ['pending', 'approved', 'closed'];
export const LIST_SIZES = [10, 30, 50, 70, 100];
export const LIST_SORTS = ['class', 'newest', 'oldest'];
export const LIST_ROSTER = ['match', 'needs-check', 'no-roster', 'taken'];
export const LIST_KINDS = ['student', 'teacher', 'class', 'profile', 'account'];
const QUERY_MAX = 60;
export const blankList = () => ({
  tab: 'pending',
  size: 50,
  sort: 'class',
  grade: '',
  section: '',
  roster: '',
  kind: '',
  // The search applied to the list, and what is typed in the box (sent only by 검색).
  query: '',
  draft: '',
  view: 'compact',
  after: null,
  stack: [],
  total: 0,
  start: 0,
  next: null,
  // The row whose card is open under it in the one-line list.
  expanded: '',
  // 처리할 것이 남은 것만 (3B): approved requests with steps left, or results to check.
  attention: false,
});
// The list request for the page shown. Only set filters go; a 반 goes only with its 학년, the
// roster filter never with the closed tab and 신청서 없는 계정 only with the approved tab.
export function listBody(list) {
  const body = { action: 'list', tab: list.tab, size: list.size, sort: list.sort };
  if (list.after) body.after = list.after;
  const grade = Number(list.grade);
  if ([1, 2, 3].includes(grade)) {
    body.grade = grade;
    const section = Number(list.section);
    if (list.section !== '' && Number.isInteger(section) && section >= 1 && section <= 20)
      body.section = section;
  }
  if (LIST_ROSTER.includes(list.roster) && list.tab !== 'closed') body.roster = list.roster;
  if (LIST_KINDS.includes(list.kind) && (list.kind !== 'account' || list.tab === 'approved'))
    body.kind = list.kind;
  const query = String(list.query || '').trim();
  if (query) body.query = query;
  if (list.attention === true && list.tab !== 'closed') body.state = 'attention';
  return body;
}
// The page facts of a list answer. An answer without them (a server from before 3A) is one page.
function listMeta(result, list) {
  const meta = result.list;
  if (meta === undefined) return { total: result.requests.length, start: 0, next: null };
  if (
    !meta ||
    typeof meta !== 'object' ||
    meta.tab !== list.tab ||
    !Number.isInteger(meta.total) ||
    meta.total < 0 ||
    !Number.isInteger(meta.start) ||
    meta.start < 0 ||
    (meta.next !== null && typeof meta.next !== 'string')
  )
    throw Error('INVALID_RESULT');
  return { total: meta.total, start: meta.start, next: meta.next || null };
}

// A bulk approval takes up to 100 students of one page. The server previews at most 25 at once
// in a body of at most 8,192 bytes, so the preview goes in parts of at most 25 students whose JSON
// stays under 8,000 bytes (long Korean names make a part smaller; a name is never cut).
export const BULK_LIMIT = 100;
export const BULK_CHUNK = 25;
export const BULK_BODY_BYTES = 8000;
const encoder = new TextEncoder();
const bodyBytes = items => encoder.encode(JSON.stringify({ action: 'bulk-preview', items })).length;
export function bulkChunks(items, { limit = BULK_CHUNK, bytes = BULK_BODY_BYTES } = {}) {
  const chunks = [],
    oversize = [];
  let chunk = [];
  for (const item of items) {
    if (bodyBytes([item]) > bytes) {
      oversize.push(item);
      continue;
    }
    if (chunk.length < limit && bodyBytes([...chunk, item]) <= bytes) chunk.push(item);
    else {
      chunks.push(chunk);
      chunk = [item];
    }
  }
  if (chunk.length) chunks.push(chunk);
  return { chunks, oversize };
}
// Netlify lets 60 calls a minute through to the class-requests function per IP and domain. The
// administrator's screen keeps to 40 in any 60 seconds (lists, previews and approvals alike) and
// waits as long as a 429 says (1–120 seconds, 60 when it does not say) before sending the same call
// again, at most three times.
export const RATE_CALLS = 40;
export const RATE_WINDOW = 60000;
export const RETRY_LIMIT = 3;
// The plan without the roster stamp and candidates: what a new roster stamp may change when the
// match stays exact.
const planCore = plan =>
  plan?.roster
    ? {
        ...plan,
        roster: {
          status: plan.roster.status,
          ambiguous: plan.roster.ambiguous === true,
          confirmed: plan.roster.confirmed === true,
        },
      }
    : plan || null;
const exactUnchecked = roster => exactMatch(roster) && roster.confirmed !== true;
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
// The steps after the role that did not finish (for a student: 이름·학번 저장, 학급 배정).
export const failedSteps = result =>
  result && typeof result === 'object'
    ? Object.entries(result)
        .filter(([key, value]) => followUpLabels[key] && value !== 'done')
        .map(([key]) => followUpLabels[key])
    : [];

// 가입·승인 개편 v2 3B: what an approval did, step by step (계정 승인 / 이름·학번 저장 / 학급 배정 /
// 교과 등록). The server keeps the job; the screen shows its state and the steps still to do.
export const JOB_STEPS = ['role', 'roster', 'classroom', 'subjects'];
const JOB_STATES = ['running', 'complete', 'partial', 'verify', 'returned'];
const STEP_VALUE = /^(?:pending|done|skip|(?:failed|unknown):[A-Z_]{2,40})$/;
const jobStepLabels = {
  role: '계정 승인',
  roster: '이름·학번 저장',
  classroom: '학급 배정',
  subjects: '교과 등록',
};
// A teacher has no 학번: their roster step is only the name.
export const stepLabel = (step, role = 'student') =>
  step === 'roster' && role === 'teacher' ? '이름 저장' : jobStepLabels[step] || '';
const stepsOf = value => {
  const steps = {};
  if (value && typeof value === 'object')
    for (const step of JOB_STEPS)
      if (typeof value[step] === 'string' && STEP_VALUE.test(value[step]))
        steps[step] = value[step];
  return steps;
};
// The job the server answered with ({ id, state, main, steps, code? }), or null when it is not one.
export function jobOf(value) {
  if (!value || typeof value !== 'object' || !JOB_STATES.includes(value.state)) return null;
  return {
    id: typeof value.id === 'string' ? value.id : '',
    state: value.state,
    main: typeof value.main === 'string' ? value.main : '',
    steps: stepsOf(value.steps),
    code: typeof value.code === 'string' ? value.code : '',
  };
}
// The steps a list row shows: the job's when the answer carries it, otherwise the follow-ups kept
// on the request (an approved request's role is done).
export function rowSteps(row) {
  const job = jobOf(row?.job);
  if (job) return job.steps;
  const steps = row?.status === 'approved' ? { role: 'done' } : {};
  const follow = row?.followUps;
  if (follow && typeof follow === 'object')
    for (const step of JOB_STEPS.slice(1))
      if (typeof follow[step] === 'string')
        steps[step] = STEP_VALUE.test(follow[step]) ? follow[step] : 'failed:UNAVAILABLE';
  return steps;
}
// The steps still to do: failed, of unknown result, or not run yet.
export const openSteps = steps =>
  JOB_STEPS.filter(step => steps[step] && steps[step] !== 'done' && steps[step] !== 'skip');
export const stepCode = value => String(value || '').split(':')[1] || '';
export const jobStateOf = row =>
  JOB_STATES.includes(row?.jobState) ? row.jobState : jobOf(row?.job)?.state || '';
// "계정 승인 완료 · 학급 배정 실패", or with two steps or more "계정 승인 완료 · 남은 처리 2개".
export function partialText(steps, role = 'student') {
  const open = openSteps(steps).filter(step => step !== 'role');
  if (open.length > 1) return '계정 승인 완료 · 남은 처리 ' + open.length + '개';
  if (!open.length) return '계정 승인 완료 · 남은 처리 있음';
  return (
    '계정 승인 완료 · ' +
    stepLabel(open[0], role) +
    (steps[open[0]] === 'pending' ? ' 남음' : ' 실패')
  );
}
// What an approved request shows in the list and on its card: 승인됨, the steps left (partial), 결과
// 확인 필요, or for an approval from before 3B whose follow-ups did not all finish, a pointer to the
// class and roster pages (it is never run again from here). Null for a request not approved.
export function approvalState(row) {
  if (row?.status !== 'approved' || row.kind === 'account') return null;
  const state = jobStateOf(row);
  const steps = rowSteps(row);
  if (state === 'partial') return { kind: 'partial', text: partialText(steps, profileRoleOf(row)) };
  if (state === 'verify') return { kind: 'verify', text: '결과 확인 필요' };
  if (!state && openSteps(steps).some(step => step !== 'role'))
    return {
      kind: 'legacy',
      text: '승인됨 · 뒤따르는 처리 확인 필요(학급·명단 화면에서 확인)',
    };
  return { kind: 'complete', text: '승인됨' };
}
const stepReasons = {
  CLASS_CHANGED: '학급 정보가 그사이 바뀌었어요.',
  ACCOUNT_CHANGE_BUSY: '다른 관리 작업이 진행 중이었어요.',
  ROSTER_TAKEN: '이 학번을 다른 계정이 쓰고 있어요.',
  SUBJECT_LIMIT: '과목이 5개를 넘어요. 교사 업무 메뉴에서 먼저 정리해 주세요.',
  SUBJECT_CLASS_LIMIT: '한 과목의 수업 학급이 30개를 넘어요.',
  CLASS_NOT_FOUND: '학급이 없거나 운영이 끝났어요.',
  CLASS_INACTIVE: '운영이 끝난 학급이에요.',
  CLASS_MISMATCH: '수업 학급이 올해 학급과 맞지 않아요.',
  STUDENT_ALREADY_ASSIGNED: '이미 다른 학급에 배정돼 있어요. 학급 메뉴에서 먼저 정리해 주세요.',
  ORIGINAL_ACTOR_REQUIRED: '처음 승인한 관리자가 다시 해야 해요.',
  VERIFY_REQUIRED: '결과를 확인하지 못했어요.',
  UNAVAILABLE: '잠시 처리하지 못했어요.',
};
// Why one step did not finish, in a short sentence.
export const stepReason = code =>
  stepReasons[code] || requestErrorText(code) || '처리하지 못했어요.';
// What a single approval did, after 승인을 완료했어요.
export function jobMessage(job, role = 'student') {
  const names = list => list.map(step => stepLabel(step, role)).join('·');
  const done = JOB_STEPS.filter(step => step !== 'role' && job.steps[step] === 'done');
  const open = openSteps(job.steps).filter(step => step !== 'role');
  const unknown = open.filter(step => job.steps[step].startsWith('unknown:'));
  const left = open.filter(step => !unknown.includes(step));
  return (
    (done.length ? ' ' + names(done) + '까지 마쳤어요.' : '') +
    (left.length ? ' ' + names(left) + '은 끝나지 않았어요.' : '') +
    (unknown.length ? ' ' + names(unknown) + '은 결과를 확인하지 못했어요.' : '') +
    (open.length ? ' 승인됨 탭에서 이 신청을 열어 남은 처리를 확인해 주세요.' : '')
  );
}
// 남은 처리 다시 하기: the server's look at each step left ('ready', 'done' or 'failed:CODE').
const RETRY_VALUE = /^(?:ready|done|failed:[A-Z_]{2,40})$/;
function retryOf(result, id) {
  if (
    !result ||
    typeof result.review !== 'string' ||
    !result.review ||
    !result.steps ||
    typeof result.steps !== 'object'
  )
    throw Error('INVALID_RESULT');
  const steps = {};
  for (const step of JOB_STEPS) {
    const value = result.steps[step];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !RETRY_VALUE.test(value)) throw Error('INVALID_RESULT');
    steps[step] = value;
  }
  const job = jobOf(result.job);
  const recorded = job?.steps || {};
  const ready = JOB_STEPS.filter(step => steps[step] === 'ready');
  // A step the job still records as not done that the server found done (the result record was
  // lost): confirming only fixes the record.
  const fixes = JOB_STEPS.filter(step => steps[step] === 'done' && recorded[step] !== 'done');
  // No step left at all: every step finished and only the job's state is behind, so confirming
  // fixes that record. Only refusals left: nothing would happen (the server says NOTHING_TO_RETRY).
  const runnable = ready.length + fixes.length > 0 || !Object.keys(steps).length;
  return { id, review: result.review, steps, job, ready, fixes, runnable };
}
// The last bulk approval of this administrator (approvalRuns): what happened to each student.
export const RUN_OUTCOMES = [
  'complete',
  'partial',
  'verify',
  'skipped',
  'failed',
  'notRun',
  'running',
];
const RUN_ID = /^[0-9a-f-]{36}$/i;
function runOf(result) {
  if (!result || typeof result !== 'object' || !Object.hasOwn(result, 'run'))
    throw Error('INVALID_RESULT');
  const run = result.run;
  if (run === null) return null;
  const counts = run?.counts;
  if (
    !run ||
    typeof run !== 'object' ||
    typeof run.id !== 'string' ||
    !RUN_ID.test(run.id) ||
    !Number.isInteger(run.total) ||
    run.total < 0 ||
    !counts ||
    typeof counts !== 'object' ||
    RUN_OUTCOMES.some(key => !Number.isInteger(counts[key]) || counts[key] < 0) ||
    !Array.isArray(run.items)
  )
    throw Error('INVALID_RESULT');
  return {
    id: run.id,
    total: run.total,
    createdAt: Number.isFinite(run.createdAt) ? run.createdAt : null,
    counts: Object.fromEntries(RUN_OUTCOMES.map(key => [key, counts[key]])),
    items: run.items
      .filter(item => item && typeof item.id === 'string' && RUN_OUTCOMES.includes(item.outcome))
      .map(item => ({
        id: item.id,
        outcome: item.outcome,
        code: typeof item.code === 'string' ? item.code : '',
        display: item.display && typeof item.display === 'object' ? item.display : null,
      })),
  };
}
// The students a resumed run takes again: not run yet, or refused before anything was written.
export const runLeft = run =>
  run ? run.items.filter(item => item.outcome === 'notRun' || item.outcome === 'failed') : [];
// The notice shows while something of the run is left: not run, to check, running or refused.
export const runOpen = run =>
  Boolean(run) &&
  run.counts.notRun + run.counts.verify + run.counts.running + run.counts.failed > 0;
const verifyTexts = {
  ROLE_UNCONFIRMED: errors.ROLE_UNCONFIRMED,
  ORIGINAL_ACTOR_REQUIRED: errors.ORIGINAL_ACTOR_REQUIRED,
  ROSTER_UNCONFIRMED:
    '학교 정보 저장 결과를 확인하지 못했어요. 사용자 화면의 학생 명렬에서 이름·학번을 확인해 주세요.',
};
const UNKNOWN_APPROVAL =
  '승인 결과를 받지 못했어요. 같은 신청을 다시 승인하지 말고 아래 목록에서 지금 상태를 확인해 주세요. ‘결과 확인 필요’로 보이면 ‘결과 확인하기’를 눌러 주세요.';
const unknownResult = error =>
  !error.status || error.status >= 500 || error.code === 'VERIFY_REQUIRED';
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
  // The administrator's page of the list, its filters and view (kept across reloads).
  list: blankList(),
  // Seconds left while the administrator's screen waits for the call limit (0 when not waiting).
  wait: 0,
  // What 명렬과 일치하는 학생만 선택 picked, said next to the selection count.
  bulkNote: '',
  // 3B: the last bulk approval that did not finish (read once when the list first loads), whether
  // it was read, and the open 남은 처리 다시 하기 of one approved request.
  run: null,
  runLoaded: false,
  retry: null,
});
const textFields = ['reason', 'name', 'number', 'subjectName', 'bulkReason'];
const listFields = [
  'list-size',
  'list-grade',
  'list-section',
  'list-roster',
  'list-kind',
  'list-sort',
  'list-attention',
];
// 3B: result checks, steps done again, and the last bulk approval.
const jobActions = ['verify', 'retry', 'retry-confirm', 'retry-cancel', 'run-resume', 'run-close'];
const listActions = [
  'list-tab',
  'list-next',
  'list-prev',
  'list-search',
  'list-clear',
  'list-view',
  'row-open',
];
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
  // The call limit's clock and wait (tests give a fake pair so a long bulk approval runs at once).
  clock = Date.now,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  let state = initial(null);
  const reset = (role = null) => {
    state = initial(role);
  };
  // When the administrator's last calls went out (any session: the limit is per IP and domain).
  const recent = [];
  // Waits until one more call fits in the last 60 seconds, showing the seconds left.
  async function pace(current) {
    for (;;) {
      const at = clock();
      while (recent.length && at - recent[0] >= RATE_WINDOW) recent.shift();
      if (recent.length < RATE_CALLS) {
        recent.push(at);
        current.wait = 0;
        return true;
      }
      const left = recent[0] + RATE_WINDOW - at;
      current.wait = Math.ceil(left / 1000);
      onChange();
      await wait(Math.min(1000, left));
      if (current !== state) return false;
    }
  }
  // A 429: Netlify did not run the call. It is sent again after the time it asks for.
  function retryAfter(response) {
    const raw = String(response.headers?.get?.('Retry-After') ?? '').trim();
    let seconds = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isFinite(seconds) && raw) {
      const at = Date.parse(raw);
      if (Number.isFinite(at)) seconds = Math.ceil((at - clock()) / 1000);
    }
    return Number.isFinite(seconds) ? Math.min(120, Math.max(1, seconds)) : 60;
  }
  async function hold(current, seconds) {
    for (let left = seconds; left > 0; left--) {
      current.wait = left;
      onChange();
      await wait(1000);
      if (current !== state) return false;
    }
    current.wait = 0;
    return true;
  }
  async function call(current, body) {
    const admin = current.role === 'admin';
    for (let attempt = 0; ; attempt++) {
      const token = await getToken();
      if (current !== state) return;
      if (admin && !(await pace(current))) return;
      const response = await send(apiEndpoint('class-requests'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (admin && response.status === 429) {
        if (attempt >= RETRY_LIMIT) {
          current.wait = 0;
          throw Object.assign(Error('REQUEST_FAILED'), { code: 'RATE_LIMITED', status: 429 });
        }
        if (!(await hold(current, retryAfter(response)))) return;
        continue;
      }
      const data = await response.json();
      if (!response.ok)
        throw Object.assign(Error('REQUEST_FAILED'), {
          code: data.code,
          status: response.status,
          roster: rosterOf(data.roster),
        });
      return data;
    }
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
    const kept = {
      reasons,
      choices,
      selected: current.selected.filter(id => bulkable.has(id) && !rosterMoved.has(id)),
      profile: current.profile,
      bulkReason: current.bulkReason,
      info: current.info,
    };
    if (current.role === 'admin') {
      // The page, filters and view stay; an open card only while its row is still on the page.
      const list = current.list;
      if (!result.requests.some(row => row.id === list.expanded)) list.expanded = '';
      kept.list = list;
      // The notice of the last bulk approval is its own; a new list does not change it.
      kept.run = current.run;
      kept.runLoaded = current.runLoaded;
    }
    return kept;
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
    const admin = current.role === 'admin';
    const result = await call(current, admin ? listBody(current.list) : { action: 'mine' });
    if (current !== state) return false;
    if (result?.role !== current.role || !Array.isArray(result.requests))
      throw Error('INVALID_RESULT');
    const meta = admin ? listMeta(result, current.list) : null;
    if (action === 'refresh' && approvedRole(current.role)) {
      await onAssigned?.(result.assigned);
      if (current !== state) return false;
    }
    const { list: _page, ...rest } = result;
    Object.assign(current, initial(current.role), rest, carry(current, result), {
      loaded: true,
    });
    if (meta) Object.assign(current.list, meta);
    return true;
  }
  // What stays when the administrator's list is dropped after an error: the form, the school
  // details card and the list's filters (with the first page).
  const cleared = current => ({
    profile: current.profile,
    info: current.info,
    list: Object.assign(current.list, { after: null, stack: [], expanded: '' }),
    run: current.run,
    runLoaded: current.runLoaded,
  });
  // The last bulk approval of this administrator. A server that keeps no runs (or an answer that
  // is not one) shows no notice; a lost answer or a 5xx is asked again with the next refresh.
  // False only when the page moved on meanwhile.
  async function loadRun(current) {
    try {
      const result = await call(current, { action: 'run-status' });
      if (current !== state) return false;
      current.run = runOf(result);
      current.runLoaded = true;
    } catch (error) {
      if (current !== state) return false;
      if ([401, 403].includes(error.status)) throw error;
      if (
        error.message === 'INVALID_RESULT' ||
        (error.status >= 400 && error.status < 500 && error.status !== 429)
      )
        current.runLoaded = true;
    }
    return true;
  }
  // Another page, tab, filter, size or order: nothing chosen on this page goes with it. A failed
  // load keeps the rows shown and the filters they were loaded with.
  async function loadPage(current, before, focus) {
    Object.assign(current, {
      selected: [],
      bulk: null,
      preview: null,
      error: '',
      message: '',
      bulkNote: '',
      busy: true,
    });
    current.list.expanded = '';
    onChange();
    try {
      await reload(current, 'list');
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      current.list = before;
      before.expanded = '';
      current.error = errors[error.code] || '목록을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        current.wait = 0;
        onChange(current.error ? 'error' : 'list', focus);
      }
    }
  }
  function listTool(current, action, id) {
    if (current.role !== 'admin') return;
    const list = current.list;
    if (action === 'list-view') {
      if (!['compact', 'full'].includes(id) || list.view === id) return;
      list.view = id;
      return onChange('list-view');
    }
    if (action === 'row-open') {
      const row = current.requests.find(item => item.id === id);
      if (!row || row.kind === 'account') return;
      list.expanded = list.expanded === id ? '' : id;
      // A preview (and a 남은 처리 다시 하기) belongs to its open card.
      if (current.preview && current.preview.request?.id !== list.expanded) current.preview = null;
      if (current.retry && current.retry.id !== list.expanded) current.retry = null;
      current.error = current.message = '';
      return onChange('row-open', id);
    }
    const before = { ...list, stack: [...list.stack] };
    let focus;
    if (action === 'list-next' || action === 'list-prev') {
      if (action === 'list-next') {
        if (!list.next) return;
        list.stack.push(list.after);
        list.after = list.next;
      } else {
        if (!list.stack.length) return;
        list.after = list.stack.pop();
      }
      return loadPage(current, before, 'class-request-' + action.slice(5));
    }
    if (action === 'list-tab') {
      if (!LIST_TABS.includes(id) || id === list.tab) return;
      list.tab = id;
      if (id === 'closed') Object.assign(list, { roster: '', attention: false });
      if (id !== 'approved' && list.kind === 'account') list.kind = '';
      focus = 'class-request-tab-' + id;
    } else if (action === 'list-search') {
      const query = String(list.draft || '').trim();
      if (query.length > QUERY_MAX || /[\u0000-\u001f\u007f]/.test(query)) {
        current.error = '검색어는 60자까지 글자로 적어 주세요.';
        return onChange('error');
      }
      list.query = query;
      focus = 'class-request-query';
    } else if (action === 'list-clear') {
      Object.assign(list, {
        grade: '',
        section: '',
        roster: '',
        kind: '',
        query: '',
        draft: '',
        attention: false,
      });
      focus = 'class-request-query';
    } else return;
    list.after = null;
    list.stack = [];
    return loadPage(current, before, focus);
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
    if (listActions.includes(action)) return listTool(current, action, id);
    if (jobActions.includes(action)) return jobTool(current, action, id);
    if (
      [
        'edit',
        'select-all',
        'select-match',
        'bulk-preview',
        'bulk-approve',
        'bulk-cancel',
      ].includes(action)
    )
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
        const job = jobOf(result.job);
        const role =
          profileRoleOf(row) === 'teacher' || kind?.startsWith('teacher') ? 'teacher' : 'student';
        // The job (3B) says what each step did; an older answer has only the follow-ups.
        notes = job ? jobMessage(job, role) : followUpMessage(result.followUps, role);
        if (admin) onApplied(kind);
      }
      if (!(await reload(current, action))) return;
      // The notice of the last bulk approval is read once, with the first list.
      if (admin && action === 'refresh' && !current.runLoaded && !(await loadRun(current))) return;
      current.message = (messages[action] || '') + notes;
    } catch (error) {
      if (current !== state) return;
      if (admin && [401, 403].includes(error.status)) return onDenied();
      // An approval whose answer did not come (no answer, 5xx, VERIFY_REQUIRED): it is never sent
      // again. The list is read again to show what the server holds now.
      if (admin && action === 'approve' && !committed && unknownResult(error)) {
        try {
          if (await reload(current, 'approve')) current.message = UNKNOWN_APPROVAL;
          return;
        } catch (again) {
          if (current !== state) return;
          if ([401, 403].includes(again.status)) return onDenied();
        }
      }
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
        Object.assign(current, initial(current.role), cleared(current));
      // 다른 메뉴에서 이미 승인됨: what to do next, not a failure of this page.
      if (admin && !committed && guidanceCodes.includes(error.code)) {
        current.message = errors[error.code];
        return;
      }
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
    current.error = current.message = current.bulkNote = '';
    if (action === 'edit') {
      const choice = current.choices[id];
      if (!choice) return;
      choice.editing = !choice.editing;
      if (current.preview?.request?.id === id) current.preview = null;
      current.bulk = null;
      return onChange('edit', id);
    }
    // 이 페이지 모두 선택: the students of this page only, never more than 100.
    if (action === 'select-all') {
      const ids = bulkRows(current)
        .map(row => row.id)
        .slice(0, BULK_LIMIT);
      current.selected =
        ids.length && ids.every(item => current.selected.includes(item)) ? [] : ids;
      current.bulk = null;
      return onChange('select-all');
    }
    // 명렬과 일치하는 학생만 선택: an exact match the administrator need not check.
    if (action === 'select-match') {
      const ids = bulkRows(current)
        .filter(row => exactMatch(current.choices[row.id].rosterMatch))
        .map(row => row.id)
        .slice(0, BULK_LIMIT);
      current.selected = ids;
      current.bulk = null;
      current.bulkNote = ids.length
        ? '명렬과 일치하는 학생 ' + ids.length + '명을 골랐어요.'
        : '이 페이지에는 명렬과 바로 맞는 학생이 없어요.';
      return onChange('select-match');
    }
    if (action === 'bulk-cancel') {
      if (current.bulk?.running) return;
      current.bulk = null;
      return onChange('bulk-cancel');
    }
    if (action === 'bulk-preview') return bulkPreview(current);
    return bulkApprove(current);
  }
  // Why a selected student cannot be previewed (the selection keeps these out; a safety net).
  const heldCode = (problem, choice) =>
    problem.field === 'roster'
      ? choice.rosterMatch?.status === 'taken'
        ? 'ROSTER_TAKEN'
        : 'ROSTER_CHECK_REQUIRED'
      : problem.field === 'edit'
        ? 'EDIT_REQUIRED'
        : 'CLASS_REQUIRED';
  // One preview of every selected student, sent in parts the server accepts, shown as one: who
  // can be approved, and who is left out and why.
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
    const entries = new Map();
    const items = [];
    for (const row of chosen) choiceEntry(current, row, entries, items);
    return previewParts(current, entries, items, null);
  }
  // One student of a bulk preview from the card's choices (the administrator's corrections, the
  // class connection and the roster check made on this page).
  function choiceEntry(current, row, entries, items) {
    const choice = current.choices[row.id];
    const entry = {
      id: row.id,
      name: choice.name || row.profile?.name || '',
      label: studentChoiceLabel(choice, now()),
      review: '',
      plan: null,
      code: '',
      extras: null,
    };
    entries.set(row.id, entry);
    const problem = choiceProblem(row, choice, current.classes, now());
    if (problem) entry.code = heldCode(problem, choice);
    else {
      entry.extras = approvalExtras(row, choice, now());
      items.push({ id: row.id, ...entry.extras });
    }
  }
  // One student of a resumed run who is not on this page: the details the server listed for the
  // run, the one class of this school year that fits them, and no roster check (a mismatch comes
  // back from the preview and is approved one at a time). Nothing checked before a reload is
  // taken over: the administrator confirms the preview again.
  function runEntry(current, item, entries, items) {
    const shown = item.display || {};
    const choice = {
      grade: Number.isInteger(shown.grade) ? String(shown.grade) : '',
      section: Number.isInteger(shown.section) ? String(shown.section) : '',
      number: Number.isInteger(shown.number) ? String(shown.number) : '',
      name: typeof shown.name === 'string' ? shown.name : '',
    };
    const entry = {
      id: item.id,
      name: choice.name,
      label: studentChoiceLabel(choice, now()),
      review: '',
      plan: null,
      code: '',
      extras: null,
    };
    entries.set(item.id, entry);
    const profile = {
      grade: Number(choice.grade),
      section: Number(choice.section),
      number: attendanceNumber(choice.number),
      name: choice.name,
    };
    if (!studentProfile(profile, now(), { admin: true })) {
      entry.code = 'EDIT_REQUIRED';
      return;
    }
    const found = findClass(current.classes, profile, now());
    if (found.status !== 'matched') {
      entry.code = 'CLASS_REQUIRED';
      return;
    }
    entry.extras = { profile, classId: found.classId };
    items.push({ id: item.id, ...entry.extras });
  }
  // The preview of a set of students, sent in parts the server accepts and shown as one. A
  // resumed run keeps its run: the approvals join it and no new run starts.
  async function previewParts(current, entries, items, runId) {
    const { chunks, oversize } = bulkChunks(items);
    for (const item of oversize) entries.get(item.id).code = 'TOO_LONG';
    const bulk = {
      items: [],
      running: false,
      sent: 0,
      chunks: chunks.length,
      done: 0,
      total: 0,
      result: null,
      runId,
    };
    Object.assign(current, { preview: null, retry: null, bulk, busy: true });
    onChange('bulk-building');
    try {
      for (const chunk of chunks) {
        const result = await call(current, { action: 'bulk-preview', items: chunk });
        if (current !== state) return;
        if (!Array.isArray(result?.items)) throw Error('INVALID_RESULT');
        const answers = new Map(result.items.filter(item => item?.id).map(item => [item.id, item]));
        for (const sent of chunk) {
          const item = answers.get(sent.id);
          if (!item) throw Error('INVALID_RESULT');
          const entry = entries.get(sent.id);
          entry.review = typeof item.review === 'string' ? item.review : '';
          entry.plan = item.plan || null;
          entry.code = typeof item.code === 'string' ? item.code : '';
          if (!entry.code && !entry.review) entry.code = 'NO_PREVIEW';
          // A refused student carries the current roster match: the card shows it.
          const match = rosterOf(item.roster);
          if (match && current.choices[sent.id])
            rosterRefused(current.choices[sent.id], match, current, sent.id);
        }
        bulk.sent++;
        onChange();
      }
      bulk.items = [...entries.values()];
    } catch (error) {
      if (current !== state) return;
      current.bulk = null;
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
  // name and number, class, roster finding) is unchanged. A new roster stamp is followed once when
  // the match was and still is exact (nothing the administrator checked by hand).
  async function freshReview(current, item, extras, followed = false) {
    const result = await call(current, {
      action: 'bulk-preview',
      items: [{ id: item.id, ...extras }],
    });
    if (current !== state) return null;
    const fresh = Array.isArray(result?.items)
      ? result.items.find(row => row?.id === item.id)
      : null;
    if (!fresh) throw Error('INVALID_RESULT');
    if (fresh.code === 'ROSTER_CHANGED') {
      const next = rosterOf(fresh.roster);
      return !followed && exactUnchecked(item.plan?.roster) && exactMatch(next)
        ? { roster: next.version }
        : { code: 'ROSTER_CHANGED' };
    }
    if (typeof fresh.code === 'string' && fresh.code) return { code: fresh.code };
    if (typeof fresh.review !== 'string' || !fresh.review) throw Error('INVALID_RESULT');
    const same = followed
      ? canonical(planCore(fresh.plan)) === canonical(planCore(item.plan))
      : canonical(fresh.plan || null) === canonical(item.plan || null);
    return same ? { review: fresh.review } : { code: 'PLAN_CHANGED' };
  }
  // One student of a bulk approval. Returns what happened, and whether the rest must stop: a result
  // nobody can know (no answer, 5xx, UNCONFIRMED, VERIFY_REQUIRED) or the call limit.
  async function approveOne(current, item, reason, runId) {
    let extras = item.extras,
      fresh;
    try {
      fresh = await freshReview(current, item, extras);
      if (fresh?.roster) {
        extras = { ...extras, rosterVersion: fresh.roster };
        fresh = await freshReview(current, item, extras, true);
      }
      if (!fresh) return null;
    } catch (error) {
      if (current !== state) return null;
      if ([401, 403].includes(error.status)) return { kind: 'denied' };
      return { kind: 'notRun', stop: error.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'PREVIEW' };
    }
    if (fresh.code) return { kind: 'skipped', code: fresh.code };
    try {
      const result = await call(current, {
        action: 'approve',
        id: item.id,
        review: fresh.review,
        reason,
        ...extras,
        ...(runId ? { runId } : {}),
      });
      if (current !== state) return null;
      if (result?.ok !== true) return { kind: 'verify', stop: 'UNKNOWN' };
      // The job (3B): 배정까지 완료, 계정만 승인됨 (steps left, done again from the approved tab), or
      // approved with a step whose result is unknown. None of these stops the rest.
      const job = jobOf(result.job);
      if (job) {
        if (job.state === 'complete') return { kind: 'complete' };
        const failed = openSteps(job.steps)
          .filter(step => step !== 'role')
          .map(step => stepLabel(step));
        return job.state === 'partial'
          ? { kind: 'roleOnly', failed, job: true }
          : { kind: 'verify', failed, approved: true };
      }
      const failed = failedSteps(result.followUps);
      return failed.length ? { kind: 'roleOnly', failed } : { kind: 'complete' };
    } catch (error) {
      if (current !== state) return null;
      if ([401, 403].includes(error.status)) return { kind: 'denied' };
      // Netlify refused the call before it ran: this student was not approved.
      if (error.code === 'RATE_LIMITED') return { kind: 'notRun', stop: 'RATE_LIMITED' };
      if (!error.status || error.status >= 500 || error.code === 'VERIFY_REQUIRED')
        return { kind: 'verify', stop: 'UNKNOWN' };
      return { kind: 'skipped', code: error.code || 'REFUSED' };
    }
  }
  const person = ({ id, name, label }) => ({ id, name, label });
  // One approval at a time, each with its own fresh review. A refusal or a changed plan skips that
  // student and the next one goes on; an unknown result or the call limit stops the rest. Every
  // selected student ends in one group: 배정까지 완료, 역할만 승인됨, 건너뜀, 결과 확인 필요 or
  // 처리 안 함. The summary stays until the administrator closes it.
  async function bulkApprove(current) {
    const bulk = current.bulk;
    if (!bulk || bulk.running || bulk.result) return;
    const ready = bulk.items.filter(item => item.review && !item.code);
    if (!ready.length) return;
    const reason = current.bulkReason.trim() || DEFAULT_APPROVAL_REASON;
    if (reason.length > 160) {
      current.error = '처리 사유는 160자까지 적을 수 있어요.';
      return onChange('error');
    }
    const result = {
      total: bulk.items.length,
      complete: [],
      roleOnly: [],
      skipped: bulk.items
        .filter(item => !ready.includes(item))
        .map(item => ({ ...person(item), code: item.code || 'NO_PREVIEW' })),
      verify: [],
      notRun: [],
      stop: '',
    };
    Object.assign(bulk, {
      running: true,
      done: result.skipped.length,
      total: bulk.items.length,
      counts: result,
    });
    current.busy = true;
    onChange('bulk-running');
    let denied = false;
    let runId = bulk.runId || null;
    try {
      // A new bulk approval is recorded on the server before the first student, so the page finds
      // it again after a reload or a new sign-in. A resumed one keeps the run it continues.
      if (!runId) {
        const started = await startRun(current, ready);
        if (current !== state || !started) return;
        if (started.denied) denied = true;
        else if (started.stop) {
          result.stop = started.stop;
          result.notRun.push(...ready.map(person));
          bulk.done = bulk.total;
        } else runId = started.id;
        bulk.runId = runId;
      }
      for (const [index, item] of ready.entries()) {
        if (denied || result.stop) break;
        const step = await approveOne(current, item, reason, runId);
        if (current !== state || !step) return;
        if (step.kind === 'denied') {
          denied = true;
          break;
        }
        result[step.kind].push({
          ...person(item),
          ...(step.code ? { code: step.code } : {}),
          ...(step.failed ? { failed: step.failed } : {}),
          ...(step.job ? { job: true } : {}),
          ...(step.approved ? { approved: true } : {}),
        });
        bulk.done++;
        if (step.stop) {
          result.stop = step.stop;
          result.notRun.push(...ready.slice(index + 1).map(person));
          bulk.done = bulk.total;
        }
        onChange();
        if (step.stop) break;
      }
      if (denied) return onDenied();
      if (
        result.complete.length ||
        result.roleOnly.length ||
        result.verify.some(item => item.approved)
      )
        onApplied('student-role');
      const finished = { ...bulk, running: false, result };
      // The list is read again once, after the last student (no reload while it runs), and the
      // run's notice with it.
      try {
        if (!(await reload(current, 'bulk'))) return;
        if (runId && !(await loadRun(current))) return;
      } catch (error) {
        if (current !== state) return;
        if ([401, 403].includes(error.status)) return onDenied();
        Object.assign(current, initial(current.role), cleared(current));
        current.error =
          '승인 결과는 아래에 있어요. 목록을 다시 불러오지 못했어요. 신청 새로고침을 눌러 주세요.';
      }
      current.bulk = finished;
      current.selected = [];
    } finally {
      if (current === state) {
        if (current.bulk?.running) current.bulk.running = false;
        current.busy = false;
        current.wait = 0;
        onChange('bulk-approve');
      }
    }
  }
  // run-start with the students about to be approved. A server that keeps no runs refuses it:
  // the approval goes on as before 3B, without a run. A lost answer or a 5xx stops before anyone
  // is approved. Null when the page moved on meanwhile.
  async function startRun(current, ready) {
    try {
      const answer = await call(current, { action: 'run-start', ids: ready.map(item => item.id) });
      if (current !== state) return null;
      const id = answer?.run?.id;
      if (typeof id !== 'string' || !RUN_ID.test(id)) return { id: null };
      // The new run replaces the last one; its notice comes back after the run.
      current.run = null;
      return { id };
    } catch (error) {
      if (current !== state) return null;
      if ([401, 403].includes(error.status)) return { denied: true };
      if (error.code === 'RATE_LIMITED') return { stop: 'RATE_LIMITED' };
      if (error.status >= 400 && error.status < 500) return { id: null };
      return { stop: 'RUN' };
    }
  }

  // 가입·승인 개편 v2 3B: 결과 확인하기, 남은 처리 다시 하기, and the last bulk approval's notice.
  // Each button is locked while its call runs (busy), so a second press sends nothing; the server
  // refuses a second retry too (RETRY_BUSY).
  const bulkOpen = current => Boolean(current.bulk) && !current.bulk.result;
  function jobTool(current, action, id) {
    if (current.role !== 'admin' || bulkOpen(current)) return;
    if (action === 'retry-cancel') {
      if (current.retry?.id !== id) return;
      current.retry = null;
      current.error = current.message = '';
      return onChange('retry-cancel', id);
    }
    if (action === 'verify') return verifyRequest(current, id);
    if (action === 'retry') return retryPreview(current, id);
    if (action === 'retry-confirm') return retryConfirm(current, id);
    if (action === 'run-resume') return runResume(current);
    return runClose(current);
  }
  // Reads the list (and the run's notice when there is one) after a change, then says what
  // happened. A list that does not load says the change was made all the same.
  async function settle(current, action, text, { error = false } = {}) {
    try {
      if (!(await reload(current, action))) return false;
      if (current.run && !(await loadRun(current))) return false;
      if (error) current.error = text;
      else current.message = text;
    } catch (failure) {
      if (current !== state) return false;
      if ([401, 403].includes(failure.status)) {
        onDenied();
        return false;
      }
      Object.assign(current, initial(current.role), cleared(current));
      current.error = text + ' 목록을 다시 불러오지 못했어요. 신청 새로고침을 눌러 주세요.';
    }
    return true;
  }
  // 결과 확인하기: the server reads the real account (or class operation, or roster) and closes the
  // request as approved, sends it back to waiting, or says why it still cannot tell.
  async function verifyRequest(current, id) {
    if (typeof id !== 'string' || !id) return;
    Object.assign(current, { busy: true, error: '', message: '', retry: null, preview: null });
    onChange();
    let failed = false;
    try {
      const result = await call(current, { action: 'verify', id });
      if (current !== state) return;
      const status = result?.status;
      if (status === 'approved') {
        onApplied('verify');
        await settle(
          current,
          'verify',
          '계정 승인이 확인됐어요. 남은 처리가 있으면 ‘남은 처리 다시 하기’를 눌러 주세요.',
        );
      } else if (status === 'pending')
        await settle(current, 'verify', '승인되지 않은 것을 확인했어요. 다시 검토해 주세요.');
      else if (status === 'needs-verification')
        await settle(
          current,
          'verify',
          verifyTexts[result.code] || '아직 결과를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.',
          { error: true },
        );
      else throw Error('INVALID_RESULT');
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      failed = true;
      current.error = errors[error.code] || '결과를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(failed || current.error ? 'error' : 'verify', id);
      }
    }
  }
  // 남은 처리 다시 하기: what the server would do for each step left. Pressing it again looks again.
  async function retryPreview(current, id) {
    const row = current.requests.find(item => item.id === id);
    if (!row || row.status !== 'approved') return;
    Object.assign(current, { busy: true, error: '', message: '', retry: null, preview: null });
    onChange();
    try {
      const result = await call(current, { action: 'retry-preview', id });
      if (current !== state) return;
      current.retry = retryOf(result, id);
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      current.error =
        errors[error.code] || '남은 처리를 확인하지 못했어요. 잠시 뒤 다시 해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'retry', id);
      }
    }
  }
  // 다시 하기 확정: the ready steps run, the steps found done are recorded. A result nobody knows
  // is never sent again: the administrator looks at the list first.
  async function retryConfirm(current, id) {
    const retry = current.retry;
    if (!retry || retry.id !== id || !retry.runnable) return;
    const row = current.requests.find(item => item.id === id);
    Object.assign(current, { busy: true, error: '', message: '' });
    onChange();
    let committed = false;
    try {
      const result = await call(current, { action: 'retry', id, review: retry.review });
      if (current !== state) return;
      if (result?.ok !== true) throw Error('UNCONFIRMED');
      committed = true;
      current.retry = null;
      onApplied(row?.kind || 'retry');
      const job = jobOf(result.job);
      await settle(
        current,
        'retry',
        !job || job.state === 'complete'
          ? '남은 처리를 마쳤어요.'
          : '다시 했지만 아직 끝나지 않은 처리가 있어요 · ' +
              (job.state === 'partial'
                ? partialText(job.steps, profileRoleOf(row))
                : '결과 확인 필요'),
      );
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      if (committed) return;
      current.retry = null;
      current.error =
        error.code === 'RETRY_BUSY' || error.code === 'STALE_REQUEST'
          ? errors[error.code]
          : unknownResult(error)
            ? '다시 하기 결과를 받지 못했어요. 신청 새로고침을 누른 뒤 지금 상태를 확인해 주세요.'
            : errors[error.code] || '남은 처리를 다시 하지 못했어요. 잠시 뒤 다시 해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'retry-confirm', id);
      }
    }
  }
  // 남은 학생 다시 확인하기: the students not run (or refused before anything was written) are
  // previewed again with the 3A bulk preview; confirming it approves them in the same run.
  async function runResume(current) {
    const run = current.run;
    const left = runLeft(run);
    if (!left.length) return;
    current.error = current.message = current.bulkNote = '';
    current.selected = [];
    const entries = new Map();
    const items = [];
    for (const item of left) {
      const row = current.requests.find(
        entry =>
          entry.id === item.id &&
          entry.status === 'pending' &&
          entry.kind === 'student-role' &&
          entry.profile &&
          current.choices[entry.id],
      );
      if (row) choiceEntry(current, row, entries, items);
      else runEntry(current, item, entries, items);
    }
    return previewParts(current, entries, items, run.id);
  }
  // 닫기: the notice goes away for good (the run is closed on the server).
  async function runClose(current) {
    if (!current.run) return;
    Object.assign(current, { busy: true, error: '', message: '' });
    onChange();
    try {
      await call(current, { action: 'run-close' });
      if (current !== state) return;
      current.run = null;
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      current.error = errors[error.code] || '안내를 닫지 못했어요. 잠시 뒤 다시 해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'run-close');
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
    // The list search box keeps what is typed (a Korean syllable too) without a redraw; only
    // 검색 sends it.
    if (field === 'list-query') {
      if (state.role === 'admin' && !state.busy) {
        state.list.draft = target.value;
        target.dataset.composing = String(event.isComposing === true);
      }
      // A redraw held back while a Korean syllable was being composed runs now.
      if (event.type === 'compositionend' && target.dataset.renderDeferred === 'true') {
        delete target.dataset.renderDeferred;
        onChange();
      }
      return true;
    }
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
  // A list filter, size or order: the first page of the new list. A value the list does not offer
  // goes back to 전체.
  function listChange(field, value) {
    const list = state.list;
    const before = { ...list, stack: [...list.stack] };
    if (field === 'list-size') {
      if (!LIST_SIZES.includes(Number(value))) return;
      list.size = Number(value);
    } else if (field === 'list-grade') {
      list.grade = ['1', '2', '3'].includes(value) ? value : '';
      // A class code means a different class in another grade.
      list.section = '';
    } else if (field === 'list-section') {
      const grade = Number(list.grade);
      list.section =
        grade && schoolClassByCode(schoolYearOf(now()), grade, value) ? String(Number(value)) : '';
    } else if (field === 'list-roster')
      list.roster = LIST_ROSTER.includes(value) && list.tab !== 'closed' ? value : '';
    else if (field === 'list-kind')
      list.kind =
        LIST_KINDS.includes(value) && (value !== 'account' || list.tab === 'approved') ? value : '';
    else if (field === 'list-attention') list.attention = value === true && list.tab !== 'closed';
    else list.sort = LIST_SORTS.includes(value) ? value : 'class';
    list.after = null;
    list.stack = [];
    void loadPage(state, before, 'class-request-' + field.slice(5));
  }
  const slotKey = /^[1-3]-\d{1,2}$/;
  function change(event) {
    const target = event.target;
    const { requestField: field, id } = target.dataset || {};
    if (listFields.includes(field)) {
      if (state.role === 'admin' && state.loaded && !state.busy)
        listChange(field, field === 'list-attention' ? target.checked === true : target.value);
      return true;
    }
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
        state.bulkNote = '';
        if (target.checked && row && !state.selected.includes(id)) {
          if (state.selected.length >= BULK_LIMIT) {
            state.bulk = null;
            state.message = '';
            state.error = '한 번에 ' + BULK_LIMIT + '명까지 고를 수 있어요.';
            onChange();
            return true;
          }
          state.selected = [...state.selected, id];
        } else if (!target.checked || !row)
          state.selected = state.selected.filter(item => item !== id);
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
  if (['select-all', 'select-match', 'list-view', 'row-open'].includes(action)) return;
  const enabled = (...selectors) =>
    selectors.map(selector => panel.querySelector(selector)).find(item => item && !item.disabled);
  const byId = value =>
    panel.querySelector('#' + (globalThis.CSS?.escape ? CSS.escape(value) : value));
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
    'bulk-building': () => panel.querySelector('#class-request-bulk'),
    'bulk-running': () => panel.querySelector('#class-request-bulk'),
    'bulk-approve': () => panel.querySelector('#class-request-bulk'),
    // The control that asked for the new page keeps the focus (it was disabled while loading).
    list: () => enabled('#' + id, '#class-request-summary'),
    // The administrator's list keeps the focus on its refresh button.
    refresh: () =>
      panel.querySelector('#class-request-list') ? enabled('#class-request-refresh') : null,
    'roster-ask': () => panel.querySelector('#first-login-roster'),
    'roster-recheck': () => panel.querySelector('#first-login-grade'),
    'bulk-cancel': () =>
      enabled('#class-request-bulk-start', '#class-request-select-all', '#class-request-summary'),
    // 3B: the steps the server would do again; back to the button that opened them.
    retry: () => byId('request-retry-box-' + id),
    'retry-cancel': () => byId('request-retry-' + id),
    'run-close': () => panel.querySelector('#class-request-summary'),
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
