import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { ChatError } from '../server/chat-core.mjs';
import { createPhotoAnalysisHandler } from '../server/photo-analysis.mjs';

const origin = 'http://localhost:8888';
const description = '푸른 컵이 나무 탁자 위에 놓여 있어요.';
const source = Buffer.from(
  jpeg.encode({ data: Buffer.alloc(8 * 8 * 4, 220), width: 8, height: 8 }, 80).data,
);
const image = 'data:image/jpeg;base64,' + source.toString('base64');
const env = { OPENAI_API_KEY: 'fixture-photo-observation-key', OPENAI_MODEL: 'gpt-6-luna' };
const usage = {
  input_tokens: 120,
  output_tokens: 24,
  total_tokens: 144,
  input_tokens_details: {
    cached_tokens: 40,
    cache_write_tokens: 12,
    cache_write_tokens_details: { ttl_30m_tokens: 12, ttl_12h_tokens: 0 },
  },
  output_tokens_details: { reasoning_tokens: 7 },
};
const safeUsage = {
  inputTokens: 120,
  outputTokens: 24,
  totalTokens: 144,
  cachedInputTokens: 40,
  cacheWriteInputTokens: 12,
  cacheWrite30mInputTokens: 12,
  cacheWrite12hInputTokens: 0,
};

function request({
  body = { image, consent: true },
  signal,
  token = 'synthetic-student-token',
  method = 'POST',
} = {}) {
  return new Request(origin + '/.netlify/functions/photo-analyze', {
    method,
    signal,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
}
function providerResult(patch = {}) {
  return {
    status: 'completed',
    model: 'gpt-6-luna',
    usage,
    prompt_cache_options: { ttl: '30m' },
    output: [
      {
        type: 'message',
        content: [{ type: 'output_text', text: JSON.stringify({ description }) }],
      },
    ],
    ...patch,
  };
}
function setup(overrides = {}) {
  const state = { attempts: 0, quotas: 0 };
  const handler = createPhotoAnalysisHandler({
    env,
    verifyToken: async () => ({ uid: 'synthetic-student', role: 'student' }),
    consumeQuota: async () => {
      state.quotas++;
    },
    fetchImpl: async () => {
      state.attempts++;
      return Response.json(providerResult());
    },
    ...overrides,
  });
  return { handler, state };
}
function safeObservation(value) {
  assert.equal(value.feature, 'photo-analysis');
  assert.equal(value.provider, 'openai');
  assert.equal(value.requestedModel, 'gpt-6-luna');
  assert.equal(value.rag, null);
  assert.ok(Number.isFinite(Date.parse(value.requestedAt)));
  assert.ok(Number.isFinite(value.durationMs) && value.durationMs >= 0);
  const serialized = JSON.stringify(value);
  for (const secret of [
    env.OPENAI_API_KEY,
    'synthetic-student-token',
    'synthetic-student',
    'PRIVATE_PROVIDER_CANARY',
    image,
    description,
  ])
    assert.equal(serialized.includes(secret), false);
  for (const key of ['image', 'headers', 'prompt', 'output', 'description', 'uid', 'messages'])
    assert.equal(Object.hasOwn(value, key), false);
}

test('a photo transport ignoring abort still ends at its deadline without publishing a late description', async () => {
  let release;
  const keeper = setTimeout(() => release?.(Response.json(providerResult())), 1000);
  const { handler } = setup({
    providerTimeoutMs: 10,
    fetchImpl: () =>
      new Promise(resolve => {
        release = resolve;
      }),
  });
  try {
    const response = await handler(request()),
      body = await response.json();
    assert.equal(response.status, 502);
    assert.equal(body.observation.outcome, 'timeout');
    assert.equal(body.observation.apiAttemptCount, 1);
    assert.equal(body.observation.openaiHttpStatus, null);
    assert.equal(body.observation.usageStatus, 'unavailable');
    assert.equal(body.description, undefined);
    release(Response.json(providerResult()));
  } finally {
    clearTimeout(keeper);
  }
});

test('a photo JSON reader ignoring abort cannot keep the cancelled handler pending or add later usage', async () => {
  let release, started;
  const ready = new Promise(resolve => {
      started = resolve;
    }),
    controller = new AbortController();
  const { handler } = setup({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: () => {
        started();
        return new Promise(resolve => {
          release = resolve;
        });
      },
    }),
  });
  const pending = handler(request({ signal: controller.signal }));
  await ready;
  controller.abort();
  const response = await pending,
    body = await response.json();
  assert.equal(body.observation.outcome, 'cancelled');
  assert.equal(body.observation.openaiHttpStatus, 200);
  assert.equal(body.observation.usageStatus, 'unavailable');
  assert.equal(body.description, undefined);
  release(providerResult());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(body.observation.usage.inputTokens, null);
});

