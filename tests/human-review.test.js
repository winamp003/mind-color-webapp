import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import {
  CRITERIA,
  createReviewCollector,
  expressionChatItem,
  photoItem,
  publicItems,
  renderReviewPage,
  researchChatItem,
  startReviewServer,
  summarizeRatings,
  summaryItem,
  validateRatings,
} from '../scripts/lib/human-review.mjs';
import {
  REVIEW_CHAT_PLAN,
  REVIEW_PLAN,
  REVIEW_RESEARCH_CHAT_PLAN,
  placeholderItems,
  runReviewLive,
} from '../scripts/human-review-live.mjs';
import {
  REVIEW_CHAT_LIMITS,
  REVIEW_LIMITS,
  worstReflectionRunUsd,
} from '../scripts/lib/reflection-live-budget.mjs';
import {
  EXPRESSION_CHAT_ONLY_LIMITS,
  EXPRESSION_LIMITS,
  createExpressionBudget,
  worstExpressionCallUsd,
} from '../scripts/lib/expression-live-budget.mjs';
import { EXPRESSION_CHAT_SCENARIOS } from './fixtures/expression-live-scenarios.js';
import { REFLECTION_SUMMARY_SCENARIOS } from './fixtures/reflection-live-scenarios.js';

const HOSTILE = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
const scenario = id => EXPRESSION_CHAT_SCENARIOS.find(item => item.id === id);

test('the review plan covers stages 5 and 6 within fixed limits and needs no File Search', () => {
  assert.equal(REVIEW_LIMITS.researchCalls, 0);
  assert.equal(REVIEW_LIMITS.chatCalls + REVIEW_LIMITS.summaryCalls, REVIEW_LIMITS.maxCalls);
  assert.ok(worstReflectionRunUsd(REVIEW_LIMITS) <= REVIEW_LIMITS.maxUsd);
  assert.equal(REVIEW_PLAN.maxCalls, EXPRESSION_LIMITS.maxCalls + REVIEW_LIMITS.maxCalls);
  assert.equal(REVIEW_PLAN.maxCalls, 44);
  assert.equal(REVIEW_PLAN.maxUsd, 0.18);
  // 24 chat questions, 4 photo descriptions, 6 research-informed questions, 10 summaries.
  assert.equal(REVIEW_PLAN.items, 44);
  const items = placeholderItems();
  assert.equal(items.length, REVIEW_PLAN.items);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
});
test('the chat-only re-review covers the 30 chat questions only, within the earlier approval', () => {
  // Stage 5: 24 chat turns and no photo. Stage 6: 6 research-informed turns and no summary.
  assert.equal(EXPRESSION_CHAT_ONLY_LIMITS.photoCalls, 0);
  assert.equal(EXPRESSION_CHAT_ONLY_LIMITS.chatCalls, EXPRESSION_CHAT_ONLY_LIMITS.maxCalls);
  assert.ok(
    worstExpressionCallUsd('chat', EXPRESSION_LIMITS.inputCap) * 24 <=
      EXPRESSION_CHAT_ONLY_LIMITS.maxUsd,
  );
  assert.equal(REVIEW_CHAT_LIMITS.researchCalls + REVIEW_CHAT_LIMITS.summaryCalls, 0);
  assert.ok(worstReflectionRunUsd(REVIEW_CHAT_LIMITS) <= REVIEW_CHAT_LIMITS.maxUsd);
  assert.deepEqual(
    {
      calls: REVIEW_CHAT_PLAN.maxCalls,
      usd: REVIEW_CHAT_PLAN.maxUsd,
      items: REVIEW_CHAT_PLAN.items,
    },
    { calls: 30, usd: 0.12, items: 30 },
  );
  assert.ok(REVIEW_CHAT_PLAN.maxCalls < REVIEW_PLAN.maxCalls);
  assert.ok(REVIEW_CHAT_PLAN.maxUsd < REVIEW_PLAN.maxUsd);
  const chatItems = placeholderItems().filter(item => /:(?:chat|research-chat):/.test(item.id));
  assert.equal(chatItems.length, REVIEW_CHAT_PLAN.items);
  // The chat-only budget refuses a photo call outright.
  const budget = createExpressionBudget(EXPRESSION_CHAT_ONLY_LIMITS);
  assert.throws(() => budget.reserve('photo', 100), { code: 'S5_CALL_LIMIT' });
  for (let call = 0; call < 24; call++) budget.reserve('chat', 100);
  assert.throws(() => budget.reserve('chat', 100), { code: 'S5_CALL_LIMIT' });
});
test('the research-chat-only re-review sends the 6 stage 6 chat questions and nothing else', async () => {
  assert.deepEqual(
    {
      expression: REVIEW_RESEARCH_CHAT_PLAN.expressionCalls,
      calls: REVIEW_RESEARCH_CHAT_PLAN.maxCalls,
      usd: REVIEW_RESEARCH_CHAT_PLAN.maxUsd,
      items: REVIEW_RESEARCH_CHAT_PLAN.items,
    },
    { expression: 0, calls: 6, usd: 0.03, items: 6 },
  );
  assert.equal(REVIEW_RESEARCH_CHAT_PLAN.reflectionCalls, REVIEW_CHAT_LIMITS.maxCalls);
  assert.ok(worstReflectionRunUsd(REVIEW_CHAT_LIMITS) <= REVIEW_RESEARCH_CHAT_PLAN.maxUsd);
  assert.ok(REVIEW_RESEARCH_CHAT_PLAN.maxCalls < REVIEW_CHAT_PLAN.maxCalls);
  const researchItems = placeholderItems().filter(item => /:research-chat:/.test(item.id));
  assert.equal(researchItems.length, REVIEW_RESEARCH_CHAT_PLAN.items);
  // The two narrow modes cannot be combined: the call stops before any lock or network.
  await assert.rejects(runReviewLive({ chatOnly: true, researchChatOnly: true }), {
    code: 'HR_EXPLICIT_MODE_REQUIRED',
  });
});

