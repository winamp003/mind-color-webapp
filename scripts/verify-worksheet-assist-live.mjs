/**
 * Stage 9 live check: worksheet "AI 도움 단계" level 2 (tone) and level 6 (outline, then body)
 * with the real model, for two fixed synthetic worksheets, once, after explicit approval.
 * Every request goes through the real server path: the worksheet core on the in-memory store,
 * the real plan and checks, and the real structured request builder and parser
 * (server/learning-generation-live.mjs). Model answers, prompts and worksheet text stay in
 * memory for the server's own checks and are never printed or saved; only check codes,
 * fixed-field preservation results, usage numbers and the model name are kept.
 *
 *   node --env-file-if-exists=.env.server.local scripts/verify-worksheet-assist-live.mjs --preflight
 *   node --env-file-if-exists=.env.server.local scripts/verify-worksheet-assist-live.mjs --confirm-live
 *
 * --preflight makes no network request at all (the only fetch it can reach is an offline
 * function that answers with the labelled server mock, and the global fetch is trapped while
 * it runs). --confirm-live runs once: test-results/worksheet-assist-live/GENERATION_LOCK.json
 * is created first and never removed by this tool; each request is counted for free, reserved
 * at its worst case under USD 0.03 in total, compared with the computed request and the server
 * source hashes, then sent. There is no automatic retry.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLearningWorksheetService } from '../server/learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from '../server/learning-worksheet-memory.mjs';
import { createAssistGenerationProvider } from '../server/learning-generation-live.mjs';
import { createLearningAiPolicy } from '../server/learning-ai-policy.mjs';
import { PROVIDER_ERROR_CODES } from '../server/api-observation.mjs';
import { aggregateApiCosts } from '../server/api-pricing.mjs';
import {
  APP_QUOTA,
  STAGES,
  WORKSHEET_ASSIST_LIMITS as LIMITS,
  actualAssistBoundUsd,
  assertAssistPayload,
  assertSourcesUnchanged,
  canonical,
  changedSources,
  createAssistBudget,
  listedAssistRunUsd,
  offlineAnswer,
  offlineEnvelope,
  preservationChecks,
  requestData,
  responseStructure,
  safeCode,
  serverChecks,
  sha256,
  snapshotSources,
  waFail,
  worstAssistCallUsd,
  worstAssistRunUsd,
} from './lib/worksheet-assist-live.mjs';
import {
  WORKSHEET_ASSIST_SCENARIOS,
  WA_CLASS_ID,
  WA_FORBIDDEN_VALUE,
  WA_ORIGINAL_TEXT,
  WA_STUDENT,
  WA_TEACHER,
} from '../tests/fixtures/worksheet-assist-live-scenarios.mjs';

const COUNT_URL = 'https://api.openai.com/v1/responses/input_tokens',
  GENERATE_URL = 'https://api.openai.com/v1/responses';
const MODEL_PATTERN = /^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/;
// The real app quota allows two generations per teacher per minute.
const SPACING_MS = 31_000,
  MAX_TIMEOUTS = 2;
// Offline runs give the real provider adapter a placeholder; it is never sent anywhere.
const OFFLINE_KEY = 'offline-placeholder-never-sent';
const ACCEPTED = 'AUTOMATED_CHECKS_COMPLETED_HUMAN_REVIEW_REQUIRED';
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_OUTPUT = resolve(REPO_ROOT, 'test-results/worksheet-assist-live');
export const SOURCE_PATHS = Object.freeze([
  'server/learning-generation-live.mjs',
  'server/learning-worksheet-core.mjs',
  'server/learning-worksheet-memory.mjs',
  'server/learning-assist-levels.mjs',
  'server/learning-assist-rules.mjs',
  'server/learning-assist-mock.mjs',
  'server/learning-ai-policy.mjs',
  'server/learning-criteria-documents.mjs',
  'server/api-observation.mjs',
  'server/api-pricing.mjs',
  'tests/fixtures/worksheet-assist-live-scenarios.mjs',
  'scripts/lib/worksheet-assist-live.mjs',
  'scripts/verify-worksheet-assist-live.mjs',
  // The human review tool runs this plan with an in-memory collector (scripts/human-review-worksheet.mjs).
  'scripts/lib/human-review.mjs',
  'scripts/human-review-worksheet.mjs',
]);
// The code in memory was read from these bytes; a later change on disk stops a live run.
const LOADED_SOURCES = snapshotSources(REPO_ROOT, SOURCE_PATHS);
export const CALL_PLAN = Object.freeze(
  WORKSHEET_ASSIST_SCENARIOS.flatMap(scenario =>
    [
      { id: scenario.id + '-L2-tone', level: 2, stage: 'tone' },
      { id: scenario.id + '-L6-outline', level: 6, stage: 'outline' },
      { id: scenario.id + '-L6-body', level: 6, stage: 'body' },
    ].map(row => Object.freeze({ ...row, worksheet: scenario.id })),
  ),
);
const NOT_EXERCISED = Object.freeze([
  'teacher-final-approval',
  'student-delivery',
  'pdf',
  'pptx',
  'browser-ui-with-live-model',
  'firebase',
  'level-2-empathy-line',
  'level-6-optional-practice',
  'level-6-teacher-direction',
  'teacher-direct-edit',
  'human-review-of-generated-text',
]);
const PRESERVATION_FLAGS = [
  'storedOriginalUnchanged',
  'fixedFieldsUnchanged',
  'goalsAndStandardsUnchanged',
  'itemsExactlyOnce',
  'pointsUnchanged',
  'totalPointsUnchanged',
  'answerSpaceKept',
  'safetySentencesKept',
];
const sleep = ms => new Promise(done => setTimeout(done, ms));
export const safeWaCode = (error, fallback) =>
  typeof error?.code === 'string' && /^WA_[A-Z_]{1,70}$/.test(error.code) ? error.code : fallback;

export function parseArguments(args) {
  if (args.length === 1 && args[0] === '--preflight') return 'preflight';
  if (args.length === 1 && args[0] === '--confirm-live') return 'live';
  waFail('WA_EXPLICIT_MODE_REQUIRED');
}

// Presence and shape only: no value is printed or stored.
export function configuration(env = process.env, outputBase = DEFAULT_OUTPUT) {
  const checks = {
    keyPresent: Boolean(env.OPENAI_API_KEY?.trim()),
    modelMatches: (env.OPENAI_MODEL?.trim() || LIMITS.model) === LIMITS.model,
    debugLoggingDisabled: !['DEBUG', 'NODE_DEBUG', 'PWDEBUG', 'OPENAI_LOG'].some(name =>
      env[name]?.trim(),
    ),
    localExecution: env.NETLIFY !== 'true' && env.VERCEL !== '1',
    noPublicOpenAiVariable: !Object.keys(env).some(name => /^VITE_.*OPENAI/i.test(name)),
    lockAbsent: !existsSync(resolve(outputBase, 'GENERATION_LOCK.json')),
  };
  return { checks, key: env.OPENAI_API_KEY?.trim() || '' };
}
// The tool's own in-process switches: the approved live check turns levels 2·6 on for itself
// only (LEARNING_ASSIST_AI_ENABLED, C36) and never reads or changes the deployed values.
const providerEnv = key => ({
  LEARNING_GENERATION_ENABLED: 'true',
  LEARNING_ASSIST_AI_ENABLED: 'true',
  OPENAI_API_KEY: key,
  OPENAI_MODEL: LIMITS.model,
});
const newRows = () =>
  new Map(
    CALL_PLAN.map(plan => [
      plan.id,
      { ...plan, status: 'NOT_EXECUTED', teacherReview: 'HUMAN_REVIEW_REQUIRED' },
    ]),
  );

// The real worksheet core on the in-memory store, as a trusted live provider would see it.
function createWorkspace({ generateAssist, now }) {
  const deps = createMemoryWorksheetDependencies({
    identities: { teacher: { ...WA_TEACHER }, student: { ...WA_STUDENT } },
    classes: {
      [WA_CLASS_ID]: {
        status: 'active',
        consentEpoch: 0,
        forbiddenPersonalValues: [WA_FORBIDDEN_VALUE],
      },
    },
    members: {
      [WA_CLASS_ID]: {
        [WA_TEACHER.uid]: { role: 'teacher', status: 'active' },
        [WA_STUDENT.uid]: { role: 'student', status: 'active' },
      },
    },
    provider: { mode: 'live', trustedLive: true, assistReady: true, generateAssist },
    liveProviderAllowed: true,
    aiPolicy: createLearningAiPolicy({
      CHAT_SESSION_SECRET: randomBytes(32).toString('base64url'),
      LEARNING_DAILY_BUDGET_USD: APP_QUOTA.dailyBudgetUsd,
    }),
    now,
  });
  const service = createLearningWorksheetService(deps);
  return body =>
    service.execute({ classId: WA_CLASS_ID, requestId: randomUUID(), ...body }, { ...WA_TEACHER });
}

/**
 * Runs the six planned generations in order. `generate(job, input, options)` is the only
 * way a request leaves the core; `failure(row)` decides whether a failed step stops the run.
 * `collect` (human review only) receives, in memory, each worksheet the server returned after
 * a model call; it decides itself which outputs the server accepted. Nothing it gets is saved.
 */
