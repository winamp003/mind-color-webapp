import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// No private env file is loaded. Only anonymous requests reach actual local functions.
const runtimeKeys = new Set([
  'appdata',
  'localappdata',
  'userprofile',
  'home',
  'homedrive',
  'homepath',
  'systemroot',
  'windir',
  'temp',
  'tmp',
  'comspec',
  'path',
  'pathext',
]);
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => runtimeKeys.has(key.toLowerCase())),
);
Object.assign(env, {
  CI: 'true',
  NO_UPDATE_NOTIFIER: '1',
  NETLIFY_DEV: 'true',
  VITE_API_PROVIDER: 'netlify',
  NODE_ENV: 'test',
  CHAT_ALLOW_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: 'demo-mind-color',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  OPENAI_API_KEY: 'local-routing-placeholder',
  CHAT_SESSION_SECRET: randomBytes(32).toString('base64url'),
  VITE_FIREBASE_API_KEY: 'emulator-only-not-a-real-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo-mind-color.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo-mind-color',
  VITE_FIREBASE_APP_ID: 'emulator-only-not-a-real-app',
  VITE_FIREBASE_USE_EMULATORS: 'true',
  VITE_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1',
  VITE_FIREBASE_AUTH_EMULATOR_PORT: '9099',
  VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1',
  VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '8080',
  DEBUG: '',
  PWDEBUG: '',
  NODE_DEBUG: '',
});
function cachedCli() {
  for (const base of [env.LOCALAPPDATA, env.APPDATA].filter(Boolean)) {
    const root = path.join(base, 'npm-cache', '_npx');
    if (!existsSync(root)) continue;
    for (const directory of readdirSync(root)) {
      const folder = path.join(root, directory, 'node_modules', 'netlify-cli'),
        manifest = path.join(folder, 'package.json');
      if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).version === '27.20.1')
        return path.join(folder, 'bin', 'run.js');
    }
  }
  return null;
}
const report = {
  runtime: 'actual-netlify-dev-offline',
  status: 'not-verified',
  environment: 'synthetic-only',
  checks: [],
  actualOpenAICalls: 0,
};
const cli = cachedCli();
let child = null,
  exitCode = null,
  diagnosticText = '';
const observe = chunk => {
  diagnosticText = (diagnosticText + chunk.toString()).slice(-80000);
};
try {
  if (!cli) throw Error('CLI_NOT_CACHED');
  const origin = 'http://localhost:8888';
  const occupied = await fetch(origin, { signal: AbortSignal.timeout(1000) }).then(
    () => true,
    () => false,
  );
  if (occupied) throw Error('PORT_IN_USE');
  child = spawn(process.execPath, [cli, 'dev', '--offline', '--no-open', '--skip-gitignore'], {
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', observe);
  child.stderr.on('data', observe);
  child.on('exit', code => {
    exitCode = code ?? 1;
  });
  let ready = false;
  const deadline = Date.now() + 90000;
  for (; Date.now() < deadline;) {
    if (exitCode !== null) throw Error('LOCAL_SERVER_EXITED');
    const response = await fetch(origin, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (response?.ok) {
      ready = true;
      break;
    }
    await delay(500);
  }
  if (!ready) throw Error('LOCAL_SERVER_TIMEOUT');
  for (const name of ['chat', 'research-search']) {
    const response = await fetch(origin + '/.netlify/functions/' + name, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        name === 'chat'
          ? { message: 'synthetic routing check', consent: true }
          : { topic: 'self-understanding', consent: true },
      ),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    const json = await response.json().catch(() => null);
    const passed = response.status === 401 && json?.error?.code === 'AUTH_REQUIRED';
    report.checks.push({ endpoint: name, httpStatus: response.status, appAuthRequired: passed });
  }
  report.status = report.checks.every(check => check.appAuthRequired) ? 'passed' : 'failed';
} catch (error) {
  report.diagnostics = {
    outputReceived: Boolean(diagnosticText),
    viteSeen: /VITE|vite v|Local:/.test(diagnosticText),
    targetWait: /Waiting for|wait.*port/i.test(diagnosticText),
    databaseWarning: /database|@netlify\/neon/i.test(diagnosticText),
    dependencyError: /cannot find|not found|MODULE_NOT_FOUND/i.test(diagnosticText),
    permissionError: /EACCES|EPERM|permission denied/i.test(diagnosticText),
    gitReadError: /mmap|not a git repository/i.test(diagnosticText),
    addressInUse: /EADDRINUSE|already in use/i.test(diagnosticText),
    functionReady: /Functions server is listening|functions.*loaded/i.test(diagnosticText),
    netlifyReady: /Server now ready|Netlify Dev ready/i.test(diagnosticText),
    processExit: exitCode,
  };
  report.code = [
    'CLI_NOT_CACHED',
    'PORT_IN_USE',
    'LOCAL_SERVER_EXITED',
    'LOCAL_SERVER_TIMEOUT',
  ].includes(error?.message)
    ? error.message
    : 'LOCAL_CHECK_FAILED';
} finally {
  if (child?.pid && exitCode === null) {
    if (process.platform === 'win32')
      await new Promise(resolve => {
        const stop = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        stop.on('error', resolve);
        stop.on('exit', resolve);
      });
    else child.kill('SIGTERM');
  }
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
if (report.status !== 'passed') process.exitCode = 1;
