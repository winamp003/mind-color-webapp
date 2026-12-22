import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { RESEARCH_SOURCES } from '../../server/research-sources.mjs';
import { RESEARCH_SEARCH_TERMS } from '../../server/research-search.mjs';
import { fileSearchResponse } from '../fixtures/research.js';
// Actual function exports behind a loopback HTTP harness, not Netlify runtime.
const project = 'demo-mind-color',
  store = 'vs_local_http_fixture',
  password = process.env.MIND_COLOR_TEST_PASSWORD;
const users = {
  student: 'research-http-student',
  other: 'research-http-other',
  teacher: 'research-http-teacher',
};
const keys = ['RESEARCH_API_ENABLED', 'VECTOR_STORE_ID', 'RESEARCH_APPROVED_DOCUMENTS'],
  previous = new Map(keys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch,
  digest = value => createHash('sha256').update(value).digest('hex');
const approved = source => ({
  sha256: digest('synthetic-pdf:' + source.id),
  version: 'http-fixture-v1',
  edition: source.edition,
});
const catalog = 'researchCatalog/' + digest(store) + '/papers/';
let app,
  auth,
  db,
  server,
  origin,
  handlers,
  revision = 0;
const state = { requests: [], chats: [], searches: [], outside: 0, fail: false, gate: null };
function barrier() {
  let release;
  const wait = new Promise(resolve => {
    release = resolve;
  });
  return { wait, release };
}
async function guardedFetch(url, options = {}) {
  if (String(url) === 'https://api.openai.com/v1/responses') {
    const body = JSON.parse(options.body);
    if (body.tools) {
      state.searches.push(body);
      const source = RESEARCH_SOURCES.find(
        item => RESEARCH_SEARCH_TERMS[item.paper.topic] === body.input,
      );
      if (!source) throw Error('Unexpected research topic.');
      const gate = state.gate;
      if (gate) await gate.wait;
      if (state.fail) return Response.json({ error: { code: 'unavailable' } }, { status: 503 });
      const text = [source.paper.quote, ...source.additionalEvidence.map(pair => pair.quote)].join(
        ' ',
      );
      return fileSearchResponse([
        { file_id: 'file-http-' + source.id, text },
        { file_id: 'file-unapproved', text },
      ]);
    }
    state.chats.push(body);
    const question =
      body.input.length > 1
        ? 'What would you say next about folding the paper star?'
        : 'What do you remember about folding the paper star?';
    return Response.json({
      status: 'completed',
      model: 'gpt-6-luna',
      usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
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
    const pathname = new URL(req.url, origin).pathname,
      action = pathname.startsWith('/.netlify/functions/')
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
        abort = new AbortController(),
        headers = new Headers();
      res.once('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      for (const [key, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      if (body.length) {
        try {
          state.requests.push({ action, body: JSON.parse(body.toString()) });
        } catch {}
      }
      const result = await handlers[action](
        new Request(origin + req.url, {
          method: req.method,
          headers,
          ...(!['GET', 'HEAD'].includes(req.method) ? { body } : {}),
          signal: abort.signal,
        }),
      );
      if (res.destroyed) return;
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    const headers = { ...req.headers };
    delete headers.host;
    delete headers.connection;
    const result = await originalFetch('http://127.0.0.1:5174' + req.url, {
        method: req.method,
        headers,
        redirect: 'manual',
      }),
      outgoing = Object.fromEntries(result.headers);
    delete outgoing['content-encoding'];
    delete outgoing['content-length'];
    res.writeHead(result.status, outgoing);
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    if (!res.destroyed) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end('{"error":{"code":"LOCAL_HTTP_HARNESS_UNAVAILABLE"}}');
    }
  }
}
async function seed() {
  revision++;
  const batch = db.batch();
  for (const source of RESEARCH_SOURCES) {
    const approval = approved(source);
    batch.set(db.doc(catalog + source.id), {
      id: source.id,
      state: 'active',
      version: revision,
      active: {
        version: revision,
        fileId: 'file-http-' + source.id,
        sourceKey: 'http-source-' + source.id,
        sha256: approval.sha256,
        paper: { ...source.paper, sourceVersion: approval.version, edition: approval.edition },
      },
    });
  }
  const quota = createHmac('sha256', process.env.CHAT_SESSION_SECRET)
    .update('quota:v1:')
    .update(users.student)
    .digest('hex');
  batch.delete(db.doc('aiUsage/' + quota));
  await batch.commit();
}
async function login(page) {
  await page.goto(origin + '/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.locator('#login-email').fill(users.student + '@example.test');
  await page.locator('#login-password').fill(password);
  await page.locator('#login-form button[type="submit"]').click();
  await expect(page.locator('.account-role')).toHaveText('학생');
}
async function openChat(page) {
  await page.goto(origin + '/#/student/chat');
  await expect(page.locator('#chat-input')).toBeVisible();
}
async function sendChat(page, text, count) {
  if (await page.locator('#chat-consent').count()) await page.locator('#chat-consent').click();
  await expect(page.locator('#chat-form button[type="submit"]')).toBeEnabled();
  await page.locator('#chat-input').fill(text);
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('.guide-message')).toHaveCount(count);
}
async function choose(page) {
  if ((await page.locator('#research-toggle').getAttribute('aria-expanded')) !== 'true')
    await page.locator('#research-toggle').click();
  await expect(page.locator('#research-topic')).toHaveCount(0);
  await expect(page.locator('#research-search-form')).toContainText(
    '감정에 이름 붙이기와 정서조절',
  );
  if (!(await page.locator('#research-consent').isChecked()))
    await page.locator('#research-consent').click();
  await expect(page.locator('#research-search')).toBeEnabled();
}
async function token(key) {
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
  const body = await response.json();
  if (!body.idToken) throw Error('Synthetic sign-in failed.');
  return body.idToken;
}
const post = (action, bearer, body) =>
  originalFetch(origin + '/.netlify/functions/' + action, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: JSON.stringify(body),
  });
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
  app = initializeApp({ projectId: project }, 'research-http-tests');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const [key, uid] of Object.entries(users)) {
    try {
      await auth.createUser({ uid, email: uid + '@example.test', password });
    } catch (error) {
      if (!['auth/uid-already-exists', 'auth/email-already-exists'].includes(error.code))
        throw error;
      await auth.updateUser(uid, { password });
    }
    await auth.setCustomUserClaims(uid, { role: key === 'teacher' ? 'teacher' : 'student' });
  }
  globalThis.fetch = guardedFetch;
  handlers = {
    chat: (await import('../../netlify/functions/chat.mjs')).default,
    'research-search': (await import('../../netlify/functions/research-search.mjs')).default,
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
  state.fail = false;
  state.gate = null;
  await seed();
  // Non-browser topic requests share the same student as the UI.
  await db
    .doc('studentConsents/' + users.student)
    .set(studentConsentFixture({ text: true, research: true }));
  await db.doc('studentConsents/' + users.other).set(studentConsentFixture({ text: true }));
  await context.route(/^https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/, route =>
    route.abort(),
  );
});
test.afterEach(async () => {
  state.gate?.release();
  state.gate = null;
  expect(state.outside).toBe(0);
});
test.afterAll(async () => {
  state.gate?.release();
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  globalThis.fetch = originalFetch;
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (app) await deleteApp(app);
});
test('HTTP chat preserves continuation across all three approved research topics', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  const first = 'I folded a paper star.';
  await sendChat(page, first, 1);
  expect(state.searches.length).toBe(0);
  const bearer = await token('student');
  for (const source of RESEARCH_SOURCES) {
    const before = state.requests.filter(item => item.action === 'research-search').length;
    if (source.paper.topic === 'expression') {
      await choose(page);
      await expect(page.locator('#research-results')).toHaveCount(0);
      expect(state.requests.filter(item => item.action === 'research-search').length).toBe(before);
      await page.locator('#research-search').click();
      await expect(page.locator('#research-results li')).toHaveCount(1);
      for (const value of [
        source.paper.title,
        source.paper.authors[0],
        String(source.paper.year),
        source.paper.doi,
        source.paper.quote,
        source.scopeNote,
      ])
        await expect(page.locator('#research-results')).toContainText(value);
      await page.locator('#research-toggle').click();
    } else {
      const response = await post('research-search', bearer, {
        topic: source.paper.topic,
        consent: true,
      });
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result.sources).toHaveLength(1);
      for (const value of [
        source.paper.title,
        source.paper.authors[0],
        String(source.paper.year),
        source.paper.doi,
        source.paper.quote,
        source.scopeNote,
      ])
        expect(JSON.stringify(result.sources[0])).toContain(value);
    }
    await expect(page.locator('.guide-message')).toHaveCount(1);
  }

  const count = state.searches.length;
  await page.locator('#research-toggle').click();
  await page.locator('#research-toggle').click();
  expect(state.searches.length).toBe(count);
  await sendChat(page, 'I want to keep discussing that activity.', 2);
  expect(state.chats.length).toBe(2);
  expect(state.searches.length).toBe(3);
  const next = state.chats[1],
    serialized = JSON.stringify(next.input);
  expect(
    next.input.length === 3 &&
      next.input[0].content === first &&
      next.input[1].role === 'assistant',
  ).toBe(true);
  expect(state.chats.every(body => body.tools === undefined)).toBe(true);
  expect(
    RESEARCH_SOURCES.every(
      source =>
        !serialized.includes(source.paper.quote) && !serialized.includes(source.paper.title),
    ),
  ).toBe(true);
  expect(
    state.requests
      .filter(item => item.action === 'research-search')
      .every(
        item =>
          Object.keys(item.body).sort().join(',') === 'consent,topic' && item.body.consent === true,
      ),
  ).toBe(true);
  expect(
    state.searches.every(
      body =>
        body.max_tool_calls === 1 && body.tools[0].max_num_results === 3 && body.store === false,
    ),
  ).toBe(true);
});
test('pending duplicate clicks make one HTTP search and failure preserves chat', async ({
  page,
}) => {
  await login(page);
  await openChat(page);
  await sendChat(page, 'I folded a paper star.', 1);
  await choose(page);
  state.gate = barrier();
  await page.evaluate(() => {
    document.querySelector('#research-search').click();
    document.querySelector('#research-search')?.click();
  });
  await expect.poll(() => state.searches.length).toBe(1);
  await expect(page.locator('#research-search-form')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#research-search')).toBeDisabled();
  expect(state.requests.filter(item => item.action === 'research-search').length).toBe(1);
  state.gate.release();
  state.gate = null;
  await expect(page.locator('#research-results li')).toHaveCount(1);
  await page.locator('#research-toggle').click();
  await choose(page);
  await expect(page.locator('#research-results')).toHaveCount(0);
  await seed();
  state.fail = true;
  await page.locator('#research-search').click();
  await expect(page.locator('#research-error')).toBeVisible();
  await expect(page.locator('.guide-message')).toHaveCount(1);
  await page.locator('#research-toggle').click();
  await sendChat(page, 'I want to discuss the same activity.', 2);
  expect(state.chats[1].input.length).toBe(3);
  expect(state.searches.length).toBe(2);
});
test('close, navigation and logout discard pending HTTP research responses', async ({ page }) => {
  await login(page);
  await openChat(page);
  for (const [index, action] of ['close', 'navigate', 'logout'].entries()) {
    // Each fixed expression case needs a fresh trusted revision to avoid a valid cache hit.
    const source = RESEARCH_SOURCES.find(item => item.paper.topic === 'expression'),
      currentRevision = ++revision;
    await db
      .doc(catalog + source.id)
      .update({ version: currentRevision, 'active.version': currentRevision });
    await choose(page);
    state.gate = barrier();
    const before = state.searches.length;
    await page.locator('#research-search').click();
    await expect.poll(() => state.searches.length).toBe(before + 1);
    if (action === 'close') await page.locator('#research-toggle').click();
    if (action === 'navigate') await page.locator('.main-nav a[href="#/student/home"]').click();
    if (action === 'logout') {
      await page.locator('.account-menu summary').click();
      await page.locator('[data-action="logout"]').click();
      await expect(page.locator('#login-form')).toBeVisible();
    }
    state.gate.release();
    state.gate = null;
    if (action === 'navigate') await page.locator('.main-nav a[href="#/student/chat"]').click();
    if (action === 'logout') {
      await login(page);
      await openChat(page);
    }
    await expect(page.locator('#research-results')).toHaveCount(0);
    await expect(page.locator('#research-toggle')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#research-toggle').click();
    await expect(page.locator('#research-topic')).toHaveCount(0);
    await expect(page.locator('#research-search-form')).toContainText(
      '감정에 이름 붙이기와 정서조절',
    );
    expect(state.searches.length).toBe(before + 1);
    await page.locator('#research-toggle').click();
  }
});
test('HTTP functions enforce student role, consent and UID-bound continuation', async () => {
  const student = await token('student'),
    other = await token('other'),
    teacher = await token('teacher');
  expect((await post('research-search', null, { topic: 'expression', consent: true })).status).toBe(
    401,
  );
  expect(
    (await post('research-search', teacher, { topic: 'expression', consent: true })).status,
  ).toBe(403);
  expect(
    (await post('research-search', student, { topic: 'expression', consent: false })).status,
  ).toBe(400);
  expect(
    (
      await post('research-search', student, {
        topic: 'expression',
        consent: true,
        privateRecord: 'synthetic forbidden input',
      })
    ).status,
  ).toBe(400);
  expect(state.searches.length).toBe(0);
  const first = await post('chat', student, { message: 'I folded a paper star.', consent: true });
  expect(first.status).toBe(200);
  const body = await first.json();
  expect(
    (
      await post('chat', other, {
        message: 'An unrelated synthetic request.',
        consent: true,
        continuation: body.continuation,
      })
    ).status,
  ).toBe(400);
  expect(state.chats.length).toBe(1);
  expect(state.searches.length).toBe(0);
});

test('server consent revocation overrides asserted chat and search flags, even on a cache hit', async () => {
  const student = await token('student');
  const research = { topic: 'expression', consent: true };
  expect((await post('research-search', student, research)).status).toBe(200);
  expect(state.searches).toHaveLength(1);
  await db.doc('studentConsents/' + users.student).set(studentConsentFixture());
  for (const [endpoint, body] of [
    ['research-search', research],
    ['chat', { message: 'Synthetic blocked request.', consent: true }],
  ]) {
    const response = await post(endpoint, student, body);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('CONSENT_REQUIRED');
  }
  expect(state.searches).toHaveLength(1);
  expect(state.chats).toHaveLength(0);
});
