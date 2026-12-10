import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  getLearningCriteriaCorpus,
  LEARNING_TRANSFORMATION_PRIORITIES,
  LEARNING_TRANSFORMATION_RULES,
  LEARNING_TEACHER_REVIEW_CODES,
  learningCriterionApplies,
} from '../server/learning-criteria-documents.mjs';
import { createLearningGenerationProvider } from '../server/learning-generation-live.mjs';
import { createLearningVerificationRuntime } from '../scripts/verify-learning-live.mjs';
import { createLearningWorksheetController } from '../src/learning-worksheets.js';
import { renderLearningWorksheets } from '../src/views/learning-worksheets.js';
const corpus = getLearningCriteriaCorpus(),
  CID = 'synthetic-verification-class',
  copy = structuredClone;
const env = {
  LEARNING_GENERATION_ENABLED: 'true',
  OPENAI_API_KEY: 'SYNTHETIC_PRIORITY_KEY',
  OPENAI_MODEL: 'gpt-6-luna',
};
const response = v =>
    new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } }),
  usage = {
    input_tokens: 160,
    output_tokens: 40,
    total_tokens: 200,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
  };
const completion = changes => ({
  status: 'completed',
  model: 'gpt-6-luna',
  usage,
  output: [
    {
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: JSON.stringify({ changes }) }],
    },
  ],
});
function input(index = 0) {
  const source = corpus.sources[index],
    definition = corpus.criteria[index],
    e = {
      ...copy(source.evidence[0]),
      criterionId: definition.id,
      verified: true,
      mock: false,
      externalUseAllowed: true,
      registration: 'approved',
      documentKind: corpus.documentKind,
      originalTextRetrieved: false,
    };
  return {
    base: {
      subject: '신재생에너지',
      unit: '태양광 발전',
      editable: [...definition.allowedChanges],
      fixed: {
        topic: '전력과 에너지',
        learningObjectives: '전력과 에너지를 계산한다.',
        achievementStandards: '단위와 가정을 설명한다.',
        coreContent: 'P=VI, E=Pt',
        requiredTasks: '전력과 에너지를 계산하고 설명한다.',
        assessmentCriteria: 'PRIVATE_RUBRIC',
        points: '10',
        achievementLevel: '동일 계산과 설명',
      },
      items: [
        {
          id: 'Q1',
          prompt:
            '태양광 모듈이 일정하게 출력할 때 전력과 전기에너지를 계산하고 가정을 설명하세요.',
          points: 10,
          blocks: [],
        },
      ],
    },
    changes: [
      {
        id: 'change-a',
        itemId: 'Q1',
        field: definition.allowedChanges[0],
        proposed: '원래 과제를 유지하며 시작 순서를 안내한다.',
        reason: '확인한 학습 지원 요구에 따른다.',
        method: '교사가 허용한 안내',
        evidenceIds: [e.id],
      },
    ],
    support: {
      teacherNeeds: '주어진 값과 구할 양을 구분하는 단계별 지원이 필요하다.',
      learningLevel: '',
      preferences: ['단계별 설명'],
      useEmotion: false,
    },
    criteria: [{ ...copy(definition), ...e, id: definition.id, status: 'approved' }],
    evidence: [e],
  };
}
async function harness({
  reply = () => [
    {
      id: 'c1',
      text: '주어진 값과 구할 양을 구분한 뒤 풀이 순서를 정리하세요.',
      reviewCode: 'NONE',
    },
  ],
  support,
} = {}) {
  const receipt = {
      schemaVersion: 1,
      storeName: corpus.storeName,
      corpusVersion: corpus.version,
      vectorStoreId: 'vs_priority_fixture',
      sources: corpus.sources.map((s, i) => ({
        sourceId: s.id,
        edition: s.edition.id,
        sha256: s.documentHash,
        fileId: 'file-priority_' + i,
        sourceKey: s.id + ':' + s.documentHash,
        indexingStatus: 'completed',
        rights: {
          approved: true,
          basis: 'author-created',
          reviewedBy: 'synthetic-owner',
          reviewedAt: '2026-12-08T00:00:00.000Z',
          reference: 'SYNTHETIC_PERMISSION',
        },
      })),
    },
    approval = {
      schemaVersion: 1,
      criteria: corpus.criteria.map(c => ({
        criterionId: c.id,
        sourceId: c.sourceId,
        version: c.version,
        approved: true,
        reviewedBy: 'synthetic-teacher',
        reviewedAt: '2026-12-08T00:00:00.000Z',
        allowedSubjects: ['신재생에너지'],
        allowedGrades: ['10'],
      })),
    };
  const fullEnv = {
      ...env,
      LEARNING_LIVE_VERIFICATION_APPROVED: 'true',
      LEARNING_WORKSHEETS_ENABLED: 'true',
      LEARNING_RESEARCH_API_ENABLED: 'true',
      LEARNING_VECTOR_STORE_ID: receipt.vectorStoreId,
      VECTOR_STORE_ID: 'vs_emotion_existing',
      LEARNING_RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(receipt),
      LEARNING_APPROVED_CRITERIA: JSON.stringify(approval),
      LEARNING_CRITERIA_EXPIRES_AT: '2099-01-01T00:00:00.000Z',
      LEARNING_STORAGE_ZERO_COST_CONFIRMED: 'true',
    },
    calls = [];
  const runtime = await createLearningVerificationRuntime({
    env: fullEnv,
    fetchImpl: async (url, options) => {
      const p = JSON.parse(options.body);
      calls.push(p);
      return response(
        p.tools
          ? {
              status: 'completed',
              model: 'gpt-6-luna',
              usage,
              output: [
                {
                  type: 'file_search_call',
                  status: 'completed',
                  results: corpus.sources.map((s, i) => ({
                    file_id: receipt.sources[i].fileId,
                    text: s.content,
                  })),
                },
              ],
            }
          : completion(reply(JSON.parse(p.input[0].content[0].text))),
      );
    },
  });
  let sheet = runtime.deps.data.get('learningWorksheets/' + runtime.initialWorksheetId);
  if (support) {
    sheet.support = { ...sheet.support, ...support };
    runtime.deps.data.set('learningWorksheets/' + sheet.id, sheet);
  }
  const original = copy(sheet.base);
  const run = async (action, extra = {}) => {
    const res = await runtime.handler(
      new Request('http://127.0.0.1:49000/__learning/worksheets', {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:49000',
          Authorization: 'Bearer teacher',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action,
          classId: CID,
          requestId: randomUUID(),
          worksheetId: sheet.id,
          revision: sheet.revision,
          ...extra,
        }),
      }),
    );
    let data;
    if (res.headers.get('content-type')?.includes('application/json')) {
      data = await res.json();
      if (data.worksheet) sheet = data.worksheet;
    }
    return { res, data };
  };
  return {
    run,
    runtime,
    calls,
    original,
    get sheet() {
      return sheet;
    },
    async select(index = 0) {
      assert.equal(
        (
          await run('criterion-review', {
            criterionId: corpus.criteria[index].id,
            decision: 'approved',
          })
        ).res.status,
        200,
      );
    },
    plan(index = 0, id = 'change-a') {
      const c = corpus.criteria[index];
      return {
        id,
        itemId: 'Q1',
        field: c.allowedChanges[0],
        proposed: '원래 과제를 유지하며 시작 순서를 안내한다.',
        reason: '확인한 학습 지원 요구에 따른다.',
        method: '교사가 허용한 안내',
        evidenceIds: c.evidenceIds,
      };
    },
  };
}
const checks = {
  curriculum: true,
  correctness: true,
  units: true,
  figures: true,
  noAnswerLeak: true,
};
test('the complete documents share the server priority rules and separate Malik editions without original excerpts', () => {
  assert.equal(LEARNING_TRANSFORMATION_PRIORITIES.length, 5);
  for (const s of corpus.sources) {
    const file = readFileSync('.tools/learning-research/' + s.fileName, 'utf8');
    assert.equal(file, s.content);
    assert.equal(createHash('sha256').update(file).digest('hex'), s.documentHash);
    for (const rule of [...LEARNING_TRANSFORMATION_PRIORITIES, ...LEARNING_TRANSFORMATION_RULES])
      assert.ok(file.includes(rule), rule);
    assert.ok(file.includes('논문에서 직접 실험한 사례가 아닌 프로젝트의 교사 제안 사례'));
    assert.ok(file.includes('적용 가능:'));
    assert.ok(file.includes('적용 금지:'));
  }
  const m = corpus.sources[1];
  assert.equal(m.originalResearch.year, 2024);
  assert.equal(m.originalResearch.doi, '10.26300/b47y-mh41');
  assert.equal(m.originalResearch.publicationYear, 2025);
  assert.equal(m.originalResearch.publicationDoi, '10.1111/bjet.13571');
  assert.ok(m.content.includes('2024'));
  assert.ok(m.content.includes('2025'));
});
test('server requires confirmed teacher needs or voluntary student choice instead of applying all criteria', () => {
  for (const c of corpus.criteria)
    assert.equal(
      learningCriterionApplies(c, {
        teacherNeeds: '',
        learningLevel: '',
        preferences: [],
        useEmotion: false,
      }),
      false,
    );
  assert.equal(
    learningCriterionApplies(corpus.criteria[0], { teacherNeeds: '시작 지원 필요' }),
    true,
  );
  assert.equal(
    learningCriterionApplies(corpus.criteria[1], { learningLevel: '선수 개념 확인 필요' }),
    true,
  );
  const c = corpus.criteria[2];
  assert.equal(
    learningCriterionApplies(c, {
      teacherNeeds: '교사가 휴식을 원함',
      preferences: [],
      useEmotion: false,
    }),
    false,
  );
  assert.equal(
    learningCriterionApplies(c, { preferences: ['바로 시작하기'], useEmotion: false }),
    true,
  );
  assert.equal(learningCriterionApplies(c, { useEmotion: false }, { emotions: ['불안'] }), false);
  assert.equal(learningCriterionApplies(c, { useEmotion: true }, { emotions: ['불안'] }), true);
});
test('generation sends only the selected criterion, exact ordered rules, and a strict held-change outcome schema', async () => {
  const data = input(1),
    calls = [],
    provider = createLearningGenerationProvider({
      env,
      fetchImpl: async (url, o) => {
        calls.push(JSON.parse(o.body));
        return response(
          completion([
            { id: 'c1', text: '주어진 값과 구할 양을 먼저 구분하세요.', reviewCode: 'NONE' },
          ]),
        );
      },
    });
  await provider.generate(data);
  assert.equal(calls.length, 1);
  const p = calls[0],
    out = JSON.parse(p.input[0].content[0].text);
  assert.deepEqual(out.policy.priorities, LEARNING_TRANSFORMATION_PRIORITIES);
  assert.deepEqual(out.policy.rules, LEARNING_TRANSFORMATION_RULES);
  assert.equal(out.criteria.length, 1);
  assert.equal(out.criteria[0].role, corpus.criteria[1].role);
  assert.equal(out.evidence[0].section, 'MALIK-01');
  assert.ok(!JSON.stringify(out).includes('SARGAZI-01'));
  assert.ok(!JSON.stringify(out).includes('PRIVATE_RUBRIC'));
  assert.deepEqual(p.text.format.schema.properties.changes.items.required, [
    'id',
    'text',
    'reviewCode',
  ]);
  assert.deepEqual(p.text.format.schema.properties.changes.items.properties.text.type, [
    'string',
    'null',
  ]);
  for (const line of LEARNING_TRANSFORMATION_PRIORITIES) assert.ok(p.instructions.includes(line));
});
test('unconfirmed support is rejected by the generation provider before any upstream request', async () => {
  for (const index of [0, 1, 2]) {
    const data = input(index);
    data.support = { teacherNeeds: '', learningLevel: '', preferences: [], useEmotion: false };
    let calls = 0;
    const provider = createLearningGenerationProvider({
      env,
      fetchImpl: async () => {
        calls++;
      },
    });
    await assert.rejects(provider.generate(data), e => e.code === 'INVALID_REQUEST');
    assert.equal(calls, 0);
  }
});
test('every unresolved conflict, support, assessment or safety outcome is held with its evidence and cannot be approved directly', async () => {
  for (const code of LEARNING_TEACHER_REVIEW_CODES) {
    const h = await harness({ reply: () => [{ id: 'c1', text: null, reviewCode: code }] });
    const search = await h.run('search');
    assert.equal(search.data.researchMode, 'openai-teacher-criteria-search');
    await h.select();
    assert.equal((await h.run('plan', { changes: [h.plan()] })).res.status, 200);
    assert.equal((await h.run('generate')).res.status, 200);
    const c = h.sheet.draft.changes[0];
    assert.equal(c.status, 'held');
    assert.equal(c.code, code);
    assert.equal(c.text, '');
    assert.deepEqual(c.evidenceIds, corpus.criteria[0].evidenceIds);
    assert.deepEqual(h.sheet.base, h.original);
    assert.equal((await h.run('review', { changeId: c.id, decision: 'approved' })).res.status, 409);
    assert.equal((await h.run('approve', { checks })).res.status, 409);
    assert.equal((await h.run('pdf', { basic: false })).res.status, 409);
    assert.equal((await h.run('publish')).res.status, 409);
    const controller = createLearningWorksheetController({ getToken: async () => null }),
      html = renderLearningWorksheets({
        ...controller.state,
        classId: CID,
        role: 'teacher',
        worksheet: h.sheet,
        students: [],
        researchMode: search.data.researchMode,
      });
    assert.ok(html.includes('適用'.replace('適用', '적용') + ' 기준 ID: FACET-01'));
    assert.ok(html.includes(corpus.sources[0].originalResearch.title));
    assert.ok(html.includes('보류 변경은 적용하지 않습니다'));
    assert.equal(h.calls.length, 2);
  }
});
test('a teacher can reject a held change to preserve the original, or edit and reapprove it without another AI call', async () => {
  for (const resolveBy of ['rejected', 'edit']) {
    const h = await harness({
      reply: () => [{ id: 'c1', text: null, reviewCode: 'CRITERIA_CONFLICT' }],
    });
    await h.run('search');
    await h.select();
    await h.run('plan', { changes: [h.plan()] });
    await h.run('generate');
    const id = h.sheet.draft.changes[0].id;
    if (resolveBy === 'edit') {
      assert.equal(
        (
          await h.run('review', {
            changeId: id,
            decision: 'edit',
            text: '주어진 값과 구할 양을 구분한 뒤 원래 과제를 수행하세요.',
          })
        ).res.status,
        200,
      );
      assert.equal(h.sheet.draft.changes[0].status, 'pending');
      assert.equal(h.sheet.draft.changes[0].origin, 'teacher-edited');
      const editedHtml = renderLearningWorksheets({
        ...createLearningWorksheetController({ getToken: async () => null }).state,
        classId: CID,
        role: 'teacher',
        worksheet: h.sheet,
        students: [],
      });
      assert.ok(editedHtml.includes('교사 직접 작성·수정'));
      assert.ok(!editedHtml.includes('교사 작성 적용 기준을 참고한 OpenAI 생성 초안입니다'));
      assert.equal((await h.run('approve', { checks })).res.status, 409);
      await h.run('review', { changeId: id, decision: 'approved' });
    } else await h.run('review', { changeId: id, decision: 'rejected' });
    const approved = await h.run('approve', { checks });
    assert.equal(approved.res.status, 200);
    assert.equal(
      Object.keys(approved.data.publicVersion.items[0].support).length,
      resolveBy === 'edit' ? 1 : 0,
    );
    assert.deepEqual(h.sheet.base, h.original);
    assert.equal(h.calls.length, 2);
  }
});
test('partial held results retain all change IDs and require review while unusable plans preserve the original without generation', async () => {
  const h = await harness({
    reply: () => [
      { id: 'c1', text: '주어진 값과 구할 양을 구분하세요.', reviewCode: 'NONE' },
      { id: 'c2', text: null, reviewCode: 'ASSESSMENT_VALIDITY_REVIEW' },
    ],
  });
  await h.run('search');
  await h.select(0);
  await h.select(1);
  await h.run('plan', { changes: [h.plan(0, 'a'), h.plan(1, 'b')] });
  assert.equal((await h.run('generate')).res.status, 200);
  assert.deepEqual(
    h.sheet.draft.changes.map(c => c.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    h.sheet.draft.changes.map(c => c.status),
    ['pending', 'held'],
  );
  await h.run('review', { changeId: 'a', decision: 'approved' });
  assert.equal((await h.run('approve', { checks })).res.status, 409);
  await h.run('review', { changeId: 'b', decision: 'rejected' });
  assert.equal((await h.run('approve', { checks })).res.status, 200);
  assert.equal(h.calls.length, 2);
  const no = await harness({
    support: { teacherNeeds: '', learningLevel: '', preferences: [], useEmotion: false },
  });
  await no.run('search');
  assert.equal(
    (await no.run('criterion-review', { criterionId: corpus.criteria[0].id, decision: 'approved' }))
      .res.status,
    409,
  );
  await no.run('plan', { changes: [no.plan()] });
  assert.equal(no.sheet.plan.changes[0].status, 'held');
  assert.equal(no.sheet.plan.changes[0].code, 'SUPPORT_REQUIREMENT_UNCONFIRMED');
  assert.equal((await no.run('generate')).res.status, 200);
  assert.equal(no.sheet.draft.mode, 'original-only');
  assert.deepEqual(no.sheet.base, no.original);
  assert.equal(no.calls.length, 1);
});
test('malformed held output is rejected instead of being disguised as successful support', async () => {
  for (const result of [
    { id: 'c1', text: '보류를 정상 안내로 위장', reviewCode: 'CRITERIA_CONFLICT' },
    { id: 'c1', text: null, reviewCode: 'NONE' },
    { id: 'c1', text: null, reviewCode: 'UNREVIEWED_RULE' },
  ]) {
    const h = await harness({ reply: () => [result] });
    await h.run('search');
    await h.select();
    await h.run('plan', { changes: [h.plan()] });
    const out = await h.run('generate');
    assert.equal(out.res.status, 502);
    assert.equal(out.data.code, 'INVALID_AI_OUTPUT');
    assert.equal(h.sheet.draft, null);
    assert.deepEqual(h.sheet.base, h.original);
    assert.equal(h.calls.length, 2);
  }
});
