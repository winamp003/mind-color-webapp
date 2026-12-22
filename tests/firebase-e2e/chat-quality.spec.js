import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createChatHandler } from '../../server/chat-core.mjs';
import { studentAiAccess } from '../../server/firebase-admin.mjs';
import { RESEARCH_SOURCES } from '../../server/research-sources.mjs';
import { RESEARCH_SEARCH_TERMS } from '../../server/research-search.mjs';
import { fileSearchResponse } from '../fixtures/research.js';
import { CHAT_QUALITY_SCENARIOS } from '../fixtures/chat-quality-scenarios.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color';
const prefix = 'chat-quality-e2e-';
const users = { student: prefix + 'student', other: prefix + 'other', teacher: prefix + 'teacher' };
const password = process.env.MIND_COLOR_TEST_PASSWORD;
const store = 'vs_local_chat_quality_fixture';
const originalFetch = globalThis.fetch;
const envKeys = ['RESEARCH_API_ENABLED', 'VECTOR_STORE_ID', 'RESEARCH_APPROVED_DOCUMENTS'];
const previous = new Map(envKeys.map(key => [key, process.env[key]]));
const digest = value => createHash('sha256').update(value).digest('hex');
const approved = source => ({
  sha256: digest('synthetic-chat-quality-pdf:' + source.id),
  version: 'chat-quality-fixture-v1',
  edition: source.edition,
});
const catalog = 'researchCatalog/' + digest(store) + '/papers/';
const state = {
  requests: [],
  chats: [],
  searches: [],
  outside: 0,
  gate: null,
  questions: [],
  clock: Date.now(),
};
let app, auth, db, server, origin, handlers;

function barrier() {
  return Promise.withResolvers();
}
function quotaId(uid) {
  return createHmac('sha256', process.env.CHAT_SESSION_SECRET)
    .update('quota:v1:')
    .update(uid)
    .digest('hex');
}
async function quota(key) {
  const snapshot = await db.doc('aiUsage/' + quotaId(users[key])).get();
  return snapshot.exists ? snapshot.data() : null;
}
async function guardedFetch(url, options = {}) {
  if (String(url) === 'https://api.openai.com/v1/responses') {
    const body = JSON.parse(options.body);
    if (body.tools) {
      state.searches.push(body);
      const source = RESEARCH_SOURCES.find(
        item => RESEARCH_SEARCH_TERMS[item.paper.topic] === body.input,
      );
      if (!source) throw Error('Unexpected synthetic research topic.');
      return fileSearchResponse([
        {
          file_id: 'file-chat-quality-' + source.id,
          text: [source.paper.quote, ...source.additionalEvidence.map(pair => pair.quote)].join(
            ' ',
          ),
        },
      ]);
    }
    const index = state.chats.push(body) - 1;
    const held = state.gate;
    if (held) {
      held.started.resolve();
      await held.release.promise;
    }
    const question =
      state.questions[index] ||
      'Which detail would you like to describe next in synthetic turn ' + (index + 1) + '?';
    return Response.json({
      status: 'completed',
      model: 'gpt-6-luna',
      usage: { input_tokens: 30, output_tokens: 12, total_tokens: 42 },
      output: [
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ question }) }] },
      ],
    });
  }
  const parsed = new URL(typeof url === 'string' ? url : (url.url ?? String(url)));
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
    state.outside++;
    throw Error('External network is disabled.');
  }
  return originalFetch(url, options);
}
async function serve(req, res) {
  try {
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) {
      res.writeHead(400).end();
      return;
    }
    const pathname = new URL(req.url, origin).pathname;
    const action = pathname.startsWith('/.netlify/functions/')
      ? pathname.slice('/.netlify/functions/'.length)
      : '';
    if (Object.hasOwn(handlers, action)) {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 32768) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks),
        aborter = new AbortController(),
        headers = new Headers();
      res.once('close', () => {
        if (!res.writableEnded) aborter.abort();
      });
      for (const [key, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      try {
        state.requests.push({ action, body: JSON.parse(body.toString()) });
      } catch {}
      const response = await handlers[action](
        new Request(origin + req.url, {
          method: req.method,
          headers,
          ...(!['GET', 'HEAD'].includes(req.method) ? { body } : {}),
          signal: aborter.signal,
        }),
      );
      if (res.destroyed) return;
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const headers = { ...req.headers };
    delete headers.host;
    delete headers.connection;
    const response = await originalFetch('http://127.0.0.1:5174' + req.url, {
      method: req.method,
      headers,
      redirect: 'manual',
    });
    const outgoing = Object.fromEntries(response.headers);
    delete outgoing['content-encoding'];
    delete outgoing['content-length'];
    res.writeHead(response.status, outgoing);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.destroyed) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end('{"error":{"code":"LOCAL_HTTP_HARNESS_UNAVAILABLE"}}');
    }
  }
}
async function token(key) {
  if (key !== 'teacher')
    await db.doc('studentConsents/' + users[key]).set(studentConsentFixture({ text: true }));
  const response = await originalFetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: users[key] + '@example.test',
        password,
        returnSecureToken: true,
      }),
    },
  );
  const value = await response.json();
  if (!value.idToken) throw Error('Synthetic chat-quality sign-in failed.');
  return value.idToken;
}
async function post(action, bearer, body) {
  const response = await originalFetch(origin + '/.netlify/functions/' + action, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
async function login(page, key = 'student') {
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.locator('#login-email').fill(users[key] + '@example.test');
  await page.locator('#login-password').fill(password);
  await page.locator('#login-form button[type="submit"]').click();
  await expect(page.locator('.account-role')).toHaveText('학생');
}
async function openChat(page) {
  await page.goto(origin + '/#/student/chat');
  await expect(page.locator('#chat-input')).toBeVisible();
}
async function consent(page) {
  if (await page.locator('#chat-consent').count()) {
    await page.locator('#chat-consent').click();
    await expect(page.locator('#chat-consent')).toHaveCount(0);
  }
  await expect(page.locator('#chat-form button[type="submit"]')).toBeEnabled();
}
async function sendChat(page, message, turns) {
  await consent(page);
  await page.locator('#chat-input').fill(message);
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('.guide-message')).toHaveCount(turns);
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'false');
}

