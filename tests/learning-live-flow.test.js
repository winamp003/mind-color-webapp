import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createLearningWorksheetService,
  createLearningWorksheetHandler,
} from '../server/learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from '../server/learning-worksheet-memory.mjs';
import { createLearningAiPolicy } from '../server/learning-ai-policy.mjs';
import {
  createLiveLearningResearchProvider,
  learningSourceKey,
} from '../server/learning-research-live.mjs';
import { createLearningGenerationProvider } from '../server/learning-generation-live.mjs';
import {
  LEARNING_STORE_NAME,
  LEARNING_RESEARCH_VERSION,
  LEARNING_RESEARCH_SOURCES,
  LEARNING_APPLICATION_CRITERIA,
} from '../server/learning-research-catalog.mjs';
import { renderWorksheetPdf } from '../server/worksheet-pdf.mjs';
const paper = LEARNING_RESEARCH_SOURCES[0],
  criterion = LEARNING_APPLICATION_CRITERIA[0],
  evidence = paper.evidence[0];
const teacher = { uid: 'synthetic-actor', role: 'teacher' },
  student = { uid: 'synthetic-learner', role: 'student' },
  cid = 'synthetic-learning-class';
const checks = {
  curriculum: true,
  correctness: true,
  units: true,
  figures: true,
  noAnswerLeak: true,
};
const code = name => e => e.code === name;
async function context({
  generationEnabled = true,
  grade = 10,
  budget = 0.05,
  gate = null,
  failed = false,
  forbidden = [teacher.uid, student.uid],
} = {}) {
  const doc = {
    sourceId: paper.id,
    edition: paper.edition.id,
    sha256: paper.documentHash,
    fileId: 'file-flowfixture',
    sourceKey: learningSourceKey(paper.id, paper.documentHash),
    indexingStatus: 'completed',
    rights: {
      approved: true,
      basis: 'institutional-review',
      reviewedBy: 'synthetic-rights-review',
      reviewedAt: '2026-12-07T00:00:00.000Z',
      reference: 'SYNTHETIC_TEST_ONLY',
    },
  };
  const receipt = {
      schemaVersion: 1,
      storeName: LEARNING_STORE_NAME,
      corpusVersion: LEARNING_RESEARCH_VERSION,
      vectorStoreId: 'vs_flowfixture',
      sources: [doc],
    },
    approval = {
      schemaVersion: 1,
      criteria: [
        {
          criterionId: criterion.id,
          sourceId: paper.id,
          version: criterion.version,
          approved: true,
          reviewedBy: 'synthetic-teacher-review',
          reviewedAt: '2026-12-07T00:00:00.000Z',
          allowedSubjects: ['Science'],
          allowedGrades: ['10'],
        },
      ],
    };
  const env = {
    OPENAI_API_KEY: 'SYNTHETIC_KEY_NEVER_EXTERNAL',
    OPENAI_MODEL: 'gpt-6-luna',
    CHAT_SESSION_SECRET: 'synthetic-session-secret-for-local-flow-test-only',
    LEARNING_VECTOR_STORE_ID: receipt.vectorStoreId,
    LEARNING_RESEARCH_API_ENABLED: 'true',
    LEARNING_GENERATION_ENABLED: String(generationEnabled),
    LEARNING_RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(receipt),
    LEARNING_APPROVED_CRITERIA: JSON.stringify(approval),
    LEARNING_DAILY_BUDGET_USD: String(budget),
  };
  const calls = [];
  let inside = false;
  const fetchImpl = async (url, options) => {
    assert.equal(inside, false, 'Provider work must stay outside transaction');
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.tools)
      return Response.json({
        status: 'completed',
        model: 'gpt-6-luna',
        usage: { input_tokens: 100, output_tokens: 2, total_tokens: 102 },
        output: [
          {
            type: 'file_search_call',
            status: 'completed',
            results: [{ file_id: doc.fileId, text: evidence.quote + '\n' + evidence.page + '\n' }],
          },
        ],
      });
    if (gate) await gate();
    if (failed)
      return Response.json(
        { error: { code: 'unclassified_provider_error', message: 'NEVER_ECHO_PRIVATE_UPSTREAM' } },
        { status: 503 },
      );
    return Response.json({
      status: 'completed',
      model: 'gpt-6-luna',
      usage: { input_tokens: 250, output_tokens: 40, total_tokens: 290 },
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
                    text: 'First list your observations, then complete both original tasks.',
                  },
                ],
              }),
            },
          ],
        },
      ],
    });
  };
  const research = createLiveLearningResearchProvider({ env, fetchImpl }),
    generation = createLearningGenerationProvider({ env, fetchImpl }),
    provider = {
      trustedLive: true,
      mode: 'live',
      get canSearch() {
        return research.canSearch;
      },
      search: options => research.search(options),
      generate: (v, options) => generation.generate(v, options),
      validateEvidence: (e, c) => research.validateEvidence(e, c),
    };
  const deps = createMemoryWorksheetDependencies({
    identities: { teacher, student },
    classes: {
      [cid]: { status: 'active', consentEpoch: 0, grade, forbiddenPersonalValues: forbidden },
    },
    members: {
      [cid]: {
        [teacher.uid]: { role: 'teacher', status: 'active' },
        [student.uid]: { role: 'student', status: 'active' },
      },
    },
    provider,
    liveProviderAllowed: true,
    aiPolicy: createLearningAiPolicy(env),
    renderPdf: renderWorksheetPdf,
  });
  const run = deps.run;
  deps.run = (scope, callback) =>
    run(scope, async store => {
      inside = true;
      try {
        return await callback(store);
      } finally {
        inside = false;
      }
    });
  const service = createLearningWorksheetService(deps),
    ctx = { env, deps, service, calls, receipt, approval, teacher };
  ctx.call = (body, identity = teacher, options) =>
    service.execute({ classId: cid, ...body }, identity, options);
  const imported = await ctx.call({
    action: 'import',
    kind: 'text',
    name: 'synthetic-original.txt',
    text: 'Explain light to electricity. Compare benefits and limitations.',
    requestId: randomUUID(),
  });
  const fixed = {
    topic: 'Solar power',
    learningObjectives: 'Explain energy transformation.',
    achievementStandards: 'Use scientific evidence.',
    coreContent: 'Light becomes electricity.',
    requiredTasks: 'Explain transformation and compare benefits and limitations.',
    assessmentCriteria: 'PRIVATE_TEACHER_RUBRIC',
    points: '10',
    achievementLevel: 'Explain and compare with evidence.',
  };
  const made = await ctx.call({
    action: 'create',
    requestId: randomUUID(),
    studentId: student.uid,
    base: {
      title: 'Synthetic science worksheet',
      subject: 'Science',
      unit: 'Energy',
      fixed,
      items: [
        {
          id: 'Q1',
          prompt: 'Explain energy transformation and compare benefits and limitations.',
          points: 10,
          answerLines: 6,
        },
      ],
      editable: ['instruction'],
      source: {
        assetId: imported.asset.id,
        sha256: imported.asset.sha256,
        extractionConfirmed: true,
      },
      studentAssessment: 'Complete both tasks. Total 10 points.',
    },
    support: {
      teacherNeeds: 'Provide a short planning guide.',
      preferences: [],
      useEmotion: false,
    },
  });
  ctx.sheet = made.worksheet;
  ctx.mutate = async (action, extra = {}, options) => {
    const result = await ctx.call(
      {
        action,
        worksheetId: ctx.sheet.id,
        revision: ctx.sheet.revision,
        requestId: randomUUID(),
        ...extra,
      },
      teacher,
      options,
    );
    if (result.worksheet) ctx.sheet = result.worksheet;
    return result;
  };
  ctx.plan = async () => {
    await ctx.mutate('search');
    await ctx.mutate('criterion-review', { criterionId: criterion.id, decision: 'approved' });
    await ctx.mutate('plan', {
      changes: [
        {
          id: 'support-change',
          itemId: 'Q1',
          field: 'instruction',
          proposed: 'Organize your observations before answering.',
          reason: 'Support access while preserving the task.',
          method: 'Teacher-reviewed planning guide.',
          evidenceIds: [evidence.id],
        },
      ],
    });
  };
  return ctx;
}
test('live search and structured generation connect to review, actual Korean PDF and private delivery without mocks or original mutation', async () => {
  const c = await context(),
    original = structuredClone(c.sheet.base);
  await c.plan();
  const generated = await c.mutate('generate');
  assert.equal(c.sheet.draft.mock, false);
  assert.equal(c.sheet.draft.mode, 'openai');
  assert.equal(generated.observation.feature, 'worksheet-generation');
  assert.equal(generated.observation.apiAttemptCount, 1);
  assert.equal(c.calls.length, 2);
  assert.deepEqual(c.sheet.base, original);
  const serialized = JSON.stringify(c.calls);
  for (const value of [teacher.uid, student.uid, 'PRIVATE_TEACHER_RUBRIC', original.source.assetId])
    assert.ok(!serialized.includes(value));
  await c.mutate('review', { changeId: 'support-change', decision: 'approved' });
  await c.mutate('approve', { checks });
  const publicHash = c.sheet.approval.hash;
  const handler = createLearningWorksheetHandler(c.deps),
    res = await handler(
      new Request('http://localhost/api/learning-worksheets', {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          authorization: 'Bearer teacher',
        },
        body: JSON.stringify({ action: 'pdf', classId: cid, worksheetId: c.sheet.id }),
      }),
    );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-worksheet-hash'), publicHash);
  assert.equal(
    Buffer.from(await res.arrayBuffer())
      .subarray(0, 5)
      .toString(),
    '%PDF-',
  );
  assert.equal((await c.call({ action: 'student-list' }, student)).deliveries.length, 0);
  const delivery = await c.mutate('publish'),
    read = await c.call({ action: 'student-detail', deliveryId: delivery.deliveryId }, student);
  assert.equal(read.publicVersion.hash, publicHash);
  assert.doesNotMatch(
    JSON.stringify(read),
    /PRIVATE_TEACHER|quote|reviewedBy|teacherNeeds|retrievalProof/,
  );
  await c.mutate('review', {
    changeId: 'support-change',
    decision: 'edit',
    text: 'Teacher revised support.',
  });
  assert.equal(c.sheet.approval, null);
  await assert.rejects(() => c.mutate('publish'), code('APPROVAL_REQUIRED'));
});
test('unknown grade and non-approved subject scope cannot approve citations', async () => {
  for (const grade of [null, 7]) {
    const c = await context({ grade });
    await c.mutate('search');
    await assert.rejects(
      () => c.mutate('criterion-review', { criterionId: criterion.id, decision: 'approved' }),
      code('EVIDENCE_NOT_VERIFIED'),
    );
    assert.equal(c.calls.length, 1);
  }
});
test('missing generation enable never becomes a mock result and keeps the saved plan and original', async () => {
  const c = await context({ generationEnabled: false });
  await c.plan();
  const before = structuredClone(c.sheet);
  await assert.rejects(() => c.mutate('generate'), code('NOT_CONFIGURED'));
  assert.equal(c.calls.length, 1);
  assert.deepEqual(c.deps.data.get('learningWorksheets/' + c.sheet.id), before);
});
test('concurrent distinct or duplicate paid request is reserved once, and completed request replays without a provider call', async () => {
  let release, started;
  const ready = new Promise(r => (started = r)),
    pending = new Promise(r => (release = r));
  const c = await context({
    gate: async () => {
      started();
      await pending;
    },
  });
  await c.plan();
  const request = {
    action: 'generate',
    worksheetId: c.sheet.id,
    revision: c.sheet.revision,
    requestId: randomUUID(),
  };
  const first = c.call(request);
  await ready;
  await assert.rejects(() => c.call(request), code('LEARNING_REQUEST_PENDING'));
  await assert.rejects(
    () => c.call({ ...request, requestId: randomUUID() }),
    code('LEARNING_REQUEST_UNCERTAIN'),
  );
  release();
  const result = await first;
  assert.deepEqual(await c.call(request), result);
  assert.equal(c.calls.length, 2);
});
test('failed paid attempt keeps an uncertain lock, no automatic retries and no fabricated draft', async () => {
  const c = await context({ failed: true });
  await c.plan();
  await assert.rejects(() => c.mutate('generate'), code('AI_UNAVAILABLE'));
  assert.equal(c.calls.length, 2);
  assert.equal(c.deps.data.get('learningWorksheets/' + c.sheet.id).draft, null);
  await assert.rejects(() => c.mutate('generate'), code('LEARNING_REQUEST_UNCERTAIN'));
  assert.equal(c.calls.length, 2);
});
test('local cost reservation blocks paid work above the daily limit without content or UID in counters', async () => {
  const c = await context({ budget: 0.016 });
  await c.plan();
  await assert.rejects(() => c.mutate('generate'), code('LEARNING_QUOTA_EXCEEDED'));
  assert.equal(c.calls.length, 1);
  const counters = [...c.deps.data].filter(([p]) => p.startsWith('learningAiUsage/'));
  assert.equal(counters.length, 1);
  assert.doesNotMatch(
    JSON.stringify(counters),
    /synthetic-actor|synthetic-learner|teacherNeeds|quote/,
  );
  assert.equal(counters[0][1].reservedMicros, 8000);
});
test('rights revocation after generation blocks final approval and new publication', async () => {
  const c = await context();
  await c.plan();
  await c.mutate('generate');
  await c.mutate('review', { changeId: 'support-change', decision: 'approved' });
  c.receipt.sources[0].rights.approved = false;
  c.env.LEARNING_RESEARCH_APPROVED_DOCUMENTS = JSON.stringify(c.receipt);
  await assert.rejects(() => c.mutate('approve', { checks }), code('EVIDENCE_NOT_VERIFIED'));
});
test('known identity text in the proposed external input is rejected before generation', async () => {
  const c = await context({ forbidden: ['UNIQUE_LEARNER_NAME'] });
  await c.plan();
  await c.mutate('revise', {
    base: c.sheet.base,
    support: {
      teacherNeeds: 'UNIQUE_LEARNER_NAME needs support',
      preferences: [],
      useEmotion: false,
    },
  });
  await c.plan();
  await assert.rejects(() => c.mutate('generate'), code('LEARNING_PRIVATE_INPUT'));
  assert.equal(c.calls.length, 2);
});

test('known identity comparison normalizes canonically equivalent Korean names before external work', async () => {
  const name = '고유검증이름',
    c = await context({ forbidden: [name.normalize('NFD')] });
  await c.plan();
  await c.mutate('revise', {
    base: c.sheet.base,
    support: { teacherNeeds: name + ' 학습 지원', preferences: [], useEmotion: false },
  });
  await c.plan();
  await assert.rejects(() => c.mutate('generate'), code('LEARNING_PRIVATE_INPUT'));
  assert.equal(c.calls.length, 2);
});
