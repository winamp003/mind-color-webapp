import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createLearningWorksheetHandler,
  createLearningWorksheetService,
  validateWorksheetBase,
  worksheetHash,
} from '../server/learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from '../server/learning-worksheet-memory.mjs';
import { firebaseLearningWorksheetDependencies } from '../server/learning-worksheet-firebase.mjs';

const cid = 'worksheet-test-class',
  teacher = { uid: 'worksheet-teacher', role: 'teacher' },
  student = { uid: 'worksheet-student', role: 'student' };
const allChecks = {
  curriculum: true,
  correctness: true,
  units: true,
  figures: true,
  noAnswerLeak: true,
};
const provenance = {
  mock: true,
  edition: 'synthetic-edition-no-real-paper',
  page: '1',
  quote: 'SYNTHETIC_TEST_QUOTE_NOT_A_REAL_PAPER',
  documentHash: 'a'.repeat(64),
};
const syntheticProvider = {
  async search() {
    return {
      mock: true,
      criteria: [{ id: 'MOCK-CRITERION', status: 'draft', ...provenance }],
      evidence: [
        { id: 'MOCK-EVIDENCE', criterionId: 'MOCK-CRITERION', verified: true, ...provenance },
      ],
    };
  },
  async generate({ changes }) {
    return { changes: changes.map(change => ({ id: change.id, text: change.proposed })) };
  },
};
function dependencies(options = {}) {
  return createMemoryWorksheetDependencies({
    identities: {
      teacher: { ...teacher },
      student: { ...student },
      'other-student': { uid: 'other-student', role: 'student' },
      'other-teacher': { uid: 'other-teacher', role: 'teacher' },
      admin: { uid: 'admin', role: 'admin' },
    },
    classes: { [cid]: { status: 'active', consentEpoch: 0 } },
    members: {
      [cid]: {
        [teacher.uid]: { role: 'teacher', status: 'active' },
        [student.uid]: { role: 'student', status: 'active' },
        'other-student': { role: 'student', status: 'active' },
      },
    },
    provider: syntheticProvider,
    mockProviderAllowed: true,
    ...options,
  });
}
function base(asset) {
  return {
    title: '가상 태양광 학습지',
    subject: '과학',
    unit: '에너지',
    fixed: {
      topic: '태양광 발전',
      learningObjectives: '발전 원리를 설명한다.',
      achievementStandards: '장단점을 근거와 함께 설명한다.',
      coreContent: '빛 에너지를 전기에너지로 변환한다.',
      requiredTasks: '반드시 장점과 단점을 각각 설명한다.',
      assessmentCriteria: 'TEACHER_ONLY_MARKING_CANARY',
      points: '10',
      achievementLevel: '원리와 근거를 설명한다.',
    },
    items: [
      { id: 'q1', prompt: '태양광 발전의 장점과 단점을 설명하시오.', points: 10, answerLines: 6 },
    ],
    editable: ['instruction', 'preparation', 'hint'],
    source: { assetId: asset.id, sha256: asset.sha256, extractionConfirmed: true },
    studentAssessment: '원리 설명과 장단점 근거를 평가합니다.',
  };
}
async function setup(options = {}) {
  const deps = dependencies(options),
    service = createLearningWorksheetService(deps);
  const call = (body, who = teacher) => service.execute({ classId: cid, ...body }, who);
  const imported = await call({
    action: 'import',
    kind: 'text',
    name: 'synthetic-original.txt',
    text: '  SYNTHETIC_ORIGINAL\nq1: 태양광 발전의 장점과 단점을 설명하시오.\n ',
    requestId: randomUUID(),
  });
  const created = await call({
    action: 'create',
    studentId: student.uid,
    base: base(imported.asset),
    support: { teacherNeeds: 'TEACHER_SUPPORT_PRIVATE_CANARY', preferences: [], useEmotion: false },
    requestId: randomUUID(),
  });
  return { deps, service, call, asset: imported.asset, sheet: created.worksheet };
}
async function mutate(ctx, action, extra = {}) {
  const result = await ctx.call({
    action,
    worksheetId: ctx.sheet.id,
    revision: ctx.sheet.revision,
    requestId: randomUUID(),
    ...extra,
  });
  if (result.worksheet) ctx.sheet = result.worksheet;
  return result;
}
const change = (extra = {}) => ({
  id: 'change-1',
  itemId: 'q1',
  field: 'instruction',
  proposed: '먼저 핵심어를 정리한 뒤 장점과 단점을 모두 설명해 보세요.',
  reason: '모의 지원 계획',
  method: '모의 단계별 안내',
  evidenceIds: ['MOCK-EVIDENCE'],
  ...extra,
});
async function ready(ctx) {
  await mutate(ctx, 'search');
  await mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' });
  await mutate(ctx, 'plan', { changes: [change()] });
  await mutate(ctx, 'generate');
}
async function approve(ctx) {
  await ready(ctx);
  await mutate(ctx, 'review', { changeId: 'change-1', decision: 'approved' });
  return mutate(ctx, 'approve', { checks: allChecks });
}
const code = expected => error => error.code === expected;

