import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLearningGenerationProvider,
  LEARNING_GENERATION_LIMITS,
} from '../server/learning-generation-live.mjs';
import {
  LEARNING_APPLICATION_CRITERIA,
  LEARNING_RESEARCH_SOURCES,
} from '../server/learning-research-catalog.mjs';

const env = {
  LEARNING_GENERATION_ENABLED: 'true',
  OPENAI_API_KEY: 'synthetic-test-key',
  OPENAI_MODEL: 'gpt-6-luna',
};
const copy = value => structuredClone(value);
function input() {
  const provenance = {
    registration: 'approved',
    externalUseAllowed: true,
    mock: false,
    edition: 'trusted-edition',
    documentHash: 'a'.repeat(64),
    page: '11',
    quote: 'Review all outputs before classroom use.',
  };
  return {
    base: {
      title: 'OMITTED_TITLE',
      subject: 'Science',
      unit: 'Energy',
      fixed: {
        topic: 'Solar power',
        learningObjectives: 'Explain the principle.',
        achievementStandards: 'Explain with evidence.',
        coreContent: 'Light becomes electricity.',
        requiredTasks: 'Explain benefits and limits.',
        assessmentCriteria: 'PRIVATE_RUBRIC_CANARY',
        points: '10',
        achievementLevel: 'Explain the principle and evidence.',
      },
      items: [
        {
          id: 'private-item-identifier',
          prompt: 'Explain the benefits and limits of solar power.',
          points: 10,
          answerLines: 6,
          blocks: [
            { type: 'paragraph', text: 'Use the two observations.' },
            {
              type: 'image',
              dataBase64: 'PRIVATE_IMAGE_BYTES_CANARY',
              alt: 'PRIVATE_IMAGE_ALT_CANARY',
              sha256: 'PRIVATE_IMAGE_HASH_CANARY',
            },
          ],
        },
      ],
      editable: ['instruction'],
      source: { assetId: 'PRIVATE_SOURCE_ID_CANARY', sha256: 'PRIVATE_SOURCE_HASH_CANARY' },
      studentAssessment: 'PRIVATE_STUDENT_ASSESSMENT_CANARY',
    },
    changes: [
      {
        id: 'private-change-identifier',
        itemId: 'private-item-identifier',
        field: 'instruction',
        proposed: 'First list the observations, then explain both sides.',
        reason: 'Support planning before writing.',
        method: 'Step-by-step guidance.',
        evidenceIds: ['private-evidence-identifier'],
      },
    ],
    support: {
      teacherNeeds: 'Provide a short planning guide.',
      learningLevel: 'Keep the original achievement target.',
      preferences: ['A short checklist'],
      useEmotion: false,
      emotionSourceId: 'PRIVATE_EMOTION_SOURCE_CANARY',
      studentExpression: { emotions: ['PRIVATE_UNCONSENTED_EXPRESSION_CANARY'] },
      photoDescription: 'PRIVATE_PHOTO_CANARY',
      history: [{ role: 'user', content: 'PRIVATE_HISTORY_CANARY' }],
      studentName: 'PRIVATE_STUDENT_NAME_CANARY',
      uid: 'PRIVATE_UID_CANARY',
    },
    criteria: [
      {
        id: 'private-criterion-identifier',
        status: 'approved',
        allowedChanges: ['instruction'],
        method: 'Keep teacher review.',
        trigger: 'Teacher requests support.',
        limits: 'Do not change learning goals.',
        ...provenance,
      },
    ],
    evidence: [
      {
        id: 'private-evidence-identifier',
        criterionId: 'private-criterion-identifier',
        verified: true,
        sourceId: 'PRIVATE_PAPER_SOURCE_CANARY',
        ...provenance,
      },
    ],
    teacherAnswers: 'PRIVATE_ANSWERS_CANARY',
    history: 'PRIVATE_ROOT_HISTORY_CANARY',
    sourceBytes: 'PRIVATE_ROOT_SOURCE_CANARY',
  };
}
function result(
  changes = [{ id: 'c1', text: '관찰한 내용을 짧게 정리한 뒤 근거를 들어 설명하세요.' }],
  extra = {},
) {
  return {
    status: 'completed',
    model: 'gpt-6-luna',
    output: [
      {
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: JSON.stringify({ changes }) }],
      },
    ],
    usage: {
      input_tokens: 100,
      output_tokens: 40,
      total_tokens: 140,
      input_tokens_details: { cached_tokens: 0 },
    },
    ...extra,
  };
}
const response = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function harness(options = {}) {
  const calls = [];
  const fetchImpl =
    options.fetchImpl ??
    (async (...args) => {
      calls.push(args);
      return response(options.result ?? result());
    });
  return {
    calls,
    provider: createLearningGenerationProvider({ env: { ...env, ...options.env }, fetchImpl }),
  };
}
async function rejected(provider, data, code, options) {
  await assert.rejects(
    () => provider.generate(data, options),
    error => {
      assert.equal(error.code, code);
      assert.equal(error.message, code);
      assert.ok(error.observation);
      return true;
    },
  );
}