async function executePlan({
  generate,
  now,
  pace,
  rows,
  failure,
  progress = () => {},
  collect = null,
}) {
  const job = { current: null };
  const call = createWorkspace({
    now,
    generateAssist: async (input, options) => {
      const current = job.current;
      if (!current || current.used || input?.stage !== current.stage)
        waFail('WA_UNEXPECTED_GENERATION');
      current.used = true;
      return generate(current, input, options);
    },
  });
  const { asset } = await call({
    action: 'import',
    kind: 'text',
    name: 'synthetic-original.txt',
    text: WA_ORIGINAL_TEXT,
  });
  for (const scenario of WORKSHEET_ASSIST_SCENARIOS) {
    const base = scenario.base(asset);
    const open = async level => {
      const created = await call({
        action: 'create',
        studentId: WA_STUDENT.uid,
        base: scenario.base(asset),
        support: structuredClone(scenario.support),
      });
      const config = level === 2 ? scenario.level2() : scenario.level6();
      const configured = await call({
        action: 'assist-config',
        worksheetId: created.worksheet.id,
        revision: created.worksheet.revision,
        assist: config,
      });
      return { sheet: configured.worksheet, config };
    };
    const run = async (holder, row, extra) => {
      await pace();
      job.current = {
        row,
        stage: row.stage,
        base,
        config: holder.config,
        sheetId: holder.sheet.id,
        used: false,
      };
      row.status = 'RUNNING';
      progress(row);
      let generated = null;
      try {
        const result = await call({
          action: 'assist-generate',
          worksheetId: holder.sheet.id,
          revision: holder.sheet.revision,
          ...extra,
        });
        holder.sheet = result.worksheet;
        Object.assign(row, {
          generationRequested: job.current.used,
          appStatus: 200,
          appErrorCode: null,
          server: serverChecks(row.stage, result.worksheet),
          preservation: preservationChecks(result.worksheet, base),
          observation: result.observation ?? null,
          status: job.current.used ? ACCEPTED : 'COMPLETED_WITHOUT_GENERATION',
        });
        if (job.current.used) generated = result.worksheet;
      } catch (error) {
        Object.assign(row, {
          generationRequested: job.current.used,
          appStatus: Number.isSafeInteger(error?.status) ? error.status : null,
          appErrorCode: safeCode(error?.code) ?? 'UNRECOGNISED_ERROR',
          observation: error?.observation ?? null,
          status: 'FAILED',
        });
        failure(row);
        return false;
      } finally {
        job.current = null;
        progress(row);
      }
      if (collect && generated) {
        try {
          collect({ stage: row.stage, scenario, base, config: holder.config, sheet: generated });
        } catch {
          waFail('WA_REVIEW_COLLECTION_FAILED');
        }
      }
      return true;
    };
    await run(await open(2), rows.get(scenario.id + '-L2-tone'), {});
    const outline = rows.get(scenario.id + '-L6-outline'),
      body = rows.get(scenario.id + '-L6-body');
    const holder = await open(6);
    if (!(await run(holder, outline, { stage: 'outline' }))) {
      body.status = 'NOT_EXECUTED_AFTER_OUTLINE_' + outline.status;
      continue;
    }
    if (outline.server?.outlineComplete !== true) {
      body.status = 'NOT_EXECUTED_OUTLINE_INCOMPLETE';
      continue;
    }
    // Only a complete outline that passed the server's mapping check is confirmed, and only
    // to reach the body request of this synthetic check. It is not a teacher's approval.
    try {
      const confirmed = await call({
        action: 'assist-outline',
        worksheetId: holder.sheet.id,
        revision: holder.sheet.revision,
        decision: 'confirm',
      });
      holder.sheet = confirmed.worksheet;
      outline.outlineConfirmation = { by: 'verification-tool', result: 'CONFIRMED' };
    } catch (error) {
      outline.outlineConfirmation = {
        by: 'verification-tool',
        result: safeCode(error?.code) ?? 'UNRECOGNISED_ERROR',
      };
      body.status = 'NOT_EXECUTED_OUTLINE_NOT_CONFIRMED';
      continue;
    }
    await run(holder, body, { stage: 'body' });
  }
  return rows;
}

