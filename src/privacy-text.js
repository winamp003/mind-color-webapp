// Student-facing privacy wording in one place (docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md).
// off: the staff duties are off (today's production). Every sentence stays as it was.
// on:  the staff duties are on (VITE_STAFF_DUTIES_ENABLED, or the Firebase emulator; the DEV demo
//      too). Then the homeroom teacher may read every record, private ones included, and the
//      마음 돌아보기 notes when the school's paper consent allows it, and the teacher judging 우수작
//      reads them during the judging period (decisions D1 and D5, server/staff-access-core.mjs).
// The app's own sharing choices do not change either of these, so "only me" is never said then.
//
// The mode is configuration, fixed for a page load: render.js (and the DEV demo) sets it before
// drawing. Nothing here reads storage, the URL or a role.
let staffDuties = false;
export function setStaffDutiesMode(on) {
  staffDuties = on === true;
}
export const staffDutiesMode = () => staffDuties;

// Who may read without sharing, said fully (consent and settings screens, notices). Both reads
// cover this school year only, and the homeroom only since the student joined the class
// (readWindow in src/school-roster.js).
export const STAFF_READ_NOTE =
  '학교 동의서에서 허락하면 담임 선생님은 공유하지 않은 기록과 마음 돌아보기도 볼 수 있어요. ' +
  '우수작 심사 기간에는 심사를 맡은 선생님도 볼 수 있어요. ' +
  '두 경우 모두 이번 학년도 기록에 한하고, 담임 선생님은 내가 그 반에 들어간 날부터의 기록을 봐요.';
// The same in one sentence, for short places (a save note, the reflection line).
export const STAFF_READ_SHORT =
  '학교 동의서에 따라 담임 선생님이, 우수작 심사 기간에는 심사를 맡은 선생님이 볼 수 있어요' +
  '(이번 학년도만).';
// Decision D3: a subject teacher sees only the emotions the student chose (server subject-mood).
export const STAFF_SUBJECT_NOTE =
  '수업 선생님은 학교 동의서에서 허락하면 내가 고른 감정만 볼 수 있어요.';
// Decision D4: group and class worksheets (emotionWorksheet paper item).
export const STAFF_WORKSHEET_NOTE =
  '학교 동의서에서 허락하면 내가 고른 감정이 학급·모둠 학습지의 말투를 정하는 데 쓰일 수 있어요. ' +
  '이름은 AI에 보내지 않아요.';
// Everything the paper consent may allow, for the guide and the settings screen.
const STAFF_FULL_NOTE = STAFF_READ_NOTE + ' ' + STAFF_SUBJECT_NOTE + ' ' + STAFF_WORKSHEET_NOTE;

