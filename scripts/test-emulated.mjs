import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)
  throw new Error('Run via npm run test:firebase, never against a cloud project.');
const env = {
  ...process.env,
  METADATA_SERVER_DETECTION: 'none',
  NODE_ENV: 'test',
  CHAT_ALLOW_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: 'demo-mind-color',
  OPENAI_API_KEY: 'test-provider-placeholder-not-a-real-key',
  CHAT_SESSION_SECRET: randomBytes(32).toString('base64url'),
  MIND_COLOR_TEST_PASSWORD:
    process.env.MIND_COLOR_TEST_PASSWORD || `MC-${randomBytes(24).toString('base64url')}a1!`,
};
async function run(args) {
  await new Promise((accept, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit', env });
    child.on('error', reject);
    child.on('exit', code =>
      code === 0 ? accept() : reject(new Error('A Firebase test stage failed.')),
    );
  });
}
await run(['--test', 'tests/rules/firestore.test.js']);
await run(['scripts/seed-emulator.mjs']);
const photoWebkit = process.argv[2] === 'photo-webkit';
await run([
  resolve('node_modules/@playwright/test/cli.js'),
  'test',
  '--config',
  photoWebkit ? 'tests/photo-webkit.config.js' : 'playwright.firebase.config.js',
  ...(photoWebkit ? ['--output', resolve('test-results', 'photo-webkit-' + Date.now())] : []),
]);
