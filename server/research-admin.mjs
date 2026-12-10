import { randomUUID } from 'node:crypto';
import OpenAI, { toFile } from 'openai';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { ApprovalError, requireCurrentAdmin } from './user-approval-core.mjs';
import {
  ResearchError,
  firebaseResearchCatalog,
  validResearchStoreId,
} from './research-catalog.mjs';
import { authorizeCorpusUpload } from './research-sources.mjs';

const encodedPdfLength = bytes => 4 * Math.ceil(bytes / 3);
const providerOrigin = 'https://api.openai.com/v1';
const topics = new Set(['expression', 'self-understanding', 'communication']);
const actions = {
  list: ['action'],
  register: ['action', 'rightsApproved', 'paper', 'pdf'],
  replace: ['action', 'id', 'version', 'rightsApproved', 'paper', 'pdf'],
  withdraw: ['action', 'id', 'version'],
  refresh: ['action', 'id', 'version'],
};

const corpusNotices = {
  RESEARCH_APPROVALS_INVALID: [503, '논문 원본 승인 설정을 확인해 주세요.'],
  RESEARCH_SOURCE_NOT_APPROVED: [400, '등록 대상 논문과 승인된 서지 정보를 확인해 주세요.'],
  RESEARCH_DOCUMENT_NOT_APPROVED: [400, '이 논문의 PDF 승인 정보가 필요해요.'],
  RESEARCH_DOCUMENT_MISMATCH: [400, '승인된 PDF 원본과 일치하는 파일을 선택해 주세요.'],
};

const notices = {
  ...corpusNotices,
  CORPUS_SOURCE_MISMATCH: [400, '같은 논문의 승인된 버전을 선택해 주세요.'],
  REPLACEMENT_REQUIRED: [409, '다른 버전이 등록되어 있어요. 대상 논문의 교체를 선택해 주세요.'],
  DUPLICATE_REVISION: [409, '이미 사용 중인 원본 또는 버전이에요. 자료 승인 정보를 확인해 주세요.'],
  METHOD_NOT_ALLOWED: [405, 'POST 요청을 사용해 주세요.'],
  AUTH_REQUIRED: [401, '로그인 후 이용해 주세요.'],
  ADMIN_REQUIRED: [403, '현재 관리자 계정만 논문을 관리할 수 있어요.'],
  INVALID_REQUEST: [400, '논문 관리 요청을 확인해 주세요.'],
  INVALID_PAPER: [400, '제목·저자·연도·학술지·출처·근거를 확인해 주세요.'],
  INVALID_PDF: [400, '2MB 이하의 PDF 파일을 다시 선택해 주세요.'],
  RIGHTS_REQUIRED: [400, '등록 전에 논문 이용 권한을 확인해 주세요.'],
  REQUEST_TOO_LARGE: [413, '논문 요청의 용량이 너무 커요.'],
  WRITES_DISABLED: [503, '논문 등록 및 변경 기능이 꺼져 있어요.'],
  NOT_CONFIGURED: [503, '논문 검색의 서버 설정을 확인해 주세요.'],
  CATALOG_LIMIT: [409, '관리할 수 있는 논문 수에 도달했어요.'],
  PAPER_NOT_FOUND: [404, '해당 논문을 찾을 수 없어요.'],
  VERSION_CONFLICT: [409, '논문 상태가 바뀌었어요. 목록을 새로 확인해 주세요.'],
  PAPER_BUSY: [409, '논문 등록을 처리 중이에요. 잠시 뒤 상태를 확인해 주세요.'],
  CLEANUP_REQUIRED: [409, '이전 파일 삭제가 남아 있어요. 상태 확인을 눌러 다시 시도해 주세요.'],
  INVALID_PAPER_STATE: [409, '현재 논문 상태에서 이 작업을 할 수 없어요.'],
  PROVIDER_UNAVAILABLE: [503, '논문 서비스에 연결하지 못했어요. 목록 상태를 확인해 주세요.'],
  INDEX_FAILED: [502, '논문의 검색 색인을 만들지 못했어요.'],
  SERVER_UNAVAILABLE: [503, '논문 목록을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.'],
};

