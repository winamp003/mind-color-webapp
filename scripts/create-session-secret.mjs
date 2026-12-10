import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
export function createLocalSessionSecret({ root = process.cwd() } = {}) {
  const base = fs.realpathSync(root),
    file = path.join(base, '.env.server.local');
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (stat?.isSymbolicLink()) throw Error('Local secret file must not be a symbolic link.');
  let source = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const matches = [...source.matchAll(/^[ \t]*(?:export[ \t]+)?CHAT_SESSION_SECRET[ \t]*=(.*)$/gm)];
  if (matches.length > 1) throw Error('Resolve duplicate session secret entries locally.');
  const existing = parseEnv(source).CHAT_SESSION_SECRET;
  if (typeof existing === 'string' && existing.trim())
    return { written: false, existingSecretPreserved: true, valuePrinted: false };
  if (matches.length && !/^(?:[ \t]*(?:""|'')?[ \t]*)(?:#.*)?$/.test(matches[0][1]))
    throw Error('Resolve malformed session secret entry locally.');
  const entry = 'CHAT_SESSION_SECRET=' + randomBytes(32).toString('base64url'),
    newline = source.includes('\r\n') ? '\r\n' : '\n';
  if (matches.length)
    source =
      source.slice(0, matches[0].index) +
      entry +
      source.slice(matches[0].index + matches[0][0].length);
  else source += (source && !source.endsWith('\n') ? newline : '') + entry + newline;
  fs.writeFileSync(file, source, { encoding: 'utf8', mode: 0o600 });
  return { written: true, existingSecretPreserved: true, valuePrinted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(createLocalSessionSecret()));
  } catch {
    console.log(
      JSON.stringify({
        written: false,
        reason: 'LOCAL_SECRET_FILE_REQUIRES_REVIEW',
        valuePrinted: false,
      }),
    );
    process.exitCode = 1;
  }
}
