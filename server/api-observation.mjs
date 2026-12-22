import { calculateApiCost } from './api-pricing.mjs';

export const PROVIDER_ERROR_CODES = new Set([
  'invalid_api_key',
  'model_not_found',
  'insufficient_quota',
  'rate_limit_exceeded',
  'credit_balance_exhausted',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
  'slow_down',
  'unsupported_parameter',
  'unsupported_value',
  'invalid_request_error',
  'context_length_exceeded',
  'permission_denied',
  'model_not_available',
  'billing_hard_limit_reached',
  'organization_deactivated',
  'account_deactivated',
  'unclassified_provider_error',
]);
export const ACCOUNT_LIMIT_CODES = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'billing_hard_limit_reached',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
]);
const FEATURES = new Set(['chat', 'photo-analysis', 'rag', 'worksheet-generation']);
const OUTCOMES = new Set(['success', 'failure', 'cancelled', 'timeout', 'no-evidence']);
const DIAGNOSTICS = new Set([
  'API_KEY_AUTHENTICATION',
  'RESOURCE_PERMISSION',
  'CREDIT_OR_ACCOUNT_LIMIT',
  'RATE_LIMIT',
  'NOT_CONFIGURED',
  'TIMEOUT',
  'CANCELLED',
  'NETWORK_FAILURE',
  'INVALID_AI_OUTPUT',
  'EVIDENCE_VERIFICATION_FAILED',
  'NO_EVIDENCE',
  'AUTH_REQUIRED',
  'FORBIDDEN',
  'LOCAL_QUOTA',
  'INVALID_REQUEST',
  'SERVER_UNAVAILABLE',
  'UNKNOWN_PROVIDER_ERROR',
]);
const APP_CODES = new Set([
  'AUTH_REQUIRED',
  'FORBIDDEN',
  'INVALID_REQUEST',
  'INVALID_IMAGE',
  'INVALID_SESSION',
  'RESEARCH_REFERENCE_EXPIRED',
  'CONSENT_REQUIRED',
  'NOT_CONFIGURED',
  'SESSION_LIMIT',
  'REQUEST_TOO_LARGE',
  'QUOTA_EXCEEDED',
  'AI_RATE_LIMIT',
  'AI_ACCOUNT_LIMIT',
  'AI_TIMEOUT',
  'INVALID_AI_OUTPUT',
  'AI_UNAVAILABLE',
  'SERVER_UNAVAILABLE',
  'RESEARCH_UNAVAILABLE',
]);
export const safeModel = value =>
  typeof value === 'string' &&
  value.length <= 100 &&
  /^(?:gpt-\d+(?:\.\d+)?|chatgpt-\d+(?:\.\d+)?|o[1-9]\d*)(?:-[a-z0-9]+)*$/.test(value) &&
  !/sk-|token|secret|bearer|private|password|credential/i.test(value)
    ? value
    : null;
export const safeTokenCount = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const http = value => (Number.isSafeInteger(value) && value >= 100 && value <= 599 ? value : null);
const emptyUsage = () => ({
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  cachedInputTokens: null,
  cacheWriteInputTokens: null,
  cacheWrite30mInputTokens: null,
  cacheWrite12hInputTokens: null,
});

export function readProviderUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyUsage();
  const inputTokens = safeTokenCount(value.input_tokens ?? value.inputTokens),
    outputTokens = safeTokenCount(value.output_tokens ?? value.outputTokens),
    totalTokens = safeTokenCount(value.total_tokens ?? value.totalTokens);
  let cachedInputTokens = safeTokenCount(
      value.input_tokens_details?.cached_tokens ?? value.cachedInputTokens,
    ),
    cacheWriteInputTokens = safeTokenCount(
      value.input_tokens_details?.cache_write_tokens ?? value.cacheWriteInputTokens,
    );
  if (
    inputTokens !== null &&
    ((cachedInputTokens !== null && cachedInputTokens > inputTokens) ||
      (cacheWriteInputTokens !== null && cacheWriteInputTokens > inputTokens) ||
      (cachedInputTokens !== null &&
        cacheWriteInputTokens !== null &&
        cachedInputTokens + cacheWriteInputTokens > inputTokens))
  ) {
    cachedInputTokens = null;
    cacheWriteInputTokens = null;
  }
  const cacheWrite30mInputTokens = safeTokenCount(
      value.input_tokens_details?.cache_write_tokens_details?.ttl_30m_tokens ??
        value.cacheWrite30mInputTokens,
    ),
    cacheWrite12hInputTokens = safeTokenCount(
      value.input_tokens_details?.cache_write_tokens_details?.ttl_12h_tokens ??
        value.cacheWrite12hInputTokens,
    );
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    cacheWrite30mInputTokens,
    cacheWrite12hInputTokens,
  };
}

