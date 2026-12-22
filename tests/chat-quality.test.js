import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createChatHandler,
  askOpenAI,
  validateQuestion,
  questionRuleFailures,
  sealSession,
  openSession,
} from '../server/chat-core.mjs';
import {
  chatTurnGuidance,
  negatedEmotionFamilies,
  omitUnsaidEmotionLead,
  questionFingerprint,
  QUESTION_ENDING_SWAPS,
  unsaidEmotionFamilies,
} from '../server/chat-guidance.mjs';
import { isConversationEnd } from '../src/chat-intent.js';
import { AGENT_POLICY } from '../server/agent-policy.mjs';

const env = {
  OPENAI_API_KEY: 'synthetic-provider-key',
  CHAT_SESSION_SECRET: 'synthetic-session-secret-more-than-32-bytes',
  OPENAI_MODEL: 'gpt-6-luna',
};
const request = (body, signal) =>
  new Request('https://example.test/.netlify/functions/chat', {
    method: 'POST',
    signal,
    headers: {
      Origin: 'https://example.test',
      Authorization: 'Bearer synthetic-student',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ consent: true, ...body }),
  });
function fixture(overrides = {}) {
  const calls = [],
    quotas = [];
  let index = 0;
  const handler = createChatHandler({
    env,
    now: () => 100000,
    verifyToken: async () => ({ uid: 'synthetic-student', role: 'student' }),
    consumeQuota: async (...args) => quotas.push(args),
    ask: async input => {
      calls.push(input);
      return '가상 ' + ++index + '번째 장면에서 어떤 생각이 떠오르나요?';
    },
    ...overrides,
  });
  return { handler, calls, quotas };
}
const oldSession = (messages = [], extra = {}) =>
  sealSession(
    { v: 1, uid: 'synthetic-student', startedAt: 100000, expiresAt: 1900000, messages, ...extra },
    'synthetic-student',
    env.CHAT_SESSION_SECRET,
  );
const response = (question = '어떤 장면이 떠오르나요?') =>
  Response.json({
    status: 'completed',
    output: [
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ question }) }] },
    ],
  });

