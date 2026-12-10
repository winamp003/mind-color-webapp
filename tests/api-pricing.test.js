import test from 'node:test';
import assert from 'node:assert/strict';
import { API_PRICING, calculateApiCost, aggregateApiCosts } from '../server/api-pricing.mjs';

const usage = {
  inputTokens: 1000,
  outputTokens: 200,
  totalTokens: 1200,
  cachedInputTokens: 200,
  cacheWriteInputTokens: 100,
  cacheWrite30mInputTokens: 100,
  cacheWrite12hInputTokens: 0,
};
function observation(overrides = {}) {
  return {
    feature: 'chat',
    provider: 'openai',
    requestedModel: 'gpt-6-luna',
    model: 'gpt-6-luna',
    apiAttemptCount: 1,
    usage: { ...usage },
    cacheWriteRetention: '30m',
    rag: null,
    ...overrides,
  };
}
function price(overrides = {}, options) {
  return calculateApiCost(observation(overrides), options);
}
function approximate(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
}

test('published pricing registry is dated, immutable, exact-model and independently configurable', () => {
  assert.equal(API_PRICING.currency, 'USD');
  assert.equal(API_PRICING.models['gpt-6-luna'].inputPerMillion, 0.1);
  assert.equal(API_PRICING.models['gpt-6-luna'].cacheWrite30mPerMillion, 0.125);
  assert.equal(API_PRICING.models['gpt-6-luna'].cacheWrite12hPerMillion, 0.25);
  assert.equal(API_PRICING.fileSearchPerCall, 0.0025);
  assert.match(API_PRICING.checkedAt, /^2026-12-04T/);
  assert.ok(Object.isFrozen(API_PRICING.models['gpt-6-luna']));
  assert.throws(() => {
    API_PRICING.models['gpt-6-luna'].inputPerMillion = 999;
  }, TypeError);
  const revised = structuredClone(API_PRICING);
  revised.asOf = '2026-12-05';
  revised.models['gpt-6-luna'].inputPerMillion = 0.2;
  const result = price({}, { pricing: revised });
  assert.equal(result.pricingAsOf, '2026-12-05');
  approximate(result.totalUsd, 0.0002545);
  assert.equal(API_PRICING.asOf, '2026-12-04');
});

test('measured usage prices ordinary, cached-read and cache-write input as disjoint buckets', () => {
  const result = price();
  assert.equal(result.basis, 'measured');
  assert.equal(result.modelBasis, 'response');
  approximate(result.inputUsd, 0.0000845);
  approximate(result.outputUsd, 0.0001);
  approximate(result.tokenUsd, 0.0001845);
  approximate(result.totalUsd, 0.0001845);
  assert.deepEqual(result.missingFields, []);
  assert.equal(result.estimatedTotalUsd, null);
  assert.equal(result.pricingBasis, 'published-standard-estimate-not-invoice');
});

test('12h cache writes use 2.5x ordinary input without an additive input fee', () => {
  const result = price({
    cacheWriteRetention: '12h',
    usage: { ...usage, cacheWrite30mInputTokens: 0, cacheWrite12hInputTokens: 100 },
  });
  assert.equal(result.basis, 'measured');
  approximate(result.inputUsd, 0.000097);
  approximate(result.totalUsd, 0.000197);
  assert.equal(result.rates.cacheWriteInputPerMillion, 0.25);
});

test('zero writes need no TTL while observed writes with unknown TTL stay partial', () => {
  const none = price({
    cacheWriteRetention: null,
    usage: {
      ...usage,
      cacheWriteInputTokens: 0,
      cacheWrite30mInputTokens: null,
      cacheWrite12hInputTokens: null,
    },
  });
  assert.equal(none.basis, 'measured');
  approximate(none.inputUsd, 0.000082);
  for (const retention of [null, '24h', undefined]) {
    const result = price({
      cacheWriteRetention: retention,
      usage: { ...usage, cacheWrite30mInputTokens: null, cacheWrite12hInputTokens: null },
    });
    assert.equal(result.basis, 'partial');
    assert.equal(result.inputUsd, null);
    assert.equal(result.totalUsd, null);
    assert.equal(result.knownSubtotalUsd, 0.0001);
    assert.ok(result.missingFields.includes('cacheWriteRetention'));
  }
});