// Legacy chat API metadata stays byte-compatible; all extended observations use
// the same model/count/error allowlists rather than accepting arbitrary objects.
export function safeApiMetadata(value = {}) {
  return {
    provider: 'openai',
    requestedModel: safeModel(value.requestedModel),
    model: safeModel(value.model),
    httpStatus: http(value.httpStatus),
    errorCode: PROVIDER_ERROR_CODES.has(value.errorCode) ? value.errorCode : null,
    usage: {
      inputTokens: safeTokenCount(value.usage?.inputTokens),
      outputTokens: safeTokenCount(value.usage?.outputTokens),
      totalTokens: safeTokenCount(value.usage?.totalTokens),
    },
  };
}

function classifyProvider(status, code) {
  if (code === 'invalid_api_key' || status === 401) return 'API_KEY_AUTHENTICATION';
  if (ACCOUNT_LIMIT_CODES.has(code)) return 'CREDIT_OR_ACCOUNT_LIMIT';
  if (
    status === 403 ||
    status === 404 ||
    ['model_not_found', 'model_not_available', 'permission_denied'].includes(code)
  )
    return 'RESOURCE_PERMISSION';
  if (status === 429 || ['rate_limit_exceeded', 'slow_down'].includes(code)) return 'RATE_LIMIT';
  return 'UNKNOWN_PROVIDER_ERROR';
}
function fromApp(code) {
  return (
    {
      NOT_CONFIGURED: 'NOT_CONFIGURED',
      AI_TIMEOUT: 'TIMEOUT',
      INVALID_AI_OUTPUT: 'INVALID_AI_OUTPUT',
      AUTH_REQUIRED: 'AUTH_REQUIRED',
      FORBIDDEN: 'FORBIDDEN',
      QUOTA_EXCEEDED: 'LOCAL_QUOTA',
      AI_RATE_LIMIT: 'RATE_LIMIT',
      AI_ACCOUNT_LIMIT: 'CREDIT_OR_ACCOUNT_LIMIT',
      INVALID_IMAGE: 'INVALID_REQUEST',
      INVALID_REQUEST: 'INVALID_REQUEST',
      INVALID_SESSION: 'INVALID_REQUEST',
      RESEARCH_REFERENCE_EXPIRED: 'INVALID_REQUEST',
      CONSENT_REQUIRED: 'INVALID_REQUEST',
      REQUEST_TOO_LARGE: 'INVALID_REQUEST',
      SESSION_LIMIT: 'INVALID_REQUEST',
      SERVER_UNAVAILABLE: 'SERVER_UNAVAILABLE',
    }[code] ?? null
  );
}

