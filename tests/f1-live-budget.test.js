import test from 'node:test';
import assert from 'node:assert/strict';
import {
  F1_LIMITS,
  worstCallUsd,
  createF1Budget,
  assertF1Payload,
} from '../scripts/lib/f1-live-budget.mjs';
import { AGENT_POLICY } from '../server/agent-policy.mjs';
import { chatTurnGuidance } from '../server/chat-guidance.mjs';
import { CHAT_QUALITY_SCENARIOS } from './fixtures/chat-quality-scenarios.js';

function payload(scenario = CHAT_QUALITY_SCENARIOS[0], turn = 1) {
  const input = [];
  for (let index = 0; index < turn; index++) {
    input.push({ role: 'user', content: scenario.turns[index].user });
    if (index < turn - 1)
      input.push({
        role: 'assistant',
        content: `가상 ${index + 1}번째 표현에서 어떤 부분을 이야기하고 싶나요?`,
      });
  }
  return {
    model: 'gpt-6-luna',
    instructions: AGENT_POLICY + '\n' + chatTurnGuidance(input.at(-1).content).instructions,
    input,
    store: false,
    max_output_tokens: 800,
    service_tier: 'default',
    text: {
      format: {
        type: 'json_schema',
        name: 'mind_color_question',
        strict: true,
        schema: {
          type: 'object',
          properties: { question: { type: 'string' } },
          required: ['question'],
          additionalProperties: false,
        },
      },
    },
  };
}
const throwsCode = (fn, code) =>
  assert.throws(fn, error => error.code === code && error.message === code);