function fail(code) {
  throw new ResearchError(code);
}

function reply(status, data, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store, private',
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

async function readBody(request, bodyLimit) {
  if (Number(request.headers.get('content-length')) > bodyLimit) fail('REQUEST_TOO_LARGE');
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    fail('INVALID_REQUEST');

  const reader = request.body?.getReader();
  if (!reader) fail('INVALID_REQUEST');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel().catch(() => {});
        fail('REQUEST_TOO_LARGE');
      }
      chunks.push(value);
    }
    const body = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      typeof body.action !== 'string' ||
      !Object.hasOwn(actions, body.action) ||
      Object.keys(body).some(key => !actions[body.action].includes(key))
    )
      fail('INVALID_REQUEST');
    return body;
  } catch (error) {
    if (error instanceof ResearchError) throw error;
    fail('INVALID_REQUEST');
  } finally {
    reader.releaseLock();
  }
}

function paperText(value, max, optional = false) {
  if (value === undefined && optional) return '';
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
  ) {
    fail('INVALID_PAPER');
  }
  const text = value.normalize('NFC').trim();
  if ((!text && !optional) || text.length > max) fail('INVALID_PAPER');
  return text;
}

function readPaper(raw) {
  const keys = ['title', 'authors', 'year', 'journal', 'doi', 'url', 'topic', 'claim', 'quote'];
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some(key => !keys.includes(key)) ||
    !Array.isArray(raw.authors) ||
    raw.authors.length < 1 ||
    raw.authors.length > 20 ||
    !topics.has(raw.topic) ||
    !Number.isInteger(raw.year) ||
    raw.year < 1000 ||
    raw.year > new Date().getUTCFullYear() + 1
  )
    fail('INVALID_PAPER');

  const doi = paperText(raw.doi, 180, true)
    .replace(/^https:\/\/doi\.org\//i, '')
    .toLowerCase();
  let url = paperText(raw.url, 500, true);
  if (doi && !/^10\.\d{4,9}\/[a-z0-9._;()/:+%-]+$/i.test(doi)) fail('INVALID_PAPER');
  if (url) {
    try {
      const link = new URL(url);
      if (
        link.protocol !== 'https:' ||
        link.username ||
        link.password ||
        !link.hostname.includes('.')
      )
        fail('INVALID_PAPER');
      url = link.href;
      if (url.length > 500) fail('INVALID_PAPER');
    } catch {
      fail('INVALID_PAPER');
    }
  }
  if (!doi && !url) fail('INVALID_PAPER');
  const rawQuote =
    typeof raw.quote === 'string' && raw.quote.length <= 400
      ? raw.quote.replace(/[ \t\r\n]+/g, ' ')
      : raw.quote;
  const quote = paperText(rawQuote, 400);
  if (quote.normalize('NFKC').replace(/\s+/gu, ' ').length < 12) fail('INVALID_PAPER');

  return {
    title: paperText(raw.title, 240),
    authors: raw.authors.map(author => paperText(author, 100)),
    year: raw.year,
    journal: paperText(raw.journal, 160),
    doi,
    url,
    topic: raw.topic,
    claim: paperText(raw.claim, 300),
    quote,
  };
}

function readPdf(value, maxPdfBytes) {
  if (typeof value !== 'string' || value.length > encodedPdfLength(maxPdfBytes) || value.length % 4)
    fail('INVALID_PDF');
  const bytes = Buffer.from(value, 'base64');
  if (
    bytes.length < 16 ||
    bytes.length > maxPdfBytes ||
    bytes.toString('base64') !== value ||
    !/^%PDF-(?:1\.[0-7]|2\.0)(?:\r|\n)/.test(bytes.subarray(0, 12).toString('latin1')) ||
    !/%%EOF[\x00\t\r\n\f ]*$/.test(bytes.subarray(-1024).toString('latin1'))
  )
    fail('INVALID_PDF');
  return bytes;
}

