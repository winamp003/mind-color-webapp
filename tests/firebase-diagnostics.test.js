import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatHandler } from '../server/chat-core.mjs';
import { verifyFirebaseToken } from '../server/firebase-admin.mjs';
const env = {
  OPENAI_API_KEY: 'unit-placeholder-only',
  CHAT_SESSION_SECRET: 'unit-placeholder-secret-longer-than-thirty-two-bytes',
};
const token = aud =>
  'header.' +
  Buffer.from(JSON.stringify({ aud, role: 'student' })).toString('base64url') +
  '.signature';
const request = t =>
  new Request('https://example.test/.netlify/functions/chat', {
    method: 'POST',
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + t,
    },
    body: JSON.stringify({ message: 'synthetic diagnostic fixture', consent: true }),
  });
const run = async (factory, t = token('synthetic-project')) => {
  let providerCalls = 0;
  const handler = createChatHandler({
    env,
    verifyToken: value => verifyFirebaseToken(value, { servicesFactory: factory }),
    consumeQuota: async () => {},
    ask: async () => {
      providerCalls++;
      return '어떤가요?';
    },
  });
  const response = await handler(request(t));
  return { status: response.status, body: await response.json(), providerCalls };
};
test('invalid administrator credential initialization exposes only its safe code and stage', async () => {
  const result = await run(() => {
    throw Object.assign(Error('PRIVATE CREDENTIAL CONTENT'), { code: 'app/invalid-credential' });
  });
  assert.equal(result.status, 503);
  assert.equal(result.body.error.code, 'NOT_CONFIGURED');
  assert.deepEqual(result.body.error.authDiagnostic, {
    stage: 'admin-initialization',
    firebaseCode: 'app/invalid-credential',
    projectMatchesToken: null,
  });
  assert.equal(result.providerCalls, 0);
  assert.ok(!JSON.stringify(result.body).includes('PRIVATE'));
});
test('backend permission failure is distinct from student login failure and checks token revocation', async () => {
  let revoked;
  const result = await run(() => ({
    auth: {
      app: { options: { projectId: 'synthetic-project' } },
      verifyIdToken: async (t, check) => {
        revoked = check;
        throw Object.assign(Error('PRIVATE BACKEND DETAIL'), {
          code: 'auth/insufficient-permission',
        });
      },
    },
  }));
  assert.equal(revoked, true);
  assert.equal(result.status, 503);
  assert.equal(result.body.error.authDiagnostic.firebaseCode, 'auth/insufficient-permission');
  assert.equal(result.body.error.authDiagnostic.projectMatchesToken, true);
  assert.equal(result.providerCalls, 0);
  assert.ok(!JSON.stringify(result.body).includes('PRIVATE'));
});
test('project comparison is diagnostic only and never authenticates a rejected token', async () => {
  const result = await run(() => ({
    auth: {
      app: { options: { projectId: 'different-project' } },
      verifyIdToken: async () => {
        throw Object.assign(Error('PRIVATE TOKEN DETAILS'), { code: 'auth/argument-error' });
      },
    },
  }));
  assert.equal(result.status, 401);
  assert.equal(result.body.error.authDiagnostic.projectMatchesToken, false);
  assert.equal(result.body.error.authDiagnostic.firebaseCode, 'auth/argument-error');
  assert.equal(result.providerCalls, 0);
  assert.ok(!JSON.stringify(result.body).includes('PRIVATE'));
});
test('unknown credential errors and extra error properties never reach the response', async () => {
  const result = await run(() => ({
    auth: {
      app: { options: { projectId: 'synthetic-project' } },
      verifyIdToken: async () => {
        throw Object.assign(Error('PRIVATE ERROR MESSAGE'), {
          code: 'PRIVATE SDK CODE',
          token: 'PRIVATE ID TOKEN',
        });
      },
    },
  }));
  assert.equal(result.status, 401);
  assert.equal(result.body.error.authDiagnostic.firebaseCode, null);
  assert.equal(result.providerCalls, 0);
  assert.ok(!JSON.stringify(result.body).includes('PRIVATE'));
});
