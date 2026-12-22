import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import jpeg from 'jpeg-js';
import { createChatHandler, askOpenAI } from '../../server/chat-core.mjs';
import { createPhotoAnalysisHandler } from '../../server/photo-analysis.mjs';
import {
  createResearchSearchHandler,
  RESEARCH_SEARCH_TERMS,
} from '../../server/research-search.mjs';
import { studentAiAccess } from '../../server/firebase-admin.mjs';
import { RESEARCH_SOURCES } from '../../server/research-sources.mjs';
import { summarizeApiObservation } from '../../scripts/summarize-api-observations.mjs';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color',
  prefix = 'api-observation-e2e-',
  users = { student: prefix + 'student', teacher: prefix + 'teacher' };
const password = process.env.MIND_COLOR_TEST_PASSWORD,
  originalFetch = globalThis.fetch,
  store = 'vs_local_api_observation_fixture';
const digest = value => createHash('sha256').update(value).digest('hex');
const catalog = 'researchCatalog/' + digest(store) + '/papers/';
const approval = source => ({
  sha256: digest('synthetic-observation-pdf:' + source.id),
  version: 'observation-fixture-v1',
  edition: source.edition,
});
const usage = {
  input_tokens: 120,
  output_tokens: 24,
  total_tokens: 144,
  input_tokens_details: { cached_tokens: 40, cache_write_tokens: 0 },
};
const normalizedUsage = {
  inputTokens: 120,
  outputTokens: 24,
  totalTokens: 144,
  cachedInputTokens: 40,
  cacheWriteInputTokens: 0,
};
const canary = 'PRIVATE_OBSERVATION_CONTENT_CANARY',
  description = '푸른 컵이 나무 탁자 위에 놓여 있어요.';
const image =
  'data:image/jpeg;base64,' +
  Buffer.from(
    jpeg.encode({ data: Buffer.alloc(8 * 8 * 4, 220), width: 8, height: 8 }, 80).data,
  ).toString('base64');
const state = { calls: [], outside: 0, missing: false, error: null, hits: 'valid', hold: null };
let app, auth, db, server, origin, handlers, env;
const deferred = () => Promise.withResolvers();
const quotaId = uid =>
  createHmac('sha256', process.env.CHAT_SESSION_SECRET)
    .update('quota:v1:')
    .update(uid)
    .digest('hex');