const OFF = Object.freeze({
  loginBullet: '나의 기록은 기본 비공개',
  notice:
    '내 기록은 기본 비공개예요. 별도로 동의한 새 마음색과 감정은 저장할 때 담당 선생님께 공유돼요. ' +
    'AI를 사용할 때는 텍스트와 사진 전송을 각각 선택할 수 있어요.',
  guide:
    '기록은 기본 비공개예요. 별도로 동의하면 새 마음색과 감정만 자동 공유돼요. ' +
    '공유·제출 관리에서 자동 공유, 개별 공유, 수행평가 제출을 모두 해제하면 현재 학급의 선생님께 보이지 않아요. ' +
    '다른 학급의 동의는 학급을 바꿔 각각 확인해요.',
  consentStart: ' 나만 볼 수 있게 시작하고, 교사 공유와 AI는 따로 선택해요.',
  settingsLead:
    '선택을 바꾸면 이 계정에 바로 저장돼요. 선택 항목을 모두 꺼도 나만의 기록을 쓸 수 있어요.',
  settingsNote: '',
  autoLead: ' 바로 보여요. 기록마다 나만 보기를 선택할 수 있어요.',
  autoSkip: '오늘 기록은 나만 보기',
  savedPrivate: '나만 볼 수 있는 기록으로 저장했어요.',
  summaryNew: '오늘의 새 기록으로 저장해요. 처음에는 나만 볼 수 있어요.',
  summaryTail: ' 선생님께 보여 주려면 기록에서 공유를 따로 선택해요.',
  openAiExtra: '',
  // First login (src/views/first-login.js). Off: only the admin approving the request sees it.
  nameNote: '관리자 확인에만 쓰고, AI나 기록 로그에는 보내지 않아요.',
});
const ON = Object.freeze({
  loginBullet: '누가 볼 수 있는지 미리 안내',
  notice:
    '선생님께 공유할지는 내가 골라요. ' +
    STAFF_READ_NOTE +
    ' 별도로 동의한 새 마음색과 감정은 저장할 때 담당 선생님께 공유돼요. ' +
    'AI를 사용할 때는 텍스트와 사진 전송을 각각 선택할 수 있어요.',
  guide:
    '선생님께 공유할지는 내가 골라요. 별도로 동의하면 새 마음색과 감정만 자동 공유돼요. ' +
    '공유·제출 관리에서 모두 해제하면 공유한 사본은 현재 학급의 선생님께 보이지 않아요. ' +
    '다른 학급의 동의는 학급을 바꿔 각각 확인해요. ' +
    STAFF_FULL_NOTE,
  consentStart:
    ' 처음에는 선생님께 공유하지 않고 시작하고, 교사 공유와 AI는 따로 선택해요. ' + STAFF_READ_NOTE,
  settingsLead:
    '선택을 바꾸면 이 계정에 바로 저장돼요. 선택 항목을 모두 꺼도 내 기록을 쓸 수 있어요.',
  settingsNote:
    STAFF_FULL_NOTE + ' 이 열람은 아래 선택과 상관없이 학교 동의서와 학교 일정으로 정해요.',
  autoLead: ' 바로 보여요. 기록마다 자동 공유를 끌 수 있어요.',
  autoSkip: '오늘 기록은 자동 공유하지 않기',
  savedPrivate: '저장했어요. 선생님께 공유하지 않은 기록이에요.',
  summaryNew: '오늘의 새 기록으로 저장해요. 공유하지 않아도 ' + STAFF_READ_SHORT,
  summaryTail: ' 공유나 제출은 기록에서 따로 선택해요.',
  // 우수작 추천 (server/excellence-ai.mjs): pseudonymous, scrubbed text of students whose paper
  // consent has AI 평가, only when the server switch for it is on.
  openAiExtra:
    ' 우수작 심사 때는 학교 동의서에서 AI 평가를 허락한 학생의 글을 이름 없이 보낼 수 있어요.',
  // On: the homeroom, subject and judging teachers see the name and number from schoolRoster
  // (server/staff-firebase.mjs, excellence-firebase.mjs, help-requests-firebase.mjs).
  nameNote:
    '관리자가 승인할 때 확인하고, 승인 뒤에는 학교에서 맡은 일에 따라 선생님도 볼 수 있어요. ' +
    'AI나 기록 로그에는 보내지 않아요.',
});
export function privacyText(on = staffDuties) {
  return on ? ON : OFF;
}

// Stage 8 help requests (docs/HELP_REQUESTS_20261220.md) have their own switch
// (VITE_HELP_REQUESTS_ENABLED, or the Firebase emulator; the DEV demo too). render.js sets it.
let helpRequests = false;
export function setHelpRequestsMode(on) {
  helpRequests = on === true;
}
export const HELP_LINE_OFF =
  '도움 요청과 상담 연결은 아직 제공하지 않아요. 선생님에게 자동으로 알리지 않아요.';
export const HELP_LINE_ON =
  '선생님께 도움을 요청하면 내가 고르거나 쓴 내용만 담임·상담 선생님께 전달돼요. ' +
  '이 앱은 바로 답하지 못할 수 있어요. 요청하지 않으면 선생님에게 자동으로 알리지 않아요.';
export const helpRequestLine = (on = helpRequests) => (on ? HELP_LINE_ON : HELP_LINE_OFF);