test('no API attempt has zero current invocation cost regardless of cached prior usage or missing fields', () => {
  for (const feature of ['chat', 'photo-analysis', 'rag']) {
    const result = price({
      feature,
      apiAttemptCount: 0,
      model: null,
      requestedModel: null,
      usage: null,
      rag: { cache: 'hit', fileSearchCalls: null },
    });
    assert.equal(result.basis, 'no-call');
    assert.equal(result.totalUsd, 0);
    assert.equal(result.knownSubtotalUsd, 0);
    assert.deepEqual(result.missingFields, []);
  }
});

test('missing, fractional, negative and unsafe attempt counts are not treated as no-call', () => {
  for (const count of [null, undefined, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const result = price({ apiAttemptCount: count });
    assert.equal(result.basis, 'unverified');
    assert.equal(result.totalUsd, null);
    assert.ok(result.missingFields.includes('apiAttemptCount'));
  }
  for (const overrides of [{ feature: 'unknown' }, { provider: 'other' }]) {
    const result = price({ ...overrides, apiAttemptCount: 0 });
    assert.equal(result.totalUsd, null);
  }
});

test('unknown actual response models never fall back to a known requested model', () => {
  for (const model of [
    'gpt-6-luna-unknown-snapshot',
    'another-model',
    '',
    42,
    'sk-synthetic-do-not-copy',
  ]) {
    const result = price({ model });
    assert.equal(result.basis, 'unverified');
    assert.equal(result.totalUsd, null);
    assert.equal(result.estimatedTotalUsd, null);
    assert.ok(
      result.missingFields.includes('model') || result.missingFields.includes('modelPricing'),
    );
  }
  assert.equal(price({ requestedModel: 'unknown-requested' }).basis, 'measured');
});

test('requested-only model has an explicit estimate and no measured token cost', () => {
  const result = price({ model: null });
  assert.equal(result.modelBasis, 'requested');
  assert.equal(result.basis, 'estimated');
  assert.equal(result.inputUsd, null);
  assert.equal(result.totalUsd, null);
  approximate(result.estimatedTotalUsd, 0.0001845);
  assert.ok(result.missingFields.includes('model'));
});

test('explicit estimated usage never fills absent measured fields or hides their missing status', () => {
  const result = price({ usage: null }, { estimatedUsage: { ...usage } });
  assert.equal(result.basis, 'estimated');
  assert.equal(result.totalUsd, null);
  assert.equal(result.tokenUsd, null);
  assert.equal(result.knownSubtotalUsd, null);
  approximate(result.estimatedTotalUsd, 0.0001845);
  assert.ok(result.missingFields.includes('usage.inputTokens'));
  const incomplete = price(
    { usage: null },
    { estimatedUsage: { inputTokens: 1000, outputTokens: 200 } },
  );
  assert.equal(incomplete.estimatedTotalUsd, null);
  assert.ok(incomplete.estimateMissingFields.includes('usage.cachedInputTokens'));
});

test('missing provider cache fields are unresolved rather than assumed to be zero', () => {
  for (const key of ['cachedInputTokens', 'cacheWriteInputTokens']) {
    const result = price({ usage: { ...usage, [key]: null } });
    assert.equal(result.inputUsd, null);
    assert.equal(result.totalUsd, null);
    assert.equal(result.outputUsd, 0.0001);
    assert.ok(result.missingFields.includes('usage.' + key));
  }
  const noUsage = price({ usage: null });
  assert.equal(noUsage.basis, 'unverified');
  assert.equal(noUsage.totalUsd, null);
  assert.equal(noUsage.outputUsd, null);
});

test('invalid usage and contradictory totals prevent complete measured totals', () => {
  for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, '1000']) {
    const result = price({ usage: { ...usage, inputTokens: value } });
    assert.equal(result.totalUsd, null);
    assert.ok(result.missingFields.includes('usage.inputTokens'));
  }
  const invalid = price({
    usage: { ...usage, cachedInputTokens: 950, cacheWriteInputTokens: 100 },
  });
  assert.equal(invalid.inputUsd, null);
  assert.ok(invalid.missingFields.includes('usage.inputBreakdown'));
  const mismatch = price({ usage: { ...usage, totalTokens: 10 } });
  assert.equal(mismatch.totalUsd, null);
  assert.ok(mismatch.missingFields.includes('usage.totalTokensConsistency'));
  const absent = price({ usage: { ...usage, totalTokens: null } });
  assert.equal(absent.totalUsd, null);
  assert.ok(absent.missingFields.includes('usage.totalTokens'));
});

