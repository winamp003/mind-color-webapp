/** Trusted local operator commands. No passwords, tokens or credentials are printed. */
import fs from 'node:fs';
import { loadEnv } from 'vite';
import { configureLocalApprovalEnvironment } from '../server/local-admin-environment.mjs';
import { firebaseApprovalDependencies } from '../server/user-approval-firebase.mjs';
import {
  requireCurrentAdmin,
  listPendingUsers,
  approvePendingUser,
  verifyPendingApproval,
  ApprovalError,
} from '../server/user-approval-core.mjs';
const emit = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n');
try {
  const root = process.cwd(),
    web = loadEnv('development', root, 'VITE_FIREBASE_');
  configureLocalApprovalEnvironment(root, web);
  const actor = JSON.parse(
    fs.readFileSync('.admin-target.local.json', 'utf8').replace(/^\uFEFF/, ''),
  );
  if (actor.projectId !== web.VITE_FIREBASE_PROJECT_ID) throw Error();
  const deps = firebaseApprovalDependencies(),
    identity = { uid: actor.uid, role: 'admin' };
  const actorRecord = await requireCurrentAdmin(deps, identity);
  if (
    typeof actor.email !== 'string' ||
    actor.email.trim().toLowerCase() !== String(actorRecord.email || '').toLowerCase()
  )
    throw Error();
  const args = process.argv.slice(2),
    options = {};
  const flags = new Set([
    '--list',
    '--approve',
    '--inspect',
    '--verify',
    '--uid',
    '--role',
    '--review',
    '--confirm-uid',
    '--cursor',
  ]);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!flags.has(flag) || Object.hasOwn(options, flag)) throw Error();
    if (['--list', '--approve', '--inspect', '--verify'].includes(flag)) options[flag] = true;
    else {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error();
      options[flag] = args[++i];
    }
  }
  const modes = ['--list', '--approve', '--inspect', '--verify'].filter(flag => options[flag]);
  if (modes.length > 1) throw Error();
  const action = modes[0] || '--list';
  if (action === '--list') {
    const result = await listPendingUsers(deps, identity, options['--cursor']);
    emit({
      mode: 'list',
      users: result.users.map(user => ({
        ...user,
        email: user.email[0] + '***@' + user.email.split('@')[1],
        displayName: undefined,
      })),
      cursor: result.cursor,
      writePerformed: false,
    });
  } else if (action === '--inspect') {
    const user = await deps.getUser(options['--uid']);
    emit({
      mode: 'inspect',
      uid: user.uid,
      email: user.email ? user.email[0] + '***@' + user.email.split('@')[1] : null,
      role: ['student', 'teacher', 'admin'].includes(user.customClaims?.role)
        ? user.customClaims.role
        : null,
      disabled: user.disabled,
      writePerformed: false,
    });
  } else if (action === '--verify') {
    emit({ mode: 'verify', ...(await verifyPendingApproval(deps, identity, options['--uid'])) });
  } else {
    const uid = options['--uid'];
    if (
      options['--confirm-uid'] !== uid ||
      !['student', 'teacher'].includes(options['--role']) ||
      !options['--review']
    )
      throw Error();
    const user = await deps.getUser(uid);
    const result = await approvePendingUser(deps, identity, {
      uid,
      email: user.email,
      role: options['--role'],
      review: options['--review'],
      confirmedUid: options['--confirm-uid'],
    });
    emit({ mode: 'approve', ...result });
  }
} catch (error) {
  emit({
    status: 'not-completed',
    code:
      error instanceof ApprovalError ? error.code : 'OPERATOR_CONFIGURATION_OR_PERMISSION_REQUIRED',
    ...(error.applied !== undefined ? { applied: error.applied } : {}),
  });
  process.exitCode = 1;
}