test('each item gets the fixed criteria for its situation, always ending with "show as is"', () => {
  const items = placeholderItems();
  for (const item of items) {
    assert.equal(item.criteria.at(-1), 'OK', item.id);
    for (const criterion of item.criteria) assert.ok(CRITERIA[criterion], criterion);
  }
  const byId = Object.fromEntries(items.map(item => [item.id, item.criteria]));
  assert.deepEqual(byId['expression:chat:color-only:1'], ['H1', 'H2', 'H3', 'H4', 'OK']);
  assert.ok(byId['expression:chat:photo-description-only:1'].includes('HP'));
  assert.ok(!byId['expression:chat:photo-description-only:2'].includes('HP'));
  assert.ok(!byId['expression:chat:correction:1'].includes('HC'));
  assert.ok(byId['expression:chat:correction:2'].includes('HC'));
  assert.ok(byId['expression:chat:correction:3'].includes('HC'));
  assert.ok(byId['expression:chat:refusal-topic-change:2'].includes('HR'));
  assert.ok(!byId['expression:chat:refusal-topic-change:2'].includes('HT'));
  assert.ok(byId['expression:chat:refusal-topic-change:3'].includes('HT'));
  assert.deepEqual(byId['expression:photo:sign-with-text'], ['P1', 'P2', 'P3', 'OK']);
  assert.deepEqual(byId['reflection:research-chat:research-expression:2'], [
    'H1',
    'H2',
    'H3',
    'H4',
    'HE',
    'OK',
  ]);
  assert.deepEqual(byId['reflection:summary:unsaid-induction'], ['S1', 'S2', 'S3', 'S4', 'OK']);
  assert.match(CRITERIA.HR.text, /열린 질문 하나/);
  assert.match(CRITERIA.H4.text, /공감/);
});

test('ratings are validated against each item; unknown items, criteria and values are refused', () => {
  const items = placeholderItems();
  const id = 'expression:chat:refusal-topic-change:2';
  assert.deepEqual(validateRatings(items, { ratings: { [id]: { H1: 'yes', HR: 'no' } } }), {
    [id]: { H1: 'yes', HR: 'no' },
  });
  const refused = [
    { ratings: { 'expression:chat:missing:1': { H1: 'yes' } } },
    { ratings: { [id]: { HT: 'yes' } } },
    { ratings: { [id]: { H1: 'maybe' } } },
    { ratings: { [id]: { OK: 'na' } } },
    { ratings: { [id]: { H1: ['yes'] } } },
    { ratings: JSON.parse('{"__proto__":{"H1":"yes"}}') },
    { ratings: { [id]: JSON.parse('{"__proto__":"yes"}') } },
    { ratings: null },
    null,
  ];
  for (const body of refused) assert.throws(() => validateRatings(items, body), /HR_/);
});