test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    process.env.CHAT_ALLOW_EMULATORS !== 'true' ||
    !password ||
    !process.env.OPENAI_API_KEY?.startsWith('test-provider-')
  )
    throw Error('Synthetic loopback emulator runner required.');
  process.env.RESEARCH_API_ENABLED = 'true';
  process.env.VECTOR_STORE_ID = store;
  process.env.RESEARCH_APPROVED_DOCUMENTS = JSON.stringify(
    Object.fromEntries(RESEARCH_SOURCES.map(source => [source.id, approved(source)])),
  );
  app = initializeApp({ projectId: project }, 'chat-quality-tests');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const [key, uid] of Object.entries(users)) {
    try {
      await auth.deleteUser(uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid,
      email: uid + '@example.test',
      password,
      displayName: 'Synthetic chat ' + key,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(uid, { role: key === 'teacher' ? 'teacher' : 'student' });
    const now = Timestamp.now();
    await db
      .doc('users/' + uid)
      .set({ displayName: 'Synthetic chat ' + key, createdAt: now, updatedAt: now });
  }
  globalThis.fetch = guardedFetch;
  handlers = {
    chat: (await import('../../netlify/functions/chat.mjs')).default,
    'research-search': (await import('../../netlify/functions/research-search.mjs')).default,
    'chat-clock': createChatHandler({
      ...studentAiAccess('text'),
      now: () => state.clock,
    }),
  };
  server = createServer((req, res) => {
    void serve(req, res);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
});
test.beforeEach(async ({ context }) => {
  state.requests = [];
  state.chats = [];
  state.searches = [];
  state.outside = 0;
  state.gate = null;
  state.questions = [];
  state.clock = Date.now();
  const batch = db.batch();
  for (const uid of Object.values(users)) batch.delete(db.doc('aiUsage/' + quotaId(uid)));
  // Each browser case opts in independently. Direct HTTP cases grant text explicitly.
  for (const uid of [users.student, users.other])
    batch.set(db.doc('studentConsents/' + uid), studentConsentFixture());
  for (const source of RESEARCH_SOURCES) {
    const approval = approved(source);
    batch.set(db.doc(catalog + source.id), {
      id: source.id,
      state: 'active',
      version: 1,
      active: {
        version: 1,
        fileId: 'file-chat-quality-' + source.id,
        sourceKey: 'chat-quality-' + source.id,
        sha256: approval.sha256,
        paper: { ...source.paper, sourceVersion: approval.version, edition: approval.edition },
      },
    });
  }
  await batch.commit();
  await context.route(/^https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/, route =>
    route.abort(),
  );
});
test.afterEach(async () => {
  state.gate?.release.resolve();
  state.gate = null;
  expect(state.outside).toBe(0);
});
test.afterAll(async () => {
  state.gate?.release.resolve();
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  globalThis.fetch = originalFetch;
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (db) {
    const batch = db.batch();
    for (const uid of Object.values(users)) {
      batch.delete(db.doc('aiUsage/' + quotaId(uid)));
      batch.delete(db.doc('users/' + uid));
      batch.delete(db.doc('studentConsents/' + uid));
    }
    for (const source of RESEARCH_SOURCES) batch.delete(db.doc(catalog + source.id));
    await batch.commit();
  }
  if (auth)
    for (const uid of Object.values(users))
      try {
        await auth.deleteUser(uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
  if (app) await deleteApp(app);
});

test('three HTTP turns retain selected context once while correction and topic change remain the current message', async () => {
  const bearer = await token('student');
  const context = {
    colorName: 'Synthetic blue',
    emotions: ['calm'],
    photoDescription: 'Synthetic paper star on a desk',
  };
  const messages = [
    'I folded a paper star.',
    'Actually I felt curious, not calm.',
    'Now I want to discuss drawing a bridge.',
  ];
  let continuation;
  for (const [index, message] of messages.entries()) {
    const result = await post('chat', bearer, {
      message,
      consent: true,
      ...(continuation ? { continuation } : { context }),
    });
    expect(result.status).toBe(200);
    expect(result.data.turns).toBe(index + 1);
    continuation = result.data.continuation;
    const input = state.chats[index].input;
    expect(input).toHaveLength(index * 2 + 1);
    expect(input[0].content.split(context.photoDescription)).toHaveLength(2);
    expect(input[0].content).toContain(JSON.stringify(context));
    if (index > 0) expect(input.at(-1)).toEqual({ role: 'user', content: message });
    expect(state.chats[index].store).toBe(false);
    expect(state.chats[index].tools).toBeUndefined();
  }
  expect(
    state.requests
      .filter(item => item.action === 'chat')
      .map(item => Object.keys(item.body).sort()),
  ).toEqual([
    ['consent', 'context', 'message'],
    ['consent', 'continuation', 'message'],
    ['consent', 'continuation', 'message'],
  ]);
  expect((await quota('student')).dayCount).toBe(3);
});

test('independent activities never autoattach saved expression or tab photo to a chat', async ({
  page,
}) => {
  await page.route('**/.netlify/functions/photo-analyze', route =>
    route.fulfill({ json: { description: 'Synthetic confirmed desk scene' } }),
  );
  await login(page);
  await page.locator('.activity-card[data-activity="write"]').click();
  await page.locator('#journal-title').fill('Synthetic expression draft');
  await page.locator('#journal-body').fill('UNSELECTED_SYNTHETIC_STATEMENT');
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await page.locator('.activity-card[data-activity="photo"]').click();
  await page.locator('#photo-file').setInputFiles({
    name: 'synthetic-selection.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await expect(page.locator('.photo-upload img')).toBeVisible();
  if (await page.locator('#photo-analysis-consent').count()) {
    await page.locator('#photo-analysis-consent').click();
    await expect(page.locator('#photo-analysis-consent')).toHaveCount(0);
  }
  await page.locator('[data-action="analyze-photo"]').click();
  await expect(page.locator('#photo-description')).toHaveValue('Synthetic confirmed desk scene');
  await page.locator('[data-action="confirm-photo-description"]').click();
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await page.locator('.activity-card[data-activity="chat"]').click();
  await expect(page.locator('[data-expression-context]')).toHaveCount(0);
  expect(state.chats).toHaveLength(0);
  await sendChat(page, 'I want to describe the folded paper.', 1);
  await sendChat(page, 'I want to correct my earlier description.', 2);
  const requests = state.requests.filter(item => item.action === 'chat');
  expect(requests[0].body).toEqual({
    message: 'I want to describe the folded paper.',
    consent: true,
  });
  expect(requests[1].body).not.toHaveProperty('context');
  expect(requests[1].body.continuation).toBeTruthy();
  for (const value of [
    'UNSELECTED_SYNTHETIC_STATEMENT',
    'Synthetic confirmed desk scene',
    'synthetic-selection.png',
    'data:image/',
  ])
    expect(JSON.stringify(state.chats)).not.toContain(value);
});
test('research retrieval between browser turns preserves the current conversation continuation', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  await sendChat(page, 'I folded a paper star.', 1);
  const first = state.requests.find(item => item.action === 'chat');
  expect(first.body).not.toHaveProperty('continuation');
  await page.locator('#research-toggle').click();
  await expect(page.locator('#research-topic')).toHaveCount(0);
  await page.locator('#research-consent').click();
  await expect(page.locator('#research-consent')).toBeChecked();
  await page.locator('#research-search').click();
  await expect(page.locator('#research-results li')).toHaveCount(1);
  await page.locator('#research-toggle').click();
  await sendChat(page, 'I want to keep discussing the same folded star.', 2);
  expect(state.chats).toHaveLength(2);
  expect(state.searches).toHaveLength(1);
  expect(state.chats[1].input).toHaveLength(3);
  expect(state.chats[1].input[0].content).toBe('I folded a paper star.');
  expect(state.requests.filter(item => item.action === 'chat')[1].body.continuation).toBeTruthy();
  for (const source of RESEARCH_SOURCES)
    expect(JSON.stringify(state.chats[1].input)).not.toContain(source.paper.quote);
});

test('typed end clears displayed research and the next conversation starts without prior context', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  await sendChat(page, 'A synthetic conversation about folding paper.', 1);
  const source = RESEARCH_SOURCES.find(item => item.paper.topic === 'expression');
  await db.doc(catalog + source.id).update({ 'active.version': 2 });
  await page.locator('#research-toggle').click();
  await expect(page.locator('#research-topic')).toHaveCount(0);
  await page.locator('#research-consent').click();
  await expect(page.locator('#research-consent')).toBeChecked();
  await page.locator('#research-search').click();
  await expect(page.locator('#research-results li')).toHaveCount(1);
  await expect(page.locator('.research-source h3')).toHaveText(source.paper.title);
  expect(state.chats).toHaveLength(1);
  expect(state.searches).toHaveLength(1);
  const beforeEnd = await quota('student');
  await page.locator('#chat-input').fill('이제 그만할게요');
  await page.locator('#chat-input').press('Enter');
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await expect(page.locator('#research-results')).toHaveCount(0);
  await page.locator('.activity-card[data-activity="chat"]').click();
  await expect(page.locator('#research-toggle')).toHaveAttribute('aria-expanded', 'false');
  expect(state.chats).toHaveLength(1);
  expect(state.searches).toHaveLength(1);
  expect(await quota('student')).toEqual(beforeEnd);
  await page.locator('[data-action="chat-reset"]').click();
  await sendChat(page, 'A different synthetic conversation about a bridge.', 1);
  const chatRequests = state.requests.filter(item => item.action === 'chat');
  expect(chatRequests).toHaveLength(2);
  expect(chatRequests[1].body).toEqual({
    message: 'A different synthetic conversation about a bridge.',
    consent: true,
  });
  expect(state.chats[1].input).toEqual([
    { role: 'user', content: 'A different synthetic conversation about a bridge.' },
  ]);
  expect(state.searches).toHaveLength(1);
});

test('cross-student continuation and unauthorized requests are rejected before quota or provider work', async () => {
  const student = await token('student'),
    other = await token('other'),
    teacher = await token('teacher');
  const initial = await post('chat', student, {
    message: 'A synthetic first message.',
    consent: true,
  });
  expect(initial.status).toBe(200);
  const before = await quota('student');
  const mismatch = await post('chat', other, {
    message: 'A different synthetic student.',
    consent: true,
    continuation: initial.data.continuation,
  });
  expect(mismatch.status).toBe(400);
  expect(mismatch.data.error.code).toBe('INVALID_SESSION');
  expect(
    (await post('chat', teacher, { message: 'Synthetic teacher request.', consent: true })).status,
  ).toBe(403);
  expect(
    (await post('chat', null, { message: 'Synthetic anonymous request.', consent: true })).status,
  ).toBe(401);
  expect(await quota('student')).toEqual(before);
  expect(await quota('other')).toBeNull();
  expect(await quota('teacher')).toBeNull();
  expect(state.chats).toHaveLength(1);
});

test('a continuation expires after thirty minutes without consuming another quota slot', async () => {
  const bearer = await token('student');
  const first = await post('chat-clock', bearer, {
    message: 'Synthetic clock start.',
    consent: true,
  });
  expect(first.status).toBe(200);
  const before = await quota('student');
  state.clock += 30 * 60 * 1000;
  const expired = await post('chat-clock', bearer, {
    message: 'Synthetic expired follow-up.',
    consent: true,
    continuation: first.data.continuation,
  });
  expect(expired.status).toBe(400);
  expect(expired.data.error.code).toBe('INVALID_SESSION');
  expect(state.chats).toHaveLength(1);
  expect(await quota('student')).toEqual(before);
});

test('the eighth turn completes and a ninth continuation is refused before provider execution', async () => {
  const bearer = await token('student');
  let continuation;
  for (let index = 0; index < 8; index++) {
    const result = await post('chat-clock', bearer, {
      message: 'Synthetic bounded conversation turn ' + (index + 1) + '.',
      consent: true,
      ...(continuation ? { continuation } : {}),
    });
    expect(result.status).toBe(200);
    expect(result.data.turns).toBe(index + 1);
    expect(result.data.remaining).toBe(7 - index);
    continuation = result.data.continuation;
    state.clock += 60_001;
  }
  const before = await quota('student');
  const limited = await post('chat-clock', bearer, {
    message: 'Synthetic ninth turn.',
    consent: true,
    continuation,
  });
  expect(limited.status).toBe(409);
  expect(limited.data.error.code).toBe('SESSION_LIMIT');
  expect(state.chats).toHaveLength(8);
  expect(await quota('student')).toEqual(before);
});

test('the same student answer is accepted after distinct completed questions', async ({ page }) => {
  state.questions = [
    'Which folded edge caught your attention?',
    'Which part would you like to describe again?',
  ];
  await login(page);
  await openChat(page);
  await sendChat(page, 'The folded edge.', 1);
  await sendChat(page, 'The folded edge.', 2);
  expect(state.chats).toHaveLength(2);
  expect(state.chats[1].input).toHaveLength(3);
  expect(state.chats[1].input.at(-1).content).toBe('The folded edge.');
  await expect(page.locator('.student-message')).toHaveCount(2);
});

test('pending double-send, cancel and retry produce one committed user turn without a phantom response', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  await sendChat(page, 'A synthetic completed first turn.', 1);
  const held = { started: barrier(), release: barrier() };
  state.gate = held;
  await page.locator('#chat-input').fill('A synthetic pending second turn.');
  await page.locator('#chat-form').evaluate(form => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await held.started.promise;
  expect(state.chats).toHaveLength(2);
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#chat-form button[type="submit"]')).toBeDisabled();
  await page.locator('[data-action="chat-cancel"]').click();
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.student-message')).toHaveCount(1);
  await expect(page.locator('.guide-message')).toHaveCount(1);
  held.release.resolve();
  state.gate = null;
  await sendChat(page, 'A synthetic pending second turn.', 2);
  expect(state.chats).toHaveLength(3);
  expect(state.chats[2].input).toHaveLength(3);
  expect(
    state.chats[2].input
      .map(item => item.content)
      .filter(value => value === 'A synthetic pending second turn.'),
  ).toHaveLength(1);
  await expect(page.locator('.student-message')).toHaveCount(2);
});

test('logout and another student login discard a delayed browser chat response', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  const held = { started: barrier(), release: barrier() };
  state.gate = held;
  await consent(page);
  await page.locator('#chat-input').fill('Synthetic request before account switch.');
  await page.locator('#chat-input').press('Enter');
  await held.started.promise;
  await page.locator('.account-menu summary').click();
  await page.locator('[data-action="logout"]').click();
  await expect(page.locator('#login-form')).toBeVisible();
  await login(page, 'other');
  await openChat(page);
  held.release.resolve();
  state.gate = null;
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await expect(page.locator('#chat-input')).toHaveValue('');
  await expect(page.locator('#chat-consent')).not.toBeChecked();
  expect(state.chats).toHaveLength(1);
  expect(await quota('other')).toBeNull();
});

test('the end button and a polite typed stop clear the browser session without another provider call', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  await sendChat(page, 'Synthetic conversation before ending.', 1);
  const before = await quota('student');
  await page.locator('[data-action="chat-end"]').click();
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await expect(page.locator('.chat-message')).toHaveCount(0);
  expect(state.chats).toHaveLength(1);
  await page.locator('.activity-card[data-activity="chat"]').click();
  await expect(page.locator('#chat-input')).toBeEnabled();
  await consent(page);
  await page.locator('#chat-input').fill('이제 그만할게요');
  await page.locator('#chat-input').press('Enter');
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await expect(page.locator('.chat-message')).toHaveCount(0);
  expect(state.chats).toHaveLength(1);
  expect(await quota('student')).toEqual(before);
});

test('an exactly repeated provider question is rejected without committing a phantom browser turn', async ({
  page,
}) => {
  state.questions = [
    'Which detail of the synthetic drawing would you like to describe?',
    'Which detail of the synthetic drawing would you like to describe?',
    'Which part would you like to change in your synthetic description?',
  ];
  await login(page);
  await openChat(page);
  await sendChat(page, 'A synthetic drawing of a bridge.', 1);
  await page.locator('#chat-input').fill('The long curve in the middle.');
  await page.locator('#chat-input').press('Enter');
  await expect.poll(() => state.chats.length).toBe(2);
  await expect(page.locator('#chat-form')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.chat-panel .form-error')).not.toBeEmpty();
  await expect(page.locator('.guide-message')).toHaveCount(1);
  await expect(page.locator('.student-message')).toHaveCount(1);
  await expect(page.locator('#chat-input')).toHaveValue('The long curve in the middle.');
  await sendChat(page, 'The long curve in the middle.', 2);
  expect(state.chats).toHaveLength(3);
  expect(state.chats[2].input).toHaveLength(3);
  expect(state.chats[2].input.at(-1)).toEqual({
    role: 'user',
    content: 'The long curve in the middle.',
  });
});

for (const scenario of CHAT_QUALITY_SCENARIOS)
  test(
    'synthetic scenario ' +
      scenario.id +
      ' preserves the transport contract through all selected turns',
    async () => {
      const bearer = await token('student');
      let continuation,
        completed = 0;
      for (const turn of scenario.turns) {
        const before = await quota('student');
        const response = await post('chat', bearer, {
          message: turn.user,
          consent: true,
          ...(continuation ? { continuation } : {}),
        });
        expect(response.status).toBe(200);
        if (turn.expectedEnd) {
          expect(response.data.ended).toBe(true);
          expect(response.data.continuation).toBeNull();
          expect(state.chats).toHaveLength(completed);
          expect(await quota('student')).toEqual(before);
        } else {
          completed++;
          expect(response.data.turns).toBe(completed);
          continuation = response.data.continuation;
          expect(state.chats).toHaveLength(completed);
          expect(state.chats.at(-1).input).toHaveLength(completed * 2 - 1);
          expect(state.chats.at(-1).input.at(-1)).toEqual({ role: 'user', content: turn.user });
        }
      }
      expect(state.chats).toHaveLength(scenario.expectedUpstreamCalls);
      expect(state.chats.every(body => body.store === false && body.model === 'gpt-6-luna')).toBe(
        true,
      );
      // These scripted questions verify transport, safety and state handling only.
      // The scenario rubric is reserved for separately authorized real-model review.
    },
  );
