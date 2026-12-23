import {
  createLearningWorksheetHandler,
  createLearningWorksheetService,
  worksheetHash,
} from './learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from './learning-worksheet-memory.mjs';
import { createLearningResearchProvider } from './learning-research-catalog.mjs';
import { createAssistMockGenerator } from './learning-assist-mock.mjs';
import { createCohortMockProvider } from './learning-cohort-mock.mjs';
import { COHORT_DEMO_CLASSES, cohortDemoData } from './learning-cohort-demo-data.mjs';
import { randomUUID } from 'node:crypto';

export async function createWorksheetDemoHandler() {
  const { renderWorksheetPdf } = await import('./worksheet-pdf.mjs');
  const { extractWorksheetSource } = await import('./worksheet-import.mjs');
  const assistMock = createAssistMockGenerator();
  const catalog = createLearningResearchProvider(),
    documentHash = worksheetHash('local-workflow-fixture-v1');
  const criterion = {
    id: 'LOCAL-WORKFLOW-ONLY',
    title: '로컬 절차 검증용 가상 문서 · 실제 논문 아님',
    method: '교사가 허용한 안내 문구와 준비 활동만 검토',
    edition: 'synthetic-local-v1',
    page: '가상 항목 1',
    quote: '교사 검토 절차를 검증하는 가상 예시입니다.',
    documentHash,
    mock: true,
    scope: 'extension',
    limits: '효과를 검증한 논문이나 수업 권고가 아닙니다.',
  };
  const evidence = {
    ...criterion,
    id: 'LOCAL-EVIDENCE-ONLY',
    criterionId: criterion.id,
    verified: true,
  };
  // 추가 기능 2: synthetic students, paper consents and this week's card choices for the
  // group and class worksheets, and the labelled mock proposal (no model call in DEV).
  const cohortDemo = cohortDemoData();
  const deps = createMemoryWorksheetDependencies({
    mockProviderAllowed: true,
    assignments: cohortDemo.assignments,
    cohortProvider: createCohortMockProvider(),
    renderPdf: renderWorksheetPdf,
    extractSource: extractWorksheetSource,
    identities: {
      worksheetDemoTeacher: { uid: 'demo-teacher', role: 'teacher' },
      worksheetDemoStudent: { uid: 'demo-student-a', role: 'student' },
      worksheetDemoOther: { uid: 'demo-student-b', role: 'student' },
      ...cohortDemo.identities,
    },
    classes: {
      'demo-class-1': { ...COHORT_DEMO_CLASSES['demo-class-1'], status: 'active', consentEpoch: 0 },
      'demo-class-2': { ...COHORT_DEMO_CLASSES['demo-class-2'], status: 'active', consentEpoch: 0 },
      'demo-class-3': { ...COHORT_DEMO_CLASSES['demo-class-3'], status: 'active', consentEpoch: 0 },
    },
    members: {
      'demo-class-1': {
        'demo-teacher': { role: 'teacher', status: 'active' },
        'demo-student-a': { role: 'student', status: 'active' },
        'demo-student-b': { role: 'student', status: 'active' },
        ...cohortDemo.members['demo-class-1'],
      },
      'demo-class-2': { 'demo-teacher': { role: 'teacher', status: 'active' } },
      // The demo teacher only teaches here (전기전자): group and class worksheets only.
      'demo-class-3': cohortDemo.members['demo-class-3'],
    },
    documents: {
      ...cohortDemo.documents,
      'schoolRoster/demo-student-a': { name: '가상 학생 A', label: '' },
      'schoolRoster/demo-student-b': { name: '가상 학생 B', label: '' },
      'classes/demo-class-1/sharedRecords/demo-shared-a': {
        authorUid: 'demo-student-a',
        emotions: ['편안해요'],
        teacherEpoch: 0,
      },
    },
    provider: {
      async search() {
        return {
          ...(await catalog.search()),
          criteria: [criterion],
          evidence: [evidence],
          mock: true,
        };
      },
      async generate(input) {
        return { changes: input.changes.map(change => ({ id: change.id, text: change.proposed })) };
      },
      // AI 도움 단계 2·6단계: labelled synthetic mock text only (no model call in DEV).
      generateAssist: assistMock.generateAssist,
    },
  });
  // An explicitly labelled, synthetic pre-approved example makes the student
  // preview inspectable. These fixture checks are never a real teacher approval.
  const service = createLearningWorksheetService(deps),
    identity = { uid: 'demo-teacher', role: 'teacher' },
    classId = 'demo-class-1';
  const run = (action, value = {}) =>
    service.execute({ action, classId, requestId: randomUUID(), ...value }, identity);
  const original =
    '태양광 발전의 원리\n태양광 패널이 빛을 전기에너지로 바꾸는 과정을 설명하고, 학교 옥상에 설치할 때의 장점과 한계를 비교한다.';
  const { asset } = await run('import', {
    kind: 'text',
    name: '태양광발전_가상원본.txt',
    text: original,
  });
  const base = {
    title: '태양광 발전 이해 · 사전 승인 가상 예시',
    subject: '과학',
    unit: '에너지 전환',
    fixed: {
      topic: '태양광 발전',
      learningObjectives:
        '빛이 전기에너지로 전환되는 과정을 설명하고 설치의 장점과 한계를 비교한다.',
      achievementStandards: '에너지 전환 원리를 설명하고 근거를 들어 적용 방안을 비교한다.',
      coreContent: '태양광 패널, 에너지 전환, 발전 조건과 한계',
      requiredTasks: 'Q1 과정 설명과 Q2 장점 및 한계 비교를 모두 수행한다.',
      assessmentCriteria: '교사용 검토: 과학 개념과 비교 근거의 정확성',
      points: '10',
      achievementLevel: '과정을 정확히 설명하고 장점과 한계에 각각 근거를 제시한다.',
    },
    studentAssessment: '두 문항 모두 응답해 주세요. 각 문항 5점입니다.',
    items: [
      {
        id: 'Q1',
        prompt: '태양광 발전에서 에너지가 바뀌는 과정을 설명하시오.',
        points: 5,
        answerLines: 6,
        blocks: [],
      },
      {
        id: 'Q2',
        prompt: '학교 옥상에 태양광 패널을 설치할 때의 장점과 한계를 비교하시오.',
        points: 5,
        answerLines: 8,
        blocks: [],
      },
    ],
    editable: ['instruction', 'preparation', 'example', 'hint'],
    source: { assetId: asset.id, sha256: asset.sha256, extractionConfirmed: true },
  };
  let { worksheet } = await run('create', {
    studentId: 'demo-student-a',
    base,
    support: {
      teacherNeeds: '가상 교사가 확인한 단계별 안내 요구',
      learningLevel: '',
      preferences: [],
      useEmotion: false,
    },
  });
  const mutate = async (action, value = {}) => {
    const result = await run(action, {
      worksheetId: worksheet.id,
      revision: worksheet.revision,
      ...value,
    });
    if (result.worksheet) worksheet = result.worksheet;
    return result;
  };
  await mutate('search');
  await mutate('criterion-review', { criterionId: criterion.id, decision: 'approved' });
  await mutate('plan', {
    changes: [
      {
        id: 'change-1',
        itemId: 'Q1',
        field: 'preparation',
        proposed: '설명하기 전에 관찰할 내용을 짧게 정리한 뒤, 원래 문항에 답해 보세요.',
        reason: '가상 지원 요구에 맞춘 절차 검증용 계획',
        method: '선택형 준비 안내 · 모의 예시',
        evidenceIds: [evidence.id],
      },
    ],
  });
  await mutate('generate');
  await mutate('review', { changeId: 'change-1', decision: 'approved' });
  await mutate('approve', {
    checks: { curriculum: true, correctness: true, units: true, figures: true, noAnswerLeak: true },
  });
  await mutate('publish');
  return createLearningWorksheetHandler(deps);
}
