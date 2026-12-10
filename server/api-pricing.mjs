/** Published-price estimates only. No provider calls, content, identity or persistence. */
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export const API_PRICING = freeze({
  asOf: '2026-12-04',
  checkedAt: '2026-12-04T14:36:31Z',
  currency: 'USD',
  tier: 'standard',
  models: {
    'gpt-6-luna': {
      inputPerMillion: 0.1,
      cachedInputPerMillion: 0.01,
      cacheWrite30mPerMillion: 0.125,
      cacheWrite12hPerMillion: 0.25,
      outputPerMillion: 0.5,
      longContextThreshold: 272_000,
      longInputMultiplier: 2,
      longOutputMultiplier: 1.5,
    },
  },
  fileSearchPerCall: 2.5 / 1000,
  sources: {
    model: 'https://developers.openai.com/api/docs/models/gpt-6-luna',
    caching: 'https://developers.openai.com/api/docs/guides/prompt-caching',
    fileSearch: 'https://developers.openai.com/api/docs/pricing',
    imageTokens: 'https://developers.openai.com/api/docs/guides/images-vision',
  },
});

const features = new Set(['chat', 'photo-analysis', 'rag', 'worksheet-generation']);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const rate = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const money = value => (Number.isFinite(value) ? Number(value.toFixed(12)) : null);
const sum = values => money(values.reduce((total, value) => total + value, 0));
// Only identifiers explicitly present in the trusted price registry may be echoed.
const modelId = (value, pricing) =>
  typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(value) &&
  !value.startsWith('sk-') &&
  pricing?.models &&
  Object.hasOwn(pricing.models, value)
    ? value
    : null;
const unique = values => [...new Set(values)];
function modelRate(pricing, model) {
  if (!model || !pricing?.models || !Object.hasOwn(pricing.models, model)) return null;
  const value = pricing.models[model];
  return value &&
    [
      'inputPerMillion',
      'cachedInputPerMillion',
      'cacheWrite30mPerMillion',
      'cacheWrite12hPerMillion',
      'outputPerMillion',
    ].every(key => rate(value[key])) &&
    integer(value.longContextThreshold) &&
    rate(value.longInputMultiplier) &&
    rate(value.longOutputMultiplier)
    ? value
    : null;
}
function ratesFor(model, inputTokens, retention, fileSearchPerCall) {
  const contextKnown = integer(inputTokens);
  const isLong = contextKnown && inputTokens > model.longContextThreshold;
  const inputMultiplier = isLong ? model.longInputMultiplier : 1,
    outputMultiplier = isLong ? model.longOutputMultiplier : 1;
  return {
    rates: {
      inputPerMillion: money(model.inputPerMillion * inputMultiplier),
      cachedInputPerMillion: money(model.cachedInputPerMillion * inputMultiplier),
      cacheWriteInputPerMillion:
        retention === '30m'
          ? money(model.cacheWrite30mPerMillion * inputMultiplier)
          : retention === '12h'
            ? money(model.cacheWrite12hPerMillion * inputMultiplier)
            : null,
      cacheWrite30mInputPerMillion: money(model.cacheWrite30mPerMillion * inputMultiplier),
      cacheWrite12hInputPerMillion: money(model.cacheWrite12hPerMillion * inputMultiplier),
      outputPerMillion: money(model.outputPerMillion * outputMultiplier),
      fileSearchPerCall: rate(fileSearchPerCall) ? fileSearchPerCall : null,
    },
    contextKnown,
    context: contextKnown ? (isLong ? 'long' : 'short') : 'unknown',
  };
}
function tokenCost(usage, model, retention, fileSearchPerCall) {
  const missing = [];
  for (const key of [
    'inputTokens',
    'outputTokens',
    'totalTokens',
    'cachedInputTokens',
    'cacheWriteInputTokens',
  ])
    if (!integer(usage?.[key])) missing.push('usage.' + key);
  const input = integer(usage?.inputTokens) ? usage.inputTokens : null,
    output = integer(usage?.outputTokens) ? usage.outputTokens : null;
  const cached = integer(usage?.cachedInputTokens) ? usage.cachedInputTokens : null,
    write = integer(usage?.cacheWriteInputTokens) ? usage.cacheWriteInputTokens : null;
  const write30m = integer(usage?.cacheWrite30mInputTokens) ? usage.cacheWrite30mInputTokens : null,
    write12h = integer(usage?.cacheWrite12hInputTokens) ? usage.cacheWrite12hInputTokens : null;
  const resolved = ratesFor(model, input, retention, fileSearchPerCall);
  let inputUsd = null,
    outputUsd = null;
  const validBreakdown =
    input !== null && cached !== null && write !== null && cached + write <= input;
  if (input !== null && cached !== null && write !== null && !validBreakdown)
    missing.push('usage.inputBreakdown');
  let writeUsd = null;
  if (write === 0) {
    if ((write30m !== null && write30m !== 0) || (write12h !== null && write12h !== 0))
      missing.push('usage.cacheWriteLifetimeConsistency');
    else writeUsd = 0;
  } else if (write !== null) {
    if (write30m === null) missing.push('usage.cacheWrite30mInputTokens');
    if (write12h === null) missing.push('usage.cacheWrite12hInputTokens');
    if (write30m !== null && write12h !== null) {
      if (write30m + write12h !== write) missing.push('usage.cacheWriteLifetimeConsistency');
      else
        writeUsd =
          write30m * resolved.rates.cacheWrite30mInputPerMillion +
          write12h * resolved.rates.cacheWrite12hInputPerMillion;
    }
    // The request-level TTL cannot prove that no breakpoint overrode its lifetime.
    if (writeUsd === null && !['30m', '12h'].includes(retention))
      missing.push('cacheWriteRetention');
  }
  if (validBreakdown && writeUsd !== null) {
    inputUsd = money(
      ((input - cached - write) * resolved.rates.inputPerMillion +
        cached * resolved.rates.cachedInputPerMillion +
        writeUsd) /
        1_000_000,
    );
  }
  if (output !== null && resolved.contextKnown)
    outputUsd = money((output * resolved.rates.outputPerMillion) / 1_000_000);
  if (
    integer(usage?.totalTokens) &&
    input !== null &&
    output !== null &&
    usage.totalTokens !== input + output
  )
    missing.push('usage.totalTokensConsistency');
  return {
    ...resolved,
    inputUsd,
    outputUsd,
    tokenUsd: inputUsd !== null && outputUsd !== null ? sum([inputUsd, outputUsd]) : null,
    missing,
  };
}