async function quota() {
  const snapshot = await db.doc('aiUsage/' + quotaId(users.student)).get();
  return snapshot.exists ? snapshot.data() : null;
}
async function provider(url, options) {
  if (String(url) !== 'https://api.openai.com/v1/responses') {
    state.outside++;
    throw Error('External provider disabled.');
  }
  const body = JSON.parse(options.body),
    feature = body.tools
      ? 'rag'
      : body.input?.[0]?.content?.some?.(item => item.type === 'input_image')
        ? 'photo-analysis'
        : 'chat';
  state.calls.push({ feature, body });
  if (state.hold) {
    state.hold.started.resolve();
    await state.hold.release.promise;
  }
  if (state.error?.network) throw new TypeError(canary);
  if (state.error)
    return Response.json(
      { error: { code: state.error.code, message: canary, param: canary } },
      { status: state.error.status },
    );
  let output;
  if (feature === 'rag') {
    const source = RESEARCH_SOURCES.find(
      item => RESEARCH_SEARCH_TERMS[item.paper.topic] === body.input,
    );
    if (!source) throw Error('Unexpected synthetic topic.');
    const text =
      state.hits === 'invalid'
        ? canary
        : [source.paper.quote, ...source.additionalEvidence.map(pair => pair.quote)].join(' ');
    output = [
      {
        type: 'file_search_call',
        id: 'call-' + canary,
        status: 'completed',
        results: state.hits === 'empty' ? [] : [{ file_id: 'file-observation-' + source.id, text }],
      },
    ];
  } else
    output = [
      {
        type: 'message',
        content: [
          {
            type: 'output_text',
            text: JSON.stringify(
              feature === 'photo-analysis'
                ? { description }
                : { question: '가상 활동에서 어떤 순간이 기억에 남았나요?' },
            ),
          },
        ],
      },
    ];
  return Response.json({
    id: 'response-' + canary,
    status: 'completed',
    model: 'gpt-6-luna',
    ...(state.missing ? {} : { usage }),
    output,
  });
}
function makeHandlers() {
  const common = scope => ({ ...studentAiAccess(scope), env });
  const research = {
    ...common('research'),
    fetchImpl: provider,
    catalog: {
      listActive: async () => {
        const snapshot = await db.collection(catalog.slice(0, -1)).get();
        return snapshot.docs
          .filter(doc => doc.data().state === 'active')
          .map(doc => {
            const row = doc.data();
            return {
              id: doc.id,
              version: row.version,
              ...row.active.paper,
              fileId: row.active.fileId,
              sourceKey: row.active.sourceKey,
              sha256: row.active.sha256,
            };
          });
      },
    },
  };
  return {
    chat: createChatHandler({
      ...common('text'),
      ask: options => askOpenAI({ ...options, fetchImpl: provider }),
    }),
    'photo-analyze': createPhotoAnalysisHandler({ ...common('photo'), fetchImpl: provider }),
    'research-search': createResearchSearchHandler(research),
    'research-timeout': createResearchSearchHandler({ ...research, providerTimeoutMs: 30 }),
  };
}
async function serve(req, res) {
  try {
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) {
      res.writeHead(400).end();
      return;
    }
    const action = new URL(req.url, origin).pathname.replace(/^\/\.netlify\/functions\//, '');
    if (Object.hasOwn(handlers, action)) {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 3_000_000) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      const aborter = new AbortController();
      res.once('close', () => {
        if (!res.writableEnded) aborter.abort();
      });
      const response = await handlers[action](
        new Request(origin + req.url, {
          method: req.method,
          headers,
          signal: aborter.signal,
          ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}),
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
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end('{"error":{"code":"LOCAL_OBSERVATION_HARNESS_UNAVAILABLE"}}');
    }
  }
}
async function token(key = 'student') {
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
  if (!value.idToken) throw Error('Synthetic observation sign-in failed.');
  return value.idToken;
}
const bodyFor = action =>
  action === 'chat'
    ? { message: '가상 활동에서 종이를 접었어요', consent: true }
    : action === 'photo-analyze'
      ? { image, consent: true }
      : { topic: RESEARCH_SOURCES[0].paper.topic, consent: true };
