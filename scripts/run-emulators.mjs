import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve, delimiter } from 'node:path';
const mode = process.argv[2] || 'all';
if (!['rules', 'all', 'start', 'photo-webkit'].includes(mode))
  throw new Error('Use rules, all, start, or photo-webkit.');
// Firebase CLI debug logging can include child environment values. Forward runtime
// paths only; never forward credentials or a supplied password into its logger.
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
  'java_home',
  'node_use_system_ca',
  'node_extra_ca_certs',
]);
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => runtimeKeys.has(key.toLowerCase())),
);
env.FIREBASE_CLI_DISABLE_MOTD = 'true';
env.NO_UPDATE_NOTIFIER = '1';
env.CI = 'true';
env.GCLOUD_PROJECT = 'demo-mind-color';
const javaRoot = resolve('.tools/java');
if (existsSync(javaRoot)) {
  const folder = readdirSync(javaRoot, { withFileTypes: true }).find(
    entry => entry.isDirectory() && existsSync(resolve(javaRoot, entry.name, 'bin/java.exe')),
  );
  if (folder) {
    const currentPath = process.env.PATH || process.env.Path || '';
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
    env.JAVA_HOME = resolve(javaRoot, folder.name);
    env.PATH = resolve(env.JAVA_HOME, 'bin') + delimiter + currentPath;
  }
}
const cli = resolve('node_modules/firebase-tools/lib/bin/firebase.js');
const args = [
  cli,
  mode === 'start' ? 'emulators:start' : 'emulators:exec',
  '--project',
  'demo-mind-color',
  '--only',
  'auth,firestore',
];
if (mode !== 'start')
  args.push(
    mode === 'rules'
      ? 'node --test tests/rules/firestore.test.js'
      : mode === 'photo-webkit'
        ? 'node scripts/test-emulated.mjs photo-webkit'
        : 'node scripts/test-emulated.mjs',
  );
const child = spawn(process.execPath, args, { stdio: 'inherit', env });
child.on('error', () => {
  console.error('Could not start the local Firebase CLI. Run npm ci and check Java 21+.');
  process.exitCode = 1;
});
child.on('exit', code => {
  process.exitCode = code ?? 1;
});
