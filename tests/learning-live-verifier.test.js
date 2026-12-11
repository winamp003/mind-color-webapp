import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import {
  LEARNING_RESEARCH_SOURCES,
  LEARNING_APPLICATION_CRITERIA,
  LEARNING_STORE_NAME,
  LEARNING_RESEARCH_VERSION,
} from '../server/learning-research-catalog.mjs';
import { LEARNING_SEARCH_QUERY, learningSourceKey } from '../server/learning-research-live.mjs';
import {
  learningVerificationArguments,
  learningVerificationPlan,
  createLearningVerificationFetch,
  learningVerificationChildEnvironment,
  createLearningVerificationRuntime,
  learningVerificationWrapper,
  learningVerificationPathAllowed,
  learningVerificationHttpListener,
  serveLearningVerification,
} from '../scripts/verify-learning-live.mjs';

const source = LEARNING_RESEARCH_SOURCES[0],
  criterion = LEARNING_APPLICATION_CRITERIA[0],
  evidence = source.evidence[0],
  CID = 'synthetic-verification-class';
function fixture() {
  const receipt = {
    schemaVersion: 1,
    storeName: LEARNING_STORE_NAME,
    corpusVersion: LEARNING_RESEARCH_VERSION,
    vectorStoreId: 'vs_synthetic_learning',
    sources: [
      {
        sourceId: source.id,
        edition: source.edition.id,
        sha256: source.documentHash,
        fileId: 'file-synthetic_learning',
        sourceKey: learningSourceKey(source.id, source.documentHash),
        indexingStatus: 'completed',
        rights: {
          approved: true,
          basis: 'written-permission',
          reviewedBy: 'synthetic reviewer',
          reviewedAt: '2026-12-07T00:00:00Z',
          reference: 'SYNTHETIC_PERMISSION',
        },
      },
    ],
  };
  const criteria = {
    schemaVersion: 1,
    criteria: [
      {
        criterionId: criterion.id,
        sourceId: source.id,
        version: criterion.version,
        approved: true,
        reviewedBy: 'synthetic teacher',
        reviewedAt: '2026-12-07T00:00:00Z',
        allowedSubjects: ['신재생에너지'],
        allowedGrades: ['10'],
      },
    ],
  };
  const env = {
    OPENAI_API_KEY: 'SYNTHETIC_SECRET_DO_NOT_ECHO',
    OPENAI_MODEL: 'gpt-6-luna',
    LEARNING_LIVE_VERIFICATION_APPROVED: 'true',
    LEARNING_WORKSHEETS_ENABLED: 'true',
    LEARNING_RESEARCH_API_ENABLED: 'true',
    LEARNING_GENERATION_ENABLED: 'true',
    VECTOR_STORE_ID: 'vs_emotion',
    LEARNING_VECTOR_STORE_ID: receipt.vectorStoreId,
    LEARNING_RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(receipt),
    LEARNING_APPROVED_CRITERIA: JSON.stringify(criteria),
    LEARNING_STORAGE_ZERO_COST_CONFIRMED: 'true',
  };
  return { env, receipt, criteria };
}
function searchPayload(s) {
  return {
    model: 'gpt-6-luna',
    store: false,
    reasoning: { effort: 'none' },
    input: LEARNING_SEARCH_QUERY,
    max_tool_calls: 1,
    max_output_tokens: 512,
    tool_choice: { type: 'file_search' },
    include: ['file_search_call.results'],
    tools: [
      {
        type: 'file_search',
        vector_store_ids: [s.env.LEARNING_VECTOR_STORE_ID],
        max_num_results: 3,
        filters: { type: 'in', key: 'source_key', value: [s.receipt.sources[0].sourceKey] },
      },
    ],
  };
}
function generationPayload() {
  return {
    model: 'gpt-6-luna',
    store: false,
    reasoning: { effort: 'none' },
    max_output_tokens: 2000,
    text: { format: { type: 'json_schema', name: 'mind_color_learning_support', strict: true } },
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'SYNTHETIC_CURRICULUM_ONLY' }] }],
  };
}
const options = (env, payload) => ({
  method: 'POST',
  redirect: 'error',
  headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
  signal: new AbortController().signal,
  body: JSON.stringify(payload),
});
const URL = 'https://api.openai.com/v1/responses';
const jsonResponse = value =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const usage = {
  input_tokens: 100,
  output_tokens: 5,
  total_tokens: 105,
  input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
};
test('default and --plan are offline while --serve requires the separate confirmation flag', () => {
  assert.deepEqual(learningVerificationArguments(), { mode: 'plan' });
  assert.deepEqual(learningVerificationArguments(['--plan']), { mode: 'plan' });
  assert.deepEqual(learningVerificationArguments(['--serve', '--confirm-live']), { mode: 'serve' });
  for (const args of [
    ['--serve'],
    ['--confirm-live'],
    ['--serve', '--serve'],
    ['--plan', '--confirm-live'],
    ['--serve', '--confirm-live', '--other'],
  ])
    assert.throws(() => learningVerificationArguments(args), /LEARNING_LIVE_ARGUMENTS_INVALID/);
  const plan = learningVerificationPlan({ env: {} });
  assert.equal(plan.status, 'held');
  assert.equal(plan.networkRequests, 0);
  assert.equal(plan.actualApiAttempts, 0);
  assert.deepEqual(plan.syntheticScope, { subject: '신재생에너지', grade: '10' });
});
test('offline CLI output contains only safe readiness data and performs no serve operation', () => {
  const env = fixture().env;
  const result = spawnSync(process.execPath, ['scripts/verify-learning-live.mjs', '--plan'], {
    encoding: 'utf8',
    env: { ...learningVerificationChildEnvironment(process.env), ...env },
  });
  assert.equal(result.status, 0);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.mode, 'offline-plan');
  assert.equal(plan.networkRequests, 0);
  assert.ok(!result.stdout.includes(env.OPENAI_API_KEY));
  assert.ok(!result.stdout.includes('file-synthetic_learning'));
  assert.ok(!result.stdout.includes('synthetic reviewer'));
});
test('every live flag, exact approved renewable-energy high-school synthetic scope and disabled debug logging is required', () => {
  const s = fixture();
  assert.equal(learningVerificationPlan(s).status, 'ready-for-manual-live-verification');
  for (const key of [
    'LEARNING_LIVE_VERIFICATION_APPROVED',
    'LEARNING_WORKSHEETS_ENABLED',
    'LEARNING_RESEARCH_API_ENABLED',
    'LEARNING_GENERATION_ENABLED',
    'OPENAI_API_KEY',
    'LEARNING_STORAGE_ZERO_COST_CONFIRMED',
  ])
    assert.equal(learningVerificationPlan({ env: { ...s.env, [key]: '' } }).status, 'held', key);
  for (const added of [
    { NODE_OPTIONS: '--inspect' },
    { DEBUG: '*' },
    { VITE_OPENAI_API_KEY: 'unsafe' },
    { NETLIFY: 'true' },
  ])
    assert.equal(learningVerificationPlan({ env: { ...s.env, ...added } }).status, 'held');
  s.criteria.criteria[0].allowedGrades = ['12'];
  s.env.LEARNING_APPROVED_CRITERIA = JSON.stringify(s.criteria);
  assert.equal(learningVerificationPlan(s).flags.syntheticScopeApproved, false);
});
test('shared guarded transport permits at most three searches and ten additional generations inside the approved twenty-cent budget', async () => {
  const s = fixture(),
    calls = [],
    guard = createLearningVerificationFetch({
      env: s.env,
      fetchImpl: async (url, opts) => {
        calls.push({ url, opts });
        return jsonResponse({});
      },
    });
  for (let i = 0; i < 3; i++) await guard.fetch(URL, options(s.env, searchPayload(s)));
  for (let i = 0; i < 10; i++) await guard.fetch(URL, options(s.env, generationPayload()));
  assert.equal(calls.length, 13);
  assert.deepEqual(guard.state, {
    searchAttempts: 3,
    generationAttempts: 10,
    totalAttempts: 13,
    reservedUsd: 0.184,
    budgetUsd: 0.2,
    automaticRetries: 0,
  });
  await assert.rejects(
    guard.fetch(URL, options(s.env, searchPayload(s))),
    /LEARNING_LIVE_CALL_LIMIT/,
  );
  await assert.rejects(
    guard.fetch(URL, options(s.env, generationPayload())),
    /LEARNING_LIVE_CALL_LIMIT/,
  );
  assert.equal(calls.length, 13);
});
test('failed and concurrent attempts consume limits without automatic retry or refunds', async () => {
  const s = fixture();
  let count = 0;
  const guard = createLearningVerificationFetch({
    env: s.env,
    fetchImpl: async () => {
      count++;
      throw Error('SYNTHETIC_UNCERTAIN_TRANSPORT');
    },
  });
  for (let i = 0; i < 3; i++)
    await assert.rejects(guard.fetch(URL, options(s.env, searchPayload(s))));
  await assert.rejects(
    guard.fetch(URL, options(s.env, searchPayload(s))),
    /LEARNING_LIVE_CALL_LIMIT/,
  );
  assert.equal(count, 3);
  assert.equal(guard.state.reservedUsd, 0.024);
  const other = createLearningVerificationFetch({
      env: s.env,
      fetchImpl: async () => jsonResponse({}),
    }),
    settled = await Promise.allSettled(
      Array.from({ length: 4 }, () => other.fetch(URL, options(s.env, searchPayload(s)))),
    );
  assert.equal(settled.filter(v => v.status === 'fulfilled').length, 3);
  assert.equal(other.state.searchAttempts, 3);
});
test('foreign endpoints, arbitrary queries, changed corpus/model, tools and unapproved requests are blocked before fetch', async () => {
  const s = fixture();
  let calls = 0;
  const guard = createLearningVerificationFetch({
    env: s.env,
    fetchImpl: async () => {
      calls++;
      return jsonResponse({});
    },
  });
  for (const [url, p] of [
    ['https://api.openai.com/v1/vector_stores', searchPayload(s)],
    [URL, { ...searchPayload(s), input: 'STUDENT_PRIVATE_STORY' }],
    [URL, { ...searchPayload(s), model: 'gpt-6' }],
    [URL, { ...generationPayload(), tools: [] }],
    [URL, { ...generationPayload(), max_output_tokens: 3000 }],
  ]) {
    await assert.rejects(guard.fetch(url, options(s.env, p)), /LEARNING_LIVE_REQUEST_REJECTED/);
  }
  s.env.LEARNING_LIVE_VERIFICATION_APPROVED = 'false';
  await assert.rejects(
    guard.fetch(URL, options(s.env, searchPayload(s))),
    /LEARNING_LIVE_NOT_APPROVED/,
  );
  assert.equal(calls, 0);
});
test('a lower budget stops generation and an increased budget cannot bypass the run cap', async () => {
  const s = fixture(),
    guard = createLearningVerificationFetch({
      env: s.env,
      budgetUsd: 0.008,
      fetchImpl: async () => jsonResponse({}),
    });
  await guard.fetch(URL, options(s.env, searchPayload(s)));
  await assert.rejects(
    guard.fetch(URL, options(s.env, generationPayload())),
    /LEARNING_LIVE_CALL_LIMIT/,
  );
  for (const budgetUsd of [0, 0.21, NaN, Infinity])
    assert.throws(
      () => createLearningVerificationFetch({ budgetUsd }),
      /LEARNING_LIVE_BUDGET_INVALID/,
    );
});
test('Vite child receives a minimal environment with blank Firebase and no server secrets', () => {
  const env = {
    PATH: 'synthetic-path',
    SystemRoot: 'synthetic-system',
    TEMP: 'synthetic-temp',
    OPENAI_API_KEY: 'SECRET',
    CHAT_SESSION_SECRET: 'SECRET',
    GOOGLE_APPLICATION_CREDENTIALS: 'PRIVATE_PATH',
    FIREBASE_PRIVATE_KEY: 'SECRET',
    LEARNING_APPROVED_CRITERIA: 'PRIVATE',
    LEARNING_RESEARCH_APPROVED_DOCUMENTS: 'PRIVATE',
    NODE_OPTIONS: '--inspect',
    VITE_FIREBASE_API_KEY: 'public-old',
  };
  const child = learningVerificationChildEnvironment(env);
  assert.equal(child.PATH, 'synthetic-path');
  assert.equal(child.SystemRoot, 'synthetic-system');
  assert.equal(child.VITE_FIREBASE_API_KEY, '');
  for (const key of [
    'OPENAI_API_KEY',
    'CHAT_SESSION_SECRET',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'FIREBASE_PRIVATE_KEY',
    'LEARNING_APPROVED_CRITERIA',
    'LEARNING_RESEARCH_APPROVED_DOCUMENTS',
    'NODE_OPTIONS',
  ])
    assert.ok(!Object.hasOwn(child, key));
  assert.ok(!JSON.stringify(child).includes('SECRET'));
  assert.ok(!JSON.stringify(child).includes('PRIVATE_PATH'));
});
test('runtime seeds only a synthetic original and draft with no AI, approval, delivery or private records', async () => {
  const s = fixture();
  let calls = 0;
  const runtime = await createLearningVerificationRuntime({
    env: s.env,
    fetchImpl: async () => {
      calls++;
      throw Error('NO_AUTOMATIC_CALL');
    },
  });
  assert.equal(calls, 0);
  const sheets = [...runtime.deps.data.entries()].filter(([p]) =>
    p.startsWith('learningWorksheets/'),
  );
  assert.equal(sheets.length, 1);
  const sheet = sheets[0][1];
  assert.equal(sheet.status, 'draft');
  assert.equal(sheet.draft, null);
  assert.equal(sheet.approval, null);
  assert.equal(sheet.support.useEmotion, false);
  assert.equal(sheet.base.subject, '신재생에너지');
  assert.equal(sheet.base.unit, '태양광 발전의 전력과 전기에너지');
  assert.ok(sheet.base.items[0].prompt.includes('20V'));
  assert.ok(sheet.base.items[0].prompt.includes('6A'));
  assert.equal(sheet.base.items[0].points, 10);
  assert.equal(sheet.base.fixed.points, '10');
  assert.ok(sheet.base.fixed.assessmentCriteria.includes('120W'));
  assert.deepEqual(sheet.support.preferences, ['단계별 설명']);
  assert.ok(
    ![...runtime.deps.data.keys()].some(p =>
      /learningDeliveries|privateRecords|sharedRecords|learningAiUsage/.test(p),
    ),
  );
  assert.equal(runtime.deps.mockProviderAllowed, false);
  assert.equal(runtime.summary().budget.totalAttempts, 0);
  assert.equal(runtime.summary().firebase, 'not used');
  await assert.rejects(
    runtime.deps.authorize('a-real-firebase-token'),
    e => e.code === 'ACCESS_DENIED',
  );
});
test('manual existing handler workflow uses two mocked API calls and preserves teacher review/PDF/student separation', async () => {
  const s = fixture();
  let calls = 0;
  const runtime = await createLearningVerificationRuntime({
    env: s.env,
    fetchImpl: async (_url, opts) => {
      calls++;
      const payload = JSON.parse(opts.body);
      return jsonResponse(
        payload.tools
          ? {
              status: 'completed',
              model: 'gpt-6-luna',
              usage,
              output: [
                {
                  type: 'file_search_call',
                  status: 'completed',
                  results: [
                    {
                      file_id: 'file-synthetic_learning',
                      text: evidence.quote + '\n' + evidence.page,
                    },
                  ],
                },
              ],
            }
          : {
              status: 'completed',
              model: 'gpt-6-luna',
              usage,
              output: [
                {
                  type: 'message',
                  role: 'assistant',
                  status: 'completed',
                  content: [
                    {
                      type: 'output_text',
                      text: JSON.stringify({
                        changes: [
                          {
                            id: 'c1',
                            text: '먼저 주어진 전압·전류·시간과 구할 양의 단위를 표시하고 풀이 순서를 설명하세요.',
                          },
                        ],
                      }),
                    },
                  ],
                },
              ],
            },
      );
    },
    renderPdf: async v => ({
      bytes: Buffer.from('%PDF-1.7\nSYNTHETIC_PDF_TRANSPORT_ONLY'),
      contentHash: v.hash,
      filename: 'synthetic.pdf',
    }),
  });
  let sheet = runtime.deps.data.get('learningWorksheets/' + runtime.initialWorksheetId);
  const request = async (action, extra = {}, role = 'teacher') => {
    const body = {
      action,
      classId: CID,
      requestId: randomUUID(),
      ...(!['student-list', 'student-detail'].includes(action)
        ? { worksheetId: sheet.id, revision: sheet.revision }
        : {}),
      ...extra,
    };
    const res = await runtime.handler(
      new Request('http://127.0.0.1:49000/__learning/worksheets', {
        method: 'POST',
        headers: {
          origin: 'http://127.0.0.1:49000',
          Authorization: 'Bearer ' + role,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
    if (res.headers.get('content-type').includes('application/json')) {
      const data = await res.json();
      if (data.worksheet) sheet = data.worksheet;
      return { res, data };
    }
    return { res };
  };
  assert.equal((await request('search')).res.status, 200);
  assert.equal(sheet.criteria[0].status, 'draft');
  assert.equal(calls, 1);
  assert.equal(
    (await request('criterion-review', { criterionId: criterion.id, decision: 'approved' })).res
      .status,
    200,
  );
  assert.equal(
    (
      await request('plan', {
        changes: [
          {
            id: 'change-1',
            itemId: 'Q1',
            field: 'instruction',
            proposed: '필요한 정보를 표시하며 시작하세요.',
            reason: '원래 문제를 그대로 수행하도록 안내합니다.',
            method: '교사가 확인한 짧은 안내',
            evidenceIds: [evidence.id],
          },
        ],
      })
    ).res.status,
    200,
  );
  assert.equal((await request('generate')).res.status, 200);
  assert.equal(calls, 2);
  assert.equal(sheet.draft.mode, 'openai');
  assert.equal(sheet.status, 'draft');
  assert.equal((await request('publish')).res.status, 409);
  assert.equal(
    (await request('review', { changeId: 'change-1', decision: 'approved' })).res.status,
    200,
  );
  assert.equal(
    (
      await request('approve', {
        checks: {
          curriculum: true,
          correctness: true,
          units: true,
          figures: true,
          noAnswerLeak: true,
        },
      })
    ).res.status,
    200,
  );
  const pdf = await request('pdf', { basic: false });
  assert.equal(pdf.res.status, 200);
  assert.equal(pdf.res.headers.get('x-worksheet-hash'), sheet.approval.hash);
  assert.equal(runtime.summary().progress.published, false);
  const published = await request('publish');
  assert.equal(published.res.status, 200);
  const student = await request(
    'student-detail',
    { deliveryId: published.data.deliveryId },
    'student',
  );
  assert.equal(student.res.status, 200);
  assert.ok(!JSON.stringify(student.data).includes('assessmentCriteria'));
  const summary = runtime.summary();
  assert.equal(summary.budget.totalAttempts, 2);
  assert.equal(summary.progress.studentViewServed, true);
  assert.equal(summary.progress.approvedHash, summary.progress.pdfHash);
  assert.ok(!JSON.stringify(summary).includes(s.env.OPENAI_API_KEY));
  assert.ok(!JSON.stringify(summary).includes('검증용 교사 비공개'));
  assert.equal(calls, 2);
});
test('wrapper uses existing manual controller/view and blocks nonessential filesystem routes', () => {
  const wrapper = learningVerificationWrapper();
  assert.ok(wrapper.module.includes("from '/src/learning-worksheets.js'"));
  assert.ok(wrapper.module.includes("from '/src/views/learning-worksheets.js'"));
  assert.ok(wrapper.module.includes('controller.click'));
  assert.ok(!wrapper.module.includes('createWorksheetDemoHandler'));
  assert.ok(!wrapper.module.includes('OPENAI_API_KEY'));
  for (const p of [
    '/',
    '/src/learning-worksheets.js',
    '/src/views/learning-worksheets.js',
    '/src/style.css',
    '/__learning/status',
  ])
    assert.equal(learningVerificationPathAllowed(p), true);
  for (const p of [
    '/.env.server.local',
    '/server/learning-worksheet-firebase.mjs',
    '/scripts/verify-learning-live.mjs',
    '/@fs/C:/private.json',
    '/src/main.js',
    '/tests/fixture.json',
  ])
    assert.equal(learningVerificationPathAllowed(p), false);
});
function fakeRequest({
  path = '/__learning/status',
  method = 'GET',
  host = '127.0.0.1:48002',
  origin,
  remote = '127.0.0.1',
  body = '{}',
} = {}) {
  return {
    url: path,
    method,
    headers: { host, ...(origin ? { origin } : {}), 'content-type': 'application/json' },
    socket: { remoteAddress: remote },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body);
    },
  };
}
function fakeResponse() {
  const res = new EventEmitter();
  res.headers = {};
  res.writableEnded = false;
  res.setHeader = (k, v) => (res.headers[k] = v);
  res.end = body => {
    res.body = body;
    res.writableEnded = true;
  };
  return res;
}
test('HTTP bridge enforces loopback host/origin and never forwards cross-origin requests', async () => {
  let forwarded = 0;
  const runtime = {
      summary: () => ({ safe: true }),
      handler: async () => {
        forwarded++;
        return jsonResponse({ safe: true });
      },
    },
    listener = learningVerificationHttpListener({
      runtime,
      getOrigin: () => 'http://127.0.0.1:48002',
    });
  for (const req of [
    fakeRequest({ host: 'attacker.test' }),
    fakeRequest({ remote: '192.0.2.1' }),
    fakeRequest({
      path: '/__learning/worksheets',
      method: 'POST',
      origin: 'https://attacker.test',
    }),
    fakeRequest({ path: '/__learning/worksheets', method: 'POST' }),
  ]) {
    const res = fakeResponse();
    await listener(req, res);
    assert.equal(res.statusCode, 403);
  }
  assert.equal(forwarded, 0);
  const status = fakeResponse();
  await listener(fakeRequest(), status);
  assert.equal(status.statusCode, 200);
  const okay = fakeResponse();
  await listener(
    fakeRequest({
      path: '/__learning/worksheets',
      method: 'POST',
      origin: 'http://127.0.0.1:48002',
    }),
    okay,
  );
  assert.equal(okay.statusCode, 200);
  assert.equal(forwarded, 1);
});
test('serve wiring is tested with fake sockets and a fake stripped Vite child, never a real listener', async () => {
  const s = fixture(),
    server = new EventEmitter();
  let listened,
    spawned,
    closed = false;
  server.listen = (port, host, cb) => {
    listened = { port, host };
    queueMicrotask(cb);
  };
  server.address = () => ({ port: 48001 });
  server.close = cb => {
    closed = true;
    queueMicrotask(cb);
  };
  server.closeAllConnections = () => {};
  const child = new EventEmitter();
  child.exitCode = null;
  child.send = message => {
    if (message.type === 'shutdown') {
      child.exitCode = 0;
      queueMicrotask(() => child.emit('exit', 0));
    }
  };
  child.kill = () => {};
  const output = [];
  const session = await serveLearningVerification({
    env: s.env,
    fetchImpl: async () => {
      throw Error('NO_AUTOMATIC_NETWORK');
    },
    httpServerFactory: () => server,
    spawnImpl: (command, args, options) => {
      spawned = { command, args, options };
      queueMicrotask(() => child.emit('message', { type: 'ready', port: 48002 }));
      return child;
    },
    write: value => output.push(value),
  });
  assert.deepEqual(listened, { port: 0, host: '127.0.0.1' });
  assert.equal(session.origin, 'http://127.0.0.1:48002');
  assert.equal(spawned.options.windowsHide, true);
  assert.equal(spawned.options.shell, false);
  assert.ok(!Object.hasOwn(spawned.options.env, 'OPENAI_API_KEY'));
  assert.equal(session.runtime.summary().budget.totalAttempts, 0);
  assert.ok(!output.join('').includes(s.env.OPENAI_API_KEY));
  await session.close();
  assert.equal(closed, true);
});

test(
  'real isolated Vite child serves the existing modules and memory API with injected network disabled',
  { timeout: 30000 },
  async () => {
    const s = fixture();
    let upstream = 0;
    const session = await serveLearningVerification({
      env: s.env,
      fetchImpl: async () => {
        upstream++;
        throw Error('EXTERNAL_NETWORK_DISABLED_FOR_SMOKE');
      },
      write: () => {},
    });
    try {
      for (const path of [
        '/',
        '/__learning-wrapper.js',
        '/src/learning-worksheets.js',
        '/src/views/learning-worksheets.js',
        '/src/ui.js',
        '/src/api.js',
        '/src/style.css',
        '/src/ui-preview.css',
        '/@vite/client',
      ]) {
        const response = await fetch(session.origin + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        assert.equal(response.status, 200, path);
        const body = await response.text();
        assert.ok(!body.includes(s.env.OPENAI_API_KEY), path);
      }
      for (const path of [
        '/.env.server.local',
        '/server/learning-worksheet-firebase.mjs',
        '/scripts/verify-learning-live.mjs',
        '/src/main.js',
      ])
        assert.equal((await fetch(session.origin + path)).status, 404, path);
      const response = await fetch(session.origin + '/__learning/worksheets', {
        method: 'POST',
        headers: {
          Origin: session.origin,
          Authorization: 'Bearer teacher',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'list', classId: CID }),
        redirect: 'error',
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).worksheets.length, 1);
      assert.equal(upstream, 0);
      assert.equal(session.runtime.summary().budget.totalAttempts, 0);
    } finally {
      await session.close();
    }
  },
);