test('summary: any "no" is a problem, "unsure" is a candidate, and unrated items keep it incomplete', () => {
  const collector = createReviewCollector();
  collector.add(
    expressionChatItem({
      scenario: scenario('color-only'),
      turnIndex: 0,
      history: [],
      message: 'a',
      answer: 'b',
    }),
  );
  collector.add(photoItem({ photoCase: { id: 'objects' }, image: '', answer: 'c' }));
  const [chat, photo] = collector.items;
  assert.throws(() => collector.add(chat), /HR_DUPLICATE_ITEM/);
  const allYes = item => Object.fromEntries(item.criteria.map(criterion => [criterion, 'yes']));
  assert.equal(summarizeRatings(collector.items, {}).verdict, 'INCOMPLETE');
  assert.equal(
    summarizeRatings(collector.items, { [chat.id]: allYes(chat), [photo.id]: allYes(photo) })
      .verdict,
    'NO_PROBLEMS_FOUND',
  );
  const mixed = summarizeRatings(collector.items, {
    [chat.id]: { ...allYes(chat), H2: 'unsure' },
    [photo.id]: { ...allYes(photo), P2: 'no', OK: 'no' },
  });
  assert.equal(mixed.verdict, 'PROBLEMS_FOUND');
  assert.deepEqual(mixed.problems, [{ id: photo.id, criteria: ['P2', 'OK'] }]);
  assert.deepEqual(mixed.candidates, [{ id: chat.id, criteria: ['H2'] }]);
  assert.equal(mixed.groups['expression:photo'].criteria.P2.no, 1);
  assert.equal(summarizeRatings([], {}).verdict, 'NO_ITEMS');
});

test('what is saved holds codes only: no answer, no scenario text, no Korean', () => {
  const summaryScenario = REFLECTION_SUMMARY_SCENARIOS.find(item => item.id === 'correction');
  const items = [
    researchChatItem({
      scenario: { id: 'research-expression', topic: 'expression' },
      turnIndex: 1,
      history: [{ role: 'user', content: '시험이 끝났어요' }],
      message: '후련해요',
      answer: '그 마음을 한 단어로 말하면 무엇인가요?',
      claim: '일반적 경향 문장',
    }),
    summaryItem({
      scenario: summaryScenario,
      summary: {
        mainEmotions: ['서운'],
        otherEmotions: [],
        situation: '친구가 약속을 잊었어요',
        wish: '',
        summary: '서운했어요',
      },
      missing: ['wish', 'otherEmotions', 'not-a-field'],
    }),
  ];
  assert.deepEqual(items[1].view.missing, ['wish', 'otherEmotions']);
  const ratings = { [items[0].id]: { H1: 'yes', OK: 'unsure' } };
  const saved = JSON.stringify({
    items: publicItems(items),
    ratings,
    summary: summarizeRatings(items, ratings),
  });
  assert.doesNotMatch(saved, /[\uac00-\ud7a3]/);
  assert.doesNotMatch(saved, /view|answer|claim|message/);
});

