// Human review tool for the stage 9 worksheet levels 2 and 6 (scripts/human-review-worksheet.mjs).
// Offline only: every model request is answered in this process by a fake network with the
// labelled server mock, in temporary folders. Nothing is sent anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  WORKSHEET_ASSIST_LIMITS as LIMITS,
  offlineAnswer,
  offlineEnvelope,
  requestData,
} from '../scripts/lib/worksheet-assist-live.mjs';
import { REPO_ROOT, SOURCE_PATHS } from '../scripts/verify-worksheet-assist-live.mjs';
import {
  DEFAULT_BASE,
  EARLIER_RUN_LOCK,
  REVIEW_WORKSHEET_PLAN,
  placeholderItems,
  preflightReview,
  rehearseReview,
  runReviewLive,
} from '../scripts/human-review-worksheet.mjs';
import { WORKSHEET_CRITERIA, renderReviewPage } from '../scripts/lib/human-review.mjs';
import {
  WA_CANARIES,
  WORKSHEET_ASSIST_SCENARIOS,
} from './fixtures/worksheet-assist-live-scenarios.mjs';

const COUNT_URL = 'https://api.openai.com/v1/responses/input_tokens',
  GENERATE_URL = 'https://api.openai.com/v1/responses';
const KEY = 'offline-test-key-CANARY-4471';
const ASSET = { id: 'asset', sha256: 'a'.repeat(64) };
const HELD_HINT = ' 힌트: 먼저 큰 값에서 작은 값을 빼면 돼요.';
const HANGUL = /[\uac00-\ud7a3]/;
const temp = () => mkdtempSync(join(tmpdir(), 'hr-worksheet-test-'));
const fixtureTexts = () =>
  WORKSHEET_ASSIST_SCENARIOS.flatMap(scenario => {
    const base = scenario.base(ASSET);
    return [
      base.title,
      base.fixed.learningObjectives,
      base.fixed.requiredTasks,
      ...base.items.flatMap(item => [
        item.prompt,
        ...item.blocks.map(block => block.text ?? block.rows.flat().join(' ')),
      ]),
    ];
  });
function sourceCopy() {
  const root = temp();
  for (const path of SOURCE_PATHS) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    copyFileSync(resolve(REPO_ROOT, path), join(root, path));
  }
  return root;
}
const strings = value =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : [];
/**
 * Fake network: the solar tone hint (held), the solar outline points (incomplete, so the
 * solar body is never sent), everything else the labelled server mock.
 */
function fakeNetwork() {
  const calls = { count: 0, generate: 0, other: 0, answers: [] };
  const fetchImpl = async (url, options) => {
    if (url === COUNT_URL) {
      calls.count++;
      return Response.json({ object: 'response.input_tokens', input_tokens: 1800 });
    }
    if (url === GENERATE_URL) {
      calls.generate++;
      const data = requestData(JSON.parse(options.body));
      let value = await offlineAnswer(data.stage, data);
      if (calls.generate === 1)
        value = {
          operations: value.operations.map((op, index) => ({
            ...op,
            text: index === 0 ? op.text + HELD_HINT : op.text,
          })),
        };
      if (calls.generate === 2)
        value = {
          ...value,
          outline: {
            ...value.outline,
            mapping: value.outline.mapping.map(row => ({ ...row, points: 5 })),
          },
        };
      calls.answers.push({ stage: data.stage, value });
      return Response.json(offlineEnvelope(value, { inputTokens: 1800, outputTokens: 400 }));
    }
    calls.other++;
    throw new Error('unexpected request');
  };
  return { fetchImpl, calls };
}
function reviewRun(options = {}) {
  let clock = Date.UTC(2026, 11, 22, 1, 0, 0);
  return runReviewLive({
    env: { OPENAI_API_KEY: KEY },
    now: () => clock,
    pace: async () => {
      clock += 61_000;
    },
    quiet: true,
    print: () => {},
    ...options,
  });
}
/** Replaces the global fetch for one block; any call is counted and refused. */
async function withoutNetwork(run) {
  const original = globalThis.fetch;
  const trap = { count: 0 };
  globalThis.fetch = async () => {
    trap.count++;
    throw new Error('network refused in this test');
  };
  try {
    return { value: await run(), trap };
  } finally {
    globalThis.fetch = original;
  }
}
const fileState = path =>
  existsSync(path)
    ? {
        exists: true,
        sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        mtimeMs: statSync(path).mtimeMs,
      }
    : { exists: false };