test('teacher text originals are preserved byte-for-byte in a separate private asset', async () => {
  const ctx = await setup(),
    asset = ctx.deps.data.get('learningWorksheetAssets/' + ctx.asset.id);
  assert.equal(
    Buffer.from(asset.bytesBase64, 'base64').toString('utf8'),
    '  SYNTHETIC_ORIGINAL\nq1: 태양광 발전의 장점과 단점을 설명하시오.\n ',
  );
  assert.equal(
    worksheetHash(Buffer.from(asset.bytesBase64, 'base64').toString('utf8')),
    asset.sha256,
  );
  assert.equal(ctx.sheet.base.items[0].id, 'q1');
  assert.equal(ctx.sheet.revision, 1);
  assert.equal(ctx.sheet.status, 'draft');
});
test('unconfirmed, missing, substituted and unsupported originals cannot create a worksheet', async () => {
  const ctx = await setup();
  for (const source of [
    { ...ctx.sheet.base.source, extractionConfirmed: false },
    { ...ctx.sheet.base.source, sha256: 'b'.repeat(64) },
    { ...ctx.sheet.base.source, assetId: 'missing' },
  ])
    await assert.rejects(
      () =>
        ctx.call({
          action: 'create',
          requestId: randomUUID(),
          studentId: student.uid,
          base: { ...ctx.sheet.base, source },
        }),
      code('ORIGINAL_REVIEW_REQUIRED'),
    );
  const value = ctx.deps.data.get('learningWorksheetAssets/' + ctx.asset.id);
  value.status = 'unsupported';
  await assert.rejects(
    () =>
      ctx.call({
        action: 'create',
        requestId: randomUUID(),
        studentId: student.uid,
        base: ctx.sheet.base,
      }),
    code('ORIGINAL_REVIEW_REQUIRED'),
  );
});
test('item duplicates, forbidden content fields and unregistered change fields are rejected', async () => {
  const ctx = await setup();
  assert.throws(
    () =>
      validateWorksheetBase({
        ...ctx.sheet.base,
        items: [ctx.sheet.base.items[0], ctx.sheet.base.items[0]],
      }),
    code('DUPLICATE_ITEM'),
  );
  assert.throws(
    () => validateWorksheetBase({ ...ctx.sheet.base, teacherAnswer: 'FORGED' }),
    code('INVALID_REQUEST'),
  );
  await assert.rejects(
    () => mutate(ctx, 'plan', { changes: [change({ field: 'learningObjectives' })] }),
    code('INVALID_CHANGE'),
  );
});
test('search reuses safe API observations with zero calls and unknown token usage', async () => {
  const ctx = await setup(),
    result = await mutate(ctx, 'search');
  assert.equal(result.worksheet.criteria[0].status, 'draft');
  assert.equal(result.observation.apiAttemptCount, 0);
  assert.equal(result.observation.rag.fileSearchCalls, 0);
  assert.equal(result.observation.model, null);
  assert.equal(result.observation.usage.inputTokens, null);
  assert.doesNotMatch(
    JSON.stringify(result.observation),
    /PRIVATE_CANARY|SYNTHETIC_TEST_QUOTE|worksheet-student/,
  );
});
test('teacher must explicitly approve verified criteria before a plan can use them', async () => {
  const ctx = await setup();
  await mutate(ctx, 'search');
  await mutate(ctx, 'plan', { changes: [change()] });
  assert.equal(ctx.sheet.plan.changes[0].status, 'held');
  await mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' });
  await mutate(ctx, 'plan', { changes: [change()] });
  assert.equal(ctx.sheet.plan.changes[0].status, 'ready');
});
test('held real sources and fabricated editions, pages and quotations cannot be approved', async () => {
  for (const override of [
    { mock: false, externalUseAllowed: false, registration: 'held' },
    { page: '999' },
    { quote: 'FABRICATED_QUOTE' },
    { documentHash: 'b'.repeat(64) },
  ]) {
    const provider = {
      ...syntheticProvider,
      async search() {
        const found = await syntheticProvider.search();
        Object.assign(found.evidence[0], override);
        return found;
      },
    };
    const ctx = await setup({ provider });
    await mutate(ctx, 'search');
    await assert.rejects(
      () =>
        mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' }),
      code('EVIDENCE_NOT_VERIFIED'),
    );
  }
});
test('unsupported changes remain held while baseline content can still be reviewed', async () => {
  const ctx = await setup({ provider: null });
  await mutate(ctx, 'search');
  await mutate(ctx, 'plan', { changes: [change({ evidenceIds: [] })] });
  await mutate(ctx, 'generate');
  assert.equal(ctx.sheet.plan.changes[0].status, 'held');
  assert.deepEqual(ctx.sheet.draft.changes, []);
  await mutate(ctx, 'approve', { checks: allChecks });
  const result = await mutate(ctx, 'publish');
  assert.deepEqual(result.worksheet.base.items[0].prompt, ctx.sheet.base.items[0].prompt);
});
test('approved changes retain required tasks and omit all private review and marking content', async () => {
  const ctx = await setup(),
    approved = await approve(ctx),
    published = await mutate(ctx, 'publish');
  const result = await ctx.call(
    { action: 'student-detail', deliveryId: published.deliveryId },
    student,
  );
  assert.equal(result.publicVersion.hash, approved.publicVersion.hash);
  assert.equal(result.publicVersion.items[0].prompt, ctx.sheet.base.items[0].prompt);
  assert.equal(result.publicVersion.fixed.requiredTasks, ctx.sheet.base.fixed.requiredTasks);
  assert.equal(result.publicVersion.items[0].support.instruction, change().proposed);
  assert.doesNotMatch(
    JSON.stringify(result),
    /TEACHER_ONLY_MARKING|TEACHER_SUPPORT_PRIVATE|MOCK-EVIDENCE|MOCK-CRITERION|SYNTHETIC_TEST_QUOTE|reviewedBy|learningLevel|emotion/,
  );
  const basic = await ctx.call(
    { action: 'student-detail', deliveryId: published.deliveryId, basic: true },
    student,
  );
  assert.deepEqual(basic.publicVersion.items[0].support, {});
  assert.notEqual(basic.publicVersion.hash, result.publicVersion.hash);
});
test('unreviewed changes, wrong-answer checks and incomplete educational review cannot approve or publish', async () => {
  const ctx = await setup();
  await ready(ctx);
  await assert.rejects(
    () => mutate(ctx, 'approve', { checks: allChecks }),
    code('TEACHER_REVIEW_REQUIRED'),
  );
  await mutate(ctx, 'review', { changeId: 'change-1', decision: 'approved' });
  for (const field of Object.keys(allChecks))
    await assert.rejects(
      () => mutate(ctx, 'approve', { checks: { ...allChecks, [field]: false } }),
      code('TEACHER_REVIEW_REQUIRED'),
    );
  await assert.rejects(() => mutate(ctx, 'publish'), code('APPROVAL_REQUIRED'));
  await assert.rejects(
    () => ctx.call({ action: 'pdf', worksheetId: ctx.sheet.id }),
    code('APPROVAL_REQUIRED'),
  );
});
test('editing or regenerating a draft invalidates final approval and requires item review again', async () => {
  const ctx = await setup();
  await approve(ctx);
  await mutate(ctx, 'review', {
    changeId: 'change-1',
    decision: 'edit',
    text: '교사가 직접 수정한 안내',
  });
  assert.equal(ctx.sheet.approval, null);
  assert.equal(ctx.sheet.draft.changes[0].status, 'pending');
  await assert.rejects(() => mutate(ctx, 'publish'), code('APPROVAL_REQUIRED'));
  await mutate(ctx, 'generate');
  assert.equal(ctx.sheet.approval, null);
  assert.equal(ctx.sheet.draft.changes[0].status, 'pending');
});
test('fixed-content changes require a newly preserved original and explicit source confirmation', async () => {
  const ctx = await setup();
  await assert.rejects(
    () =>
      mutate(ctx, 'revise', {
        base: {
          ...ctx.sheet.base,
          fixed: { ...ctx.sheet.base.fixed, learningObjectives: '변경한 목표' },
        },
        support: ctx.sheet.support,
      }),
    code('ORIGINAL_VERSION_REQUIRED'),
  );
  const asset = (
    await ctx.call({
      action: 'import',
      kind: 'text',
      name: 'new-original.txt',
      text: '교사가 새로 등록한 원본 2판',
      requestId: randomUUID(),
    })
  ).asset;
  await mutate(ctx, 'revise', {
    base: {
      ...ctx.sheet.base,
      fixed: { ...ctx.sheet.base.fixed, learningObjectives: '변경한 목표' },
      source: { assetId: asset.id, sha256: asset.sha256, extractionConfirmed: true },
    },
    support: ctx.sheet.support,
  });
  assert.equal(ctx.sheet.revision, 2);
  assert.equal(ctx.sheet.status, 'draft');
  assert.equal(ctx.deps.data.has('learningWorksheetAssets/' + ctx.asset.id), true);
});
test('generated fixed-field or item replacement is rejected without losing the saved plan', async () => {
  const ctx = await setup({
    provider: {
      ...syntheticProvider,
      async generate() {
        return { changes: [{ id: 'change-1', text: '변경' }], fixed: { topic: 'forged' } };
      },
    },
  });
  await mutate(ctx, 'search');
  await mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' });
  await mutate(ctx, 'plan', { changes: [change()] });
  await assert.rejects(() => mutate(ctx, 'generate'), code('GENERATED_CONTENT_INVALID'));
  assert.ok(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id).plan);
  assert.equal(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id).draft, null);
});
test('concurrent edits accept one revision, and request IDs prevent conflicting duplicate operations', async () => {
  const ctx = await setup();
  await ready(ctx);
  const body = {
    action: 'review',
    worksheetId: ctx.sheet.id,
    revision: ctx.sheet.revision,
    changeId: 'change-1',
    decision: 'approved',
    requestId: randomUUID(),
  };
  const outcomes = await Promise.allSettled([
    ctx.call(body),
    ctx.call({ ...body, requestId: randomUUID(), decision: 'rejected' }),
  ]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(r => r.status === 'rejected').reason.code, 'WORKSHEET_CHANGED');
  const first = await ctx.call(body);
  assert.equal(first.worksheet.draft.changes[0].status, 'approved');
  await assert.rejects(() => ctx.call({ ...body, decision: 'rejected' }), code('REQUEST_CONFLICT'));
});
test('duplicate publishing produces one delivery and other students cannot read it', async () => {
  const ctx = await setup();
  await approve(ctx);
  const a = await mutate(ctx, 'publish'),
    b = await mutate(ctx, 'publish');
  assert.equal(a.deliveryId, b.deliveryId);
  assert.equal(b.duplicate, true);
  assert.equal(
    [...ctx.deps.data.keys()].filter(k => k.startsWith('learningDeliveries/')).length,
    1,
  );
  await assert.rejects(
    () =>
      ctx.call(
        { action: 'student-detail', deliveryId: a.deliveryId },
        { uid: 'other-student', role: 'student' },
      ),
    code('DELIVERY_NOT_FOUND'),
  );
  assert.equal((await ctx.call({ action: 'student-list' }, student)).deliveries.length, 1);
});
test('emotion use requires both separate learning consent and a current own shared copy', async () => {
  const ctx = await setup(),
    support = { ...ctx.sheet.support, useEmotion: true, emotionSourceId: 'shared-source' };
  await assert.rejects(
    () => mutate(ctx, 'revise', { base: ctx.sheet.base, support }),
    code('LEARNING_CONSENT_REQUIRED'),
  );
  ctx.deps.data.set('classes/' + cid + '/sharedRecords/shared-source', {
    authorUid: student.uid,
    teacherEpoch: 0,
    emotions: ['학생이 직접 선택한 감정'],
  });
  await ctx.call(
    {
      action: 'consent',
      enabled: true,
      sourceId: 'shared-source',
      preferences: [],
      requestId: randomUUID(),
    },
    student,
  );
  await mutate(ctx, 'revise', { base: ctx.sheet.base, support });
  assert.equal(ctx.sheet.support.useEmotion, true);
  await ctx.call({ action: 'consent', enabled: false, requestId: randomUUID() }, student);
  await assert.rejects(() => mutate(ctx, 'search'), code('LEARNING_CONSENT_REQUIRED'));
  await mutate(ctx, 'revise', {
    base: ctx.sheet.base,
    support: { teacherNeeds: '별도 교사 지원 요구', preferences: [], useEmotion: false },
  });
  assert.equal(ctx.sheet.support.useEmotion, false);
});
test('teacher removal, student deactivation and admin roles never bypass current membership', async () => {
  const ctx = await setup();
  for (const who of [
    { uid: 'other-teacher', role: 'teacher' },
    { uid: 'admin', role: 'admin' },
    student,
  ])
    await assert.rejects(() => ctx.call({ action: 'detail', worksheetId: ctx.sheet.id }, who));
  ctx.deps.members[cid][teacher.uid].status = 'inactive';
  await assert.rejects(
    () => ctx.call({ action: 'detail', worksheetId: ctx.sheet.id }),
    code('CLASS_ACCESS_REQUIRED'),
  );
  ctx.deps.members[cid][teacher.uid].status = 'active';
  ctx.deps.identities.student.disabled = true;
  await assert.rejects(
    () => ctx.call({ action: 'detail', worksheetId: ctx.sheet.id }),
    code('STUDENT_ACCESS_REQUIRED'),
  );
});
test('HTTP PDF download rechecks approval and does not publish or leak private errors', async () => {
  const ctx = await setup({
    renderPdf: async value => ({
      bytes: Buffer.from('%PDF-SYNTHETIC-HANDLER-FIXTURE'),
      filename: '가상 학습지.pdf',
      contentHash: value.hash,
    }),
  });
  await approve(ctx);
  const handler = createLearningWorksheetHandler(ctx.deps),
    request = body =>
      new Request('http://localhost/api/learning-worksheets', {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          authorization: 'Bearer teacher',
        },
        body: JSON.stringify({ classId: cid, ...body }),
      });
  const pdf = await handler(request({ action: 'pdf', worksheetId: ctx.sheet.id }));
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(pdf.headers.get('x-worksheet-hash'), ctx.sheet.approval.hash);
  assert.equal(
    [...ctx.deps.data.keys()].some(k => k.startsWith('learningDeliveries/')),
    false,
  );
  ctx.deps.renderPdf = async () => {
    throw Object.assign(Error('SENSITIVE_ORIGINAL_ERROR'), {
      status: 403,
      code: 'SENSITIVE_ORIGINAL_ERROR',
    });
  };
  const failure = await handler(request({ action: 'pdf', worksheetId: ctx.sheet.id }));
  assert.equal(failure.status, 403);
  assert.deepEqual(await failure.json(), { code: 'ACCESS_DENIED' });
});
test('HTTP boundaries reject forged roles, cross-origin requests and unapproved versions', async () => {
  const ctx = await setup(),
    handler = createLearningWorksheetHandler(ctx.deps);
  const make = (token, origin = 'http://localhost') =>
    new Request('http://localhost/api/learning-worksheets', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify({ action: 'pdf', classId: cid, worksheetId: ctx.sheet.id }),
    });
  assert.equal((await handler(make(null))).status, 401);
  assert.equal((await handler(make('admin'))).status, 403);
  assert.equal((await handler(make('teacher', 'https://other.example.test'))).status, 403);
  assert.equal((await handler(make('teacher'))).status, 409);
  const disabled = firebaseLearningWorksheetDependencies({ env: {} });
  await assert.rejects(() => disabled.authorize('synthetic'), code('NOT_CONFIGURED'));
});
test('the deployed worksheet server turns AI help levels 2 and 6 on only with their own switch', () => {
  const env = {
    LEARNING_WORKSHEETS_ENABLED: 'true',
    LEARNING_GENERATION_ENABLED: 'true',
    OPENAI_API_KEY: 'synthetic-test-key',
  };
  const fetchImpl = async () => {
    throw new Error('must not be sent');
  };
  const generationOnly = firebaseLearningWorksheetDependencies({ env, fetchImpl });
  assert.equal(generationOnly.provider.trustedLive, true);
  assert.equal(generationOnly.provider.assistReady, false);
  const both = firebaseLearningWorksheetDependencies({
    env: { ...env, LEARNING_ASSIST_AI_ENABLED: 'true' },
    fetchImpl,
  });
  assert.equal(both.provider.assistReady, true);
  const assistOnly = firebaseLearningWorksheetDependencies({
    env: { ...env, LEARNING_GENERATION_ENABLED: undefined, LEARNING_ASSIST_AI_ENABLED: 'true' },
    fetchImpl,
  });
  assert.equal(assistOnly.provider.assistReady, false);
});

