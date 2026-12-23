// Synthetic worksheets for the stage 9 "AI 도움 단계" tests and sample files.
// No real student, school or classroom data. The solar sheet follows the
// specification's §3 example; the other two are separate synthetic material.
import { createHash, randomUUID } from 'node:crypto';
import { createLearningWorksheetService } from '../../server/learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from '../../server/learning-worksheet-memory.mjs';
import { createAssistMockGenerator } from '../../server/learning-assist-mock.mjs';
import { worksheetDiagram } from './worksheet-sample.mjs';

export const ASSIST_CHECKS_ALL = Object.freeze({
  curriculum: true,
  correctness: true,
  units: true,
  figures: true,
  noAnswerLeak: true,
  equivalence: true,
});

const fixed = values => ({
  topic: values.topic,
  learningObjectives: values.learningObjectives,
  achievementStandards: values.achievementStandards ?? '자료에 근거해 판단하고 설명한다.',
  coreContent: values.coreContent ?? '자료 해석과 근거 제시',
  requiredTasks: values.requiredTasks,
  assessmentCriteria: 'TEACHER_ONLY_RUBRIC_CANARY',
  points: values.points,
  achievementLevel: values.achievementLevel ?? '요구한 과정과 근거를 모두 제시한다.',
});
const source = asset => ({ assetId: asset.id, sha256: asset.sha256, extractionConfirmed: true });

