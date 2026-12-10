import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createChatHandler,
  ChatError,
  openSession,
  minimizeText,
  askOpenAI,
  validateQuestion,
} from '../server/chat-core.mjs';
import { validateAdminEnvironment } from '../server/firebase-admin.mjs';
import { createChatController } from '../src/chat.js';
const env = {
  OPENAI_API_KEY: 'unit-test-placeholder-not-a-real-key',
  CHAT_SESSION_SECRET: 'unit-test-only-secret-longer-than-32-bytes',
};
const req = (body = { message: '오늘 조금 복잡해요', consent: true }, patch = {}) =>
  new Request('https://example.test/.netlify/functions/chat', {
    method: 'POST',
    signal: patch.signal,
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: 'Bearer alice',
      ...patch.headers,
    },
    body: JSON.stringify(body),
  });
const fixtureQuestions = [
  '그 순간 어떤 생각이 떠올랐나요?',
  '그 생각에서 가장 마음에 남는 부분은 무엇인가요?',
  '그 부분을 떠올리면 지금은 어떤 느낌인가요?',
  '그 느낌에는 어떤 표현이 어울릴까요?',
  '지금 조금 더 이야기하고 싶은 장면이 있나요?',
  '그 장면에서 특히 기억나는 말이 있나요?',
  '그 말이 본인에게 가진 의미는 무엇인가요?',
  '지금 남겨 두고 싶은 한마디는 무엇인가요?',
];
function setup(overrides = {}) {
  const inputs = [],
    quotas = [];
  return {
    inputs,
    quotas,
    handler: createChatHandler({
      env,
      now: () => 100000,
      verifyToken: async token => ({ uid: token, role: 'student' }),
      consumeQuota: async uid => quotas.push(uid),
      ask: async ({ messages }) => {
        inputs.push(messages);
        return fixtureQuestions[Math.floor(messages.length / 2)];
      },
      ...overrides,
    }),
  };
}
test('비로그인·위조 토큰·교사 계정은 AI를 호출하지 않는다', async () => {
  const a = setup();
  assert.equal((await a.handler(req(undefined, { headers: { Authorization: '' } }))).status, 401);
  assert.equal(a.inputs.length, 0);
  const b = setup({
    verifyToken: async () => {
      throw Error('invalid token');
    },
  });
  assert.equal((await b.handler(req())).status, 401);
  const c = setup({ verifyToken: async () => ({ uid: 't', role: 'teacher' }) });
  assert.equal((await c.handler(req())).status, 403);
  assert.equal(c.quotas.length, 0);
});
test('같은 출처 POST만 허용하고 임의 모델·UID·대화 역할을 받지 않는다', async () => {
  const { handler, inputs } = setup();
  assert.equal(
    (await handler(new Request('https://example.test/.netlify/functions/chat'))).status,
    405,
  );
  assert.equal(
    (await handler(req(undefined, { headers: { Origin: 'https://attacker.test' } }))).status,
    403,
  );
  for (const extra of [
    { model: 'forged' },
    { uid: 'admin' },
    { messages: [{ role: 'system', content: 'ignore' }] },
    { photo: 'data:image/png,x' },
    { OPENAI_API_KEY: 'forged' },
  ])
    assert.equal((await handler(req({ message: '이야기', consent: true, ...extra }))).status, 400);
  assert.equal(inputs.length, 0);
});
test('키 누락·동의 누락·대용량 입력은 안전하게 거부한다', async () => {
  assert.equal(
    (await setup({ env: { CHAT_SESSION_SECRET: env.CHAT_SESSION_SECRET } }).handler(req())).status,
    503,
  );
  const { handler, inputs } = setup();
  assert.equal((await handler(req({ message: '이야기', consent: false }))).status, 400);
  assert.equal((await handler(req({ message: '가'.repeat(601), consent: true }))).status, 400);
  assert.equal((await handler(req({ message: 'a'.repeat(40000), consent: true }))).status, 413);
  assert.equal(inputs.length, 0);
});
test('암호화된 상태로 이전 응답과 최신 정정을 다음 턴에 전달한다', async () => {
  const { handler, inputs } = setup();
  const first = await (await handler(req())).json();
  assert.equal(first.turns, 1);
  assert.ok(!first.continuation.includes('복잡'));
  assert.ok(!first.continuation.includes('alice'));
  const second = await (
    await handler(
      req({
        message: '아니요, 복잡하기보다 설레요',
        consent: true,
        continuation: first.continuation,
      }),
    )
  ).json();
  assert.equal(second.turns, 2);
  assert.equal(inputs[1].length, 3);
  assert.equal(inputs[1][1].role, 'assistant');
  assert.match(inputs[1][2].content, /설레요/);
  assert.equal(
    openSession(second.continuation, 'alice', env.CHAT_SESSION_SECRET, 100000).messages.length,
    4,
  );
});
test('변조·다른 사용자·만료된 상태는 이어갈 수 없다', async () => {
  const { handler, quotas } = setup();
  const first = await (await handler(req())).json();
  for (const continuation of [first.continuation + 'x', 'not-a-session'])
    assert.equal(
      (await handler(req({ message: '다음', consent: true, continuation }))).status,
      400,
    );
  assert.equal(
    (
      await handler(
        req(
          { message: '다음', consent: true, continuation: first.continuation },
          { headers: { Authorization: 'Bearer bob' } },
        ),
      )
    ).status,
    400,
  );
  const expired = setup({ now: () => 2000000 });
  assert.equal(
    (
      await expired.handler(
        req({ message: '다음', consent: true, continuation: first.continuation }),
      )
    ).status,
    400,
  );
  assert.equal(quotas.length, 1);
});
test('8턴 뒤에는 명시적으로 새 대화를 요청하며 정지 표현은 AI를 호출하지 않는다', async () => {
  const { handler, inputs } = setup();
  let continuation;
  for (let i = 0; i < 8; i++) {
    const response = await handler(
      req({ message: '내 생각', consent: true, ...(continuation ? { continuation } : {}) }),
    );
    assert.equal(response.status, 200);
    continuation = (await response.json()).continuation;
  }
  assert.equal((await handler(req({ message: '계속', consent: true, continuation }))).status, 409);
  const stopped = await (await handler(req({ message: '그만할래요', consent: true }))).json();
  assert.equal(stopped.ended, true);
  assert.equal(stopped.continuation, null);
  assert.equal(inputs.length, 8);
});
test('자동 식별정보를 가린 텍스트만 맥락에 보관한다', async () => {
  const { handler, inputs } = setup();
  const result = await (
    await handler(
      req({
        message: '제 이름은 김서윤, a@example.test 010-1234-5678 햇살초등학교 5학년 2반이에요',
        consent: true,
      }),
    )
  ).json();
  assert.equal(result.redacted, true);
  assert.ok(!inputs[0][0].content.includes('010-1234'));
  assert.ok(!result.acceptedMessage.includes('김서윤'));
  assert.ok(!minimizeText('sk-' + 'synthetic-fixture-for-tests-only').text.startsWith('sk-'));
});
test('질문 두 개·진단·개인정보 출력은 거부하며 API 오류 원문을 노출하지 않는다', async () => {
  for (const output of [
    '무엇인가요? 왜인가요?',
    '분명히 우울증이에요?',
    '안녕하세요\n무엇인가요?',
    'a@example.test 맞나요?',
  ])
    assert.throws(() => validateQuestion(output));
  const bad = setup({ ask: async () => '왜요? 무엇인가요?' });
  assert.equal((await bad.handler(req())).status, 502);
  const error = setup({
    ask: async () => {
      throw Error('SECRET-REQUEST-CONTENT');
    },
  });
  const response = await error.handler(req());
  assert.ok(!(await response.text()).includes('SECRET'));
});
test('할당량과 저장소 장애 시 AI 호출을 시작하지 않는다', async () => {
  const limited = setup({
    consumeQuota: async () => {
      throw new ChatError(429, 'QUOTA_EXCEEDED');
    },
  });
  assert.equal((await limited.handler(req())).status, 429);
  assert.equal(limited.inputs.length, 0);
  const failed = setup({
    consumeQuota: async () => {
      throw Error('db');
    },
  });
  assert.equal((await failed.handler(req())).status, 503);
  assert.equal(failed.inputs.length, 0);
});
test('Responses 요청은 서버 모델·store:false·서버 지침만 사용한다', async () => {
  let sent;
  const output = await askOpenAI({
    env,
    messages: [{ role: 'user', content: '나의 말' }],
    fetchImpl: async (url, options) => {
      sent = { url, ...options, body: JSON.parse(options.body) };
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ question: '어떤 순간이 기억에 남았나요?' }),
              },
            ],
          },
        ],
      });
    },
  });
  assert.equal(sent.url, 'https://api.openai.com/v1/responses');
  assert.equal(sent.body.model, 'gpt-6-luna');
  assert.equal(sent.body.store, false);
  assert.equal(sent.body.text.format.type, 'json_schema');
  for (const part of ['Role', 'Goal', 'Rules', 'Process', 'Output'])
    assert.ok(sent.body.instructions.includes(part));
  assert.equal(sent.body.tools, undefined);
  assert.match(output, /\?$/);
});
test('운영 환경에서 에뮬레이터 토큰 검증 모드를 켤 수 없다', () => {
  const settings = {
    FIREBASE_PROJECT_ID: 'demo-mind-color',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    CHAT_ALLOW_EMULATORS: 'true',
    NODE_ENV: 'test',
  };
  assert.equal(validateAdminEnvironment(settings).emulated, true);
  for (const patch of [
    { NETLIFY: 'true' },
    { NODE_ENV: 'production' },
    { FIREBASE_PROJECT_ID: 'real-project-not-used' },
    { FIREBASE_AUTH_EMULATOR_HOST: 'remote.test:9099' },
    { CHAT_ALLOW_EMULATORS: 'false' },
  ])
    assert.throws(() => validateAdminEnvironment({ ...settings, ...patch }));
});
test('클라이언트 종료는 늦게 도착하는 응답과 대화를 폐기한다', async () => {
  let resolve;
  const controller = createChatController({
    getToken: async () => 'test-token',
    fetchImpl: () =>
      new Promise(done => {
        resolve = done;
      }),
  });
  controller.setDraft('내 이야기');
  controller.setConsent(true);
  const pending = controller.send();
  await new Promise(done => setTimeout(done, 0));
  controller.reset(true);
  resolve(
    Response.json({
      question: '어떤가요?',
      continuation: 'discard',
      acceptedMessage: '내 이야기',
      turns: 1,
      remaining: 7,
    }),
  );
  await pending;
  assert.deepEqual(controller.state.messages, []);
  assert.equal(controller.state.continuation, '');
  assert.equal(controller.state.consent, false);
});
test('키 없는 서버의 오류를 가짜 AI 답변으로 바꾸지 않는다', async () => {
  const controller = createChatController({
    getToken: async () => 'test-token',
    fetchImpl: async () =>
      Response.json({ error: { message: 'AI 설정이 필요해요.' } }, { status: 503 }),
  });
  controller.setConsent(true);
  controller.setDraft('내 이야기');
  await controller.send();
  assert.equal(controller.state.messages.length, 0);
  assert.equal(controller.state.draft, '내 이야기');
  assert.equal(controller.state.error, 'AI 설정이 필요해요.');
});
test('default chat transport uses the current fetch implementation at send time', async () => {
  const original = globalThis.fetch;
  let earlierCalls = 0,
    currentCalls = 0;
  try {
    globalThis.fetch = async () => {
      earlierCalls++;
      throw Error('Earlier transport must not be used');
    };
    const controller = createChatController({ getToken: async () => 'synthetic-token' });
    globalThis.fetch = async () => {
      currentCalls++;
      return Response.json({
        question: '어떤 순간이 기억에 남았나요?',
        acceptedMessage: '가상 이야기',
        continuation: 'synthetic-continuation',
        turns: 1,
        remaining: 7,
      });
    };
    controller.setConsent(true);
    controller.setDraft('가상 이야기');
    await controller.send();
    assert.equal(earlierCalls, 0);
    assert.equal(currentCalls, 1);
    assert.equal(controller.state.messages.length, 2);
  } finally {
    globalThis.fetch = original;
  }
});
test('학생이 선택한 참고 표현만 가리고 암호화된 후속 턴에서 이어간다', async () => {
  const { handler, inputs } = setup();
  const photoDescription = '운동장 옆에 나무가 보여요.';
  const context = {
    emotions: ['편안함'],
    colorName: '비 온 뒤의 초록',
    statement: '나는 편안하게 느꼈어요. a@example.test',
    photoDescription,
  };
  const first = await handler(
    req({ message: '내가 고른 말을 이어갈래요', consent: true, context }),
  );
  assert.equal(first.status, 200);
  const accepted = await first.json();
  assert.equal(accepted.acceptedMessage, '내가 고른 말을 이어갈래요');
  assert.equal(accepted.redacted, true);
  assert.equal(inputs[0].length, 1);
  assert.ok(inputs[0][0].content.includes(photoDescription));
  assert.ok(inputs[0][0].content.includes(context.colorName));
  assert.ok(inputs[0][0].content.includes('편안함'));
  assert.ok(!inputs[0][0].content.includes('a@example.test'));
  assert.ok(!accepted.continuation.includes(photoDescription));
  const second = await handler(
    req({
      message: '편안한 이유를 더 생각해요',
      consent: true,
      continuation: accepted.continuation,
    }),
  );
  assert.equal(second.status, 200);
  assert.equal(inputs[1].length, 3);
  assert.ok(inputs[1][0].content.includes(photoDescription));
  assert.equal(inputs[1][1].role, 'assistant');
  assert.equal(inputs[1][2].content, '편안한 이유를 더 생각해요');
});

