import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  createApiObservation,
  readProviderUsage,
  sanitizeApiObservation,
} from '../server/api-observation.mjs';
import { createChatHandler, askOpenAI } from '../server/chat-core.mjs';
import {
  summarizeApiObservation,
  summarizeApiObservations,
} from '../scripts/summarize-api-observations.mjs';

const env = {
  OPENAI_API_KEY: 'synthetic-observation-key',
  OPENAI_MODEL: 'gpt-6-luna',
  CHAT_SESSION_SECRET: 'synthetic-session-secret-longer-than-thirty-two-bytes',
};
const usage = {
  input_tokens: 1000,
  output_tokens: 100,
  total_tokens: 1100,
  input_tokens_details: {
    cached_tokens: 200,
    cache_write_tokens: 100,
    cache_write_tokens_details: { ttl_30m_tokens: 60, ttl_12h_tokens: 40 },
  },
};
const completed = (patch = {}) => ({
  model: 'gpt-6-luna',
  status: 'completed',
  usage,
  prompt_cache_options: { ttl: '30m' },
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ question: '그 일에서 더 나누고 싶은 부분은 무엇인가요?' }),
        },
      ],
    },
  ],
  ...patch,
});
const request = (body = { message: '가상 이야기', consent: true }, signal) =>
  new Request('https://example.test/api/chat', {
    method: 'POST',
    signal,
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: 'Bearer synthetic-student-token',
    },
    body: JSON.stringify(body),
  });
function chat(fetchImpl, patch = {}) {
  return createChatHandler({
    env,
    verifyToken: async () => ({ uid: 'synthetic-student', role: 'student' }),
    consumeQuota: async () => {},
    ask: input => askOpenAI({ ...input, fetchImpl }),
    ...patch,
  });
}
function measured(feature = 'chat') {
  const obs = createApiObservation(feature, { requestedModel: 'gpt-6-luna' });
  obs.startAttempt();
  obs.recordHttp(200);
  obs.recordResult(completed());
  if (feature === 'rag')
    obs.setRag({
      fileSearchCalls: 1,
      rawResultCount: 3,
      returnedCards: 1,
      cardsAvailable: true,
      approvalVerification: 'passed',
      cache: 'miss',
    });
  return obs.finish(200);
}