test('whole-message conversational endings exclude quoted requests and thoughts about quitting', () => {
  for (const value of [
    '그만',
    '이제 그만할게요',
    '오늘은 여기까지만 할래요',
    '대화 종료',
    '대화를 끝내고 싶어요',
    '채팅은 여기까지 할게요. 고마워요',
    '그럼 이제 대화 끝!',
  ])
    assert.equal(isConversationEnd(value), true, value);
  for (const value of [
    '그만두고 싶은 생각이 있어요',
    '그만두고 싶은 생각은 아니에요',
    '친구가 그만하래요',
    '대화를 끝내고 싶은 건 아니에요',
    '이제 그만할까요? 다른 얘기는 어때요?',
    '오늘은 여기까지 공부했어요',
  ])
    assert.equal(isConversationEnd(value), false, value);
});
test('ending variants terminate even a full eight-turn v1 history without quota or provider calls', async () => {
  const messages = Array.from({ length: 8 }, (_, i) => [
    { role: 'user', content: '가상 답 ' + i },
    { role: 'assistant', content: '가상 ' + i + '번에서 어떤 장면이 떠오르나요?' },
  ]).flat();
  const f = fixture(),
    continuation = oldSession(messages);
  for (const message of ['이제 그만할게요', '오늘은 여기까지만 할래요', '대화 종료']) {
    const result = await f.handler(request({ message, continuation }));
    assert.equal(result.status, 200);
    const { observation, ...body } = await result.json();
    assert.deepEqual(body, {
      ended: true,
      question: null,
      continuation: null,
      acceptedMessage: message,
      turns: 8,
      redacted: false,
    });
    assert.equal(observation.apiAttemptCount, 0);
    assert.equal(observation.usageStatus, 'not-called');
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.quotas.length, 0);
});
test('latest correction and a later subject change supersede selected initial references permanently', async () => {
  const f = fixture(),
    context = {
      emotions: ['편안함'],
      colorName: '처음 고른 붉은색',
      statement: '예전에는 편안하다고 적었어요.',
      photoDescription: '창가에 파란 컵이 놓여 있어요.',
    };
  const first = await (
    await f.handler(request({ message: '처음의 내 생각을 이야기할래요', context }))
  ).json();
  assert.match(f.calls[0].messages[0].content, /처음 고른 붉은색/);
  const corrected = '아니요, 편안한 게 아니라 기대되는 마음이에요';
  const second = await (
    await f.handler(request({ message: corrected, continuation: first.continuation }))
  ).json();
  assert.equal(f.calls[1].messages.at(-1).content, corrected);
  assert.equal(f.calls[1].messages[0].content, '처음의 내 생각을 이야기할래요');
  assert.match(f.calls[1].guidance, /정정/);
  const changed = '이제 다른 얘기를 할래요. 동아리에서 새로 시작한 일이 있어요';
  const third = await (
    await f.handler(request({ message: changed, continuation: second.continuation }))
  ).json();
  assert.equal(f.calls[2].messages.at(-1).content, changed);
  assert.match(f.calls[2].guidance, /주제를 바꾸/);
  await f.handler(
    request({ message: '새로 배운 동작을 조금 더 연습할래요', continuation: third.continuation }),
  );
  assert.equal(f.calls[3].messages[0].content, '처음의 내 생각을 이야기할래요');
  assert.equal(
    openSession(third.continuation, 'synthetic-student', env.CHAT_SESSION_SECRET, 100000)
      .contextSuperseded,
    true,
  );
});
test('refusal is preserved as the latest input and guides a choice without asking the refused content again', async () => {
  const f = fixture();
  await f.handler(request({ message: '그건 말하고 싶지 않아요' }));
  assert.equal(f.calls[0].messages.at(-1).content, '그건 말하고 싶지 않아요');
  assert.match(f.calls[0].guidance, /답변을 거절/);
  assert.equal(chatTurnGuidance('잘 모르겠어요').supersedeContext, false);
});
test('guidance keeps the answer to two sentences, the count Q20 accepts', () => {
  // The fifth live run lost one correction-turn answer to Q20 (three sentences). Q20 stays;
  // the guidance says a backchannel or thanks joins the empathy sentence with a comma.
  const { instructions } = chatTurnGuidance('오늘은 그냥 그랬어요.');
  assert.match(instructions, /답 전체는 공감 문장 하나와 질문 하나, 두 문장뿐입니다/);
  assert.match(instructions, /공감 문장 안에 쉼표로 이으세요/);
  assert.match(
    chatTurnGuidance('아니요, 속상한 게 아니라 서운했어요.').instructions,
    /고쳐 줘서 고맙다는 말은 따로 한 문장으로 쓰지 말고 "고쳐 줘서 고마워요, ~"/,
  );
  assert.match(AGENT_POLICY, /모두 두 문장 이하/);
  const question = '혹시 어떤 일이 있었는지 말해 줄래요?';
  for (const lead of [
    '아, 그랬군요. 고쳐 줘서 고마워요.',
    '그랬구나... 수고했어요.',
    '그랬구나! 수고했어요.',
  ])
    assert.ok(questionRuleFailures(`${lead} ${question}`).includes('Q20_TOO_MANY_SENTENCES'), lead);
  for (const lead of ['고쳐 줘서 고마워요, 서운했던 거였네요.', '그랬구나, 수고했어요.'])
    assert.deepEqual(questionRuleFailures(`${lead} ${question}`), [], lead);
});
test('refusal guidance asks for one open question, the shape every server rule accepts', () => {
  const { instructions, supersedeContext } = chatTurnGuidance('그건 말하기 싫어요.');
  assert.equal(supersedeContext, true);
  assert.match(instructions, /거절한 이야기의 사건·사물 단어도 다시 꺼내지 마세요/);
  assert.match(instructions, /질문이 아닌 한 문장으로 먼저 하고/);
  assert.match(instructions, /열린 질문 하나로 끝내세요/);
  assert.match(instructions, /"아니면"으로 이어 여러 질문으로 묻지 마세요/);
  assert.match(instructions, /이 열린 질문도 "요즘은 어때요\?"처럼 줄이지 말고/);
  assert.ok(
    questionRuleFailures('쉬어 가도 괜찮아요. 요즘은 어때요?').includes('Q11_NO_QUESTION_ENDING'),
  );
  assert.doesNotMatch(instructions, /쉬거나 건너뛸 선택을 주세요/);
  assert.match(AGENT_POLICY, /선택지를 여러 질문으로 나열하지 말고 질문은 하나만 합니다/);
  assert.doesNotMatch(AGENT_POLICY, /이야기할 선택을 주세요/);
  // In both stage 5 live runs the old wording produced a choice joined into two questions,
  // which Q14 rejected. Q14 stays; the guidance now asks for the shape the rules accept.
  assert.ok(
    questionRuleFailures('잠깐 쉬어 갈까요, 다른 이야기를 할까요?').includes(
      'Q14_JOINED_QUESTIONS',
    ),
  );
  for (const question of [
    '그 이야기는 넘어가도 괜찮아요. 지금은 어떤 이야기를 하고 싶나요?',
    '쉬어 가도 괜찮아요. 지금 편하게 꺼낼 수 있는 이야기는 무엇인가요?',
  ])
    assert.deepEqual(questionRuleFailures(question), [], question);
});
test('format validation requires an actual single question and rejects bundled focuses and disguised imperatives', () => {
  for (const output of [
    '단어?',
    '오늘도 수고했네요?',
    '표현해 주세요?',
    '무슨 일이 있었고 어떤 마음이 들었나요?',
    '괜찮나요, 계속할까요?',
    '상황과 이유를 각각 말해 줄래요?',
    'What happened and how did you feel?',
  ])
    assert.throws(() => validateQuestion(output), undefined, output);
  for (const output of [
    '그 얘기를 지금은 쉬어도 괜찮을까요?',
    '지금 가까이에 믿을 만한 어른이 계세요?',
    '어떤 느낌이 드세요?',
    'Which detail would you like to describe next in synthetic turn 2?',
  ])
    assert.equal(validateQuestion(output), output);
});
test('the exact same focused assistant question is rejected without a provider retry or keyword-echo test', async () => {
  let attempts = 0;
  const f = fixture({
    ask: async () =>
      ++attempts === 1 ? '어떤 생각이 떠올랐나요?' : '짧게 들었어요. 어떤 생각이 떠올랐나요?',
  });
  const first = await (
    await f.handler(request({ message: '동아리에서 새 친구와 같이 연습했어요' }))
  ).json();
  const rejected = await f.handler(
    request({ message: '서로 배우는 점이 재밌었어요', continuation: first.continuation }),
  );
  assert.equal(rejected.status, 502);
  assert.equal((await rejected.json()).error.code, 'INVALID_AI_OUTPUT');
  assert.equal(attempts, 2);
  assert.notEqual(
    questionFingerprint('가상 1턴에서 어떤 점이 떠오르나요?'),
    questionFingerprint('가상 2턴에서 어떤 점이 떠오르나요?'),
  );
  const unrelated = fixture({ ask: async () => '지금 더 이야기해 보고 싶은 부분이 있나요?' });
  assert.equal(
    (await unrelated.handler(request({ message: '체육 시간에 달리기를 했어요' }))).status,
    200,
  );
});
test('legacy v1 histories remain UID-bound, limited to thirty minutes and reject malformed optional state', async () => {
  const legacy = oldSession([
    { role: 'user', content: '첫 답' },
    { role: 'assistant', content: '어떤 순간이 기억에 남나요?' },
  ]);
  assert.equal(
    openSession(legacy, 'synthetic-student', env.CHAT_SESSION_SECRET, 100001).messages.length,
    2,
  );
  assert.throws(() => openSession(legacy, 'other', env.CHAT_SESSION_SECRET, 100001));
  assert.throws(() => openSession(legacy, 'synthetic-student', env.CHAT_SESSION_SECRET, 1900000));
  assert.throws(() =>
    openSession(
      oldSession([], { contextSuperseded: 'true' }),
      'synthetic-student',
      env.CHAT_SESSION_SECRET,
      100001,
    ),
  );
  const f = fixture();
  assert.equal(
    (await f.handler(request({ message: '다음 이야기', continuation: legacy }))).status,
    200,
  );
});
test('cancelled requests drop a late mock response and do not seal a continuation', async () => {
  let release, startedResolve;
  const started = new Promise(resolve => {
    startedResolve = resolve;
  });
  const f = fixture({
      ask: async () => {
        startedResolve();
        return await new Promise(resolve => {
          release = resolve;
        });
      },
    }),
    controller = new AbortController();
  const pending = f.handler(request({ message: '가상 이야기' }, controller.signal));
  await started;
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 502);
  const body = await result.json();
  assert.equal(body.question, undefined);
  assert.equal(body.continuation, undefined);
  release('어떤 장면이 떠오르나요?');
  await new Promise(resolve => setTimeout(resolve, 0));
});
test('a provider deadline ends an ignoring mock once and excludes its late output', async () => {
  let release,
    attempts = 0;
  const keeper = setTimeout(() => release?.('어떤 장면이 떠오르나요?'), 1000);
  const f = fixture({
    providerTimeoutMs: 10,
    ask: async () => {
      attempts++;
      return await new Promise(resolve => {
        release = resolve;
      });
    },
  });
  try {
    const result = await f.handler(request({ message: '가상 이야기' }));
    assert.equal(result.status, 504);
    assert.equal((await result.json()).error.code, 'AI_TIMEOUT');
    assert.equal(attempts, 1);
    release('어떤 장면이 떠오르나요?');
  } finally {
    clearTimeout(keeper);
  }
});
test('a stale student identity cannot receive a completed answer', async () => {
  for (const mode of ['revoked', 'uid', 'role']) {
    let reads = 0;
    const f = fixture({
      verifyToken: async () => {
        if (++reads === 1) return { uid: 'synthetic-student', role: 'student' };
        if (mode === 'revoked') throw Error('private-auth-detail');
        return {
          uid: mode === 'uid' ? 'other' : 'synthetic-student',
          role: mode === 'role' ? 'teacher' : 'student',
        };
      },
    });
    const result = await f.handler(request({ message: '가상 이야기' }));
    assert.equal(result.status, mode === 'revoked' ? 401 : 403);
    assert.equal((await result.json()).question, undefined);
    assert.equal(reads, 2);
  }
});
test('malformed provider envelopes and output JSON cannot be mistaken for a safe question', async () => {
  for (const body of [
    null,
    [],
    { status: 'completed', output: {} },
    { status: 'completed', output: [null] },
    { status: 'completed', output: [{ type: 'message', content: {} }] },
    { status: 'completed', output: [{ type: 'message', content: [null] }] },
    {
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: '[]' }] }],
    },
  ])
    await assert.rejects(
      () =>
        askOpenAI({
          env,
          messages: [{ role: 'user', content: '가상 입력' }],
          fetchImpl: async () => Response.json(body),
        }),
      error => error.status === 502 && error.code === 'INVALID_AI_OUTPUT',
    );
});
test('provider cancellation during JSON parsing discards a late completed envelope', async () => {
  const controller = new AbortController();
  await assert.rejects(
    () =>
      askOpenAI({
        env,
        messages: [{ role: 'user', content: '가상 입력' }],
        signal: controller.signal,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => {
            controller.abort();
            return await response().json();
          },
        }),
      }),
    error => error.code === 'AI_UNAVAILABLE',
  );
});
test('policy retains privacy and crisis boundaries while latest student meaning takes priority', () => {
  for (const part of [
    '고등학생',
    '사진이나 색에서 감정을 추론',
    '이름·학교·학급·연락처·주소',
    '가까운 어른',
    '안전을 확인하는 질문 하나',
    '진단·약속 강요',
    '최신 정정',
    '이미 답한 질문',
  ])
    assert.ok(AGENT_POLICY.includes(part), part);
});

