import { createWorkspaceBackup, verifyWorkspaceBackup } from './lib/workspace-backup.mjs';

const args = process.argv.slice(2);
try {
  let result;
  if (args.length === 2 && args[0] === '--verify')
    result = { ...verifyWorkspaceBackup(args[1]), output: args[1] };
  else if (args.length === 4 && args[0] === '--stage' && args[2] === '--status')
    result = createWorkspaceBackup({ stage: args[1], status: args[3] });
  else
    throw Object.assign(
      Error(
        'Use --stage <stage> --status before|in-progress|completed|failed, or --verify <folder>.',
      ),
      { code: 'INVALID_OPTIONS' },
    );
  console.log(JSON.stringify(result));
} catch (error) {
  // Never print source, credentials, an upstream error, or an exception stack.
  const allowed = new Set([
    'INVALID_OPTIONS',
    'UNSAFE_PATH',
    'MISSING_PATH',
    'LINK_NOT_ALLOWED',
    'UNSAFE_SOURCE',
    'NON_TEXT_SOURCE',
    'SENSITIVE_CONTENT',
    'BACKUP_INSIDE_SOURCE',
    'BACKUP_ROOT_MISSING',
    'DUPLICATE_PATH',
    'SOURCE_SIZE_LIMIT',
    'CHANGED_SOURCE_MISSING',
    'BACKUP_EXISTS',
    'COPY_HASH_MISMATCH',
    'SOURCE_CHANGED_DURING_BACKUP',
    'GIT_CHANGED_DURING_BACKUP',
    'UNSAFE_BACKUP_LOCATION',
    'MANIFEST_HASH_MISMATCH',
    'INVALID_MANIFEST',
    'UNEXPECTED_BACKUP_FILE',
    'UNSAFE_EVIDENCE',
    'INVALID_EVIDENCE',
    'TEST_SOURCE_CHANGED',
  ]);
  console.error(
    JSON.stringify({
      verified: false,
      code: allowed.has(error?.code) ? error.code : 'BACKUP_FAILED',
      ...(error?.sourcePath ? { file: error.sourcePath } : {}),
      completed: false,
    }),
  );
  process.exitCode = 1;
}
