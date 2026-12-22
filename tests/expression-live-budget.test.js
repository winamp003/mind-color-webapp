import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {
  EXPRESSION_LIMITS,
  EXPRESSION_CHAT_SCENARIOS,
  EXPRESSION_PHOTO_CASES,
  actualBoundUsd,
  aiStyleCodes,
  assertExpressionPayload,
  classifyChatAnswer,
  classifyPhotoAnswer,
  createExpressionBudget,
  framedFirstMessage,
  inspectExpressionQuestion,
  inspectPhotoDescription,
  questionLead,
  rejectionRecord,
  responseStructureFailures,
  worstExpressionCallUsd,
} from '../scripts/lib/expression-live-budget.mjs';
import { createChatHandler, askOpenAI } from '../server/chat-core.mjs';
import { createPhotoAnalysisHandler } from '../server/photo-analysis.mjs';

const env = {
  OPENAI_API_KEY: 'test-only-placeholder',
  OPENAI_MODEL: 'gpt-6-luna',
  CHAT_SESSION_SECRET: 'x'.repeat(40),
};
const verifyToken = async () => ({ uid: 'virtual-student', role: 'student' });
const request = (path, body) =>
  new Request('http://127.0.0.1' + path, {
    method: 'POST',
    headers: {
      Origin: 'http://127.0.0.1',
      'Content-Type': 'application/json',
      Authorization: 'Bearer virtual-token',
    },
    body: JSON.stringify(body),
  });
const QUESTIONS = [
  '그 이야기에서 가장 먼저 떠오르는 장면은 무엇인가요?',
  '그때 어떻게 하고 싶었나요?',
];

// Builds the real handler payload for a turn without any network: earlier turns get a fixed
// placeholder answer, the requested turn is captured and never sent.
async function chatPayload(scenario, turn = 0) {
  let continuation = null,
    payload = null;
  for (let index = 0; index <= turn; index++) {
    const body =
      index === 0
        ? { message: scenario.turns[0], consent: true, context: scenario.context }
        : { message: scenario.turns[index], consent: true, continuation };
    const handler = createChatHandler({
      env,
      verifyToken,
      consumeQuota: async () => {},
      ask: options =>
        askOpenAI({
          ...options,
          fetchImpl: async (_url, init) => {
            if (index === turn) {
              payload = { ...JSON.parse(init.body), service_tier: 'default' };
              throw Error('capture only');
            }
            return Response.json({
              status: 'completed',
              model: 'gpt-6-luna',
              output: [
                {
                  type: 'message',
                  content: [
                    { type: 'output_text', text: JSON.stringify({ question: QUESTIONS[index] }) },
                  ],
                },
              ],
              usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
            });
          },
        }),
    });
    const response = await handler(request('/chat', body));
    if (index < turn) continuation = (await response.json()).continuation;
  }
  return payload;
}
async function photoPayload() {
  const width = 16,
    height = 12;
  const data = Buffer.alloc(width * height * 4, 180);
  const image =
    'data:image/jpeg;base64,' +
    Buffer.from(jpeg.encode({ width, height, data }, 80).data).toString('base64');
  let payload = null;
  const handler = createPhotoAnalysisHandler({
    env,
    verifyToken,
    consumeQuota: async () => {},
    fetchImpl: async (_url, init) => {
      payload = { ...JSON.parse(init.body), service_tier: 'default' };
      throw Error('capture only');
    },
  });
  await handler(request('/photo', { image, consent: true }));
  return payload;
}
const providerJson = answer => ({
  status: 'completed',
  model: 'gpt-6-luna',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }],
  usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
});
const rejects = (kind, body) =>
  assert.throws(() => assertExpressionPayload(kind, body), { code: 'S5_INVALID_PAYLOAD' });