export function createApiObservation(
  feature,
  { requestedModel = null, now = Date.now, clock = () => performance.now() } = {},
) {
  if (!FEATURES.has(feature)) throw Error('Unknown API observation feature.');
  const start = now(),
    tick = clock();
  let snapshot = null;
  const state = {
    schemaVersion: 1,
    feature,
    provider: 'openai',
    requestedModel: safeModel(requestedModel),
    model: null,
    requestedAt: Number.isFinite(start) ? new Date(start).toISOString() : null,
    durationMs: 0,
    functionHttpStatus: null,
    openaiHttpStatus: null,
    providerErrorCode: null,
    appErrorCode: null,
    diagnosticCode: null,
    outcome: null,
    apiAttemptCount: 0,
    usage: emptyUsage(),
    usageStatus: 'not-called',
    usageScope: 'last-response',
    cacheWriteRetention: null,
    rag:
      feature === 'rag'
        ? {
            fileSearchCalls: 0,
            rawResultCount: null,
            returnedCards: 0,
            approvalVerification: 'not-checked',
            cardsAvailable: false,
            cardsDisplayed: null,
            cache: 'not-applicable',
          }
        : null,
  };
  const mutable = () => !snapshot;
  return {
    startAttempt() {
      if (!mutable()) return;
      state.apiAttemptCount++;
      state.usageStatus = 'unavailable';
      if (state.rag) state.rag.fileSearchCalls = null;
    },
    recordHttp(status) {
      if (mutable()) state.openaiHttpStatus = http(status);
    },
    recordResult(result) {
      if (!mutable() || !result || typeof result !== 'object') return;
      state.model = safeModel(result.model);
      state.usage = readProviderUsage(result.usage);
      state.cacheWriteRetention = ['30m', '12h'].includes(result.prompt_cache_options?.ttl)
        ? result.prompt_cache_options.ttl
        : null;
    },
    recordApiMetadata(value) {
      if (!mutable()) return;
      const safe = safeApiMetadata(value);
      state.requestedModel = safe.requestedModel;
      state.model = safe.model;
      state.openaiHttpStatus = safe.httpStatus;
      state.providerErrorCode = safe.errorCode;
      state.usage = { ...state.usage, ...safe.usage };
      if (safe.errorCode) state.diagnosticCode = classifyProvider(safe.httpStatus, safe.errorCode);
    },
    recordFailure(error) {
      if (!mutable()) return;
      const status = http(error?.status ?? error?.statusCode),
        raw = error?.code ?? error?.error?.code ?? error?.error?.type;
      if (status !== null) state.openaiHttpStatus = status;
      if (status !== null) {
        state.providerErrorCode = PROVIDER_ERROR_CODES.has(raw)
          ? raw
          : 'unclassified_provider_error';
        state.diagnosticCode = classifyProvider(status, state.providerErrorCode);
      } else if (error?.name === 'TimeoutError' || error?.name === 'APIConnectionTimeoutError') {
        state.outcome = 'timeout';
        state.diagnosticCode = 'TIMEOUT';
      } else if (error?.name === 'AbortError' || error?.name === 'APIUserAbortError') {
        state.outcome = 'cancelled';
        state.diagnosticCode = 'CANCELLED';
      } else if (state.apiAttemptCount > 0) {
        state.diagnosticCode ??= 'NETWORK_FAILURE';
      }
    },
    setOutcome(value) {
      if (mutable() && OUTCOMES.has(value)) state.outcome = value;
    },
    setDiagnostic(value) {
      if (mutable() && DIAGNOSTICS.has(value)) state.diagnosticCode = value;
    },
    setRag(value) {
      if (!mutable() || !state.rag || !value || typeof value !== 'object') return;
      for (const key of ['fileSearchCalls', 'rawResultCount', 'returnedCards'])
        if (Object.hasOwn(value, key)) state.rag[key] = safeTokenCount(value[key]);
      if (
        ['not-checked', 'passed', 'failed', 'partial', 'no-evidence'].includes(
          value.approvalVerification,
        )
      )
        state.rag.approvalVerification = value.approvalVerification;
      if (typeof value.cardsAvailable === 'boolean')
        state.rag.cardsAvailable = value.cardsAvailable;
      if (['hit', 'miss', 'not-applicable'].includes(value.cache)) state.rag.cache = value.cache;
    },
    finish(status, { appErrorCode = null, outcome = null, diagnosticCode = null } = {}) {
      if (snapshot) return structuredClone(snapshot);
      state.functionHttpStatus = http(status);
      state.appErrorCode = APP_CODES.has(appErrorCode) ? appErrorCode : null;
      if (OUTCOMES.has(outcome)) state.outcome = outcome;
      if (DIAGNOSTICS.has(diagnosticCode)) state.diagnosticCode = diagnosticCode;
      state.diagnosticCode ??= fromApp(state.appErrorCode);
      state.outcome ??=
        state.diagnosticCode === 'TIMEOUT'
          ? 'timeout'
          : state.diagnosticCode === 'CANCELLED'
            ? 'cancelled'
            : status >= 200 && status < 300
              ? 'success'
              : 'failure';
      const elapsed = clock() - tick;
      state.durationMs =
        Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed * 1000) / 1000 : null;
      if (state.apiAttemptCount === 0) state.usageStatus = 'not-called';
      else {
        const fields = ['inputTokens', 'outputTokens', 'totalTokens'];
        state.usageStatus = fields.every(key => state.usage[key] !== null)
          ? 'reported'
          : fields.some(key => state.usage[key] !== null)
            ? 'partial'
            : 'unavailable';
      }
      const value = structuredClone(state);
      snapshot = { ...value, cost: calculateApiCost(value) };
      return structuredClone(snapshot);
    },
  };
}

