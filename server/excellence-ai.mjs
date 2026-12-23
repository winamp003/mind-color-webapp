// AI providers for the excellence recommendation (docs/EXCELLENCE_SELECTION_20261220.md).
// - mock: deterministic, no network. Used by unit tests, the DEV demo and the local demo emulator.
// - live: OpenAI Responses API with a strict JSON schema. OFF unless EXCELLENCE_AI_ENABLED=true and
//   OPENAI_API_KEY are set on the server. Never called by tests. No retry, no stored response.
//   One call covers at most aiBatchSize(criteria) students and is cut at LIVE_TIMEOUT_MS, so the
//   function answers before the 10-second synchronous limit of Netlify Functions.
// Both receive only { criteria, items: [{ id, texts }] }: pseudonymous IDs and scrubbed text.
// The answer is validated by validateAiResult (src/excellence-rules.js) before anything is used.
import {
  AI_INSTRUCTIONS,
  AI_LIMITS,
  AI_RESULT_SCHEMA,
  aiUserMessage,
  mockRecommend,
} from '../src/excellence-rules.js';

export const DEFAULT_MODEL = 'gpt-6-luna';
export const LIVE_TIMEOUT_MS = 7000;
// The answer is about perFitTokens per student and criterion, plus room for the JSON frame.
export const outputTokenCap = (students, criteria) =>
  200 + students * criteria * AI_LIMITS.perFitTokens;
export class ExcellenceAiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function createMockExcellenceProvider() {
  return {
    kind: 'mock',
    async recommend({ criteria, items }) {
      return { output: mockRecommend({ criteria, items }), usage: null };
    },
  };
}

// Reads the model text from a Responses API answer (output_text or the first output_text part).
export function responseText(result) {
  if (typeof result?.output_text === 'string') return result.output_text;
  for (const item of result?.output || [])
    for (const part of item?.content || [])
      if (part?.type === 'output_text' && typeof part.text === 'string') return part.text;
  return null;
}
const tokenCount = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);

export function createLiveExcellenceProvider({ env = process.env, fetchImpl = fetch } = {}) {
  const key = typeof env.OPENAI_API_KEY === 'string' ? env.OPENAI_API_KEY.trim() : '';
  if (env.EXCELLENCE_AI_ENABLED !== 'true' || !key) return null;
  const model = env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
  return {
    kind: 'live',
    model,
    async recommend({ criteria, items }, { timeoutMs = LIVE_TIMEOUT_MS } = {}) {
      let response, result;
      try {
        response = await fetchImpl('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model,
            store: false,
            instructions: AI_INSTRUCTIONS,
            input: aiUserMessage(criteria, items),
            max_output_tokens: outputTokenCap(items.length, criteria.length),
            ...(/^gpt-6-luna(?:$|-)/.test(model) ? { reasoning: { effort: 'none' } } : {}),
            text: {
              format: {
                type: 'json_schema',
                name: 'excellence_fit',
                strict: true,
                schema: AI_RESULT_SCHEMA,
              },
            },
          }),
        });
        result = await response.json();
      } catch {
        // Upstream messages never leave the server.
        throw new ExcellenceAiError('AI_UNAVAILABLE');
      }
      if (!response.ok)
        throw new ExcellenceAiError(response.status === 429 ? 'AI_RATE_LIMIT' : 'AI_UNAVAILABLE');
      const output = responseText(result);
      if (output === null) throw new ExcellenceAiError('INVALID_AI_OUTPUT');
      return {
        output,
        usage: {
          inputTokens: tokenCount(result?.usage?.input_tokens),
          cachedTokens: tokenCount(result?.usage?.input_tokens_details?.cached_tokens),
          outputTokens: tokenCount(result?.usage?.output_tokens),
        },
      };
    },
  };
}
