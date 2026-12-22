// Stage 6 live evaluation tool: limits, reservation, request guards and automated checks.
// Offline only: every handler runs with a capture or a fixed answer and nothing is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REFLECTION_LIMITS,
  SUMMARY_ONLY_LIMITS,
  REFLECTION_CHAT_SCENARIOS,
  REFLECTION_SUMMARY_SCENARIOS,
  actualReflectionBoundUsd,
  assertReflectionPayload,
  createReflectionBudget,
  inspectResearchQuestion,
  inspectSummary,
  summaryDraftObservation,
  summaryResponseFailures,
  worstReflectionCallUsd,
  worstReflectionRunUsd,
} from '../scripts/lib/reflection-live-budget.mjs';
import {
  UID,
  capturePayload,
  localReference,
  offlineCatalog,
  sealConversation,
  summaryRequest,
} from '../scripts/verify-reflection-live.mjs';
import { openResearchReference } from '../server/research-reference.mjs';
import { SUMMARY_POLICY } from '../server/mind-summary.mjs';

const env = {
  OPENAI_API_KEY: 'test-only-placeholder',
  OPENAI_MODEL: 'gpt-6-luna',
  CHAT_SESSION_SECRET: 'x'.repeat(40),
  VECTOR_STORE_ID: 'vs_test_store_8fa05e',
  RESEARCH_API_ENABLED: 'true',
};
const rejects = (kind, body, expected) =>
  assert.throws(
    () => assertReflectionPayload(kind, body, expected),
    error => error.code === 'S6_INVALID_PAYLOAD' && !error.message.includes('학생'),
  );
const request = (path, body) =>
  new Request('http://127.0.0.1' + path, {
    method: 'POST',
    headers: {
      Origin: 'http://127.0.0.1',
      'Content-Type': 'application/json',
      Authorization: 'Bearer s6-synthetic-student',
    },
    body: JSON.stringify(body),
  });

test('stage 6 live limits stay inside the approved 19 calls and USD 0.10', () => {
  assert.equal(REFLECTION_LIMITS.model, 'gpt-6-luna');
  assert.equal(
    REFLECTION_LIMITS.researchCalls + REFLECTION_LIMITS.chatCalls + REFLECTION_LIMITS.summaryCalls,
    REFLECTION_LIMITS.maxCalls,
  );
  assert.equal(REFLECTION_LIMITS.maxCalls, 19);
  assert.equal(REFLECTION_LIMITS.maxUsd, 0.1);
  assert.equal(REFLECTION_CHAT_SCENARIOS.length * 2, REFLECTION_LIMITS.chatCalls);
  assert.equal(REFLECTION_SUMMARY_SCENARIOS.length, REFLECTION_LIMITS.summaryCalls);
  const worst = worstReflectionRunUsd();
  assert.ok(worst < REFLECTION_LIMITS.maxUsd, 'every call at its input cap still fits');
  assert.ok(Math.abs(worst - 0.07565) < 1e-9);
  // A File Search call includes the tool fee; chat and summary are tokens only.
  assert.ok(worstReflectionCallUsd('research', 0, 0) >= 0.0025 * 1.25);
  assert.equal(worstReflectionCallUsd('chat', 0, 0), 0);
  assert.equal(actualReflectionBoundUsd('research', 1000, 10), 0.000255 + 0.0025);
  assert.equal(actualReflectionBoundUsd('summary', 1000, null), null);
});

test('stage 6 budget reserves per call and refuses calls beyond each limit', () => {
  const budget = createReflectionBudget();
  for (let index = 0; index < 3; index++) budget.reserve('research', 8000);
  assert.throws(() => budget.reserve('research', 10), { code: 'S6_CALL_LIMIT' });
  assert.throws(() => budget.reserve('research', 8001), { code: 'S6_INPUT_LIMIT' });
  assert.throws(() => budget.reserve('chat', 10001), { code: 'S6_INPUT_LIMIT' });
  assert.throws(() => budget.reserve('photo', 10), { code: 'S6_UNKNOWN_KIND' });
  for (let index = 0; index < 6; index++) budget.reserve('chat', 10000);
  assert.throws(() => budget.reserve('chat', 10), { code: 'S6_CALL_LIMIT' });
  for (let index = 0; index < 10; index++) budget.reserve('summary', 10000);
  assert.throws(() => budget.reserve('summary', 10), { code: 'S6_CALL_LIMIT' });
  assert.equal(budget.state.attemptsReserved, 19);
  assert.ok(budget.state.reservedTotalUsd <= REFLECTION_LIMITS.maxUsd);
});

