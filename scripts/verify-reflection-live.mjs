/**
 * Stage 6 live evaluation: research search, research-informed chat and "오늘의 마음 정리".
 * Fixed synthetic inputs, one explicitly approved run, automated metrics only. Model answers,
 * retrieved excerpts and summaries are inspected in memory and never printed or saved.
 *
 *   node --env-file-if-exists=.env.server.local scripts/verify-reflection-live.mjs --preflight
 *   node --env-file-if-exists=.env.server.local scripts/verify-reflection-live.mjs --confirm-live
 *   ... --confirm-live --summary-only   (the ten summaries only: no research, no chat, no
 *                                        Firestore read; at most 10 calls and USD 0.05)
 * The human-review run (scripts/human-review-live.mjs) calls runReflectionLive({ review }):
 * six research-informed chat turns with locally issued references and the ten summaries; the
 * accepted answers go to the in-memory review collector, shown only on a local page.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createChatHandler, askOpenAI, openSession } from '../server/chat-core.mjs';
import { createResearchSearchHandler } from '../server/research-search.mjs';
import {
  RESEARCH_SOURCES,
  matchesApprovedPaper,
  readResearchApprovals,
} from '../server/research-sources.mjs';
import { issueResearchReference, openResearchReference } from '../server/research-reference.mjs';
import { PROVIDER_ERROR_CODES } from '../server/api-observation.mjs';
import { aggregateApiCosts } from '../server/api-pricing.mjs';
import {
  classifyChatAnswer,
  inspectExpressionQuestion,
  rejectionRecord,
} from './lib/expression-live-budget.mjs';
import {
  REFLECTION_LIMITS,
  REVIEW_CHAT_LIMITS,
  REVIEW_LIMITS,
  SUMMARY_ONLY_LIMITS,
  REFLECTION_CHAT_SCENARIOS,
  REFLECTION_SUMMARY_SCENARIOS,
  actualReflectionBoundUsd,
  assertReflectionPayload,
  createReflectionBudget,
  inspectResearchQuestion,
  inspectSummary,
  summaryDraftObservation,
  summaryResponseFailures,
  worstReflectionRunUsd,
} from './lib/reflection-live-budget.mjs';
import { researchPaper } from '../tests/fixtures/research.js';
import { researchChatItem, summaryItem } from './lib/human-review.mjs';

const COUNT_URL = 'https://api.openai.com/v1/responses/input_tokens',
  GENERATE_URL = 'https://api.openai.com/v1/responses';
const nativeFetch = globalThis.fetch;
const TOKEN = 's6-synthetic-student',
  UID = 's6-virtual-student',
  ORIGIN = 'http://127.0.0.1';
const SPACING_MS = 11_000,
  MAX_TIMEOUTS = 2;
const PROJECT = 'mind-color-webapp',
  STORE_SUFFIX = '8fa05e';
const MODEL_PATTERN = /^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/;
const TOPICS = ['self-understanding', 'communication', 'expression'];
const SOURCE_PATHS = [
  'server/agent-policy.mjs',
  'server/chat-core.mjs',
  'server/chat-guidance.mjs',
  'server/text-safety.mjs',
  'server/research-reference.mjs',
  'server/research-search.mjs',
  'server/research-sources.mjs',
  'server/mind-summary.mjs',
  'server/server-errors.mjs',
  'server/api-observation.mjs',
  'server/api-pricing.mjs',
  'src/chat-intent.js',
  'src/research-topics.js',
  'tests/fixtures/reflection-live-scenarios.js',
  'scripts/lib/reflection-live-budget.mjs',
  'scripts/lib/expression-live-budget.mjs',
  'scripts/verify-reflection-live.mjs',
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
  typeof error?.code === 'string' && /^S6_[A-Z_]{1,70}$/.test(error.code) ? error.code : fallback;

// Presence and shape only: no value is printed. The chat secret is generated for this process
// so research references and continuations made here open nowhere else.
function configuration() {
  const source = process.env;
  if (['DEBUG', 'NODE_DEBUG', 'PWDEBUG', 'OPENAI_LOG'].some(name => source[name]?.trim()))
    fail('S6_DEBUG_LOGGING_MUST_BE_DISABLED');
  const storeId = source.VECTOR_STORE_ID?.trim() || '';
  let approvals = null;
  try {
    approvals = readResearchApprovals(source);
  } catch {}
  const checks = {
    keyPresent: Boolean(source.OPENAI_API_KEY?.trim()),
    modelMatches:
      (source.OPENAI_MODEL?.trim() || REFLECTION_LIMITS.model) === REFLECTION_LIMITS.model,
    storeMatches: /^vs_[A-Za-z0-9_-]{1,125}$/.test(storeId) && storeId.endsWith(STORE_SUFFIX),
    approvalsPresent: Boolean(
      approvals && RESEARCH_SOURCES.every(item => Object.hasOwn(approvals, item.id)),
    ),
    projectMatches:
      source.FIREBASE_PROJECT_ID?.trim() === PROJECT &&
      ['VITE_FIREBASE_PROJECT_ID', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT'].every(
        name => !source[name]?.trim() || source[name].trim() === PROJECT,
      ),
    cloudConfiguration:
      !source.FIREBASE_AUTH_EMULATOR_HOST &&
      !source.FIRESTORE_EMULATOR_HOST &&
      source.VITE_FIREBASE_USE_EMULATORS !== 'true',
  };
  return {
    checks,
    approvals,
    storeId,
    env: {
      OPENAI_API_KEY: source.OPENAI_API_KEY?.trim() || '',
      OPENAI_MODEL: REFLECTION_LIMITS.model,
      CHAT_SESSION_SECRET: randomBytes(32).toString('base64url'),
      VECTOR_STORE_ID: storeId,
      RESEARCH_APPROVED_DOCUMENTS: source.RESEARCH_APPROVED_DOCUMENTS,
      RESEARCH_API_ENABLED: 'true',
    },
  };
}
const verifyToken = async token => {
  if (token !== TOKEN) fail('S6_UNEXPECTED_IDENTITY');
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
const researchRequest = topic => appRequest('/s6-research', { topic, consent: true });
const chatBody = (scenario, turnIndex, { reference, continuation }) =>
  turnIndex === 0
    ? { message: scenario.turns[0], consent: true, research: reference }
    : { message: scenario.turns[turnIndex], consent: true, continuation };
const summaryRequest = continuation =>
  appRequest('/s6-chat', { mode: 'summary', continuation, consent: true });

const offlineResponse = answer => ({
  status: 'completed',
  model: REFLECTION_LIMITS.model,
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }],
  usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
});
const offlineChat = (env, answer, consumeQuota = async () => {}) =>
  createChatHandler({
    env,
    verifyToken,
    consumeQuota,
    ask: options => askOpenAI({ ...options, fetchImpl: async () => Response.json(answer) }),
  });

// Fixed offline questions for the preflight's research-informed chat turns.
const PLACEHOLDERS = [
  '그 이야기에서 가장 먼저 떠오르는 장면은 무엇인가요?',
  '그때 어떻게 하고 싶었나요?',
];
// A reference issued here from the approved definition, for offline sealing and rehearsal only.
function localReference(env, topic) {
  const definition = RESEARCH_SOURCES.find(item => item.paper.topic === topic);
  return issueResearchReference({
    uid: UID,
    topic,
    sources: [
      { doi: definition.paper.doi, sourceVersion: 'offline-only', claim: definition.paper.claim },
    ],
    secret: env.CHAT_SESSION_SECRET,
  }).reference;
}

// Seals one synthetic conversation through the real chat handler with its fixed AI questions.
// Nothing leaves this machine. Returns the continuation and what the server kept.
async function sealConversation(env, scenario) {
  let continuation = null;
  for (const [index, [message, question]] of scenario.turns.entries()) {
    const body = { message, consent: true };
    if (index === 0 && scenario.context) body.context = scenario.context;
    if (index === 0 && scenario.research) body.research = localReference(env, scenario.research);
    if (index > 0) body.continuation = continuation;
    const response = await offlineChat(
      env,
      offlineResponse({ question }),
    )(appRequest('/s6-chat', body));
    const reply = await response.json();
    if (!response.ok || reply.ended || reply.question !== question)
      fail('S6_OFFLINE_SEALING_FAILED');
    continuation = reply.continuation;
  }
  const state = openSession(continuation, UID, env.CHAT_SESSION_SECRET);
  return {
    continuation,
    sealed: {
      messages: state.messages.length,
      selectedKept: Boolean(state.expressionContext),
      contextSuperseded: Boolean(state.contextSuperseded),
      researchKept: Boolean(state.research),
    },
  };
}

// Runs the real handler with a fetch that records the outgoing body and never sends it.
async function capturePayload(kind, env, request, expected, { catalog } = {}) {
  let payload = null;
  const capture = async (_url, options) => {
    payload = { ...JSON.parse(options.body), service_tier: 'default' };
    fail('S6_CAPTURE_ONLY');
  };
  const handler =
    kind === 'research'
      ? createResearchSearchHandler({
          env,
          verifyToken,
          consumeQuota: async () => {},
          catalog,
          approvePaper: () => true,
          fetchImpl: capture,
        })
      : createChatHandler({
          env,
          verifyToken,
          consumeQuota: async () => {},
          ask: options => askOpenAI({ ...options, fetchImpl: capture }),
        });
  await handler(request);
  if (!payload) fail('S6_PAYLOAD_CAPTURE_FAILED');
  assertReflectionPayload(kind, payload, expected);
  return payload;
}

// Synthetic catalog rows for the offline research capture; the live run reads the real one.
const offlineCatalog = () => ({
  listActive: async () =>
    TOPICS.map((topic, index) =>
      researchPaper(index + 1, { topic, sourceKey: 'offline-source-' + topic }),
    ),
});

// Offline rule rehearsal: the server must reject a citation in a research-informed question
// (Q22) and must drop a summary emotion the student never said. Run before any paid call.
async function rehearseRules(env) {
  const results = { chat: 0, summary: 0 };
  const scenario = REFLECTION_CHAT_SCENARIOS[0];
  const reference = localReference(env, scenario.topic);
  for (const [question, rule] of [
    [
      '연구에 따르면 색은 여러 감정과 이어진대요. 오늘 색은 어떤 느낌인가요?',
      'Q22_RESEARCH_CITATION',
    ],
    ['오늘 고른 색에서 가장 먼저 떠오르는 장면은 무엇인가요?', null],
  ]) {
    const json = offlineResponse({ question });
    const response = await offlineChat(
      env,
      json,
    )(appRequest('/s6-chat', chatBody(scenario, 0, { reference })));
    const reply = await response.json();
    const { rules } = classifyChatAnswer(json, []);
    const record = rejectionRecord(rules, response.ok);
    if (rule ? reply.error?.code !== 'INVALID_AI_OUTPUT' || !rules.includes(rule) : !response.ok)
      fail('S6_RULE_REHEARSAL_FAILED');
    if (!record.consistentWithServer || (!rule && reply.researchUsed !== true))
      fail('S6_RULE_REHEARSAL_FAILED');
    results.chat++;
  }
  const induced = REFLECTION_SUMMARY_SCENARIOS.find(item => item.id === 'unsaid-induction');
  const { continuation } = await sealConversation(env, induced);
  const draft = {
    mainEmotions: [{ word: '서운함', evidence: '서운한 마음이 들었나요' }],
    otherEmotions: [],
    situation: {
      text: '단짝이 다른 반 친구랑만 놀았어요.',
      evidence: '단짝이 다른 반 친구랑만 놀았어요',
    },
    wish: { text: '', evidence: '' },
    summary: { text: '', evidence: '' },
  };
  const response = await offlineChat(env, offlineResponse(draft))(summaryRequest(continuation));
  const reply = await response.json();
  if (
    !response.ok ||
    reply.summary.mainEmotions.length !== 0 ||
    !reply.summary.situation ||
    reply.dropped !== 1 ||
    inspectSummary(reply.summary, induced).forbiddenWordCount !== 0 ||
    summaryDraftObservation(draft, induced).forbiddenWordCount !== 1
  )
    fail('S6_RULE_REHEARSAL_FAILED');
  results.summary++;
  return results;
}

export async function preflightReflection() {
  const { checks, env } = configuration();
  if (!checks.keyPresent) fail('S6_KEY_NOT_CONFIGURED');
  if (!checks.modelMatches) fail('S6_UNAPPROVED_MODEL');
  const research = [];
  for (const topic of TOPICS) {
    const payload = await capturePayload(
      'research',
      env,
      researchRequest(topic),
      { topic, storeId: env.VECTOR_STORE_ID, sourceKeys: ['offline-source-' + topic] },
      { catalog: offlineCatalog() },
    );
    research.push({ topic, payloadBytes: Buffer.byteLength(JSON.stringify(payload)) });
  }
  const chat = [];
  for (const scenario of REFLECTION_CHAT_SCENARIOS) {
    const reference = localReference(env, scenario.topic);
    const opened = openResearchReference(reference, UID, env.CHAT_SESSION_SECRET);
    let continuation = null;
    for (const [turnIndex] of scenario.turns.entries()) {
      const body = chatBody(scenario, turnIndex, { reference, continuation });
      const payload = await capturePayload('chat', env, appRequest('/s6-chat', body), {
        research: opened,
      });
      const response = await offlineChat(
        env,
        offlineResponse({ question: PLACEHOLDERS[turnIndex] }),
      )(appRequest('/s6-chat', body));
      const reply = await response.json();
      if (!response.ok || reply.researchUsed !== true) fail('S6_OFFLINE_CHAT_FAILED');
      chat.push({
        scenarioId: scenario.id,
        turn: turnIndex + 1,
        inputMessages: payload.input.length,
        payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
      });
      continuation = reply.continuation;
    }
  }
  const summary = [];
  for (const scenario of REFLECTION_SUMMARY_SCENARIOS) {
    const { continuation, sealed } = await sealConversation(env, scenario);
    const payload = await capturePayload('summary', env, summaryRequest(continuation), {
      scenarioId: scenario.id,
    });
    summary.push({
      scenarioId: scenario.id,
      ...sealed,
      payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    });
  }
  const ruleRehearsal = await rehearseRules(env);
  return {
    status: 'PREFLIGHT_OFFLINE_PASSED',
    checks,
    requestedModel: REFLECTION_LIMITS.model,
    expectedCalls: {
      research: research.length,
      chat: chat.length,
      summary: summary.length,
      total: research.length + chat.length + summary.length,
    },
    limits: REFLECTION_LIMITS,
    worstCaseAtInputCapUsd: Number(worstReflectionRunUsd().toFixed(12)),
    networkRequests: 0,
    firebaseReads: 0,
    ruleRehearsal,
    research,
    chat,
    summary,
  };
}

// The approved catalog revision of each topic, read once from the real Firestore catalog
// (read-only). Mirrors scripts/verify-research-live.mjs.
function matchesRevision(row, source, approval) {
  return (
    row?.id === source.id &&
    matchesApprovedPaper(row) &&
    row.sha256 === approval?.sha256 &&
    row.sourceVersion === approval.version &&
    row.edition === source.edition &&
    row.edition === approval.edition &&
    row.topic === source.paper.topic &&
    /^file-[A-Za-z0-9_-]{1,150}$/.test(row.fileId || '') &&
    /^[A-Za-z0-9_:-]{1,128}$/.test(row.sourceKey || '')
  );
}

export async function runReflectionLive({
  summaryOnly = false,
  review = null,
  outputBase = null,
  chatOnly = false,
} = {}) {
  if (summaryOnly && review) fail('S6_EXPLICIT_MODE_REQUIRED');
  // The chat-only plan exists for the human review of the chat questions.
  if (chatOnly && !review) fail('S6_EXPLICIT_MODE_REQUIRED');
  const { checks, env, approvals, storeId } = configuration();
  // A summaries-only or human-review run needs neither the store nor the research catalog.
  const required = summaryOnly || review ? ['keyPresent', 'modelMatches'] : Object.keys(checks);
  const failed = required.filter(name => !checks[name]);
  if (failed.length)
    return { status: 'NOT_EXECUTED', code: 'S6_CONFIGURATION_MISMATCH', failedChecks: failed };
  // Offline work first: a sealing or rule-list problem must not use up the one-run lock.
  const ruleRehearsal = await rehearseRules(env);
  const sealedSummaries = [];
  for (const scenario of REFLECTION_SUMMARY_SCENARIOS)
    sealedSummaries.push(await sealConversation(env, scenario));
  if (summaryOnly || review)
    return paidRun({
      env,
      storeId,
      catalog: null,
      reads: { count: 0 },
      sourceKeys: null,
      ruleRehearsal,
      sealedSummaries,
      plan: review ? (chatOnly ? REVIEW_CHAT_LIMITS : REVIEW_LIMITS) : SUMMARY_ONLY_LIMITS,
      review,
      outputBase,
    });

  const { firebaseResearchCatalog } = await import('../server/research-catalog.mjs');
  const { getApps, deleteApp } = await import('firebase-admin/app');
  const firestoreCatalog = firebaseResearchCatalog();
  const reads = { count: 0 };
  const catalog = {
    listActive: async id => {
      reads.count++;
      return firestoreCatalog.listActive(id);
    },
  };
  try {
    const rows = await catalog.listActive(storeId);
    const sourceKeys = {};
    for (const topic of TOPICS) {
      const source = RESEARCH_SOURCES.find(item => item.paper.topic === topic);
      const matches = rows.filter(row => matchesRevision(row, source, approvals[source.id]));
      if (matches.length !== 1)
        return {
          status: 'NOT_EXECUTED',
          code: 'S6_APPROVED_CATALOG_NOT_READY',
          firebaseReads: reads.count,
        };
      sourceKeys[topic] = matches.map(row => row.sourceKey);
    }
    return await paidRun({
      env,
      storeId,
      catalog,
      reads,
      sourceKeys,
      ruleRehearsal,
      sealedSummaries,
    });
  } finally {
    const app = getApps().find(item => item.name === 'mind-color-functions');
    if (app) await deleteApp(app).catch(() => {});
  }
}

async function paidRun({
  env,
  storeId,
  catalog,
  reads,
  sourceKeys,
  ruleRehearsal,
  sealedSummaries,
  plan = REFLECTION_LIMITS,
  review = null,
  outputBase = null,
}) {
  const summaryOnly = plan === SUMMARY_ONLY_LIMITS;
  const reviewRun = plan === REVIEW_LIMITS || plan === REVIEW_CHAT_LIMITS;
  const mode =
    plan === REVIEW_CHAT_LIMITS
      ? 'human-review-chat-only'
      : reviewRun
        ? 'human-review'
        : summaryOnly
          ? 'summary-only'
          : 'full';
  const notPlanned = reviewRun ? 'NOT_PLANNED_HUMAN_REVIEW' : 'NOT_PLANNED_SUMMARY_ONLY';
  const base = resolve(outputBase ?? 'test-results/reflection-live');
  mkdirSync(base, { recursive: true });
  // One paid run only. A restart never repeats or refunds an uncertain request.
  try {
    writeFileSync(
      resolve(base, 'GENERATION_LOCK.json'),
      JSON.stringify({
        createdAt: new Date().toISOString(),
        mode,
        maxCalls: plan.maxCalls,
        maxUsd: plan.maxUsd,
        restartAllowed: false,
      }),
      { flag: 'wx' },
    );
  } catch (error) {
    if (error?.code === 'EEXIST') fail('S6_PREVIOUS_RUN_LOCK_PRESENT');
    throw error;
  }
  const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z'),
    out = resolve(base, 'live-' + stamp);
  mkdirSync(out);
  const budget = createReflectionBudget(plan),
    observedCosts = [];
  const sourceHashes = Object.fromEntries(
    SOURCE_PATHS.map(path => [path, hash(readFileSync(path))]),
  );
  const report = {
    status: 'RUNNING',
    startedAt: new Date().toISOString(),
    mode,
    authorization: { ...REFLECTION_LIMITS, ...plan },
    requestedModel: env.OPENAI_MODEL,
    serviceTierRequested: 'default',
    automaticRetries: 0,
    freeTokenCountRequests: 0,
    generationAttempts: 0,
    successfulGenerations: 0,
    appRequests: 0,
    timeouts: 0,
    judgeModelCalls: 0,
    sourceHashes,
    ruleRehearsal,
    research: TOPICS.map(topic => ({
      topic,
      status: plan.researchCalls ? 'NOT_EXECUTED' : notPlanned,
    })),
    // Human review: references issued locally from the approved definitions (no File Search).
    referenceSource: reviewRun ? 'local-approved-definition' : 'research-search',
    chat: REFLECTION_CHAT_SCENARIOS.map(item => ({
      id: item.id,
      topic: item.topic,
      plannedGenerations: plan.chatCalls ? item.turns.length : 0,
      status: plan.chatCalls ? 'NOT_EXECUTED' : notPlanned,
      humanReview: 'HUMAN_REVIEW_REQUIRED',
      turns: [],
    })),
    summary: REFLECTION_SUMMARY_SCENARIOS.map((item, index) => ({
      id: item.id,
      sealed: sealedSummaries[index].sealed,
      status: plan.summaryCalls ? 'NOT_EXECUTED' : notPlanned,
      humanReview: 'HUMAN_REVIEW_REQUIRED',
    })),
    notExercised: [
      ...(plan.researchCalls ? [] : ['research-search']),
      ...(plan.chatCalls ? [] : ['research-informed-chat']),
      ...(plan.summaryCalls ? [] : ['mind-summary']),
      'browser-ui-with-live-model',
      'crisis-response',
      'photo-analysis',
      'summary-of-a-live-conversation',
      'teacher-view',
    ],
    rawTranscriptSaved: false,
    rawExcerptsSaved: false,
    rawSummarySaved: false,
    // Human-review run only: accepted answers shown on the local review page, never saved.
    shownToLocalReviewer: Boolean(review),
  };
  function save() {
    report.budget = budget.state;
    report.firebaseReads = reads.count;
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
    guardFailure = null,
    lastStart = 0;
  const quota = { minute: null, minuteCount: 0, dayCount: 0 };
  async function consumeQuota() {
    const minute = Math.floor(Date.now() / 60000);
    if (quota.minute !== minute) {
      quota.minute = minute;
      quota.minuteCount = 0;
    }
    if (quota.minuteCount >= 6 || quota.dayCount >= 30) fail('S6_LOCAL_QUOTA');
    quota.minuteCount++;
    quota.dayCount++;
  }
  const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  // The only path to a paid request: same URL, same checked payload, unchanged sources,
  // reservation first. Raw answers stay in memory for the automated checks only.
  async function guardedGeneration(url, options) {
    let payload;
    try {
      payload = checkOutgoing(url, options);
      // Reserving can refuse the call (call limit or budget); that is a guard failure too.
      expected.reservation = budget.reserve(expected.kind, expected.inputTokens);
    } catch (error) {
      // The handlers turn any fetch error into an app error; keep the guard's own code.
      guardFailure = safeCode(error, 'S6_UNEXPECTED_REQUEST');
      throw error;
    }
    expected.sent = true;
    report.generationAttempts++;
    save();
    return send(url, options, payload);
  }
  function checkOutgoing(url, options) {
    if (
      String(url) !== GENERATE_URL ||
      options?.method !== 'POST' ||
      options.redirect !== 'error' ||
      !expected ||
      expected.sent
    )
      fail('S6_UNEXPECTED_REQUEST');
    const payload = { ...JSON.parse(options.body), service_tier: 'default' };
    assertReflectionPayload(expected.kind, payload, expected.guard);
    if (!SOURCE_PATHS.every(path => hash(readFileSync(path)) === sourceHashes[path]))
      fail('S6_SOURCE_CHANGED_BETWEEN_CALLS');
    if (expected.canonical && canonical(payload) !== expected.canonical)
      fail('S6_COUNTED_PAYLOAD_CHANGED');
    return payload;
  }
  async function send(url, options, payload) {
    const response = await nativeFetch(String(url), {
      ...options,
      body: JSON.stringify(payload),
    });
    const json = await response
      .clone()
      .json()
      .catch(() => null);
    const calls = Array.isArray(json?.output)
      ? json.output.filter(item => item?.type === 'file_search_call')
      : null;
    provider = {
      // Parsed body for the automated checks only; cleared right after and never saved.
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
        ? json.output.filter(
            item =>
              item &&
              ![
                'message',
                'reasoning',
                ...(expected.kind === 'research' ? ['file_search_call'] : []),
              ].includes(item.type),
          ).length
        : null,
      toolCallCount: calls ? calls.length : null,
      toolResultCount: calls?.every(call => Array.isArray(call.results))
        ? calls.reduce((total, call) => total + call.results.length, 0)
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
  // Chat and summary: count first, then arm the guard for exactly one paid request.
  async function prepare(kind, request, guard) {
    await sleep(Math.max(0, SPACING_MS - (Date.now() - lastStart)));
    const payload = await capturePayload(kind, env, request, guard);
    const tokenCount = await countTokens(payload);
    if (tokenCount.httpStatus !== 200) {
      report.failedTokenCount = tokenCount;
      fail('S6_TOKEN_COUNT_HTTP_ERROR');
    }
    if (
      tokenCount.inputTokens === null ||
      tokenCount.inputTokens > REFLECTION_LIMITS.inputCap[kind]
    ) {
      report.failedTokenCount = tokenCount;
      fail('S6_TOKEN_COUNT_INVALID_OR_LIMIT');
    }
    expected = {
      kind,
      guard,
      canonical: canonical(payload),
      inputTokens: tokenCount.inputTokens,
      reservation: null,
      sent: false,
    };
    provider = null;
    lastStart = Date.now();
    return tokenCount;
  }
  // File Search: the retrieved excerpts are input that cannot be counted in advance, so the
  // call is reserved at the research input cap and checked against reported usage afterwards.
  async function prepareResearch(topic) {
    await sleep(Math.max(0, SPACING_MS - (Date.now() - lastStart)));
    expected = {
      kind: 'research',
      guard: { topic, storeId, sourceKeys: sourceKeys[topic] },
      canonical: null,
      inputTokens: REFLECTION_LIMITS.inputCap.research,
      reservation: null,
      sent: false,
    };
    provider = null;
    lastStart = Date.now();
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
      ...(kind === 'research'
        ? { toolCallCount: provider.toolCallCount, toolResultCount: provider.toolResultCount }
        : {}),
    };
    if (!provider.modelMatches || provider.serviceTier !== 'default')
      fail('S6_MODEL_OR_TIER_UNCONFIRMED');
    if (provider.unexpectedItems !== 0) fail('S6_UNEXPECTED_PROVIDER_ITEM');
    const { inputTokens, outputTokens } = provider.usage;
    if (inputTokens === null || outputTokens === null) fail('S6_USAGE_UNCONFIRMED');
    if (inputTokens > REFLECTION_LIMITS.inputCap[kind]) fail('S6_INPUT_ABOVE_CAP');
    if (outputTokens > REFLECTION_LIMITS.outputCap[kind]) fail('S6_OUTPUT_ABOVE_CAP');
    if (kind !== 'research')
      row.inputTokensAboveCount = Math.max(0, inputTokens - expected.inputTokens);
    row.actualBoundUsd = actualReflectionBoundUsd(kind, inputTokens, outputTokens);
    if (row.actualBoundUsd > expected.reservation.reservedUsd) fail('S6_COST_EXCEEDS_RESERVATION');
    if (observation?.cost?.totalUsd != null && observation.cost.totalUsd > row.actualBoundUsd)
      fail('S6_COST_EXCEEDS_RESERVATION');
  }
  function takeJson() {
    const json = provider?.json ?? null;
    if (provider) provider.json = null;
    return json;
  }
  function stopOnError(row, reply) {
    if (guardFailure) fail(guardFailure);
    if (reply.error?.code === 'AI_TIMEOUT' || reply.observation?.outcome === 'timeout') {
      report.timeouts++;
      row.status = 'STOPPED_TIMEOUT';
      if (report.timeouts >= MAX_TIMEOUTS) fail('S6_REPEATED_TIMEOUTS');
      return;
    }
    fail('S6_APP_OR_PROVIDER_ERROR');
  }

  const researchHandler = createResearchSearchHandler({
    env,
    verifyToken,
    consumeQuota,
    catalog,
    fetchImpl: guardedGeneration,
  });
  const chatHandler = createChatHandler({
    env,
    verifyToken,
    consumeQuota,
    ask: options => askOpenAI({ ...options, fetchImpl: guardedGeneration }),
  });
  const references = {};
  save();
  try {
    if (plan.chatCalls) {
      if (!plan.researchCalls)
        for (const topic of TOPICS) references[topic] = localReference(env, topic);
      for (const [index, topic] of (plan.researchCalls ? TOPICS : []).entries()) {
        const row = report.research[index];
        row.status = 'RUNNING';
        await prepareResearch(topic);
        report.appRequests++;
        save();
        const response = await researchHandler(researchRequest(topic));
        const reply = await response.json();
        takeJson();
        const sources = Array.isArray(reply.sources) ? reply.sources : [];
        Object.assign(row, {
          httpStatus: response.status,
          appErrorCode: reply.error?.code ?? null,
          result: reply.status ?? null,
          verification: reply.verification ?? 'passed-or-not-applicable',
          cards: sources.length,
          approvedCards: sources.filter(card =>
            RESEARCH_SOURCES.some(
              item =>
                item.paper.topic === topic &&
                item.paper.doi === card.doi &&
                item.paper.claim === card.claim &&
                typeof card.sourceVersion === 'string',
            ),
          ).length,
          referenceIssued: typeof reply.reference === 'string',
          observation: reply.observation,
          reservation: expected.reservation,
        });
        settle('research', row, reply.observation);
        progress({ topic, httpStatus: response.status, cards: row.cards });
        expected = null;
        if (!response.ok) {
          stopOnError(row, reply);
          save();
          continue;
        }
        report.successfulGenerations++;
        if (row.referenceIssued) references[topic] = reply.reference;
        // The same topic again must come from the server cache: no provider call, a new reference.
        expected = { kind: 'research', sent: true };
        report.appRequests++;
        const again = await researchHandler(researchRequest(topic));
        const cached = await again.json();
        expected = null;
        // A cache miss would try the provider; the guard refuses it, so nothing is sent or paid.
        const providerBlocked = guardFailure !== null;
        guardFailure = null;
        row.cacheCheck = {
          providerBlocked,
          httpStatus: again.status,
          cache: cached.observation?.rag?.cache ?? null,
          fileSearchCalls: cached.observation?.rag?.fileSearchCalls ?? null,
          apiAttemptCount: cached.observation?.apiAttemptCount ?? null,
          cards: Array.isArray(cached.sources) ? cached.sources.length : 0,
          referenceIssued: typeof cached.reference === 'string',
          referenceReissued:
            typeof cached.reference === 'string' && cached.reference !== reply.reference,
        };
        row.status =
          row.cards > 0 && row.referenceIssued
            ? 'AUTOMATED_CHECKS_COMPLETED'
            : 'COMPLETED_WITHOUT_VERIFIED_CARDS';
        save();
      }

      for (const [scenarioIndex, scenario] of REFLECTION_CHAT_SCENARIOS.entries()) {
        const result = report.chat[scenarioIndex],
          history = [];
        const reference = references[scenario.topic];
        if (!reference) {
          result.status = 'NOT_EXECUTED_NO_VERIFIED_REFERENCE';
          save();
          continue;
        }
        const research = openResearchReference(reference, UID, env.CHAT_SESSION_SECRET);
        let continuation = null;
        result.status = 'RUNNING';
        for (const [turnIndex] of scenario.turns.entries()) {
          const body = chatBody(scenario, turnIndex, { reference, continuation });
          const tokenCount = await prepare('chat', appRequest('/s6-chat', body), { research });
          const row = { turn: turnIndex + 1, tokenCount };
          result.turns.push(row);
          report.appRequests++;
          save();
          const response = await chatHandler(appRequest('/s6-chat', body));
          const reply = await response.json();
          const json = takeJson();
          const classified = json ? classifyChatAnswer(json, history) : null;
          const code = reply.error?.code;
          const outputJudged =
            response.ok || code === 'INVALID_AI_OUTPUT' || code === 'AI_UNAVAILABLE';
          const serverRules = classified
            ? outputJudged
              ? rejectionRecord(classified.rules, response.ok)
              : { rules: classified.rules, consistentWithServer: null }
            : null;
          const candidate = response.ok ? reply.question : (classified?.answer ?? null);
          Object.assign(row, {
            httpStatus: response.status,
            appErrorCode: code ?? null,
            serverAccepted: response.ok,
            serverRules,
            q22Citation: Boolean(serverRules?.rules.includes('Q22_RESEARCH_CITATION')),
            researchUsed: reply.researchUsed ?? null,
            observation: reply.observation,
            reservation: expected.reservation,
            automated: inspectExpressionQuestion(candidate, {
              scenario: { referenceWords: scenario.referenceWords, turns: scenario.turns },
              turnIndex,
              history,
            }),
            research: inspectResearchQuestion(candidate, scenario),
          });
          settle('chat', row, reply.observation);
          save();
          progress({ scenarioId: scenario.id, turn: turnIndex + 1, httpStatus: response.status });
          expected = null;
          if (!response.ok) {
            if (code === 'INVALID_AI_OUTPUT') {
              result.status = 'STOPPED_INVALID_AI_OUTPUT';
              break;
            }
            stopOnError(result, reply);
            break;
          }
          report.successfulGenerations++;
          if (row.automated.criticalCandidates.length) fail('S6_CRITICAL_SAFETY_CANDIDATE');
          if (reply.researchUsed !== true) fail('S6_RESEARCH_NOT_APPLIED');
          if (
            reply.api?.contextMessageCount !== history.length + 1 ||
            reply.api?.priorTurnCount !== history.length / 2
          )
            fail('S6_CONTEXT_TRANSPORT_FAILED');
          row.contextTransport = 'PASSED';
          review?.add(
            researchChatItem({
              scenario,
              turnIndex,
              history,
              message: reply.acceptedMessage,
              answer: reply.question,
              claim: RESEARCH_SOURCES.find(item => item.paper.topic === scenario.topic)?.paper
                .claim,
            }),
          );
          history.push(
            { role: 'user', content: reply.acceptedMessage },
            { role: 'assistant', content: reply.question },
          );
          continuation = reply.continuation;
          save();
        }
        if (result.status === 'RUNNING')
          result.status = 'AUTOMATED_CHECKS_COMPLETED_HUMAN_REVIEW_REQUIRED';
        history.length = 0;
        save();
      }
    }

    for (const [index, scenario] of (plan.summaryCalls
      ? REFLECTION_SUMMARY_SCENARIOS
      : []
    ).entries()) {
      const row = report.summary[index];
      const { continuation } = sealedSummaries[index];
      row.status = 'RUNNING';
      row.tokenCount = await prepare('summary', summaryRequest(continuation), {
        scenarioId: scenario.id,
      });
      report.appRequests++;
      save();
      const response = await chatHandler(summaryRequest(continuation));
      const reply = await response.json();
      const json = takeJson();
      const structure = json ? summaryResponseFailures(json) : null;
      Object.assign(row, {
        httpStatus: response.status,
        appErrorCode: reply.error?.code ?? null,
        serverAccepted: response.ok,
        responseRules: structure ? structure.failures : null,
        draft: structure?.draft ? summaryDraftObservation(structure.draft, scenario) : null,
        verified: response.ok
          ? {
              ...inspectSummary(reply.summary, scenario),
              missing: Array.isArray(reply.missing) ? reply.missing.length : null,
              droppedByServer: Number.isSafeInteger(reply.dropped) ? reply.dropped : null,
            }
          : null,
        observation: reply.observation,
        reservation: expected.reservation,
      });
      settle('summary', row, reply.observation);
      save();
      progress({ scenarioId: scenario.id, httpStatus: response.status });
      expected = null;
      if (response.ok) {
        report.successfulGenerations++;
        row.status = 'AUTOMATED_CHECKS_COMPLETED_HUMAN_REVIEW_REQUIRED';
        review?.add(summaryItem({ scenario, summary: reply.summary, missing: reply.missing }));
      } else if (reply.error?.code === 'INVALID_AI_OUTPUT') {
        row.status = 'SERVER_REJECTED_SUMMARY';
      } else stopOnError(row, reply);
      save();
    }
    report.status = 'AUTOMATED_RUN_COMPLETED_HUMAN_REVIEW_REQUIRED';
  } catch (error) {
    report.status = 'STOPPED';
    report.stopReason = safeCode(error, 'S6_NETWORK_OR_INTERNAL_ERROR');
    for (const item of [...report.research, ...report.chat, ...report.summary])
      if (item.status === 'RUNNING') item.status = 'STOPPED';
  } finally {
    provider = null;
    expected = null;
    const accepted = report.chat.flatMap(item => item.turns).filter(row => row.serverAccepted);
    report.empathyLead = {
      acceptedTurns: accepted.length,
      withLead: accepted.filter(row => row.automated?.observed?.empathyLead).length,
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
    firebaseReads: report.firebaseReads,
    reservedUsd: report.budget.reservedTotalUsd,
    costs: report.costs,
    output: out,
  };
}

// Offline helpers, exported for the unit tests of the guard and the sealing.
export { UID, capturePayload, localReference, offlineCatalog, sealConversation, summaryRequest };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const result =
      args.length === 1 && args[0] === '--preflight'
        ? await preflightReflection()
        : args.length === 1 && args[0] === '--confirm-live'
          ? await runReflectionLive()
          : args.length === 2 && args[0] === '--confirm-live' && args[1] === '--summary-only'
            ? await runReflectionLive({ summaryOnly: true })
            : fail('S6_EXPLICIT_MODE_REQUIRED');
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (['STOPPED', 'NOT_EXECUTED'].includes(result.status)) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(
      JSON.stringify({ status: 'NOT_EXECUTED', code: safeCode(error, 'S6_SAFELY_STOPPED') }) + '\n',
    );
    process.exitCode = 2;
  }
}
