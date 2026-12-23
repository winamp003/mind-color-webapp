// Teacher-facing Korean texts for "AI 도움 단계". Browser-only: the server is the
// authority for permissions, so these tables only describe what the server does.

export const ASSIST_INTRO =
  '단계는 AI가 바꿀 수 있는 범위를 뜻합니다. 어느 단계를 선택해도 학생이 해내야 할 과제와 평가기준은 같습니다.';

// Mirrors server/learning-assist-levels.mjs ASSIST_LEVELS (display only).
export const ASSIST_LEVEL_OPS = Object.freeze({
  1: { primary: 'ending', extras: [] },
  2: { primary: 'tone', extras: [] },
  3: { primary: 'visual', extras: ['ending', 'tone'] },
  4: { primary: 'slideLayout', extras: ['ending', 'tone', 'visual'] },
  5: { primary: 'worksheetTemplate', extras: ['ending', 'tone', 'visual'] },
  6: { primary: 'redesign', extras: ['visual'] },
});

export const ASSIST_LEVEL_INFO = Object.freeze({
  original: {
    title: '원본 그대로',
    short: '바꾸지 않고 원본을 그대로 씁니다.',
    before: '두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.',
    after: '두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.',
    changes: '바뀌는 부분 없음',
    keeps: '원본 전체',
    files: '학습지 PDF · 웹 화면',
    cost: 'AI 호출 없음',
  },
  1: {
    title: '문장 끝만 다듬기',
    short: '딱딱한 지시문의 끝만 부드럽게 바꿉니다.',
    before: '근거를 두 가지 쓰시오.',
    after: '근거를 두 가지 써 볼까요?',
    changes: '문장 끝 표현',
    keeps: '문장 앞부분, 개념, 수량, 조건, 자료, 빈칸, 문항 순서, 답안 형식',
    files: '학습지 PDF · 웹 화면',
    cost: '문장 규칙으로 처리 · AI 호출 없음',
  },
  2: {
    title: '문장 전체를 부드럽게 바꾸기',
    short: '지시문을 고등학생이 읽기 편한 말투로 다시 씁니다.',
    before: '두 의견을 비교하고 자신의 의견을 근거 두 가지와 함께 서술하시오.',
    after:
      '두 의견을 비교해 볼까요? 비교한 내용과 자신의 생각을 글로 쓰고, 그렇게 생각한 근거도 두 가지 적어 주세요.',
    changes: '지시문의 말투와 문장 나누기',
    keeps: '핵심 용어, 학생이 할 행동, 조건, 답안 형식, 요구 개수, 문항 순서',
    files: '학습지 PDF · 웹 화면',
    cost: '초안 만들기를 누를 때 AI 생성 1회',
  },
  3: {
    title: '그림과 표로 정리하기',
    short: '원본에 있는 값과 순서를 표나 그림으로 정리합니다.',
    before: '월요일 120 kWh, 화요일 96 kWh였다.',
    after: '요일 / 발전량(kWh) 표: 월요일 120, 화요일 96 (차이와 계산은 비워 둠)',
    changes: '원본 값을 옮긴 표·흐름도·구성 그림 추가',
    keeps: '문항 문장, 수치, 학생이 구할 차이·순서·결론',
    files: '학습지 PDF · 웹 화면 (4단계와 함께면 PPTX)',
    cost: '편집 규칙으로 처리 · AI 호출 없음',
  },
  4: {
    title: '큰 글씨의 PPT로 만들기',
    short: '한 장에 한 문항씩 큰 글씨 슬라이드로 배치합니다.',
    before: 'A4 한 장에 자료와 두 문항',
    after: '자료 → Q1과 답안 칸 → Q2와 답안 칸 (자료는 질문 옆에 다시 보기)',
    changes: '글자 크기와 슬라이드 배치',
    keeps: '문구(추가로 허용하지 않으면 한 글자도 바꾸지 않음), 단위, 배점, 답안 공간',
    files: 'PPTX · 슬라이드 웹 화면 · 학습지 PDF',
    cost: '편집 규칙으로 처리 · AI 호출 없음',
  },
  5: {
    title: '학습지 유형 바꾸기',
    short: '고른 유형에 맞게 자료 영역과 작성 칸의 틀을 바꿉니다.',
    before: '두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.',
    after: '활동 카드: 자료 · 풀이 과정 칸 · 차이 칸',
    changes: '자료 영역, 활동 지시, 작성 칸의 모양',
    keeps: '문항 순서, 서술·계산·발표 같은 수행, 배점',
    files: '학습지 PDF · 웹 화면',
    cost: '편집 규칙으로 처리 · AI 호출 없음',
  },
  6: {
    title: 'AI가 학습지 전체를 새로 구성하기',
    short: '구성안을 먼저 보고 확인한 뒤 본문을 만듭니다.',
    before: 'Q1 · Q2 문항 목록',
    after: '학교 방송부에 보낼 발전량 소식 (활동 1: Q1, 활동 2: Q2)',
    changes: '제목, 도입 상황, 활동 순서와 묶음, 작성 영역, 마무리',
    keeps: '원본 문항별 과제와 배점(Q1 4점·Q2 6점), 잠금 문구, 평가 자료',
    files: '학습지 PDF · 웹 화면',
    cost: '구성안 1회 + 본문 1회, AI 생성 2회',
  },
});