// --- Offline runs: preflight, the offline plan of a live run, rule rehearsal ------------

/** Replaces the global fetch while offline work runs; any call is counted and refused. */
function trapNetwork() {
  const original = globalThis.fetch;
  const trap = {
    count: 0,
    restore() {
      globalThis.fetch = original;
    },
  };
  globalThis.fetch = async () => {
    trap.count++;
    waFail('WA_NETWORK_FORBIDDEN_OFFLINE');
  };
  return trap;
}
const guardContext = (job, input) => ({
  aiInput: structuredClone(input),
  base: job.base,
  config: job.config,
  sheetId: job.sheetId,
});
// The real provider adapter with a fetch that never leaves this process: it checks the
// request with the live guard and answers with the labelled server mock (or an override).
function offlineGenerator({ overrides, captured, state }) {
  return (job, input, options) =>
    createAssistGenerationProvider({
      env: providerEnv(OFFLINE_KEY),
      fetchImpl: async (url, request) => {
        try {
          if (
            String(url) !== GENERATE_URL ||
            request?.method !== 'POST' ||
            request.redirect !== 'error'
          )
            waFail('WA_OFFLINE_UNEXPECTED_REQUEST');
          const payload = { ...JSON.parse(request.body), service_tier: 'default' };
          assertAssistPayload(job.stage, payload, guardContext(job, input));
          const text = canonical(payload);
          job.row.requestSha256 = sha256(text);
          job.row.payloadBytes = Buffer.byteLength(text, 'utf8');
          captured?.set(job.row.id, { payload, guard: guardContext(job, input) });
          const data = requestData(payload);
          const answer = await offlineAnswer(job.stage, data);
          const final = overrides[job.row.id] ? overrides[job.row.id](answer, data) : answer;
          return new Response(JSON.stringify(offlineEnvelope(final)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        } catch (error) {
          state.guardFailure ??= safeWaCode(error, 'WA_OFFLINE_UNEXPECTED_REQUEST');
          throw error;
        }
      },
    }).generateAssist(input, options);
}
/** The whole plan offline. `captured` (tests only) receives the requests in memory. */
export async function offlineRun({ overrides = {}, captured = null } = {}) {
  const rows = newRows();
  const state = { guardFailure: null };
  // A fixed clock moved 61 s before each generation honours the two-per-minute app quota.
  let clock = Date.UTC(2026, 11, 22, 0, 0, 0);
  await executePlan({
    generate: offlineGenerator({ overrides, captured, state }),
    now: () => clock,
    pace: async () => {
      clock += 61_000;
    },
    rows,
    failure: row => {
      if (state.guardFailure) waFail(state.guardFailure);
      if (row.appErrorCode === 'INVALID_AI_OUTPUT') {
        row.status = 'SERVER_REJECTED_OUTPUT';
        return;
      }
      waFail('WA_OFFLINE_FLOW_FAILED');
    },
  });
  return rows;
}
/** The unmodified offline plan must reach all six requests and pass every server check. */
function verifyOfflineRows(rows) {
  for (const row of rows.values()) {
    const preserved = row.preservation;
    if (
      row.status !== ACCEPTED ||
      row.generationRequested !== true ||
      !/^[0-9a-f]{64}$/.test(row.requestSha256 ?? '') ||
      row.payloadBytes > LIMITS.inputBytes ||
      !preserved ||
      !PRESERVATION_FLAGS.every(flag => preserved[flag] === true) ||
      preserved.requirementIssueCodes.length ||
      preserved.composedIssueCodes.length ||
      (row.stage === 'tone' && row.server.held !== 0) ||
      (row.stage === 'outline' && row.server.outlineComplete !== true) ||
      (row.stage === 'body' && row.server.accepted !== true)
    )
      waFail('WA_OFFLINE_FLOW_FAILED');
  }
}
const codesOf = list => (list ?? []).map(issue => issue.code);
const operationFor = (row, itemId) =>
  row.server?.operations?.find(op => op.itemIds.length === 1 && op.itemIds[0] === itemId);
// Changed answers the server must hold or reject: a hint and a changed count (solar level 2),
// a dropped safety sentence (Ohm level 2), points moved between items (solar outline), a
// rewritten locked item (Ohm body) and a malformed answer (solar level 2 again).
const REHEARSAL = Object.freeze({
  'solar-L2-tone': answer => ({
    operations: answer.operations.map((op, index) => ({
      ...op,
      text:
        index === 0
          ? op.text + ' 힌트: 먼저 큰 값에서 작은 값을 빼면 돼요.'
          : op.text.replace('한 가지', '두 가지'),
    })),
  }),
  'ohm-L2-tone': answer => ({
    operations: answer.operations.map((op, index) => ({
      ...op,
      text:
        index === 0
          ? op.text.replace('전원을 켠 상태에서 회로를 만지지 마시오.', '').trim()
          : op.text,
    })),
  }),
  'solar-L6-outline': answer => ({
    ...answer,
    outline: {
      ...answer.outline,
      mapping: answer.outline.mapping.map(row => ({ ...row, points: 5 })),
    },
  }),
  'ohm-L6-body': answer => ({
    ...answer,
    body: {
      ...answer.body,
      activities: answer.body.activities.map(activity => ({
        ...activity,
        steps: activity.steps.map(step =>
          step.item === 'q1'
            ? {
                item: 'q1',
                text: '표를 보고 전압과 전류의 관계를 설명해 주세요.',
                useOriginal: false,
              }
            : step,
        ),
      })),
    },
  }),
});
export async function rehearseRules() {
  const rows = await offlineRun({ overrides: REHEARSAL });
  const malformed = await offlineRun({
    overrides: {
      'solar-L2-tone': () => ({
        operations: [{ id: 'o9', text: '자료를 살펴보세요.', reviewCode: 'NONE' }],
      }),
    },
  });
  const solarTone = rows.get('solar-L2-tone'),
    ohmTone = rows.get('ohm-L2-tone'),
    solarOutline = rows.get('solar-L6-outline'),
    ohmBody = rows.get('ohm-L6-body');
  const hint = operationFor(solarTone, 'Q1'),
    count = operationFor(solarTone, 'Q2'),
    safety = operationFor(ohmTone, 'Q1'),
    untouched = operationFor(ohmTone, 'Q2');
  const cases = [
    {
      case: 'tone-hint-added',
      expected: 'UNSAFE_OUTPUT/HINT_ADDED',
      passed: hint?.holdCode === 'UNSAFE_OUTPUT' && codesOf(hint.issueCodes).includes('HINT_ADDED'),
    },
    {
      case: 'tone-count-changed',
      expected: 'REQUIREMENT_CHANGED/COUNT_CHANGED',
      passed:
        count?.holdCode === 'REQUIREMENT_CHANGED' &&
        codesOf(count.issueCodes).includes('COUNT_CHANGED'),
    },
    {
      case: 'tone-safety-sentence-dropped',
      expected: 'REQUIREMENT_CHANGED/SAFETY_CHANGED',
      passed:
        safety?.holdCode === 'REQUIREMENT_CHANGED' &&
        codesOf(safety.issueCodes).includes('SAFETY_CHANGED') &&
        untouched?.status === 'PENDING',
    },
    {
      case: 'outline-points-moved',
      expected: 'MAPPING_INCOMPLETE/MAPPING_POINTS_CHANGED',
      passed:
        solarOutline.server?.outlineComplete === false &&
        solarOutline.server.operation.status === 'OUTLINE_PROPOSED' &&
        codesOf(solarOutline.server.outlineIssueCodes).includes('MAPPING_POINTS_CHANGED') &&
        rows.get('solar-L6-body').status === 'NOT_EXECUTED_OUTLINE_INCOMPLETE',
    },
    {
      case: 'body-locked-item-rewritten',
      expected: 'BODY_INVALID/LOCKED_TEXT_CHANGED',
      passed:
        ohmBody.server?.operation.holdCode === 'BODY_INVALID' &&
        codesOf(ohmBody.server.operation.issueCodes).includes('LOCKED_TEXT_CHANGED'),
    },
    {
      case: 'malformed-answer',
      expected: 'INVALID_AI_OUTPUT',
      passed:
        malformed.get('solar-L2-tone').status === 'SERVER_REJECTED_OUTPUT' &&
        malformed.get('solar-L2-tone').appErrorCode === 'INVALID_AI_OUTPUT',
    },
  ];
  if (!cases.every(item => item.passed)) waFail('WA_RULE_REHEARSAL_FAILED');
  return { checked: cases.length, cases };
}

export async function preflightWorksheetAssist({
  env = process.env,
  outputBase = DEFAULT_OUTPUT,
} = {}) {
  const { checks } = configuration(env, outputBase);
  const trap = trapNetwork();
  let rows, ruleRehearsal;
  try {
    rows = await offlineRun();
    verifyOfflineRows(rows);
    ruleRehearsal = await rehearseRules();
  } finally {
    trap.restore();
  }
  if (trap.count) waFail('WA_NETWORK_ATTEMPTED_OFFLINE');
  const requests = [...rows.values()].map(row => ({
    id: row.id,
    worksheet: row.worksheet,
    level: row.level,
    stage: row.stage,
    payloadBytes: row.payloadBytes,
    inputCapTokens: LIMITS.inputCap[row.stage],
    outputCapTokens: LIMITS.outputCap[row.stage],
    worstCaseUsd: worstAssistCallUsd(row.stage, LIMITS.inputCap[row.stage]),
    requestSha256: row.requestSha256,
    // The body request depends on the live outline, so only tone and outline hashes repeat.
    sameRequestExpectedLive: row.stage !== 'body',
  }));
  return {
    status: 'PREFLIGHT_OFFLINE_PASSED',
    readyForLive: Object.values(checks).every(Boolean),
    checks,
    requestedModel: LIMITS.model,
    expectedCalls: {
      ...Object.fromEntries(
        STAGES.map(stage => [stage, requests.filter(row => row.stage === stage).length]),
      ),
      total: requests.length,
    },
    limits: LIMITS,
    appQuota: { ...APP_QUOTA, spacingMs: SPACING_MS },
    worstCaseAtInputCapUsd: Number(worstAssistRunUsd().toFixed(12)),
    worstCaseAtListedPricesUsd: listedAssistRunUsd(),
    networkRequests: trap.count,
    firebaseReads: 0,
    requests,
    ruleRehearsal,
    notExercised: NOT_EXERCISED,
  };
}

// --- The one approved live run -----------------------------------------------------------

export async function runWorksheetAssistLive({
  env = process.env,
  outputBase = DEFAULT_OUTPUT,
  fetchImpl = globalThis.fetch,
  root = REPO_ROOT,
  now = Date.now,
  pace = null,
  spacingMs = SPACING_MS,
  quiet = false,
  review = null,
} = {}) {
  if (review !== null && typeof review !== 'function') waFail('WA_REVIEW_INVALID');
  const { checks, key } = configuration(env, outputBase);
  const failed = Object.keys(checks).filter(name => !checks[name]);
  if (failed.length)
    return {
      status: 'NOT_EXECUTED',
      code: failed.includes('lockAbsent')
        ? 'WA_PREVIOUS_RUN_LOCK_PRESENT'
        : 'WA_CONFIGURATION_MISMATCH',
      failedChecks: failed,
      networkRequests: 0,
    };
  if (typeof fetchImpl !== 'function') waFail('WA_FETCH_UNAVAILABLE');
  // Offline first: a fixture, guard or rule problem must not use up the one-run lock.
  const trap = trapNetwork();
  let offlineRows, ruleRehearsal;
  try {
    offlineRows = await offlineRun();
    verifyOfflineRows(offlineRows);
    ruleRehearsal = await rehearseRules();
  } finally {
    trap.restore();
  }
  if (trap.count) waFail('WA_NETWORK_ATTEMPTED_OFFLINE');
  return paidRun({
    key,
    outputBase,
    fetchImpl,
    root,
    now,
    pace,
    spacingMs,
    quiet,
    offlineRows,
    ruleRehearsal,
    review,
  });
}

async function paidRun({
  key,
  outputBase,
  fetchImpl,
  root,
  now,
  pace,
  spacingMs,
  quiet,
  offlineRows,
  ruleRehearsal,
  review,
}) {
  const sourceHashes = snapshotSources(root, SOURCE_PATHS);
  if (root === REPO_ROOT && changedSources(LOADED_SOURCES, root).length)
    waFail('WA_SOURCE_CHANGED_SINCE_LOAD');
  mkdirSync(outputBase, { recursive: true });
  // One paid run only. A restart never repeats or refunds an uncertain request.
  try {
    writeFileSync(
      resolve(outputBase, 'GENERATION_LOCK.json'),
      JSON.stringify({
        createdAt: new Date().toISOString(),
        mode: 'worksheet-assist-levels-2-6',
        maxCalls: LIMITS.maxCalls,
        maxUsd: LIMITS.maxUsd,
        restartAllowed: false,
      }),
      { flag: 'wx' },
    );
  } catch (error) {
    if (error?.code === 'EEXIST') waFail('WA_PREVIOUS_RUN_LOCK_PRESENT');
    throw error;
  }
  const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z'),
    out = resolve(outputBase, 'live-' + stamp);
  mkdirSync(out);
  const budget = createAssistBudget(),
    observedCosts = [],
    rows = newRows();
  const offlineHashes = new Map([...offlineRows.values()].map(row => [row.id, row.requestSha256]));
  const report = {
    status: 'RUNNING',
    startedAt: new Date().toISOString(),
    mode: 'worksheet-assist-levels-2-6',
    authorization: LIMITS,
    appQuota: { ...APP_QUOTA, spacingMs },
    requestedModel: LIMITS.model,
    serviceTierRequested: 'default',
    automaticRetries: 0,
    freeTokenCountRequests: 0,
    generationAttempts: 0,
    structurallyAcceptedAnswers: 0,
    timeouts: 0,
    judgeModelCalls: 0,
    sourceHashes,
    ruleRehearsal,
    offlinePlanRequestSha256: Object.fromEntries(offlineHashes),
    outlineConfirmation: 'TOOL_CONFIRMS_COMPLETE_OUTLINE_ONLY_NOT_TEACHER_APPROVAL',
    teacherReview: 'HUMAN_REVIEW_REQUIRED',
    calls: [...rows.values()],
    notExercised: NOT_EXERCISED,
    // With a review collector, accepted outputs also stay in memory for the local review page.
    localReviewCollector: review ? 'IN_MEMORY_ACCEPTED_OUTPUTS_ONLY' : null,
    rawOutputSaved: false,
    promptSaved: false,
    worksheetTextSaved: false,
  };
  function save() {
    report.budget = budget.state;
    report.costs = aggregateApiCosts([
      ...observedCosts,
      ...Array(Math.max(0, report.generationAttempts - observedCosts.length)).fill(null),
    ]);
    writeFileSync(resolve(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
  }
  const progress = row => {
    if (!quiet)
      process.stdout.write(
        JSON.stringify({
          id: row.id,
          status: row.status,
          generationAttempts: report.generationAttempts,
          reservedUsd: budget.state.reservedTotalUsd,
        }) + '\n',
      );
  };

  let expected = null,
    provider = null,
    guardFailure = null,
    lastStart = null;
  const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  // The only path to a paid request: the same URL, the counted and checked payload, unchanged
  // sources and a reservation first. The parsed answer stays in memory for structure checks.
  async function guardedGeneration(url, options) {
    let payload;
    try {
      if (
        String(url) !== GENERATE_URL ||
        options?.method !== 'POST' ||
        options.redirect !== 'error' ||
        !expected ||
        expected.sent
      )
        waFail('WA_UNEXPECTED_REQUEST');
      const headers = new Headers(options.headers);
      if (
        headers.get('authorization') !== 'Bearer ' + key ||
        headers.get('content-type') !== 'application/json'
      )
        waFail('WA_UNEXPECTED_REQUEST');
      payload = { ...JSON.parse(options.body), service_tier: 'default' };
      assertAssistPayload(expected.stage, payload, expected.guard);
      if (canonical(payload) !== expected.canonical) waFail('WA_COUNTED_PAYLOAD_CHANGED');
      assertSourcesUnchanged(sourceHashes, root);
      expected.reservation = budget.reserve(expected.stage, expected.inputTokens);
      expected.row.reservation = expected.reservation;
    } catch (error) {
      guardFailure ??= safeWaCode(error, 'WA_UNEXPECTED_REQUEST');
      throw error;
    }
    expected.sent = true;
    report.generationAttempts++;
    save();
    const response = await fetchImpl(GENERATE_URL, { ...options, body: JSON.stringify(payload) });
    const json = await response
      .clone()
      .json()
      .catch(() => null);
    const rawCode = json?.error?.code ?? json?.error?.type;
    provider = {
      ok: response.ok,
      httpStatus: response.status,
      errorCode: response.ok
        ? null
        : PROVIDER_ERROR_CODES.has(rawCode)
          ? rawCode
          : 'unclassified_provider_error',
      // Parsed body for the structure check only; cleared right after and never saved.
      json,
      model: typeof json?.model === 'string' && MODEL_PATTERN.test(json.model) ? json.model : null,
      serviceTier: ['default', 'auto', 'priority', 'flex', 'scale'].includes(json?.service_tier)
        ? json.service_tier
        : null,
      incompleteReason: ['max_output_tokens', 'content_filter'].includes(
        json?.incomplete_details?.reason,
      )
        ? json.incomplete_details.reason
        : null,
      unexpectedItems: Array.isArray(json?.output)
        ? json.output.filter(item => !['message', 'reasoning'].includes(item?.type)).length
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
    const body = Object.fromEntries(
      ['model', 'instructions', 'input', 'text', 'reasoning']
        .filter(name => payload[name] !== undefined)
        .map(name => [name, payload[name]]),
    );
    report.freeTokenCountRequests++;
    save();
    const started = performance.now();
    const response = await fetchImpl(COUNT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    const json = await response.json().catch(() => null);
    const rawCode = json?.error?.code ?? json?.error?.type;
    return {
      httpStatus: response.status,
      errorCode: PROVIDER_ERROR_CODES.has(rawCode)
        ? rawCode
        : response.ok
          ? null
          : 'unclassified_provider_error',
      durationMs: Math.round(performance.now() - started),
      inputTokens: count(json?.input_tokens),
    };
  }
  // The request the server builder makes for this input, computed without sending it.
  async function computeRequest(input) {
    let payload = null;
    await createAssistGenerationProvider({
      env: providerEnv(key),
      fetchImpl: async (_url, request) => {
        payload = { ...JSON.parse(request.body), service_tier: 'default' };
        waFail('WA_CAPTURE_ONLY');
      },
    })
      .generateAssist(structuredClone(input))
      .catch(() => {});
    if (!payload) waFail('WA_PAYLOAD_CAPTURE_FAILED');
    return payload;
  }
  // Model, tier and spend checks that hold whether or not the server accepted the answer.
  function settle(row, observation) {
    if (!expected?.sent) return;
    if (observation?.apiAttemptCount > 0) observedCosts.push(observation.cost ?? null);
    if (!provider) return;
    if (!provider.ok) {
      row.provider = { httpStatus: provider.httpStatus, errorCode: provider.errorCode };
      return;
    }
    row.provider = {
      httpStatus: provider.httpStatus,
      model: provider.model,
      serviceTier: provider.serviceTier,
      incompleteReason: provider.incompleteReason,
      usage: provider.usage,
    };
    if (!provider.model || provider.serviceTier !== 'default')
      waFail('WA_MODEL_OR_TIER_UNCONFIRMED');
    if (provider.unexpectedItems !== 0) waFail('WA_UNEXPECTED_PROVIDER_ITEM');
    const { inputTokens, outputTokens } = provider.usage;
    if (inputTokens === null || outputTokens === null) waFail('WA_USAGE_UNCONFIRMED');
    if (inputTokens > LIMITS.inputCap[expected.stage]) waFail('WA_INPUT_ABOVE_CAP');
    if (outputTokens > LIMITS.outputCap[expected.stage]) waFail('WA_OUTPUT_ABOVE_CAP');
    row.inputTokensAboveCount = Math.max(0, inputTokens - expected.inputTokens);
    row.actualBoundUsd = actualAssistBoundUsd(inputTokens, outputTokens);
    if (row.actualBoundUsd > expected.reservation.reservedUsd)
      waFail('WA_COST_EXCEEDS_RESERVATION');
    if (observation?.cost?.totalUsd != null && observation.cost.totalUsd > row.actualBoundUsd)
      waFail('WA_COST_EXCEEDS_RESERVATION');
  }
  async function generate(job, input, options) {
    const { row } = job;
    try {
      const payload = await computeRequest(input);
      const guard = guardContext(job, input);
      assertAssistPayload(job.stage, payload, guard);
      const text = canonical(payload);
      row.requestSha256 = sha256(text);
      row.payloadBytes = Buffer.byteLength(text, 'utf8');
      // Tone and outline requests depend only on the fixed worksheets: they must be the very
      // requests of the offline plan made before the lock.
      row.offlinePlanHashMatches = job.stage === 'body' ? null : true;
      if (job.stage !== 'body' && row.requestSha256 !== offlineHashes.get(row.id))
        waFail('WA_REQUEST_DIFFERS_FROM_OFFLINE_PLAN');
      assertSourcesUnchanged(sourceHashes, root);
      row.tokenCount = await countTokens(payload);
      if (row.tokenCount.httpStatus !== 200) waFail('WA_TOKEN_COUNT_HTTP_ERROR');
      if (
        row.tokenCount.inputTokens === null ||
        row.tokenCount.inputTokens > LIMITS.inputCap[job.stage]
      )
        waFail('WA_TOKEN_COUNT_INVALID_OR_LIMIT');
      expected = {
        row,
        stage: job.stage,
        guard,
        canonical: text,
        inputTokens: row.tokenCount.inputTokens,
        reservation: null,
        sent: false,
      };
      provider = null;
    } catch (error) {
      guardFailure ??= safeWaCode(error, 'WA_UNEXPECTED_REQUEST');
      save();
      throw error;
    }
    let value = null,
      failure = null;
    try {
      value = await createAssistGenerationProvider({
        env: providerEnv(key),
        fetchImpl: guardedGeneration,
      }).generateAssist(input, options);
    } catch (error) {
      failure = error;
    }
    try {
      settle(row, (value ?? failure)?.observation ?? null);
    } catch (error) {
      guardFailure ??= safeWaCode(error, 'WA_SETTLE_FAILED');
    }
    if (failure && provider?.ok)
      row.responseStructure = responseStructure(provider.json, job.stage);
    if (provider) provider.json = null;
    expected = null;
    if (!failure) report.structurallyAcceptedAnswers++;
    save();
    if (guardFailure) waFail(guardFailure);
    if (failure) throw failure;
    return value;
  }

  save();
  try {
    await executePlan({
      generate,
      now,
      pace:
        pace ??
        (async () => {
          if (lastStart !== null) await sleep(Math.max(0, spacingMs - (now() - lastStart)));
          lastStart = now();
        }),
      rows,
      progress,
      collect: review,
      failure: row => {
        if (guardFailure) waFail(guardFailure);
        if (row.appErrorCode === 'INVALID_AI_OUTPUT') {
          row.status = 'SERVER_REJECTED_OUTPUT';
          return;
        }
        if (row.appErrorCode === 'AI_TIMEOUT') {
          report.timeouts++;
          row.status = 'STOPPED_TIMEOUT';
          if (report.timeouts >= MAX_TIMEOUTS) waFail('WA_REPEATED_TIMEOUTS');
          return;
        }
        waFail('WA_APP_OR_PROVIDER_ERROR');
      },
    });
    report.status = 'AUTOMATED_RUN_COMPLETED_HUMAN_REVIEW_REQUIRED';
  } catch (error) {
    report.status = 'STOPPED';
    report.stopReason = safeWaCode(error, 'WA_NETWORK_OR_INTERNAL_ERROR');
    for (const row of rows.values()) if (row.status === 'RUNNING') row.status = 'STOPPED';
  } finally {
    provider = null;
    expected = null;
    const calls = [...rows.values()],
      tones = calls.filter(row => row.stage === 'tone' && row.server);
    report.result = {
      plannedCalls: LIMITS.maxCalls,
      toneOperationsAccepted: tones.reduce((total, row) => total + row.server.accepted, 0),
      toneOperationsHeld: tones.reduce((total, row) => total + row.server.held, 0),
      outlinesComplete: calls.filter(row => row.server?.outlineComplete === true).length,
      bodiesAccepted: calls.filter(row => row.stage === 'body' && row.server?.accepted === true)
        .length,
      preservationAllTrue: calls
        .filter(row => row.preservation)
        .every(row => PRESERVATION_FLAGS.every(flag => row.preservation[flag] === true)),
      teacherReview: 'HUMAN_REVIEW_REQUIRED',
    };
    report.finishedAt = new Date().toISOString();
    report.sourceUnchanged = changedSources(sourceHashes, root).length === 0;
    save();
  }
  return {
    status: report.status,
    stopReason: report.stopReason ?? null,
    generationAttempts: report.generationAttempts,
    structurallyAcceptedAnswers: report.structurallyAcceptedAnswers,
    freeTokenCountRequests: report.freeTokenCountRequests,
    reservedUsd: report.budget.reservedTotalUsd,
    costs: report.costs,
    result: report.result,
    output: out,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = parseArguments(process.argv.slice(2));
    const result =
      mode === 'preflight' ? await preflightWorksheetAssist() : await runWorksheetAssistLive();
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (['STOPPED', 'NOT_EXECUTED'].includes(result.status)) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(
      JSON.stringify({ status: 'NOT_EXECUTED', code: safeWaCode(error, 'WA_SAFELY_STOPPED') }) +
        '\n',
    );
    process.exitCode = 2;
  }
}