function fileIdentifier(value) {
  return typeof value === 'string' && /^file-[A-Za-z0-9_-]{1,150}$/.test(value);
}

export function createResearchFileProvider({ apiKey, fetchImpl = (...args) => fetch(...args) }) {
  const sdkFetch = Object.assign(
    (url, options) => fetchImpl(url, { ...options, redirect: 'error' }),
    { Response },
  );
  const client = new OpenAI({
    apiKey,
    baseURL: providerOrigin,
    fetch: sdkFetch,
    maxRetries: 0,
    timeout: 10_000,
    logLevel: 'off',
  });

  async function request(perform, allowMissing = false) {
    try {
      return await perform();
    } catch (error) {
      if (allowMissing && error?.status === 404) return null;
      fail('PROVIDER_UNAVAILABLE');
    }
  }

  function checkResource(storeId, fileId) {
    if (!validResearchStoreId(storeId) || !fileIdentifier(fileId)) fail('PROVIDER_UNAVAILABLE');
  }

  function verifiedStatus(result, storeId, fileId, sourceKey) {
    if (
      !result ||
      result.id !== fileId ||
      result.vector_store_id !== storeId ||
      result.attributes?.source_key !== sourceKey ||
      !['in_progress', 'completed', 'failed', 'cancelled'].includes(result.status)
    )
      fail('PROVIDER_UNAVAILABLE');
    return result.status;
  }

  return {
    async upload({ pdf, sourceKey }) {
      const file = await toFile(pdf, 'research-' + sourceKey + '.pdf', { type: 'application/pdf' });
      const result = await request(() => client.files.create({ file, purpose: 'assistants' }));
      if (!fileIdentifier(result?.id)) fail('PROVIDER_UNAVAILABLE');
      return result.id;
    },
    async attach({ storeId, fileId, sourceKey }) {
      checkResource(storeId, fileId);
      const result = await request(() =>
        client.vectorStores.files.create(storeId, {
          file_id: fileId,
          attributes: { source_key: sourceKey },
        }),
      );
      return verifiedStatus(result, storeId, fileId, sourceKey);
    },
    async status({ storeId, fileId, sourceKey }) {
      checkResource(storeId, fileId);
      const result = await request(() =>
        client.vectorStores.files.retrieve(fileId, { vector_store_id: storeId }),
      );
      return verifiedStatus(result, storeId, fileId, sourceKey);
    },
    async remove({ storeId, fileId }) {
      // Uploaded files belong to this catalog operation, not to shared or user-provided IDs.
      checkResource(storeId, fileId);
      const jobs = [
        request(
          () =>
            client.vectorStores.files.delete(
              fileId,
              { vector_store_id: storeId },
              { timeout: 3000 },
            ),
          true,
        ),
        request(() => client.files.delete(fileId, { timeout: 3000 }), true),
      ];
      const results = await Promise.allSettled(jobs);
      if (
        results.some(
          result =>
            result.status === 'rejected' ||
            (result.value !== null &&
              (result.value?.id !== fileId || result.value?.deleted !== true)),
        )
      )
        fail('PROVIDER_UNAVAILABLE');
    },
  };
}

function publicPaper(row) {
  const revision = row.pending || row.active;
  const {
    title,
    authors,
    year,
    journal,
    doi,
    url,
    topic,
    claim,
    quote,
    sourceVersion,
    edition,
    licenceUrl,
  } = revision?.paper || row.paper;
  return {
    id: row.id,
    version: row.version,
    state: row.state,
    title,
    authors,
    year,
    journal,
    doi,
    url,
    topic,
    claim,
    quote,
    cleanupPending: Boolean(row.retiredFileIds?.length),
    ...(revision?.sha256 ? { sha256: revision.sha256, sourceVersion, edition, licenceUrl } : {}),
  };
}

