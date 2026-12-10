import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { generateKeyPairSync } from 'node:crypto';
import { parseEnv } from 'node:util';
import { inspectLocalEnvironment } from '../scripts/check-local-env.mjs';
import { localNetlifyCommand } from '../scripts/dev-netlify.mjs';
import { createLocalSessionSecret } from '../scripts/create-session-secret.mjs';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8',
  format: 'pem',
});
const web = (project = 'synthetic-project') => ({
  VITE_FIREBASE_API_KEY: 'public-synthetic-fixture',
  VITE_FIREBASE_AUTH_DOMAIN: 'synthetic.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: project,
  VITE_FIREBASE_APP_ID: 'synthetic-app',
});
const env = () => ({
  OPENAI_API_KEY: 'synthetic-provider-fixture',
  CHAT_SESSION_SECRET: 'synthetic-unit-session-value-longer-than-thirty-two-bytes',
  FIREBASE_PROJECT_ID: 'synthetic-project',
  FIREBASE_CLIENT_EMAIL: 'unit@synthetic-project.iam.gserviceaccount.com',
  FIREBASE_PRIVATE_KEY: key,
});
function temporary(fn) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'mind-color-local-tests-'));
  try {
    return fn(root);
  } finally {
    const relative = path.relative(path.resolve(tmpdir()), path.resolve(root));
    if (
      !relative ||
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      !path.basename(root).startsWith('mind-color-local-tests-')
    )
      throw Error('Temporary cleanup target escaped.');
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test('missing local configuration is reported without requests or secret values', () => {
  const r = inspectLocalEnvironment({ env: {}, web: {} });
  assert.equal(r.status, 'NOT_READY');
  assert.equal(r.networkRequestsSent, false);
  assert.equal(r.valuesPrinted, false);
  assert.equal(r.firebaseAuthenticationVerified, false);
  assert.equal(r.openAIConnectivityVerified, false);
});
test('valid paired service-account formats are checked offline without exposing private values', () => {
  for (const value of [key, key.replace(/\n/g, '\\n'), key.replace(/\n/g, '\r\n')]) {
    const e = { ...env(), FIREBASE_PRIVATE_KEY: value },
      r = inspectLocalEnvironment({ env: e, web: web() });
    assert.equal(r.status, 'READY_FOR_APPROVED_LIVE_TEST');
    assert.equal(r.credentialFormatValid, true);
    assert.equal(JSON.stringify(r).includes(value), false);
    assert.equal(JSON.stringify(r).includes(e.OPENAI_API_KEY), false);
  }
});
test('half credential pairs and whitespace pairs cannot fall through as ready', () => {
  for (const patch of [
    { FIREBASE_PRIVATE_KEY: '' },
    {
      FIREBASE_CLIENT_EMAIL: ' ',
      FIREBASE_PRIVATE_KEY: ' ',
      GOOGLE_APPLICATION_CREDENTIALS: 'C:/synthetic/path.json',
    },
  ]) {
    const r = inspectLocalEnvironment({ env: { ...env(), ...patch }, web: web() });
    assert.equal(r.status, 'NOT_READY');
    assert.equal(r.credentialFormatValid, false);
  }
});
test('web project mismatches and ambiguous emulator modes are rejected', () => {
  for (const [e, w] of [
    [env(), web('other-project')],
    [{ ...env(), FIREBASE_PROJECT_ID: 'demo-mind-color' }, web('demo-mind-color')],
    [env(), { ...web(), VITE_FIREBASE_USE_EMULATORS: 'true' }],
  ])
    assert.equal(inspectLocalEnvironment({ env: e, web: w }).status, 'NOT_READY');
});
test('explicit ADC service account must match the project and stay outside the repository', () =>
  temporary(root => {
    const workspace = path.join(root, 'workspace');
    fs.mkdirSync(workspace);
    const file = path.join(root, 'service-account.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        type: 'service_account',
        project_id: 'synthetic-project',
        client_email: 'unit@synthetic-project.iam.gserviceaccount.com',
        private_key: key,
      }),
    );
    const e = { ...env(), GOOGLE_APPLICATION_CREDENTIALS: file };
    delete e.FIREBASE_CLIENT_EMAIL;
    delete e.FIREBASE_PRIVATE_KEY;
    const valid = inspectLocalEnvironment({ env: e, web: web(), root: workspace });
    assert.equal(valid.status, 'READY_FOR_APPROVED_LIVE_TEST');
    assert.equal(JSON.stringify(valid).includes(file), false);
    const inside = path.join(workspace, 'service-account.json');
    fs.copyFileSync(file, inside);
    assert.equal(
      inspectLocalEnvironment({
        env: { ...e, GOOGLE_APPLICATION_CREDENTIALS: inside },
        web: web(),
        root: workspace,
      }).status,
      'NOT_READY',
    );
  }));
