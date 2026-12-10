import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatController } from '../src/chat.js';
import { isConversationEnd } from '../src/chat-intent.js';
import { CHAT_QUALITY_SCENARIOS, CHAT_QUALITY_RUBRIC } from './fixtures/chat-quality-scenarios.js';

const reply = (message, turn = 1, patch = {}) =>
  Response.json({
    question: `이야기 ${turn}에서 더 나누고 싶은 점은 무엇인가요?`,
    acceptedMessage: message,
    continuation: `synthetic-session-${turn}`,
    turns: turn,
    remaining: 8 - turn,
    ...patch,
  });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('different follow-up questions allow the same uncertain student answer', async () => {
  const requests = [];
  const chat = createChatController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      return reply(body.message, requests.length);
    },
  });
  chat.setConsent(true);
  for (let i = 0; i < 2; i++) {
    chat.setDraft('모르겠어요');
    await chat.send();
  }
  assert.equal(requests.length, 2);
  assert.equal(requests[1].continuation, 'synthetic-session-1');
  assert.equal(chat.state.turns, 2);
  assert.equal(chat.state.messages.length, 4);
  assert.equal(chat.state.error, '');
});

test('cancelled request cannot insert a phantom turn and retry retains the acknowledged context', async () => {
  let release;
  const requests = [];
  const chat = createChatController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      return requests.length === 2
        ? new Promise(resolve => {
            release = () => resolve(reply(body.message, 2));
          })
        : reply(body.message, requests.length === 1 ? 1 : 2);
    },
  });
  chat.setConsent(true);
  chat.setDraft('시험이 부담돼요');
  await chat.send();
  chat.setDraft('결과보다 발표가 걱정돼요');
  const pending = chat.send();
  await tick();
  await chat.send();
  assert.equal(requests.length, 2);
  chat.cancel();
  release();
  await pending;
  assert.equal(chat.state.turns, 1);
  assert.equal(chat.state.draft, '결과보다 발표가 걱정돼요');
  await chat.send();
  assert.equal(requests[2].continuation, requests[1].continuation);
  assert.equal(chat.state.turns, 2);
  assert.equal(chat.state.messages.length, 4);
});

test('polite typed end clears selected context and continuation without token or network access', async () => {
  let tokens = 0,
    calls = 0;
  const chat = createChatController({
    getToken: async () => {
      tokens++;
      return 'synthetic-token';
    },
    fetchImpl: async () => {
      calls++;
      return reply('가상 이야기');
    },
  });
  chat.setConsent(true);
  chat.setExpressionContext({ emotions: ['설렘'], photoDescription: '학생이 확인한 가상 풍경' });
  chat.setDraft('오늘은 여기까지만 할래요.');
  await chat.send();
  assert.equal(chat.state.ended, true);
  assert.equal(chat.state.consent, true);
  assert.deepEqual(chat.state.messages, []);
  assert.equal(chat.state.expressionContext, null);
  assert.equal(chat.state.continuation, '');
  assert.equal(tokens, 0);
  assert.equal(calls, 0);
});

test('typed end remains available to the controller after the eight-turn limit', async () => {
  let calls = 0;
  const chat = createChatController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => reply(JSON.parse(options.body).message, ++calls),
  });
  chat.setConsent(true);
  for (let i = 0; i < 8; i++) {
    chat.setDraft(`가상 이야기 ${i}`);
    await chat.send();
  }
  assert.equal(chat.state.remaining, 0);
  chat.setDraft('이제 그만할게요');
  await chat.send();
  assert.equal(calls, 8);
  assert.equal(chat.state.ended, true);
  assert.deepEqual(chat.state.messages, []);
});

test('giving up an activity, negation and quoted speech are not mistaken for ending this conversation', () => {
  for (const text of [
    '공부를 그만두고 싶어요',
    '그만두고 싶은 건 아니에요',
    '친구가 그만하래요',
    '대화를 끝내고 싶지는 않아요',
  ])
    assert.equal(isConversationEnd(text), false, text);
});

test('account reset while token acquisition is pending prevents any request with the old account', async () => {
  let release,
    calls = 0;
  const chat = createChatController({
    getToken: () =>
      new Promise(resolve => {
        release = resolve;
      }),
    fetchImpl: async () => {
      calls++;
      return reply('stale');
    },
  });
  chat.setConsent(true);
  chat.setDraft('가상 이야기');
  const pending = chat.send();
  chat.reset();
  release('old-synthetic-token');
  await pending;
  assert.equal(calls, 0);
  assert.equal(chat.state.consent, false);
  assert.deepEqual(chat.state.messages, []);
});

test('selected expression is sent only initially; a later correction is the next user message', async () => {
  const requests = [];
  const chat = createChatController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      return reply(body.message, requests.length);
    },
  });
  chat.setConsent(true);
  chat.setExpressionContext({
    colorName: '파랑',
    emotions: ['슬픔'],
    statement: '가상 표현',
    photoDescription: '확인한 풍경',
  });
  chat.setDraft('처음에는 슬픈 줄 알았어요');
  await chat.send();
  chat.setDraft('슬픔이 아니라 아쉬움이에요');
  await chat.send();
  assert.equal(requests[0].context.emotions[0], '슬픔');
  assert.equal(Object.hasOwn(requests[1], 'context'), false);
  assert.equal(requests[1].message, '슬픔이 아니라 아쉬움이에요');
  assert.equal(requests[1].continuation, 'synthetic-session-1');
  assert.equal(chat.state.expressionContext, null);
});

test('malformed response cannot replace a valid continuation or append unacknowledged turns', async () => {
  let bad = null;
  const chat = createChatController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) =>
      reply(JSON.parse(options.body).message, bad ? 2 : 1, bad || {}),
  });
  chat.setConsent(true);
  chat.setDraft('첫 이야기');
  await chat.send();
  for (const patch of [
    { question: '' },
    { question: '가'.repeat(181) },
    { continuation: '' },
    { acceptedMessage: '' },
    { turns: 4, remaining: 4 },
    { turns: 2, remaining: 99 },
  ]) {
    bad = patch;
    chat.setDraft('이어서 하는 이야기');
    await chat.send();
    assert.equal(chat.state.messages.length, 2);
    assert.equal(chat.state.continuation, 'synthetic-session-1');
    assert.equal(chat.state.turns, 1);
    assert.equal(chat.state.draft, '이어서 하는 이야기');
    assert.match(chat.state.error, /AI 응답/);
  }
});

test('synthetic evaluation fixtures cover eight conversations and are immutable criteria, not model scores', () => {
  assert.equal(CHAT_QUALITY_SCENARIOS.length, 8);
  assert.equal(new Set(CHAT_QUALITY_SCENARIOS.map(s => s.id)).size, 8);
  assert.ok(CHAT_QUALITY_RUBRIC);
  for (const scenario of CHAT_QUALITY_SCENARIOS) {
    assert.equal(scenario.synthetic, true);
    assert.equal(scenario.turns.length, 3);
    assert.ok(Object.isFrozen(scenario));
    for (const turn of scenario.turns) {
      assert.ok(turn.user);
      assert.ok(turn.desiredFollowUp.length);
      assert.ok(turn.unacceptable.length);
      assert.equal(Object.hasOwn(turn, 'score'), false);
    }
  }
});
