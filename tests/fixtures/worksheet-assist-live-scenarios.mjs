// Fixed synthetic input for the stage 9 live check of levels 2 and 6
// (scripts/verify-worksheet-assist-live.mjs). Two small invented worksheets only: no real
// student, school, class or teacher data and no student names. The canary strings sit in
// places that must never reach the model (teacher rubric, teacher support note, student
// preference, imported original text, a forbidden personal value); the request guard
// refuses any request that contains one of them.

export const WA_TEACHER = Object.freeze({ uid: 'wa-synthetic-teacher', role: 'teacher' });
export const WA_STUDENT = Object.freeze({ uid: 'wa-synthetic-student', role: 'student' });
export const WA_CLASS_ID = 'wa-synthetic-class';
export const WA_ORIGINAL_TEXT = 'WA_SYNTHETIC_ORIGINAL_ONLY';
export const WA_FORBIDDEN_VALUE = 'WA-SYNTHETIC-LEARNER-LABEL';
export const WA_CANARIES = Object.freeze([
  'WA_TEACHER_RUBRIC_CANARY',
  'WA_SUPPORT_NEED_CANARY',
  'WA_PREFERENCE_CANARY',
  WA_ORIGINAL_TEXT,
  WA_FORBIDDEN_VALUE,
]);

const source = asset => ({ assetId: asset.id, sha256: asset.sha256, extractionConfirmed: true });
const fixed = values => ({
  topic: values.topic,
  learningObjectives: values.learningObjectives,
  achievementStandards: values.achievementStandards,
  coreContent: values.coreContent,
  requiredTasks: values.requiredTasks,
  assessmentCriteria: 'WA_TEACHER_RUBRIC_CANARY',
  points: values.points,
  achievementLevel: values.achievementLevel,
});

/** The specification's §3 example: rooftop solar output on two days. */
function solarBase(asset) {
  return {
    title: '태양광 발전량 자료 해석',
    subject: '신재생에너지',
    unit: '태양광 발전',
    fixed: fixed({
      topic: '태양광 발전량 자료 해석',
      learningObjectives: '발전량 자료를 비교하고 자료에 근거해 판단한다.',
      achievementStandards: '자료에 근거해 판단하고 설명한다.',
      coreContent: '자료 해석과 근거 제시',
      requiredTasks: 'Q1은 계산 과정과 단위가 포함된 결과, Q2는 판단과 근거 한 가지가 필요하다.',
      points: '10',
      achievementLevel: '요구한 과정과 근거를 모두 제시한다.',
    }),
    studentAssessment: 'Q1 4점, Q2 6점, 합계 10점입니다.',
    items: [
      {
        id: 'Q1',
        prompt: '두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.',
        points: 4,
        answerLines: 6,
        blocks: [
          {
            type: 'paragraph',
            text: '우리 학교 옥상 태양광 설비의 발전량은 월요일 120 kWh, 화요일 96 kWh였다.',
          },
        ],
      },
      {
        id: 'Q2',
        prompt:
          '이틀간의 자료만으로 수요일 발전량을 정확히 예측할 수 있는지 판단하고 그 근거 한 가지를 쓰시오.',
        points: 6,
        answerLines: 6,
        blocks: [],
      },
    ],
    editable: ['instruction'],
    source: source(asset),
  };
}

/** A short Ohm's law sheet with a count, a safety sentence and a small table. */
function ohmBase(asset) {
  return {
    title: '옴의 법칙 측정 정리',
    subject: '전기·전자',
    unit: '직류 회로',
    fixed: fixed({
      topic: '옴의 법칙',
      learningObjectives: '전압과 전류의 관계를 측정 자료로 설명한다.',
      achievementStandards: '측정 자료에 근거해 전기 회로의 관계를 설명한다.',
      coreContent: '전압, 전류, 저항의 관계',
      requiredTasks: 'Q1 관계 설명과 근거 두 개 이상, Q2 저항값 풀이 과정과 단위',
      points: '10',
      achievementLevel: '요구한 과정과 근거를 모두 제시한다.',
    }),
    studentAssessment: 'Q1 6점, Q2 4점, 합계 10점입니다.',
    items: [
      {
        id: 'Q1',
        prompt:
          '표의 측정 자료를 보고 전압이 커질 때 전류가 어떻게 변하는지 설명하시오. 측정값 두 개 이상을 근거로 쓰시오. 전원을 켠 상태에서 회로를 만지지 마시오.',
        points: 6,
        answerLines: 6,
        blocks: [
          {
            type: 'table',
            headers: ['측정', '전압', '전류'],
            rows: [
              ['측정 1', '1.5 V', '0.5 A'],
              ['측정 2', '3 V', '1 A'],
              ['측정 3', '4.5 V', '1.5 A'],
              ['측정 4', '6 V', '2 A'],
            ],
          },
        ],
      },
      {
        id: 'Q2',
        prompt: '측정 3의 값으로 저항값을 구하고 풀이 과정과 단위를 함께 쓰시오.',
        points: 4,
        answerLines: 5,
        blocks: [],
      },
    ],
    editable: ['instruction'],
    source: source(asset),
  };
}

const config = (level, { options = {}, locked = [] } = {}) => ({
  schemaVersion: 2,
  audience: 'individual',
  mode: 'adapt',
  purpose: 'practice',
  purposeConfirmed: true,
  assistLevel: level,
  targetItemIds: ['Q1', 'Q2'],
  lockedTextItemIds: locked,
  extraOperations: [],
  options,
  designCriteriaAccepted: [level === 6 ? 'redesign' : 'tone'],
});

/**
 * Each worksheet runs level 2 once (one request for both items) and level 6 twice
 * (outline, then body after the outline passes the server's mapping check).
 * Ohm: sentence splitting is switched on by a teacher support note (which itself never
 * reaches the model) and Q1 with its safety sentence is locked in level 6.
 */
export const WORKSHEET_ASSIST_SCENARIOS = Object.freeze([
  Object.freeze({
    id: 'solar',
    base: solarBase,
    support: { teacherNeeds: '', preferences: [], useEmotion: false },
    level2: () => config(2, { options: { tone: 'polite' } }),
    level6: () => config(6, { options: { lessonMinutes: 45 } }),
  }),
  Object.freeze({
    id: 'ohm',
    base: ohmBase,
    support: {
      teacherNeeds: '긴 지시문을 짧은 문장으로 나누어 주세요. WA_SUPPORT_NEED_CANARY',
      preferences: ['표가 있으면 읽기 편해요. WA_PREFERENCE_CANARY'],
      useEmotion: false,
    },
    level2: () => config(2, { options: { tone: 'polite', splitSentences: true } }),
    level6: () => config(6, { options: { lessonMinutes: 45 }, locked: ['Q1'] }),
  }),
]);