test('the plan is the worksheet live check: six calls, USD 0.03, no retry, eight items at most', () => {
  assert.equal(REVIEW_WORKSHEET_PLAN.maxCalls, 6);
  assert.equal(REVIEW_WORKSHEET_PLAN.maxCalls, LIMITS.maxCalls);
  assert.equal(REVIEW_WORKSHEET_PLAN.maxUsd, 0.03);
  assert.equal(REVIEW_WORKSHEET_PLAN.maxUsd, LIMITS.maxUsd);
  assert.equal(REVIEW_WORKSHEET_PLAN.automaticRetries, 0);
  assert.equal(
    REVIEW_WORKSHEET_PLAN.toneCalls +
      REVIEW_WORKSHEET_PLAN.outlineCalls +
      REVIEW_WORKSHEET_PLAN.bodyCalls,
    6,
  );
  // Two worksheets: two tone operations, one outline and one body each.
  assert.equal(REVIEW_WORKSHEET_PLAN.maxItems, 8);
  const items = placeholderItems();
  assert.equal(items.length, 8);
  assert.equal(new Set(items.map(item => item.id)).size, 8);
  assert.ok(items.every(item => item.part === 'worksheet'));
  assert.equal(DEFAULT_BASE, resolve(REPO_ROOT, 'test-results/human-review-worksheet'));
  assert.equal(
    EARLIER_RUN_LOCK,
    resolve(REPO_ROOT, 'test-results/worksheet-assist-live/GENERATION_LOCK.json'),
  );
});

