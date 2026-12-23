/**
 * Human review of live model sentences for the stage 9 worksheet "AI 도움 단계" levels 2 and 6,
 * for the two fixed synthetic worksheets of scripts/verify-worksheet-assist-live.mjs.
 *
 *   node --env-file-if-exists=.env.server.local scripts/human-review-worksheet.mjs --preflight
 *   node --env-file-if-exists=.env.server.local scripts/human-review-worksheet.mjs --rehearse
 *   node --env-file-if-exists=.env.server.local scripts/human-review-worksheet.mjs --confirm-live
 *
 * --preflight     offline: the worksheet live tool's preflight (network trapped) and the review
 *                 page once with placeholder items. Creates nothing on disk.
 * --rehearse      the review page with fixed placeholder sentences (no network, nothing saved).
 * --confirm-live  one approved run with the worksheet live tool's plan and limits: level 2 tone
 *                 and level 6 outline, then body, for two worksheets, at most 6 calls and
 *                 USD 0.03, no automatic retry. test-results/human-review-worksheet/
 *                 GENERATION_LOCK.json is written first (after the offline preflight passed)
 *                 and never removed. The worksheet tool's own lock goes inside this run's
 *                 review folder, so the earlier run's test-results/worksheet-assist-live lock
 *                 neither blocks this run nor is touched. Only outputs the server accepted stay
 *                 in memory and are shown on the local review page; only the reviewer's rating
 *                 codes are saved.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_OUTPUT,
  REPO_ROOT,
  preflightWorksheetAssist,
  runWorksheetAssistLive,
} from './verify-worksheet-assist-live.mjs';
import { WORKSHEET_ASSIST_LIMITS as LIMITS } from './lib/worksheet-assist-live.mjs';
import { WORKSHEET_ASSIST_SCENARIOS } from '../tests/fixtures/worksheet-assist-live-scenarios.mjs';
import {
  createReviewCollector,
  publicItems,
  renderReviewPage,
  startReviewServer,
  summarizeRatings,
  worksheetBodyItem,
  worksheetOutlineItem,
  worksheetToneItem,
} from './lib/human-review.mjs';

const toneTargets = WORKSHEET_ASSIST_SCENARIOS.reduce(
  (total, scenario) => total + scenario.level2().targetItemIds.length,
  0,
);
export const REVIEW_WORKSHEET_PLAN = Object.freeze({
  toneCalls: LIMITS.toneCalls,
  outlineCalls: LIMITS.outlineCalls,
  bodyCalls: LIMITS.bodyCalls,
  maxCalls: LIMITS.maxCalls,
  maxUsd: LIMITS.maxUsd,
  automaticRetries: 0,
  // At most: every tone operation, one outline and one body per worksheet.
  maxItems: toneTargets + LIMITS.outlineCalls + LIMITS.bodyCalls,
});
export const DEFAULT_BASE = resolve(REPO_ROOT, 'test-results/human-review-worksheet');
// The earlier stand-alone run's lock: read for the report only, never written or removed.
export const EARLIER_RUN_LOCK = resolve(DEFAULT_OUTPUT, 'GENERATION_LOCK.json');
const REVIEWER = 'R1';

function fail(code) {
  throw Object.assign(Error(code), { code });
}
const safeCode = (error, fallback) =>
  typeof error?.code === 'string' && /^(?:HR|WA)_[A-Z_]{1,70}$/.test(error.code)
    ? error.code
    : fallback;
const stamp = () =>
  new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
const printLine = line => process.stdout.write(line + '\n');

// Fixed placeholder sentences for the preflight and the rehearsal page. Never a model answer.
const PRACTICE = '연습용 예시 문장입니다.';
const PLACEHOLDER_ASSET = Object.freeze({ id: 'placeholder', sha256: '0'.repeat(64) });
export function placeholderItems() {
  const collector = createReviewCollector();
  for (const scenario of WORKSHEET_ASSIST_SCENARIOS) {
    const base = scenario.base(PLACEHOLDER_ASSET);
    const level2 = scenario.level2();
    for (const itemId of level2.targetItemIds)
      collector.add(
        worksheetToneItem({ scenario, base, itemId, options: level2.options, answer: PRACTICE }),
      );
    const outline = {
      title: '연습용 예시 제목',
      situation: PRACTICE,
      activities: [{ id: 'A1', title: '연습용 활동' }],
      mapping: base.items.map((entry, index) => ({
        itemId: entry.id,
        activity: 'A1',
        position: index + 1,
        task: PRACTICE,
        output: PRACTICE,
        points: entry.points,
      })),
      closing: PRACTICE,
      practice: null,
    };
    collector.add(worksheetOutlineItem({ scenario, base, outline }));
    collector.add(
      worksheetBodyItem({
        scenario,
        base,
        outline,
        body: {
          intro: PRACTICE,
          activities: [
            {
              id: 'A1',
              title: '연습용 활동',
              text: PRACTICE,
              steps: base.items.map(entry => ({ itemId: entry.id, text: PRACTICE })),
            },
          ],
          closing: PRACTICE,
          practice: null,
        },
      }),
    );
  }
  return collector.items;
}

/**
 * Collects, in memory, only what the server accepted from a model call: tone operations left
 * pending, a complete proposed outline, and a pending body. Held, refused or incomplete
 * results are counted and never shown. Nothing here is written anywhere.
 */
