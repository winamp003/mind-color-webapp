import test from 'node:test';
import assert from 'node:assert/strict';
import { getLearningCriteriaCorpus } from '../server/learning-criteria-documents.mjs';
import { createLearningGenerationProvider } from '../server/learning-generation-live.mjs';
const corpus = getLearningCriteriaCorpus(),
  env = {
    LEARNING_GENERATION_ENABLED: 'true',
    OPENAI_MODEL: 'gpt-6-luna',
    OPENAI_API_KEY: 'OFFLINE_ONLY',
  };
function fixture() {
  const c = structuredClone(corpus.criteria[0]),
    e = {
      ...structuredClone(corpus.sources[0].evidence[0]),
      criterionId: c.id,
      verified: true,
      mock: false,
      externalUseAllowed: true,
      registration: 'approved',
      documentKind: 'teacher-authored-criteria',
      originalTextRetrieved: false,
    };
  return {
    base: {
      subject: '신재생에너지',
      unit: '태양광',
      fixed: {
        topic: '전력과 에너지',
        learningObjectives: '전력과 에너지를 계산한다.',
        achievementStandards: '단위와 가정을 설명한다.',
        coreContent: 'P=VI, E=Pt',
        requiredTasks: '같은 원본문항을 모두 수행한다.',
        assessmentCriteria: 'PRIVATE_ANSWER_CANARY',
        points: '10',
        achievementLevel: '동일 계산과 설명',
      },
      editable: ['instruction'],
      studentAssessment: 'PRIVATE_ASSESSMENT_CANARY',
      items: [
        {
          id: 'Q1',
          prompt: '주어진 전압과 전류로 전력과 에너지를 계산하고 가정을 설명하세요.',
          points: 10,
          blocks: [],
        },
      ],
    },
    support: {
      teacherNeeds: '과제 시작 순서를 정리하는 안내가 필요하다.',
      learningLevel: '',
      preferences: ['단계별 설명'],
      useEmotion: false,
    },
    changes: [
      {
        id: 'change',
        itemId: 'Q1',
        field: 'instruction',
        proposed: '원래 문항을 모두 수행하는 활동 안내.',
        reason: '독립적으로 확인한 지원 요구.',
        method: '원본을 유지하는 교사 검토 안내',
        evidenceIds: [e.id],
      },
    ],
    criteria: [{ ...c, ...e, id: c.id, status: 'approved' }],
    evidence: [e],
  };
}
function provider() {
  const requests = [];
  return {
    requests,
    value: createLearningGenerationProvider({
      env,
      fetchImpl: async (_, o) => {
        requests.push(JSON.parse(o.body));
        return new Response(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-6-luna',
            output: [
              {
                type: 'message',
                role: 'assistant',
                status: 'completed',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({
                      changes: [
                        {
                          id: 'c1',
                          text: '문항을 먼저 읽고 요구된 풀이와 설명을 모두 작성하세요.',
                          reviewCode: 'NONE',
                        },
                      ],
                    }),
                  },
                ],
              },
            ],
          }),
          { headers: { 'Content-Type': 'application/json' } },
        );
      },
    }),
  };
}
test('validated facts reach the model while private rubric and arbitrary authorization fields stay out', async () => {
  const f = fixture(),
    before = structuredClone(f),
    p = provider();
  f.authorization = { fakeSecret: 'PRIVATE_CLIENT_AUTHORITY' };
  await p.value.generate(f);
  const data = JSON.parse(p.requests[0].input[0].content[0].text);
  assert.equal(data.authorization.supportRequirementsConfirmed, true);
  assert.equal(data.authorization.criteriaApproved, true);
  assert.equal(data.authorization.linkedEvidenceVerified, true);
  assert.equal(data.authorization.finalTeacherApprovalRequired, true);
  assert.deepEqual(data.authorization.permittedChanges, [
    { id: 'c1', field: 'instruction', criteria: ['k1'], evidence: ['e1'] },
  ]);
  assert.deepEqual(data.authorization.supportBasis, [
    { criterion: 'k1', requirement: 'teacher-confirmed-need' },
  ]);
  assert.ok(!JSON.stringify(p.requests).includes('PRIVATE_'));
  assert.deepEqual(f.base, before.base);
  assert.match(p.requests[0].instructions, /private teacher rubric.*deliberately withheld/i);
});
test('caller confirmation booleans cannot replace a missing actual support prerequisite', async () => {
  const f = fixture();
  f.support = { teacherNeeds: '', learningLevel: '', preferences: [], useEmotion: false };
  f.authorization = { supportRequirementsConfirmed: true, criteriaApproved: true };
  const p = provider();
  await assert.rejects(p.value.generate(f), e => e.code === 'INVALID_REQUEST');
  assert.equal(p.requests.length, 0);
});
test('teacher allowed fields remain mandatory and cannot be granted by proposed text or caller metadata', async () => {
  for (const editable of [undefined, [], ['hint'], ['instruction', 'assessmentCriteria']]) {
    const f = fixture();
    f.base.editable = editable;
    f.authorization = { permittedChanges: [{ field: 'instruction' }] };
    const p = provider();
    await assert.rejects(p.value.generate(f), e => e.code === 'INVALID_REQUEST');
    assert.equal(p.requests.length, 0);
  }
});
