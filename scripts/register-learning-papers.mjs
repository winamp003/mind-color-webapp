import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  LEARNING_STORE_NAME,
  LEARNING_RESEARCH_VERSION,
  LEARNING_RESEARCH_SOURCES,
  LEARNING_APPLICATION_CRITERIA,
} from '../server/learning-research-catalog.mjs';
import { getLearningCriteriaCorpus } from '../server/learning-criteria-documents.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const HASH = /^[a-f0-9]{64}$/,
  STORE = /^vs_[A-Za-z0-9_-]{1,125}$/,
  FILE = /^file-[A-Za-z0-9_-]{1,125}$/;
const MAX_PDF_BYTES = 5 * 1024 * 1024,
  MAX_CRITERIA_BYTES = 64 * 1024,
  MAX_JSON_BYTES = 128 * 1024,
  POLL_ATTEMPTS = 3,
  REQUEST_TIMEOUT_MS = 15000;
const rightsBases = new Set(['written-permission', 'license-reviewed', 'institutional-review']);
const digest = value => createHash('sha256').update(value).digest('hex');
const stable = value =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(key => [key, stable(value[key])]),
        )
      : value;
class RegistrationError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = code => {
  throw new RegistrationError(code);
};
const text = (value, max = 1000) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function keys(value, allowed) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key)))
    fail('INVALID_MANIFEST');
}
const date = value =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
const scope = value =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 20 &&
  value.every(item => text(item, 80) && item.trim() !== '*') &&
  new Set(value).size === value.length;
