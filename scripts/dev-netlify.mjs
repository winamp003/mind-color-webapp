import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
export const LOCAL_NETLIFY_ARGS = Object.freeze([
  '--yes',
  'netlify-cli@27.20.1',
  'dev',
  '--offline',
  '--no-open',
  '--skip-gitignore',
]);
export function localNetlifyCommand({ platform = process.platform, env = process.env } = {}) {
  const childEnv = {
    ...env,
    NETLIFY_DEV: 'true',
    VITE_API_PROVIDER: 'netlify',
    DEBUG: '',
    PWDEBUG: '',
    NODE_DEBUG: '',
    NO_UPDATE_NOTIFIER: '1',
  };
  delete childEnv.NODE_OPTIONS;
  return platform === 'win32'
    ? {
        command: env.ComSpec || env.COMSPEC || 'cmd.exe',
        args: ['/d', '/s', '/c', 'npx.cmd ' + LOCAL_NETLIFY_ARGS.join(' ')],
        options: { env: childEnv, windowsHide: true, stdio: 'inherit', shell: false },
      }
    : {
        command: 'npx',
        args: [...LOCAL_NETLIFY_ARGS],
        options: { env: childEnv, windowsHide: true, stdio: 'inherit', shell: false },
      };
}
export function startLocalNetlify({
  spawnImpl = spawn,
  platform = process.platform,
  env = process.env,
} = {}) {
  const { command, args, options } = localNetlifyCommand({ platform, env });
  const child = spawnImpl(command, args, options);
  child.on('error', () => {
    process.stderr.write(
      'Local Netlify CLI could not start. Check Node.js, npm, and registry access.\n',
    );
    process.exitCode = 1;
  });
  child.on('exit', code => {
    process.exitCode = code ?? 1;
  });
  return child;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) startLocalNetlify();