export function calculateApiCost(
  observation,
  { pricing = API_PRICING, estimatedUsage = null } = {},
) {
  const missing = [];
  const feature = features.has(observation?.feature) ? observation.feature : null;
  const actual = modelId(observation?.model, pricing),
    requested = modelId(observation?.requestedModel, pricing);
  const actualPresent = observation?.model !== null && observation?.model !== undefined;
  const selected = actualPresent ? actual : requested;
  const modelBasis =
    actualPresent && actual ? 'response' : !actualPresent && requested ? 'requested' : 'unknown';
  const result = {
    currency: 'USD',
    pricingAsOf:
      typeof pricing?.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pricing.asOf)
        ? pricing.asOf
        : null,
    basis: 'unverified',
    model: selected,
    modelBasis,
    rates: null,
    context: 'unknown',
    inputUsd: null,
    outputUsd: null,
    tokenUsd: null,
    fileSearchUsd: null,
    totalUsd: null,
    knownSubtotalUsd: null,
    estimatedTotalUsd: null,
    missingFields: [],
    estimateMissingFields: [],
    pricingBasis: 'published-standard-estimate-not-invoice',
  };
  if (!feature) missing.push('feature');
  if (observation?.provider !== 'openai') missing.push('provider');
  if (!integer(observation?.apiAttemptCount)) missing.push('apiAttemptCount');
  if (feature && observation?.provider === 'openai' && observation.apiAttemptCount === 0) {
    return {
      ...result,
      basis: 'no-call',
      inputUsd: 0,
      outputUsd: 0,
      tokenUsd: 0,
      fileSearchUsd: 0,
      totalUsd: 0,
      knownSubtotalUsd: 0,
      missingFields: [],
    };
  }
  if (missing.length) {
    result.missingFields = missing;
    return result;
  }
  const coverageKnown =
    observation.apiAttemptCount === 1 || observation.usageScope === 'all-attempts';
  if (!coverageKnown) missing.push('usageScope');
  const pricingValid =
    pricing?.currency === 'USD' && pricing?.tier === 'standard' && Boolean(result.pricingAsOf);
  if (!pricingValid) missing.push('pricing');
  const configured = modelRate(pricing, selected);
  if (!selected) missing.push('model');
  else if (!configured) missing.push('modelPricing');
  if (modelBasis !== 'response' && !missing.includes('model')) missing.push('model');
  const toolCalls =
    feature === 'rag' && integer(observation?.rag?.fileSearchCalls)
      ? observation.rag.fileSearchCalls
      : null;
  if (feature === 'rag') {
    if (toolCalls === null) missing.push('rag.fileSearchCalls');
    else if (!rate(pricing?.fileSearchPerCall)) missing.push('pricing.fileSearchPerCall');
    else if (!pricingValid) result.fileSearchUsd = null;
    else result.fileSearchUsd = money(toolCalls * pricing.fileSearchPerCall);
  } else result.fileSearchUsd = 0;
  let measured = null;
  if (configured && pricingValid) {
    measured = tokenCost(
      observation.usage,
      configured,
      observation.cacheWriteRetention,
      pricing.fileSearchPerCall,
    );
    result.rates = measured.rates;
    result.context = measured.context;
    missing.push(...measured.missing);
    if (modelBasis === 'response')
      Object.assign(result, {
        inputUsd: measured.inputUsd,
        outputUsd: measured.outputUsd,
        tokenUsd: measured.tokenUsd,
      });
  }
  const known = [
    result.inputUsd,
    result.outputUsd,
    ...(feature === 'rag' ? [result.fileSearchUsd] : []),
  ].filter(value => value !== null);
  result.knownSubtotalUsd = known.length ? sum(known) : null;
  result.missingFields = unique(missing);
  if (
    modelBasis === 'response' &&
    result.tokenUsd !== null &&
    result.fileSearchUsd !== null &&
    !result.missingFields.length
  ) {
    result.totalUsd = sum([result.tokenUsd, result.fileSearchUsd]);
    result.basis = 'measured';
    return result;
  }
  const estimateSource = estimatedUsage || (modelBasis === 'requested' ? observation.usage : null);
  if (estimateSource && configured && pricingValid) {
    const estimated = tokenCost(
      estimateSource,
      configured,
      observation.cacheWriteRetention,
      pricing.fileSearchPerCall,
    );
    const estimateMissing = [
      ...estimated.missing,
      ...(!coverageKnown ? ['usageScope'] : []),
      ...(feature === 'rag' && result.fileSearchUsd === null ? ['rag.fileSearchCalls'] : []),
    ];
    result.estimateMissingFields = unique(estimateMissing);
    if (!estimateMissing.length && estimated.tokenUsd !== null && result.fileSearchUsd !== null) {
      result.estimatedTotalUsd = sum([estimated.tokenUsd, result.fileSearchUsd]);
      result.basis = 'estimated';
      if (!result.rates) result.rates = estimated.rates;
    }
  } else if (estimatedUsage)
    result.estimateMissingFields = unique([
      ...(configured ? [] : ['modelPricing']),
      ...(!pricingValid ? ['pricing'] : []),
    ]);
  if (!result.rates && pricingValid && rate(pricing?.fileSearchPerCall))
    result.rates = {
      inputPerMillion: null,
      cachedInputPerMillion: null,
      cacheWriteInputPerMillion: null,
      cacheWrite30mInputPerMillion: null,
      cacheWrite12hInputPerMillion: null,
      outputPerMillion: null,
      fileSearchPerCall: pricing.fileSearchPerCall,
    };
  if (result.basis !== 'estimated')
    result.basis = result.knownSubtotalUsd === null ? 'unverified' : 'partial';
  return result;
}

