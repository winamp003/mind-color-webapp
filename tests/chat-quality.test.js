import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createChatHandler,
  askOpenAI,
  validateQuestion,
  sealSession,
  openSession,
} from '../server/chat-core.mjs';
import { chatTurnGuidance, questionFingerprint } from '../server/chat-guidance.mjs';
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
