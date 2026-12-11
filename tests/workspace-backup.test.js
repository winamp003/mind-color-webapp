import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import {
  createWorkspaceBackup,
  verifyWorkspaceBackup,
  includedSource,
} from '../scripts/lib/workspace-backup.mjs';
const sha = data => createHash('sha256').update(data).digest('hex');
// Each fixture lives in its own temporary folder; remove them all when the file finishes.
const temporaryParents = [];
after(() => {
  for (const parent of temporaryParents) rmSync(parent, { recursive: true, force: true });
});
function fixture() {
  const parent = mkdtempSync(join(tmpdir(), 'mind-color-backup-tests-')),
    root = join(parent, 'source'),
    backupRoot = join(parent, 'backups');
  temporaryParents.push(parent);
  mkdirSync(root);
  mkdirSync(backupRoot);
  const inventory = { head: 'a'.repeat(40), files: [], changes: [] };
  const put = (path, value) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
    if (!inventory.files.includes(path)) inventory.files.push(path);
  };
  put('AGENTS.md', '# Instructions\n');
  put('src/main.js', 'export const ready=true;\n');
  put('docs/DEMO_HANDOFF_20261202.md', '# Completed\n');
  const options = {
    root,
    backupRoot,
    inventory,
    stage: 'admin-2a',
    status: 'completed',
    now: new Date('2026-12-03T15:00:00.000Z'),
  };
  return { parent, root, backupRoot, inventory, put, options };
}
function rewriteManifest(output, edit) {
  const path = join(output, 'BACKUP_MANIFEST.json'),
    data = JSON.parse(readFileSync(path, 'utf8'));
  edit(data);
  const bytes = JSON.stringify(data, null, 2) + '\n';
  writeFileSync(path, bytes);
  writeFileSync(join(output, 'BACKUP_MANIFEST.sha256'), sha(bytes) + '\n');
}

test('the licensed worksheet font is backed up exactly while arbitrary fonts remain excluded', () => {
  const f = fixture(),
    path = 'server/assets/fonts/NanumGothic-Regular.ttf';
  const font = readFileSync(
    new URL('../server/assets/fonts/NanumGothic-Regular.ttf', import.meta.url),
  );
  f.put(path, font);
  f.put('server/assets/fonts/unknown.ttf', font);
  const result = createWorkspaceBackup(f.options);
  assert.equal(result.verified, true);
  assert.equal(result.files, 4);
  assert.deepEqual(readFileSync(join(result.output, path)), font);
  assert.equal(includedSource('server/assets/fonts/unknown.ttf'), false);
  assert.equal(existsSync(join(result.output, 'server/assets/fonts/unknown.ttf')), false);
});

test('a replacement font cannot bypass the public binary backup exception', () => {
  const f = fixture();
  f.put('server/assets/fonts/NanumGothic-Regular.ttf', Buffer.from('unverified replacement'));
  assert.throws(
    () => createWorkspaceBackup(f.options),
    error => error.code === 'UNSAFE_SOURCE',
  );
});
test('backup includes modified and untracked sources, instructions and handoff with KST naming', () => {
  const f = fixture();
  f.put('src/new.js', 'export const next=true;');
  f.inventory.changes = [
    { status: ' M', path: 'src/main.js' },
    { status: '??', path: 'src/new.js' },
  ];
  const result = createWorkspaceBackup(f.options);
  assert.equal(result.verified, true);
  assert.equal(result.files, 4);
  assert.match(result.output, /mind-color-admin-2a-completed-20261204-000000-000-KST-/);
  const m = JSON.parse(readFileSync(join(result.output, 'BACKUP_MANIFEST.json'), 'utf8'));
  assert.deepEqual(m.changes, f.inventory.changes);
  for (const row of m.files) {
    assert.equal(row.sourceSha256, row.sha256);
    assert.deepEqual(
      readFileSync(join(result.output, row.path)),
      readFileSync(join(f.root, row.path)),
    );
  }
  assert.equal(verifyWorkspaceBackup(result.output, { backupRoot: f.backupRoot }).verified, true);
});
test('sensitive files and raw data are excluded even when present in the tracked inventory', () => {
  const f = fixture();
  for (const path of [
    '.env.local',
    '.env.example',
    '.admin-target.local.json',
    '.tools/local.js',
    'node_modules/module.js',
    'dist/index.html',
    'test-results/result.json',
    'data/student.json',
    'docs/student-records.md',
    'public/photo.jpg',
    'server/service-account.json',
    'docs/export.csv',
  ])
    f.put(path, 'excluded-value');
  const result = createWorkspaceBackup(f.options);
  assert.equal(result.files, 3);
  for (const path of f.inventory.files.slice(3))
    assert.equal(existsSync(join(result.output, path)), false);
});
test('only the two exact Prettier configuration files join the dotfile allowlist', () => {
  assert.equal(includedSource('.prettierrc.json'), true);
  assert.equal(includedSource('.prettierignore'), true);
  for (const path of [
    '.prettierrc.local.json',
    '.prettierrc.js',
    'src/.prettierrc.json',
    '.env.local',
    '.env.prettier',
    '.admin-target.local.json',
  ])
    assert.equal(includedSource(path), false, path);
});
test('document account identifiers and non-fixture emails are redacted only in copies', () => {
  const f = fixture(),
    id = 'A1'.repeat(14),
    email = ['person', 'school.example.edu'].join('@'),
    text = 'UID ' + id + ' ' + email;
  f.put('AGENTS.md', text);
  const result = createWorkspaceBackup(f.options),
    copy = readFileSync(join(result.output, 'AGENTS.md'), 'utf8');
  assert.equal(readFileSync(join(f.root, 'AGENTS.md'), 'utf8'), text);
  assert.equal(copy.includes(id), false);
  assert.equal(copy.includes(email), false);
  assert.match(copy, /REDACTED_ACCOUNT_ID/);
  assert.equal(result.redactedFiles, 1);
  const m = JSON.parse(readFileSync(join(result.output, 'BACKUP_MANIFEST.json'), 'utf8')),
    row = m.files.find(r => r.path === 'AGENTS.md');
  assert.notEqual(row.sourceSha256, row.sha256);
  assert.deepEqual(row.redactions, { accountIdentifiers: 1, emails: 1 });
});

