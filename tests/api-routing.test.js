import test from 'node:test';
import assert from 'node:assert/strict';
import { apiEndpoint, resolveApiProvider, assertPublicEnvironmentSafe } from '../src/api.js';
import { validateAdminEnvironment } from '../server/firebase-admin.mjs';
test('API routes use fixed same-origin paths on both hosts including administrator approval', () => {
  for (const action of [
    'chat',
    'admin-users',
    'student-start',
    'photo-analyze',
    'research-search',
    'research-admin',
    'record-delete',
    'admin-directory',
    'account-management',
    'class-management',
    'class-requests',
    'roster-admin',
    'staff-admin',
    'staff-access',
    'help-requests',
    'excellence',
    'learning-worksheets',
  ]) {
    assert.equal(apiEndpoint(action, 'netlify'), '/.netlify/functions/' + action);
    assert.equal(apiEndpoint(action, 'vercel'), '/api/' + action);
  }
  for (const provider of ['https://attacker.test', '//attacker.test', 'unknown'])
    assert.throws(() => apiEndpoint('chat', provider));
  for (const action of ['../chat', 'https://attacker.test', 'unknown'])
    assert.throws(() => apiEndpoint(action, 'vercel'));
});
test('Vercel builds select Vercel routes automatically while existing Netlify routes stay the default', () => {
  assert.equal(resolveApiProvider({}), 'netlify');
  assert.equal(resolveApiProvider({ VERCEL: '1' }), 'vercel');
  assert.equal(resolveApiProvider({ VITE_API_PROVIDER: 'netlify', VERCEL: '1' }), 'netlify');
  assert.equal(resolveApiProvider({ VITE_API_PROVIDER: 'vercel' }), 'vercel');
  assert.throws(() => resolveApiProvider({ VITE_API_PROVIDER: 'https://attacker.test' }));
});
test('Vercel deployment cannot enable Firebase emulator token verification even with local flags', () => {
  const env = {
    FIREBASE_PROJECT_ID: 'demo-mind-color',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    CHAT_ALLOW_EMULATORS: 'true',
    NODE_ENV: 'test',
  };
  assert.equal(validateAdminEnvironment(env).emulated, true);
  for (const extra of [{ VERCEL: '1' }, { VERCEL: '1', NETLIFY_DEV: 'true' }, { NETLIFY: 'true' }])
    assert.throws(() => validateAdminEnvironment({ ...env, ...extra }));
});

test('client-secret environment names are rejected before a Vite build can expose them', () => {
  assert.doesNotThrow(() =>
    assertPublicEnvironmentSafe({
      VITE_FIREBASE_API_KEY: 'public-fixture',
      VITE_API_PROVIDER: 'vercel',
    }),
  );
  for (const name of [
    'VITE_OPENAI_API_KEY',
    'VITE_FIREBASE_PRIVATE_KEY',
    'VITE_CHAT_SESSION_SECRET',
    'VITE_VECTOR_STORE_ID',
    'VITE_RESEARCH_APPROVED_DOCUMENTS',
    'VITE_RESEARCH_ADMIN_TOKEN_FILE',
  ])
    assert.throws(() => assertPublicEnvironmentSafe({ [name]: 'synthetic-fixture' }));
});