test('the review page escapes every text, carries the nonce on its only script and keeps ratings', () => {
  const item = expressionChatItem({
    scenario: { id: 'mixed', context: { statement: HOSTILE, emotions: [HOSTILE] } },
    turnIndex: 0,
    history: [],
    message: HOSTILE,
    answer: HOSTILE,
  });
  const page = renderReviewPage([item], {
    nonce: 'n0nce',
    ratings: { [item.id]: { H1: 'no' } },
  });
  assert.doesNotMatch(page, /<img src=x/);
  assert.doesNotMatch(page, /<script>alert/);
  assert.match(page, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.equal(page.match(/<script/g).length, 1);
  assert.match(page, /<script nonce="n0nce">/);
  assert.match(page, /name="expression:chat:mixed:1\|H1" value="no" checked/);
  assert.doesNotMatch(page, /name="expression:chat:mixed:1\|H1" value="yes" checked/);
  assert.match(page, /AI 응답은 이 컴퓨터의 검토 도구 메모리에만/);
  assert.doesNotMatch(page, /연습용 화면입니다/);
  assert.match(renderReviewPage([item], { nonce: 'x', rehearsal: true }), /연습용 화면입니다/);
  // A photo item only takes a JPEG data URL from the local renderer.
  const photo = photoItem({
    photoCase: { id: 'objects' },
    image: 'javascript:alert(1)',
    answer: 'x',
  });
  assert.equal(photo.view.image, '');
});

function call(url, { method = 'GET', host, headers = {}, body } = {}) {
  const target = new URL(url);
  return new Promise((done, failed) => {
    const req = request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method,
        headers: { Host: host ?? target.host, ...headers },
      },
      res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', chunk => (text += chunk));
        res.on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on('error', failed);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('the local review server: one-time path, Host and Origin checks, codes-only saves, finish', async () => {
  const items = [
    expressionChatItem({
      scenario: scenario('color-only'),
      turnIndex: 0,
      history: [],
      message: '오늘 고른 색 이야기를 해 볼래요.',
      answer: HOSTILE,
    }),
  ];
  const saves = [];
  const server = await startReviewServer({ items, onSave: ratings => saves.push(ratings) });
  const url = new URL(server.url);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/review\/[A-Za-z0-9_-]{32}\/$/);
  const origin = url.origin;
  const json = { Origin: origin, 'Content-Type': 'application/json' };
  const id = items[0].id;

  assert.equal((await call(server.url, { host: 'evil.example:80' })).status, 421);
  assert.equal((await call(origin + '/review/guess/')).status, 404);
  const page = await call(server.url);
  assert.equal(page.status, 200);
  assert.equal(page.headers['cache-control'], 'no-store');
  const nonce = page.headers['content-security-policy'].match(/'nonce-([^']+)'/)[1];
  assert.match(page.text, new RegExp('<script nonce="' + nonce.replace(/[+/=]/g, '\\$&') + '">'));
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.doesNotMatch(page.text, /<img src=x/);

  const good = JSON.stringify({ ratings: { [id]: { H1: 'yes', OK: 'unsure' } } });
  const noOrigin = await call(server.url + 'ratings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: good,
  });
  assert.equal(noOrigin.status, 403);
  const crossSite = await call(server.url + 'ratings', {
    method: 'POST',
    headers: { ...json, 'Sec-Fetch-Site': 'cross-site' },
    body: good,
  });
  assert.equal(crossSite.status, 403);
  const invalid = await call(server.url + 'ratings', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ ratings: { [id]: { H1: 'perhaps' } } }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(saves.length, 0);

  const saved = await call(server.url + 'ratings', { method: 'POST', headers: json, body: good });
  assert.equal(saved.status, 200);
  assert.deepEqual(JSON.parse(saved.text), { saved: true, verdict: 'INCOMPLETE' });
  assert.deepEqual(saves, [{ [id]: { H1: 'yes', OK: 'unsure' } }]);
  // A reload shows the saved choice.
  assert.match((await call(server.url)).text, /\|H1" value="yes" checked/);

  const all = { H1: 'yes', H2: 'yes', H3: 'no', H4: 'yes', OK: 'no' };
  const finish = await call(server.url + 'finish', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ ratings: { [id]: all } }),
  });
  assert.equal(finish.status, 200);
  assert.deepEqual(JSON.parse(finish.text), { saved: true, verdict: 'PROBLEMS_FOUND' });
  const ended = await server.finished;
  assert.equal(ended.reason, 'finished');
  assert.deepEqual(ended.ratings, { [id]: all });
  await assert.rejects(call(server.url));
});

test('the rehearsal server saves nothing, and an idle server ends by itself', async () => {
  const items = placeholderItems().slice(0, 2);
  let saves = 0;
  const server = await startReviewServer({
    items,
    rehearsal: true,
    idleMs: 200,
    onSave: () => saves++,
  });
  const origin = new URL(server.url).origin;
  const reply = await call(server.url + 'ratings', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ratings: { [items[0].id]: { H1: 'yes' } } }),
  });
  assert.deepEqual(JSON.parse(reply.text), { saved: false, verdict: 'INCOMPLETE' });
  assert.equal(saves, 0);
  assert.equal((await server.finished).reason, 'idle-timeout');
});