test('strict Responses request uses aliases and a minimal privacy whitelist without mutating the teacher original', async () => {
  const data = input(),
    before = copy(data),
    { provider, calls } = harness();
  assert.equal(provider.mode, 'live');
  const out = await provider.generate(data);
  assert.deepEqual(data, before);
  assert.deepEqual(out.changes, [
    { id: data.changes[0].id, text: '관찰한 내용을 짧게 정리한 뒤 근거를 들어 설명하세요.' },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://api.openai.com/v1/responses');
  const options = calls[0][1],
    request = JSON.parse(options.body),
    payload = JSON.parse(request.input[0].content[0].text);
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'POST');
  assert.equal(request.model, 'gpt-6-luna');
  assert.deepEqual(request.reasoning, { effort: 'none' });
  assert.equal(request.store, false);
  assert.equal(request.max_output_tokens, 2000);
  assert.equal(request.text.format.strict, true);
  assert.equal(request.text.format.type, 'json_schema');
  assert.deepEqual(request.text.format.schema.properties.changes.items.required, ['id', 'text']);
  assert.equal(request.text.format.schema.properties.changes.items.additionalProperties, false);
  assert.deepEqual(payload.changes[0].evidence, ['e1']);
  assert.equal(payload.changes[0].item, 'q1');
  assert.equal(payload.criteria[0].id, 'k1');
  assert.equal(payload.evidence[0].criterion, 'k1');
  assert.equal(payload.base.items[0].blocks.length, 1);
  assert.doesNotMatch(
    options.body,
    /PRIVATE_|private-(?:item|change|evidence|criterion)-identifier|OMITTED_TITLE|assessmentCriteria|studentAssessment|sourceId|documentHash|edition|dataBase64|photoDescription|emotionSourceId|history|teacherAnswers/,
  );
  assert.equal(out.observation.feature, 'worksheet-generation');
  assert.equal(out.observation.apiAttemptCount, 1);
  assert.equal(out.observation.usageStatus, 'reported');
  assert.equal(out.observation.usage.inputTokens, 100);
  assert.equal(out.observation.cost.basis, 'partial');
  assert.ok(out.observation.cost.missingFields.includes('usage.cacheWriteInputTokens'));
});
test('explicit opt-in, a key and the user-selected model are mandatory with zero fallback calls', async () => {
  for (const override of [
    { LEARNING_GENERATION_ENABLED: undefined },
    { LEARNING_GENERATION_ENABLED: 'false' },
    { OPENAI_API_KEY: '' },
    { OPENAI_MODEL: 'gpt-4o' },
    { LEARNING_GENERATION_TIMEOUT_MS: '60001' },
  ]) {
    const { provider, calls } = harness({ env: override });
    await rejected(provider, input(), 'NOT_CONFIGURED');
    assert.equal(calls.length, 0);
  }
  const { provider, calls } = harness({ env: { OPENAI_MODEL: undefined } });
  await provider.generate(input());
  assert.equal(JSON.parse(calls[0][1].body).model, 'gpt-6-luna');
});
test('consented expressions use only emotion and preference fields; unconsented raw expression is omitted', async () => {
  const data = input();
  data.support.useEmotion = true;
  data.support.studentExpression = {
    emotions: ['차분함'],
    preferences: ['짧은 준비 활동'],
    statement: 'PRIVATE_STATEMENT_CANARY',
    photo: 'PRIVATE_PHOTO_CANARY',
    uid: 'PRIVATE_EXPRESSION_UID_CANARY',
  };
  const { provider, calls } = harness();
  await provider.generate(data);
  const payload = JSON.parse(JSON.parse(calls[0][1].body).input[0].content[0].text);
  assert.deepEqual(payload.support.studentExpression, {
    emotions: ['차분함'],
    preferences: ['짧은 준비 활동'],
  });
  assert.doesNotMatch(calls[0][1].body, /PRIVATE_/);
});
test('recognizable personal identifiers, answer keys, source bytes and HTML pasted into public prose are rejected before transmission', async () => {
  const unsafe = [
    'name: Synthetic Child',
    '이름: 김서윤',
    '제 이름은 김서윤',
    '김서윤 학생',
    'student@example.test',
    '010-1234-5678',
    '123456-1234567',
    'uid: synthetic-uid',
    'A1b2C3d4E5f6G7h8I9j0K1l2M3n4',
    '정답: 4',
    'answer key: 4',
    'data:image/png;base64,AA==',
    'https://school.example.test',
    '<script>alert(1)</script>',
    'A'.repeat(200),
  ];
  for (const value of unsafe) {
    const data = input();
    data.changes[0].proposed = value;
    const { provider, calls } = harness();
    await rejected(provider, data, 'INVALID_REQUEST');
    assert.equal(calls.length, 0);
  }
});
test('only approved real evidence linked to approved criteria may leave the server', async () => {
  const mutations = [
    data => {
      data.evidence[0].mock = true;
    },
    data => {
      data.criteria[0].mock = true;
    },
    data => {
      data.evidence[0].verified = false;
    },
    data => {
      data.criteria[0].status = 'draft';
    },
    data => {
      data.evidence[0].externalUseAllowed = false;
    },
    data => {
      data.criteria[0].registration = 'held';
    },
    data => {
      data.evidence[0].criterionId = 'missing';
    },
    data => {
      data.changes[0].evidenceIds = [];
    },
    data => {
      data.changes[0].field = 'assessmentCriteria';
    },
    data => {
      data.criteria[0].allowedChanges = ['hint'];
    },
  ];
  for (const mutate of mutations) {
    const data = input();
    mutate(data);
    const { provider, calls } = harness();
    await rejected(provider, data, 'INVALID_REQUEST');
    assert.equal(calls.length, 0);
  }
});
test('the conservative UTF-8 input cap blocks oversized curriculum before a paid attempt', async () => {
  const data = input();
  data.base.items = Array.from({ length: 30 }, (_, i) => ({
    id: i ? 'q' + i : 'private-item-identifier',
    prompt: '가'.repeat(4000),
    points: 1,
  }));
  const { provider, calls } = harness();
  await rejected(provider, data, 'REQUEST_TOO_LARGE');
  assert.equal(calls.length, 0);
  assert.equal(LEARNING_GENERATION_LIMITS.inputBytes, 60000);
  assert.equal(LEARNING_GENERATION_LIMITS.outputTokens, 2000);
});
test('output requires the exact planned alias set, only id/text, bounded safe text and completed model responses', async () => {
  const bad = [
    result([]),
    result([{ id: 'c2', text: '안내' }]),
    result([{ id: 'c1', text: '안내', answer: '4' }]),
    result([{ id: 'c1', text: 'name: Synthetic Child' }]),
    result([{ id: 'c1', text: '김서윤 학생' }]),
    result([{ id: 'c1', text: '정답: 4' }]),
    result([{ id: 'c1', text: 'x'.repeat(4001) }]),
    result([{ id: 'c1', text: '<img src=x>' }]),
    result(undefined, { status: 'incomplete' }),
    result(undefined, { model: 'gpt-4o' }),
    result(undefined, {
      output: [
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'refusal', refusal: 'PRIVATE_REFUSAL_CANARY' }],
        },
      ],
    }),
    result(undefined, { usage: { input_tokens: 1, output_tokens: 2001, total_tokens: 2002 } }),
  ];
  for (const value of bad) {
    const { provider, calls } = harness({ result: value });
    await rejected(provider, input(), 'INVALID_AI_OUTPUT');
    assert.equal(calls.length, 1);
  }
  const duplicate = result([
      { id: 'c1', text: '첫 안내' },
      { id: 'c1', text: '중복 안내' },
    ]),
    data = input();
  data.changes.push({ ...data.changes[0], id: 'second-change' });
  await rejected(harness({ result: duplicate }).provider, data, 'INVALID_AI_OUTPUT');
});
test('output order is restored to the plan and unknown usage remains unknown', async () => {
  const data = input();
  data.changes.push({ ...data.changes[0], id: 'second-change' });
  const { provider } = harness({
    result: result(
      [
        { id: 'c2', text: '두 번째 안내' },
        { id: 'c1', text: '첫 번째 안내' },
      ],
      { usage: undefined, model: 'gpt-6-luna-2026-12-01' },
    ),
  });
  const out = await provider.generate(data);
  assert.deepEqual(out.changes, [
    { id: 'private-change-identifier', text: '첫 번째 안내' },
    { id: 'second-change', text: '두 번째 안내' },
  ]);
  assert.equal(out.observation.usage.inputTokens, null);
  assert.equal(out.observation.usageStatus, 'unavailable');
});
test('account, rate and authentication failures are sanitized and never retried', async () => {
  for (const [status, code, expected] of [
    [429, 'insufficient_quota', 'AI_ACCOUNT_LIMIT'],
    [429, 'rate_limit_exceeded', 'AI_RATE_LIMIT'],
    [401, 'invalid_api_key', 'AI_UNAVAILABLE'],
    [403, 'permission_denied', 'AI_UNAVAILABLE'],
    [500, 'PRIVATE_UPSTREAM_ERROR_CANARY', 'AI_UNAVAILABLE'],
  ]) {
    const calls = [];
    const provider = createLearningGenerationProvider({
      env,
      fetchImpl: async (...args) => {
        calls.push(args);
        return response({ error: { code, message: 'PRIVATE_UPSTREAM_MESSAGE_CANARY' } }, status);
      },
    });
    await assert.rejects(
      () => provider.generate(input()),
      error => {
        assert.equal(error.code, expected);
        assert.equal(error.observation.apiAttemptCount, 1);
        assert.doesNotMatch(JSON.stringify(error), /PRIVATE_/);
        assert.equal(error.message, expected);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  }
});
test('network errors do not retain raw transport messages or causes', async () => {
  let calls = 0;
  const provider = createLearningGenerationProvider({
    env,
    fetchImpl: async () => {
      calls++;
      throw new Error('PRIVATE_TRANSPORT_CANARY');
    },
  });
  await assert.rejects(
    () => provider.generate(input()),
    error => {
      assert.equal(error.code, 'AI_UNAVAILABLE');
      assert.doesNotMatch(JSON.stringify(error), /PRIVATE_TRANSPORT_CANARY/);
      assert.equal(error.cause, undefined);
      return true;
    },
  );
  assert.equal(calls, 1);
});
test('response byte limits and malformed JSON fail closed', async () => {
  for (const fetchImpl of [
    async () =>
      new Response('x', {
        headers: { 'content-length': String(LEARNING_GENERATION_LIMITS.responseBytes + 1) },
      }),
    async () => new Response('x'.repeat(LEARNING_GENERATION_LIMITS.responseBytes + 1)),
    async () => new Response('{"PRIVATE_INVALID_JSON_CANARY":'),
    async () => new Response(new Uint8Array([0xff])),
  ])
    await rejected(
      createLearningGenerationProvider({ env, fetchImpl }),
      input(),
      'INVALID_AI_OUTPUT',
    );
});
test('timeout and caller cancellation remain bounded even if injected transport ignores abort', async () => {
  let signalSeen,
    calls = 0;
  const provider = createLearningGenerationProvider({
    env: { ...env, LEARNING_GENERATION_TIMEOUT_MS: '10' },
    fetchImpl: async (_, options) => {
      calls++;
      signalSeen = options.signal;
      return new Promise(() => {});
    },
  });
  await assert.rejects(
    () => provider.generate(input()),
    error => {
      assert.equal(error.code, 'AI_TIMEOUT');
      assert.equal(error.status, 504);
      assert.equal(error.observation.outcome, 'timeout');
      assert.equal(error.observation.apiAttemptCount, 1);
      return true;
    },
  );
  assert.equal(signalSeen.aborted, true);
  assert.equal(calls, 1);
  const controller = new AbortController(),
    cancel = createLearningGenerationProvider({
      env,
      fetchImpl: async () => new Promise(() => {}),
    });
  const pending = cancel.generate(input(), { signal: controller.signal });
  controller.abort();
  await assert.rejects(
    () => pending,
    error => {
      assert.equal(error.code, 'AI_UNAVAILABLE');
      assert.equal(error.observation.outcome, 'cancelled');
      return true;
    },
  );
  const stopped = new AbortController();
  stopped.abort();
  const { provider: pre, calls: preCalls } = harness();
  await rejected(pre, input(), 'AI_UNAVAILABLE', { signal: stopped.signal });
  assert.equal(preCalls.length, 0);
});

test('approved static catalog prose passes without Korean name false positives while common PII remains blocked', async () => {
  // Synthetic approval metadata exercises the real static text only. It does not
  // approve these papers or grant permission for an actual external API call.
  for (const definition of LEARNING_APPLICATION_CRITERIA) {
    const data = input(),
      source = LEARNING_RESEARCH_SOURCES.find(row => row.id === definition.sourceId),
      original = source.evidence.find(row => definition.evidenceIds.includes(row.id));
    const evidence = {
      ...copy(original),
      criterionId: definition.id,
      verified: true,
      mock: false,
      registration: 'approved',
      externalUseAllowed: true,
    };
    data.criteria = [
      {
        ...copy(definition),
        ...evidence,
        id: definition.id,
        status: 'approved',
        teacherApproval: {
          reviewedBy: 'synthetic-reviewer',
          reviewedAt: '2026-12-07T00:00:00.000Z',
        },
      },
    ];
    data.evidence = [evidence];
    data.changes[0].field = definition.allowedChanges[0];
    data.changes[0].evidenceIds = [evidence.id];
    data.base.editable = [data.changes[0].field];
    const { provider, calls } = harness();
    await provider.generate(data);
    assert.equal(calls.length, 1);
    const payload = JSON.parse(JSON.parse(calls[0][1].body).input[0].content[0].text);
    for (const key of ['method', 'trigger', 'limits'])
      assert.equal(payload.criteria[0][key], definition[key].normalize('NFC').trim());
    assert.equal(payload.evidence[0].quote, original.quote.normalize('NFC').trim());
    for (const unsafe of ['이름: 김서윤', 'student@example.test', '010-1234-5678', '정답: 4']) {
      const bad = copy(data);
      bad.criteria[0].trigger = unsafe;
      const denied = harness();
      await rejected(denied.provider, bad, 'INVALID_REQUEST');
      assert.equal(denied.calls.length, 0);
    }
  }
});