test('successful photo observation reports one provider attempt, safe usage, cache details and timing', async () => {
  const { handler, state } = setup(),
    response = await handler(request()),
    body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.description, description);
  assert.deepEqual(Object.keys(body).sort(), ['description', 'observation']);
  const observed = body.observation;
  safeObservation(observed);
  assert.equal(state.attempts, 1);
  assert.equal(state.quotas, 1);
  assert.equal(observed.apiAttemptCount, 1);
  assert.equal(observed.functionHttpStatus, 200);
  assert.equal(observed.openaiHttpStatus, 200);
  assert.equal(observed.model, 'gpt-6-luna');
  assert.equal(observed.providerErrorCode, null);
  assert.equal(observed.appErrorCode, null);
  assert.equal(observed.outcome, 'success');
  assert.equal(observed.diagnosticCode, null);
  assert.deepEqual(observed.usage, safeUsage);
  assert.equal(observed.usageStatus, 'reported');
  assert.equal(observed.cacheWriteRetention, '30m');
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.ok(observed.cost);
});

test('an omitted provider usage remains unavailable and never becomes zero usage', async () => {
  const { handler } = setup({
    fetchImpl: async () =>
      Response.json(
        providerResult({
          model: 'gpt-6-luna-observed',
          usage: undefined,
          prompt_cache_options: undefined,
        }),
      ),
  });
  const body = await (await handler(request())).json(),
    observed = body.observation;
  assert.equal(body.description, description);
  safeObservation(observed);
  assert.equal(observed.model, 'gpt-6-luna-observed');
  assert.equal(observed.apiAttemptCount, 1);
  assert.equal(observed.usageStatus, 'unavailable');
  assert.deepEqual(observed.usage, {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    cachedInputTokens: null,
    cacheWriteInputTokens: null,
    cacheWrite30mInputTokens: null,
    cacheWrite12hInputTokens: null,
  });
  assert.equal(observed.cacheWriteRetention, null);
});

test('invalid description output retains already measured provider usage and model', async () => {
  const { handler } = setup({
    fetchImpl: async () =>
      Response.json(
        providerResult({
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({ description: 'PRIVATE_PROVIDER_CANARY' }),
                },
              ],
            },
          ],
        }),
      ),
  });
  const response = await handler(request()),
    body = await response.json(),
    observed = body.observation;
  assert.equal(response.status, 502);
  assert.equal(body.error.code, 'INVALID_AI_OUTPUT');
  assert.equal(body.description, undefined);
  safeObservation(observed);
  assert.equal(observed.functionHttpStatus, 502);
  assert.equal(observed.openaiHttpStatus, 200);
  assert.equal(observed.model, 'gpt-6-luna');
  assert.equal(observed.diagnosticCode, 'INVALID_AI_OUTPUT');
  assert.equal(observed.outcome, 'failure');
  assert.equal(observed.usageStatus, 'reported');
  assert.deepEqual(observed.usage, safeUsage);
});

for (const [status, code, diagnostic, appStatus] of [
  [401, 'invalid_api_key', 'API_KEY_AUTHENTICATION', 503],
  [403, 'permission_denied', 'RESOURCE_PERMISSION', 503],
  [404, 'model_not_found', 'RESOURCE_PERMISSION', 503],
  [429, 'insufficient_quota', 'CREDIT_OR_ACCOUNT_LIMIT', 429],
  [429, 'rate_limit_exceeded', 'RATE_LIMIT', 429],
  [500, 'unrecognized-private-code', 'UNKNOWN_PROVIDER_ERROR', 502],
])
  test(
    'photo HTTP ' + status + ' ' + code + ' keeps upstream classification and measured usage',
    async () => {
      let attempts = 0;
      const { handler } = setup({
        fetchImpl: async () => {
          attempts++;
          return Response.json(
            { model: 'gpt-6-luna', usage, error: { code, message: 'PRIVATE_PROVIDER_CANARY' } },
            { status },
          );
        },
      });
      const response = await handler(request()),
        body = await response.json(),
        observed = body.observation;
      assert.equal(response.status, appStatus);
      assert.equal(body.description, undefined);
      assert.equal(attempts, 1);
      safeObservation(observed);
      assert.equal(observed.apiAttemptCount, 1);
      assert.equal(observed.openaiHttpStatus, status);
      assert.equal(observed.functionHttpStatus, appStatus);
      assert.equal(
        observed.providerErrorCode,
        code === 'unrecognized-private-code' ? 'unclassified_provider_error' : code,
      );
      assert.equal(observed.diagnosticCode, diagnostic);
      assert.equal(observed.outcome, 'failure');
      assert.deepEqual(observed.usage, safeUsage);
      assert.equal(JSON.stringify(body).includes('PRIVATE_PROVIDER_CANARY'), false);
      assert.equal(JSON.stringify(body).includes('unrecognized-private-code'), false);
    },
  );

test('network failure counts the attempted fetch without exposing private exception data', async () => {
  let attempts = 0;
  const { handler } = setup({
    fetchImpl: async () => {
      attempts++;
      throw Error('PRIVATE_PROVIDER_CANARY');
    },
  });
  const response = await handler(request()),
    body = await response.json(),
    observed = body.observation;
  assert.equal(response.status, 502);
  assert.equal(body.error.code, 'AI_UNAVAILABLE');
  assert.equal(attempts, 1);
  safeObservation(observed);
  assert.equal(observed.apiAttemptCount, 1);
  assert.equal(observed.openaiHttpStatus, null);
  assert.equal(observed.model, null);
  assert.equal(observed.diagnosticCode, 'NETWORK_FAILURE');
  assert.equal(observed.outcome, 'failure');
  assert.equal(observed.usageStatus, 'unavailable');
});