export const OPERATION_LABELS = Object.freeze({
  ending: '문장 끝 다듬기',
  tone: '말투 부드럽게',
  visual: '그림·표 정리',
  slideLayout: '슬라이드 배치',
  worksheetTemplate: '활동 틀 바꾸기',
  redesign: '전체 새로 구성',
});
export const BASIS_LABELS = Object.freeze({
  'research-teacher': '연구를 참고한 교사용 기준',
  'teacher-design': '교사 설계 기준',
  'edit-rule': '편집 규칙',
});
export const ORIGIN_LABELS = Object.freeze({
  'openai': 'AI 생성',
  'teacher-edited': '교사 직접 수정',
  'rule': '규칙 적용',
  'synthetic-mock': '모의 생성',
  'pending-generation': '아직 만들지 않음',
});
export const OP_STATUS_LABELS = Object.freeze({
  'ready': '만들 준비',
  'held': '보류 · 원문 유지',
  'excluded': '제외 · 원문 유지',
  'pending': '교사 확인 필요',
  'approved': '적용',
  'kept': '원문 유지',
  'outline-proposed': '구성안 확인 필요',
  'outline-confirmed': '구성안 확인 완료',
});
export const PURPOSE_LABELS = Object.freeze({
  practice: '수업용',
  assessment: '평가용',
  unset: '아직 정하지 않음',
});
export const VISUAL_KIND_LABELS = Object.freeze({
  auto: '자동 선택',
  diagram: '그림·도식',
  table: '표',
  both: '둘 다',
});
export const NO_HELP_LABELS = Object.freeze({
  'table-making': '표 만들기',
  'data-interpretation': '자료 해석',
  'ordering': '순서 정하기',
  'reading': '글 읽기',
  'calculation': '계산 과정',
});
export const TEMPLATE_INFO = Object.freeze({
  'compare-table': {
    title: '비교·정리표형',
    preview: '대상별 기록 칸 + 비교 결과와 근거를 쓰는 서술 칸',
    fits: '두 대상이나 여러 값을 비교하는 문항',
  },
  'activity-card': {
    title: '활동 카드형',
    preview: '문항마다 카드 한 장: 자료 · 할 일 · 작성 칸',
    fits: '단계가 나뉜 계산·설명 문항',
  },
  'mission': {
    title: '미션 수행형',
    preview: '미션 제목 + 수행 칸 (수업용이면 스스로 확인 목록)',
    fits: '수행 순서가 분명한 활동',
  },
  'observation-log': {
    title: '관찰·기록형',
    preview: '관찰·측정 항목 기록표 + 해석 칸',
    fits: '실험·관찰·측정 자료가 있는 문항',
  },
  'case-analysis': {
    title: '사례 분석형',
    preview: '사례 글 + 분석 칸 + 판단과 근거 칸',
    fits: '글로 된 사례를 읽고 판단하는 문항',
  },
});
export const LAYOUT_LABELS = Object.freeze({
  worksheet: '학습지',
  template: '활동 틀',
  redesign: '새 구성',
});