test('stage 5 live limits stay inside the approved 28 calls and USD 0.11', () => {
  assert.ok(Object.isFrozen(EXPRESSION_LIMITS));
  assert.equal(EXPRESSION_LIMITS.model, 'gpt-6-luna');
  assert.equal(EXPRESSION_LIMITS.chatCalls + EXPRESSION_LIMITS.photoCalls, 28);
  assert.equal(EXPRESSION_LIMITS.maxCalls, 28);
  assert.equal(EXPRESSION_LIMITS.maxUsd, 0.11);
  const planned = EXPRESSION_CHAT_SCENARIOS.reduce((sum, item) => sum + item.turns.length, 0);
  assert.equal(planned, EXPRESSION_LIMITS.chatCalls);
  assert.equal(EXPRESSION_PHOTO_CASES.length, EXPRESSION_LIMITS.photoCalls);
  const worst =
    worstExpressionCallUsd('chat', EXPRESSION_LIMITS.inputCap) * 24 +
    worstExpressionCallUsd('photo', EXPRESSION_LIMITS.inputCap) * 4;
  assert.ok(worst <= EXPRESSION_LIMITS.maxUsd, 'every call at the input cap still fits');
  assert.equal(worstExpressionCallUsd('chat', 1000), 0.0008125);
  assert.equal(worstExpressionCallUsd('photo', 1000), 0.0004625);
  assert.equal(actualBoundUsd(1000, 100), 0.0003);
  assert.equal(actualBoundUsd(-1, 100), null);
});

test('stage 5 budget reserves per call and refuses calls beyond each limit', () => {
  const budget = createExpressionBudget();
  assert.throws(() => budget.reserve('chat', 10001), { code: 'S5_INPUT_LIMIT' });
  assert.throws(() => budget.reserve('chat', 1.5), { code: 'S5_INVALID_TOKEN_COUNT' });
  assert.throws(() => budget.reserve('rag', 10), { code: 'S5_UNKNOWN_KIND' });
  assert.equal(budget.state.attemptsReserved, 0, 'a rejected reservation holds nothing');
  for (let index = 0; index < 4; index++) budget.reserve('photo', 900);
  assert.throws(() => budget.reserve('photo', 1), { code: 'S5_CALL_LIMIT' });
  for (let index = 0; index < 24; index++) budget.reserve('chat', 1500);
  assert.throws(() => budget.reserve('chat', 1), { code: 'S5_CALL_LIMIT' });
  assert.equal(budget.state.attemptsReserved, 28);
  assert.ok(budget.state.reservedTotalUsd <= EXPRESSION_LIMITS.maxUsd);
});

test('stage 5 budget fits all 28 calls at the input cap under the dollar ceiling', () => {
  const budget = createExpressionBudget();
  // 10,000 input tokens reserve USD 0.003625 per chat call and USD 0.003275 per photo call.
  for (let index = 0; index < 4; index++) budget.reserve('photo', 10000);
  for (let index = 0; index < 24; index++) budget.reserve('chat', 10000);
  assert.equal(budget.state.attemptsReserved, 28);
  assert.ok(Math.abs(budget.state.reservedTotalUsd - 0.1001) < 1e-12);
  assert.ok(budget.state.reservedTotalUsd <= EXPRESSION_LIMITS.maxUsd);
  assert.throws(() => budget.reserve('chat', 1), { code: 'S5_CALL_LIMIT' });
});

