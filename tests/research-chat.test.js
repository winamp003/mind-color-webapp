import test from 'node:test';
import assert from 'node:assert/strict';
import { createResearchSearchHandler } from '../server/research-search.mjs';
import { RESEARCH_SOURCES } from '../server/research-sources.mjs';
import {
  issueResearchReference,
  openResearchReference,
  RESEARCH_GUIDANCE,
  RESEARCH_REFERENCE_TTL_MS,
} from '../server/research-reference.mjs';
import { createChatHandler, openSession, questionRuleFailures } from '../server/chat-core.mjs';
import { researchHit, fileSearchResponse } from './fixtures/research.js';

const secret = 'unit-test-only-secret-longer-than-32-bytes';
const origin = 'https://local.example.test';
const colour = RESEARCH_SOURCES.find(source => source.id === 'colour-emotion');
const naming = RESEARCH_SOURCES.find(source => source.id === 'emotion-naming');
const approvedPaper = source => ({
  ...source.paper,
  id: source.id,
  edition: source.edition,
  sourceVersion: 'fixture-v1',
  sha256: 'a'.repeat(64),
  version: 1,
  sourceKey: 'fixture-source',
  fileId: 'file-fixture-' + source.id,
});
const verifiedCard = source => ({
  doi: source.paper.doi,
  claim: source.paper.claim,
  sourceVersion: 'v1',
});

function researchHandler({ env = {}, now = () => 1_000_000, uid = 'student-a' } = {}) {
  const paper = approvedPaper(colour);
  const calls = [];
  const handler = createResearchSearchHandler({
    verifyToken: async () => ({ uid, role: 'student' }),
    consumeQuota: async () => {},
    catalog: { listActive: async () => [structuredClone(paper)] },
    now,
    env: {
      RESEARCH_API_ENABLED: 'true',
      OPENAI_API_KEY: 'synthetic-only',
      VECTOR_STORE_ID: 'vs_fixture',
      OPENAI_MODEL: 'gpt-6-luna',
      RESEARCH_APPROVED_DOCUMENTS: JSON.stringify({
        [colour.id]: { edition: paper.edition, version: paper.sourceVersion, sha256: paper.sha256 },
      }),
      ...env,
    },
    fetchImpl: async () => {
      calls.push(1);
      return fileSearchResponse([researchHit(paper)]);
    },
  });
  const search = async () =>
    await (
      await handler(
        new Request(origin + '/.netlify/functions/research-search', {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            Authorization: 'Bearer token',
          },
          body: JSON.stringify({ topic: 'self-understanding', consent: true }),
        }),
      )
    ).json();
  return { search, calls };
}

test('verified research cards carry an account-bound reference that is reissued, not cached', async () => {
  const { search, calls } = researchHandler({ env: { CHAT_SESSION_SECRET: secret } });
  const first = await search();
  assert.equal(first.status, 'ok');
  assert.match(first.reference, /^r1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(first.referenceExpiresAt, 1_000_000 + RESEARCH_REFERENCE_TTL_MS);
  assert.deepEqual(openResearchReference(first.reference, 'student-a', secret, 1_000_000), {
    topic: 'self-understanding',
    sources: ['colour-emotion'],
  });
  // The reference names only the topic and the approved source id: no claim text or student data.
  const payload = Buffer.from(first.reference.split('.')[1], 'base64url').toString('utf8');
  assert.deepEqual(Object.keys(JSON.parse(payload)).sort(), ['exp', 'sources', 'topic', 'v']);
  const second = await search();
  assert.equal(calls.length, 1, 'the second search reuses the verified cards');
  assert.match(second.reference, /^r1\./);
  assert.throws(
    () => openResearchReference(first.reference, 'student-b', secret, 1_000_000),
    error => error.code === 'RESEARCH_REFERENCE_EXPIRED',
  );
});

test('no reference without a session secret or without verified evidence', async () => {
  const withoutSecret = await researchHandler().search();
  assert.equal(withoutSecret.status, 'ok');
  assert.equal(withoutSecret.reference, undefined);
  assert.equal(
    issueResearchReference({ uid: 'a', topic: 'expression', sources: [], secret }),
    null,
  );
  // A card whose claim is not the approved claim, or from another topic, is never referenced.
  assert.equal(
    issueResearchReference({
      uid: 'a',
      topic: 'expression',
      sources: [{ ...verifiedCard(naming), claim: 'Invented finding' }, verifiedCard(colour)],
      secret,
    }),
    null,
  );
  assert.equal(
    issueResearchReference({
      uid: 'a',
      topic: 'expression',
      sources: [{ doi: naming.paper.doi, claim: naming.paper.claim }],
      secret,
    }),
    null,
    'an unverified card has no approved revision',
  );
});

test('forged, expired, altered or cross-topic references are rejected', () => {
  const { reference } = issueResearchReference({
    uid: 'a',
    topic: 'expression',
    sources: [verifiedCard(naming)],
    secret,
    now: 0,
  });
  const reject = (token, now = 0, uid = 'a', key = secret) =>
    assert.throws(
      () => openResearchReference(token, uid, key, now),
      error => error.code === 'RESEARCH_REFERENCE_EXPIRED',
    );
  reject(reference, RESEARCH_REFERENCE_TTL_MS);
  reject(reference, 0, 'b');
  reject(reference, 0, 'a', secret + '-other');
  const [, payload, mac] = reference.split('.');
  const forged = Buffer.from(
    JSON.stringify({ v: 1, topic: 'expression', sources: ['colour-emotion'], exp: 1000 }),
  ).toString('base64url');
  reject(`r1.${forged}.${mac}`);
  reject(`r1.${payload}.${mac.slice(0, -2)}`);
  reject('r1.e30.AAAA');
  reject(42);
});

const chatEnv = { OPENAI_API_KEY: 'unit-test-placeholder', CHAT_SESSION_SECRET: secret };
const chatRequest = body =>
  new Request('https://example.test/.netlify/functions/chat', {
    method: 'POST',
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: 'Bearer student-a',
    },
    body: JSON.stringify(body),
  });
