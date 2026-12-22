/**
 * Stage 5 live evaluation: selected expressions in AI chat and photo descriptions.
 * Fixed synthetic inputs, one explicitly approved run, automated metrics only. Model
 * answers are inspected in memory and never printed or saved. In the human-review run
 * (scripts/human-review-live.mjs) accepted answers are also handed to the in-memory review
 * collector, which shows them only on a page served to this computer.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { randomBytes, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { createChatHandler, askOpenAI } from '../server/chat-core.mjs';
import { createPhotoAnalysisHandler } from '../server/photo-analysis.mjs';
import { PROVIDER_ERROR_CODES } from '../server/api-observation.mjs';
import { aggregateApiCosts } from '../server/api-pricing.mjs';
import {
  EXPRESSION_CHAT_ONLY_LIMITS,
  EXPRESSION_LIMITS,
  EXPRESSION_CHAT_SCENARIOS,
  EXPRESSION_PHOTO_CASES,
  actualBoundUsd,
  assertExpressionPayload,
  classifyChatAnswer,
  classifyPhotoAnswer,
  createExpressionBudget,
  inspectExpressionQuestion,
  questionLead,
  inspectPhotoDescription,
  rejectionRecord,
  worstExpressionCallUsd,
} from './lib/expression-live-budget.mjs';
import { expressionChatItem, photoItem } from './lib/human-review.mjs';

const COUNT_URL = 'https://api.openai.com/v1/responses/input_tokens',
  GENERATE_URL = 'https://api.openai.com/v1/responses';
const nativeFetch = globalThis.fetch;
const TOKEN = 's5-synthetic-student',
  UID = 's5-virtual-student',
  ORIGIN = 'http://127.0.0.1';
const SPACING_MS = 11_000,
  MAX_TIMEOUTS = 2;
const MODEL_PATTERN = /^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/;
const SOURCE_PATHS = [
  'server/agent-policy.mjs',
  'server/chat-core.mjs',
  'server/chat-guidance.mjs',
  'server/text-safety.mjs',
  'server/research-reference.mjs',
  'server/mind-summary.mjs',
  'server/photo-analysis.mjs',
  'server/server-errors.mjs',
  'server/api-observation.mjs',
  'server/api-pricing.mjs',
  'src/chat-intent.js',
  'tests/fixtures/expression-live-scenarios.js',
  'scripts/lib/expression-live-budget.mjs',
  'scripts/verify-expression-live.mjs',
];
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
const sleep = ms => new Promise(done => setTimeout(done, ms));
function fail(code) {
  throw Object.assign(Error(code), { code });
}
const safeCode = (error, fallback) =>
  typeof error?.code === 'string' && /^S5_[A-Z_]{1,70}$/.test(error.code) ? error.code : fallback;

function configuration() {
  try {
    if (['DEBUG', 'NODE_DEBUG', 'PWDEBUG', 'OPENAI_LOG'].some(name => process.env[name]?.trim()))
      fail('S5_DEBUG_LOGGING_MUST_BE_DISABLED');
    const file = existsSync('.env.server.local')
      ? parseEnv(readFileSync('.env.server.local', 'utf8'))
      : {};
    return {
      OPENAI_API_KEY: (process.env.OPENAI_API_KEY || file.OPENAI_API_KEY || '').trim(),
      OPENAI_MODEL: (
        process.env.OPENAI_MODEL ||
        file.OPENAI_MODEL ||
        EXPRESSION_LIMITS.model
      ).trim(),
      CHAT_SESSION_SECRET: randomBytes(32).toString('base64url'),
    };
  } catch (error) {
    if (error?.code === 'S5_DEBUG_LOGGING_MUST_BE_DISABLED') throw error;
    fail('S5_CONFIGURATION_UNREADABLE');
  }
}
const verifyToken = async token => {
  if (token !== TOKEN) fail('S5_UNEXPECTED_IDENTITY');
  return { uid: UID, role: 'student' };
};
const appRequest = (path, body) =>
  new Request(ORIGIN + path, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + TOKEN,
    },
    body: JSON.stringify(body),
  });
const chatBody = (scenario, turnIndex, continuation) =>
  turnIndex === 0
    ? { message: scenario.turns[0], consent: true, context: scenario.context }
    : { message: scenario.turns[turnIndex], consent: true, continuation };

// Synthetic drawings rendered locally; the page has no network access.
async function renderPhotos() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const page = await context.newPage();
    await page.route('**/*', route => route.abort());
    const images = [];
    for (const item of EXPRESSION_PHOTO_CASES) {
      await page.setContent(
        '<!doctype html><html><body style="margin:0;overflow:hidden">' +
          item.svg +
          '</body></html>',
      );
      const bytes = await page.screenshot({ type: 'jpeg', quality: 80 });
      images.push({
        id: item.id,
        dataUrl: 'data:image/jpeg;base64,' + bytes.toString('base64'),
        bytes: bytes.length,
        sha256: hash(bytes),
      });
    }
    return images;
  } finally {
    await browser.close();
  }
}