/** Never add an estimate to the measured part of the same record. */
export function aggregateApiCosts(costs) {
  const values = Array.isArray(costs) ? costs : [];
  const safe = values.map(value =>
    value &&
    value.currency === 'USD' &&
    ['no-call', 'measured', 'estimated', 'partial', 'unverified'].includes(value.basis)
      ? value
      : null,
  );
  const known = safe
    .map(value => (rate(value?.knownSubtotalUsd) ? value.knownSubtotalUsd : null))
    .filter(value => value !== null);
  const measured = safe.map(value => (rate(value?.totalUsd) ? value.totalUsd : null));
  const planned = safe.map(value =>
    rate(value?.totalUsd)
      ? value.totalUsd
      : rate(value?.estimatedTotalUsd)
        ? value.estimatedTotalUsd
        : null,
  );
  const estimates = safe
    .filter(value => !rate(value?.totalUsd) && rate(value?.estimatedTotalUsd))
    .map(value => value.estimatedTotalUsd);
  return {
    currency: 'USD',
    recordCount: values.length,
    noCallRecords: safe.filter(value => value?.basis === 'no-call').length,
    measuredRecords: safe.filter(value => value?.basis === 'measured').length,
    estimatedRecords: safe.filter(value => value?.basis === 'estimated').length,
    partialRecords: safe.filter(value => value?.basis === 'partial').length,
    unverifiedRecords: safe.filter(value => !value || value.basis === 'unverified').length,
    knownSubtotalUsd: known.length ? sum(known) : values.length ? null : 0,
    totalUsd: measured.every(value => value !== null) ? sum(measured) : null,
    estimatedSubtotalUsd: estimates.length ? sum(estimates) : null,
    planningTotalUsd: planned.every(value => value !== null) ? sum(planned) : null,
    missingRecords: safe.filter(value => !value || !rate(value.totalUsd)).length,
  };
}