test('local preflight reports forbidden client secret names without their values', () => {
  const r = inspectLocalEnvironment({
    env: env(),
    web: { ...web(), VITE_OPENAI_API_KEY: 'synthetic-forbidden-value' },
  });
  assert.equal(r.status, 'NOT_READY');
  assert.equal(JSON.stringify(r).includes('synthetic-forbidden-value'), false);
});
test('only explicit loopback demo emulator configuration may omit administrator credentials', () => {
  const e = {
    ...env(),
    NODE_ENV: 'test',
    CHAT_ALLOW_EMULATORS: 'true',
    FIREBASE_PROJECT_ID: 'demo-mind-color',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  };
  delete e.FIREBASE_CLIENT_EMAIL;
  delete e.FIREBASE_PRIVATE_KEY;
  const w = { ...web('demo-mind-color'), VITE_FIREBASE_USE_EMULATORS: 'true' };
  assert.equal(inspectLocalEnvironment({ env: e, web: w }).status, 'READY_FOR_APPROVED_LIVE_TEST');
  assert.equal(
    inspectLocalEnvironment({ env: { ...e, VERCEL: '1', NETLIFY_DEV: 'true' }, web: w }).status,
    'NOT_READY',
  );
});
test('local launcher uses fixed offline development arguments with hidden Windows and no secret argv', () => {
  for (const platform of ['win32', 'linux']) {
    const r = localNetlifyCommand({
      platform,
      env: {
        OPENAI_API_KEY: 'synthetic-secret-for-argv-check',
        DEBUG: 'unsafe',
        NODE_OPTIONS: 'unsafe',
        VITE_API_PROVIDER: 'vercel',
      },
    });
    assert.equal(r.args.join(' ').includes('--offline'), true);
    assert.equal(r.args.join(' ').includes('deploy'), false);
    assert.equal(r.args.join(' ').includes('synthetic-secret-for-argv-check'), false);
    assert.equal(r.options.windowsHide, true);
    assert.equal(r.options.shell, false);
    assert.equal(r.options.env.VITE_API_PROVIDER, 'netlify');
    assert.equal(r.options.env.DEBUG, '');
    assert.equal(r.options.env.NODE_OPTIONS, undefined);
  }
});
test('session generator fills only an empty local value and preserves other settings and line endings', () =>
  temporary(root => {
    const file = path.join(root, '.env.server.local');
    fs.writeFileSync(file, 'OTHER_SETTING=preserved\r\nCHAT_SESSION_SECRET=\r\n');
    const r = createLocalSessionSecret({ root }),
      first = fs.readFileSync(file, 'utf8'),
      data = parseEnv(first);
    assert.equal(r.written, true);
    assert.equal(r.valuePrinted, false);
    assert.equal(Buffer.from(data.CHAT_SESSION_SECRET, 'base64url').length, 32);
    assert.equal(first.startsWith('OTHER_SETTING=preserved\r\n'), true);
    assert.equal(first.endsWith('\r\n'), true);
    assert.equal(createLocalSessionSecret({ root }).written, false);
    assert.equal(fs.readFileSync(file, 'utf8') === first, true);
  }));
test('duplicate session keys are refused without changing the private file', () =>
  temporary(root => {
    const file = path.join(root, '.env.server.local'),
      source = 'CHAT_SESSION_SECRET=\nCHAT_SESSION_SECRET=\nOTHER_SETTING=preserved\n';
    fs.writeFileSync(file, source);
    assert.throws(() => createLocalSessionSecret({ root }));
    assert.equal(fs.readFileSync(file, 'utf8') === source, true);
  }));