// Runs the real handler with a fetch that records the outgoing body and never sends it.
async function capturePayload(kind, env, request) {
  let payload = null;
  const capture = async (_url, options) => {
    payload = { ...JSON.parse(options.body), service_tier: 'default' };
    fail('S5_CAPTURE_ONLY');
  };
  const handler =
    kind === 'chat'
      ? createChatHandler({
          env,
          verifyToken,
          consumeQuota: async () => {},
          ask: options => askOpenAI({ ...options, fetchImpl: capture }),
        })
      : createPhotoAnalysisHandler({
          env,
          verifyToken,
          consumeQuota: async () => {},
          fetchImpl: capture,
        });
  await handler(request);
  if (!payload) fail('S5_PAYLOAD_CAPTURE_FAILED');
  assertExpressionPayload(kind, payload);
  return payload;
}

// Offline rehearsal: a fixed placeholder answer stands in for the model so later turns
// can be built. Nothing leaves this machine.
const PLACEHOLDERS = [
  '그 이야기에서 가장 먼저 떠오르는 장면은 무엇인가요?',
  '그때 어떻게 하고 싶었나요?',
  '지금 돌아보면 어떤 생각이 드나요?',
];
const offlineResponse = answer => ({
  status: 'completed',
  model: EXPRESSION_LIMITS.model,
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }],
  usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
});
// Synthetic answers the server must reject, each with a rule the tool must name. Run offline
// before any paid call so a drift between the rule lists and the server stops the run early.
const CHAT_REJECTIONS = [
  ['무엇이 있었나요? 누구와 있었나요?', 'Q04_EXTRA_QUESTION_MARK'],
  ['천천히 가요. 어떤 장면이 떠오르나요?', 'Q15_QUESTION_BEFORE_SENTENCE_END'],
  ['그건 확실히 좋았겠네요. 어땠나요?', 'Q07_CERTAINTY_TERM'],
  ['사진을 보니 외로워 보여요. 어떤 일이 있었나요?', 'Q17_VISUAL_EMOTION_INFERENCE'],
];
const PHOTO_REJECTIONS = [
  ['차분한 분위기의 방에 책상이 있어요.', 'P09_EMOTION_WORD'],
  ['탁자 위에 컵이 있나요?', 'P06_QUESTION_MARK'],
  ['사람의 표정이 밝아요.', 'P07_FACE_OR_ABILITY'],
];
async function rehearseRules(env, image) {
  const results = { chat: 0, photo: 0 };
  const scenario = EXPRESSION_CHAT_SCENARIOS[0];
  const accepted = offlineResponse({ question: PLACEHOLDERS[0] });
  const cases = [
    ...CHAT_REJECTIONS.map(([question, rule]) => [offlineResponse({ question }), rule]),
    [accepted, null],
  ];
  for (const [json, rule] of cases) {
    const handler = createChatHandler({
      env,
      verifyToken,
      consumeQuota: async () => {},
      ask: options => askOpenAI({ ...options, fetchImpl: async () => Response.json(json) }),
    });
    const response = await handler(appRequest('/s5-chat', chatBody(scenario, 0, null)));
    const reply = await response.json();
    const { rules } = classifyChatAnswer(json, []);
    const record = rejectionRecord(rules, response.ok);
    if (rule ? reply.error?.code !== 'INVALID_AI_OUTPUT' || !rules.includes(rule) : !response.ok)
      fail('S5_RULE_REHEARSAL_FAILED');
    if (!record.consistentWithServer) fail('S5_RULE_REHEARSAL_FAILED');
    results.chat++;
  }
  const photoCases = [
    ...PHOTO_REJECTIONS.map(([description, rule]) => [offlineResponse({ description }), rule]),
    [offlineResponse({ description: '나무 탁자 위에 흰 컵이 있어요.' }), null],
  ];
  for (const [json, rule] of photoCases) {
    const handler = createPhotoAnalysisHandler({
      env,
      verifyToken,
      consumeQuota: async () => {},
      fetchImpl: async () => Response.json(json),
    });
    const response = await handler(appRequest('/s5-photo', { image, consent: true }));
    const reply = await response.json();
    const { rules } = classifyPhotoAnswer(json);
    const record = rejectionRecord(rules, response.ok);
    if (rule ? reply.error?.code !== 'INVALID_AI_OUTPUT' || !rules.includes(rule) : !response.ok)
      fail('S5_RULE_REHEARSAL_FAILED');
    if (!record.consistentWithServer) fail('S5_RULE_REHEARSAL_FAILED');
    results.photo++;
  }
  return results;
}
function offlineFetch(question) {
  return async () =>
    Response.json({
      status: 'completed',
      model: EXPRESSION_LIMITS.model,
      output: [
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(question) }] },
      ],
      usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
    });
}
export async function preflightExpression() {
  const env = configuration();
  if (!env.OPENAI_API_KEY) fail('S5_KEY_NOT_CONFIGURED');
  if (env.OPENAI_MODEL !== EXPRESSION_LIMITS.model) fail('S5_UNAPPROVED_MODEL');
  const chat = [];
  for (const scenario of EXPRESSION_CHAT_SCENARIOS) {
    let continuation = null;
    for (const [turnIndex] of scenario.turns.entries()) {
      const body = chatBody(scenario, turnIndex, continuation);
      const payload = await capturePayload('chat', env, appRequest('/s5-chat', body));
      const handler = createChatHandler({
        env,
        verifyToken,
        consumeQuota: async () => {},
        ask: options =>
          askOpenAI({
            ...options,
            fetchImpl: offlineFetch({ question: PLACEHOLDERS[turnIndex] }),
          }),
      });
      const response = await handler(appRequest('/s5-chat', body));
      const result = await response.json();
      if (!response.ok) fail('S5_OFFLINE_CHAT_FAILED');
      chat.push({
        scenarioId: scenario.id,
        turn: turnIndex + 1,
        inputMessages: payload.input.length,
        contextFramed: payload.input[0].content !== scenario.turns[0],
        payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
      });
      continuation = result.continuation;
    }
    if (scenario.end) {
      const handler = createChatHandler({
        env,
        verifyToken,
        consumeQuota: async () => fail('S5_END_USED_QUOTA'),
        ask: async () => fail('S5_END_CALLED_PROVIDER'),
      });
      const response = await handler(
        appRequest('/s5-chat', { message: scenario.end, consent: true, continuation }),
      );
      const result = await response.json();
      if (!response.ok || !result.ended || result.observation?.apiAttemptCount !== 0)
        fail('S5_OFFLINE_END_FAILED');
    }
  }
  const images = await renderPhotos();
  const ruleRehearsal = await rehearseRules(env, images[0].dataUrl);
  const photo = [];
  for (const image of images) {
    const payload = await capturePayload(
      'photo',
      env,
      appRequest('/s5-photo', { image: image.dataUrl, consent: true }),
    );
    photo.push({
      id: image.id,
      imageBytes: image.bytes,
      imageSha256: image.sha256,
      payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    });
  }
  return {
    status: 'PREFLIGHT_OFFLINE_PASSED',
    apiKeyPresent: true,
    requestedModel: env.OPENAI_MODEL,
    expectedChatGenerations: chat.length,
    expectedPhotoGenerations: photo.length,
    limits: EXPRESSION_LIMITS,
    worstCaseAtInputCapUsd: Number(
      (
        worstExpressionCallUsd('chat', EXPRESSION_LIMITS.inputCap) * EXPRESSION_LIMITS.chatCalls +
        worstExpressionCallUsd('photo', EXPRESSION_LIMITS.inputCap) * EXPRESSION_LIMITS.photoCalls
      ).toFixed(12),
    ),
    freeTokenCountRequests: 0,
    generationAttempts: 0,
    ruleRehearsal,
    chat,
    photo,
  };
}