function inside(root, target) {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
  );
}
function noLinks(value) {
  const absolute = path.resolve(value),
    anchor = path.parse(absolute).root;
  let current = anchor;
  for (const part of absolute.slice(anchor.length).split(path.sep).filter(Boolean)) {
    current = path.resolve(current, part);
    if (!existsSync(current) || lstatSync(current).isSymbolicLink()) fail('UNSAFE_LOCAL_PATH');
  }
  return realpathSync(absolute);
}
function localPath(value, root, { output = false } = {}) {
  if (!text(value, 4096)) fail('UNSAFE_LOCAL_PATH');
  const target = path.resolve(root, value),
    location = output
      ? path.join(noLinks(path.dirname(target)), path.basename(target))
      : noLinks(target);
  if (inside(root, location) && !inside(path.resolve(root, '.tools/learning-research'), location))
    fail('UNSAFE_LOCAL_PATH');
  return location;
}
function bytesAt(file, max) {
  let fd;
  try {
    if (!lstatSync(file).isFile()) fail('UNSAFE_LOCAL_PATH');
    fd = openSync(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > max) fail('LOCAL_FILE_SIZE_LIMIT');
    const bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(fd, bytes, size, bytes.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size !== info.size) fail('LOCAL_FILE_CHANGED');
    return bytes.subarray(0, size);
  } catch (error) {
    if (error instanceof RegistrationError) throw error;
    fail('LOCAL_FILE_UNAVAILABLE');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function jsonAt(file) {
  try {
    const raw = new TextDecoder('utf8', { fatal: true }).decode(bytesAt(file, MAX_JSON_BYTES)),
      value = JSON.parse(raw),
      count = v =>
        Array.isArray(v)
          ? v.reduce((n, item) => n + count(item), 0)
          : object(v)
            ? Object.keys(v).length + Object.values(v).reduce((n, item) => n + count(item), 0)
            : 0;
    if ([...raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:/gs)].length !== count(value))
      fail('INVALID_MANIFEST');
    return value;
  } catch (error) {
    if (error instanceof RegistrationError) throw error;
    fail('INVALID_MANIFEST');
  }
}
function pdfAt(file) {
  const bytes = bytesAt(file, MAX_PDF_BYTES);
  if (
    !/^%PDF-(?:1\.[0-7]|2\.0)(?:\r|\n)/.test(bytes.subarray(0, 12).toString('latin1')) ||
    !/%%EOF[\x00\t\r\n\f ]*$/.test(bytes.subarray(-1024).toString('latin1'))
  )
    fail('INVALID_PDF_FILE');
  return bytes;
}
function criteriaSource(source) {
  return source?.documentKind === 'teacher-authored-criteria';
}
function documentAt(file, source) {
  if (!criteriaSource(source)) return pdfAt(file);
  if (
    path.extname(file).toLowerCase() !== '.md' ||
    typeof source.content !== 'string' ||
    typeof source.fileName !== 'string' ||
    !source.fileName.endsWith('.md')
  )
    fail('INVALID_CRITERIA_FILE');
  const bytes = bytesAt(file, MAX_CRITERIA_BYTES);
  let content;
  try {
    content = new TextDecoder('utf8', { fatal: true }).decode(bytes);
  } catch {
    fail('INVALID_CRITERIA_FILE');
  }
  if (!content.startsWith('# ') || content.includes('%PDF-') || content !== source.content)
    fail('CRITERIA_CONTENT_MISMATCH');
  return bytes;
}
function argumentsFor(args) {
  const values = new Set(['--manifest', '--confirm-review', '--out']),
    flags = new Set(['--plan', '--apply', '--confirm-live', '--template', '--criteria', ...values]),
    options = new Map();
  if (args[0] === '--inspect-file') {
    if (args.length !== 3) return fail('INVALID_ARGUMENTS');
    return { inspect: { sourceId: args[1], filePath: args[2] } };
  }
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (!flags.has(flag) || options.has(flag)) fail('INVALID_ARGUMENTS');
    const value = values.has(flag) ? args[++index] : true;
    if (value !== true && (!text(value, 4096) || value.startsWith('--'))) fail('INVALID_ARGUMENTS');
    options.set(flag, value);
  }
  const apply = options.has('--apply');
  if (options.has('--template')) {
    if (options.size !== (options.has('--criteria') ? 2 : 1)) fail('INVALID_ARGUMENTS');
    return { template: true, criteria: options.has('--criteria') };
  }
  if (
    (apply && options.has('--plan')) ||
    (!apply &&
      (options.has('--confirm-live') || options.has('--confirm-review') || options.has('--out')))
  )
    fail('INVALID_ARGUMENTS');
  if (
    apply &&
    (!options.has('--confirm-live') ||
      !options.has('--manifest') ||
      !options.has('--confirm-review') ||
      !options.has('--out'))
  )
    fail('LIVE_CONFIRMATION_REQUIRED');
  return {
    apply,
    criteria: options.has('--criteria'),
    manifest: options.get('--manifest'),
    review: options.get('--confirm-review'),
    output: options.get('--out'),
  };
}
function corpusFrom(value) {
  return (
    value ?? {
      storeName: LEARNING_STORE_NAME,
      version: LEARNING_RESEARCH_VERSION,
      sources: LEARNING_RESEARCH_SOURCES,
      criteria: LEARNING_APPLICATION_CRITERIA,
    }
  );
}
export function createLearningRegistrationTemplate({ corpus } = {}) {
  const catalog = corpusFrom(corpus);
  return {
    schemaVersion: 1,
    storeName: LEARNING_STORE_NAME,
    corpusVersion: catalog.version,
    vectorStoreId: null,
    sources: catalog.sources.map(source => ({
      sourceId: source.id,
      edition: source.edition.id,
      sha256: source.originalSha256,
      filePath:
        '.tools/learning-research/' +
        (criteriaSource(source)
          ? source.fileName
          : {
              'facet-2026': 'facet-2026-publisher.pdf',
              'malik-2024-preprint': 'malik-2024-eric.pdf',
              'sargazi-2024': 'sargazi-2024-publisher.pdf',
            }[source.id] || source.id + '.pdf'),
      rights: { approved: false, basis: '', reviewedBy: '', reviewedAt: '', reference: '' },
      criteria: catalog.criteria
        .filter(criterion => criterion.sourceId === source.id)
        .map(criterion => ({
          criterionId: criterion.id,
          sourceId: source.id,
          version: criterion.version,
          approved: false,
          reviewedBy: '',
          reviewedAt: '',
          allowedSubjects: [],
          allowedGrades: [],
        })),
    })),
  };
}
export function inspectLearningRegistrationPdf(
  sourceId,
  filePath,
  { root = projectRoot, corpus } = {},
) {
  const source = corpusFrom(corpus).sources.find(row => row.id === sourceId);
  if (!source) fail('UNKNOWN_SOURCE');
  const bytes = pdfAt(localPath(filePath, realpathSync(root))),
    sha256 = digest(bytes);
  return {
    sourceId,
    edition: source.edition.id,
    bytes: bytes.length,
    sha256,
    matchesCatalog: HASH.test(source.originalSha256 ?? '') && sha256 === source.originalSha256,
    externalUploadApproved: false,
    note: 'A matching local fingerprint is not a new rights or teacher approval.',
  };
}
function reviewedRights(value, source) {
  keys(value, ['approved', 'basis', 'reviewedBy', 'reviewedAt', 'reference']);
  if (
    value.approved !== true ||
    !(criteriaSource(source) ? value.basis === 'author-created' : rightsBases.has(value.basis)) ||
    !text(value.reviewedBy, 120) ||
    !date(value.reviewedAt) ||
    !text(value.reference, 1000)
  )
    fail('RIGHTS_APPROVAL_REQUIRED');
  return structuredClone(value);
}
function reviewedCriterion(value, source, catalog) {
  keys(value, [
    'criterionId',
    'sourceId',
    'version',
    'approved',
    'reviewedBy',
    'reviewedAt',
    'allowedSubjects',
    'allowedGrades',
  ]);
  const known = catalog.criteria.find(
    row => row.id === value.criterionId && row.sourceId === source.id,
  );
  if (
    !known ||
    value.sourceId !== source.id ||
    value.version !== known.version ||
    value.approved !== true ||
    !text(value.reviewedBy, 120) ||
    !date(value.reviewedAt) ||
    !scope(value.allowedSubjects) ||
    !scope(value.allowedGrades)
  )
    fail('CRITERION_APPROVAL_REQUIRED');
  return structuredClone(value);
}
function preparedManifest(manifest, root, catalog, env) {
  keys(manifest, ['schemaVersion', 'storeName', 'corpusVersion', 'vectorStoreId', 'sources']);
  if (
    manifest.schemaVersion !== 1 ||
    manifest.storeName !== LEARNING_STORE_NAME ||
    catalog.storeName !== LEARNING_STORE_NAME ||
    manifest.corpusVersion !== catalog.version ||
    !Array.isArray(manifest.sources) ||
    manifest.sources.length > 3
  )
    fail('INVALID_MANIFEST');
  const configured = env.LEARNING_VECTOR_STORE_ID?.trim() || null,
    store = manifest.vectorStoreId ?? configured;
  if (
    (manifest.vectorStoreId !== undefined &&
      manifest.vectorStoreId !== null &&
      !STORE.test(manifest.vectorStoreId)) ||
    (configured && !STORE.test(configured)) ||
    (configured && manifest.vectorStoreId && configured !== manifest.vectorStoreId)
  )
    fail('LEARNING_STORE_MISMATCH');
  if (store && store === env.VECTOR_STORE_ID?.trim()) fail('EMOTION_STORE_FORBIDDEN');
  const selected = [],
    held = [],
    seen = new Set();
  for (const item of manifest.sources) {
    const source = catalog.sources.find(row => row.id === item?.sourceId);
    if (!source) {
      held.push({ sourceId: 'unlisted-source', code: 'UNKNOWN_SOURCE_EXCLUDED' });
      continue;
    }
    if (seen.has(source.id)) fail('DUPLICATE_SOURCE');
    seen.add(source.id);
    try {
      keys(item, ['sourceId', 'edition', 'sha256', 'filePath', 'rights', 'criteria']);
      if (!HASH.test(source.originalSha256 ?? '')) fail('DOCUMENT_HASH_UNAVAILABLE');
      if (item.edition !== source.edition.id || item.sha256 !== source.originalSha256)
        fail('CATALOG_APPROVAL_MISMATCH');
      const rights = reviewedRights(item.rights, source);
      if (!Array.isArray(item.criteria) || item.criteria.length < 1 || item.criteria.length > 10)
        fail('CRITERION_APPROVAL_REQUIRED');
      const criteria = item.criteria.map(value => reviewedCriterion(value, source, catalog));
      if (new Set(criteria.map(row => row.criterionId)).size !== criteria.length)
        fail('DUPLICATE_CRITERION');
      const bytes = documentAt(localPath(item.filePath, root), source);
      if (digest(bytes) !== item.sha256)
        fail(criteriaSource(source) ? 'CRITERIA_HASH_MISMATCH' : 'PDF_HASH_MISMATCH');
      selected.push({
        sourceId: source.id,
        edition: item.edition,
        sha256: item.sha256,
        sourceKey: source.id + ':' + item.sha256,
        rights,
        criteria,
        bytes,
        ...(criteriaSource(source)
          ? { documentKind: 'teacher-authored-criteria', fileName: source.fileName }
          : {}),
      });
    } catch (error) {
      held.push({
        sourceId: source.id,
        code: error instanceof RegistrationError ? error.code : 'SOURCE_EXCLUDED',
      });
    }
  }
  const review = digest(
    JSON.stringify(
      stable({
        schemaVersion: 1,
        purpose: 'mind-color-learning-registration-v1',
        storeName: LEARNING_STORE_NAME,
        corpusVersion: catalog.version,
        vectorStoreId: store,
        sources: selected.map(({ bytes, ...value }) => value),
      }),
    ),
  );
  return { selected, held, store, review };
}
function receiptFor(state) {
  return {
    schemaVersion: 1,
    storeName: LEARNING_STORE_NAME,
    corpusVersion: state.corpusVersion,
    vectorStoreId: state.vectorStoreId,
    sources: state.sources.map(
      ({ sourceId, edition, sha256, fileId, sourceKey, indexingStatus, rights }) => ({
        sourceId,
        edition,
        sha256,
        fileId,
        sourceKey,
        indexingStatus,
        rights,
      }),
    ),
  };
}
function safeResult(value) {
  const { receipt, approvedCriteria, ...safe } = value;
  return safe;
}
async function boundedJson(response) {
  if (!response.ok)
    fail(
      response.status === 401
        ? 'PROVIDER_AUTH_REQUIRED'
        : response.status === 403
          ? 'PROVIDER_ACCESS_DENIED'
          : response.status === 429
            ? 'PROVIDER_RATE_LIMIT'
            : 'PROVIDER_REQUEST_FAILED',
    );
  if (!response.headers.get('content-type')?.startsWith('application/json'))
    fail('INVALID_PROVIDER_RESPONSE');
  const reader = response.body?.getReader();
  if (!reader) fail('INVALID_PROVIDER_RESPONSE');
  const chunks = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > MAX_JSON_BYTES) {
      await reader.cancel();
      fail('INVALID_PROVIDER_RESPONSE');
    }
    chunks.push(part.value);
  }
  try {
    return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    fail('INVALID_PROVIDER_RESPONSE');
  }
}
export async function runLearningRegistration(
  args,
  {
    env = process.env,
    root = projectRoot,
    corpus,
    fetchImpl = (...values) => globalThis.fetch(...values),
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = {},
) {
  let state,
    fd,
    apiAttempts = 0,
    writeAttempted = false;
  const save = () => {
    if (fd === undefined) return;
    const data = Buffer.from(JSON.stringify(state, null, 2) + '\n');
    ftruncateSync(fd, 0);
    let written = 0;
    while (written < data.length)
      written += writeSync(fd, data, written, data.length - written, written);
    fsyncSync(fd);
  };
  try {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > REQUEST_TIMEOUT_MS)
      fail('INVALID_TIMEOUT');
    const options = argumentsFor(args),
      catalog = corpusFrom(corpus ?? (options.criteria ? getLearningCriteriaCorpus() : undefined)),
      realRoot = realpathSync(root);
    if (options.criteria && catalog.sources.some(source => !criteriaSource(source)))
      fail('CRITERIA_CORPUS_REQUIRED');
    if (options.template)
      return {
        status: 'template',
        mode: 'offline',
        writeAttempted: false,
        apiAttempts: 0,
        template: createLearningRegistrationTemplate({ corpus: catalog }),
      };
    if (options.inspect)
      return {
        status: 'inspected',
        mode: 'offline',
        writeAttempted: false,
        apiAttempts: 0,
        inspection: inspectLearningRegistrationPdf(
          options.inspect.sourceId,
          options.inspect.filePath,
          { root: realRoot, corpus: catalog },
        ),
      };
    if (!options.manifest)
      return {
        status: 'approval-required',
        mode: 'plan',
        writeAttempted: false,
        apiAttempts: 0,
        storeName: LEARNING_STORE_NAME,
        sources: catalog.sources.map(source => ({
          sourceId: source.id,
          edition: source.edition.id,
          hasKnownOriginalHash: HASH.test(source.originalSha256 ?? ''),
          status: 'held',
        })),
      };
    const prepared = preparedManifest(
        jsonAt(localPath(options.manifest, realRoot)),
        realRoot,
        catalog,
        env,
      ),
      summary = {
        review: prepared.review,
        sourceCount: prepared.selected.length,
        heldSources: prepared.held,
        storeMode: prepared.store ? 'existing' : 'new',
        initialApiRequestLimit: (options.criteria ? 21 : 1) + prepared.selected.length * 5,
      };
    if (!options.apply)
      return {
        status: prepared.selected.length ? 'ready-for-review' : 'held',
        mode: 'plan',
        writeAttempted: false,
        apiAttempts: 0,
        ...summary,
      };
    if (!prepared.selected.length) fail('NO_APPROVED_SOURCES');
    if (
      !HASH.test(options.review ?? '') ||
      !timingSafeEqual(Buffer.from(options.review, 'hex'), Buffer.from(prepared.review, 'hex'))
    )
      fail('REVIEW_MISMATCH');
    if (env.LEARNING_RESEARCH_UPLOADS_ENABLED !== 'true') fail('LEARNING_UPLOADS_DISABLED');
    if (!env.OPENAI_API_KEY?.trim()) fail('OPENAI_NOT_CONFIGURED');
    if (env.VITE_OPENAI_API_KEY || env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST)
      fail('UNSAFE_LIVE_ENVIRONMENT');
    const output = localPath(options.output, realRoot, { output: true });
    let resume = false;
    if (existsSync(output)) {
      state = jsonAt(output);
      if (state?.registration?.review === prepared.review && state.registration.pendingOperation)
        fail('REMOTE_STATE_REVIEW_REQUIRED');
      if (
        state?.schemaVersion !== 1 ||
        state.storeName !== LEARNING_STORE_NAME ||
        state.corpusVersion !== catalog.version ||
        state.registration?.review !== prepared.review ||
        !STORE.test(state.vectorStoreId ?? '') ||
        state.vectorStoreId === env.VECTOR_STORE_ID?.trim() ||
        (prepared.store && prepared.store !== state.vectorStoreId) ||
        state.sources?.length !== prepared.selected.length ||
        state.sources.some(row => {
          const expected = prepared.selected.find(item => item.sourceId === row.sourceId);
          return (
            !expected ||
            row.sha256 !== expected.sha256 ||
            row.edition !== expected.edition ||
            row.sourceKey !== expected.sourceKey ||
            !FILE.test(row.fileId ?? '')
          );
        })
      )
        fail('CHECKPOINT_REVIEW_REQUIRED');
      if (
        JSON.stringify(stable(state.criteria)) !==
          JSON.stringify(stable(prepared.selected.flatMap(row => row.criteria))) ||
        new Set(state.sources.map(row => row.sourceId)).size !== state.sources.length ||
        new Set(state.sources.map(row => row.fileId)).size !== state.sources.length ||
        state.sources.some(row => {
          const expected = prepared.selected.find(item => item.sourceId === row.sourceId);
          return (
            JSON.stringify(stable(row.rights)) !== JSON.stringify(stable(expected.rights)) ||
            !['completed', 'in_progress'].includes(row.indexingStatus)
          );
        }) ||
        (state.registration.status === 'registered' &&
          state.sources.some(row => row.indexingStatus !== 'completed'))
      )
        fail('CHECKPOINT_REVIEW_REQUIRED');
      if (
        state.registration.pendingOperation ||
        !['registered', 'indexing-pending'].includes(state.registration.status)
      )
        fail('REMOTE_STATE_REVIEW_REQUIRED');
      if (state.registration.status === 'registered')
        return {
          status: 'already-registered',
          mode: 'offline-readback',
          writeAttempted: false,
          apiAttempts: 0,
          ...summary,
          receipt: receiptFor(state),
          approvedCriteria: { schemaVersion: 1, criteria: state.criteria },
        };
      resume = true;
      fd = openSync(output, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
    } else {
      fd = openSync(
        output,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      state = {
        schemaVersion: 1,
        storeName: LEARNING_STORE_NAME,
        corpusVersion: catalog.version,
        vectorStoreId: prepared.store,
        registration: {
          review: prepared.review,
          status: 'running',
          pendingOperation: null,
          apiAttempts: 0,
        },
        sources: [],
        criteria: prepared.selected.flatMap(row => row.criteria),
      };
      save();
    }
    const request = async (method, route, body, operation) => {
      if (apiAttempts >= (options.criteria ? 36 : 16)) fail('API_REQUEST_LIMIT');
      apiAttempts++;
      writeAttempted ||= method === 'POST';
      state.registration.pendingOperation = operation;
      state.registration.apiAttempts++;
      save();
      const controller = new AbortController();
      let timer;
      try {
        const work = (async () => {
          const response = await fetchImpl('https://api.openai.com/v1' + route, {
            method,
            headers: {
              Authorization: 'Bearer ' + env.OPENAI_API_KEY,
              ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(body !== undefined
              ? { body: body instanceof FormData ? body : JSON.stringify(body) }
              : {}),
            redirect: 'error',
            signal: controller.signal,
          });
          return boundedJson(response);
        })();
        const result = await Promise.race([
          work,
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new RegistrationError('PROVIDER_TIMEOUT'));
            }, timeoutMs);
          }),
        ]);
        state.registration.pendingOperation = null;
        save();
        return result;
      } catch (error) {
        if (error instanceof RegistrationError) throw error;
        fail('PROVIDER_TRANSPORT_UNCERTAIN');
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    };
    const storageReview = async phase => {
      let after = '',
        usedBytes = 0,
        pages = 0,
        target = null;
      const seen = new Set();
      for (; pages < 10; pages++) {
        const listing = await request(
          'GET',
          '/vector_stores?limit=100&order=asc' +
            (after ? '&after=' + encodeURIComponent(after) : ''),
          undefined,
          'storage-' + phase + ':' + (pages + 1),
        );
        if (
          !Array.isArray(listing.data) ||
          listing.data.length > 100 ||
          typeof listing.has_more !== 'boolean'
        )
          fail('STORAGE_USAGE_UNAVAILABLE');
        for (const row of listing.data) {
          if (!STORE.test(row?.id ?? '') || seen.has(row.id)) fail('STORAGE_USAGE_UNAVAILABLE');
          seen.add(row.id);
          if (Number.isSafeInteger(row.usage_bytes) && row.usage_bytes >= 0)
            usedBytes += row.usage_bytes;
          if (row.name === LEARNING_STORE_NAME && row.id !== state.vectorStoreId)
            fail('DUPLICATE_LEARNING_STORE_REVIEW_REQUIRED');
          if (row.id === state.vectorStoreId) target = row;
        }
        if (!listing.has_more) {
          const budgetUsd = Number(env.LEARNING_STORAGE_BUDGET_USD ?? 0.05);
          if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > 0.05)
            fail('STORAGE_BUDGET_INVALID');
          const review = {
            checkedAt: new Date().toISOString(),
            projectScopedOnly: true,
            usedBytes: Number.isSafeInteger(usedBytes) ? usedBytes : null,
            pages: pages + 1,
            budgetUsd,
            retentionDays: 30,
            usdPerGiBDay: 0.1,
            freeAllowanceAssumed: false,
          };
          if (phase === 'before') {
            const reservedBytes = 10 * 1024 * 1024;
            if ((reservedBytes / 1073741824) * 0.1 * 30 > budgetUsd)
              fail('STORAGE_BUDGET_EXCEEDED');
            return {
              ...review,
              reservedBytes,
              estimated30DayUsd: (reservedBytes / 1073741824) * 0.1 * 30,
            };
          }
          if (
            !target ||
            !Number.isSafeInteger(target.usage_bytes) ||
            target.usage_bytes < 0 ||
            !['completed', 'in_progress'].includes(target.status)
          )
            fail('STORAGE_USAGE_UNAVAILABLE');
          if (
            target.file_counts &&
            (target.file_counts.total !== state.sources.length ||
              target.file_counts.failed ||
              target.file_counts.cancelled)
          )
            fail('STORAGE_USAGE_UNAVAILABLE');
          const estimated30DayUsd = (target.usage_bytes / 1073741824) * 0.1 * 30;
          state.management.storageAfter = {
            ...review,
            newStoreBytes: target.usage_bytes,
            estimated30DayUsd,
          };
          save();
          if (estimated30DayUsd > budgetUsd) fail('STORAGE_BUDGET_EXCEEDED');
          return state.management.storageAfter;
        }
        const last = listing.data.at(-1)?.id;
        if (!last || last === after || (listing.last_id && listing.last_id !== last))
          fail('STORAGE_USAGE_UNAVAILABLE');
        after = last;
      }
      fail('STORAGE_PAGE_LIMIT');
    };
    if (options.criteria) {
      state.management ??= (() => {
        const createdAt = new Date();
        return {
          createdAt: createdAt.toISOString(),
          reviewDueAt: new Date(createdAt.getTime() + 30 * 86400000).toISOString(),
          deletionOwner: 'project-owner',
          storeExpiry: { anchor: 'last_active_at', days: 30 },
          fileExpiry: { anchor: 'created_at', seconds: 2592000 },
          originalPaperUploads: false,
        };
      })();
      state.management.storageBefore = await storageReview('before');
      save();
    }
    const store = await request(
      state.vectorStoreId ? 'GET' : 'POST',
      state.vectorStoreId
        ? '/vector_stores/' + encodeURIComponent(state.vectorStoreId)
        : '/vector_stores',
      state.vectorStoreId
        ? undefined
        : {
            name: LEARNING_STORE_NAME,
            metadata: { namespace: LEARNING_STORE_NAME, corpus_version: catalog.version },
            ...(options.criteria ? { expires_after: { anchor: 'last_active_at', days: 30 } } : {}),
          },
      state.vectorStoreId ? 'inspect-store' : 'create-store',
    );
    if (
      !STORE.test(store.id ?? '') ||
      store.name !== LEARNING_STORE_NAME ||
      (state.vectorStoreId && store.id !== state.vectorStoreId) ||
      store.id === env.VECTOR_STORE_ID?.trim()
    )
      fail('LEARNING_STORE_MISMATCH');
    if (!resume && prepared.store && store.file_counts?.total !== 0)
      fail('EXISTING_STORE_REQUIRES_RECEIPT');
    state.vectorStoreId = store.id;
    save();
    if (!resume)
      for (const source of prepared.selected) {
        const form = new FormData();
        form.append('purpose', 'assistants');
        if (criteriaSource(source)) {
          form.append('expires_after[anchor]', 'created_at');
          form.append('expires_after[seconds]', '2592000');
        }
        form.append(
          'file',
          new Blob([source.bytes], {
            type: criteriaSource(source) ? 'text/markdown' : 'application/pdf',
          }),
          criteriaSource(source) ? source.fileName : source.sourceId + '.pdf',
        );
        const file = await request('POST', '/files', form, 'upload:' + source.sourceId);
        if (!FILE.test(file.id ?? '') || file.purpose !== 'assistants')
          fail('INVALID_PROVIDER_RESPONSE');
        const row = {
          sourceId: source.sourceId,
          edition: source.edition,
          sha256: source.sha256,
          fileId: file.id,
          sourceKey: source.sourceKey,
          indexingStatus: 'in_progress',
          rights: source.rights,
        };
        state.sources.push(row);
        save();
        const attached = await request(
          'POST',
          '/vector_stores/' + encodeURIComponent(store.id) + '/files',
          {
            file_id: file.id,
            attributes: {
              source_key: source.sourceKey,
              source_id: source.sourceId,
              edition: source.edition,
              sha256: source.sha256,
            },
            ...(criteriaSource(source)
              ? {
                  chunking_strategy: {
                    type: 'static',
                    static: { max_chunk_size_tokens: 4096, chunk_overlap_tokens: 0 },
                  },
                }
              : {}),
          },
          'attach:' + source.sourceId,
        );
        verifyAttachment(attached, row, store.id);
        row.indexingStatus = attached.status;
        save();
      }
    for (const row of state.sources) {
      for (let index = 0; row.indexingStatus === 'in_progress' && index < POLL_ATTEMPTS; index++) {
        await sleep(1000);
        const found = await request(
          'GET',
          '/vector_stores/' +
            encodeURIComponent(store.id) +
            '/files/' +
            encodeURIComponent(row.fileId),
          undefined,
          'poll:' + row.sourceId,
        );
        verifyAttachment(found, row, store.id);
        row.indexingStatus = found.status;
        save();
      }
      if (!['completed', 'in_progress'].includes(row.indexingStatus)) fail('INDEXING_FAILED');
    }
    if (options.criteria) {
      state.management.storageAfter = await storageReview('after');
      save();
    }
    state.registration.status = state.sources.every(row => row.indexingStatus === 'completed')
      ? 'registered'
      : 'indexing-pending';
    save();
    return {
      status: state.registration.status,
      mode: resume ? 'apply-indexing-readback' : 'apply',
      writeAttempted,
      apiAttempts,
      ...summary,
      ...(state.registration.status === 'registered'
        ? {
            receipt: receiptFor(state),
            approvedCriteria: { schemaVersion: 1, criteria: state.criteria },
          }
        : {}),
    };
  } catch (error) {
    if (state && fd !== undefined) {
      state.registration.status = 'review-required';
      try {
        save();
      } catch {}
    }
    return {
      status: 'not-completed',
      code: error instanceof RegistrationError ? error.code : 'LEARNING_REGISTRATION_FAILED',
      writeAttempted,
      apiAttempts,
    };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function verifyAttachment(value, source, store) {
  if (
    value.id !== source.fileId ||
    value.vector_store_id !== store ||
    !['completed', 'in_progress', 'failed', 'cancelled'].includes(value.status) ||
    value.attributes?.source_key !== source.sourceKey ||
    value.attributes?.source_id !== source.sourceId ||
    value.attributes?.edition !== source.edition ||
    value.attributes?.sha256 !== source.sha256
  )
    fail('ATTACHMENT_PROVENANCE_MISMATCH');
  if (['failed', 'cancelled'].includes(value.status)) fail('INDEXING_FAILED');
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const result = await runLearningRegistration(process.argv.slice(2));
  process.stdout.write(JSON.stringify(safeResult(result), null, 2) + '\n');
  if (result.status === 'not-completed') process.exitCode = 1;
}