// Reconstruct only safe scalar fields from a response or diagnostic file. Never
// forward raw cost objects, student content or a server's guess of DOM state.
export function sanitizeApiObservation(value, { httpStatus, renderedCardCount = null } = {}) {
  if (
    !value ||
    value.schemaVersion !== 1 ||
    !FEATURES.has(value.feature) ||
    value.provider !== 'openai'
  )
    return null;
  const count = safeTokenCount(value.apiAttemptCount);
  const usage = count === 0 ? emptyUsage() : readProviderUsage(value.usage);
  const usageStatus =
    count === 0
      ? 'not-called'
      : ['inputTokens', 'outputTokens', 'totalTokens'].every(key => usage[key] !== null)
        ? 'reported'
        : ['inputTokens', 'outputTokens', 'totalTokens'].some(key => usage[key] !== null)
          ? 'partial'
          : 'unavailable';
  const safe = {
    schemaVersion: 1,
    feature: value.feature,
    provider: 'openai',
    requestedModel: safeModel(value.requestedModel),
    model: safeModel(value.model),
    requestedAt:
      typeof value.requestedAt === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.requestedAt) &&
      Number.isFinite(Date.parse(value.requestedAt))
        ? value.requestedAt
        : null,
    durationMs:
      typeof value.durationMs === 'number' &&
      Number.isFinite(value.durationMs) &&
      value.durationMs >= 0
        ? value.durationMs
        : null,
    functionHttpStatus: http(httpStatus) ?? http(value.functionHttpStatus),
    openaiHttpStatus: http(value.openaiHttpStatus),
    providerErrorCode: PROVIDER_ERROR_CODES.has(value.providerErrorCode)
      ? value.providerErrorCode
      : null,
    appErrorCode: APP_CODES.has(value.appErrorCode) ? value.appErrorCode : null,
    diagnosticCode: DIAGNOSTICS.has(value.diagnosticCode) ? value.diagnosticCode : null,
    outcome: OUTCOMES.has(value.outcome) ? value.outcome : null,
    apiAttemptCount: count,
    usage,
    usageStatus,
    usageScope: ['last-response', 'all-attempts'].includes(value.usageScope)
      ? value.usageScope
      : 'last-response',
    cacheWriteRetention: ['30m', '12h'].includes(value.cacheWriteRetention)
      ? value.cacheWriteRetention
      : null,
    rag: null,
  };
  if (value.feature === 'rag') {
    const rag = value.rag || {};
    safe.rag = {
      fileSearchCalls: count === 0 ? 0 : safeTokenCount(rag.fileSearchCalls),
      rawResultCount: safeTokenCount(rag.rawResultCount),
      returnedCards: safeTokenCount(rag.returnedCards),
      approvalVerification: ['not-checked', 'passed', 'failed', 'partial', 'no-evidence'].includes(
        rag.approvalVerification,
      )
        ? rag.approvalVerification
        : 'not-checked',
      cardsAvailable: typeof rag.cardsAvailable === 'boolean' ? rag.cardsAvailable : null,
      cardsDisplayed:
        safeTokenCount(renderedCardCount) !== null && renderedCardCount <= 3
          ? renderedCardCount > 0
          : null,
      cache: ['hit', 'miss', 'not-applicable'].includes(rag.cache) ? rag.cache : 'not-applicable',
    };
  }
  return {
    ...safe,
    cost: calculateApiCost(safe),
    costRecalculated: true,
    sourcePricingAsOf:
      typeof value.cost?.pricingAsOf === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.cost.pricingAsOf)
        ? value.cost.pricingAsOf
        : null,
  };
}