// Hold reasons: what happened and what the teacher can do.
export const HOLD_TEXT = Object.freeze({
  GRAMMAR_PROTECTED: ['문법 자체를 묻는 문장이라 바꾸지 않았어요.', '원문을 그대로 씁니다.'],
  ENDING_RULE_MISMATCH: [
    '정해진 문장 끝 규칙과 맞지 않아 원문을 유지했어요.',
    '직접 수정하거나 원문을 유지해 주세요.',
  ],
  CHOICE_PROTECTED: ['선택지 문장이라 바꾸지 않았어요.', '원문을 그대로 씁니다.'],
  NEGATIVE_COMMAND: [
    '부정 명령(~하지 마시오)은 의미가 약해질 수 있어 바꾸지 않았어요.',
    '원문을 그대로 씁니다.',
  ],
  SAFETY_PROTECTED: ['안전 경고 문장은 바꾸지 않았어요.', '원문을 그대로 씁니다.'],
  QUOTED_PROTECTED: ['인용한 원문은 바꾸지 않았어요.', '원문을 그대로 씁니다.'],
  LOCKED_TEXT: [
    "'원문 그대로'로 잠근 문항이라 문구를 바꾸지 않았어요.",
    '바꾸려면 잠금을 풀고 계획을 다시 만들어 주세요.',
  ],
  DESIGN_CRITERIA_REQUIRED: [
    '교사 설계 기준을 아직 확인하지 않았어요. 적용 기준 확인 필요.',
    '단계 설정에서 기준 내용을 읽고 확인한 뒤 계획을 다시 만들어 주세요.',
  ],
  ASSESSED_TABLE_SKILL: [
    '이 문제는 학생이 표를 만드는 능력을 평가합니다. 완성된 표는 추가하지 않았습니다.',
    '원문을 유지하거나 문항 설정에서 평가 요소를 다시 확인해 주세요.',
  ],
  ASSESSED_SKILL_DATA: [
    '평가용에서 자료 해석 자체를 평가하므로 정리한 자료를 넣지 않았어요.',
    '원문을 유지해 주세요.',
  ],
  NO_SOURCE_VISUAL: [
    '원본에서 표나 그림으로 옮길 값·순서·구성을 찾지 못했어요.',
    '원문을 유지합니다. 장식용 그림은 넣지 않아요.',
  ],
  VISUAL_VALUE_UNVERIFIED: [
    '이 그림에 원본에서 확인되지 않는 값이 있습니다. 자료를 확인해 주세요.',
    '원문을 유지하거나 원본 자료를 고쳐 다시 등록해 주세요.',
  ],
  TEMPLATE_NEEDS_COMPARISON: [
    '비교할 값이 없어 비교·정리표형과 맞지 않아요.',
    '다른 유형을 고르거나 원문을 유지해 주세요.',
  ],
  TEMPLATE_NEEDS_OBSERVATION: [
    '관찰·측정 자료가 없어 관찰·기록형과 맞지 않아요.',
    '다른 유형을 고르거나 원문을 유지해 주세요.',
  ],
  TEMPLATE_NEEDS_CASE: [
    '읽을 사례 글이 없어 사례 분석형과 맞지 않아요.',
    '다른 유형을 고르거나 원문을 유지해 주세요.',
  ],
  TEMPLATE_INVALID: ['활동 틀 검증에 실패했어요.', '원문을 유지해 주세요.'],
  REQUIREMENT_CHANGED: [
    '바뀐 문장에서 학생이 할 일이나 개수·조건이 달라졌어요.',
    '직접 수정하거나 원문을 유지해 주세요.',
  ],
  UNSAFE_OUTPUT: [
    '학생 감정·사생활 언급, 과제 면제나 힌트가 들어가 보류했어요.',
    '원문을 유지하거나 직접 수정해 주세요.',
  ],
  AI_HELD: ['AI가 이 변경을 보류했어요.', '원문을 유지하거나 직접 수정해 주세요.'],
  PROVIDER_REQUIRED: [
    '실제 생성 연결이 꺼져 있어 만들지 않았어요. 모의 결과로 대체하지 않았어요.',
    '원문을 유지하거나 직접 수정해 주세요.',
  ],
  MAPPING_INCOMPLETE: [
    '구성안의 문항 대응표가 완전하지 않아 본문을 만들 수 없어요.',
    '구성안을 다시 받거나 원본 그대로를 선택해 주세요.',
  ],
  BODY_INVALID: [
    '본문이 확인한 구성안과 맞지 않아 보류했어요.',
    '구성안을 다시 확인하거나 원문을 유지해 주세요.',
  ],
});
export const NOTE_TEXT = Object.freeze({
  SAFETY_SENTENCES_KEPT: '안전 문장은 그대로 두었어요.',
  EMPATHY_OFF_FOR_ASSESSMENT: '평가용이라 공감 문장은 넣지 않아요.',
  PRACTICE_OFF_FOR_ASSESSMENT: '평가용이라 추가 연습은 넣지 않아요.',
  SPLIT_NEEDS_CONFIRMED_NEED: '교사가 확인한 지원 요구가 없어 문장 나누기는 하지 않아요.',
  EMPATHY_NEEDS_STUDENT_PREFERENCE: '학생이 직접 표현한 선호가 없어 공감 문장은 넣지 않아요.',
  EMPATHY_NEEDS_RESEARCH_CRITERIA:
    '연구를 참고한 교사용 기준이 확인되지 않아 공감 문장은 넣지 않아요.',
});