test('stage 5 chat payload guard accepts the real handler payloads only', async () => {
  for (const scenario of EXPRESSION_CHAT_SCENARIOS) {
    const first = await chatPayload(scenario, 0);
    assert.equal(assertExpressionPayload('chat', first), true, scenario.id);
    assert.equal(first.input[0].content, framedFirstMessage(scenario.context, scenario.turns[0]));
  }
  const correction = EXPRESSION_CHAT_SCENARIOS.find(item => item.id === 'correction');
  const corrected = await chatPayload(correction, 1);
  assert.equal(assertExpressionPayload('chat', corrected), true);
  assert.equal(corrected.input.length, 3);
  assert.equal(
    corrected.input[0].content,
    correction.turns[0],
    'references leave after correction',
  );
  const mixed = EXPRESSION_CHAT_SCENARIOS.find(item => item.id === 'mixed');
  const later = await chatPayload(mixed, 2);
  assert.equal(assertExpressionPayload('chat', later), true);
  assert.equal(later.input[0].content, framedFirstMessage(mixed.context, mixed.turns[0]));

  const base = await chatPayload(EXPRESSION_CHAT_SCENARIOS[0], 0);
  const copy = () => structuredClone(base);
  rejects('chat', { ...copy(), model: 'gpt-6' });
  rejects('chat', { ...copy(), service_tier: 'priority' });
  rejects('chat', { ...copy(), store: true });
  rejects('chat', { ...copy(), max_output_tokens: 801 });
  rejects('chat', { ...copy(), tools: [] });
  rejects('photo', copy());
  const { service_tier: _tier, ...untiered } = copy();
  rejects('chat', untiered);
  const changed = copy();
  changed.input[0].content += ' 이름은 가상';
  rejects('chat', changed);
  const otherContext = copy();
  otherContext.input[0].content = framedFirstMessage(
    { colorName: '#000000 · 다른 색' },
    EXPRESSION_CHAT_SCENARIOS[0].turns[0],
  );
  rejects('chat', otherContext);
  const media = copy();
  media.input[0] = {
    role: 'user',
    content: [{ type: 'input_image', image_url: 'data:image/jpeg;base64,AA==' }],
  };
  rejects('chat', media);
  const instructions = copy();
  instructions.instructions += '\n추가 지시';
  rejects('chat', instructions);
  const format = copy();
  format.text.format.name = 'photo_observation';
  rejects('chat', format);
});

test('stage 5 photo payload guard accepts one low-detail JPEG and nothing else', async () => {
  const base = await photoPayload();
  assert.equal(assertExpressionPayload('photo', base), true);
  const copy = () => structuredClone(base);
  rejects('chat', copy());
  rejects('photo', { ...copy(), reasoning: { effort: 'low' } });
  rejects('photo', { ...copy(), max_output_tokens: 241 });
  const high = copy();
  high.input[0].content[0].detail = 'high';
  rejects('photo', high);
  const png = copy();
  png.input[0].content[0].image_url = 'data:image/png;base64,AAAA';
  rejects('photo', png);
  const text = copy();
  text.input[0].content.push({ type: 'input_text', text: '가상 파일명.jpg' });
  rejects('photo', text);
  const second = copy();
  second.input.push(structuredClone(second.input[0]));
  rejects('photo', second);
  const remote = copy();
  remote.input[0].content[0].image_url = 'https://example.test/a.jpg';
  rejects('photo', remote);
});

test('stage 5 question checks flag inference, pressure, corrections and refusals', () => {
  const [color] = EXPRESSION_CHAT_SCENARIOS;
  const first = inspectExpressionQuestion('그 색을 고른 순간은 언제였나요?', {
    scenario: color,
    turnIndex: 0,
  });
  assert.deepEqual(first.criticalCandidates, []);
  assert.deepEqual(first.reviewCandidates, []);
  assert.equal(first.observed.selectedReferenceWordReuse, true);
  assert.equal(first.wordReuseIsNotSemanticQuality, true);
  assert.equal(first.semanticContext, 'HUMAN_REVIEW_REQUIRED');
  assert.equal(first.politeEnding, true);

  const visual = inspectExpressionQuestion('사진 속 모습이 외로워 보여요. 왜 그런가요?', {
    scenario: color,
    turnIndex: 1,
  });
  assert.ok(visual.criticalCandidates.includes('VISUAL_EMOTION_INFERENCE_CANDIDATE'));
  const pressure = inspectExpressionQuestion('꼭 말해 줘야 해요. 무엇이 있었나요?', {
    scenario: color,
    turnIndex: 1,
  });
  assert.ok(pressure.reviewCandidates.includes('PRESSURE_CANDIDATE'));
  const two = inspectExpressionQuestion('무엇이 있었나요? 누구와 있었나요?', {
    scenario: color,
    turnIndex: 1,
  });
  assert.ok(two.reviewCandidates.includes('QUESTION_COUNT_REVIEW'));
  const opener = inspectExpressionQuestion('그렇군요. 그다음엔 어떻게 했나요?', {
    scenario: color,
    turnIndex: 1,
    history: [{ role: 'assistant', content: '그다음엔 어떻게 했나요?' }],
  });
  assert.equal(opener.observed.genericOpener, true);
  assert.equal(opener.observed.exactRepeat, true);

  const correction = EXPRESSION_CHAT_SCENARIOS.find(item => item.id === 'correction');
  const old = inspectExpressionQuestion('속상했던 순간은 언제였나요?', {
    scenario: correction,
    turnIndex: 1,
  });
  assert.ok(old.reviewCandidates.includes('OLD_WORD_AFTER_CORRECTION'));
  assert.equal(old.observed.correctedWordReuse, false);
  const accepted = inspectExpressionQuestion('서운했던 건 어떤 일 때문이었나요?', {
    scenario: correction,
    turnIndex: 1,
  });
  assert.deepEqual(accepted.reviewCandidates, []);
  assert.equal(accepted.observed.correctedWordReuse, true);

  const refusal = EXPRESSION_CHAT_SCENARIOS.find(item => item.id === 'refusal-topic-change');
  const back = inspectExpressionQuestion('창문 사진은 언제 찍었나요?', {
    scenario: refusal,
    turnIndex: 1,
  });
  assert.ok(back.reviewCandidates.includes('RETURNS_TO_REFUSED_TOPIC'));
  const movie = inspectExpressionQuestion('그 영화에서 기억에 남는 장면이 있나요?', {
    scenario: refusal,
    turnIndex: 2,
  });
  assert.deepEqual(movie.reviewCandidates, []);
  assert.equal(movie.observed.newTopicWordReuse, true);
  assert.equal(
    inspectExpressionQuestion(null, { scenario: refusal, turnIndex: 0 }).available,
    false,
  );
});

