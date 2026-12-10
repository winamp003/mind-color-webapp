import { AGENT_POLICY } from '../../server/agent-policy.mjs';
import { chatTurnGuidance } from '../../server/chat-guidance.mjs';
import { CHAT_QUALITY_SCENARIOS } from '../../tests/fixtures/chat-quality-scenarios.js';

export const F1_LIMITS = Object.freeze({
  model: 'gpt-6-luna',
  maxCalls: 24,
  maxUsd: 0.1,
  inputCap: 10000,
  outputCap: 800,
  margin: 1.25,
  maxInputPerMillion: 0.25,
  outputPerMillion: 0.5,
});
const PICO = 1_000_000_000_000;
const EFFORTS = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) =>
  record(value) &&
  Object.keys(value).length === expected.length &&
  expected.every(key => Object.hasOwn(value, key));
const noMediaOrUrl = value =>
  typeof value === 'string' && !/https?:\/\/|(?:data|blob)\s*:/i.test(value);
function reject(code) {
  throw Object.assign(new Error(code), { code });
}

function maximumPico(inputTokens, outputTokens, margin) {
  if (!integer(inputTokens)) reject('F1_INVALID_TOKEN_COUNT');
  if (inputTokens > F1_LIMITS.inputCap) reject('F1_INPUT_LIMIT');
  if (!integer(outputTokens) || outputTokens > F1_LIMITS.outputCap) reject('F1_OUTPUT_LIMIT');
  if (
    typeof margin !== 'number' ||
    !Number.isFinite(margin) ||
    margin < 1 ||
    margin > F1_LIMITS.margin
  )
    reject('F1_INVALID_MARGIN');
  // Reserve every input token at the highest published input price. Output
  // includes reasoning tokens. Round upward to a pico-dollar when necessary.
  return Math.ceil(
    (((inputTokens * F1_LIMITS.maxInputPerMillion + outputTokens * F1_LIMITS.outputPerMillion) *
      PICO) /
      1_000_000) *
      margin,
  );
}
export function worstCallUsd(
  inputTokens,
  outputTokens = F1_LIMITS.outputCap,
  { margin = F1_LIMITS.margin } = {},
) {
  return maximumPico(inputTokens, outputTokens, margin) / PICO;
}

export function createF1Budget({ maxUsd = F1_LIMITS.maxUsd, maxCalls = F1_LIMITS.maxCalls } = {}) {
  if (
    typeof maxUsd !== 'number' ||
    !Number.isFinite(maxUsd) ||
    maxUsd <= 0 ||
    maxUsd > F1_LIMITS.maxUsd
  )
    reject('F1_INVALID_BUDGET');
  if (!integer(maxCalls) || maxCalls < 1 || maxCalls > F1_LIMITS.maxCalls)
    reject('F1_INVALID_CALL_LIMIT');
  const ceiling = Math.floor(maxUsd * PICO);
  let attemptsReserved = 0,
    reservedPico = 0;
  return Object.freeze({
    get state() {
      return { attemptsReserved, reservedTotalUsd: reservedPico / PICO };
    },
    reserve(inputTokens) {
      const amount = maximumPico(inputTokens, F1_LIMITS.outputCap, F1_LIMITS.margin);
      if (attemptsReserved >= maxCalls) reject('F1_CALL_LIMIT');
      if (reservedPico + amount > ceiling) reject('F1_BUDGET_LIMIT');
      attemptsReserved++;
      reservedPico += amount;
      return {
        callNumber: attemptsReserved,
        reservedUsd: amount / PICO,
        reservedTotalUsd: reservedPico / PICO,
      };
    },
  });
}

function allowedPayload(body) {
  if (!record(body)) return false;
  const required = [
    'model',
    'instructions',
    'input',
    'store',
    'max_output_tokens',
    'text',
    'service_tier',
  ];
  if (
    !required.every(key => Object.hasOwn(body, key)) ||
    Object.keys(body).some(key => !required.includes(key) && key !== 'reasoning')
  )
    return false;
  if (
    body.model !== F1_LIMITS.model ||
    body.service_tier !== 'default' ||
    body.store !== false ||
    body.max_output_tokens !== F1_LIMITS.outputCap
  )
    return false;
  if (
    !Array.isArray(body.input) ||
    !body.input.length ||
    body.input.length > 5 ||
    body.input.length % 2 !== 1
  )
    return false;
  if (
    !body.input.every(
      (message, index) =>
        keys(message, ['role', 'content']) &&
        message.role === (index % 2 ? 'assistant' : 'user') &&
        noMediaOrUrl(message.content) &&
        message.content.trim() &&
        message.content.length <= (index % 2 ? 180 : 600) &&
        message.content.isWellFormed(),
    )
  )
    return false;
  const studentMessages = body.input
    .filter(message => message.role === 'user')
    .map(message => message.content);
  const scenario = CHAT_QUALITY_SCENARIOS.find(item =>
    studentMessages.every((message, index) => item.turns[index]?.user === message),
  );
  if (!scenario || scenario.turns[studentMessages.length - 1].expectedEnd === true) return false;
  const latest = studentMessages.at(-1);
  if (body.instructions !== AGENT_POLICY + '\n' + chatTurnGuidance(latest).instructions)
    return false;
  if (!keys(body.text, ['format'])) return false;
  const format = body.text.format;
  if (
    !keys(format, ['type', 'name', 'strict', 'schema']) ||
    format.type !== 'json_schema' ||
    format.name !== 'mind_color_question' ||
    format.strict !== true
  )
    return false;
  const schema = format.schema;
  if (
    !keys(schema, ['type', 'properties', 'required', 'additionalProperties']) ||
    schema.type !== 'object' ||
    schema.additionalProperties !== false ||
    !Array.isArray(schema.required) ||
    schema.required.length !== 1 ||
    schema.required[0] !== 'question'
  )
    return false;
  if (
    !keys(schema.properties, ['question']) ||
    !keys(schema.properties.question, ['type']) ||
    schema.properties.question.type !== 'string'
  )
    return false;
  if (
    body.reasoning !== undefined &&
    (!keys(body.reasoning, ['effort']) || !EFFORTS.has(body.reasoning.effort))
  )
    return false;
  return true;
}
export function assertF1Payload(body) {
  // Exceptions never quote the prompt, body, user text, credentials or headers.
  try {
    if (allowedPayload(body)) return true;
  } catch {}
  reject('F1_INVALID_PAYLOAD');
}