const itemLabel = id => {
  const n = /^Q(\d+)$/.exec(id || '');
  return n ? n[1] + '번 문항' : (id || '이') + ' 문항';
};
const ISSUE_TEXT = {
  NUMBER_CHANGED: '수치가 바뀌었습니다',
  NUMBER_ADDED: '원본에 없는 수치가 들어갔습니다',
  UNIT_CHANGED: '단위가 바뀌었습니다',
  QUANTIFIER_CHANGED: "'각각·모두·직접' 같은 표현이 바뀌었습니다",
  NEGATION_CHANGED: '부정 표현이 바뀌었습니다',
  BLANK_CHANGED: '빈칸 개수가 바뀌었습니다',
  SYMBOL_CHANGED: '기호나 수식이 바뀌었습니다',
  ACTION_CHANGED: '학생이 할 행동이 바뀌었습니다',
  OUTPUT_CHANGED: '제출할 결과물이 바뀌었습니다',
  SAFETY_CHANGED: '안전 문장이 바뀌었습니다',
  SENTENCE_FRONT_CHANGED: '문장 끝이 아닌 앞부분이 바뀌었습니다',
  SENTENCE_STRUCTURE_CHANGED: '문장 수가 바뀌었습니다',
  PRIVATE_TEXT: '학생 개인 정보가 들어갔습니다',
  PRIVATE_MENTION: '학생의 감정이나 사생활을 언급했습니다',
  TASK_EXEMPTION: '과제를 건너뛰게 하는 말이 들어갔습니다',
  HINT_ADDED: '풀이 힌트가 들어갔습니다',
  MARKUP: '허용하지 않는 기호(HTML 등)가 들어갔습니다',
  TOO_LONG: '문장이 너무 깁니다',
  TOO_MANY_SENTENCES: '문장을 너무 많이 나눴습니다',
  EMPTY_OUTPUT: '문장이 비어 있습니다',
  INVALID_CHARACTERS: '쓸 수 없는 문자가 들어갔습니다',
  LOCKED_TEXT_CHANGED: '잠근 문구가 바뀌었습니다',
  MAPPING_MISSING: '대응표에 빠진 문항이 있습니다',
  MAPPING_DUPLICATE: '같은 문항이 두 번 들어갔습니다',
  MAPPING_UNKNOWN_ITEM: '원본에 없는 문항이 들어갔습니다',
  MAPPING_POINTS_CHANGED: '배점이 원본과 다릅니다',
  MAPPING_ACTIVITY_UNKNOWN: '대응하는 활동을 찾을 수 없습니다',
  MAPPING_POSITION_INVALID: '변환본의 위치가 올바르지 않습니다',
  MAPPING_OUTPUT_MISSING: '제출할 결과물 형태가 빠졌습니다',
  MAPPING_TASK_MISSING: '학생이 할 일이 빠졌습니다',
  REQUIRED_TASK_OPTIONAL: '필수 과제가 선택 활동으로 바뀌었습니다',
  ORDER_PROTECTED: '앞 문항이 다음 문항의 전제인데 순서가 바뀌었습니다',
  PRACTICE_MUST_BE_UNGRADED: '추가 연습에 배점이 붙었습니다',
  PRACTICE_NOT_ALLOWED: '평가용에 추가 연습이 들어갔습니다',
  ANSWER_SPACE_REDUCED: '답안 공간이 줄었습니다',
  TOTAL_POINTS_CHANGED: '총점이 원본과 다릅니다',
  SLIDE_POINTS_MISMATCH: '슬라이드의 배점 계산이 원본과 다릅니다',
  SLIDE_ANSWER_MISSING: '슬라이드에 답안 공간이 빠졌습니다',
  BODY_MAPPING_CHANGED: '본문이 구성안의 대응과 다릅니다',
  BODY_ACTIVITIES_CHANGED: '본문의 활동이 구성안과 다릅니다',
  OUTLINE_INVALID: '구성안 형식이 올바르지 않습니다',
};
/** One actionable Korean sentence per issue, e.g. the spec's '근거 두 가지' example. */
export function issueText(issue, fallbackItemId) {
  const where = itemLabel(issue.itemId || fallbackItemId);
  if (issue.code === 'COUNT_CHANGED' && issue.expected && issue.found) {
    const count = /(\S+)\s*(가지|개|번|명|줄|문장)$/.exec(issue.expected);
    return (
      `${where}에서 '${issue.expected}'가 '${issue.found}'로 바뀌었습니다. ` +
      `${count ? count[1] + ' ' + count[2] + '로' : '원래대로'} 고치거나 원문을 유지해 주세요.`
    );
  }
  if (issue.code === 'COUNT_CHANGED')
    return `${where}에서 요구 개수가 바뀌었습니다. 원래 개수로 고치거나 원문을 유지해 주세요.`;
  const text = ISSUE_TEXT[issue.code];
  if (!text) return `${where}을 확인해 주세요.`;
  const detail = issue.expected
    ? ` ('${issue.expected}'${issue.found ? ` → '${issue.found}'` : ''})`
    : '';
  return `${where}에서 ${text}${detail}. 고치거나 원문을 유지해 주세요.`;
}