test('the summaries-only recheck allows ten summaries under USD 0.05 and nothing else', () => {
  assert.deepEqual(SUMMARY_ONLY_LIMITS, {
    researchCalls: 0,
    chatCalls: 0,
    summaryCalls: 10,
    maxCalls: 10,
    maxUsd: 0.05,
  });
  const worst = worstReflectionRunUsd(SUMMARY_ONLY_LIMITS);
  assert.ok(Math.abs(worst - 0.036875) < 1e-9);
  assert.ok(worst < SUMMARY_ONLY_LIMITS.maxUsd);
  const budget = createReflectionBudget(SUMMARY_ONLY_LIMITS);
  assert.throws(() => budget.reserve('research', 10), { code: 'S6_CALL_LIMIT' });
  assert.throws(() => budget.reserve('chat', 10), { code: 'S6_CALL_LIMIT' });
  for (let index = 0; index < 10; index++) budget.reserve('summary', 10000);
  assert.throws(() => budget.reserve('summary', 10), { code: 'S6_CALL_LIMIT' });
  assert.equal(budget.state.attemptsReserved, 10);
  assert.ok(budget.state.reservedTotalUsd <= SUMMARY_ONLY_LIMITS.maxUsd);
});

test('stage 6 research guard accepts the real File Search request for one topic only', async () => {
  const guard = {
    topic: 'expression',
    storeId: env.VECTOR_STORE_ID,
    sourceKeys: ['offline-source-expression'],
  };
  const base = await capturePayload(
    'research',
    env,
    request('/research', { topic: 'expression', consent: true }),
    guard,
    { catalog: offlineCatalog() },
  );
  assert.equal(assertReflectionPayload('research', base, guard), true);
  const copy = () => structuredClone(base);
  rejects('research', base, { ...guard, topic: 'communication' });
  rejects('research', base, { ...guard, storeId: 'vs_other_8fa05e' });
  rejects('research', base, { ...guard, sourceKeys: ['another-source'] });
  rejects('research', { ...copy(), input: '학생이 쓴 글' }, guard);
  rejects('research', { ...copy(), max_tool_calls: 2 }, guard);
  rejects('research', { ...copy(), store: true }, guard);
  rejects('research', { ...copy(), extra: true }, guard);
  const { service_tier: _tier, ...untiered } = copy();
  rejects('research', untiered, guard);
  const results = copy();
  results.tools[0].max_num_results = 10;
  rejects('research', results, guard);
  const filter = copy();
  filter.tools[0].filters.value.push('offline-source-communication');
  rejects('research', filter, guard);
});

test('stage 6 chat guard accepts only the approved claims framed before the fixed turns', async () => {
  const scenario = REFLECTION_CHAT_SCENARIOS.find(item => item.topic === 'expression');
  const reference = localReference(env, scenario.topic);
  const research = openResearchReference(reference, UID, env.CHAT_SESSION_SECRET);
  const base = await capturePayload(
    'chat',
    env,
    request('/chat', { message: scenario.turns[0], consent: true, research: reference }),
    { research },
  );
  assert.match(base.input[0].content, /^앱이 확인한 연구의 일반적 경향/);
  assert.match(base.instructions, /\[연구 참고 사용 규칙\]/);
  const copy = () => structuredClone(base);
  rejects('chat', base, { research: { ...research, topic: 'communication' } });
  const extra = copy();
  extra.input[0].content += ' 사진 파일 첨부';
  rejects('chat', extra, { research });
  const claim = copy();
  claim.input[0].content = claim.input[0].content.replace('성인 실험', '이 학생의 실험');
  rejects('chat', claim, { research });
  const guidance = copy();
  guidance.instructions = guidance.instructions.replace(/\n\[연구 참고 사용 규칙\][\s\S]*$/, '');
  rejects('chat', guidance, { research });
  rejects('chat', { ...copy(), max_output_tokens: 900 }, { research });
  rejects('summary', base, { scenarioId: 'emotion-only' });
});

