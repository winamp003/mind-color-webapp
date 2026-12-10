import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_TOKEN_BYTES = 8192;
const HEX64 = /^[a-f0-9]{64}$/;
const PROJECT_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const LOCAL_REQUEST_ORIGIN = 'https://mind-color-research.local';
const ADMIN_ERROR_CODES = new Set([
  'AUTH_REQUIRED',
  'ADMIN_REQUIRED',
  'INVALID_REQUEST',
  'INVALID_PAPER',
  'INVALID_PDF',
  'RIGHTS_REQUIRED',
  'REQUEST_TOO_LARGE',
  'WRITES_DISABLED',
  'NOT_CONFIGURED',
  'CATALOG_LIMIT',
  'PAPER_NOT_FOUND',
  'VERSION_CONFLICT',
  'PAPER_BUSY',
  'CLEANUP_REQUIRED',
  'INVALID_PAPER_STATE',
  'PROVIDER_UNAVAILABLE',
  'INDEX_FAILED',
  'SERVER_UNAVAILABLE',
  'CORPUS_VERSION_CONFLICT',
  'PDF_APPROVAL_REQUIRED',
]);
class RegistrationError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = code => {
  throw new RegistrationError(code);
};
const digest = value => createHash('sha256').update(value).digest('hex');

function parseArguments(args) {
  const valueFlags = new Set(['--pdf-dir', '--confirm-review']);
  const flags = new Set(['--plan', '--apply', ...valueFlags]);
  const options = new Map();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (!flags.has(flag) || options.has(flag)) fail('INVALID_ARGUMENTS');
    if (!valueFlags.has(flag)) {
      options.set(flag, true);
      continue;
    }
    const value = args[++index];
    if (typeof value !== 'string' || !value || value.startsWith('--')) fail('INVALID_ARGUMENTS');
    options.set(flag, value);
  }
  const apply = options.has('--apply'),
    review = options.get('--confirm-review');
  if ((apply && options.has('--plan')) || (!apply && review) || !options.has('--pdf-dir'))
    fail('INVALID_ARGUMENTS');
  return { apply, review, directory: options.get('--pdf-dir') };
}

function inside(directory, target) {
  const relative = path.relative(directory, target);
  return (
    !relative ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
  );
}

function externalPath(value, root, code) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || inside(root, path.resolve(value)))
    fail(code);
  let resolved;
  try {
    resolved = realpathSync(value);
  } catch {
    fail(code);
  }
  if (inside(root, resolved)) fail(code);
  return resolved;
}

