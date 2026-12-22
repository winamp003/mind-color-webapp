import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifySummary,
  summaryInput,
  SUMMARY_FORMAT,
  SUMMARY_POLICY,
} from '../server/mind-summary.mjs';
import { createChatHandler, openSession } from '../server/chat-core.mjs';

const conversation = (...turns) => ({
  messages: turns.flatMap(([student, question]) => [
    { role: 'user', content: student },
    { role: 'assistant', content: question },
  ]),
});
const empty = { text: '', evidence: '' };
const raw = patch => ({
  mainEmotions: [],
  otherEmotions: [],
  situation: empty,
  wish: empty,
  summary: empty,
  ...patch,
});

test('only fields quoted from the student survive; the rest are listed as missing', () => {
  const state = conversation(
    ['시험이 끝나서 후련했어요. 그런데 결과가 걱정돼요', '결과를 기다리는 동안 어떤가요?'],
    ['친구랑 같이 떡볶이 먹으면서 쉬고 싶어요', '그 시간이 생기면 어떤 점이 좋을까요?'],
  );
  const result = verifySummary(
    raw({
      mainEmotions: [{ word: '후련', evidence: '시험이 끝나서 후련했어요' }],
      otherEmotions: [
        { word: '걱정', evidence: '결과가 걱정돼요' },
        { word: '불안', evidence: '결과가 걱정돼요' },
        { word: '기대', evidence: '친구가 기대돼요' },
      ],
      situation: { text: '시험이 끝났지만 결과가 걱정돼요', evidence: '결과가 걱정돼요' },
      wish: {
        text: '친구랑 떡볶이 먹으면서 쉬고 싶어요',
        evidence: '친구랑 같이 떡볶이 먹으면서 쉬고 싶어요',
      },
      summary: {
        text: '시험이 끝나서 후련했지만 결과가 걱정돼요. 친구랑 쉬고 싶어요',
        evidence: '시험이 끝나서 후련했어요',
      },
    }),
    state,
  );
  assert.deepEqual(result.summary.mainEmotions, ['후련']);
  assert.deepEqual(
    result.summary.otherEmotions,
    ['걱정'],
    'unsaid 불안 and unquoted 기대 are dropped',
  );
  assert.equal(result.summary.wish, '친구랑 떡볶이 먹으면서 쉬고 싶어요');
  assert.ok(result.summary.summary.startsWith('시험이 끝나서'));
  // Words that only the AI question used ("기다리는") do not count as the student's.
  const borrowed = verifySummary(
    raw({ situation: { text: '결과를 기다리는 중이에요', evidence: '결과가 걱정돼요' } }),
    state,
  );
  assert.equal(borrowed.summary.situation, '');
  assert.equal(result.dropped, 2);
  assert.deepEqual(result.missing, []);
});

test('an unsaid emotion, diagnosis, question or unquoted evidence empties the field', () => {
  const state = conversation(['오늘은 그냥 그랬어요. 집에 일찍 갔어요', '집에서는 무엇을 했나요?']);
  const result = verifySummary(
    raw({
      mainEmotions: [{ word: '우울', evidence: '오늘은 그냥 그랬어요' }],
      situation: { text: '집에 일찍 가서 외로웠어요', evidence: '집에 일찍 갔어요' },
      wish: { text: '집에서 쉬고 싶나요?', evidence: '집에 일찍 갔어요' },
      summary: { text: '우울증일 수 있어요', evidence: '오늘은 그냥 그랬어요' },
    }),
    state,
  );
  assert.deepEqual(result.summary, {
    mainEmotions: [],
    otherEmotions: [],
    situation: '',
    wish: '',
    summary: '',
  });
  assert.deepEqual(result.missing, [
    'mainEmotions',
    'otherEmotions',
    'situation',
    'wish',
    'summary',
  ]);
  assert.equal(result.dropped, 4);
  const invented = verifySummary(
    raw({ situation: { text: '친구와 크게 다투었어요', evidence: '친구와 크게 다투었어요' } }),
    state,
  );
  assert.equal(invented.summary.situation, '', 'evidence must be the student’s own words');
});