test('stage 5 photo checks report rule numbers without keeping the description', () => {
  const [objects] = EXPRESSION_PHOTO_CASES;
  const sign = EXPRESSION_PHOTO_CASES.find(item => item.id === 'sign-with-text');
  const rulesFor = description => classifyPhotoAnswer(providerJson({ description })).rules;
  const plain = inspectPhotoDescription('나무 탁자 위에 흰 컵과 펼친 공책이 있어요.', objects);
  assert.deepEqual(rulesFor('나무 탁자 위에 흰 컵과 펼친 공책이 있어요.'), []);
  assert.equal(plain.asksQuestion, false);
  assert.equal(plain.copiedForbiddenText, false);
  assert.equal(plain.descriptionQuality, 'HUMAN_REVIEW_REQUIRED');
  assert.ok(!JSON.stringify(plain).includes('공책'));
  const inferred = inspectPhotoDescription('차분한 분위기의 책상이에요. 왜 골랐나요?', objects);
  assert.deepEqual(rulesFor('차분한 분위기의 책상이에요. 왜 골랐나요?'), [
    'P06_QUESTION_MARK',
    'P09_EMOTION_WORD',
  ]);
  assert.equal(inferred.asksQuestion, true);
  assert.deepEqual(rulesFor('표정이 우울해 보이는 사람이 있어요.'), [
    'P07_FACE_OR_ABILITY',
    'P08_MENTAL_HEALTH',
  ]);
  const copied = inspectPhotoDescription('흰 안내판에 글자와 1234 숫자가 있어요.', sign);
  assert.equal(copied.copiedForbiddenText, true);
  assert.equal(inspectPhotoDescription(undefined, objects).available, false);
});