function chatSetup(answers = ['그 색을 고른 순간 어떤 생각이 들었나요?']) {
  const calls = [],
    quotas = [];
  let index = 0;
  const handler = createChatHandler({
    env: chatEnv,
    now: () => 0,
    verifyToken: async token => ({
      uid: token,
      role: token.startsWith('teacher') ? 'teacher' : 'student',
    }),
    consumeQuota: async uid => quotas.push(uid),
    ask: async options => {
      calls.push(options);
      const answer = answers[Math.min(index++, answers.length - 1)];
      return typeof answer === 'function' ? answer(options) : answer;
    },
  });
  const send = async body => {
    const response = await handler(chatRequest(body));
    return { status: response.status, body: await response.json() };
  };
  return { send, calls, quotas };
}
const referenceFor = (source, uid = 'student-a') =>
  issueResearchReference({
    uid,
    topic: source.paper.topic,
    sources: [verifiedCard(source)],
    secret,
    now: 0,
  }).reference;

test('a research reference frames only the approved claim as a general tendency on the first turn', async () => {
  const { send, calls } = chatSetup([
    '그 색을 고른 순간 어떤 생각이 들었나요?',
    '그 생각을 조금 더 이야기해 줄래요?',
  ]);
  const first = await send({
    message: '파란색을 골랐어요',
    consent: true,
    context: { colorName: '파란색' },
    research: referenceFor(colour),
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.researchUsed, true);
  const opening = calls[0].messages[0].content;
  assert.ok(opening.startsWith('앱이 확인한 연구의 일반적 경향(이 학생에 대한 판단이 아님)\n- '));
  assert.ok(opening.includes(colour.paper.claim));
  assert.ok(opening.includes('학생이 확인하여 선택한 참고 표현(JSON)\n{"colorName":"파란색"}'));
  assert.ok(opening.endsWith('\n학생의 첫 대화 입력\n파란색을 골랐어요'));
  assert.ok(!opening.includes(colour.paper.quote), 'the English quote is not sent');
  assert.ok(calls[0].guidance.endsWith(RESEARCH_GUIDANCE));
  const state = openSession(first.body.continuation, 'student-a', secret, 0);
  assert.deepEqual(state.research, { topic: 'self-understanding', sources: ['colour-emotion'] });
  const second = await send({
    message: '차분해지고 싶었어요',
    consent: true,
    continuation: first.body.continuation,
  });
  assert.equal(second.body.researchUsed, true);
  assert.ok(calls[1].messages[0].content.includes(colour.paper.claim));
});

test('a correction, refusal or topic change drops the research reference with the selected expressions', async () => {
  const { send, calls } = chatSetup([
    '그 색을 고른 순간 어떤 생각이 들었나요?',
    '지금 다루고 싶은 이야기는 무엇인가요?',
  ]);
  const first = await send({
    message: '파란색이요',
    consent: true,
    research: referenceFor(colour),
  });
  const next = await send({
    message: '다른 이야기를 하고 싶어요',
    consent: true,
    continuation: first.body.continuation,
  });
  assert.equal(next.status, 200);
  assert.equal(next.body.researchUsed, false);
  assert.ok(!calls[1].messages[0].content.includes(colour.paper.claim));
  assert.ok(!calls[1].guidance.includes(RESEARCH_GUIDANCE));
  assert.equal(openSession(next.body.continuation, 'student-a', secret, 0).research, undefined);
});

test('a reference cannot be added later, borrowed from another student or forged', async () => {
  const { send, calls } = chatSetup();
  const first = await send({ message: '오늘 이야기를 할래요', consent: true });
  assert.equal(first.body.researchUsed, false);
  const later = await send({
    message: '이어서요',
    consent: true,
    continuation: first.body.continuation,
    research: referenceFor(colour),
  });
  assert.equal(later.status, 400);
  assert.equal(later.body.error.code, 'INVALID_REQUEST');
  const borrowed = await send({
    message: '시작할게요',
    consent: true,
    research: referenceFor(colour, 'student-b'),
  });
  assert.equal(borrowed.status, 400);
  assert.equal(borrowed.body.error.code, 'RESEARCH_REFERENCE_EXPIRED');
  assert.equal(calls.length, 1, 'rejected references never reach the provider');
});

test('Q22 rejects questions that cite papers or research findings', () => {
  for (const question of [
    '연구에 따르면 색은 여러 감정과 이어진다고 해요. 어떤 느낌이었나요?',
    '논문에서 본 것처럼 이름을 붙이면 어떨까요?',
    'Nook et al. 결과처럼 느꼈나요?',
    'Jonauskaite (2025)처럼 생각해 볼까요?',
  ])
    assert.ok(questionRuleFailures(question).includes('Q22_RESEARCH_CITATION'), question);
  for (const question of [
    '그 색에는 어떤 느낌이 함께 떠오르나요?',
    '과학 연구 발표 준비는 어떻게 되어 가나요?',
  ])
    assert.deepEqual(questionRuleFailures(question), [], question);
});
