import test from 'node:test';
import assert from 'node:assert/strict';
import { createResearchSearchHandler } from '../server/research-search.mjs';
import { RESEARCH_SOURCES } from '../server/research-sources.mjs';
import { researchPaper, researchHit } from './fixtures/research.js';

const env = {
  RESEARCH_API_ENABLED: 'true',
  OPENAI_API_KEY: 'synthetic-observation-key',
  VECTOR_STORE_ID: 'vs_observation_fixture',
  OPENAI_MODEL: 'gpt-6-luna',
};
const usage = {
  input_tokens: 100,
  output_tokens: 20,
  total_tokens: 120,
  input_tokens_details: {
    cached_tokens: 20,
    cache_write_tokens: 10,
    cache_write_tokens_details: { ttl_30m_tokens: 10, ttl_12h_tokens: 0 },
  },
};
const origin = 'https://observation.example.test';
function request({
  token = 'synthetic-student',
  signal,
  body = { topic: 'expression', consent: true },
} = {}) {
  return new Request(origin + '/.netlify/functions/research-search', {
    method: 'POST',
    signal,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  });
}
function providerBody(hits, extra = {}) {
  return {
    id: 'resp-private-fixture',
    status: 'completed',
    model: 'gpt-6-luna',
    usage,
    prompt_cache_options: { ttl: '30m' },
    output: [
      { type: 'file_search_call', id: 'call-private-fixture', status: 'completed', results: hits },
      {
        type: 'message',
        content: [{ type: 'output_text', text: 'private-model-output-not-evidence' }],
      },
    ],
    ...extra,
  };
}
function fixture(options = {}) {
  const papers = options.papers || [researchPaper()],
    calls = [],
    quotas = [];
  let active = papers;
  const handler = createResearchSearchHandler({
    env,
    approvePaper: () => true,
    verifyToken: async token => ({ uid: token, role: token === 'teacher' ? 'teacher' : 'student' }),
    consumeQuota: async (...args) => quotas.push(args),
    catalog: { listActive: async () => structuredClone(active) },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return Response.json(providerBody(papers.map(paper => researchHit(paper))));
    },
    ...options,
  });
  return {
    handler,
    calls,
    quotas,
    papers,
    setActive: value => {
      active = value;
    },
  };
}
async function send(f, options) {
  const response = await f.handler(request(options)),
    body = await response.json();
  return { status: response.status, body, observation: body.observation };
}