test('provider timeout remains a safe application error with an explicit timeout observation', async () => {
  let attempts = 0,
    aborted = false;
  const { handler } = setup({
    providerTimeoutMs: 10,
    fetchImpl: async (_url, options) => {
      attempts++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(Response.json(providerResult())), 1000);
        options.signal.addEventListener(
          'abort',
          () => {
            aborted = true;
            clearTimeout(timer);
            reject(Error('PRIVATE_PROVIDER_CANARY'));
          },
          { once: true },
        );
      });
    },
  });
  const response = await handler(request()),
    body = await response.json(),
    observed = body.observation;
  assert.equal(response.status, 502);
  assert.equal(body.error.code, 'AI_UNAVAILABLE');
  assert.equal(attempts, 1);
  assert.equal(aborted, true);
  safeObservation(observed);
  assert.equal(observed.apiAttemptCount, 1);
  assert.equal(observed.outcome, 'timeout');
  assert.equal(observed.diagnosticCode, 'TIMEOUT');
  assert.equal(observed.usageStatus, 'unavailable');
});

test('cancellation during response parsing preserves returned usage and hides the description', async () => {
  const controller = new AbortController();
  const { handler } = setup({
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      json: async () => {
        controller.abort();
        return providerResult();
      },
    }),
  });
  const response = await handler(request({ signal: controller.signal })),
    body = await response.json(),
    observed = body.observation;
  assert.equal(response.status, 502);
  assert.equal(body.description, undefined);
  safeObservation(observed);
  assert.equal(observed.apiAttemptCount, 1);
  assert.equal(observed.openaiHttpStatus, 200);
  assert.equal(observed.model, 'gpt-6-luna');
  assert.equal(observed.outcome, 'cancelled');
  assert.equal(observed.diagnosticCode, 'CANCELLED');
  assert.deepEqual(observed.usage, safeUsage);
});

test('an already cancelled request has zero provider attempts and no measured token usage', async () => {
  const controller = new AbortController();
  controller.abort();
  const { handler, state } = setup();
  const response = await handler(request({ signal: controller.signal })),
    body = await response.json(),
    observed = body.observation;
  assert.equal(response.status, 502);
  assert.equal(state.attempts, 0);
  safeObservation(observed);
  assert.equal(observed.apiAttemptCount, 0);
  assert.equal(observed.openaiHttpStatus, null);
  assert.equal(observed.outcome, 'cancelled');
  assert.equal(observed.diagnosticCode, 'CANCELLED');
  assert.equal(observed.usageStatus, 'not-called');
});

test('authorization loss after a provider response suppresses content while retaining safe cost evidence', async () => {
  let reads = 0;
  const { handler } = setup({
    verifyToken: async () => {
      if (++reads === 1) return { uid: 'synthetic-student', role: 'student' };
      throw new ChatError(401, 'AUTH_REQUIRED');
    },
  });
  const response = await handler(request()),
    body = await response.json(),
    observed = body.observation;
  assert.equal(response.status, 401);
  assert.equal(body.error.code, 'AUTH_REQUIRED');
  assert.equal(body.description, undefined);
  safeObservation(observed);
  assert.equal(observed.apiAttemptCount, 1);
  assert.equal(observed.openaiHttpStatus, 200);
  assert.equal(observed.functionHttpStatus, 401);
  assert.equal(observed.diagnosticCode, 'AUTH_REQUIRED');
  assert.equal(observed.outcome, 'failure');
  assert.deepEqual(observed.usage, safeUsage);
});

test('local validation and configuration failures remain separate from provider attempts', async () => {
  const cases = [
    { input: request({ token: null }), options: {}, status: 401, code: 'AUTH_REQUIRED' },
    {
      input: request({ body: { image, consent: false } }),
      options: {},
      status: 400,
      code: 'CONSENT_REQUIRED',
    },
    {
      input: request({ body: { image: 'invalid-image', consent: true } }),
      options: {},
      status: 400,
      code: 'INVALID_IMAGE',
    },
    {
      input: request(),
      options: { env: { OPENAI_MODEL: 'gpt-6-luna' } },
      status: 503,
      code: 'NOT_CONFIGURED',
    },
  ];
  for (const item of cases) {
    const { handler, state } = setup(item.options),
      response = await handler(item.input),
      body = await response.json(),
      observed = body.observation;
    assert.equal(response.status, item.status);
    assert.equal(body.error.code, item.code);
    safeObservation(observed);
    assert.equal(state.attempts, 0);
    assert.equal(observed.apiAttemptCount, 0);
    assert.equal(observed.openaiHttpStatus, null);
    assert.equal(observed.model, null);
    assert.equal(observed.usageStatus, 'not-called');
  }
});