/** Specification §3: rooftop solar output on Monday and Tuesday. */
export function solarBase(asset) {
  return {
    title: '태양광 발전량 자료 해석',
    subject: '신재생에너지',
    unit: '태양광 발전',
    fixed: fixed({
      topic: '태양광 발전량 자료 해석',
      learningObjectives: '발전량 자료를 비교하고 자료에 근거해 판단한다.',
      requiredTasks: 'Q1은 계산 과정과 단위가 포함된 결과, Q2는 판단과 근거 한 가지가 필요하다.',
      points: '10',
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

/** Ohm's law lab: a long prompt with a safety rule, a 10-row table, an order and a structure. */
export function electricalBase(asset) {
  const rows = Array.from({ length: 10 }, (_, i) => [
    '측정 ' + (i + 1),
    (i + 1) * 1.5 + ' V',
    (i + 1) * 0.5 + ' A',
  ]);
  return {
    title: '옴의 법칙 실험 정리',
    subject: '전기·전자',
    unit: '직류 회로',
    fixed: fixed({
      topic: '옴의 법칙',
      learningObjectives: '전압과 전류의 관계를 측정 자료로 설명한다.',
      requiredTasks: 'Q1 관계 설명과 풀이 과정, Q2 순서 정리, Q3 장치 역할 설명',
      points: '10',
    }),
    studentAssessment: 'Q1 6점, Q2 2점, Q3 2점입니다.',
    items: [
      {
        id: 'Q1',
        prompt:
          '표의 측정 자료를 보고 전압이 커질 때 전류가 어떻게 변하는지 설명하시오. 측정값 두 개 이상을 근거로 쓰고, 저항값을 구하는 풀이 과정도 함께 쓰시오. 전원을 켠 상태에서 회로를 만지지 마시오. 실험 결과가 예상과 다르다면 그 까닭을 한 가지 쓰시오. 그래프를 그릴 때는 가로축에 전압, 세로축에 전류를 두고 단위를 반드시 적으시오.',
        points: 6,
        answerLines: 8,
        blocks: [{ type: 'table', headers: ['측정', '전압', '전류'], rows }],
      },
      {
        id: 'Q2',
        prompt: '실험 순서를 정리하시오.',
        points: 2,
        answerLines: 4,
        blocks: [
          {
            type: 'paragraph',
            text: '실험은 회로 구성 → 전원 연결 → 전압 측정 → 전류 측정 순서로 진행한다.',
          },
        ],
      },
      {
        id: 'Q3',
        prompt: '각 장치의 역할을 설명하시오.',
        points: 2,
        answerLines: 4,
        blocks: [
          {
            type: 'paragraph',
            text: '직류 회로는 전원, 스위치, 저항, 전류계로 구성된다.',
          },
        ],
      },
    ],
    editable: ['instruction'],
    source: source(asset),
  };
}

/** Renewable energy case with a required presentation and an approved teaching diagram. */
export function renewableBase(asset, { image = false } = {}) {
  const png = worksheetDiagram();
  return {
    title: '학교 풍력 발전기 설치 검토',
    subject: '신재생에너지',
    unit: '풍력 발전',
    fixed: fixed({
      topic: '풍력 발전 설치 조건',
      learningObjectives: '사례 자료를 읽고 설치 조건을 근거와 함께 판단한다.',
      requiredTasks: 'Q1 판단과 이유 두 가지, Q2 모둠 발표',
      points: '10',
    }),
    studentAssessment: 'Q1 6점, Q2 4점입니다.',
    items: [
      {
        id: 'Q1',
        prompt: '사례를 읽고 풍력 발전기 설치가 적절한지 판단하고 그 이유를 두 가지 쓰시오.',
        points: 6,
        answerLines: 6,
        blocks: [
          {
            type: 'paragraph',
            text: '가상의 한빛고등학교는 운동장 옆에 소형 풍력 발전기 설치를 검토하고 있다. 학교 주변의 연평균 풍속은 4 m/s이고, 발전기와 교실 사이의 거리는 30 m이다.',
          },
          ...(image
            ? [
                {
                  type: 'image',
                  mediaType: 'image/png',
                  dataBase64: png.toString('base64'),
                  sha256: createHash('sha256').update(png).digest('hex'),
                  alt: '빛이 태양전지와 전기 기구로 이어지는 가상 수업용 도식',
                },
              ]
            : []),
        ],
      },
      {
        id: 'Q2',
        prompt: '모둠별로 판단 결과를 1분 동안 발표하시오.',
        points: 4,
        answerLines: 3,
        blocks: [],
      },
    ],
    editable: ['instruction'],
    source: source(asset),
  };
}

/** The one explicit level 1 exception: exactly "빈칸을 채우시오.". */
export function blankBase(asset) {
  return {
    title: '에너지 전환 빈칸 채우기',
    subject: '과학',
    unit: '에너지 전환',
    fixed: fixed({
      topic: '에너지 전환',
      learningObjectives: '태양광 패널의 에너지 전환을 설명한다.',
      requiredTasks: 'Q1 빈칸 채우기',
      points: '2',
    }),
    studentAssessment: 'Q1 2점입니다.',
    items: [
      {
        id: 'Q1',
        prompt: '빈칸을 채우시오.',
        points: 2,
        answerLines: 2,
        blocks: [{ type: 'paragraph', text: '태양광 패널은 빛 에너지를 (   ) 에너지로 바꾼다.' }],
      },
    ],
    editable: ['instruction'],
    source: source(asset),
  };
}

export const TEACHER = Object.freeze({ uid: 'assist-teacher', role: 'teacher' });
export const STUDENT = Object.freeze({ uid: 'assist-student', role: 'student' });
export const OTHER_STUDENT = Object.freeze({ uid: 'assist-student-b', role: 'student' });
export const OTHER_TEACHER = Object.freeze({ uid: 'assist-teacher-b', role: 'teacher' });
export const CLASS_ID = 'assist-class';
export const OTHER_CLASS_ID = 'assist-class-b';

/** Memory service with the labelled mock generator; every model call is recorded. */
// live: { assistReady, aiPolicy } runs the trusted live path (as the Netlify server would) with
// the labelled mock answering; assistReady stands for the level 2·6 switch (C36).
export async function assistSetup({
  override = null,
  base = solarBase,
  forbidden = [],
  live = null,
} = {}) {
  const calls = [];
  const mock = createAssistMockGenerator({ override });
  const deps = createMemoryWorksheetDependencies({
    identities: {
      teacher: { ...TEACHER },
      student: { ...STUDENT },
      'other-student': { ...OTHER_STUDENT },
      'other-teacher': { ...OTHER_TEACHER },
    },
    classes: {
      [CLASS_ID]: { status: 'active', consentEpoch: 0, forbiddenPersonalValues: forbidden },
      [OTHER_CLASS_ID]: { status: 'active', consentEpoch: 0 },
    },
    members: {
      [CLASS_ID]: {
        [TEACHER.uid]: { role: 'teacher', status: 'active' },
        [STUDENT.uid]: { role: 'student', status: 'active' },
        [OTHER_STUDENT.uid]: { role: 'student', status: 'active' },
      },
      [OTHER_CLASS_ID]: { [OTHER_TEACHER.uid]: { role: 'teacher', status: 'active' } },
    },
    provider: {
      ...(live ? { mode: 'live', trustedLive: true, assistReady: live.assistReady } : {}),
      async generateAssist(input, options) {
        calls.push(structuredClone(input));
        return mock.generateAssist(input, options);
      },
    },
    mockProviderAllowed: !live,
    liveProviderAllowed: Boolean(live),
    ...(live?.aiPolicy ? { aiPolicy: live.aiPolicy } : {}),
  });
  const service = createLearningWorksheetService(deps);
  const call = (body, who = TEACHER) =>
    service.execute({ classId: CLASS_ID, requestId: randomUUID(), ...body }, who);
  const { asset } = await call({
    action: 'import',
    kind: 'text',
    name: 'synthetic-original.txt',
    text: 'SYNTHETIC_ORIGINAL_ONLY',
  });
  const ctx = { deps, service, call, calls, asset, sheet: null, result: null };
  ctx.create = async (make = base, { studentId = STUDENT.uid, support = {} } = {}) => {
    const created = await call({
      action: 'create',
      studentId,
      base: make(asset),
      support: { teacherNeeds: '', preferences: [], useEmotion: false, ...support },
    });
    ctx.sheet = created.worksheet;
    ctx.result = created;
    return created;
  };
  ctx.mutate = async (action, extra = {}, who = TEACHER) => {
    const result = await call(
      { action, worksheetId: ctx.sheet.id, revision: ctx.sheet.revision, ...extra },
      who,
    );
    if (result.worksheet) ctx.sheet = result.worksheet;
    ctx.result = result;
    return result;
  };
  await ctx.create(base);
  return ctx;
}

export function assistConfig(level, { items = ['Q1', 'Q2'], ...extra } = {}) {
  return {
    schemaVersion: 2,
    audience: 'individual',
    mode: 'adapt',
    purpose: 'practice',
    purposeConfirmed: true,
    assistLevel: level,
    targetItemIds: items,
    lockedTextItemIds: [],
    extraOperations: [],
    options:
      level === 5 ? { template: 'activity-card' } : level === 3 ? { visualKind: 'table' } : {},
    designCriteriaAccepted: ['tone', 'worksheetTemplate', 'redesign'],
    ...extra,
  };
}

/** Applies every pending operation, keeps every hold, then approves with all checks. */
export async function approveAll(ctx) {
  for (const op of ctx.sheet.assistWork.operations)
    if (op.status === 'pending')
      await ctx.mutate('assist-review', { operationId: op.id, decision: 'apply' });
    else if (op.status === 'held')
      await ctx.mutate('assist-review', { operationId: op.id, decision: 'keep' });
  return ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL });
}

/** Saves a level, generates (outline → confirm → body for level 6) and approves. */
export async function runLevel(ctx, level, extra = {}) {
  await ctx.mutate('assist-config', { assist: assistConfig(level, extra) });
  if (level === 6) {
    await ctx.mutate('assist-generate', { stage: 'outline' });
    await ctx.mutate('assist-outline', { decision: 'confirm' });
    await ctx.mutate('assist-generate', { stage: 'body' });
  } else await ctx.mutate('assist-generate');
  return approveAll(ctx);
}