test('image analysis uses measured total input tokens once and has no invented per-image multiplier', () => {
  const text = price();
  const image = price({
    feature: 'photo-analysis',
    imageCount: 3,
    imageWidth: 1100,
    imageHeight: 900,
  });
  assert.equal(image.totalUsd, text.totalUsd);
  assert.equal(Object.hasOwn(image, 'imageCount'), false);
  assert.equal(Object.hasOwn(image, 'imageWidth'), false);
});

test('File Search calls are charged separately from model tokens, never from citation counts', () => {
  const result = price({
    feature: 'rag',
    rag: { fileSearchCalls: 1, cache: 'miss', sourceCount: 18 },
  });
  assert.equal(result.basis, 'measured');
  assert.equal(result.fileSearchUsd, 0.0025);
  approximate(result.totalUsd, 0.0026845);
  const two = price({ feature: 'rag', rag: { fileSearchCalls: 2, cache: 'miss', sourceCount: 0 } });
  assert.equal(two.fileSearchUsd, 0.005);
});

test('unobserved File Search calls remain null while independently known tokens survive as partial', () => {
  const result = price({
    feature: 'rag',
    rag: { fileSearchCalls: null, cache: 'miss', sourceCount: 2 },
  });
  assert.equal(result.basis, 'partial');
  assert.equal(result.fileSearchUsd, null);
  assert.equal(result.totalUsd, null);
  approximate(result.knownSubtotalUsd, 0.0001845);
  assert.ok(result.missingFields.includes('rag.fileSearchCalls'));
  const unknownModel = price({
    feature: 'rag',
    model: 'unpriced-model',
    rag: { fileSearchCalls: 1, cache: 'miss' },
  });
  assert.equal(unknownModel.basis, 'partial');
  assert.equal(unknownModel.knownSubtotalUsd, 0.0025);
  assert.equal(unknownModel.rates.fileSearchPerCall, 0.0025);
  assert.equal(unknownModel.totalUsd, null);
});

test('long context prices the full request with documented input/cache and output multipliers', () => {
  const atThreshold = price({ usage: { ...usage, inputTokens: 272000, totalTokens: 272200 } });
  const overThreshold = price({ usage: { ...usage, inputTokens: 272001, totalTokens: 272201 } });
  assert.equal(atThreshold.context, 'short');
  assert.equal(atThreshold.rates.inputPerMillion, 0.1);
  assert.equal(overThreshold.context, 'long');
  assert.equal(overThreshold.rates.inputPerMillion, 0.2);
  assert.equal(overThreshold.rates.cachedInputPerMillion, 0.02);
  assert.equal(overThreshold.rates.cacheWriteInputPerMillion, 0.25);
  assert.equal(overThreshold.rates.outputPerMillion, 0.75);
  approximate(overThreshold.inputUsd, 0.0543692);
  approximate(overThreshold.outputUsd, 0.00015);
});

test('invalid pricing currency, tier, date or rates cannot produce a complete amount', () => {
  for (const change of [{ currency: 'KRW' }, { tier: 'fast' }, { asOf: null }]) {
    const result = price(
      { feature: 'rag', rag: { fileSearchCalls: 1 } },
      { pricing: { ...API_PRICING, ...change } },
    );
    assert.equal(result.totalUsd, null);
    assert.equal(result.fileSearchUsd, null);
    assert.equal(result.knownSubtotalUsd, null);
    assert.ok(result.missingFields.includes('pricing'));
  }
  for (const rate of [-1, NaN, Infinity]) {
    const pricing = structuredClone(API_PRICING);
    pricing.models['gpt-6-luna'].inputPerMillion = rate;
    const result = price({}, { pricing });
    assert.equal(result.totalUsd, null);
    assert.ok(result.missingFields.includes('modelPricing'));
  }
  const missingTool = price(
    { feature: 'rag', rag: { fileSearchCalls: 1 } },
    { pricing: { ...API_PRICING, fileSearchPerCall: null } },
  );
  assert.equal(missingTool.totalUsd, null);
  assert.ok(missingTool.missingFields.includes('pricing.fileSearchPerCall'));
});

test('observed aggregate usage is not multiplied by API attempt count', () => {
  assert.equal(
    price({ apiAttemptCount: 2, usageScope: 'all-attempts' }).totalUsd,
    price().totalUsd,
  );
});