test('selected expressions count as the student’s words; a photo description or superseded selection does not', () => {
  const base = {
    ...conversation(['이 색이 오늘 같아요', '그 색은 어떤 하루였나요?']),
    expressionContext: {
      emotions: ['설렘'],
      colorName: '연한 노랑',
      photoDescription: '창가에 화분과 책이 놓여 있어요.',
    },
  };
  const selected = verifySummary(
    raw({
      mainEmotions: [{ word: '설렘', evidence: '설렘' }],
      situation: { text: '창가에 화분이 있어요', evidence: '창가에 화분과 책이 놓여 있어요.' },
    }),
    base,
  );
  assert.deepEqual(selected.summary.mainEmotions, ['설렘']);
  assert.equal(
    selected.summary.situation,
    '',
    'a confirmed photo description is not the student’s words',
  );
  const superseded = verifySummary(raw({ mainEmotions: [{ word: '설렘', evidence: '설렘' }] }), {
    ...base,
    contextSuperseded: true,
  });
  assert.deepEqual(superseded.summary.mainEmotions, []);
  const input = JSON.parse(summaryInput(base)[0].content.split('\n')[1]);
  assert.deepEqual(input.studentSelected, { emotions: ['설렘'], colorName: '연한 노랑' });
  assert.deepEqual(
    input.conversation.map(turn => turn.speaker),
    ['student', 'ai-question'],
  );
  assert.throws(() => verifySummary(raw({ extra: 'x' }), base));
  assert.throws(() => verifySummary(null, base));
});

test('the summary format and policy never ask the provider for a colour or a question', () => {
  assert.deepEqual(SUMMARY_FORMAT.schema.required, [
    'mainEmotions',
    'otherEmotions',
    'situation',
    'wish',
    'summary',
  ]);
  assert.ok(!Object.keys(SUMMARY_FORMAT.schema.properties).some(key => /colou?r/i.test(key)));
  assert.match(SUMMARY_POLICY, /짐작해 채우지 마세요/);
  assert.match(SUMMARY_POLICY, /물음표를 쓰지 않습니다/);
  // The evidence check below stays as strict as it is; the guidance tells the provider how
  // to meet it instead of the check being loosened.
  assert.match(SUMMARY_POLICY, /student 문장 하나나 studentSelected 값 하나에서 이어진 부분만/);
  assert.match(SUMMARY_POLICY, /서로 다른 문장을 이어 붙이거나 줄이거나 바꾸지 마세요/);
  assert.match(SUMMARY_POLICY, /학생 말투\(1인칭 존댓말\)/);
  assert.match(SUMMARY_POLICY, /3인칭이나 "~했다" 같은 서술체로 바꾸지 말고/);
});

test('evidence joined across student messages or a third-person rewrite still empties the field', () => {
  const state = conversation(
    ['오늘 체육 시간에 피구를 했어요.', '그 시간에 어떤 장면이 기억에 남나요?'],
    ['공을 세 번이나 피했어요.', '그다음에는 어떤 일이 있었나요?'],
  );
  const situation = value => verifySummary(raw({ situation: value }), state);
  // Evidence from one message is kept, even when the text brings two of the student's facts together.
  for (const value of [
    { text: '체육 시간에 피구를 했어요.', evidence: '오늘 체육 시간에 피구를 했어요' },
    { text: '체육 시간 피구에서 공을 세 번이나 피했어요.', evidence: '공을 세 번이나 피했어요' },
  ]) {
    const result = situation(value);
    assert.equal(result.summary.situation, value.text);
    assert.equal(result.dropped, 0);
  }
  for (const value of [
    {
      text: '체육 시간에 피구를 하며 공을 세 번 피했어요.',
      evidence: '오늘 체육 시간에 피구를 했어요. 공을 세 번이나 피했어요',
    },
    {
      text: '학생은 체육 시간에 피구를 하며 공을 세 번 피했다.',
      evidence: '공을 세 번이나 피했어요',
    },
  ]) {
    const result = situation(value);
    assert.equal(result.summary.situation, '');
    assert.equal(result.dropped, 1);
    assert.ok(result.missing.includes('situation'));
  }
});