test('RAG observations distinguish actual HTTP/model/usage from raw hits and returned approved cards', async () => {
  const f = fixture({ papers: Array.from({ length: 4 }, (_, index) => researchPaper(index + 1)) }),
    result = await send(f),
    value = result.observation;
  assert.equal(result.status, 200);
  assert.equal(result.body.api, undefined);
  assert.equal(value.feature, 'rag');
  assert.equal(value.functionHttpStatus, 200);
  assert.equal(value.openaiHttpStatus, 200);
  assert.equal(value.requestedModel, 'gpt-6-luna');
  assert.equal(value.model, 'gpt-6-luna');
  assert.equal(value.apiAttemptCount, 1);
  assert.equal(value.usageStatus, 'reported');
  assert.deepEqual(value.usage, {
    inputTokens: 100,
    outputTokens: 20,
    totalTokens: 120,
    cachedInputTokens: 20,
    cacheWriteInputTokens: 10,
    cacheWrite30mInputTokens: 10,
    cacheWrite12hInputTokens: 0,
  });
  assert.equal(value.cacheWriteRetention, '30m');
  assert.equal(value.outcome, 'success');
  assert.deepEqual(value.rag, {
    fileSearchCalls: 1,
    rawResultCount: 4,
    returnedCards: 3,
    approvalVerification: 'passed',
    cardsAvailable: true,
    cardsDisplayed: null,
    cache: 'miss',
  });
  assert.equal(result.body.sources.length, 3);
  assert.equal(f.calls.length, 1);
  assert.doesNotMatch(
    JSON.stringify(value),
    /resp-private|call-private|file-fixture|vs_observation|private-model-output|가상 자료|가상 저자|synthetic-student/,
  );
});
test('a verified cache hit produces a new zero-call observation without reusing prior tokens or costs', async () => {
  const f = fixture(),
    first = await send(f),
    second = await send(f, { token: 'another-student' }),
    value = second.observation;
  assert.equal(second.body.status, 'ok');
  assert.equal(value.rag.cache, 'hit');
  assert.equal(value.apiAttemptCount, 0);
  assert.equal(value.openaiHttpStatus, null);
  assert.equal(value.model, null);
  assert.equal(value.usageStatus, 'not-called');
  assert.equal(value.rag.fileSearchCalls, 0);
  assert.equal(value.rag.rawResultCount, 0);
  assert.equal(value.rag.returnedCards, 1);
  assert.equal(value.rag.cardsDisplayed, null);
  assert.equal(
    Object.values(value.usage).every(item => item === null),
    true,
  );
  assert.equal(value.cost.basis, 'no-call');
  assert.equal(value.cost.totalUsd, 0);
  assert.equal(f.calls.length, 1);
  assert.equal(f.quotas.length, 1);
  assert.equal(first.observation.apiAttemptCount, 1);
  assert.equal(first.observation.usage.totalTokens, 120);
  assert.equal((await send(f, { token: 'teacher' })).status, 403);
  assert.equal(f.calls.length, 1);
});
test('missing and partial provider usage remain unmeasured rather than becoming zero', async () => {
  for (const providerUsage of [
    undefined,
    { input_tokens: 17 },
    { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  ]) {
    const f = fixture({
        fetchImpl: async () =>
          Response.json(
            providerBody([researchHit(researchPaper())], {
              model: undefined,
              usage: providerUsage,
            }),
          ),
      }),
      result = await send(f),
      value = result.observation;
    assert.equal(value.apiAttemptCount, 1);
    assert.equal(value.model, null);
    assert.equal(value.rag.fileSearchCalls, 1);
    if (providerUsage === undefined) {
      assert.equal(value.usageStatus, 'unavailable');
      assert.equal(
        Object.values(value.usage).every(item => item === null),
        true,
      );
    } else if (providerUsage.input_tokens === 17) {
      assert.equal(value.usageStatus, 'partial');
      assert.equal(value.usage.inputTokens, 17);
      assert.equal(value.usage.outputTokens, null);
    } else {
      assert.equal(value.usageStatus, 'reported');
      assert.equal(value.usage.inputTokens, 0);
      assert.equal(value.usage.outputTokens, 0);
    }
    assert.equal(value.cost.totalUsd, null);
  }
});
test('no approved catalog entry returns no evidence without claiming any provider or File Search execution', async () => {
  const f = fixture();
  f.setActive([]);
  const result = await send(f),
    value = result.observation;
  assert.equal(result.body.status, 'no-evidence');
  assert.equal(value.apiAttemptCount, 0);
  assert.equal(value.usageStatus, 'not-called');
  assert.equal(value.openaiHttpStatus, null);
  assert.equal(value.rag.fileSearchCalls, 0);
  assert.equal(value.rag.rawResultCount, null);
  assert.equal(value.rag.approvalVerification, 'no-evidence');
  assert.equal(value.rag.cache, 'not-applicable');
  assert.equal(value.diagnosticCode, 'NO_EVIDENCE');
  assert.equal(value.outcome, 'no-evidence');
  assert.equal(f.quotas.length, 0);
  assert.equal(f.calls.length, 0);
});
test('an empty real tool result and failed excerpt verification have separate observation outcomes', async () => {
  const empty = fixture({ fetchImpl: async () => Response.json(providerBody([])) }),
    none = await send(empty);
  assert.equal(none.body.status, 'no-evidence');
  assert.equal(none.observation.rag.rawResultCount, 0);
  assert.equal(none.observation.rag.fileSearchCalls, 1);
  assert.equal(none.observation.rag.approvalVerification, 'no-evidence');
  assert.equal(none.observation.outcome, 'no-evidence');
  assert.equal(none.observation.diagnosticCode, 'NO_EVIDENCE');
  const wrong = fixture({
      fetchImpl: async () =>
        Response.json(
          providerBody([researchHit(researchPaper(), { text: 'unrelated-private-hit-content' })]),
        ),
    }),
    failed = await send(wrong);
  assert.equal(failed.status, 200);
  assert.equal(failed.body.status, 'no-evidence');
  assert.equal(failed.observation.rag.rawResultCount, 1);
  assert.equal(failed.observation.rag.returnedCards, 0);
  assert.equal(failed.observation.rag.approvalVerification, 'failed');
  assert.equal(failed.observation.outcome, 'failure');
  assert.equal(failed.observation.diagnosticCode, 'EVIDENCE_VERIFICATION_FAILED');
  assert.equal(failed.observation.rag.cardsAvailable, false);
  assert.doesNotMatch(JSON.stringify(failed.observation), /unrelated-private/);
});
test('partly supported approved claims remain review-needed and are counted separately from absent evidence', async () => {
  const source = RESEARCH_SOURCES.find(item => item.id === 'emotion-naming'),
    paper = {
      ...source.paper,
      id: source.id,
      edition: source.edition,
      sourceVersion: 'observation-fixture',
      sha256: 'b'.repeat(64),
      version: 1,
      sourceKey: 'observation-approved',
      fileId: 'file-observation-approved',
    };
  const f = fixture({
      papers: [paper],
      fetchImpl: async () => Response.json(providerBody([researchHit(paper)])),
    }),
    result = await send(f);
  assert.equal(result.body.status, 'ok');
  assert.equal(result.body.verification, 'review-needed');
  assert.equal(result.observation.rag.approvalVerification, 'partial');
  assert.equal(result.observation.rag.returnedCards, 1);
  assert.equal(result.observation.rag.cardsAvailable, true);
  assert.equal(result.observation.rag.cardsDisplayed, null);
  const cached = await send(f);
  assert.equal(cached.observation.rag.approvalVerification, 'partial');
  assert.equal(cached.observation.apiAttemptCount, 0);
});
test('missing tool metadata stays null while multiple observed tool calls retain their actual count', async () => {
  for (const [output, count, rawCount] of [
    [[{ type: 'message', content: [] }], null, null],
    [[{ type: 'file_search_call', status: 'completed' }], 1, null],
    [
      [
        { type: 'file_search_call', status: 'completed', results: [] },
        { type: 'file_search_call', status: 'completed', results: [] },
      ],
      2,
      0,
    ],
  ]) {
    const f = fixture({ fetchImpl: async () => Response.json(providerBody([], { output })) }),
      result = await send(f);
    assert.equal(result.status, 502);
    assert.equal(result.observation.openaiHttpStatus, 200);
    assert.equal(result.observation.functionHttpStatus, 502);
    assert.equal(result.observation.rag.fileSearchCalls, count);
    assert.equal(result.observation.rag.rawResultCount, rawCount);
    assert.equal(result.observation.rag.returnedCards, 0);
    assert.equal(result.observation.diagnosticCode, 'INVALID_AI_OUTPUT');
  }
});
test('provider authentication, permission, credit and rate limits retain their upstream status and no-retry classification', async () => {
  for (const [status, code, diagnostic] of [
    [401, 'invalid_api_key', 'API_KEY_AUTHENTICATION'],
    [403, 'permission_denied', 'RESOURCE_PERMISSION'],
    [404, 'model_not_found', 'RESOURCE_PERMISSION'],
    [429, 'insufficient_quota', 'CREDIT_OR_ACCOUNT_LIMIT'],
    [429, 'rate_limit_exceeded', 'RATE_LIMIT'],
  ]) {
    let attempts = 0;
    const f = fixture({
        fetchImpl: async () => {
          attempts++;
          return Response.json(
            { error: { code, message: 'private-provider-error-text', param: 'private-parameter' } },
            { status },
          );
        },
      }),
      result = await send(f),
      value = result.observation;
    assert.equal(result.status, status === 429 ? 429 : 502);
    assert.equal(value.functionHttpStatus, result.status);
    assert.equal(value.openaiHttpStatus, status);
    assert.equal(value.providerErrorCode, code);
    assert.equal(value.diagnosticCode, diagnostic);
    assert.equal(value.apiAttemptCount, 1);
    assert.equal(attempts, 1);
    assert.equal(value.usageStatus, 'unavailable');
    assert.equal(value.rag.fileSearchCalls, null);
    assert.equal(value.rag.cardsDisplayed, null);
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /private-provider-error-text|private-parameter/,
    );
  }
});
test('a transport failure is measured as one attempt without inventing an HTTP response or tool count', async () => {
  let attempts = 0;
  const f = fixture({
      fetchImpl: async () => {
        attempts++;
        throw TypeError('private-network-detail');
      },
    }),
    result = await send(f),
    value = result.observation;
  assert.equal(result.status, 502);
  assert.equal(value.apiAttemptCount, 1);
  assert.equal(value.openaiHttpStatus, null);
  assert.equal(value.rag.fileSearchCalls, null);
  assert.equal(value.diagnosticCode, 'NETWORK_FAILURE');
  assert.equal(value.outcome, 'failure');
  assert.equal(attempts, 1);
  assert.doesNotMatch(JSON.stringify(result.body), /private-network-detail/);
});
test('a provider deadline records timeout even when the injected transport ignores abort', async () => {
  let release,
    attempts = 0;
  const keeper = setTimeout(() => release?.(Response.json(providerBody([]))), 1000);
  const f = fixture({
    providerTimeoutMs: 10,
    fetchImpl: async () => {
      attempts++;
      return await new Promise(resolve => {
        release = resolve;
      });
    },
  });
  try {
    const result = await send(f);
    assert.equal(result.status, 502);
    assert.equal(result.observation.apiAttemptCount, 1);
    assert.equal(result.observation.outcome, 'timeout');
    assert.equal(result.observation.diagnosticCode, 'TIMEOUT');
    assert.equal(result.observation.openaiHttpStatus, null);
    assert.equal(result.observation.rag.fileSearchCalls, null);
    assert.equal(attempts, 1);
    release(Response.json(providerBody([])));
  } finally {
    clearTimeout(keeper);
  }
});
test('pre-cancellation consumes no quota and a later cancelled result cannot populate the verified cache', async () => {
  const pre = fixture(),
    already = new AbortController();
  already.abort();
  const blocked = await send(pre, { signal: already.signal });
  assert.equal(blocked.observation.apiAttemptCount, 0);
  assert.equal(blocked.observation.outcome, 'cancelled');
  assert.equal(pre.quotas.length, 0);
  assert.equal(pre.calls.length, 0);
  let release,
    startedResolve,
    attempts = 0;
  const started = new Promise(resolve => {
      startedResolve = resolve;
    }),
    controller = new AbortController();
  const f = fixture({
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) {
        startedResolve();
        return await new Promise(resolve => {
          release = resolve;
        });
      }
      return Response.json(providerBody([researchHit(researchPaper())]));
    },
  });
  const pending = send(f, { signal: controller.signal });
  await started;
  controller.abort();
  const result = await pending;
  assert.equal(result.observation.outcome, 'cancelled');
  assert.equal(result.observation.diagnosticCode, 'CANCELLED');
  assert.equal(result.observation.rag.returnedCards, 0);
  const snapshot = JSON.stringify(result.observation);
  release(Response.json(providerBody([researchHit(researchPaper())])));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.stringify(result.observation), snapshot);
  const current = await send(f);
  assert.equal(current.observation.apiAttemptCount, 1);
  assert.equal(current.observation.rag.cache, 'miss');
  assert.equal(attempts, 2);
});
test('cancellation while rechecking live approvals discards cards and keeps cache publication closed', async () => {
  const controller = new AbortController();
  let reads = 0,
    attempts = 0;
  const f = fixture({
    catalog: {
      listActive: async () => {
        if (++reads === 2) controller.abort();
        return [researchPaper()];
      },
    },
    fetchImpl: async () => {
      attempts++;
      return Response.json(providerBody([researchHit(researchPaper())]));
    },
  });
  const result = await send(f, { signal: controller.signal });
  assert.equal(result.observation.openaiHttpStatus, 200);
  assert.equal(result.observation.outcome, 'cancelled');
  assert.equal(result.observation.rag.returnedCards, 0);
  assert.equal(result.body.sources, undefined);
  assert.equal((await send(f)).observation.rag.cache, 'miss');
  assert.equal(attempts, 2);
});
test('authorization, consent, configuration and local quota failures do not become provider HTTP errors', async () => {
  const f = fixture();
  for (const [options, status, code] of [
    [{ token: null }, 401, 'AUTH_REQUIRED'],
    [{ token: 'teacher' }, 403, 'FORBIDDEN'],
    [{ body: { topic: 'expression', consent: false } }, 400, 'CONSENT_REQUIRED'],
  ]) {
    const result = await send(f, options);
    assert.equal(result.status, status);
    assert.equal(result.observation.apiAttemptCount, 0);
    assert.equal(result.observation.openaiHttpStatus, null);
    assert.equal(result.observation.appErrorCode, code);
    assert.equal(result.observation.cost.basis, 'no-call');
  }
  const disabled = await send(fixture({ env: { ...env, RESEARCH_API_ENABLED: 'false' } }));
  assert.equal(disabled.observation.diagnosticCode, 'NOT_CONFIGURED');
  assert.equal(disabled.observation.apiAttemptCount, 0);
  const limited = await send(
    fixture({
      consumeQuota: async () => {
        throw Object.assign(Error('private-quota-text'), { status: 429, code: 'QUOTA_EXCEEDED' });
      },
    }),
  );
  assert.equal(limited.observation.apiAttemptCount, 0);
  assert.equal(limited.observation.openaiHttpStatus, null);
  assert.equal(limited.observation.usageStatus, 'not-called');
});
test('malformed successful JSON is a provider-output failure rather than fabricated HTTP 502 upstream', async () => {
  const f = fixture({
      fetchImpl: async () =>
        new Response('private-malformed-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    }),
    result = await send(f);
  assert.equal(result.status, 502);
  assert.equal(result.observation.openaiHttpStatus, 200);
  assert.equal(result.observation.functionHttpStatus, 502);
  assert.equal(result.observation.diagnosticCode, 'INVALID_AI_OUTPUT');
  assert.equal(result.observation.rag.fileSearchCalls, null);
  assert.doesNotMatch(JSON.stringify(result.body), /private-malformed-json/);
});
test('SDK diagnostics remain silent and observations exclude document text, filenames, tokens and identifiers', async () => {
  const saved = Object.fromEntries(
      ['log', 'warn', 'error', 'info', 'debug'].map(key => [key, console[key]]),
    ),
    logged = [];
  let result;
  try {
    for (const key of Object.keys(saved)) console[key] = () => logged.push(key);
    result = await send(
      fixture({
        fetchImpl: async () =>
          Response.json(
            providerBody([
              {
                file_id: 'file-private-hit',
                filename: 'private-file-name.pdf',
                text: 'private-hit-source-text',
              },
            ]),
          ),
      }),
    );
  } finally {
    for (const [key, value] of Object.entries(saved)) console[key] = value;
  }
  assert.deepEqual(logged, []);
  assert.doesNotMatch(
    JSON.stringify(result.observation),
    /private-hit|private-file|private-model|synthetic-observation-key|synthetic-student|vs_observation/,
  );
  assert.equal(result.observation.rag.returnedCards, 0);
});