test('one clocked snapshot contains bounded metadata and freezes before late callbacks', () => {
  let clock = 10;
  const obs = createApiObservation('chat', {
    requestedModel: 'gpt-6-luna',
    now: () => Date.UTC(2026, 11, 5),
    clock: () => clock,
  });
  obs.startAttempt();
  obs.recordHttp(200);
  obs.recordResult(completed());
  clock = 25.5;
  const first = obs.finish(200);
  assert.equal(first.requestedAt, '2026-12-05T00:00:00.000Z');
  assert.equal(first.durationMs, 15.5);
  assert.equal(first.usageScope, 'last-response');
  first.usage.inputTokens = 999;
  obs.startAttempt();
  obs.recordResult(completed({ usage: undefined }));
  const next = obs.finish(503);
  assert.equal(next.usage.inputTokens, 1000);
  assert.equal(next.apiAttemptCount, 1);
  assert.equal(next.functionHttpStatus, 200);
});
test('current cache-write TTL fields are read independently and the legacy retention field is not reinterpreted', () => {
  const normal = measured();
  assert.equal(normal.usage.cacheWrite30mInputTokens, 60);
  assert.equal(normal.usage.cacheWrite12hInputTokens, 40);
  assert.equal(normal.cacheWriteRetention, '30m');
  assert.equal(normal.cost.basis, 'measured');
  const obs = createApiObservation('chat');
  obs.startAttempt();
  obs.recordResult(completed({ prompt_cache_options: undefined, prompt_cache_retention: '30m' }));
  assert.equal(obs.finish(200).cacheWriteRetention, null);
});
test('unreported and invalid token quantities remain null instead of synthetic zeros', () => {
  assert.ok(Object.values(readProviderUsage(null)).every(value => value === null));
  const value = readProviderUsage({
    input_tokens: 10,
    output_tokens: -1,
    total_tokens: '10',
    input_tokens_details: { cached_tokens: 20, cache_write_tokens: 0 },
  });
  assert.equal(value.outputTokens, null);
  assert.equal(value.totalTokens, null);
  assert.equal(value.cachedInputTokens, null);
  assert.equal(value.cacheWrite30mInputTokens, null);
});
test('chat reuses legacy API metadata while reporting actual transport attempts, model and split-token cost', async () => {
  let calls = 0;
  const response = await chat(async () => {
      calls++;
      return Response.json(completed());
    })(request()),
    body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.equal(body.api.httpStatus, 200);
  assert.equal(body.api.usage.inputTokens, 1000);
  const value = body.observation;
  assert.equal(value.functionHttpStatus, 200);
  assert.equal(value.openaiHttpStatus, 200);
  assert.equal(value.apiAttemptCount, 1);
  assert.equal(value.outcome, 'success');
  assert.equal(value.cost.basis, 'measured');
  assert.ok(Math.abs(value.cost.inputUsd - 0.0000895) < 1e-12);
  assert.ok(Math.abs(value.cost.outputUsd - 0.00005) < 1e-12);
  for (const secret of [
    env.OPENAI_API_KEY,
    env.CHAT_SESSION_SECRET,
    'synthetic-student',
    '가상 이야기',
    body.question,
    body.continuation,
    'instructions',
    'Authorization',
  ])
    assert.equal(JSON.stringify(value).includes(secret), false);
});
test('chat missing usage and invalid output do not lose the distinction between unknown and measured', async () => {
  const missing = await (
    await chat(async () => Response.json(completed({ usage: undefined })))(request())
  ).json();
  assert.equal(missing.observation.usageStatus, 'unavailable');
  assert.equal(missing.observation.cost.totalUsd, null);
  const bad = await (
    await chat(async () => Response.json(completed({ output: [] })))(request())
  ).json();
  assert.equal(bad.error.code, 'INVALID_AI_OUTPUT');
  assert.equal(bad.observation.openaiHttpStatus, 200);
  assert.equal(bad.observation.usage.inputTokens, 1000);
  assert.equal(bad.observation.diagnosticCode, 'INVALID_AI_OUTPUT');
});
test('chat configuration and authorization refusal never claim an upstream attempt', async () => {
  for (const patch of [
    { env: {} },
    { verifyToken: async () => ({ uid: 'synthetic-student', role: 'teacher' }) },
  ]) {
    const body = await (
      await chat(async () => {
        throw Error('Must not call.');
      }, patch)(request())
    ).json();
    assert.equal(body.observation.apiAttemptCount, 0);
    assert.equal(body.observation.openaiHttpStatus, null);
    assert.equal(body.observation.usageStatus, 'not-called');
    assert.equal(body.observation.cost.totalUsd, 0);
  }
});
test('chat diagnostics distinguish provider authentication, permissions, credits and throttle without raw errors', async () => {
  for (const [status, code, diagnostic] of [
    [401, 'invalid_api_key', 'API_KEY_AUTHENTICATION'],
    [403, 'permission_denied', 'RESOURCE_PERMISSION'],
    [404, 'model_not_found', 'RESOURCE_PERMISSION'],
    [429, 'insufficient_quota', 'CREDIT_OR_ACCOUNT_LIMIT'],
    [429, 'rate_limit_exceeded', 'RATE_LIMIT'],
  ]) {
    const response = await chat(async () =>
        Response.json({ error: { code, message: 'PRIVATE_RAW_ERROR_CANARY' } }, { status }),
      )(request()),
      body = await response.json();
    assert.equal(body.observation.openaiHttpStatus, status);
    assert.equal(body.observation.diagnosticCode, diagnostic);
    assert.equal(body.observation.apiAttemptCount, 1);
    assert.equal(body.observation.cost.totalUsd, null);
    assert.equal(JSON.stringify(body.observation).includes('PRIVATE'), false);
  }
});
test('network and provider deadline observations have no fabricated upstream HTTP status', async () => {
  const network = await (
    await chat(async () => {
      throw new TypeError('PRIVATE_NETWORK_CANARY');
    })(request())
  ).json();
  assert.equal(network.observation.diagnosticCode, 'NETWORK_FAILURE');
  assert.equal(network.observation.openaiHttpStatus, null);
  let release;
  const keep = setTimeout(() => release?.(Response.json(completed())), 1000);
  try {
    const timeout = await (
      await chat(
        () =>
          new Promise(resolve => {
            release = resolve;
          }),
        { providerTimeoutMs: 10 },
      )(request())
    ).json();
    assert.equal(timeout.observation.outcome, 'timeout');
    assert.equal(timeout.observation.diagnosticCode, 'TIMEOUT');
    assert.equal(timeout.observation.apiAttemptCount, 1);
    assert.equal(timeout.observation.cost.totalUsd, null);
    release(Response.json(completed()));
  } finally {
    clearTimeout(keep);
  }
});
test('cancelled chat observations settle without publishing the late model output', async () => {
  let release, ready;
  const started = new Promise(resolve => {
      ready = resolve;
    }),
    controller = new AbortController();
  const pending = chat(() => {
    ready();
    return new Promise(resolve => {
      release = resolve;
    });
  })(request(undefined, controller.signal));
  await started;
  controller.abort();
  const body = await (await pending).json();
  assert.equal(body.observation.outcome, 'cancelled');
  assert.equal(body.observation.diagnosticCode, 'CANCELLED');
  assert.equal(body.question, undefined);
  release(Response.json(completed()));
});
test('safe summaries discard arbitrary content, errors, identifiers and forged cost objects', () => {
  const value = measured('rag');
  const poisoned = {
    ...value,
    uid: 'PRIVATE_UID_CANARY',
    model: 'PRIVATE_AUTH_TOKEN_CANARY',
    requestedModel: 'PRIVATE_KEY_CANARY',
    providerErrorCode: 'PRIVATE_ERROR_CANARY',
    requestedAt: 'PRIVATE_DATE_CANARY',
    messages: ['PRIVATE_MESSAGE_CANARY'],
    prompt: 'PRIVATE_PROMPT_CANARY',
    cost: { pricingAsOf: 'PRIVATE_COST_CANARY', totalUsd: 999, apiKey: 'PRIVATE_KEY_CANARY' },
  };
  const result = summarizeApiObservation({
    httpStatus: 200,
    body: {
      observation: poisoned,
      question: 'PRIVATE_RESPONSE_CANARY',
      headers: { Authorization: 'PRIVATE_TOKEN_CANARY' },
    },
  });
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false);
  assert.equal(result.observation.model, null);
  assert.equal(result.observation.cost.totalUsd, null);
  assert.equal(result.observation.costRecalculated, true);
});
test('DOM card display is distinct from server availability and accepts only actual caller measurements', () => {
  const observation = measured('rag');
  observation.rag.cardsDisplayed = true;
  assert.equal(
    summarizeApiObservation({ httpStatus: 200, body: { observation } }).observation.rag
      .cardsDisplayed,
    null,
  );
  assert.equal(
    summarizeApiObservation({ httpStatus: 200, body: { observation }, renderedCardCount: 1 })
      .observation.rag.cardsDisplayed,
    true,
  );
  assert.equal(
    summarizeApiObservation({ httpStatus: 200, body: { observation }, renderedCardCount: 0 })
      .observation.rag.cardsDisplayed,
    false,
  );
  assert.equal(
    sanitizeApiObservation(observation, { renderedCardCount: '1' }).rag.cardsDisplayed,
    null,
  );
});
test('cache no-call summaries do not rebill the prior cached usage even if an input snapshot contains it', () => {
  const observation = {
    ...measured('rag'),
    apiAttemptCount: 0,
    rag: { ...measured('rag').rag, cache: 'hit' },
  };
  const value = summarizeApiObservation({ httpStatus: 200, body: { observation } }).observation;
  assert.equal(value.apiAttemptCount, 0);
  assert.equal(value.usageStatus, 'not-called');
  assert.ok(Object.values(value.usage).every(item => item === null));
  assert.equal(value.rag.fileSearchCalls, 0);
  assert.equal(value.cost.totalUsd, 0);
});
test('aggregate costs include unknown records as unresolved and never count a rejected record as free', () => {
  const records = [
    { httpStatus: 200, body: { observation: measured('chat') } },
    { httpStatus: 200, body: { observation: measured('rag') } },
    { httpStatus: 503, body: { arbitrary: 'PRIVATE_CONTENT' } },
  ];
  const result = summarizeApiObservations(records);
  assert.equal(result.acceptedRecords, 2);
  assert.equal(result.rejectedRecords, 1);
  assert.equal(result.costs.totalUsd, null);
  assert.equal(result.costs.missingRecords, 1);
  assert.ok(result.costs.knownSubtotalUsd > 0);
  assert.equal(result.byFeature.chat.records, 1);
  assert.equal(result.byFeature.rag.records, 1);
});
test('offline CLI failures print a fixed code without echoing a file path or raw exception', () => {
  try {
    execFileSync(
      process.execPath,
      [
        'scripts/summarize-api-observations.mjs',
        '--file',
        'tests/fixtures/PRIVATE_MISSING_PATH.json',
      ],
      { stdio: 'pipe', windowsHide: true },
    );
    assert.fail('Expected missing metadata.');
  } catch (error) {
    assert.equal(error.status, 1);
    assert.equal(error.stdout.toString(), '');
    assert.equal(error.stderr.toString(), '{"error":"INVALID_METADATA_INPUT"}\n');
  }
});

test('stdin diagnostics work entirely in memory and expose no content from an input response', () => {
  const input = [
    {
      httpStatus: 200,
      body: {
        observation: measured(),
        question: 'PRIVATE_RESPONSE_CANARY',
        headers: { Authorization: 'PRIVATE_TOKEN_CANARY' },
      },
    },
  ];
  const output = execFileSync(
    process.execPath,
    ['scripts/summarize-api-observations.mjs', '--stdin'],
    { input: JSON.stringify(input), encoding: 'utf8', windowsHide: true },
  );
  assert.equal(output.includes('PRIVATE'), false);
  const summary = JSON.parse(output);
  assert.equal(summary.acceptedRecords, 1);
  assert.equal(summary.byFeature.chat.apiAttemptCount, 1);
  assert.ok(summary.costs.totalUsd > 0);
});
