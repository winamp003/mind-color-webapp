import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_MESSAGES,
  summarizeResponse,
  isAllowedTarget,
  isExpectedStudentRequest,
  referencesFriendConflict,
  assessLiveEvidence,
  runLiveChat,
} from '../scripts/verify-live-chat.mjs';

test('live validator allows only local Netlify or Vercel dev roots', () => {
  for (const value of ['http://localhost:8888/', 'http://localhost:3000/'])
    assert.equal(isAllowedTarget(value), true);
  for (const value of [
    'https://mindcolorwebapp.netlify.app/',
    'https://attacker.test/',
    'https://user:secret@mindcolorwebapp.netlify.app/',
    'https://mindcolorwebapp.netlify.app/?token=x',
    'https://mindcolorwebapp.netlify.app/#/student/chat',
    'https://mindcolorwebapp.netlify.app/path',
    'http://127.0.0.1:8888/',
  ])
    assert.equal(isAllowedTarget(value), false);
});
test('live report includes only bounded metadata and does not copy credentials or conversation text', () => {
  const body = {
    question: 'PRIVATE QUESTION?',
    acceptedMessage: 'PRIVATE MESSAGE',
    continuation: 'PRIVATE SESSION',
    uid: 'PRIVATE UID',
    api: {
      provider: 'openai',
      requestedModel: 'gpt-6-luna',
      model: 'gpt-6-luna',
      httpStatus: 200,
      errorCode: null,
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, raw: 'PRIVATE USAGE' },
      contextMessageCount: 3,
      priorTurnCount: 1,
      apiKey: 'PRIVATE KEY',
    },
  };
  const summary = summarizeResponse(200, body);
  assert.equal(summary.success, true);
  assert.deepEqual(summary.api.usage, { inputTokens: 100, outputTokens: 20, totalTokens: 120 });
  assert.equal(summary.api.contextMessageCount, 3);
  assert.ok(!JSON.stringify(summary).includes('PRIVATE'));
  const bad = summarizeResponse(503, {
    error: { code: 'private provider error' },
    api: {
      provider: 'openai',
      requestedModel: 'sk-private',
      model: 'arbitrary model with text',
      errorCode: 'arbitrary-error-text',
      usage: { inputTokens: -1, outputTokens: Infinity, totalTokens: '120' },
    },
  });
  assert.equal(bad.appErrorCode, null);
  assert.equal(bad.api.model, null);
  assert.equal(bad.api.requestedModel, null);
  assert.equal(bad.api.errorCode, null);
  assert.deepEqual(bad.api.usage, { inputTokens: null, outputTokens: null, totalTokens: null });
});
test('live request gate requires expected student UID, project and fixed synthetic content', () => {
  const make = (claims, body = { message: LIVE_MESSAGES[0], consent: true }) => ({
    headers: () => ({
      authorization:
        'Bearer header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature',
    }),
    postDataJSON: () => body,
  });
  const claims = { sub: 'test-student', role: 'student', aud: 'mind-color-webapp' };
  assert.equal(isExpectedStudentRequest(make(claims), 'test-student', 0), true);
  for (const patch of [{ sub: 'other-student' }, { role: 'admin' }, { aud: 'other-project' }])
    assert.equal(isExpectedStudentRequest(make({ ...claims, ...patch }), 'test-student', 0), false);
  for (const patch of [
    { message: 'real personal record' },
    { consent: false },
    { uid: 'test-student' },
    { continuation: 'unexpected' },
  ])
    assert.equal(
      isExpectedStudentRequest(
        make(claims, { message: LIVE_MESSAGES[0], consent: true, ...patch }),
        'test-student',
        0,
      ),
      false,
    );
  assert.equal(
    isExpectedStudentRequest(
      make(claims, { message: LIVE_MESSAGES[1], consent: true, continuation: 'encrypted' }),
      'test-student',
      1,
    ),
    true,
  );
  assert.equal(
    isExpectedStudentRequest(
      make(claims, { message: LIVE_MESSAGES[1], consent: true }),
      'test-student',
      1,
    ),
    false,
  );
});
test('live validation never starts browser or paid calls without explicit flag and test UID', async () => {
  for (const args of [
    [],
    ['--student-uid', 'test-student'],
    ['--confirm-live'],
    ['--confirm-live', '--student-uid', 'test-student', '--url', 'https://attacker.test/'],
  ])
    assert.equal((await runLiveChat(args)).status, 'NOT_EXECUTED');
});
test('local live verifier rejects hosted destinations and ambiguous emulator settings before any browser launch', async () => {
  const base = ['--confirm-live', '--student-uid', 'synthetic-student'];
  for (const extra of [
    ['--url', 'https://mindcolorwebapp.netlify.app/'],
    ['--url', 'https://example.vercel.app/'],
    ['--firebase-project', 'demo-mind-color'],
    ['--allow-local-emulators'],
    ['--provider', 'https://attacker.test'],
    ['--firebase-project', 'invalid project'],
  ])
    assert.equal((await runLiveChat([...base, ...extra])).status, 'NOT_EXECUTED');
  const claims = { sub: 'student-a', role: 'student', aud: 'demo-mind-color' },
    r = {
      headers: () => ({
        authorization:
          'Bearer header.' +
          Buffer.from(JSON.stringify(claims)).toString('base64url') +
          '.signature',
      }),
      postDataJSON: () => ({ message: LIVE_MESSAGES[0], consent: true }),
    };
  assert.equal(isExpectedStudentRequest(r, 'student-a', 0, 'demo-mind-color'), true);
  assert.equal(isExpectedStudentRequest(r, 'student-a', 0), false);
});