test('aggregate separates complete, partial and estimated amounts without counting a record twice', () => {
  const complete = price(),
    noCall = price({ apiAttemptCount: 0 });
  const estimated = price({ model: null });
  const partial = price({
    cacheWriteRetention: null,
    usage: { ...usage, cacheWrite30mInputTokens: null, cacheWrite12hInputTokens: null },
  });
  const actual = aggregateApiCosts([complete, noCall]);
  assert.equal(actual.measuredRecords, 1);
  assert.equal(actual.noCallRecords, 1);
  approximate(actual.totalUsd, 0.0001845);
  const mixed = aggregateApiCosts([complete, estimated, partial]);
  assert.equal(mixed.totalUsd, null);
  assert.equal(mixed.planningTotalUsd, null);
  approximate(mixed.knownSubtotalUsd, 0.0002845);
  approximate(mixed.estimatedSubtotalUsd, 0.0001845);
  assert.equal(mixed.missingRecords, 2);
  const planned = aggregateApiCosts([complete, estimated]);
  approximate(planned.planningTotalUsd, 0.000369);
  approximate(planned.knownSubtotalUsd, 0.0001845);
  assert.equal(planned.totalUsd, null);
  assert.equal(aggregateApiCosts([]).totalUsd, 0);
  assert.equal(aggregateApiCosts([null, { currency: 'KRW' }]).totalUsd, null);
});

test('reported mixed cache-write lifetimes are priced separately without inferring one TTL', () => {
  const result = price({
    cacheWriteRetention: null,
    usage: { ...usage, cacheWrite30mInputTokens: 60, cacheWrite12hInputTokens: 40 },
  });
  assert.equal(result.basis, 'measured');
  approximate(result.inputUsd, 0.0000895);
  approximate(result.totalUsd, 0.0001895);
  assert.equal(result.rates.cacheWriteInputPerMillion, null);
  assert.equal(result.rates.cacheWrite30mInputPerMillion, 0.125);
  assert.equal(result.rates.cacheWrite12hInputPerMillion, 0.25);
});

test('missing cache-write lifetime detail is not inferred as zero from request-level TTL', () => {
  for (const field of ['cacheWrite30mInputTokens', 'cacheWrite12hInputTokens']) {
    const result = price({ usage: { ...usage, [field]: null } });
    assert.equal(result.totalUsd, null);
    assert.equal(result.inputUsd, null);
    assert.ok(result.missingFields.includes('usage.' + field));
  }
});

test('contradictory lifetime splits block complete input and total costs', () => {
  for (const patch of [
    { cacheWrite30mInputTokens: 100, cacheWrite12hInputTokens: 1 },
    { cacheWriteInputTokens: 0, cacheWrite30mInputTokens: 1, cacheWrite12hInputTokens: 0 },
  ]) {
    const result = price({ usage: { ...usage, ...patch } });
    assert.equal(result.totalUsd, null);
    assert.equal(result.inputUsd, null);
    assert.ok(result.missingFields.includes('usage.cacheWriteLifetimeConsistency'));
  }
});

test('multiple attempts with last-response usage preserve known components but not a complete total', () => {
  for (const usageScope of [undefined, 'last-response', 'unexpected']) {
    const result = price({ apiAttemptCount: 2, usageScope });
    assert.equal(result.basis, 'partial');
    assert.equal(result.totalUsd, null);
    assert.equal(result.knownSubtotalUsd, price().totalUsd);
    assert.ok(result.missingFields.includes('usageScope'));
  }
});

test('requested-model estimates do not conceal unobserved earlier attempts', () => {
  const result = price({ apiAttemptCount: 2, usageScope: 'last-response', model: null });
  assert.equal(result.totalUsd, null);
  assert.equal(result.estimatedTotalUsd, null);
  assert.ok(result.estimateMissingFields.includes('usageScope'));
});

test('pricing is pure and never fetches, copies raw content, logs, or mutates input', () => {
  const marker = 'PRIVATE_SYNTHETIC_CONTENT_DO_NOT_COPY';
  const input = observation({
    uid: marker,
    messages: [marker],
    photo: marker,
    filename: marker,
    token: marker,
    error: marker,
  });
  const before = structuredClone(input),
    previousFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('Pricing must never perform network I/O');
  };
  try {
    const result = calculateApiCost(input);
    const aggregate = aggregateApiCosts([result]);
    assert.ok(!JSON.stringify({ result, aggregate }).includes(marker));
    assert.deepEqual(input, before);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