async function post(action, bearer, body = bodyFor(action)) {
  const response = await originalFetch(origin + '/.netlify/functions/' + action, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
function safe(value) {
  expect(value.schemaVersion).toBe(1);
  expect(value.provider).toBe('openai');
  expect(Number.isFinite(Date.parse(value.requestedAt))).toBe(true);
  expect(value.durationMs).toBeGreaterThanOrEqual(0);
  const serialized = JSON.stringify(value);
  for (const item of [
    canary,
    users.student,
    users.teacher,
    password,
    env.OPENAI_API_KEY,
    env.CHAT_SESSION_SECRET,
    image,
    description,
    store,
    'file-observation-',
  ])
    expect(serialized.includes(item)).toBe(false);
  for (const key of [
    'headers',
    'prompt',
    'messages',
    'image',
    'description',
    'question',
    'uid',
    'email',
    'output',
    'input',
  ])
    expect(Object.hasOwn(value, key)).toBe(false);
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
  env = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    CHAT_SESSION_SECRET: process.env.CHAT_SESSION_SECRET,
    OPENAI_MODEL: 'gpt-6-luna',
    RESEARCH_API_ENABLED: 'true',
    VECTOR_STORE_ID: store,
    RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(
      Object.fromEntries(RESEARCH_SOURCES.map(source => [source.id, approval(source)])),
    ),
  };
  app = initializeApp({ projectId: project }, 'api-observation-tests');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const [role, uid] of Object.entries(users)) {
    try {
      await auth.deleteUser(uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid,
      email: uid + '@example.test',
      password,
      displayName: 'Synthetic observation ' + role,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(uid, { role });
    const now = Timestamp.now();
    await db
      .doc('users/' + uid)
      .set({ displayName: 'Synthetic observation ' + role, createdAt: now, updatedAt: now });
  }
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
  state.calls = [];
  state.outside = 0;
  state.missing = false;
  state.error = null;
  state.hits = 'valid';
  state.hold = null;
  const batch = db.batch();
  for (const uid of Object.values(users)) batch.delete(db.doc('aiUsage/' + quotaId(uid)));
  batch.set(
    db.doc('studentConsents/' + users.student),
    studentConsentFixture({ text: true, photo: true, research: true }),
  );
  for (const source of RESEARCH_SOURCES) {
    const approved = approval(source);
    batch.set(db.doc(catalog + source.id), {
      state: 'active',
      version: 1,
      active: {
        fileId: 'file-observation-' + source.id,
        sourceKey: 'observation-' + source.id,
        sha256: approved.sha256,
        paper: { ...source.paper, sourceVersion: approved.version, edition: approved.edition },
      },
    });
  }
  await batch.commit();
  handlers = makeHandlers();
  await context.route(/^https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/, route =>
    route.abort(),
  );
});
test.afterEach(async () => {
  state.hold?.release.resolve();
  state.hold = null;
  expect(state.outside).toBe(0);
});
test.afterAll(async () => {
  state.hold?.release.resolve();
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  if (db) {
    const batch = db.batch();
    for (const uid of Object.values(users)) {
      batch.delete(db.doc('aiUsage/' + quotaId(uid)));
      batch.delete(db.doc('users/' + uid));
    }
    for (const source of RESEARCH_SOURCES) batch.delete(db.doc(catalog + source.id));
    batch.delete(db.doc('studentConsents/' + users.student));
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

test('all three HTTP features return safe reported usage and distinguish provider from function status', async () => {
  const bearer = await token();
  for (const [action, feature] of [
    ['chat', 'chat'],
    ['photo-analyze', 'photo-analysis'],
    ['research-search', 'rag'],
  ]) {
    const response = await post(action, bearer),
      value = response.body.observation;
    expect(response.status).toBe(200);
    safe(value);
    expect(value.feature).toBe(feature);
    expect(value.requestedModel).toBe('gpt-6-luna');
    expect(value.model).toBe('gpt-6-luna');
    expect(value.functionHttpStatus).toBe(200);
    expect(value.openaiHttpStatus).toBe(200);
    expect(value.apiAttemptCount).toBe(1);
    expect(value.outcome).toBe('success');
    expect(value.usageStatus).toBe('reported');
    expect(value.usage).toMatchObject(normalizedUsage);
    expect(value.cost.basis).toBe('measured');
    expect(value.cost.tokenUsd).toBeCloseTo(0.0000204, 12);
    expect(value.cost.totalUsd).toBeCloseTo(feature === 'rag' ? 0.0025204 : 0.0000204, 12);
  }
  expect(state.calls.map(call => call.feature)).toEqual(['chat', 'photo-analysis', 'rag']);
  expect((await quota()).dayCount).toBe(3);
});
test('missing usage is unverified across all features rather than fabricated zero tokens', async () => {
  state.missing = true;
  const bearer = await token();
  for (const action of ['chat', 'photo-analyze', 'research-search']) {
    const response = await post(action, bearer),
      value = response.body.observation;
    expect(response.status).toBe(200);
    safe(value);
    expect(value.apiAttemptCount).toBe(1);
    expect(value.usageStatus).toBe('unavailable');
    expect(Object.values(value.usage).every(item => item === null)).toBe(true);
    expect(value.cost.totalUsd).toBeNull();
  }
  expect(state.calls).toHaveLength(3);
});
test('key, permission, credit and throttling errors preserve allowed diagnostic categories and one attempt', async () => {
  const bearer = await token();
  for (const [status, code, diagnostic] of [
    [401, 'invalid_api_key', 'API_KEY_AUTHENTICATION'],
    [403, 'permission_denied', 'RESOURCE_PERMISSION'],
    [429, 'insufficient_quota', 'CREDIT_OR_ACCOUNT_LIMIT'],
    [429, 'rate_limit_exceeded', 'RATE_LIMIT'],
  ]) {
    state.error = { status, code };
    const response = await post('chat', bearer),
      value = response.body.observation;
    safe(value);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(value.functionHttpStatus).toBe(response.status);
    expect(value.openaiHttpStatus).toBe(status);
    expect(value.providerErrorCode).toBe(code);
    expect(value.diagnosticCode).toBe(diagnostic);
    expect(value.apiAttemptCount).toBe(1);
    expect(value.outcome).toBe('failure');
    expect(value.usageStatus).toBe('unavailable');
    expect(value.cost.totalUsd).toBeNull();
  }
  expect(state.calls).toHaveLength(4);
});
test('network errors have unknown provider HTTP status and no raw error text', async () => {
  state.error = { network: true };
  const response = await post('photo-analyze', await token()),
    value = response.body.observation;
  safe(value);
  expect(response.status).toBe(502);
  expect(value.diagnosticCode).toBe('NETWORK_FAILURE');
  expect(value.openaiHttpStatus).toBeNull();
  expect(value.apiAttemptCount).toBe(1);
  expect(value.outcome).toBe('failure');
  expect(state.calls).toHaveLength(1);
});
test('RAG cache hits have zero current calls and cannot recount prior tokens or File Search cost', async () => {
  const bearer = await token(),
    first = await post('research-search', bearer),
    quotaBefore = await quota();
  expect(first.status).toBe(200);
  expect(first.body.observation.rag.cache).toBe('miss');
  expect(first.body.observation.rag.fileSearchCalls).toBe(1);
  const second = await post('research-search', bearer),
    value = second.body.observation;
  safe(value);
  expect(second.status).toBe(200);
  expect(second.body.sources).toEqual(first.body.sources);
  expect(value.rag.cache).toBe('hit');
  expect(value.rag.fileSearchCalls).toBe(0);
  expect(value.apiAttemptCount).toBe(0);
  expect(value.model).toBeNull();
  expect(value.openaiHttpStatus).toBeNull();
  expect(value.usageStatus).toBe('not-called');
  expect(Object.values(value.usage).every(item => item === null)).toBe(true);
  expect(value.cost.basis).toBe('no-call');
  expect(value.cost.totalUsd).toBe(0);
  expect(await quota()).toEqual(quotaBefore);
  expect(state.calls).toHaveLength(1);
});
test('unverified evidence is failed verification and remains distinct from an empty search', async () => {
  const bearer = await token();
  state.hits = 'invalid';
  const invalid = await post('research-search', bearer);
  expect(invalid.status).toBe(200);
  expect(invalid.body.sources).toEqual([]);
  expect(invalid.body.observation.diagnosticCode).toBe('EVIDENCE_VERIFICATION_FAILED');
  expect(invalid.body.observation.outcome).toBe('failure');
  expect(invalid.body.observation.rag.rawResultCount).toBe(1);
  expect(invalid.body.observation.rag.approvalVerification).toBe('failed');
  state.hits = 'empty';
  const empty = await post('research-search', bearer);
  expect(empty.status).toBe(200);
  expect(empty.body.sources).toEqual([]);
  expect(empty.body.observation.diagnosticCode).toBe('NO_EVIDENCE');
  expect(empty.body.observation.outcome).toBe('no-evidence');
  expect(empty.body.observation.rag.rawResultCount).toBe(0);
  expect(empty.body.observation.rag.approvalVerification).toBe('no-evidence');
  expect(state.calls).toHaveLength(2);
  for (const response of [invalid, empty]) {
    safe(response.body.observation);
    expect(response.body.observation.rag.fileSearchCalls).toBe(1);
    expect(response.body.observation.usage).toMatchObject(normalizedUsage);
  }
});
test('anonymous and teacher calls are denied without provider work or student information in observations', async () => {
  const teacher = await token('teacher');
  for (const action of ['chat', 'photo-analyze', 'research-search'])
    for (const [bearer, status] of [
      [null, 401],
      [teacher, 403],
    ]) {
      const response = await post(action, bearer),
        value = response.body.observation;
      expect(response.status).toBe(status);
      safe(value);
      expect(value.apiAttemptCount).toBe(0);
      expect(value.openaiHttpStatus).toBeNull();
      expect(value.usageStatus).toBe('not-called');
      expect(value.cost.totalUsd).toBe(0);
    }
  expect(state.calls).toHaveLength(0);
  expect(await quota()).toBeNull();
});
test('RAG timeout excludes late cards and leaves unknown usage and cost unverified', async () => {
  const held = { started: deferred(), release: deferred() };
  state.hold = held;
  const pending = post('research-timeout', await token());
  await held.started.promise;
  const response = await pending,
    value = response.body.observation;
  safe(value);
  expect(response.status).toBe(502);
  expect(value.outcome).toBe('timeout');
  expect(value.diagnosticCode).toBe('TIMEOUT');
  expect(value.apiAttemptCount).toBe(1);
  expect(value.usageStatus).toBe('unavailable');
  expect(value.cost.totalUsd).toBeNull();
  expect(response.body.sources).toBeUndefined();
  held.release.resolve();
  state.hold = null;
  expect(state.calls).toHaveLength(1);
});
test('cancelling an authentic chat request records cancellation and excludes its late answer', async () => {
  const bearer = await token(),
    held = { started: deferred(), release: deferred() };
  state.hold = held;
  const aborter = new AbortController();
  const request = new Request(origin + '/.netlify/functions/chat', {
    method: 'POST',
    signal: aborter.signal,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + bearer,
    },
    body: JSON.stringify(bodyFor('chat')),
  });
  const pending = handlers.chat(request);
  await held.started.promise;
  aborter.abort();
  const response = await pending,
    body = await response.json(),
    value = body.observation;
  safe(value);
  expect(value.outcome).toBe('cancelled');
  expect(value.diagnosticCode).toBe('CANCELLED');
  expect(value.apiAttemptCount).toBe(1);
  expect(value.usageStatus).toBe('unavailable');
  expect(body.question).toBeUndefined();
  expect(body.continuation).toBeUndefined();
  expect(value.cost.totalUsd).toBeNull();
  held.release.resolve();
  state.hold = null;
});
test('browser rendering is observed separately from server card availability', async ({ page }) => {
  await db.doc('studentConsents/' + users.student).set(studentConsentFixture());
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: users.student + '@example.test', password },
  );
  await expect(page.locator('.account-role')).toHaveText('학생');
  await page.goto(origin + '/#/student/chat');
  await page.locator('#research-toggle').click();
  await expect(page.locator('#research-topic')).toHaveCount(0);
  await page.locator('#research-consent').click();
  await expect(page.locator('#research-consent')).toBeChecked();
  const requestSent = page.waitForRequest(
    request =>
      request.url() === origin + '/.netlify/functions/research-search' &&
      request.method() === 'POST',
  );
  const pending = page.waitForResponse(
    response => response.url() === origin + '/.netlify/functions/research-search',
  );
  await page.locator('#research-search').click();
  const response = await pending,
    body = await response.json();
  expect((await requestSent).postDataJSON()).toEqual({ topic: 'expression', consent: true });
  await expect(page.locator('#research-results li')).toHaveCount(1);
  expect(body.observation.rag.cardsAvailable).toBe(true);
  expect(body.observation.rag.cardsDisplayed).toBeNull();
  const summary = summarizeApiObservation({
    httpStatus: response.status(),
    body,
    renderedCardCount: await page.locator('#research-results li:visible').count(),
  });
  expect(summary.observation.rag.cardsDisplayed).toBe(true);
  safe(summary.observation);
  await page.locator('#research-toggle').click();
  await expect(page.locator('#research-results')).toHaveCount(0);
  const hidden = summarizeApiObservation({
    httpStatus: response.status(),
    body,
    renderedCardCount: await page.locator('#research-results li:visible').count(),
  });
  expect(hidden.observation.rag.cardsDisplayed).toBe(false);
  expect(state.calls).toHaveLength(1);
});