function boundedBytes(file, maximum, code) {
  let fd;
  try {
    if (!lstatSync(file).isFile()) fail(code);
    fd = openSync(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > maximum) fail(code);
    const data = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < data.length) {
      const count = readSync(fd, data, size, data.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size !== info.size) fail(code);
    return data.subarray(0, size);
  } catch {
    fail(code);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function configuration(env, apply) {
  const project = env.FIREBASE_PROJECT_ID?.trim(),
    store = env.VECTOR_STORE_ID?.trim();
  if (!project || !PROJECT_PATTERN.test(project) || project.startsWith('demo-'))
    fail('FIREBASE_PROJECT_REQUIRED');
  if (
    env.FIREBASE_AUTH_EMULATOR_HOST ||
    env.FIRESTORE_EMULATOR_HOST ||
    env.VITE_FIREBASE_USE_EMULATORS === 'true'
  )
    fail('EMULATOR_NOT_ALLOWED');
  for (const name of ['VITE_FIREBASE_PROJECT_ID', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    const otherwise = env[name]?.trim();
    if (otherwise && otherwise !== project) fail('FIREBASE_PROJECT_MISMATCH');
  }
  if ((apply || store) && !/^vs_[A-Za-z0-9_-]{1,125}$/.test(store || ''))
    fail('VECTOR_STORE_REQUIRED');
  return { project, store };
}

async function approvedBatch({ env, directory, root, corpus }) {
  const { RESEARCH_SOURCES, readResearchApprovals, authorizeCorpusUpload } = corpus;
  let approved;
  try {
    approved = await readResearchApprovals(env);
  } catch {
    fail('RESEARCH_APPROVALS_INVALID');
  }
  const location = externalPath(directory, root, 'PDF_DIRECTORY_MUST_BE_OUTSIDE_REPOSITORY');
  let names;
  try {
    names = readdirSync(location);
  } catch {
    fail('PDF_DIRECTORY_REQUIRED');
  }
  const expected = RESEARCH_SOURCES.map(({ id }) => id + '.pdf');
  if (
    expected.length !== 3 ||
    new Set(expected).size !== 3 ||
    RESEARCH_SOURCES.some(({ id }) => !/^[a-z0-9][a-z0-9_-]{0,80}$/.test(id))
  )
    fail('INVALID_CORPUS');
  if (names.length !== expected.length || expected.some(name => !names.includes(name)))
    fail('EXACT_PDF_SET_REQUIRED');
  const files = [];
  for (const source of RESEARCH_SOURCES) {
    const approval = Object.hasOwn(approved, source.id) ? approved[source.id] : null;
    if (
      !approval ||
      !HEX64.test(approval.sha256) ||
      typeof approval.version !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(approval.version) ||
      approval.edition !== source.edition
    )
      fail('PDF_APPROVAL_REQUIRED');
    const file = externalPath(
      path.join(location, source.id + '.pdf'),
      root,
      'PDF_FILE_MUST_BE_OUTSIDE_REPOSITORY',
    );
    if (!inside(location, file)) fail('PDF_OUTSIDE_DIRECTORY');
    const pdf = boundedBytes(file, MAX_PDF_BYTES, 'INVALID_PDF_FILE');
    if (
      !/^%PDF-(?:1\.[0-7]|2\.0)(?:\r|\n)/.test(pdf.subarray(0, 12).toString('latin1')) ||
      !/%%EOF[\x00\t\r\n\f ]*$/.test(pdf.subarray(-1024).toString('latin1'))
    )
      fail('INVALID_PDF_FILE');
    const sha256 = digest(pdf);
    if (sha256 !== approval.sha256) fail('PDF_HASH_MISMATCH');
    let authorized;
    try {
      authorized = await authorizeCorpusUpload(source.paper, pdf, env);
    } catch {
      fail('PDF_APPROVAL_REQUIRED');
    }
    if (
      authorized?.id !== source.id ||
      authorized.sha256 !== sha256 ||
      authorized.paper?.sourceVersion !== approval.version ||
      authorized.paper?.edition !== approval.edition
    )
      fail('PDF_APPROVAL_REQUIRED');
    files.push({
      id: source.id,
      version: approval.version,
      edition: approval.edition,
      sha256,
      paper: source.paper,
      pdf,
    });
  }
  return files;
}

function reviewBatch(config, files) {
  return digest(
    JSON.stringify({
      purpose: 'mind-color-research-registration-v1',
      project: config.project,
      store: config.store,
      sources: files.map(({ id, version, edition, sha256, paper }) => ({
        id,
        version,
        edition,
        sha256,
        paper,
      })),
    }),
  );
}

function readLocalToken(value, root) {
  const file = externalPath(value, root, 'ADMIN_TOKEN_FILE_MUST_BE_OUTSIDE_REPOSITORY');
  const token = boundedBytes(file, MAX_TOKEN_BYTES, 'INVALID_ADMIN_TOKEN_FILE')
    .toString('utf8')
    .trim();
  if (token.length > 6000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
    fail('INVALID_ADMIN_TOKEN_FILE');
  return token;
}

async function defaultHandler(env) {
  const { createResearchAdminHandler, researchAdminDependencies } =
    await import('../server/research-admin.mjs');
  const handler = createResearchAdminHandler({
    ...researchAdminDependencies(),
    env,
    maxPdfBytes: MAX_PDF_BYTES,
  });
  handler.close = async () => {
    const { getApps, deleteApp } = await import('firebase-admin/app');
    const app = getApps().find(item => item.name === 'mind-color-functions');
    if (app) await deleteApp(app);
  };
  return handler;
}

async function requestAdmin(handler, token, body) {
  const response = await handler(
    new Request(LOCAL_REQUEST_ORIGIN + '/api/research-admin', {
      method: 'POST',
      headers: {
        Origin: LOCAL_REQUEST_ORIGIN,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
  );
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const code = result?.error?.code;
    fail(ADMIN_ERROR_CODES.has(code) ? code : 'RESEARCH_ADMIN_UNAVAILABLE');
  }
  if (!Array.isArray(result?.papers) || result.writesEnabled !== true)
    fail('RESEARCH_ADMIN_UNAVAILABLE');
  return result.papers;
}

function currentRows(papers, files) {
  const rows = new Map();
  for (const source of files) {
    const matches = papers.filter(paper => paper?.id === source.id);
    if (!matches.length) continue;
    if (matches.length !== 1) fail('CATALOG_VERSION_CONFLICT');
    const [row] = matches;
    if (
      row.sourceVersion !== source.version ||
      row.edition !== source.edition ||
      row.sha256 !== source.sha256 ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1
    )
      fail('CATALOG_VERSION_CONFLICT');
    if (!['active', 'indexing'].includes(row.state)) fail('CATALOG_NOT_ACTIVE_OR_INDEXING');
    rows.set(source.id, row);
  }
  return rows;
}

export async function runResearchRegistration(
  args,
  { env = process.env, root = projectRoot, corpus, makeHandler = defaultHandler } = {},
) {
  const progress = [];
  let writeAttempted = false,
    closeHandler;
  try {
    const options = parseArguments(args);
    const configurationForBatch = configuration(env, options.apply);
    const realRoot = realpathSync(root);
    const files = await approvedBatch({
      env,
      directory: options.directory,
      root: realRoot,
      corpus: corpus || (await import('../server/research-sources.mjs')),
    });
    const details = {
      projectId: configurationForBatch.project,
      sources: files.map(({ id, version, edition }) => ({ id, version, edition })),
    };
    if (!configurationForBatch.store)
      return { status: 'ready-for-store', mode: 'plan', ...details, writeAttempted: false };
    const review = reviewBatch(configurationForBatch, files);
    const summary = { ...details, review };
    if (!options.apply)
      return { status: 'ready-for-review', mode: 'plan', ...summary, writeAttempted: false };
    if (
      !options.review ||
      !HEX64.test(options.review) ||
      !timingSafeEqual(Buffer.from(options.review, 'hex'), Buffer.from(review, 'hex'))
    )
      fail('REVIEW_MISMATCH');
    if (env.RESEARCH_UPLOADS_ENABLED !== 'true') fail('WRITES_DISABLED');
    if (!env.OPENAI_API_KEY?.trim()) fail('RESEARCH_SERVER_NOT_CONFIGURED');
    const token = readLocalToken(env.RESEARCH_ADMIN_TOKEN_FILE, realRoot);
    const handler = await makeHandler(env);
    closeHandler = handler.close;
    let rows = currentRows(await requestAdmin(handler, token, { action: 'list' }), files);
    for (const source of files) {
      const row = rows.get(source.id);
      if (row?.state === 'active') {
        progress.push({ id: source.id, operation: 'skipped', state: 'active' });
        continue;
      }
      const body = row
        ? { action: 'refresh', id: source.id, version: row.version }
        : {
            action: 'register',
            rightsApproved: true,
            paper: source.paper,
            pdf: source.pdf.toString('base64'),
          };
      writeAttempted = true;
      rows = currentRows(await requestAdmin(handler, token, body), files);
      const next = rows.get(source.id);
      if (!next) fail('REGISTRATION_NOT_VERIFIED');
      progress.push({ id: source.id, operation: body.action, state: next.state });
    }
    const status = progress.some(result => result.state === 'indexing')
      ? 'indexing-pending'
      : 'active-verified';
    return { status, mode: 'apply', ...summary, writeAttempted, progress };
  } catch (error) {
    return {
      status: 'not-completed',
      code: error instanceof RegistrationError ? error.code : 'RESEARCH_REGISTRATION_FAILED',
      writeAttempted,
      progress,
    };
  } finally {
    if (closeHandler) await closeHandler().catch(() => {});
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const result = await runResearchRegistration(process.argv.slice(2));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.status === 'not-completed') process.exitCode = 1;
}