export function acceptedOutputCollector(collector, counts) {
  const count = (bucket, stage) => (counts[bucket][stage] += 1);
  return ({ stage, scenario, base, config, sheet }) => {
    const work = sheet?.assistWork;
    if (!work || !Array.isArray(work.operations)) fail('HR_WORKSHEET_SHAPE');
    if (stage === 'tone') {
      for (const op of work.operations.filter(entry => entry.kind === 'tone')) {
        if (
          op.status === 'pending' &&
          op.origin === 'ai' &&
          typeof op.result?.text === 'string' &&
          op.result.text.trim()
        ) {
          collector.add(
            worksheetToneItem({
              scenario,
              base,
              itemId: op.itemIds?.[0],
              options: config?.options,
              answer: op.result.text,
            }),
          );
          count('shown', 'tone');
        } else count('notShown', 'tone');
      }
      return;
    }
    const op = work.operations.find(entry => entry.kind === 'redesign');
    if (stage === 'outline') {
      if (
        op?.status === 'outline-proposed' &&
        work.outlineStatus === 'proposed' &&
        work.outline?.complete === true &&
        work.outline.origin === 'ai'
      ) {
        collector.add(worksheetOutlineItem({ scenario, base, outline: work.outline.value }));
        count('shown', 'outline');
      } else count('notShown', 'outline');
      return;
    }
    if (stage !== 'body') fail('HR_WORKSHEET_SHAPE');
    if (op?.status === 'pending' && op.origin === 'ai' && op.result?.body) {
      collector.add(
        worksheetBodyItem({ scenario, base, outline: op.result.outline, body: op.result.body }),
      );
      count('shown', 'body');
    } else count('notShown', 'body');
  };
}
const emptyCounts = () => ({
  shown: { tone: 0, outline: 0, body: 0 },
  notShown: { tone: 0, outline: 0, body: 0 },
});

// The worksheet tool's preflight with a lock location that is never created: the review
// run's own lock (DEFAULT_BASE) is the one that decides whether this run may start.
const unusedOutput = base => resolve(base, 'preflight-unused');