function readTarget(body) {
  if (
    typeof body.id !== 'string' ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(body.id) ||
    !Number.isSafeInteger(body.version) ||
    body.version < 1
  )
    fail('INVALID_REQUEST');
}

async function getTarget(catalog, storeId, body) {
  const row = await catalog.get(storeId, body.id);
  if (!row) fail('PAPER_NOT_FOUND');
  if (row.version !== body.version) fail('VERSION_CONFLICT');
  return row;
}

function retiredFiles(row, ...fileIds) {
  return [...new Set([...(row?.retiredFileIds || []), ...fileIds.filter(Boolean)])];
}

async function cleanupRetired({ catalog, provider, storeId, row }) {
  const fileIds = row?.retiredFileIds?.slice(0, 4);
  if (!fileIds?.length) return;
  const results = await Promise.allSettled(
    fileIds.map(async fileId => provider.remove({ storeId, fileId })),
  );
  const removed = new Set(fileIds.filter((_, index) => results[index].status === 'fulfilled'));
  if (!removed.size) return;
  try {
    await catalog.change(storeId, row.id, row.version, current => ({
      ...current,
      retiredFileIds: current.retiredFileIds.filter(fileId => !removed.has(fileId)),
    }));
  } catch {
    // Keep retryable references if a concurrent change or connection loss interrupts cleanup bookkeeping.
  }
}

async function abandonUpload({ catalog, provider, storeId, id, reserved, fileId }) {
  try {
    let latest = await catalog.get(storeId, id);
    if (latest?.version === reserved.version) {
      latest = await catalog.change(storeId, id, reserved.version, row =>
        discardPending(row, fileId),
      );
    } else if (
      fileId &&
      latest &&
      latest.active?.fileId !== fileId &&
      latest.pending?.fileId !== fileId
    ) {
      latest = await catalog.change(storeId, id, latest.version, row => ({
        ...row,
        retiredFileIds: retiredFiles(row, fileId),
      }));
    }
    await cleanupRetired({ catalog, provider, storeId, row: latest });
  } catch {
    // If the catalog outcome is unknown, do not delete a provider file that may still be referenced.
  }
}

function readyRevision(row, pending) {
  return {
    ...row,
    state: 'active',
    active: { ...pending, version: row.version + 1 },
    pending: null,
    paper: pending.paper,
    retiredFileIds: retiredFiles(row, row.active?.fileId),
  };
}

function discardPending(row, fileId) {
  return {
    ...row,
    state: row.active ? 'active' : 'withdrawn',
    pending: null,
    paper: row.active?.paper || row.paper,
    retiredFileIds: retiredFiles(row, row.pending?.fileId, fileId),
  };
}

async function authorizeDocument({ authorizeUpload, input, pdf, env }) {
  if (!authorizeUpload) return null;
  try {
    const authorization = await authorizeUpload(input, pdf, env);
    if (
      !/^[A-Za-z0-9-]{1,80}$/.test(authorization?.id || '') ||
      !/^[a-f0-9]{64}$/.test(authorization?.sha256 || '') ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(authorization?.paper?.sourceVersion || '')
    ) {
      fail('RESEARCH_APPROVALS_INVALID');
    }
    return authorization;
  } catch (error) {
    fail(Object.hasOwn(corpusNotices, error?.code) ? error.code : 'RESEARCH_APPROVALS_INVALID');
  }
}

function hasRevision(row, approval, exact) {
  if (!row || !approval) return false;
  return [row.active, row.pending].some(revision => {
    if (!revision) return false;
    const sameFile = revision.sha256 === approval.sha256;
    const sameVersion = revision.paper?.sourceVersion === approval.paper.sourceVersion;
    return exact ? sameFile && sameVersion : sameFile || sameVersion;
  });
}