export const ASSIST_ERROR_TEXT = Object.freeze({
  INVALID_ASSIST_CONFIG:
    '단계 설정을 확인해 주세요. 원본에 없는 문항이나 중복 선택은 쓸 수 없어요.',
  INVALID_ASSIST_LEVEL: '단계는 1부터 6까지 하나만 고를 수 있어요.',
  INVALID_ASSIST_OPERATION: '이 단계와 함께 쓸 수 없는 추가 작업이에요.',
  INVALID_ASSIST_OPTION: '이 단계에서 쓸 수 없는 옵션이에요.',
  ASSIST_AUDIENCE_NOT_AVAILABLE:
    '모둠·학급 학습지는 아직 준비 중이에요. 학생 개별 학습지만 만들 수 있어요.',
  ASSIST_PLAN_REQUIRED: '단계 설정을 저장해 변경 계획을 먼저 만들어 주세요.',
  ASSIST_PURPOSE_REQUIRED: '수업용인지 평가용인지 먼저 확인해 주세요.',
  ASSIST_OUTLINE_REQUIRED: '6단계는 구성안을 먼저 확인해야 본문을 만들 수 있어요.',
  ASSIST_FLOW_ACTIVE:
    'AI 도움 단계를 쓰는 학습지예요. 기존 보조 안내 방식은 이 판본에서 쓰지 않아요.',
  ASSIST_CONSISTENCY_FAILED:
    '문항·자료·배점이 서로 어긋나 승인할 수 없어요. 반려한 항목과 연결된 부분을 확인해 주세요.',
  ASSIST_EDIT_INVALID: '직접 수정한 문장에서 과제나 조건이 달라졌어요.',
  ASSIST_ALTERNATIVE_UNAVAILABLE: '짧은 대체 표현은 수업용의 해당 문장에서만 고를 수 있어요.',
  MAPPING_INCOMPLETE: '구성안의 문항 대응표가 완전하지 않아 본문을 만들 수 없어요.',
  TOTAL_POINTS_UNCONFIRMED:
    '문항별 배점 합계와 전체 배점을 확인해 주세요. 숫자로 확정하기 어려우면 총점 확인에 체크해 주세요.',
  LOCKED_TEXT: "'원문 그대로'로 잠근 문항은 문구를 바꿀 수 없어요.",
  TEACHER_REVIEW_REQUIRED:
    '모든 항목을 적용·원문 유지 중에서 고르고 교사 확인 항목을 모두 확인해 주세요.',
  PPTX_NOT_AVAILABLE: '4단계(슬라이드 배치)를 적용한 승인 판본에서만 PPTX를 만들 수 있어요.',
  PPTX_FAILED: 'PPTX 생성 검증에 실패했어요. 불완전한 파일은 내려받지 않았어요.',
  INVALID_CHANGE: '이 항목에는 쓸 수 없는 검토 방법이에요.',
});

export const ASSIST_CHECKS = Object.freeze([
  ['curriculum', '주제·목표·성취기준·평가기준·배점과 필수 문항이 원본과 일치합니다.'],
  ['correctness', '정답·계산·개념과 문항 누락·중복을 직접 확인했습니다.'],
  ['units', '수치와 단위의 정확성을 직접 확인했습니다.'],
  ['figures', '표·그림·슬라이드와 원본 자료가 일치하고 잘림이 없음을 확인했습니다.'],
  ['noAnswerLeak', '정답·풀이 단서와 학생 개인 정보가 드러나지 않습니다.'],
  [
    'equivalence',
    '원본과 같은 수행, 답안 유형, 자료의 정보량, 시간 조건, 채점기준인지 직접 확인했습니다.',
  ],
]);
