import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  lstatSync,
  realpathSync,
  existsSync,
  mkdirSync,
} from 'node:fs';
import { resolve, relative, dirname, basename, isAbsolute, parse, sep } from 'node:path';

export const BACKUP_ROOT = 'C:/Dev/mind-color-backups';
const states = new Set(['before', 'in-progress', 'completed', 'failed']);
const rootFiles = new Set([
  'AGENTS.md',
  'README.md',
  '.gitignore',
  '.vercelignore',
  '.prettierrc.json',
  '.prettierignore',
  'package.json',
  'package-lock.json',
  'firebase.json',
  'firestore.indexes.json',
  'firestore.rules',
  'index.html',
  'netlify.toml',
  'vercel.json',
  'vite.config.js',
  'playwright.config.js',
  'playwright.firebase.config.js',
  'playwright.production.config.js',
]);
const sourceDirs = new Set([
  'src',
  'server',
  'api',
  'netlify',
  'scripts',
  'tests',
  'docs',
  'public',
]);
const codeExtensions = /\.(?:js|mjs|md|css|html|toml|rules|svg)$/i;
// One licensed, immutable public font required to reproduce Korean worksheet PDFs.
// Never accept arbitrary binary files or a different font at this path.
const binarySources = new Map([
  [
    'server/assets/fonts/NanumGothic-Regular.ttf',
    '76f45ef4a6bcff344c837c95a7dcc26e017e38b5846d5ae0cdcb5b86be2e2d31',
  ],
]);
const publicWorkStatusKeys = new Set([
  'appSourceUnchangedFromPhase5',
  'cacheWrite30mInputPerMillion',
  'cacheWrite12hInputPerMillion',
]);
const blocked =
  /(^|\/)(?:\.[^/]+|node_modules|dist|test-results|playwright-report|coverage|logs?|data|datasets?|exports?|uploads?|photos?|privateRecords|student[-_](?:data|records|roster|photos))(?:\/|$)|(?:^|\/)(?:[^/]*(?:credential|service[-_]?account|adminsdk|api[-_]?key)[^/]*|[^/]+\.(?:pem|key|p12|pfx|token|secret|log|csv|pdf|png|jpe?g|webp|gif|zip))$/i;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => {
  throw Object.assign(Error(code), { code });
};
function inside(root, target) {
  const p = relative(root, target);
  return p === '' || (!p.startsWith('..' + sep) && p !== '..' && !isAbsolute(p));
}
function safePath(path) {
  if (
    typeof path !== 'string' ||
    !path ||
    isAbsolute(path) ||
    path.includes('\\') ||
    path.includes(':') ||
    /[\u0000-\u001f\u007f]/.test(path)
  )
    fail('UNSAFE_PATH');
  const parts = path.split('/');
  if (
    parts.some(
      p =>
        !p ||
        p === '.' ||
        p === '..' ||
        /[. ]$/.test(p) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
    )
  )
    fail('UNSAFE_PATH');
  return path;
}
function noLinks(path) {
  const full = resolve(path),
    anchor = parse(full).root;
  let current = anchor;
  for (const part of full.slice(anchor.length).split(sep).filter(Boolean)) {
    current = resolve(current, part);
    if (!existsSync(current)) fail('MISSING_PATH');
    if (lstatSync(current).isSymbolicLink()) fail('LINK_NOT_ALLOWED');
  }
  return realpathSync(full);
}
function sourceFile(root, path) {
  safePath(path);
  const p = resolve(root, path);
  if (!inside(root, p) || !inside(realpathSync(root), noLinks(p)) || !lstatSync(p).isFile())
    fail('UNSAFE_SOURCE');
  return p;
}
export function includedSource(path) {
  safePath(path);
  if (binarySources.has(path)) return true;
  if (rootFiles.has(path)) return true;
  if (
    /(?:^|\/)(?:student[-_](?:data|records|roster|photos)|private[-_]student|학생.*(?:개인정보|명단|개인기록|사진))[^/]*(?:\/|$)/i.test(
      path,
    )
  )
    return false;
  if (blocked.test(path) || !sourceDirs.has(path.split('/')[0])) return false;
  return codeExtensions.test(path) || path === 'docs/WORK_STATUS.json';
}
function privateText(bytes, path) {
  if (binarySources.has(path)) {
    if (hash(bytes) !== binarySources.get(path)) fail('UNSAFE_SOURCE');
    return { bytes, redactions: { accountIdentifiers: 0, emails: 0 } };
  }
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) fail('NON_TEXT_SOURCE');
  // Boundaries avoid matching ordinary words such as disk-space in a URL.
  if (
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|(?:^|[^A-Za-z0-9_-])sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{24,}|ya29\.[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{30,}/m.test(
      text,
    )
  )
    fail('SENSITIVE_CONTENT');
  let output = text;
  const redactions = { accountIdentifiers: 0, emails: 0 };
  const document = path === 'AGENTS.md' || path.startsWith('docs/');
  if (document)
    output = output.replace(/\b[A-Za-z0-9]{28}\b/g, (value, offset, source) => {
      // These fixed public schema keys happen to have the same shape as an Auth
      // UID. Preserve keys only; equal strings in values still require redaction.
      if (
        path === 'docs/WORK_STATUS.json' &&
        publicWorkStatusKeys.has(value) &&
        source[offset - 1] === '"' &&
        source[offset - 2] !== '\\' &&
        /^"\s*:/.test(source.slice(offset + value.length))
      )
        return value;
      if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return value;
      redactions.accountIdentifiers++;
      return '[REDACTED_ACCOUNT_ID]';
    });
  output = output.replace(
    /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g,
    value => {
      // This fixed negative URL fixture uses a literal placeholder, not a person.
      if (
        path === 'tests/live-chat-validator.test.js' &&
        /^(?:pass|password|secret)@/.test(value) &&
        text.includes('https://user:' + value)
      )
        return value;
      const domain = value.split('@').at(-1).toLowerCase();
      const fixture =
        /(?:^|\.)(?:example\.(?:com|org|net)|[^.]+\.(?:test|invalid|example))$/.test(domain) ||
        /^(?:example|fixture|demo-mind-color|project|test-project|synthetic-project)\.iam\.gserviceaccount\.com$/.test(
          domain,
        );
      if (fixture) return value;
      if (!document) fail('SENSITIVE_CONTENT');
      redactions.emails++;
      return '[REDACTED_EMAIL]';
    },
  );
  return { bytes: Buffer.from(output, 'utf8'), redactions };
}
export function gitInventory(root) {
  const git = args =>
    execFileSync('git', ['--no-optional-locks', ...args], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const files = [
    ...new Set([
      ...git(['ls-files', '-z']).split('\0'),
      ...git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0'),
    ]),
  ].filter(Boolean);
  const entries = git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])
      .split('\0')
      .filter(Boolean),
    changes = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i],
      status = entry.slice(0, 2),
      path = entry.slice(3);
    safePath(path);
    const change = { status, path };
    if (/[RC]/.test(status)) {
      change.previousPath = entries[++i];
      safePath(change.previousPath);
    }
    changes.push(change);
  }
  return { head: git(['rev-parse', 'HEAD']).trim(), files, changes };
}
function timestamp(now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map(p => [p.type, p.value]),
  );
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}-${String(now.getUTCMilliseconds()).padStart(3, '0')}-KST`;
}
function runEvidence(root) {
  const statePath = resolve(root, 'docs/WORK_STATUS.json');
  if (!existsSync(statePath)) return { state: 'not-configured', runs: [] };
  const state = JSON.parse(readFileSync(statePath, 'utf8')),
    runs = [];
  for (const entry of state.testEvidence || []) {
    safePath(entry.path);
    if (!entry.path.startsWith('test-results/') || !entry.path.endsWith('/summary.json'))
      fail('UNSAFE_EVIDENCE');
    const file = sourceFile(root, entry.path),
      bytes = readFileSync(file),
      data = JSON.parse(bytes.toString('utf8'));
    if (
      !data.sourceHashes ||
      typeof data.sourceHashes !== 'object' ||
      !Number.isInteger(data.exitCode)
    )
      fail('INVALID_EVIDENCE');
    const verified = [];
    let changedSources = 0;
    for (const [path, sha256] of Object.entries(data.sourceHashes)) {
      if (!includedSource(path) || (!codeExtensions.test(path) && !rootFiles.has(path)))
        fail('INVALID_EVIDENCE');
      if (!/^[a-f0-9]{64}$/.test(sha256)) fail('INVALID_EVIDENCE');
      if (!existsSync(resolve(root, path)) || hash(readFileSync(sourceFile(root, path))) !== sha256)
        changedSources++;
      verified.push({ path, sha256 });
    }
    if (!verified.length) fail('INVALID_EVIDENCE');
    const recordedCounts = Object.fromEntries(
      Object.entries(entry.counts || {}).filter(
        ([key, value]) =>
          ['unit', 'browser', 'rules', 'firebase', 'total'].includes(key) &&
          Number.isSafeInteger(value) &&
          value >= 0 &&
          value < 100000,
      ),
    );
    const time = data.finishedAt || data.startedAt;
    runs.push({
      path: entry.path,
      summarySha256: hash(bytes),
      exitCode: data.exitCode,
      sourceMatches: changedSources === 0,
      changedSourceCount: changedSources,
      sourceFingerprints: verified,
      recordedCounts,
      executedAt:
        typeof time === 'string' && time.length <= 64 && Number.isFinite(Date.parse(time))
          ? new Date(time).toISOString()
          : null,
    });
  }
  return { state: 'verified-previous-runs', runs };
}
export function createWorkspaceBackup({
  root = process.cwd(),
  backupRoot = BACKUP_ROOT,
  stage,
  status,
  inventory,
  now = new Date(),
  onCopied = () => {},
  randomSuffix = () => randomBytes(3).toString('hex'),
} = {}) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stage || '') || stage.length > 64 || !states.has(status))
    fail('INVALID_OPTIONS');
  root = resolve(root);
  noLinks(root);
  backupRoot = resolve(backupRoot);
  if (inside(root, backupRoot)) fail('BACKUP_INSIDE_SOURCE');
  if (!existsSync(backupRoot)) fail('BACKUP_ROOT_MISSING');
  noLinks(backupRoot);
  const snapshot = inventory || gitInventory(root),
    seen = new Set(),
    prepared = [],
    excluded = { count: 0 };
  const removed = new Set(snapshot.changes.filter(c => c.status.includes('D')).map(c => c.path));
  for (const path of snapshot.files) {
    safePath(path);
    const key = path.toLowerCase();
    if (seen.has(key)) fail('DUPLICATE_PATH');
    seen.add(key);
    if (!includedSource(path)) {
      excluded.count++;
      continue;
    }
    const full = resolve(root, path);
    if (!existsSync(full) && removed.has(path)) continue;
    const source = readFileSync(sourceFile(root, path));
    if (source.length > 8 * 1024 * 1024) fail('SOURCE_SIZE_LIMIT');
    let transformed;
    try {
      transformed = privateText(source, path);
    } catch (error) {
      error.sourcePath = path;
      throw error;
    }
    prepared.push({
      path,
      sourceSha256: hash(source),
      bytes: transformed.bytes,
      redactions: transformed.redactions,
    });
  }
  if (
    prepared.length > 3000 ||
    prepared.reduce((sum, row) => sum + row.bytes.length, 0) > 64 * 1024 * 1024
  )
    fail('SOURCE_SIZE_LIMIT');
  for (const change of snapshot.changes)
    if (
      includedSource(change.path) &&
      !removed.has(change.path) &&
      !prepared.some(row => row.path === change.path)
    )
      fail('CHANGED_SOURCE_MISSING');
  const suffix = randomSuffix();
  if (!/^[a-f0-9]{6}$/.test(suffix)) fail('INVALID_OPTIONS');
  const evidence = runEvidence(root),
    name = `mind-color-${stage}-${status}-${timestamp(now)}-${suffix}`,
    output = resolve(backupRoot, name);
  if (existsSync(output)) fail('BACKUP_EXISTS');
  mkdirSync(output);
  const manifest = {
    schemaVersion: 1,
    project: basename(root),
    stage,
    status,
    createdAtUTC: now.toISOString(),
    timeZone: 'Asia/Seoul',
    directoryName: name,
    head: snapshot.head,
    changes: snapshot.changes.map(c =>
      includedSource(c.path)
        ? {
            status: c.status,
            path: c.path,
            ...(c.previousPath && includedSource(c.previousPath)
              ? { previousPath: c.previousPath }
              : {}),
          }
        : { status: c.status, path: '[EXCLUDED_SENSITIVE_PATH]' },
    ),
    excluded,
    privacyPolicy:
      'Source allowlist; environment/credentials/data/media/logs/test output excluded; document account IDs and non-fixture emails redacted; suspicious secrets block completion.',
    evidence,
    files: [],
  };
  for (const row of prepared) {
    const target = resolve(output, row.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, row.bytes, { flag: 'wx' });
    if (hash(readFileSync(target)) !== hash(row.bytes)) fail('COPY_HASH_MISMATCH');
    manifest.files.push({
      path: row.path,
      bytes: row.bytes.length,
      sourceSha256: row.sourceSha256,
      sha256: hash(row.bytes),
      redactions: row.redactions,
    });
    onCopied(row.path);
  }
  for (const row of prepared)
    if (hash(readFileSync(sourceFile(root, row.path))) !== row.sourceSha256)
      fail('SOURCE_CHANGED_DURING_BACKUP');
  if (!inventory) {
    const after = gitInventory(root);
    if (JSON.stringify(snapshot) !== JSON.stringify(after)) fail('GIT_CHANGED_DURING_BACKUP');
  }
  const serialized = JSON.stringify(manifest, null, 2) + '\n';
  writeFileSync(resolve(output, 'BACKUP_MANIFEST.json'), serialized, { flag: 'wx' });
  writeFileSync(resolve(output, 'BACKUP_MANIFEST.sha256'), hash(Buffer.from(serialized)) + '\n', {
    flag: 'wx',
  });
  const checked = verifyWorkspaceBackup(output, { backupRoot });
  return {
    ...checked,
    output,
    stage,
    status,
    redactedFiles: manifest.files.filter(
      row => row.redactions.accountIdentifiers || row.redactions.emails,
    ).length,
  };
}
export function verifyWorkspaceBackup(folder, { backupRoot = BACKUP_ROOT } = {}) {
  folder = resolve(folder);
  backupRoot = resolve(backupRoot);
  noLinks(backupRoot);
  if (folder === backupRoot || !inside(backupRoot, folder) || dirname(folder) !== backupRoot)
    fail('UNSAFE_BACKUP_LOCATION');
  noLinks(folder);
  const bytes = readFileSync(sourceFile(folder, 'BACKUP_MANIFEST.json')),
    expected = readFileSync(sourceFile(folder, 'BACKUP_MANIFEST.sha256'), 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(expected) || hash(bytes) !== expected) fail('MANIFEST_HASH_MISMATCH');
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (
    manifest.schemaVersion !== 1 ||
    !states.has(manifest.status) ||
    !Array.isArray(manifest.files) ||
    manifest.directoryName !== basename(folder) ||
    manifest.files.length > 3000
  )
    fail('INVALID_MANIFEST');
  const paths = new Set(),
    actual = [];
  for (const row of manifest.files) {
    safePath(row.path);
    const key = row.path.toLowerCase();
    if (
      paths.has(key) ||
      !includedSource(row.path) ||
      !Number.isSafeInteger(row.bytes) ||
      row.bytes < 0 ||
      !/^[a-f0-9]{64}$/.test(row.sha256)
    )
      fail('INVALID_MANIFEST');
    paths.add(key);
    const file = sourceFile(folder, row.path),
      data = readFileSync(file);
    if (data.length !== row.bytes || hash(data) !== row.sha256) fail('COPY_HASH_MISMATCH');
    if (binarySources.has(row.path) && hash(data) !== binarySources.get(row.path))
      fail('UNSAFE_SOURCE');
  }
  function walk(dir, prefix = '') {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix + item.name;
      noLinks(resolve(dir, item.name));
      if (item.isDirectory()) walk(resolve(dir, item.name), path + '/');
      else actual.push(path);
    }
  }
  walk(folder);
  if (
    actual.length !== manifest.files.length + 2 ||
    actual.some(
      p =>
        !['BACKUP_MANIFEST.json', 'BACKUP_MANIFEST.sha256'].includes(p) &&
        !paths.has(p.toLowerCase()),
    )
  )
    fail('UNEXPECTED_BACKUP_FILE');
  return {
    verified: true,
    files: manifest.files.length,
    metadataFiles: 2,
    manifestSha256: expected,
  };
}