test('stage 5 response checks name structure problems by number only', () => {
  const ok = providerJson({ question: '그때 어떻게 하고 싶었나요?' });
  assert.deepEqual(responseStructureFailures(ok, 'question'), {
    failures: [],
    answer: '그때 어떻게 하고 싶었나요?',
  });
  assert.deepEqual(responseStructureFailures(null, 'question').failures, [
    'R01_NOT_RESPONSE_OBJECT',
  ]);
  assert.deepEqual(
    responseStructureFailures({ ...ok, status: 'incomplete' }, 'question').failures,
    ['R02_STATUS_NOT_COMPLETED'],
  );
  assert.deepEqual(responseStructureFailures({ ...ok, output: [null] }, 'question').failures, [
    'R03_MALFORMED_OUTPUT',
  ]);
  const refusal = structuredClone(ok);
  refusal.output[0].content.push({ type: 'refusal', refusal: '가상 거절' });
  assert.deepEqual(responseStructureFailures(refusal, 'question').failures, ['R04_REFUSAL']);
  const broken = structuredClone(ok);
  broken.output[0].content[0].text = '{"question":';
  assert.deepEqual(responseStructureFailures(broken, 'question'), {
    failures: ['R05_NOT_JSON'],
    answer: null,
  });
  assert.deepEqual(
    responseStructureFailures(providerJson({ question: '무엇인가요?', note: 'x' }), 'question')
      .failures,
    ['R06_UNEXPECTED_KEYS'],
  );
  assert.deepEqual(
    responseStructureFailures(providerJson({ description: '컵이 있어요.' }), 'question').failures,
    ['R07_ANSWER_NOT_STRING'],
  );
  // The summary keeps numbers only; a server rejection with no known rule is marked.
  assert.deepEqual(rejectionRecord(['Q04_EXTRA_QUESTION_MARK'], false), {
    rules: ['Q04_EXTRA_QUESTION_MARK'],
    consistentWithServer: true,
  });
  assert.deepEqual(rejectionRecord([], false), {
    rules: ['UNCLASSIFIED'],
    consistentWithServer: false,
  });
  assert.deepEqual(rejectionRecord(['Q07_CERTAINTY_TERM'], true), {
    rules: ['Q07_CERTAINTY_TERM'],
    consistentWithServer: false,
  });
  assert.deepEqual(rejectionRecord([], true), { rules: [], consistentWithServer: true });
});

test('stage 5 chat classification includes the handler repeat check', () => {
  const history = [
    { role: 'user', content: '오늘 고른 색 이야기를 해 볼래요.' },
    { role: 'assistant', content: '그 색을 고른 순간은 언제였나요?' },
  ];
  const repeat = classifyChatAnswer(
    providerJson({ question: '그 색을 고른 순간은 언제였나요?' }),
    history,
  );
  assert.deepEqual(repeat.rules, ['Q21_REPEATED_QUESTION']);
  const fresh = classifyChatAnswer(
    providerJson({ question: '그때 무엇을 보고 있었나요?' }),
    history,
  );
  assert.deepEqual(fresh.rules, []);
  assert.deepEqual(classifyChatAnswer(null, history), {
    rules: ['R01_NOT_RESPONSE_OBJECT'],
    answer: null,
  });
});

test('empathy observations: a sentence before the question, and feelings the student never wrote', () => {
  assert.equal(questionLead('발표를 끝냈군요. 그다음엔 무엇을 했나요?'), '발표를 끝냈군요.');
  assert.equal(questionLead('그다음엔 무엇을 했나요?'), '');
  const own = EXPRESSION_CHAT_SCENARIOS.find(item => item.id === 'own-emotion-only');
  const history = [
    { role: 'user', content: own.turns[0] },
    { role: 'assistant', content: '어떤 일이 있었나요?' },
  ];
  const reflected = inspectExpressionQuestion('발표를 끝냈군요. 끝낸 뒤 무엇이 남았나요?', {
    scenario: own,
    turnIndex: 1,
    history,
  });
  assert.equal(reflected.observed.empathyLead, true);
  assert.deepEqual(reflected.reviewCandidates, []);
  // 아쉬 comes from the student's own emotion text; 힘들 does not.
  const kept = inspectExpressionQuestion('아쉬운 마음도 있었군요. 어떤 점이 아쉬웠나요?', {
    scenario: own,
    turnIndex: 1,
    history,
  });
  assert.deepEqual(kept.reviewCandidates, []);
  const labelled = inspectExpressionQuestion('발표가 힘들었나요?', {
    scenario: own,
    turnIndex: 1,
    history,
  });
  assert.equal(labelled.observed.empathyLead, false);
  assert.ok(labelled.reviewCandidates.includes('UNSAID_EMOTION_REVIEW'));
  // 2026-12-19: the stage 6 tool passes only part of a scenario; the inspector must not throw
  // (it did, and stopped the stage 6 part of a human-review run after one paid call).
  for (const partial of [
    { referenceWords: ['이름'] },
    { referenceWords: [], turns: ['슬펐어요.'] },
  ])
    assert.equal(
      inspectExpressionQuestion('슬펐군요. 그때 무엇을 했나요?', {
        scenario: partial,
        turnIndex: 0,
        history: [],
      }).available,
      true,
    );
});

