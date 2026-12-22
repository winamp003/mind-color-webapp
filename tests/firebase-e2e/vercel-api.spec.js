import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
const projectId = 'demo-mind-color',
  password = process.env.MIND_COLOR_TEST_PASSWORD;
let app, auth;
const users = {
  a: 'vercel-fixture-student-a',
  b: 'vercel-fixture-student-b',
  teacher: 'vercel-fixture-teacher',
};
test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== projectId ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !password
  )
    throw Error('Explicit loopback demo emulators are required.');
  app = initializeApp({ projectId }, 'vercel-fixture-tests');
  auth = getAuth(app);
  for (const [role, uid] of Object.entries(users)) {
    await auth.createUser({ uid, email: uid + '@example.test', password });
    if (role !== 'teacher')
      await getFirestore(app)
        .doc('studentConsents/' + uid)
        .set(studentConsentFixture({ text: true }));
    await auth.setCustomUserClaims(uid, { role: role === 'teacher' ? 'teacher' : 'student' });
  }
});
test.afterAll(async () => {
  if (app) await deleteApp(app);
});
async function signIn(uid) {
  const r = await fetch(
    'http://' +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: uid + '@example.test', password, returnSecureToken: true }),
    },
  );
  const data = await r.json();
  if (!data.idToken) throw Error('Synthetic emulator sign-in failed.');
  return data.idToken;
}
const request = (token, body = { message: 'I finished folding a paper star.', consent: true }) =>
  new Request('https://example.test/api/chat', {
    method: 'POST',
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  });
test('Vercel fetch entry verifies actual emulator tokens and preserves two-turn context with mocked OpenAI', async () => {
  const { default: entry } = await import('../../api/chat.mjs'),
    original = globalThis.fetch,
    inputs = [];
  globalThis.fetch = async (url, options) => {
    if (String(url) !== 'https://api.openai.com/v1/responses') return original(url, options);
    const body = JSON.parse(options.body);
    inputs.push(body);
    const question =
      inputs.length === 1
        ? '종이를 접으면서 어떤 생각이 들었나요?'
        : '그 활동에서 더 이야기하고 싶은 부분이 있나요?';
    return Response.json({
      status: 'completed',
      model: 'gpt-6-luna',
      usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
      output: [
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ question }) }] },
      ],
    });
  };
  try {
    const token = await signIn(users.a),
      other = await signIn(users.b),
      first = await entry.fetch(request(token));
    expect(first.status).toBe(200);
    const a = await first.json();
    const second = await entry.fetch(
      request(token, {
        message: 'I want to keep talking about that activity.',
        consent: true,
        continuation: a.continuation,
      }),
    );
    expect(second.status).toBe(200);
    const b = await second.json();
    expect(b.turns).toBe(2);
    expect(b.api.priorTurnCount).toBe(1);
    expect(b.api.contextMessageCount).toBe(3);
    expect(inputs).toHaveLength(2);
    expect(inputs[1].input[0].content).toBe('I finished folding a paper star.');
    expect(inputs[1].input[1].role).toBe('assistant');
    expect(inputs[1].input[1].content).toBe(a.question);
    expect(inputs[1].store).toBe(false);
    expect(JSON.stringify(inputs)).not.toContain(users.a);
    expect(
      (
        await entry.fetch(
          request(other, {
            message: 'Synthetic cross-user attempt.',
            consent: true,
            continuation: a.continuation,
          }),
        )
      ).status,
    ).toBe(400);
    expect(inputs).toHaveLength(2);
  } finally {
    globalThis.fetch = original;
  }
});
test('Vercel entry rejects anonymous, invalid-token and teacher requests before any provider call', async () => {
  const { default: entry } = await import('../../api/chat.mjs'),
    teacher = await signIn(users.teacher),
    original = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url) === 'https://api.openai.com/v1/responses') {
      providerCalls++;
      throw Error('Provider must not be invoked.');
    }
    return original(url, options);
  };
  try {
    expect((await entry.fetch(request(null))).status).toBe(401);
    expect((await entry.fetch(request('not-a-token'))).status).toBe(401);
    expect((await entry.fetch(request(teacher))).status).toBe(403);
    expect(providerCalls).toBe(0);
  } finally {
    globalThis.fetch = original;
  }
});