export async function preflightReview({ env = process.env, base = DEFAULT_BASE } = {}) {
  const original = globalThis.fetch;
  let networkRequests = 0;
  globalThis.fetch = async () => {
    networkRequests++;
    fail('HR_NETWORK_FORBIDDEN_OFFLINE');
  };
  let worksheet;
  try {
    worksheet = await preflightWorksheetAssist({ env, outputBase: unusedOutput(base) });
  } finally {
    globalThis.fetch = original;
  }
  const items = placeholderItems();
  const page = renderReviewPage(items, { nonce: 'preflight', rehearsal: true });
  const previousRunLockPresent = existsSync(resolve(base, 'GENERATION_LOCK.json'));
  const passed =
    worksheet.status === 'PREFLIGHT_OFFLINE_PASSED' &&
    worksheet.networkRequests === 0 &&
    networkRequests === 0 &&
    items.length === REVIEW_WORKSHEET_PLAN.maxItems &&
    page.includes('연습용 화면') &&
    page.includes('학습지 AI 문장 사람 검토') &&
    !/<script(?![^>]*nonce="preflight")/.test(page) &&
    !/<textarea|type="text"/.test(page);
  return {
    status: passed ? 'PREFLIGHT_OFFLINE_PASSED' : 'PREFLIGHT_FAILED',
    readyForLive: passed && worksheet.readyForLive === true && !previousRunLockPresent,
    plan: REVIEW_WORKSHEET_PLAN,
    worksheetPreflight: worksheet.status,
    checks: { ...worksheet.checks, reviewLockAbsent: !previousRunLockPresent },
    worstCaseAtInputCapUsd: worksheet.worstCaseAtInputCapUsd ?? null,
    worstCaseAtListedPricesUsd: worksheet.worstCaseAtListedPricesUsd ?? null,
    ruleRehearsal: worksheet.ruleRehearsal
      ? { checked: worksheet.ruleRehearsal.checked ?? null }
      : null,
    placeholderItems: items.length,
    reviewPageBytes: Buffer.byteLength(page),
    previousRunLockPresent,
    // Informational: the earlier stand-alone run's lock does not block this tool.
    earlierWorksheetRunLockPresent: existsSync(EARLIER_RUN_LOCK),
    networkRequests: networkRequests + (worksheet.networkRequests ?? 0),
  };
}

export async function rehearseReview({
  idleMs = 30 * 60 * 1000,
  serve = startReviewServer,
  print = printLine,
} = {}) {
  const server = await serve({ items: placeholderItems(), rehearsal: true, idleMs });
  print(JSON.stringify({ status: 'REHEARSAL_READY', reviewUrl: server.url, saved: false }));
  const { reason } = await server.finished;
  return { status: 'REHEARSAL_ENDED', reason, saved: false };
}

const brief = (run, out) =>
  run
    ? {
        status: run.status,
        stopReason: run.stopReason ?? run.code ?? null,
        generationAttempts: run.generationAttempts ?? 0,
        structurallyAcceptedAnswers: run.structurallyAcceptedAnswers ?? 0,
        freeTokenCountRequests: run.freeTokenCountRequests ?? 0,
        reservedUsd: run.reservedUsd ?? null,
        reportedTokenUsd: run.costs?.totalUsd ?? null,
        serverResult: run.result
          ? {
              toneOperationsAccepted: run.result.toneOperationsAccepted ?? null,
              toneOperationsHeld: run.result.toneOperationsHeld ?? null,
              outlinesComplete: run.result.outlinesComplete ?? null,
              bodiesAccepted: run.result.bodiesAccepted ?? null,
              preservationAllTrue: run.result.preservationAllTrue ?? null,
            }
          : null,
        output: run.output ? relative(out, run.output).replaceAll('\\', '/') : null,
      }
    : null;