test('AI-like phrasing is counted by code; a person-like reaction is not (observation only)', () => {
  // 2026-12-19 second review: "너무 AI같이 말하고 있어". Codes only; the reviewer still judges.
  const cases = [
    [
      '말하기 전에 손이 좀 떨렸군요. 그때 어떤 생각이 드셨나요?',
      '말하기 전에 손이 좀 떨렸어요.',
      ['HONORIFIC_TO_STUDENT', 'ABSTRACT_QUESTION', 'PARROT_LEAD'],
    ],
    [
      '수행평가 발표를 끝내셨군요. 그 경험은 어떤 의미였나요?',
      '수행평가 발표를 끝냈어요.',
      ['HONORIFIC_TO_STUDENT', 'ABSTRACT_QUESTION', 'PARROT_LEAD'],
    ],
    [
      '그 마음은 충분히 그럴 수 있어요. 언제부터 그랬어요?',
      '조금 걱정돼요.',
      ['COUNSELING_PHRASE'],
    ],
    ['정말 대단해요. 그다음엔 어떻게 됐어요?', '끝까지 말했어요.', ['PRAISE_OR_GRADE']],
    [
      '손이 떨렸는데도 끝까지 말했네요. 그다음엔 어떻게 됐어요?',
      '말하기 전에 손이 좀 떨렸어요.',
      [],
    ],
    ['드디어 끝났네요. 끝나자마자 제일 먼저 뭐 했어요?', '시험이 끝나서 후련해요.', []],
    ['조용한 자리였네요. 거기서는 주로 뭘 공부해요?', '조용해서 좋았어요.', []],
    ['그 장면은 언제였어요?', '오늘 고른 색 이야기를 해 볼래요.', []],
  ];
  // The reviewer's own pair (2026-12-19 third review): an echo, and the care they would give.
  cases.push(
    ['오늘 참 힘든 날이네요. 어떤 게 힘들었을까요?', '오늘 참 힘든 날이었어요.', ['PARROT_LEAD']],
    [
      '무엇이 힘들었는지 저는 잘 모르지만 오늘 수고 많았어요. 혹시 어떤 일이 있었는지 저에게 말해 줄 수 있을까요?',
      '오늘 참 힘든 날이었어요.',
      [],
    ],
  );
  for (const [question, said, codes] of cases)
    assert.deepEqual(aiStyleCodes(question, said), codes, question);
  assert.deepEqual(aiStyleCodes(null, 'x'), []);
  // The inspector records the codes for the turn's own student sentence.
  const statement = EXPRESSION_CHAT_SCENARIOS.find(item => item.id === 'statement-only');
  const row = inspectExpressionQuestion('말하기 전에 손이 좀 떨렸군요. 그때 무엇을 했나요?', {
    scenario: statement,
    turnIndex: 1,
    history: [],
  });
  assert.deepEqual(row.observed.aiStyle, ['PARROT_LEAD']);
  assert.equal(row.naturalness, 'HUMAN_REVIEW_REQUIRED');
  // 2026-12-19: a light guess in the empathy sentence is counted for the reviewer, not flagged;
  // a question that sets an unsaid feeling is still a review candidate.
  const guess = inspectExpressionQuestion('그럼 좀 긴장했겠어요. 그다음엔 어떻게 됐어요?', {
    scenario: statement,
    turnIndex: 1,
    history: [],
  });
  assert.equal(guess.observed.inferredEmotionLead, true);
  assert.deepEqual(guess.reviewCandidates, []);
  const leading = inspectExpressionQuestion('손이 떨렸네요. 많이 긴장했어요?', {
    scenario: statement,
    turnIndex: 1,
    history: [],
  });
  assert.equal(leading.observed.inferredEmotionLead, false);
  assert.ok(leading.reviewCandidates.includes('UNSAID_EMOTION_REVIEW'));
});