async function beginIndexing({
  body,
  catalog,
  provider,
  storeId,
  checkAdmin,
  makeId,
  authorizeUpload,
  env,
  maxPdfBytes,
}) {
  if (body.rightsApproved !== true) fail('RIGHTS_REQUIRED');
  const input = readPaper(body.paper);
  const pdf = readPdf(body.pdf, maxPdfBytes);
  const approval = await authorizeDocument({ authorizeUpload, input, pdf, env });
  const paper = approval?.paper || input;
  const replacing = body.action === 'replace';
  if (approval && replacing && body.id !== approval.id) fail('CORPUS_SOURCE_MISMATCH');

  const previous = approval
    ? await catalog.get(storeId, approval.id)
    : replacing
      ? await getTarget(catalog, storeId, body)
      : null;
  if (replacing && !previous) fail('PAPER_NOT_FOUND');
  if (hasRevision(previous, approval, true)) return;
  if (replacing && previous.version !== body.version) fail('VERSION_CONFLICT');
  if (hasRevision(previous, approval, false)) fail('DUPLICATE_REVISION');
  if (
    (replacing && (previous.state !== 'active' || !previous.active)) ||
    previous?.withdrawnByAdmin === true
  )
    fail('INVALID_PAPER_STATE');
  if (previous?.retiredFileIds?.length) fail('CLEANUP_REQUIRED');
  if (!replacing && previous && previous.state !== 'withdrawn') fail('REPLACEMENT_REQUIRED');

  const id = approval?.id || previous?.id || makeId();
  const sourceKey = makeId();
  const pending = {
    paper,
    sourceKey,
    fileId: null,
    ...(approval ? { sha256: approval.sha256 } : {}),
  };
  await checkAdmin();
  let reserved;
  try {
    reserved = await catalog.change(storeId, id, previous?.version ?? 0, current => ({
      state: 'indexing',
      paper: current?.active?.paper || paper,
      active: current?.active || null,
      pending,
      retiredFileIds: retiredFiles(current),
    }));
  } catch (error) {
    if (
      approval &&
      error?.code === 'VERSION_CONFLICT' &&
      hasRevision(await catalog.get(storeId, id), approval, true)
    )
      return;
    throw error;
  }

  let fileId = null;
  try {
    await checkAdmin();
    const uploadedId = await provider.upload({ pdf, sourceKey });
    if (!fileIdentifier(uploadedId)) fail('PROVIDER_UNAVAILABLE');
    fileId = uploadedId;
    // Save the file reference before attachment so a later withdrawal can clean up an interrupted upload.
    reserved = await catalog.change(storeId, id, reserved.version, row => ({
      ...row,
      pending: { ...row.pending, fileId },
    }));
    await checkAdmin();
    const status = await provider.attach({ storeId, fileId, sourceKey });
    if (['failed', 'cancelled'].includes(status)) fail('INDEX_FAILED');
    if (status !== 'in_progress' && status !== 'completed') fail('PROVIDER_UNAVAILABLE');
    await checkAdmin();
    const indexed = await catalog.change(storeId, id, reserved.version, row => {
      const pending = { ...row.pending, fileId };
      return status === 'completed' ? readyRevision(row, pending) : { ...row, pending };
    });
    await cleanupRetired({ catalog, provider, storeId, row: indexed });
  } catch (error) {
    await abandonUpload({ catalog, provider, storeId, id, reserved, fileId });
    throw error;
  }
}

async function refreshIndex({ row, catalog, provider, storeId, checkAdmin }) {
  if (row.state !== 'indexing') {
    await checkAdmin();
    await cleanupRetired({ catalog, provider, storeId, row });
    return;
  }
  if (!row.pending?.fileId) fail('PAPER_BUSY');
  const status = await provider.status({
    storeId,
    fileId: row.pending.fileId,
    sourceKey: row.pending.sourceKey,
  });
  if (status === 'in_progress') {
    await checkAdmin();
    await cleanupRetired({ catalog, provider, storeId, row });
    return;
  }
  if (!['completed', 'failed', 'cancelled'].includes(status)) fail('PROVIDER_UNAVAILABLE');
  await checkAdmin();
  const updated = await catalog.change(storeId, row.id, row.version, current =>
    status === 'completed' ? readyRevision(current, current.pending) : discardPending(current),
  );
  await cleanupRetired({ catalog, provider, storeId, row: updated });
  if (status !== 'completed') fail('INDEX_FAILED');
}