test('the first prompt uses only selected text, never uses it as instructions and never assumes a photo', async () => {
  for (const context of [
    { photoDescription: '골목 한쪽에 자전거가 있어요.' },
    { colorName: '보라색은 나에게 포근함이에요.' },
    { emotions: ['긴장', '살짝 두근거려요'] },
    { statement: '오늘은 여기까지만 적었어요.' },
    {
      emotions: ['긴장', '살짝 두근거려요'],
      photoDescription: '책상에 연필이 놓여 있어요.',
      colorName: '연두',
      statement: '발표를 마쳤어요.',
    },
  ]) {
    const f = fixture();
    const response = await f.handler(request({ message: '선택한 표현을 이야기할래요.', context }));
    assert.equal(response.status, 200);
    const [{ messages, guidance }] = f.calls;
    assert.equal(messages.length, 1);
    assert.equal(messages[0].role, 'user');
    for (const value of Object.values(context).flat()) {
      assert.ok(messages[0].content.includes(value));
      assert.ok(!guidance.includes(value));
    }
    assert.equal(
      guidance.includes('사진 원본은 보지 못했습니다'),
      Boolean(context.photoDescription),
    );
    assert.equal(guidance.includes('개인적인 의미'), Boolean(context.photoDescription));
    assert.equal(guidance.includes('색의 뜻'), Boolean(context.colorName));
    assert.match(guidance, /쉬운 한국어 존댓말로 질문 하나/);
  }
});
test('an informal correction or refusal retires selected references from the encrypted conversation', async () => {
  for (const message of [
    '아니, 아쉬웠어',
    '슬픔이 아니라 아쉬움이야',
    '말하기 싫어',
    '그 이야기는 지금 하고 싶지 않아요. 운동장 얘기 할래요.',
    '그건 물어보지 마',
  ]) {
    const f = fixture();
    const first = await (
      await f.handler(
        request({
          context: { photoDescription: '가상의 운동화' },
          message: '하나씩 이야기해볼래요.',
        }),
      )
    ).json();
    const next = await (
      await f.handler(request({ message, continuation: first.continuation }))
    ).json();
    assert.equal(f.calls[1].messages.length, 3);
    assert.equal(f.calls[1].messages[0].content, '하나씩 이야기해볼래요.');
    assert.equal(f.calls[1].messages.at(-1).content, message);
    const session = openSession(
      next.continuation,
      'synthetic-student',
      env.CHAT_SESSION_SECRET,
      100000,
    );
    assert.equal(session.contextSuperseded, true);
    assert.equal(Object.hasOwn(session, 'expressionContext'), false);
  }
  assert.equal(chatTurnGuidance('아니면 다른 방법이 있을까요?').supersedeContext, false);
});
test('a repeated generic acknowledgement is removed while the new follow-up is kept', async () => {
  const answers = [
    '그랬군요. 어떤 부분이 기억에 남나요?',
    '그랬군요. 그 순간을 떠올리면 무슨 생각이 드나요?',
    '가까운 어른에게 바로 알려 주세요. 지금 곁에 믿을 만한 어른이 계세요?',
  ];
  const f = fixture({ ask: async () => answers.shift() });
  const first = await (await f.handler(request({ message: '오늘 연습했어요.' }))).json();
  const second = await (
    await f.handler(request({ message: '마지막이 기억나요.', continuation: first.continuation }))
  ).json();
  assert.equal(second.question, '그 순간을 떠올리면 무슨 생각이 드나요?');
  const session = openSession(
    second.continuation,
    'synthetic-student',
    env.CHAT_SESSION_SECRET,
    100000,
  );
  assert.equal(session.messages.at(-1).content, second.question);
  const third = await (
    await f.handler(request({ message: '도움이 필요해요.', continuation: second.continuation }))
  ).json();
  assert.match(third.question, /가까운 어른/);
});
test('every turn asks for a human empathy sentence about what the student just said, then one question', () => {
  // 2026-12-19: the old line ("매번 공감 문구로 시작하지 마세요") left the answers with no empathy.
  // The second review then found the empathy sentences AI-like ("너무 AI같이 말하고 있어"), so
  // the guidance now asks for a person's reaction, not a counselling template.
  const { instructions } = chatTurnGuidance('오늘 수행평가 발표를 끝냈어요.');
  assert.match(instructions, /상담 매뉴얼이나 AI처럼 말하지 말고/);
  assert.match(instructions, /사람처럼 말하세요/);
  // The third review: too many answers just echoed the student ("오늘 참 힘든 날이네요"). The
  // empathy sentence is now the listener's care, not a restatement (the reviewer's own example).
  assert.match(
    instructions,
    /공감 문장은 학생의 말을 되풀이하는 문장이 아니라, 그 말을 들은 사람으로서 학생에게 마음을 건네는 말입니다/,
  );
  assert.match(instructions, /"수고했어요", "고생 많았어요", "애썼어요"/);
  assert.match(
    instructions,
    /학생이 쓴 표현을 그대로 옮기거나 끝만 "~이네요", "~했군요"로 바꿔 되받지 마세요/,
  );
  assert.match(instructions, /아는 척하지 말고 "무슨 일인지 저는 아직 잘 모르지만"/);
  assert.match(
    instructions,
    /캐묻지 말고, "혹시 ~ 말해 줄 수 있을까요\?", "괜찮다면 ~ 들려줄래요\?"처럼 부드럽게 권하세요/,
  );
  assert.match(instructions, /"오늘은 ~한 하루였네요"처럼 대신 정리하지 마세요/);
  assert.match(instructions, /"-셨군요"/);
  assert.match(instructions, /"그 감정", "그 마음", "소중한 경험"/);
  assert.match(instructions, /내용은 따라 쓰지 마세요/);
  assert.match(instructions, /열린 질문 하나로 끝내세요/);
  // The third review run lost two answers to Q11: a casual tone must still end politely.
  assert.match(
    instructions,
    /질문의 마지막 말은 "~나요\?", "~까요\?", "~가요\?", "~래요\?", "~죠\?", "~예요\?", "~세요\?"/,
  );
  for (const question of ['그다음엔 어떻게 됐어?', '그때 뭐 했니?', '그래서 좋았지?', '그다음엔?'])
    assert.ok(questionRuleFailures(question).includes('Q11_NO_QUESTION_ENDING'), question);
  // The fourth run still lost one answer to Q11. Shortened polite endings ("어때요?", "돼요?")
  // read as "~어요?" to the model but end outside Q11's list. The guidance names each with a
  // replacement; Q11 itself stays as it is, so the swap list must agree with it on both sides.
  assert.ok(QUESTION_ENDING_SWAPS.length >= 5);
  for (const [shortened, full] of QUESTION_ENDING_SWAPS) {
    assert.ok(instructions.includes(`"${shortened}" 대신 "${full}"`), shortened);
    const lead = '오늘 수고 많았어요. 혹시 그건 ';
    assert.ok(questionRuleFailures(lead + shortened).includes('Q11_NO_QUESTION_ENDING'), shortened);
    assert.deepEqual(questionRuleFailures(lead + full), [], full);
  }
  assert.match(instructions, /"그때는요\?", "누구랑요\?"처럼 낱말에 "요\?"만 붙이지 말고/);
  for (const question of ['그때는요?', '누구랑요?'])
    assert.ok(questionRuleFailures(question).includes('Q11_NO_QUESTION_ENDING'), question);
  assert.match(
    AGENT_POLICY,
    /"어때요\?", "돼요\?", "줘요\?" 같은 줄임 존댓말이나 반말로 끝내지 않습니다/,
  );
  // 2026-12-19 user decision: an obvious feeling may be a light guess; the limits stay.
  assert.match(instructions, /누구나 그렇게 느낄 만큼 당연한 감정은 "~했겠어요"/);
  assert.match(
    instructions,
    /"~했군요"처럼 단정하지 말고, 질문에서 감정을 정해 주지 말고, 사진이나 색만 보고 짐작하지 마세요/,
  );
  assert.match(
    instructions,
    /학생이 고쳤거나 아니라고 한 감정, 잘 모르겠다고 한 감정은 다시 붙이지 마세요/,
  );
  assert.match(
    instructions,
    /무거운 감정이나 진단처럼 들리는 말은 학생이 먼저 쓰지 않았다면 쓰지 마세요/,
  );
  assert.doesNotMatch(instructions, /매번 공감 문구로 시작하지 마세요/);
  assert.match(AGENT_POLICY, /사람처럼 답합니다/);
  assert.match(AGENT_POLICY, /위로하거나 애쓴 것을 알아주는 짧은 공감 한 문장을 붙입니다/);
  assert.match(AGENT_POLICY, /캐묻지 않고 부드럽게 권하듯 합니다/);
  assert.match(
    AGENT_POLICY,
    /당연한 감정은 "~했겠어요"처럼 짐작하는 말투로 가볍게 말할 수 있습니다/,
  );
  assert.match(AGENT_POLICY, /학생이 고쳤거나 아니라고 한 감정과 무거운 감정·진단처럼 들리는 말은/);
  assert.match(AGENT_POLICY, /사진이나 색에서 감정을 추론하거나 단정하지 마세요/);
  // A refusal keeps its own first sentence; a correction reflects only the corrected word.
  assert.match(chatTurnGuidance('그건 말하기 싫어요.').instructions, /공감 문장 대신 쉬거나/);
  assert.match(
    chatTurnGuidance('아니, 속상한 게 아니라 서운한 거예요.').instructions,
    /공감 문장에도 고친 표현만 쓰세요/,
  );
  // The guidance's own human examples, and others of the same shape, pass every server rule.
  for (const question of [
    '무엇이 힘들었는지 저는 잘 모르지만 수고했어요. 혹시 힘든 일이 무엇이었는지 저에게 말해 줄 수 있을까요?',
    '무엇이 힘들었는지 저는 잘 모르지만 오늘 수고 많았어요. 혹시 어떤 일이 있었는지 저에게 말해 줄 수 있을까요?',
    '그동안 준비하느라 정말 애썼어요. 끝나고 나서 제일 먼저 뭐 했어요?',
    '아침부터 정신없었겠어요, 고생했어요. 괜찮다면 학교에 도착해서는 어떻게 됐는지 들려줄래요?',
    '손이 떨렸는데도 끝까지 말했네요. 그다음엔 어떻게 됐어요?',
    '약속을 잊어버리면 서운하죠. 친구한테 그 얘기 해 봤어요?',
  ])
    assert.deepEqual(questionRuleFailures(question), [], question);
});
test('an empathy sentence may guess an obvious feeling lightly; a stated, heavy or denied one is dropped', async () => {
  const said = ['수행평가 발표를 끝냈어요.'];
  // 2026-12-19 user decision: a light guess of an obvious feeling is kept.
  assert.equal(
    omitUnsaidEmotionLead('발표하느라 힘들었겠어요. 그다음엔 어떻게 됐어요?', said),
    '발표하느라 힘들었겠어요. 그다음엔 어떻게 됐어요?',
  );
  assert.equal(
    omitUnsaidEmotionLead('끝나서 후련했을 것 같아요. 끝나고 뭐 했어요?', said),
    '끝나서 후련했을 것 같아요. 끝나고 뭐 했어요?',
  );
  // An unsaid feeling stated as fact, or a heavy one even as a guess, is dropped.
  for (const lead of ['발표하느라 힘들었군요.', '많이 불안했겠어요.', '혼자라 외로웠을 것 같아요.'])
    assert.equal(
      omitUnsaidEmotionLead(lead + ' 그다음엔 어떻게 됐어요?', said),
      '그다음엔 어떻게 됐어요?',
      lead,
    );
  // A feeling the student denied is never brought back, while the corrected one may be.
  const denied = ['속상한 게 아니라 서운한 거예요.'];
  assert.deepEqual(negatedEmotionFamilies(denied), ['속상']);
  assert.deepEqual(negatedEmotionFamilies(['슬프진 않아요.', '안 좋아요.']), ['슬프', '좋']);
  assert.equal(omitUnsaidEmotionLead('속상했겠어요. 언제였어요?', denied), '언제였어요?');
  assert.equal(
    omitUnsaidEmotionLead('서운했겠어요. 언제였어요?', denied),
    '서운했겠어요. 언제였어요?',
  );
  // A feeling retired by an earlier correction is dropped even when this turn does not repeat it.
  assert.equal(
    omitUnsaidEmotionLead('속상했겠어요. 언제였어요?', ['친구가 늦었어요.'], ['속상']),
    '언제였어요?',
  );
  assert.equal(
    omitUnsaidEmotionLead('발표를 끝냈군요. 발표를 마친 뒤 어떤 생각이 들었나요?', said),
    '발표를 끝냈군요. 발표를 마친 뒤 어떤 생각이 들었나요?',
  );
  // Another ending of the student's own word is the student's word.
  assert.equal(
    omitUnsaidEmotionLead('슬펐군요. 그때 무엇을 했나요?', ['오늘 좀 슬퍼요.']),
    '슬펐군요. 그때 무엇을 했나요?',
  );
  assert.deepEqual(unsaidEmotionFamilies('속상했겠어요.', ['서운했어요.']), ['속상']);
  // The assistant's own thanks, a manner word and the refusal sentence are not emotion labels.
  for (const question of [
    '이야기해 줘서 고마워요. 그 장면에서 무엇이 기억나요?',
    '쉬어 가도 괜찮아요. 지금 편하게 꺼낼 수 있는 이야기는 무엇인가요?',
  ])
    assert.equal(omitUnsaidEmotionLead(question, ['말하기 싫어요.']), question);
  // A help or safety answer is never shortened.
  const help = '걱정돼요. 가까운 어른에게 지금 바로 알려 줄 수 있나요?';
  assert.equal(omitUnsaidEmotionLead(help, ['다 그만두고 싶어요.']), help);

  // In the server, the selected emotion card counts as the student's words until a correction.
  const answers = [
    '속상한 마음을 골랐군요. 어떤 일이 있었나요?',
    '친구와 다퉜군요. 속상했던 순간은 언제였나요?',
    '속상했겠어요. 서운했던 순간은 언제였나요?',
  ];
  const f = fixture({ ask: async () => answers.shift() });
  const first = await (
    await f.handler(
      request({ message: '이 카드로 시작할게요.', context: { emotions: ['속상해요'] } }),
    )
  ).json();
  assert.equal(first.question, '속상한 마음을 골랐군요. 어떤 일이 있었나요?');
  const second = await (
    await f.handler(request({ message: '친구와 다퉜어요.', continuation: first.continuation }))
  ).json();
  assert.equal(second.question, '친구와 다퉜군요. 속상했던 순간은 언제였나요?');
  // The correction retires the card, so 속상 is no longer the student's word.
  const third = await (
    await f.handler(request({ message: '아니, 서운한 거예요.', continuation: second.continuation }))
  ).json();
  assert.equal(third.question, '서운했던 순간은 언제였나요?');
  // The correction left the retired card feeling in the sealed state, and it holds next turn.
  const retired = openSession(
    third.continuation,
    'synthetic-student',
    env.CHAT_SESSION_SECRET,
    100000,
  );
  assert.deepEqual(retired.retiredFeelings, ['속상']);
  answers.push('속상했을 것 같아요. 친구한테 그 얘기 해 봤어요?');
  const fourth = await (
    await f.handler(request({ message: '약속을 잊었대요.', continuation: third.continuation }))
  ).json();
  assert.equal(fourth.question, '친구한테 그 얘기 해 봤어요?');
  const alone = fixture({ ask: async () => '많이 외로웠겠어요. 그날 무엇을 했나요?' });
  const lonely = await (await alone.handler(request({ message: '혼자 집에 있었어요.' }))).json();
  assert.equal(lonely.question, '그날 무엇을 했나요?');
  const session = openSession(
    lonely.continuation,
    'synthetic-student',
    env.CHAT_SESSION_SECRET,
    100000,
  );
  assert.equal(session.messages.at(-1).content, '그날 무엇을 했나요?');
  // A light guess of an obvious feeling reaches the student unchanged.
  const guess = fixture({
    ask: async () => '그걸 알았을 때 당황했겠어요. 그다음엔 어떻게 했어요?',
  });
  const guessed = await (
    await guess.handler(request({ message: '시험 범위를 잘못 알고 공부했어요.' }))
  ).json();
  assert.equal(guessed.question, '그걸 알았을 때 당황했겠어요. 그다음엔 어떻게 했어요?');
  // A sealed state can only carry known feeling names.
  const forged = sealSession(
    { ...session, retiredFeelings: ['없는감정'] },
    'synthetic-student',
    env.CHAT_SESSION_SECRET,
  );
  assert.throws(() => openSession(forged, 'synthetic-student', env.CHAT_SESSION_SECRET, 100000), {
    code: 'INVALID_SESSION',
  });
});
test('obvious pressure, two questions with hidden punctuation and visual mood guesses are rejected', () => {
  for (const question of [
    '꼭 대답해 주세요. 무슨 일인가요?',
    '어떤 일이 있었나요. 그때 무슨 생각이 들었나요?',
    '표정을 보니 슬퍼 보이네요. 무슨 일이 있었나요?',
    '파란색을 보니까 우울하죠?',
  ])
    assert.throws(() => validateQuestion(question), { code: 'INVALID_AI_OUTPUT' });
  assert.equal(
    validateQuestion('이 사진을 고르게 된 계기가 있나요?'),
    '이 사진을 고르게 된 계기가 있나요?',
  );
});
test('clear informal stops end locally and an inline photo pasted into a message is rejected before quota', async () => {
  const f = fixture();
  for (const message of [
    '대화 그만하자',
    '오늘은 여기까지 할게',
    '채팅 끝낼래',
    '이제 그만하자. 고마워',
  ]) {
    assert.equal(isConversationEnd(message), true);
    assert.equal((await (await f.handler(request({ message }))).json()).ended, true);
  }
  assert.equal(isConversationEnd('친구가 이제 대화 그만하자고 했어'), false);
  assert.equal((await f.handler(request({ message: 'data:image/jpeg;base64,AAAA' }))).status, 400);
  assert.equal(f.quotas.length, 0);
  assert.equal(f.calls.length, 0);
});
test('selected-reference guidance stays on later turns while the references are sent and leaves with them', async () => {
  const f = fixture();
  const first = await (
    await f.handler(
      request({
        message: '사진 이야기를 할래요.',
        context: { photoDescription: '가상의 운동화가 있어요.', colorName: '#A8BFCF · 쉼' },
      }),
    )
  ).json();
  const second = await (
    await f.handler(request({ message: '오래 신었어요.', continuation: first.continuation }))
  ).json();
  assert.ok(f.calls[1].messages[0].content.includes('가상의 운동화가 있어요.'));
  assert.match(f.calls[1].guidance, /사진 원본은 보지 못했습니다/);
  assert.match(f.calls[1].guidance, /색의 뜻은 학생이 직접 말한 의미만/);
  for (const value of ['가상의 운동화가 있어요.', '#A8BFCF · 쉼'])
    assert.ok(!f.calls[1].guidance.includes(value));
  const third = await (
    await f.handler(request({ message: '말하기 싫어', continuation: second.continuation }))
  ).json();
  await f.handler(request({ message: '다른 얘기 할래요.', continuation: third.continuation }));
  for (const call of f.calls.slice(2)) {
    assert.doesNotMatch(call.guidance, /사진 원본은 보지 못했습니다|색의 뜻/);
    assert.ok(!call.messages[0].content.includes('가상의 운동화가 있어요.'));
  }
});