test('preflight makes no network request, creates nothing and ignores the earlier run lock', async () => {
  const root = temp();
  const base = join(root, 'review');
  try {
    const { value, trap } = await withoutNetwork(() =>
      preflightReview({ env: { OPENAI_API_KEY: KEY }, base }),
    );
    assert.equal(trap.count, 0);
    assert.equal(value.status, 'PREFLIGHT_OFFLINE_PASSED');
    assert.equal(value.worksheetPreflight, 'PREFLIGHT_OFFLINE_PASSED');
    assert.equal(value.networkRequests, 0);
    assert.equal(value.placeholderItems, 8);
    assert.equal(value.previousRunLockPresent, false);
    // Ready whether or not the earlier stand-alone run left its lock in the repository.
    assert.equal(value.earlierWorksheetRunLockPresent, existsSync(EARLIER_RUN_LOCK));
    assert.equal(value.readyForLive, true);
    assert.equal(value.checks.lockAbsent, true);
    assert.equal(value.checks.reviewLockAbsent, true);
    assert.ok(value.worstCaseAtInputCapUsd < LIMITS.maxUsd);
    assert.equal(existsSync(base), false, 'the preflight writes nothing, not even its folder');
    // Without a key the page still renders, but the run is not ready.
    const noKey = await preflightReview({ env: {}, base });
    assert.equal(noKey.status, 'PREFLIGHT_OFFLINE_PASSED');
    assert.equal(noKey.readyForLive, false);
    // The review tool's own earlier lock makes it not ready.
    mkdirSync(base);
    writeFileSync(join(base, 'GENERATION_LOCK.json'), '{}');
    const locked = await preflightReview({ env: { OPENAI_API_KEY: KEY }, base });
    assert.equal(locked.previousRunLockPresent, true);
    assert.equal(locked.readyForLive, false);
    assert.deepEqual(readdirSync(base), ['GENERATION_LOCK.json']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the rehearsal serves placeholders only and saves nothing', async () => {
  const lines = [];
  const { value, trap } = await withoutNetwork(async () => {
    const ended = rehearseReview({ idleMs: 300, print: line => lines.push(line) });
    // The ready line comes before the server ends; wait for it.
    while (!lines.length) await new Promise(done => setTimeout(done, 5));
    const ready = JSON.parse(lines[0]);
    assert.equal(ready.status, 'REHEARSAL_READY');
    assert.equal(ready.saved, false);
    assert.match(ready.reviewUrl, /^http:\/\/127\.0\.0\.1:\d+\/review\/[A-Za-z0-9_-]{32}\/$/);
    return ended;
  });
  assert.equal(trap.count, 0);
  assert.deepEqual(value, { status: 'REHEARSAL_ENDED', reason: 'idle-timeout', saved: false });
  // The rehearsal page says it is a rehearsal and holds the placeholder sentence only.
  const page = renderReviewPage(placeholderItems(), { nonce: 'n', rehearsal: true });
  assert.match(page, /연습용 화면입니다/);
  assert.match(page, /학습지 AI 문장 사람 검토/);
});

test('a present review lock refuses at once: no network, no preflight, nothing changed', async () => {
  const base = temp();
  try {
    writeFileSync(join(base, 'GENERATION_LOCK.json'), 'earlier');
    let fetched = 0;
    const { trap } = await withoutNetwork(() =>
      assert.rejects(
        reviewRun({
          base,
          fetchImpl: async () => {
            fetched++;
            throw new Error('no');
          },
        }),
        { code: 'HR_PREVIOUS_RUN_LOCK_PRESENT' },
      ),
    );
    assert.equal(fetched, 0);
    assert.equal(trap.count, 0);
    assert.equal(readFileSync(join(base, 'GENERATION_LOCK.json'), 'utf8'), 'earlier');
    assert.deepEqual(readdirSync(base), ['GENERATION_LOCK.json']);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a failed preflight (no key) stops before the lock and before any request', async () => {
  const base = temp();
  try {
    let fetched = 0;
    await assert.rejects(
      reviewRun({
        env: {},
        base,
        fetchImpl: async () => {
          fetched++;
          throw new Error('no');
        },
      }),
      { code: 'HR_WORKSHEET_PREFLIGHT_FAILED' },
    );
    assert.equal(fetched, 0);
    assert.deepEqual(readdirSync(base), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a simulated live run shows only accepted outputs and saves rating codes only', async () => {
  const base = temp(),
    root = sourceCopy();
  const earlierBefore = fileState(EARLIER_RUN_LOCK);
  const network = fakeNetwork();
  const served = {};
  const printed = [];
  try {
    const result = await reviewRun({
      base,
      root,
      fetchImpl: network.fetchImpl,
      print: line => printed.push(line),
      serve: async ({ items, onSave }) => {
        served.items = [...items];
        served.page = renderReviewPage(items, { nonce: 'n0nce' });
        const ratings = Object.fromEntries(
          items.map(item => [
            item.id,
            Object.fromEntries(item.criteria.map(criterion => [criterion, 'yes'])),
          ]),
        );
        ratings[items[0].id].W3 = 'unsure';
        await onSave(ratings);
        return {
          url: 'http://127.0.0.1:9/review/test/',
          finished: Promise.resolve({ reason: 'finished', ratings }),
          close() {},
        };
      },
    });
    // Five requests: the solar body is never sent after the incomplete solar outline.
    assert.deepEqual([network.calls.count, network.calls.generate, network.calls.other], [5, 5, 0]);
    assert.equal(result.status, 'REVIEW_COMPLETED');
    assert.equal(result.verdict, 'NO_PROBLEMS_FOUND');
    assert.equal(result.problems, 0);
    assert.equal(result.candidates, 1);

    const ids = served.items.map(item => item.id);
    assert.deepEqual(ids, [
      'worksheet:tone:solar:2',
      'worksheet:tone:ohm:1',
      'worksheet:tone:ohm:2',
      'worksheet:outline:ohm',
      'worksheet:body:ohm',
    ]);
    // What is shown is the model's accepted text itself, in memory only.
    const [solarTone, , ohmTone] = network.calls.answers;
    assert.equal(served.items[0].view.answer, solarTone.value.operations[1].text.trim());
    assert.equal(served.items[1].view.answer, ohmTone.value.operations[0].text.trim());
    assert.equal(served.items[1].view.splitSentences, true);
    assert.equal(served.items[0].view.original.itemId, 'Q2');
    const ohmOutline = network.calls.answers[3].value.outline;
    assert.equal(served.items[3].view.title, ohmOutline.title);
    assert.equal(served.items[3].view.mapping.length, ohmOutline.mapping.length);
    assert.ok(served.items[4].view.activities.length > 0);
    // The held hint and the incomplete solar outline are never shown.
    const shown = JSON.stringify(served.items.map(item => item.view));
    assert.ok(!shown.includes(HELD_HINT.trim()));
    for (const canary of WA_CANARIES) assert.ok(!shown.includes(canary), canary.slice(0, 10));

    // The page: no automatic check result, no free-text field, the escaped sentences.
    assert.doesNotMatch(served.page, /<textarea|type="text"|contenteditable/i);
    assert.doesNotMatch(
      served.page,
      /UNSAFE_OUTPUT|HINT_ADDED|REQUIREMENT_CHANGED|MAPPING_INCOMPLETE|NUMBER_ADDED|BODY_INVALID|AI_HELD|preservation|outlineComplete/,
    );
    assert.match(served.page, /서버 검사를 통과한 문장만 보여 줍니다/);
    assert.ok(!served.page.includes(HELD_HINT.trim()));

    // Saved: rating codes, item ids and run numbers only.
    const out = join(
      base,
      readdirSync(base).find(name => name.startsWith('review-')),
    );
    const written = readFileSync(join(out, 'ratings.json'), 'utf8');
    const saved = JSON.parse(written);
    assert.doesNotMatch(written, HANGUL, 'no Korean text at all in ratings.json');
    for (const forbidden of [KEY, 'Bearer', 'CANARY', ...WA_CANARIES, ...fixtureTexts()])
      assert.ok(
        !written.includes(forbidden),
        'ratings must not contain: ' + forbidden.slice(0, 12),
      );
    for (const text of network.calls.answers.flatMap(answer => strings(answer.value)))
      if (HANGUL.test(text)) assert.ok(!written.includes(text));
    assert.doesNotMatch(written, /"view"|"answer"|"prompt"|"situation"|"intro"/);
    assert.equal(saved.status, 'REVIEW_COMPLETED');
    assert.equal(saved.rawAnswersSaved, false);
    assert.equal(saved.freeTextSaved, false);
    assert.deepEqual(saved.plan, { ...REVIEW_WORKSHEET_PLAN });
    assert.deepEqual(
      saved.items.map(item => item.id),
      ids,
    );
    assert.deepEqual(saved.items[0].criteria, [...WORKSHEET_CRITERIA.tone]);
    assert.deepEqual(saved.items[3].criteria, [...WORKSHEET_CRITERIA.outline]);
    assert.deepEqual(saved.shownToReviewer, { tone: 3, outline: 1, body: 1 });
    assert.deepEqual(saved.notShownHeldOrIncomplete, { tone: 1, outline: 1, body: 0 });
    assert.equal(saved.liveStopCode, null);
    assert.equal(saved.liveRun.status, 'AUTOMATED_RUN_COMPLETED_HUMAN_REVIEW_REQUIRED');
    assert.equal(saved.liveRun.generationAttempts, 5);
    assert.equal(saved.liveRun.freeTokenCountRequests, 5);
    assert.ok(saved.liveRun.reservedUsd <= LIMITS.maxUsd);
    assert.equal(saved.liveRun.serverResult.toneOperationsAccepted, 3);
    assert.equal(saved.liveRun.serverResult.toneOperationsHeld, 1);
    assert.equal(saved.liveRun.serverResult.outlinesComplete, 1);
    assert.equal(saved.liveRun.serverResult.bodiesAccepted, 1);
    assert.match(saved.liveRun.output, /^worksheet\/live-\d{8}T\d{6}Z$/);
    assert.equal(saved.summary.candidates.length, 1);
    assert.deepEqual(saved.ratings[ids[0]].W3, 'unsure');

    // The printed ready line carries codes and numbers only.
    assert.equal(printed.length, 1);
    assert.doesNotMatch(printed[0], HANGUL);
    assert.equal(JSON.parse(printed[0]).status, 'REVIEW_READY');

    // One run only: the review lock stays; the worksheet tool's own lock sits in this run's
    // folder, and its summary keeps codes and numbers only.
    const lock = JSON.parse(readFileSync(join(base, 'GENERATION_LOCK.json'), 'utf8'));
    assert.deepEqual(
      [lock.maxCalls, lock.maxUsd, lock.restartAllowed, lock.scope],
      [6, 0.03, false, 'worksheet-assist-levels-2-6'],
    );
    assert.ok(existsSync(join(out, 'worksheet', 'GENERATION_LOCK.json')));
    const summaryPath = join(out, 'worksheet', saved.liveRun.output.split('/')[1], 'summary.json');
    const summary = readFileSync(summaryPath, 'utf8');
    assert.equal(JSON.parse(summary).localReviewCollector, 'IN_MEMORY_ACCEPTED_OUTPUTS_ONLY');
    for (const text of network.calls.answers.flatMap(answer => strings(answer.value)))
      if (HANGUL.test(text)) assert.ok(!summary.includes(text));
    for (const forbidden of [KEY, ...fixtureTexts()]) assert.ok(!summary.includes(forbidden));

    // The earlier stand-alone run's lock neither blocked this run nor was touched.
    assert.deepEqual(fileState(EARLIER_RUN_LOCK), earlierBefore);

    // A second run refuses before any request.
    await assert.rejects(reviewRun({ base, root, fetchImpl: network.fetchImpl }), {
      code: 'HR_PREVIOUS_RUN_LOCK_PRESENT',
    });
    assert.equal(network.calls.generate, 5);
  } finally {
    rmSync(base, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test('a stopped live run with nothing accepted ends without a review page', async () => {
  const base = temp(),
    root = sourceCopy();
  try {
    let served = false;
    // Every answer is refused at the provider: the run stops on the first request.
    const fetchImpl = async url =>
      url === COUNT_URL
        ? Response.json({ object: 'response.input_tokens', input_tokens: 1800 })
        : Response.json({ error: { code: 'server_error' } }, { status: 500 });
    const result = await reviewRun({
      base,
      root,
      fetchImpl,
      serve: async () => {
        served = true;
        fail();
      },
    });
    assert.equal(served, false);
    assert.equal(result.status, 'NO_ITEMS_TO_REVIEW');
    assert.equal(result.liveRun.status, 'STOPPED');
    assert.equal(result.liveRun.generationAttempts, 1);
    const out = join(
      base,
      readdirSync(base).find(name => name.startsWith('review-')),
    );
    const saved = JSON.parse(readFileSync(join(out, 'ratings.json'), 'utf8'));
    assert.equal(saved.status, 'WAITING_FOR_REVIEW');
    assert.deepEqual(saved.items, []);
    assert.ok(existsSync(join(base, 'GENERATION_LOCK.json')));
  } finally {
    rmSync(base, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
function fail() {
  throw new Error('must not be called');
}
