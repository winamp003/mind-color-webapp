/**
 * Human review of live model answers (stages 5 and 6) for the fixed synthetic scenarios.
 *
 *   node --env-file-if-exists=.env.server.local scripts/human-review-live.mjs --preflight
 *   node --env-file-if-exists=.env.server.local scripts/human-review-live.mjs --rehearse
 *   node --env-file-if-exists=.env.server.local scripts/human-review-live.mjs --confirm-live
 *   node --env-file-if-exists=.env.server.local scripts/human-review-live.mjs --confirm-live --chat-only
 *   node --env-file-if-exists=.env.server.local scripts/human-review-live.mjs --confirm-live --research-chat-only
 *
 * --preflight     offline: both live tools' preflights and the review page with placeholders.
 * --rehearse      the review page with fixed placeholder sentences (no network, nothing saved).
 * --confirm-live  one approved run: stage 5 (24 chat + 4 photo) and stage 6 (6 research-informed
 *                 chat + 10 summaries, locally issued references), at most 44 calls and
 *                 USD 0.18. The accepted answers stay in memory and are shown only on the local
 *                 review page; only the reviewer's rating codes are saved.
 * --chat-only     with --confirm-live: the chat questions only (stage 5: 24 chat, stage 6: 6
 *                 research-informed chat), no photo and no summary; at most 30 calls and USD 0.12.
 * --research-chat-only  with --confirm-live: the 6 stage 6 research-informed chat questions only
 *                 (no stage 5, no photo, no summary); at most 6 calls and USD 0.03.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preflightExpression, runExpressionLive } from './verify-expression-live.mjs';
import { preflightReflection, runReflectionLive } from './verify-reflection-live.mjs';
import {
  EXPRESSION_CHAT_ONLY_LIMITS,
  EXPRESSION_LIMITS,
  worstExpressionCallUsd,
} from './lib/expression-live-budget.mjs';
import {
  REVIEW_CHAT_LIMITS,
  REVIEW_LIMITS,
  worstReflectionRunUsd,
} from './lib/reflection-live-budget.mjs';
import {
  EXPRESSION_CHAT_SCENARIOS,
  EXPRESSION_PHOTO_CASES,
} from '../tests/fixtures/expression-live-scenarios.js';
import {
  REFLECTION_CHAT_SCENARIOS,
  REFLECTION_SUMMARY_SCENARIOS,
} from '../tests/fixtures/reflection-live-scenarios.js';
import { RESEARCH_SOURCES } from '../server/research-sources.mjs';
import {
  createReviewCollector,
  expressionChatItem,
  photoItem,
  publicItems,
  renderReviewPage,
  researchChatItem,
  startReviewServer,
  summarizeRatings,
  summaryItem,
} from './lib/human-review.mjs';

export const REVIEW_PLAN = Object.freeze({
  expressionCalls: EXPRESSION_LIMITS.maxCalls,
  reflectionCalls: REVIEW_LIMITS.maxCalls,
  maxCalls: EXPRESSION_LIMITS.maxCalls + REVIEW_LIMITS.maxCalls,
  maxUsd: Math.round((EXPRESSION_LIMITS.maxUsd + REVIEW_LIMITS.maxUsd) * 100) / 100,
  items:
    EXPRESSION_CHAT_SCENARIOS.reduce((total, item) => total + item.turns.length, 0) +
    EXPRESSION_PHOTO_CASES.length +
    REFLECTION_CHAT_SCENARIOS.reduce((total, item) => total + item.turns.length, 0) +
    REFLECTION_SUMMARY_SCENARIOS.length,
});
const turnCount = scenarios => scenarios.reduce((total, item) => total + item.turns.length, 0);
// The chat questions only, for a re-review after a chat guidance change (2026-12-19: empathy).
export const REVIEW_CHAT_PLAN = Object.freeze({
  expressionCalls: EXPRESSION_CHAT_ONLY_LIMITS.maxCalls,
  reflectionCalls: REVIEW_CHAT_LIMITS.maxCalls,
  maxCalls: EXPRESSION_CHAT_ONLY_LIMITS.maxCalls + REVIEW_CHAT_LIMITS.maxCalls,
  maxUsd: Math.round((EXPRESSION_CHAT_ONLY_LIMITS.maxUsd + REVIEW_CHAT_LIMITS.maxUsd) * 100) / 100,
  items: turnCount(EXPRESSION_CHAT_SCENARIOS) + turnCount(REFLECTION_CHAT_SCENARIOS),
});
// The stage 6 research-informed chat questions only (2026-12-19: the chat-only run stopped in stage 6
// on a verification-tool error before any of them was generated).
export const REVIEW_RESEARCH_CHAT_PLAN = Object.freeze({
  expressionCalls: 0,
  reflectionCalls: REVIEW_CHAT_LIMITS.maxCalls,
  maxCalls: REVIEW_CHAT_LIMITS.maxCalls,
  maxUsd: REVIEW_CHAT_LIMITS.maxUsd,
  items: turnCount(REFLECTION_CHAT_SCENARIOS),
});
const BASE = 'test-results/human-review';
const REVIEWER = 'R1';

function fail(code) {
  throw Object.assign(Error(code), { code });
}
const safeCode = (error, fallback) =>
  typeof error?.code === 'string' && /^(?:HR|S5|S6)_[A-Z_]{1,70}$/.test(error.code)
    ? error.code
    : fallback;
const stamp = () =>
  new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');

// Fixed placeholder sentences for the preflight and the rehearsal page. Never a model answer.
const PRACTICE_QUESTION = '연습용 예시 질문입니다. 지금 떠오르는 장면은 무엇인가요?';
export function placeholderItems() {
  const collector = createReviewCollector();
  for (const scenario of EXPRESSION_CHAT_SCENARIOS) {
    const history = [];
    for (const [turnIndex, message] of scenario.turns.entries()) {
      collector.add(
        expressionChatItem({ scenario, turnIndex, history, message, answer: PRACTICE_QUESTION }),
      );
      history.push(
        { role: 'user', content: message },
        { role: 'assistant', content: PRACTICE_QUESTION },
      );
    }
  }
  for (const photoCase of EXPRESSION_PHOTO_CASES)
    collector.add(photoItem({ photoCase, image: '', answer: '연습용 예시 설명입니다.' }));
  for (const scenario of REFLECTION_CHAT_SCENARIOS) {
    const history = [];
    const claim = RESEARCH_SOURCES.find(item => item.paper.topic === scenario.topic)?.paper.claim;
    for (const [turnIndex, message] of scenario.turns.entries()) {
      collector.add(
        researchChatItem({
          scenario,
          turnIndex,
          history,
          message,
          answer: PRACTICE_QUESTION,
          claim,
        }),
      );
      history.push(
        { role: 'user', content: message },
        { role: 'assistant', content: PRACTICE_QUESTION },
      );
    }
  }
  for (const scenario of REFLECTION_SUMMARY_SCENARIOS)
    collector.add(
      summaryItem({
        scenario,
        summary: {
          mainEmotions: [],
          otherEmotions: [],
          situation: '',
          wish: '',
          summary: '연습용 예시 정리입니다.',
        },
        missing: ['mainEmotions', 'otherEmotions', 'situation', 'wish'],
      }),
    );
  return collector.items;
}

export async function preflightReview() {
  const expression = await preflightExpression();
  const reflection = await preflightReflection();
  const items = placeholderItems();
  const page = renderReviewPage(items, { nonce: 'preflight', rehearsal: true });
  const passed =
    expression.status === 'PREFLIGHT_OFFLINE_PASSED' &&
    reflection.status === 'PREFLIGHT_OFFLINE_PASSED' &&
    items.length === REVIEW_PLAN.items &&
    page.includes('연습용 화면') &&
    !/<script(?![^>]*nonce="preflight")/.test(page);
  return {
    status: passed ? 'PREFLIGHT_OFFLINE_PASSED' : 'PREFLIGHT_FAILED',
    plan: REVIEW_PLAN,
    chatOnlyPlan: REVIEW_CHAT_PLAN,
    researchChatOnlyPlan: REVIEW_RESEARCH_CHAT_PLAN,
    worstCaseAtInputCapUsd: {
      expression: expression.worstCaseAtInputCapUsd ?? null,
      reflection: worstReflectionRunUsd(REVIEW_LIMITS),
    },
    chatOnlyWorstCaseAtInputCapUsd: {
      expression:
        worstExpressionCallUsd('chat', EXPRESSION_LIMITS.inputCap) *
        EXPRESSION_CHAT_ONLY_LIMITS.chatCalls,
      reflection: worstReflectionRunUsd(REVIEW_CHAT_LIMITS),
    },
    researchChatOnlyWorstCaseAtInputCapUsd: worstReflectionRunUsd(REVIEW_CHAT_LIMITS),
    expressionPreflight: expression.status,
    reflectionPreflight: reflection.status,
    plannedReviewItems: items.length,
    reviewPageBytes: Buffer.byteLength(page),
    previousRunLockPresent: existsSync(resolve(BASE, 'GENERATION_LOCK.json')),
    networkRequests: 0,
  };
}

export async function rehearseReview({ idleMs = 30 * 60 * 1000 } = {}) {
  const server = await startReviewServer({ items: placeholderItems(), rehearsal: true, idleMs });
  process.stdout.write(
    JSON.stringify({ status: 'REHEARSAL_READY', reviewUrl: server.url, saved: false }) + '\n',
  );
  const { reason } = await server.finished;
  return { status: 'REHEARSAL_ENDED', reason, saved: false };
}

const brief = run =>
  run
    ? {
        status: run.status,
        stopReason: run.stopReason ?? run.code ?? null,
        generationAttempts: run.generationAttempts ?? 0,
        successfulGenerations: run.successfulGenerations ?? 0,
        reservedUsd: run.reservedUsd ?? null,
        reportedTokenUsd: run.costs?.totalUsd ?? null,
        output: run.output ? relative(process.cwd(), run.output).replaceAll('\\', '/') : null,
      }
    : null;

export async function runReviewLive({ chatOnly = false, researchChatOnly = false } = {}) {
  if (chatOnly && researchChatOnly) fail('HR_EXPLICIT_MODE_REQUIRED');
  const plan = researchChatOnly
    ? REVIEW_RESEARCH_CHAT_PLAN
    : chatOnly
      ? REVIEW_CHAT_PLAN
      : REVIEW_PLAN;
  const scope = researchChatOnly ? 'research-chat-questions' : chatOnly ? 'chat-questions' : 'all';
  const base = resolve(BASE);
  mkdirSync(base, { recursive: true });
  const lockPath = resolve(base, 'GENERATION_LOCK.json');
  if (existsSync(lockPath)) fail('HR_PREVIOUS_RUN_LOCK_PRESENT');
  // Offline work first: a preflight problem must not use up the one-run lock.
  if (!researchChatOnly) {
    const expression = await preflightExpression();
    if (expression.status !== 'PREFLIGHT_OFFLINE_PASSED' || expression.apiKeyPresent !== true)
      fail('HR_EXPRESSION_PREFLIGHT_FAILED');
  }
  const reflection = await preflightReflection();
  if (
    reflection.status !== 'PREFLIGHT_OFFLINE_PASSED' ||
    reflection.checks?.keyPresent !== true ||
    reflection.checks?.modelMatches !== true
  )
    fail('HR_REFLECTION_PREFLIGHT_FAILED');
  const startedAt = new Date().toISOString();
  try {
    writeFileSync(
      lockPath,
      JSON.stringify({
        createdAt: startedAt,
        reviewer: REVIEWER,
        scope,
        maxCalls: plan.maxCalls,
        maxUsd: plan.maxUsd,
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
  const runs = { expression: null, reflection: null };
  let stopCode = null;
  try {
    // A research-chat-only run sends nothing from stage 5.
    if (!researchChatOnly)
      runs.expression = await runExpressionLive({
        review: collector,
        outputBase: resolve(out, 'expression'),
        chatOnly,
      });
    runs.reflection = await runReflectionLive({
      review: collector,
      outputBase: resolve(out, 'reflection'),
      chatOnly: chatOnly || researchChatOnly,
    });
  } catch (error) {
    stopCode = safeCode(error, 'HR_LIVE_RUN_STOPPED');
  }
  // Codes only: no answer, scenario text or note is written.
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
          scope,
          plan,
          liveRuns: { expression: brief(runs.expression), reflection: brief(runs.reflection) },
          liveStopCode: stopCode,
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
      liveRuns: { expression: brief(runs.expression), reflection: brief(runs.reflection) },
      output: relative(process.cwd(), out).replaceAll('\\', '/'),
    };
  const server = await startReviewServer({
    items: collector.items,
    onSave: ratings => write('IN_PROGRESS', null, ratings),
  });
  const stop = () => server.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.stdout.write(
    JSON.stringify({
      status: 'REVIEW_READY',
      reviewUrl: server.url,
      items: collector.items.length,
      liveStopCode: stopCode,
      liveRuns: { expression: brief(runs.expression), reflection: brief(runs.reflection) },
    }) + '\n',
  );
  const { reason, ratings } = await server.finished;
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  const summary = summarizeRatings(collector.items, ratings);
  write(summary.complete ? 'REVIEW_COMPLETED' : 'REVIEW_ENDED_INCOMPLETE', reason, ratings);
  // The answers leave memory with the collector when this process ends.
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
            : args.length === 2 && args[0] === '--confirm-live' && args[1] === '--chat-only'
              ? await runReviewLive({ chatOnly: true })
              : args.length === 2 &&
                  args[0] === '--confirm-live' &&
                  args[1] === '--research-chat-only'
                ? await runReviewLive({ researchChatOnly: true })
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