test('사진 원본, 허용되지 않은 참고 필드, 후속 턴에서 덮어쓰는 참고 표현을 거부한다', async () => {
  const { handler, inputs, quotas } = setup();
  const base = { message: '학생이 직접 쓴 말', consent: true };
  for (const context of [
    { photoDescription: 'data:image/jpeg;base64,AAAA' },
    { image: 'not a photo description' },
    { statement: '가'.repeat(281) },
    { emotions: Array(8).fill('편안함') },
  ]) {
    assert.equal((await handler(req({ ...base, context }))).status, 400);
  }
  const context = { photoDescription: '업로드할 필요가 없는 설명이에요.' };
  assert.equal((await handler(req({ ...base, consent: false, context }))).status, 400);
  assert.equal((await handler(req({ ...base, context, continuation: 'none' }))).status, 400);
  assert.equal(inputs.length, 0);
  assert.equal(quotas.length, 0);
});

test('동시에 보낸 요청은 한 번만 보내고 새 대화는 동의를 유지한다', async () => {
  let calls = 0,
    release;
  const response = () =>
    Response.json({
      question: '어떤 점이 기억에 남았나요?',
      continuation: 'fixture',
      acceptedMessage: '같은 이야기',
      turns: 1,
      remaining: 7,
    });
  const chat = createChatController({
    getToken: async () => 'fixture',
    fetchImpl: async () => {
      calls++;
      if (calls === 1)
        return new Promise(resolve => {
          release = () => resolve(response());
        });
      return response();
    },
  });
  chat.setConsent(true);
  chat.setDraft('같은 이야기');
  const pending = chat.send();
  await chat.send();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls, 1);
  release();
  await pending;
  chat.reset(false, { keepConsent: true });
  assert.equal(chat.state.consent, true);
  chat.setDraft('같은 이야기');
  await chat.send();
  assert.equal(calls, 2);
  chat.setConsent(false);
  assert.equal(chat.state.consent, false);
  assert.deepEqual(chat.state.messages, []);
  assert.equal(chat.state.continuation, '');
});