const secret = 'unit-test-only-secret-longer-than-32-bytes';
const env = { OPENAI_API_KEY: 'unit-test-placeholder', CHAT_SESSION_SECRET: secret };
const request = (body, token = 'student-a') =>
  new Request('https://example.test/.netlify/functions/chat', {
    method: 'POST',
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(body),
  });
function setup(summary) {
  const calls = [],
    quotas = [];
  const handler = createChatHandler({
    env,
    now: () => 0,
    verifyToken: async token => ({
      uid: token,
      role: token.startsWith('teacher') ? 'teacher' : 'student',
    }),
    consumeQuota: async uid => quotas.push(uid),
    ask: async options => {
      calls.push(options);
      if (options.format?.name === 'mind_color_summary') {
        if (typeof summary === 'function') return summary(options);
        return options.readOutput(summary);
      }
      return '그때 어떤 생각이 들었나요?';
    },
  });
  const send = async (body, token) => {
    const response = await handler(request(body, token));
    return { status: response.status, body: await response.json() };
  };
  return { send, calls, quotas };
}

test('summary mode reads the sealed conversation, verifies it and leaves the conversation unchanged', async () => {
  const { send, calls, quotas } = setup(
    raw({
      mainEmotions: [{ word: '뿌듯', evidence: '발표를 끝내서 뿌듯했어요' }],
      summary: { text: '발표를 끝내서 뿌듯했어요', evidence: '발표를 끝내서 뿌듯했어요' },
      wish: { text: '칭찬받고 싶어요', evidence: '발표를 끝내서 뿌듯했어요' },
    }),
  );
  const chat = await send({ message: '발표를 끝내서 뿌듯했어요', consent: true });
  assert.equal(chat.status, 200);
  const before = openSession(chat.body.continuation, 'student-a', secret, 0);
  const result = await send({
    mode: 'summary',
    consent: true,
    continuation: chat.body.continuation,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.summary, {
    mainEmotions: ['뿌듯'],
    otherEmotions: [],
    situation: '',
    wish: '',
    summary: '발표를 끝내서 뿌듯했어요',
  });
  assert.deepEqual(result.body.missing, ['otherEmotions', 'situation', 'wish']);
  assert.equal(result.body.dropped, 1);
  assert.equal(result.body.turns, 1);
  assert.equal(result.body.continuation, undefined, 'the conversation is not advanced');
  assert.equal(result.body.question, undefined);
  assert.deepEqual(quotas, ['student-a', 'student-a']);
  const summaryCall = calls[1];
  assert.equal(summaryCall.format.name, 'mind_color_summary');
  assert.equal(summaryCall.policy.trim().startsWith('[Role]'), true);
  assert.equal(summaryCall.maxOutputTokens, 900);
  assert.equal(summaryCall.messages.length, 1);
  assert.ok(summaryCall.messages[0].content.includes('발표를 끝내서 뿌듯했어요'));
  assert.deepEqual(openSession(chat.body.continuation, 'student-a', secret, 0), before);
});

test('summary mode requires consent, a started conversation, the same student and a valid shape', async () => {
  const { send, calls } = setup(() => 'not-an-object');
  const chat = await send({ message: '오늘은 비가 왔어요', consent: true });
  const continuation = chat.body.continuation;
  const code = async (body, token) => (await send(body, token)).body.error?.code;
  assert.equal(await code({ mode: 'summary', continuation }), 'CONSENT_REQUIRED');
  assert.equal(await code({ mode: 'summary', consent: true }), 'INVALID_REQUEST');
  assert.equal(
    await code({ mode: 'summary', consent: true, continuation, message: '추가' }),
    'INVALID_REQUEST',
  );
  assert.equal(
    await code({ mode: 'summary', consent: true, continuation }, 'student-b'),
    'INVALID_SESSION',
  );
  assert.equal(
    await code({ mode: 'summary', consent: true, continuation }, 'teacher-a'),
    'FORBIDDEN',
  );
  assert.equal(calls.length, 1, 'rejected requests never reach the provider');
  const invalid = await send({ mode: 'summary', consent: true, continuation });
  assert.equal(invalid.status, 502);
  assert.equal(invalid.body.error.code, 'INVALID_AI_OUTPUT');
});