test('creating a worksheet requires an explicit valid target and inactive sources cannot activate consent', async () => {
  const ctx = await setup();
  for (const studentId of [undefined, null, '', 'bad/path'])
    await assert.rejects(
      () =>
        ctx.call({
          action: 'create',
          studentId,
          base: ctx.sheet.base,
          support: ctx.sheet.support,
          requestId: randomUUID(),
        }),
      code('INVALID_REQUEST'),
    );
  ctx.deps.data.set('classes/' + cid + '/sharedRecords/inactive', {
    authorUid: student.uid,
    teacherEpoch: 0,
    active: false,
  });
  await assert.rejects(
    () =>
      ctx.call(
        {
          action: 'consent',
          enabled: true,
          sourceId: 'inactive',
          preferences: [],
          requestId: randomUUID(),
        },
        student,
      ),
    code('SHARING_CONSENT_REQUIRED'),
  );
});
test('search receives no student inputs; only local generation gets separately consented expression', async () => {
  let searchArgs, generated;
  const provider = {
    ...syntheticProvider,
    async search(...args) {
      searchArgs = args;
      return syntheticProvider.search();
    },
    async generate(input) {
      generated = input;
      return syntheticProvider.generate(input);
    },
  };
  const ctx = await setup({ provider });
  ctx.deps.data.set('classes/' + cid + '/sharedRecords/source', {
    authorUid: student.uid,
    teacherEpoch: 0,
    emotions: ['SELF_SELECTED_EXPRESSION'],
    body: 'DO_NOT_FORWARD_SHARED_BODY',
  });
  await ctx.call(
    {
      action: 'consent',
      enabled: true,
      sourceId: 'source',
      preferences: ['SELF_SELECTED_PREFERENCE'],
      requestId: randomUUID(),
    },
    student,
  );
  await mutate(ctx, 'revise', {
    base: ctx.sheet.base,
    support: {
      teacherNeeds: 'Teacher support',
      preferences: [],
      useEmotion: true,
      emotionSourceId: 'source',
    },
  });
  await ready(ctx);
  assert.deepEqual(searchArgs, []);
  assert.deepEqual(generated.support.studentExpression, {
    emotions: ['SELF_SELECTED_EXPRESSION'],
    preferences: ['SELF_SELECTED_PREFERENCE'],
  });
  assert.doesNotMatch(
    JSON.stringify(generated),
    /DO_NOT_FORWARD_SHARED_BODY|worksheet-student|emotionSourceId/,
  );
});
test('withdrawn detail returns only a recovery original and duplicate requests cannot replay private output', async () => {
  const ctx = await setup();
  ctx.deps.data.set('classes/' + cid + '/sharedRecords/source', {
    authorUid: student.uid,
    teacherEpoch: 0,
    emotions: ['EXPRESSION_PRIVATE'],
  });
  await ctx.call(
    {
      action: 'consent',
      enabled: true,
      sourceId: 'source',
      preferences: [],
      requestId: randomUUID(),
    },
    student,
  );
  const body = {
    action: 'revise',
    worksheetId: ctx.sheet.id,
    revision: ctx.sheet.revision,
    base: ctx.sheet.base,
    support: {
      teacherNeeds: 'DERIVED_SUPPORT_PRIVATE',
      preferences: [],
      useEmotion: true,
      emotionSourceId: 'source',
    },
    requestId: randomUUID(),
  };
  const result = await ctx.call(body);
  ctx.sheet = result.worksheet;
  await ready(ctx);
  const before = structuredClone(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id));
  await ctx.call({ action: 'consent', enabled: false, requestId: randomUUID() }, student);
  for (const action of ['search', 'generate', 'publish', 'pdf'])
    await assert.rejects(() => mutate(ctx, action), code('LEARNING_CONSENT_REQUIRED'));
  await assert.rejects(() => ctx.call(body), code('LEARNING_CONSENT_REQUIRED'));
  const recovery = await ctx.call({ action: 'detail', worksheetId: ctx.sheet.id });
  assert.equal(recovery.consentRecoveryRequired, true);
  assert.equal(recovery.worksheet.draft, null);
  assert.doesNotMatch(
    JSON.stringify(recovery),
    /DERIVED_SUPPORT_PRIVATE|emotionSourceId|EXPRESSION_PRIVATE/,
  );
  assert.deepEqual(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id), before);
  await mutate(ctx, 'revise', {
    base: recovery.worksheet.base,
    support: recovery.worksheet.support,
  });
  assert.equal(ctx.sheet.support.useEmotion, false);
  assert.equal(ctx.sheet.approval, null);
});