test('immutable authorization limits bound all 24 calls below USD 0.10 at the highest input price', () => {
  assert.ok(Object.isFrozen(F1_LIMITS));
  assert.equal(F1_LIMITS.model, 'gpt-6-luna');
  assert.equal(F1_LIMITS.maxCalls, 24);
  assert.equal(F1_LIMITS.inputCap, 10000);
  assert.equal(F1_LIMITS.outputCap, 800);
  assert.equal(worstCallUsd(10000), 0.003625);
  assert.equal(Math.round(worstCallUsd(10000) * 1e12) * 24, 87_000_000_000);
  assert.ok(worstCallUsd(10000) * 24 < F1_LIMITS.maxUsd);
});
test('worst cost counts output reasoning within the output allowance and supports stricter quantities', () => {
  assert.equal(worstCallUsd(10000, 800, { margin: 1 }), 0.0029);
  assert.equal(worstCallUsd(0, 0), 0);
  assert.equal(worstCallUsd(0), 0.0005);
  assert.equal(worstCallUsd(1, 0), 0.0000003125);
});
test('missing, fractional, negative, nonfinite and excess token counts are never treated as zero', () => {
  for (const value of [null, undefined, -1, 0.5, NaN, Infinity, '100', 1n])
    throwsCode(() => worstCallUsd(value), 'F1_INVALID_TOKEN_COUNT');
  throwsCode(() => worstCallUsd(10001), 'F1_INPUT_LIMIT');
  for (const value of [-1, 801, NaN, '800'])
    throwsCode(() => worstCallUsd(10, value), 'F1_OUTPUT_LIMIT');
  for (const value of [0.9, 1.26, NaN, Infinity, '1.25'])
    throwsCode(() => worstCallUsd(10, 800, { margin: value }), 'F1_INVALID_MARGIN');
});
test('constructor permits tighter budgets only and cannot widen user authorization', () => {
  for (const maxUsd of [0, -1, 0.100001, NaN, Infinity, '0.10'])
    throwsCode(() => createF1Budget({ maxUsd }), 'F1_INVALID_BUDGET');
  for (const maxCalls of [0, -1, 25, 1.5, NaN, '24'])
    throwsCode(() => createF1Budget({ maxCalls }), 'F1_INVALID_CALL_LIMIT');
  assert.deepEqual(createF1Budget({ maxUsd: 0.05, maxCalls: 4 }).state, {
    attemptsReserved: 0,
    reservedTotalUsd: 0,
  });
});
test('the 24th reservation succeeds and the 25th cannot increment counters or spending', () => {
  const budget = createF1Budget();
  for (let number = 1; number <= 24; number++) {
    const held = budget.reserve(10000);
    assert.equal(held.callNumber, number);
    assert.equal(held.reservedUsd, 0.003625);
  }
  assert.deepEqual(budget.state, { attemptsReserved: 24, reservedTotalUsd: 0.087 });
  throwsCode(() => budget.reserve(0), 'F1_CALL_LIMIT');
  assert.equal(budget.state.attemptsReserved, 24);
});
test('an exact remaining amount is usable while one pico-dollar less blocks before reserving', () => {
  const exact = createF1Budget({ maxUsd: 0.003625, maxCalls: 2 });
  assert.equal(exact.reserve(10000).reservedTotalUsd, 0.003625);
  throwsCode(() => exact.reserve(0), 'F1_BUDGET_LIMIT');
  assert.equal(exact.state.attemptsReserved, 1);
  const short = createF1Budget({ maxUsd: 0.003624999999 });
  throwsCode(() => short.reserve(10000), 'F1_BUDGET_LIMIT');
  assert.deepEqual(short.state, { attemptsReserved: 0, reservedTotalUsd: 0 });
});
test('reservations survive an unknown generation charge and returned state cannot refund them', () => {
  const budget = createF1Budget();
  const held = budget.reserve(2000);
  const snapshot = budget.state;
  snapshot.attemptsReserved = 0;
  snapshot.reservedTotalUsd = 0;
  throwsCode(() => budget.reserve(null), 'F1_INVALID_TOKEN_COUNT');
  assert.deepEqual(budget.state, { attemptsReserved: 1, reservedTotalUsd: held.reservedUsd });
  for (const method of ['refund', 'settle', 'release', 'reset'])
    assert.equal(budget[method], undefined);
});
test('only the approved synthetic conversation prefixes and exact existing prompt are accepted', () => {
  for (const scenario of CHAT_QUALITY_SCENARIOS)
    for (let turn = 1; turn <= scenario.expectedUpstreamCalls; turn++)
      assert.equal(assertF1Payload(payload(scenario, turn)), true);
});
test('unknown model, tier, store or output settings fail before any generation', () => {
  for (const patch of [
    { model: 'gpt-6.2-astra' },
    { model: 'PRIVATE_KEY_CANARY' },
    { service_tier: 'auto' },
    { service_tier: 'priority' },
    { store: true },
    { max_output_tokens: 801 },
    { max_output_tokens: 799 },
  ])
    throwsCode(() => assertF1Payload({ ...payload(), ...patch }), 'F1_INVALID_PAYLOAD');
});
test('tool, image, external resource, identity and arbitrary server fields are rejected', () => {
  for (const patch of [
    { tools: [] },
    { tools: [{ type: 'file_search' }] },
    { uid: 'PRIVATE_UID_CANARY' },
    { previous_response_id: 'PRIVATE_RESPONSE_CANARY' },
    { conversation: 'PRIVATE_CONVERSATION_CANARY' },
    { background: true },
    { stream: true },
    { headers: { Authorization: 'PRIVATE_TOKEN_CANARY' } },
  ])
    throwsCode(() => assertF1Payload({ ...payload(), ...patch }), 'F1_INVALID_PAYLOAD');
  const image = payload();
  image.input[0].content = [
    { type: 'input_image', image_url: 'data:image/jpeg;base64,PRIVATE_IMAGE' },
  ];
  throwsCode(() => assertF1Payload(image), 'F1_INVALID_PAYLOAD');
  const url = payload();
  url.input[0].content = 'https://private.example.test/';
  throwsCode(() => assertF1Payload(url), 'F1_INVALID_PAYLOAD');
});
test('role promotion, arbitrary student content and excessive history cannot pass the fixed fixture gate', () => {
  for (const role of ['system', 'developer', 'admin']) {
    const value = payload();
    value.input[0].role = role;
    throwsCode(() => assertF1Payload(value), 'F1_INVALID_PAYLOAD');
  }
  const real = payload();
  real.input[0].content = 'PRIVATE_STUDENT_CANARY';
  throwsCode(() => assertF1Payload(real), 'F1_INVALID_PAYLOAD');
  const history = payload();
  history.input.push(...payload(undefined, 3).input);
  throwsCode(() => assertF1Payload(history), 'F1_INVALID_PAYLOAD');
});
test('prompt and schema cannot be changed to solicit or export private content', () => {
  const prompt = payload();
  prompt.instructions += ' PRIVATE_PROMPT_CANARY';
  throwsCode(() => assertF1Payload(prompt), 'F1_INVALID_PAYLOAD');
  for (const change of [
    value => {
      value.text.format.schema.additionalProperties = true;
    },
    value => {
      value.text.format.schema.properties.uid = { type: 'string' };
    },
    value => {
      value.text.format.type = 'text';
    },
    value => {
      value.text.format.schema.required.push('uid');
    },
  ]) {
    const value = payload();
    change(value);
    throwsCode(() => assertF1Payload(value), 'F1_INVALID_PAYLOAD');
  }
});
test('the explicit ending turn is an app-only operation and cannot reach a paid generation', () => {
  const ending = CHAT_QUALITY_SCENARIOS.find(scenario => scenario.id === 'ending');
  throwsCode(() => assertF1Payload(payload(ending, 3)), 'F1_INVALID_PAYLOAD');
});
test('reasoning options stay bounded and all validation failures use content-free error codes', () => {
  assert.equal(assertF1Payload({ ...payload(), reasoning: { effort: 'medium' } }), true);
  for (const reasoning of [
    { effort: 'PRIVATE_REASONING_CANARY' },
    { effort: 'medium', summary: 'PRIVATE_SUMMARY_CANARY' },
    [],
  ])
    throwsCode(() => assertF1Payload({ ...payload(), reasoning }), 'F1_INVALID_PAYLOAD');
  const invalid = {
    get input() {
      throw Error('PRIVATE_EXCEPTION_CANARY');
    },
  };
  throwsCode(() => assertF1Payload(invalid), 'F1_INVALID_PAYLOAD');
});
test('payload inspection and budget reservation are offline and never call a provider', () => {
  const previous = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls++;
    throw Error('Unexpected provider call.');
  };
  try {
    const budget = createF1Budget();
    assertF1Payload(payload());
    budget.reserve(1000);
    worstCallUsd(1000);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});