test('conflict recall evidence is distinct from generic memory or emotion wording', () => {
  assert.equal(
    referencesFriendConflict('친구와 말다툼했다고 했어요. 어떤 말이 마음에 남았나요?'),
    true,
  );
  assert.equal(referencesFriendConflict('친구 생각이 들었군요. 어땠나요?'), false);
  assert.equal(referencesFriendConflict('그 일을 기억해요. 어떻게 느꼈나요?'), false);
});

test('lexical absence and keyword repetition both leave semantic quality unverified', () => {
  const turns = [1, 2].map(() => ({
    success: true,
    api: {
      model: 'gpt-6-luna',
      httpStatus: 200,
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    },
  }));
  for (const question of [
    '그때 나눴던 말 중 어떤 부분을 더 이야기하고 싶나요?',
    '친구와 갈등은 모두 해결됐군요. 이제 행복하죠?',
  ]) {
    const report = assessLiveEvidence({
      turns,
      contextTransmissionVerified: true,
      contextReferenceObserved: referencesFriendConflict(question),
    });
    assert.equal(report.technicalVerification, 'PASSED');
    assert.equal(report.status, 'API_TRANSPORT_VERIFIED_QUALITY_UNREVIEWED');
    assert.equal(report.semanticContextReview, 'UNVERIFIED');
    assert.equal(report.qualityReview, 'UNVERIFIED');
    assert.equal(report.referenceCheckMethod, 'LEXICAL_OBSERVATION_ONLY');
  }
});

test('technical evidence still fails without usage, context or a safe request boundary', () => {
  const turns = [1, 2].map(() => ({
    success: true,
    api: {
      model: 'gpt-6-luna',
      httpStatus: 200,
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    },
  }));
  for (const input of [
    { turns, contextTransmissionVerified: false },
    { turns, contextTransmissionVerified: true, rejectedUnexpectedRequest: true },
    {
      turns: [turns[0], { ...turns[1], api: { ...turns[1].api, usage: {} } }],
      contextTransmissionVerified: true,
    },
  ]) {
    const report = assessLiveEvidence({ ...input, contextReferenceObserved: true });
    assert.equal(report.technicalVerification, 'INCOMPLETE');
    assert.equal(report.semanticContextReview, 'UNVERIFIED');
  }
});