test('public cost schema keys survive while equal values and arbitrary account IDs remain redacted', () => {
  const f = fixture(),
    account = 'A1'.repeat(14);
  const original = {
    sourceProof: { appSourceUnchangedFromPhase5: true },
    rates: { cacheWrite30mInputPerMillion: 0.125, cacheWrite12hInputPerMillion: 0.25 },
    account,
    accounts: { [account]: 'protected' },
    publicNameAsValue: 'cacheWrite30mInputPerMillion',
    quotedNameAsValue: '"cacheWrite12hInputPerMillion": protected',
  };
  f.put('docs/WORK_STATUS.json', JSON.stringify(original, null, 2) + '\n');
  const result = createWorkspaceBackup(f.options),
    copy = JSON.parse(readFileSync(join(result.output, 'docs/WORK_STATUS.json'), 'utf8'));
  assert.deepEqual(copy.sourceProof, original.sourceProof);
  assert.deepEqual(copy.rates, original.rates);
  assert.equal(copy.account, '[REDACTED_ACCOUNT_ID]');
  assert.equal(copy.accounts['[REDACTED_ACCOUNT_ID]'], 'protected');
  assert.equal(copy.publicNameAsValue, '[REDACTED_ACCOUNT_ID]');
  assert.equal(copy.quotedNameAsValue, '"[REDACTED_ACCOUNT_ID]": protected');
  assert.equal(JSON.stringify(copy).includes(account), false);
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.root, 'docs/WORK_STATUS.json'), 'utf8')),
    original,
  );
  assert.equal(verifyWorkspaceBackup(result.output, { backupRoot: f.backupRoot }).verified, true);
});
test('a secret-shaped input or an unapproved email blocks copying without printing its value', () => {
  for (const value of [
    ['s', 'k', '-'].join('') + 'x'.repeat(40),
    ['person', 'school.example.edu'].join('@'),
  ]) {
    const f = fixture();
    f.put('src/leak.js', JSON.stringify(value));
    assert.throws(
      () => createWorkspaceBackup(f.options),
      error => error.code === 'SENSITIVE_CONTENT' && !error.message.includes(value),
    );
    assert.deepEqual(readdirSync(f.backupRoot), []);
  }
});
test('existing backup names are never overwritten and existing bytes remain intact', () => {
  const f = fixture(),
    options = { ...f.options, randomSuffix: () => 'abcdef' },
    first = createWorkspaceBackup(options),
    before = readFileSync(join(first.output, 'src/main.js'));
  f.put('src/main.js', 'different new source');
  assert.throws(() => createWorkspaceBackup(options), { code: 'BACKUP_EXISTS' });
  assert.deepEqual(readFileSync(join(first.output, 'src/main.js')), before);
});
test('source mutation during copying leaves an incomplete directory and no complete manifest', () => {
  const f = fixture();
  let changed = false;
  assert.throws(
    () =>
      createWorkspaceBackup({
        ...f.options,
        onCopied: () => {
          if (!changed) {
            changed = true;
            f.put('src/main.js', 'changed while copying');
          }
        },
      }),
    { code: 'SOURCE_CHANGED_DURING_BACKUP' },
  );
  const dirs = readdirSync(f.backupRoot);
  assert.equal(dirs.length, 1);
  assert.equal(existsSync(join(f.backupRoot, dirs[0], 'BACKUP_MANIFEST.json')), false);
});
test('deleted tracked sources are recorded while unexpected missing sources fail', () => {
  const f = fixture();
  f.inventory.files.push('src/deleted.js');
  f.inventory.changes.push({ status: ' D', path: 'src/deleted.js' });
  const complete = createWorkspaceBackup(f.options);
  assert.equal(complete.files, 3);
  const g = fixture();
  g.inventory.files.push('src/missing.js');
  assert.throws(() => createWorkspaceBackup(g.options), { code: 'MISSING_PATH' });
});
test('unsafe, absolute, case-colliding and reserved inventory paths are rejected', () => {
  for (const path of [
    '../escape.js',
    'C:/escape.js',
    'src/a:stream.js',
    'src/../escape.js',
    'src/con.js',
    'src/unsafe.',
  ]) {
    const f = fixture();
    f.inventory.files.push(path);
    assert.throws(() => createWorkspaceBackup(f.options), { code: 'UNSAFE_PATH' });
  }
  const f = fixture();
  f.inventory.files.push('SRC/main.js');
  assert.throws(() => createWorkspaceBackup(f.options), { code: 'DUPLICATE_PATH' });
  assert.equal(includedSource('scripts/backup-workspace.mjs'), true);
});
test('a junction in a source parent or backup root cannot redirect a backup', () => {
  const f = fixture(),
    outside = join(f.parent, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'linked.js'), 'synthetic source');
  symlinkSync(outside, join(f.root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  f.inventory.files.push('linked/linked.js'); // Non-source paths are excluded first.
  symlinkSync(
    outside,
    join(f.root, 'src', 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  f.inventory.files.push('src/linked/linked.js');
  assert.throws(() => createWorkspaceBackup(f.options), { code: 'LINK_NOT_ALLOWED' });
  const link = join(f.parent, 'backup-link');
  symlinkSync(f.backupRoot, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => createWorkspaceBackup({ ...f.options, backupRoot: link }), {
    code: 'LINK_NOT_ALLOWED',
  });
});
test('verification detects payload changes, manifest changes and extra files', () => {
  for (const mode of ['payload', 'manifest', 'extra']) {
    const f = fixture(),
      result = createWorkspaceBackup(f.options);
    if (mode === 'payload') writeFileSync(join(result.output, 'src/main.js'), 'tampered');
    if (mode === 'manifest') writeFileSync(join(result.output, 'BACKUP_MANIFEST.json'), '{}');
    if (mode === 'extra') writeFileSync(join(result.output, 'unexpected.txt'), 'extra');
    assert.throws(() => verifyWorkspaceBackup(result.output, { backupRoot: f.backupRoot }), {
      code:
        mode === 'payload'
          ? 'COPY_HASH_MISMATCH'
          : mode === 'manifest'
            ? 'MANIFEST_HASH_MISMATCH'
            : 'UNEXPECTED_BACKUP_FILE',
    });
  }
});
test('verification rejects path traversal even with a recomputed manifest checksum', () => {
  const f = fixture(),
    result = createWorkspaceBackup(f.options);
  rewriteManifest(result.output, m => {
    m.files[0].path = '../escape.md';
  });
  assert.throws(() => verifyWorkspaceBackup(result.output, { backupRoot: f.backupRoot }), {
    code: 'UNSAFE_PATH',
  });
  assert.throws(() => verifyWorkspaceBackup(f.root, { backupRoot: f.backupRoot }), {
    code: 'UNSAFE_BACKUP_LOCATION',
  });
});
test('stale or failed test evidence is preserved accurately without blocking a progress backup', () => {
  const f = fixture(),
    path = 'test-results/synthetic/summary.json';
  f.put(
    path,
    JSON.stringify({
      exitCode: 1,
      sourceHashes: { 'src/main.js': sha(Buffer.from('previous source')) },
      finishedAt: '2026-12-03T10:00:00Z',
    }),
  );
  f.put(
    'docs/WORK_STATUS.json',
    JSON.stringify({ testEvidence: [{ path, counts: { total: 1, raw: 'never-copy-this' } }] }),
  );
  const result = createWorkspaceBackup({ ...f.options, status: 'failed' }),
    m = JSON.parse(readFileSync(join(result.output, 'BACKUP_MANIFEST.json'), 'utf8'));
  assert.equal(m.evidence.runs[0].exitCode, 1);
  assert.equal(m.evidence.runs[0].sourceMatches, false);
  assert.deepEqual(m.evidence.runs[0].recordedCounts, { total: 1 });
  assert.equal(existsSync(join(result.output, path)), false);
});