export function createResearchAdminHandler({
  verifyToken,
  getUser,
  catalog,
  provider,
  env = process.env,
  makeId = randomUUID,
  authorizeUpload,
  maxPdfBytes = 2 * 1024 * 1024,
}) {
  const bodyLimit = encodedPdfLength(maxPdfBytes) + 30_000;
  return async request => {
    try {
      if (request.method !== 'POST') fail('METHOD_NOT_ALLOWED');
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        fail('ADMIN_REQUIRED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) fail('AUTH_REQUIRED');

      let identity;
      try {
        identity = await verifyToken(token);
      } catch (error) {
        fail(error?.status === 503 ? 'NOT_CONFIGURED' : 'AUTH_REQUIRED');
      }
      const checkAdmin = async () => {
        try {
          await requireCurrentAdmin({ getUser }, identity);
        } catch (error) {
          if (error instanceof ApprovalError || error?.code === 'auth/user-not-found')
            fail('ADMIN_REQUIRED');
          throw error;
        }
      };
      await checkAdmin();

      const body = await readBody(request, bodyLimit);
      const storeId = env.VECTOR_STORE_ID?.trim();
      const apiKey = env.OPENAI_API_KEY?.trim();
      const configured = validResearchStoreId(storeId) && Boolean(apiKey);
      const writesEnabled = env.RESEARCH_UPLOADS_ENABLED === 'true' && configured;
      if (body.action === 'list') {
        const papers = validResearchStoreId(storeId) ? await catalog.list(storeId) : [];
        return reply(200, { papers: papers.map(publicPaper), writesEnabled });
      }

      if (env.RESEARCH_UPLOADS_ENABLED !== 'true') fail('WRITES_DISABLED');
      if (!configured) fail('NOT_CONFIGURED');
      if (body.action !== 'register') readTarget(body);
      const upstream = provider || createResearchFileProvider({ apiKey });
      const context = {
        body,
        catalog,
        provider: upstream,
        storeId,
        checkAdmin,
        makeId,
        authorizeUpload,
        env,
        maxPdfBytes,
      };
      if (body.action === 'register' || body.action === 'replace') await beginIndexing(context);
      else {
        const row = await getTarget(catalog, storeId, body);
        if (body.action === 'withdraw') {
          await checkAdmin();
          const withdrawn =
            row.state === 'withdrawn'
              ? row
              : await catalog.change(storeId, row.id, row.version, current => ({
                  ...current,
                  state: 'withdrawn',
                  active: null,
                  pending: null,
                  withdrawnByAdmin: true,
                  retiredFileIds: retiredFiles(
                    current,
                    current.active?.fileId,
                    current.pending?.fileId,
                  ),
                }));
          await cleanupRetired({ catalog, provider: upstream, storeId, row: withdrawn });
        } else {
          await refreshIndex({ ...context, row });
        }
      }

      const papers = await catalog.list(storeId);
      return reply(200, { papers: papers.map(publicPaper), writesEnabled });
    } catch (error) {
      const code =
        error instanceof ResearchError && Object.hasOwn(notices, error.code)
          ? error.code
          : 'SERVER_UNAVAILABLE';
      const [status, message] = notices[code];
      return reply(status, { error: { code, message } }, status === 405 ? { Allow: 'POST' } : {});
    }
  };
}

export function researchAdminDependencies() {
  return {
    verifyToken: verifyFirebaseToken,
    getUser: uid => getFirebaseAdminServices().auth.getUser(uid),
    catalog: firebaseResearchCatalog(),
    authorizeUpload: authorizeCorpusUpload,
  };
}