export async function runReviewLive({
  env = process.env,
  base = DEFAULT_BASE,
  fetchImpl,
  root,
  now,
  pace,
  spacingMs,
  quiet = false,
  serve = startReviewServer,
  print = printLine,
} = {}) {
  mkdirSync(base, { recursive: true });
  const lockPath = resolve(base, 'GENERATION_LOCK.json');
  if (existsSync(lockPath)) fail('HR_PREVIOUS_RUN_LOCK_PRESENT');
  // Offline first: a preflight or configuration problem must not use up the one-run lock.
  const preflight = await preflightWorksheetAssist({ env, outputBase: unusedOutput(base) });
  if (preflight.status !== 'PREFLIGHT_OFFLINE_PASSED' || preflight.readyForLive !== true)
    fail('HR_WORKSHEET_PREFLIGHT_FAILED');
  const startedAt = new Date().toISOString();
  try {
    writeFileSync(
      lockPath,
      JSON.stringify({
        createdAt: startedAt,
        reviewer: REVIEWER,
        scope: 'worksheet-assist-levels-2-6',
        maxCalls: REVIEW_WORKSHEET_PLAN.maxCalls,
        maxUsd: REVIEW_WORKSHEET_PLAN.maxUsd,
        restartAllowed: false,
      }),
      { flag: 'wx' },
    );
  } catch (error) {
    if (error?.code === 'EEXIST') fail('HR_PREVIOUS_RUN_LOCK_PRESENT');
    throw error;
  }
  const out = resolve(base, 'review-' + stamp());
  mkdirSync(out);
  const collector = createReviewCollector();
  const counts = emptyCounts();
  let run = null,
    stopCode = null;
  try {
    run = await runWorksheetAssistLive({
      env,
      outputBase: resolve(out, 'worksheet'),
      fetchImpl,
      root,
      now,
      pace,
      spacingMs,
      quiet,
      review: acceptedOutputCollector(collector, counts),
    });
  } catch (error) {
    stopCode = safeCode(error, 'HR_LIVE_RUN_STOPPED');
  }
  // Codes and counts only: no model sentence, prompt or worksheet text is written.
  const write = (status, reason, ratings) =>
    writeFileSync(
      resolve(out, 'ratings.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          status,
          reason,
          reviewer: REVIEWER,
          startedAt,
          savedAt: new Date().toISOString(),
          scope: 'worksheet-assist-levels-2-6',
          plan: REVIEW_WORKSHEET_PLAN,
          liveRun: brief(run, out),
          liveStopCode: stopCode,
          shownToReviewer: counts.shown,
          notShownHeldOrIncomplete: counts.notShown,
          items: publicItems(collector.items),
          ratings,
          summary: summarizeRatings(collector.items, ratings),
          rawAnswersSaved: false,
          freeTextSaved: false,
        },
        null,
        2,
      ) + '\n',
    );
  write('WAITING_FOR_REVIEW', null, {});
  if (!collector.items.length)
    return {
      status: 'NO_ITEMS_TO_REVIEW',
      liveStopCode: stopCode,
      liveRun: brief(run, out),
      notShownHeldOrIncomplete: counts.notShown,
      output: relative(process.cwd(), out).replaceAll('\\', '/'),
    };
  const server = await serve({
    items: collector.items,
    onSave: ratings => write('IN_PROGRESS', null, ratings),
  });
  const stop = () => server.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  print(
    JSON.stringify({
      status: 'REVIEW_READY',
      reviewUrl: server.url,
      items: collector.items.length,
      liveStopCode: stopCode,
      liveRun: brief(run, out),
      notShownHeldOrIncomplete: counts.notShown,
    }),
  );
  const { reason, ratings } = await server.finished;
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  const summary = summarizeRatings(collector.items, ratings);
  write(summary.complete ? 'REVIEW_COMPLETED' : 'REVIEW_ENDED_INCOMPLETE', reason, ratings);
  // The sentences leave memory with the collector when this process ends.
  collector.items.length = 0;
  return {
    status: summary.complete ? 'REVIEW_COMPLETED' : 'REVIEW_ENDED_INCOMPLETE',
    reason,
    verdict: summary.verdict,
    problems: summary.problems.length,
    candidates: summary.candidates.length,
    output: relative(process.cwd(), out).replaceAll('\\', '/'),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const result =
      args.length === 1 && args[0] === '--preflight'
        ? await preflightReview()
        : args.length === 1 && args[0] === '--rehearse'
          ? await rehearseReview()
          : args.length === 1 && args[0] === '--confirm-live'
            ? await runReviewLive()
            : fail('HR_EXPLICIT_MODE_REQUIRED');
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (['PREFLIGHT_FAILED', 'NO_ITEMS_TO_REVIEW'].includes(result.status)) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(
      JSON.stringify({ status: 'NOT_EXECUTED', code: safeCode(error, 'HR_SAFELY_STOPPED') }) + '\n',
    );
    process.exitCode = 2;
  }
}