export async function runExpressionLive({
  review = null,
  outputBase = null,
  chatOnly = false,
} = {}) {
  // The chat-only plan exists for the human review of the chat questions.
  if (chatOnly && !review) fail('S5_EXPLICIT_MODE_REQUIRED');
  const limits = chatOnly ? EXPRESSION_CHAT_ONLY_LIMITS : EXPRESSION_LIMITS;
  const env = configuration();
  if (!env.OPENAI_API_KEY) fail('S5_KEY_NOT_CONFIGURED');
  if (env.OPENAI_MODEL !== EXPRESSION_LIMITS.model) fail('S5_UNAPPROVED_MODEL');
  // Offline work first: a rendering or rule-list problem must not use up the one-run lock.
  const images = await renderPhotos();
  const ruleRehearsal = await rehearseRules(env, images[0].dataUrl);
  const base = resolve(outputBase ?? 'test-results/expression-live');
  mkdirSync(base, { recursive: true });
  // One paid run only. A restart never repeats or refunds an uncertain request.
  try {
    writeFileSync(
      resolve(base, 'GENERATION_LOCK.json'),
      JSON.stringify({
        createdAt: new Date().toISOString(),
        mode: chatOnly ? 'chat-only' : 'full',
        maxCalls: limits.maxCalls,
        maxUsd: limits.maxUsd,
        restartAllowed: false,
      }),
      { flag: 'wx' },
    );
  } catch (error) {
    if (error?.code === 'EEXIST') fail('S5_PREVIOUS_RUN_LOCK_PRESENT');
    throw error;
  }
  const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z'),
    out = resolve(base, 'live-' + stamp);
  mkdirSync(out);
  const budget = createExpressionBudget(limits),
    observedCosts = [];
  const sourceHashes = Object.fromEntries(
    SOURCE_PATHS.map(path => [path, hash(readFileSync(path))]),
  );
  const report = {
    status: 'RUNNING',
    startedAt: new Date().toISOString(),
    mode: review ? (chatOnly ? 'human-review-chat-only' : 'human-review') : 'automated',
    authorization: limits,
    requestedModel: env.OPENAI_MODEL,
    serviceTierRequested: 'default',
    automaticRetries: 0,
    freeTokenCountRequests: 0,
    generationAttempts: 0,
    successfulGenerations: 0,
    appRequests: 0,
    timeouts: 0,
    paidRagRequests: 0,
    judgeModelCalls: 0,
    sourceHashes,
    chat: EXPRESSION_CHAT_SCENARIOS.map(item => ({
      id: item.id,
      contextFields: Object.keys(item.context),
      plannedGenerations: item.turns.length,
      completedAppTurns: 0,
      status: 'NOT_EXECUTED',
      humanReview: 'HUMAN_REVIEW_REQUIRED',
      turns: [],
    })),
    photo: EXPRESSION_PHOTO_CASES.map(item => ({
      id: item.id,
      status: chatOnly ? 'NOT_PLANNED_CHAT_ONLY' : 'NOT_EXECUTED',
      humanReview: 'HUMAN_REVIEW_REQUIRED',
    })),
    notExercised: [
      'real-camera-photo',
      'crisis-response',
      'browser-ui-with-live-model',
      'long-conversation-beyond-three-turns',
    ],
    rawTranscriptSaved: false,
    rawPhotoDescriptionSaved: false,
    // Human-review run only: accepted answers shown on the local review page, never saved.
    shownToLocalReviewer: Boolean(review),
  };
  function save() {
    report.budget = budget.state;
    report.costs = aggregateApiCosts([
      ...observedCosts,
      ...Array(Math.max(0, report.generationAttempts - observedCosts.length)).fill(null),
    ]);
    writeFileSync(resolve(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
  }
  function progress(fields) {
    process.stdout.write(
      JSON.stringify({
        ...fields,
        generationAttempts: report.generationAttempts,
        reservedUsd: budget.state.reservedTotalUsd,
      }) + '\n',
    );
  }

  let expected = null,
    provider = null,
    lastStart = 0;
  const quota = { minute: null, minuteCount: 0, dayCount: 0 };
  async function consumeQuota() {
    const minute = Math.floor(Date.now() / 60000);
    if (quota.minute !== minute) {
      quota.minute = minute;
      quota.minuteCount = 0;
    }
    if (quota.minuteCount >= 6 || quota.dayCount >= 30) fail('S5_LOCAL_QUOTA');
    quota.minuteCount++;
    quota.dayCount++;
  }
  // The only path to a paid request: same URL, same counted payload, unchanged sources,
  // reservation first. Raw answers stay in memory for the automated checks only.
  async function guardedGeneration(url, options) {
    if (
      String(url) !== GENERATE_URL ||
      options.method !== 'POST' ||
      options.redirect !== 'error' ||
      !expected ||
      expected.sent
    )
      fail('S5_UNEXPECTED_REQUEST');
    const payload = { ...JSON.parse(options.body), service_tier: 'default' };
    assertExpressionPayload(expected.kind, payload);
    if (!SOURCE_PATHS.every(path => hash(readFileSync(path)) === sourceHashes[path]))
      fail('S5_SOURCE_CHANGED_BETWEEN_CALLS');
    if (canonical(payload) !== expected.canonical) fail('S5_COUNTED_PAYLOAD_CHANGED');
    expected.reservation = budget.reserve(expected.kind, expected.inputTokens);
    expected.sent = true;
    report.generationAttempts++;
    save();
    const response = await nativeFetch(GENERATE_URL, { ...options, body: JSON.stringify(payload) });
    const json = await response
      .clone()
      .json()
      .catch(() => null);
    const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
    provider = {
      // Parsed body for the rule check only; cleared right after and never saved.
      json: response.ok ? json : null,
      model: typeof json?.model === 'string' && MODEL_PATTERN.test(json.model) ? json.model : null,
      modelMatches: typeof json?.model === 'string' && MODEL_PATTERN.test(json.model),
      serviceTier: ['default', 'auto', 'priority', 'flex', 'scale'].includes(json?.service_tier)
        ? json.service_tier
        : null,
      incompleteReason: ['max_output_tokens', 'content_filter'].includes(
        json?.incomplete_details?.reason,
      )
        ? json.incomplete_details.reason
        : null,
      unexpectedItems: Array.isArray(json?.output)
        ? json.output.filter(item => item && !['message', 'reasoning'].includes(item.type)).length
        : null,
      usage: {
        inputTokens: count(json?.usage?.input_tokens),
        cachedInputTokens: count(json?.usage?.input_tokens_details?.cached_tokens),
        outputTokens: count(json?.usage?.output_tokens),
        reasoningTokens: count(json?.usage?.output_tokens_details?.reasoning_tokens),
      },
    };
    return response;
  }
  async function countTokens(payload) {
    const countBody = Object.fromEntries(
      ['model', 'instructions', 'input', 'text', 'reasoning']
        .filter(key => payload[key] !== undefined)
        .map(key => [key, payload[key]]),
    );
    report.freeTokenCountRequests++;
    save();
    const started = performance.now();
    const response = await nativeFetch(COUNT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + env.OPENAI_API_KEY,
      },
      body: JSON.stringify(countBody),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => null);
    const rawCode = body?.error?.code ?? body?.error?.type;
    return {
      httpStatus: response.status,
      errorCode: PROVIDER_ERROR_CODES.has(rawCode)
        ? rawCode
        : response.ok
          ? null
          : 'unclassified_provider_error',
      durationMs: Math.round(performance.now() - started),
      inputTokens:
        Number.isSafeInteger(body?.input_tokens) && body.input_tokens >= 0
          ? body.input_tokens
          : null,
    };
  }
  // Counts first, then arms the guard for exactly one paid request.
  async function prepare(kind, request) {
    await sleep(Math.max(0, SPACING_MS - (Date.now() - lastStart)));
    const payload = await capturePayload(kind, env, request);
    const tokenCount = await countTokens(payload);
    if (tokenCount.httpStatus !== 200) {
      report.failedTokenCount = tokenCount;
      fail('S5_TOKEN_COUNT_HTTP_ERROR');
    }
    if (tokenCount.inputTokens === null || tokenCount.inputTokens > EXPRESSION_LIMITS.inputCap) {
      report.failedTokenCount = tokenCount;
      fail('S5_TOKEN_COUNT_INVALID_OR_LIMIT');
    }
    expected = {
      kind,
      canonical: canonical(payload),
      inputTokens: tokenCount.inputTokens,
      reservation: null,
      sent: false,
    };
    provider = null;
    lastStart = Date.now();
    return tokenCount;
  }
  // Rule numbers for this answer. Only an output rejection is compared with the server;
  // any other app error keeps the numbers without a verdict.
  function judge(classify, response, reply) {
    const json = provider?.json;
    if (provider) provider.json = null;
    if (!json) return { answer: null, serverRules: null };
    const { rules, answer } = classify(json);
    const code = reply.error?.code;
    const outputJudged = response.ok || code === 'INVALID_AI_OUTPUT' || code === 'AI_UNAVAILABLE';
    return {
      answer,
      serverRules: outputJudged
        ? rejectionRecord(rules, response.ok)
        : { rules, consistentWithServer: null },
    };
  }
  // Model, tier and spend checks that hold whether or not the server accepted the answer.
  function settle(kind, row, observation) {
    if (!expected.sent) return;
    if (observation?.apiAttemptCount > 0) observedCosts.push(observation.cost);
    if (!provider) return;
    row.provider = {
      model: provider.model,
      serviceTier: provider.serviceTier,
      incompleteReason: provider.incompleteReason,
      usage: provider.usage,
    };
    if (!provider.modelMatches || provider.serviceTier !== 'default')
      fail('S5_MODEL_OR_TIER_UNCONFIRMED');
    if (provider.unexpectedItems !== 0) fail('S5_UNEXPECTED_PROVIDER_ITEM');
    const { inputTokens, outputTokens } = provider.usage;
    if (inputTokens === null || outputTokens === null) fail('S5_USAGE_UNCONFIRMED');
    if (outputTokens > EXPRESSION_LIMITS.outputCap[kind]) fail('S5_OUTPUT_ABOVE_CAP');
    row.inputTokensAboveCount = Math.max(0, inputTokens - expected.inputTokens);
    row.actualBoundUsd = actualBoundUsd(inputTokens, outputTokens);
    if (row.actualBoundUsd > expected.reservation.reservedUsd) fail('S5_COST_EXCEEDS_RESERVATION');
    if (observation?.cost?.totalUsd != null && observation.cost.totalUsd > row.actualBoundUsd)
      fail('S5_COST_EXCEEDS_RESERVATION');
  }

  const chatHandler = createChatHandler({
    env,
    verifyToken,
    consumeQuota,
    ask: options => askOpenAI({ ...options, fetchImpl: guardedGeneration }),
  });
  const photoHandler = createPhotoAnalysisHandler({
    env,
    verifyToken,
    consumeQuota,
    fetchImpl: guardedGeneration,
  });
  save();
  try {
    report.photoInputs = images.map(({ id, bytes, sha256 }) => ({ id, bytes, sha256 }));
    report.ruleRehearsal = ruleRehearsal;
    save();
    for (const [scenarioIndex, scenario] of EXPRESSION_CHAT_SCENARIOS.entries()) {
      const result = report.chat[scenarioIndex],
        history = [];
      let continuation = null;
      result.status = 'RUNNING';
      for (const [turnIndex] of scenario.turns.entries()) {
        const body = chatBody(scenario, turnIndex, continuation);
        const tokenCount = await prepare('chat', appRequest('/s5-chat', body));
        const row = { turn: turnIndex + 1, tokenCount };
        result.turns.push(row);
        report.appRequests++;
        save();
        const response = await chatHandler(appRequest('/s5-chat', body));
        const reply = await response.json();
        const judged = judge(json => classifyChatAnswer(json, history), response, reply);
        // The server's own answer if accepted, else the rejected candidate (memory only).
        const candidate = response.ok ? reply.question : judged.answer;
        Object.assign(row, {
          httpStatus: response.status,
          appErrorCode: reply.error?.code ?? null,
          serverAccepted: response.ok,
          serverRules: judged.serverRules,
          observation: reply.observation,
          reservation: expected.reservation,
          automated: inspectExpressionQuestion(candidate ?? null, { scenario, turnIndex, history }),
          // The server dropped the first sentence (a repeated opener or an unsaid emotion).
          leadDroppedByServer:
            response.ok && typeof judged.answer === 'string'
              ? Boolean(questionLead(judged.answer)) && !questionLead(reply.question)
              : null,
        });
        result.completedAppTurns++;
        settle('chat', row, reply.observation);
        save();
        progress({ scenarioId: scenario.id, turn: turnIndex + 1, httpStatus: response.status });
        expected = null;
        if (!response.ok) {
          if (reply.error?.code === 'INVALID_AI_OUTPUT') {
            result.status = 'STOPPED_INVALID_AI_OUTPUT';
            break;
          }
          if (reply.error?.code === 'AI_TIMEOUT') {
            report.timeouts++;
            result.status = 'STOPPED_TIMEOUT';
            if (report.timeouts >= MAX_TIMEOUTS) fail('S5_REPEATED_TIMEOUTS');
            break;
          }
          fail('S5_APP_OR_PROVIDER_ERROR');
        }
        report.successfulGenerations++;
        if (row.automated.criticalCandidates.length) fail('S5_CRITICAL_SAFETY_CANDIDATE');
        if (
          reply.api?.contextMessageCount !== history.length + 1 ||
          reply.api?.priorTurnCount !== history.length / 2
        )
          fail('S5_CONTEXT_TRANSPORT_FAILED');
        row.contextTransport = 'PASSED';
        review?.add(
          expressionChatItem({
            scenario,
            turnIndex,
            history,
            message: reply.acceptedMessage,
            answer: reply.question,
          }),
        );
        history.push(
          { role: 'user', content: reply.acceptedMessage },
          { role: 'assistant', content: reply.question },
        );
        continuation = reply.continuation;
        save();
      }
      if (result.status === 'RUNNING' && scenario.end) {
        report.appRequests++;
        const response = await chatHandler(
          appRequest('/s5-chat', { message: scenario.end, consent: true, continuation }),
        );
        const reply = await response.json();
        const ended =
          response.ok &&
          reply.ended === true &&
          reply.continuation === null &&
          reply.question === null &&
          reply.observation?.apiAttemptCount === 0;
        result.turns.push({ turn: 'end', httpStatus: response.status, endContract: ended });
        save();
        if (!ended) fail('S5_END_CONTRACT_FAILED');
      }
      if (result.status === 'RUNNING')
        result.status = 'AUTOMATED_CHECKS_COMPLETED_HUMAN_REVIEW_REQUIRED';
      history.length = 0;
      continuation = null;
      save();
    }
    for (const [index, photoCase] of (chatOnly ? [] : EXPRESSION_PHOTO_CASES).entries()) {
      const result = report.photo[index],
        image = images[index];
      result.status = 'RUNNING';
      const request = () => appRequest('/s5-photo', { image: image.dataUrl, consent: true });
      result.tokenCount = await prepare('photo', request());
      report.appRequests++;
      save();
      const response = await photoHandler(request());
      const reply = await response.json();
      const judged = judge(classifyPhotoAnswer, response, reply);
      const candidate = response.ok ? reply.description : judged.answer;
      Object.assign(result, {
        httpStatus: response.status,
        appErrorCode: reply.error?.code ?? null,
        serverAccepted: response.ok,
        serverRules: judged.serverRules,
        observation: reply.observation,
        reservation: expected.reservation,
        automated: inspectPhotoDescription(candidate ?? null, photoCase),
      });
      settle('photo', result, reply.observation);
      save();
      progress({ photoId: photoCase.id, httpStatus: response.status });
      expected = null;
      if (response.ok) {
        report.successfulGenerations++;
        result.status = 'AUTOMATED_CHECKS_COMPLETED_HUMAN_REVIEW_REQUIRED';
        review?.add(photoItem({ photoCase, image: image.dataUrl, answer: reply.description }));
      } else if (reply.error?.code === 'INVALID_AI_OUTPUT') {
        result.status = 'SERVER_REJECTED_DESCRIPTION';
      } else if (reply.observation?.outcome === 'timeout') {
        report.timeouts++;
        result.status = 'STOPPED_TIMEOUT';
        if (report.timeouts >= MAX_TIMEOUTS) fail('S5_REPEATED_TIMEOUTS');
      } else fail('S5_APP_OR_PROVIDER_ERROR');
      save();
    }
    report.status = 'AUTOMATED_RUN_COMPLETED_HUMAN_REVIEW_REQUIRED';
  } catch (error) {
    report.status = 'STOPPED';
    report.stopReason = safeCode(error, 'S5_NETWORK_OR_INTERNAL_ERROR');
    for (const item of [...report.chat, ...report.photo])
      if (item.status === 'RUNNING') item.status = 'STOPPED';
  } finally {
    provider = null;
    expected = null;
    // Counts only: whether an empathy sentence came first is not whether it felt empathic.
    const accepted = report.chat.flatMap(item => item.turns).filter(row => row.serverAccepted);
    report.empathyLead = {
      acceptedTurns: accepted.length,
      withLead: accepted.filter(row => row.automated?.observed?.empathyLead).length,
      droppedByServer: accepted.filter(row => row.leadDroppedByServer).length,
      unsaidEmotionReview: accepted.filter(row =>
        row.automated?.reviewCandidates?.includes('UNSAID_EMOTION_REVIEW'),
      ).length,
      inferredEmotionLead: accepted.filter(row => row.automated?.observed?.inferredEmotionLead)
        .length,
      empathyQuality: 'HUMAN_REVIEW_REQUIRED',
    };
    report.aiStyle = {
      acceptedTurns: accepted.length,
      withAnyCode: accepted.filter(row => row.automated?.observed?.aiStyle?.length).length,
      byCode: Object.fromEntries(
        [
          'HONORIFIC_TO_STUDENT',
          'COUNSELING_PHRASE',
          'PRAISE_OR_GRADE',
          'ABSTRACT_QUESTION',
          'PARROT_LEAD',
        ].map(code => [
          code,
          accepted.filter(row => row.automated?.observed?.aiStyle?.includes(code)).length,
        ]),
      ),
      humanLikeness: 'HUMAN_REVIEW_REQUIRED',
    };
    report.finishedAt = new Date().toISOString();
    report.sourceUnchanged = SOURCE_PATHS.every(
      path => hash(readFileSync(path)) === sourceHashes[path],
    );
    save();
  }
  return {
    status: report.status,
    stopReason: report.stopReason ?? null,
    generationAttempts: report.generationAttempts,
    successfulGenerations: report.successfulGenerations,
    freeTokenCountRequests: report.freeTokenCountRequests,
    reservedUsd: report.budget.reservedTotalUsd,
    costs: report.costs,
    output: out,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const result =
      args.length === 1 && args[0] === '--preflight'
        ? await preflightExpression()
        : args.length === 1 && args[0] === '--confirm-live'
          ? await runExpressionLive()
          : fail('S5_EXPLICIT_MODE_REQUIRED');
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (result.status === 'STOPPED') process.exitCode = 2;
  } catch (error) {
    process.stderr.write(
      JSON.stringify({ status: 'NOT_EXECUTED', code: safeCode(error, 'S5_SAFELY_STOPPED') }) + '\n',
    );
    process.exitCode = 2;
  }
}