test('local generation runs outside transactions and rechecks consent before saving its late draft', async () => {
  let inside = false,
    ctx;
  const provider = {
    ...syntheticProvider,
    async generate(input) {
      assert.equal(inside, false);
      ctx.deps.data.get('learningConsents/' + student.uid + '/classes/' + cid).enabled = false;
      return syntheticProvider.generate(input);
    },
  };
  ctx = await setup({ provider });
  const run = ctx.deps.run;
  ctx.deps.run = async (scope, callback) =>
    run(scope, async store => {
      inside = true;
      try {
        return await callback(store);
      } finally {
        inside = false;
      }
    });
  ctx.deps.data.set('classes/' + cid + '/sharedRecords/source', {
    authorUid: student.uid,
    teacherEpoch: 0,
    emotions: ['self expression'],
  });
  await ctx.call(
    {
      action: 'consent',
      enabled: true,
      sourceId: 'source',
      preferences: [],
      requestId: randomUUID(),
    },
    student,
  );
  await mutate(ctx, 'revise', {
    base: ctx.sheet.base,
    support: {
      teacherNeeds: 'Support',
      preferences: [],
      useEmotion: true,
      emotionSourceId: 'source',
    },
  });
  await mutate(ctx, 'search');
  await mutate(ctx, 'criterion-review', { criterionId: 'MOCK-CRITERION', decision: 'approved' });
  await mutate(ctx, 'plan', { changes: [change()] });
  await assert.rejects(() => mutate(ctx, 'generate'), code('LEARNING_CONSENT_REQUIRED'));
  assert.equal(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id).draft, null);
});