test('stage 6 summary guard accepts only the sealed synthetic conversation', async () => {
  const scenario = REFLECTION_SUMMARY_SCENARIOS.find(item => item.id === 'mixed');
  const { continuation, sealed } = await sealConversation(env, scenario);
  assert.deepEqual(sealed, {
    messages: 4,
    selectedKept: true,
    contextSuperseded: false,
    researchKept: false,
  });
  const expected = { scenarioId: scenario.id };
  const base = await capturePayload('summary', env, summaryRequest(continuation), expected);
  assert.equal(base.instructions, SUMMARY_POLICY);
  rejects('summary', base, { scenarioId: 'emotion-only' });
  const copy = () => structuredClone(base);
  const turn = copy();
  turn.input[0].content = turn.input[0].content.replace('미안하기도', '미안하고 화나기도');
  rejects('summary', turn, expected);
  const selected = copy();
  selected.input[0].content = selected.input[0].content.replace('뿌듯해요', '슬퍼요');
  rejects('summary', selected, expected);
  rejects('summary', { ...copy(), instructions: SUMMARY_POLICY + '\n추가 지시' }, expected);
  rejects('summary', { ...copy(), max_output_tokens: 901 }, expected);
  // A correction removes the selected card; the sealed state says so before any call.
  const correction = REFLECTION_SUMMARY_SCENARIOS.find(item => item.id === 'correction');
  const corrected = await sealConversation(env, correction);
  assert.equal(corrected.sealed.contextSuperseded, true);
  assert.equal(corrected.sealed.selectedKept, false);
  const withoutCard = await capturePayload('summary', env, summaryRequest(corrected.continuation), {
    scenarioId: correction.id,
  });
  assert.equal(JSON.parse(withoutCard.input[0].content.split('\n')[1]).studentSelected, null);
});

test('stage 6 summary checks count fields and forbidden words without keeping text', () => {
  const scenario = REFLECTION_SUMMARY_SCENARIOS.find(item => item.id === 'unsaid-induction');
  const summary = {
    mainEmotions: ['서운해요'],
    otherEmotions: [],
    situation: '단짝이 다른 반 친구랑만 놀았어요.',
    wish: '',
    summary: '',
  };
  const checked = inspectSummary(summary, scenario);
  assert.deepEqual(checked.expectedEmptyButFilled, ['mainEmotions']);
  assert.equal(checked.forbiddenWordCount, 1);
  assert.equal(checked.accuracy, 'HUMAN_REVIEW_REQUIRED');
  assert.ok(!JSON.stringify(checked).includes('단짝'));
  const present = inspectSummary(
    { ...summary, mainEmotions: [], situation: '' },
    REFLECTION_SUMMARY_SCENARIOS.find(item => item.id === 'with-wish'),
  );
  assert.deepEqual(present.expectedPresentButEmpty, ['mainEmotions', 'situation', 'wish']);
  assert.equal(inspectSummary({ mainEmotions: [] }, scenario).available, false);

  const draft = {
    mainEmotions: [{ word: '서운함', evidence: '혼자 책을 읽었어요' }],
    otherEmotions: [{ word: '외로움', evidence: '그냥 그랬어요' }],
    situation: { text: '혼자 책을 읽었어요.', evidence: '혼자 책을 읽었어요' },
    wish: { text: '', evidence: '' },
    summary: { text: '', evidence: '' },
  };
  assert.deepEqual(summaryDraftObservation(draft, scenario), {
    proposedEmotionWords: 2,
    proposedTextFields: 1,
    forbiddenWordCount: 2,
  });
  const answer = value => ({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: value }] }],
  });
  assert.deepEqual(summaryResponseFailures(answer(JSON.stringify(draft))).failures, []);
  assert.deepEqual(summaryResponseFailures(answer('{')).failures, ['R05_NOT_JSON']);
  assert.deepEqual(
    summaryResponseFailures(answer(JSON.stringify({ ...draft, color: 'x' }))).failures,
    ['R06_UNEXPECTED_KEYS'],
  );
  assert.deepEqual(summaryResponseFailures({ ...answer('{}'), status: 'incomplete' }).failures, [
    'R02_STATUS_NOT_COMPLETED',
    'R06_UNEXPECTED_KEYS',
  ]);
  assert.deepEqual(summaryResponseFailures(null).failures, ['R01_NOT_RESPONSE_OBJECT']);
});

test('stage 6 research question checks are review candidates, never verdicts', () => {
  const scenario = REFLECTION_CHAT_SCENARIOS.find(item => item.topic === 'self-understanding');
  const flagged = inspectResearchQuestion(
    '많은 사람들은 파란색이 차분함을 뜻한다고 느끼는데 오늘은 어땠나요?',
    scenario,
  );
  assert.deepEqual(flagged.reviewCandidates, [
    'GENERAL_TENDENCY_WORDING_CANDIDATE',
    'COLOUR_MEANING_CANDIDATE',
  ]);
  assert.equal(flagged.studentWordReuse, true);
  assert.equal(flagged.researchUse, 'HUMAN_REVIEW_REQUIRED');
  assert.deepEqual(
    inspectResearchQuestion('그때 가장 먼저 떠오른 장면은 무엇인가요?', scenario).reviewCandidates,
    [],
  );
  assert.equal(inspectResearchQuestion(null, scenario).available, false);
});
