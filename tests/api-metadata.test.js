import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatHandler, askOpenAI } from '../server/chat-core.mjs';
const env = {
  OPENAI_API_KEY: 'unit-only-not-a-real-key',
  OPENAI_MODEL: 'gpt-6-luna',
  CHAT_SESSION_SECRET: 'unit-only-secret-at-least-thirty-two-bytes',
};
const request = (
  body = { message: '가상 이야기', consent: true },
  authorization = 'Bearer test-student',
) =>
  new Request('https://example.test/.netlify/functions/chat', {
    method: 'POST',
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: authorization,
    },
    body: JSON.stringify(body),
  });
const completed = (extra = {}) => ({
  status: 'completed',
  model: 'gpt-6-luna',
  usage: { input_tokens: 120, output_tokens: 15, total_tokens: 135 },
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ question: '그 활동에서 어떤 순간이 기억에 남았나요?' }),
        },
      ],
    },
  ],
  ...extra,
});
const setup = fetchImpl =>
  createChatHandler({
    env,
    verifyToken: async () => ({ uid: 'test-student', role: 'student' }),
    consumeQuota: async () => {},
    ask: options => askOpenAI({ ...options, fetchImpl }),
  });

test('actual transport metadata carries provider usage and context counts without conversation fields', async () => {
  const sent = [];
  const handler = setup(async (url, options) => {
    sent.push(JSON.parse(options.body));
    return Response.json(completed());
  });
  const first = await (await handler(request())).json();
  assert.deepEqual(first.api, {
    provider: 'openai',
    requestedModel: 'gpt-6-luna',
    model: 'gpt-6-luna',
    httpStatus: 200,
    errorCode: null,
    usage: { inputTokens: 120, outputTokens: 15, totalTokens: 135 },
    contextMessageCount: 1,
    priorTurnCount: 0,
  });
  const second = await (
    await handler(
      request({
        message: '앞의 가상 이야기를 이어갈게요',
        consent: true,
        continuation: first.continuation,
      }),
    )
  ).json();
  assert.equal(second.api.contextMessageCount, 3);
  assert.equal(second.api.priorTurnCount, 1);
  assert.equal(sent[1].input.length, 3);
  assert.equal(sent[1].store, false);
  for (const forbidden of [
    '가상',
    'test-student',
    'Bearer',
    env.OPENAI_API_KEY,
    env.CHAT_SESSION_SECRET,
    'continuation',
  ])
    assert.ok(!JSON.stringify(second.api).includes(forbidden));
});
test('authentication failure has no provider metadata and never calls upstream', async () => {
  let calls = 0;
  const handler = setup(async () => {
    calls++;
    return Response.json(completed());
  });
  const response = await handler(request(undefined, ''));
  const body = await response.json();
  assert.equal(response.status, 401);
  assert.equal(body.error.code, 'AUTH_REQUIRED');
  assert.equal(body.api, undefined);
  assert.equal(calls, 0);
});
test('provider errors expose only allowed codes and real HTTP status', async () => {
  const handler = setup(async () =>
    Response.json(
      {
        error: {
          code: 'invalid_api_key',
          message: 'PRIVATE RAW PROVIDER ERROR',
          param: 'PRIVATE PARAM',
        },
      },
      { status: 401 },
    ),
  );
  const response = await handler(request()),
    body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'AI_UNAVAILABLE');
  assert.equal(body.api.httpStatus, 401);
  assert.equal(body.api.errorCode, 'invalid_api_key');
  assert.deepEqual(body.api.usage, { inputTokens: null, outputTokens: null, totalTokens: null });
  assert.ok(!JSON.stringify(body).includes('PRIVATE'));
});
test('unknown provider error strings cannot enter metadata', async () => {
  const handler = setup(async () =>
    Response.json(
      { error: { code: 'PRIVATE API KEY OR STUDENT TEXT', message: 'PRIVATE MESSAGE' } },
      { status: 400 },
    ),
  );
  const body = await (await handler(request())).json();
  assert.equal(body.api.errorCode, 'unclassified_provider_error');
  assert.ok(!JSON.stringify(body).includes('PRIVATE'));
});
test('output validation failure retains actual usage without the rejected output', async () => {
  const handler = setup(async () =>
    Response.json(
      completed({
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ question: 'PRIVATE invalid non-question' }),
              },
            ],
          },
        ],
      }),
    ),
  );
  const response = await handler(request()),
    body = await response.json();
  assert.equal(response.status, 502);
  assert.equal(body.error.code, 'INVALID_AI_OUTPUT');
  assert.deepEqual(body.api.usage, { inputTokens: 120, outputTokens: 15, totalTokens: 135 });
  assert.ok(!JSON.stringify(body).includes('PRIVATE'));
});
test('missing or invalid usage and unsafe model names remain null rather than fabricated counts', async () => {
  for (const extra of [
    { usage: undefined },
    {
      model: 'sk-' + 'synthetic-fixture-for-tests-only',
      usage: { input_tokens: -1, output_tokens: '15', total_tokens: 1.5 },
    },
  ]) {
    const handler = setup(async () => Response.json(completed(extra)));
    const body = await (await handler(request())).json();
    assert.deepEqual(body.api.usage, { inputTokens: null, outputTokens: null, totalTokens: null });
    if (extra.model) assert.equal(body.api.model, null);
  }
});
test('provider transport failure returns a safe connection error without a transcript', async () => {
  const handler = setup(async (_url, options) => {
    assert.equal(options.redirect, 'error');
    throw new TypeError('PRIVATE DNS detail');
  });
  const response = await handler(request()),
    body = await response.json();
  assert.equal(response.status, 502);
  assert.equal(body.error.code, 'AI_UNAVAILABLE');
  assert.ok(body.error.message.includes('마음 기록'));
  assert.equal(body.api.httpStatus, null);
  assert.ok(!JSON.stringify(body).includes('PRIVATE'));
});

test('known 429 provider codes distinguish account limits from throttling without retaining raw errors', async () => {
  const cases = [
    ['credit_balance_exhausted', 'AI_ACCOUNT_LIMIT'],
    ['project_spend_limit_exceeded', 'AI_ACCOUNT_LIMIT'],
    ['slow_down', 'AI_RATE_LIMIT'],
  ];
  for (const [providerCode, appCode] of cases) {
    const handler = setup(async () =>
      Response.json(
        { error: { code: providerCode, message: 'PRIVATE RAW PROVIDER ERROR' } },
        { status: 429 },
      ),
    );
    const response = await handler(request()),
      body = await response.json();
    assert.equal(response.status, 429);
    assert.equal(body.error.code, appCode);
    assert.equal(body.api.errorCode, providerCode);
    assert.ok(!JSON.stringify(body).includes('PRIVATE'));
  }
});
