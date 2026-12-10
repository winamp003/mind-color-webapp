import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createResearchAdminHandler,
  createResearchFileProvider,
} from '../server/research-admin.mjs';
import { ResearchError } from '../server/research-catalog.mjs';

const origin = 'http://localhost:8888';
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF\n').toString('base64');
const paper = {
  title: 'Classroom expression methods',
  authors: ['Fictional Author'],
  year: 2025,
  journal: 'Fictional Journal',
  doi: '10.1234/classroom',
  topic: 'expression',
  claim: 'Use one example to describe your experience.',
  quote: 'The classroom practice used one example per response.',
};
const registration = { action: 'register', rightsApproved: true, paper, pdf };
const readyEnv = {
  VECTOR_STORE_ID: 'vs_fixture',
  OPENAI_API_KEY: 'server-only-placeholder',
  RESEARCH_UPLOADS_ENABLED: 'true',
};

function setup({ env = readyEnv, update = {}, authorizeUpload, maxPdfBytes } = {}) {
  const rows = new Map();
  const calls = [];
  let sequence = 0;
  let authRole = 'admin';

  const catalog = {
    async list() {
      return [...rows.values()].map(row => structuredClone(row));
    },
    async get(storeId, id) {
      return structuredClone(rows.get(id) || null);
    },
    async change(storeId, id, version, transform) {
      const current = rows.get(id) || null;
      if ((current?.version ?? 0) !== version) throw new ResearchError('VERSION_CONFLICT');
      const next = { ...transform(structuredClone(current)), id, version: version + 1 };
      rows.set(id, next);
      return structuredClone(next);
    },
  };
  const provider = {
    async upload({ pdf: receivedPdf, sourceKey }) {
      assert.deepEqual(receivedPdf, Buffer.from(pdf, 'base64'));
      calls.push(['upload', sourceKey]);
      return 'file-fixture-' + sourceKey;
    },
    async attach(input) {
      calls.push(['attach', input]);
      return 'in_progress';
    },
    async status(input) {
      calls.push(['status', input]);
      return 'completed';
    },
    async remove(input) {
      calls.push(['remove', input]);
    },
    ...update,
  };
  const handler = createResearchAdminHandler({
    verifyToken: async token => {
      if (token === 'expired') throw new Error('private-token-error');
      return { uid: 'user-fixture', role: token };
    },
    getUser: async uid => ({ uid, disabled: false, customClaims: { role: authRole } }),
    catalog,
    provider,
    env,
    authorizeUpload,
    maxPdfBytes,
    makeId: () => 'id-' + ++sequence,
  });

  async function send(body, { token = 'admin', from = origin, method = 'POST' } = {}) {
    const response = await handler(
      new Request(origin + '/api/research-admin', {
        method,
        headers: {
          'Content-Type': 'application/json',
          Origin: from,
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      }),
    );
    assert.equal(response.headers.get('Cache-Control'), 'no-store, private');
    return { status: response.status, data: await response.json() };
  }
  return {
    send,
    rows,
    calls,
    catalog,
    provider,
    setAuthRole: role => {
      authRole = role;
    },
  };
}

function expectError(result, status, code) {
  assert.equal(result.status, status);
  assert.deepEqual(Object.keys(result.data), ['error']);
  assert.equal(result.data.error.code, code);
  assert.equal(typeof result.data.error.message, 'string');
}

test('requires same-origin authenticated current administrators before touching the catalog or provider', async () => {
  const app = setup();
  expectError(await app.send(registration, { method: 'GET' }), 405, 'METHOD_NOT_ALLOWED');
  expectError(
    await app.send(registration, { from: 'https://example.test' }),
    403,
    'ADMIN_REQUIRED',
  );
  expectError(await app.send(registration, { token: '' }), 401, 'AUTH_REQUIRED');
  expectError(await app.send(registration, { token: 'expired' }), 401, 'AUTH_REQUIRED');
  for (const token of ['student', 'teacher']) {
    expectError(await app.send(registration, { token }), 403, 'ADMIN_REQUIRED');
  }
  app.setAuthRole('teacher');
  expectError(await app.send(registration), 403, 'ADMIN_REQUIRED');
  assert.equal(app.rows.size, 0);
  assert.deepEqual(app.calls, []);
});

test('registration requires explicit server writes and valid server configuration', async () => {
  const featureOff = setup({ env: { ...readyEnv, RESEARCH_UPLOADS_ENABLED: 'false' } });
  assert.deepEqual(await featureOff.send({ action: 'list' }), {
    status: 200,
    data: { papers: [], writesEnabled: false },
  });
  expectError(await featureOff.send(registration), 503, 'WRITES_DISABLED');
  assert.deepEqual(featureOff.calls, []);
  const noKey = setup({ env: { ...readyEnv, OPENAI_API_KEY: '' } });
  expectError(await noKey.send(registration), 503, 'NOT_CONFIGURED');
  assert.deepEqual(noKey.calls, []);
});

test('rejects unapproved rights, undeclared inputs, invalid source metadata, and spoofed or oversized PDFs', async () => {
  const app = setup();
  expectError(await app.send({ ...registration, rightsApproved: false }), 400, 'RIGHTS_REQUIRED');
  expectError(
    await app.send({ ...registration, vectorStoreId: 'vs_other' }),
    400,
    'INVALID_REQUEST',
  );
  expectError(
    await app.send({ ...registration, paper: { ...paper, doi: '', url: 'javascript:alert(1)' } }),
    400,
    'INVALID_PAPER',
  );
  expectError(
    await app.send({ ...registration, paper: { ...paper, year: 999 } }),
    400,
    'INVALID_PAPER',
  );
  expectError(
    await app.send({ ...registration, paper: { ...paper, authors: [] } }),
    400,
    'INVALID_PAPER',
  );
  expectError(
    await app.send({ ...registration, pdf: 'data:application/pdf;base64,' + pdf }),
    400,
    'INVALID_PDF',
  );
  expectError(
    await app.send({
      ...registration,
      pdf: Buffer.from('spoofed bytes with no PDF').toString('base64'),
    }),
    400,
    'INVALID_PDF',
  );
  expectError(
    await app.send({ ...registration, pdf: 'a'.repeat(3 * 1024 * 1024) }),
    413,
    'REQUEST_TOO_LARGE',
  );
  assert.equal(app.rows.size, 0);
  assert.deepEqual(app.calls, []);
});

test('registers pending source, exposes bibliographic metadata, and only activates after verified indexing', async () => {
  const app = setup();
  const response = await app.send(registration);
  assert.equal(response.status, 200);
  assert.equal(response.data.writesEnabled, true);
  const [pending] = response.data.papers;
  assert.deepEqual(pending, {
    ...paper,
    url: '',
    id: 'id-1',
    version: 3,
    state: 'indexing',
    cleanupPending: false,
  });
  assert.equal(app.rows.get(pending.id).active, null);
  assert.deepEqual(app.calls, [
    ['upload', 'id-2'],
    ['attach', { storeId: 'vs_fixture', fileId: 'file-fixture-id-2', sourceKey: 'id-2' }],
  ]);

  const refreshed = await app.send({ action: 'refresh', id: pending.id, version: pending.version });
  assert.equal(refreshed.status, 200);
  assert.deepEqual(refreshed.data.papers, [{ ...pending, state: 'active', version: 4 }]);
  assert.equal(app.rows.get(pending.id).active.fileId, 'file-fixture-id-2');
  assert.deepEqual(app.calls.at(-1), [
    'status',
    { storeId: 'vs_fixture', fileId: 'file-fixture-id-2', sourceKey: 'id-2' },
  ]);
  expectError(
    await app.send({ action: 'withdraw', id: pending.id, version: pending.version }),
    409,
    'VERSION_CONFLICT',
  );
});

test('preserves previous source through replacement indexing and rejects stale version writes', async () => {
  let status = 'completed';
  const app = setup({ update: { attach: async () => status, status: async () => status } });
  const {
    data: {
      papers: [first],
    },
  } = await app.send(registration);
  assert.equal(first.state, 'active');
  assert.equal(app.rows.get(first.id).active.fileId, 'file-fixture-id-2');
  const replacement = {
    ...registration,
    action: 'replace',
    id: first.id,
    version: first.version,
    paper: { ...paper, title: 'Updated title' },
  };
  status = 'in_progress';
  const {
    data: {
      papers: [pending],
    },
  } = await app.send(replacement);
  assert.equal(pending.state, 'indexing');
  assert.equal(pending.title, 'Updated title');
  assert.equal(app.rows.get(first.id).active.paper.title, paper.title);
  assert.deepEqual(
    app.calls.filter(([action]) => action === 'remove'),
    [],
  );
  expectError(await app.send(replacement), 409, 'VERSION_CONFLICT');
  const refresh = { action: 'refresh', id: first.id, version: pending.version };
  const inProgress = await app.send(refresh);
  assert.equal(inProgress.data.papers[0].version, pending.version);
  status = 'completed';
  const completed = await app.send(refresh);
  assert.equal(completed.data.papers[0].state, 'active');
  assert.equal(app.rows.get(first.id).active.paper.title, 'Updated title');
  assert.deepEqual(app.calls.at(-1), [
    'remove',
    { storeId: 'vs_fixture', fileId: 'file-fixture-id-2' },
  ]);
  const withdrawn = await app.send({
    action: 'withdraw',
    id: first.id,
    version: completed.data.papers[0].version,
  });
  assert.equal(withdrawn.data.papers[0].state, 'withdrawn');
  assert.equal(app.rows.get(first.id).active, null);
  assert.deepEqual(app.calls.at(-1), [
    'remove',
    { storeId: 'vs_fixture', fileId: 'file-fixture-id-3' },
  ]);
});

test('keeps prior approved source after failed replacement and masks raw provider errors', async () => {
  let attachFailure = false;
  const app = setup({
    update: {
      async attach() {
        if (attachFailure) throw new Error('private-provider-error');
        return 'completed';
      },
    },
  });
  const {
    data: {
      papers: [first],
    },
  } = await app.send(registration);
  attachFailure = true;
  const response = await app.send({
    ...registration,
    action: 'replace',
    id: first.id,
    version: first.version,
  });
  expectError(response, 503, 'SERVER_UNAVAILABLE');
  assert.equal(JSON.stringify(response).includes('private-provider-error'), false);
  const row = app.rows.get(first.id);
  assert.equal(row.state, 'active');
  assert.equal(row.pending, null);
  assert.equal(row.active.fileId, 'file-fixture-id-2');
  assert.deepEqual(app.calls.at(-1), [
    'remove',
    { storeId: 'vs_fixture', fileId: 'file-fixture-id-3' },
  ]);
});

test('withdrawal during indexing prevents new source activation and removes the orphan file', async () => {
  let releaseAttach;
  let markAttaching;
  const attaching = new Promise(resolve => {
    markAttaching = resolve;
  });
  const wait = new Promise(resolve => {
    releaseAttach = resolve;
  });
  const app = setup({
    update: {
      async attach() {
        markAttaching();
        await wait;
        return 'completed';
      },
    },
  });
  const sent = app.send(registration);
  await attaching;
  const {
    data: {
      papers: [pending],
    },
  } = await app.send({ action: 'list' });
  assert.equal(app.rows.get(pending.id).pending.fileId, 'file-fixture-id-2');
  const withdrawal = await app.send({
    action: 'withdraw',
    id: pending.id,
    version: pending.version,
  });
  assert.equal(withdrawal.data.papers[0].state, 'withdrawn');
  releaseAttach();
  expectError(await sent, 409, 'VERSION_CONFLICT');
  assert.equal(app.rows.get(pending.id).active, null);
  assert.deepEqual(app.calls.at(-1), [
    'remove',
    { storeId: 'vs_fixture', fileId: 'file-fixture-id-2' },
  ]);
});

test('uses fixed provider endpoints and verifies the returned source and store', async () => {
  const calls = [];
  const expected = {
    id: 'file-mocked',
    vector_store_id: 'vs_fixture',
    attributes: { source_key: 'source-1' },
    status: 'completed',
  };
  const provider = createResearchFileProvider({
    apiKey: 'fixture-key',
    async fetchImpl(url, options) {
      calls.push({ url, options });
      if (options.method === 'DELETE') return Response.json({ id: expected.id, deleted: true });
      return Response.json(
        url.endsWith('/v1/files')
          ? { id: expected.id }
          : options.method === 'GET'
            ? { ...expected, attributes: { source_key: 'wrong-source' } }
            : expected,
      );
    },
  });
  assert.equal(
    await provider.upload({ pdf: Buffer.from(pdf, 'base64'), sourceKey: 'source-1' }),
    expected.id,
  );
  assert.equal(calls[0].url, 'https://api.openai.com/v1/files');
  assert.equal(calls[0].options.body.get('purpose'), 'assistants');
  assert.equal(calls[0].options.body.get('file').name, 'research-source-1.pdf');
  const target = { storeId: 'vs_fixture', fileId: expected.id, sourceKey: 'source-1' };
  assert.equal(await provider.attach(target), 'completed');
  assert.equal(calls[1].url, 'https://api.openai.com/v1/vector_stores/vs_fixture/files');
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    file_id: expected.id,
    attributes: { source_key: 'source-1' },
  });
  await assert.rejects(provider.status(target), { code: 'PROVIDER_UNAVAILABLE' });
  await provider.remove(target);
  assert.deepEqual(
    calls.slice(-2).map(({ url, options }) => [url, options.method]),
    [
      ['https://api.openai.com/v1/vector_stores/vs_fixture/files/file-mocked', 'DELETE'],
      ['https://api.openai.com/v1/files/file-mocked', 'DELETE'],
    ],
  );
});
test('keeps cleanup pending after file deletion failure and retries a withdrawn source safely', async () => {
  let failRemoval = true;
  const attempts = [];
  const app = setup({
    update: {
      attach: async () => 'completed',
      async remove(input) {
        attempts.push(input);
        if (failRemoval) throw new Error('private-provider-delete-error');
      },
    },
  });
  const {
    data: {
      papers: [active],
    },
  } = await app.send(registration);
  const withdrawal = await app.send({ action: 'withdraw', id: active.id, version: active.version });
  assert.equal(withdrawal.status, 200);
  const [withdrawn] = withdrawal.data.papers;
  assert.equal(withdrawn.state, 'withdrawn');
  assert.equal(withdrawn.cleanupPending, true);
  assert.equal(Object.hasOwn(withdrawn, 'retiredFileIds'), false);
  assert.equal(JSON.stringify(withdrawal).includes('private-provider-delete-error'), false);
  assert.equal(app.rows.get(active.id).active, null);
  assert.deepEqual(app.rows.get(active.id).retiredFileIds, ['file-fixture-id-2']);
  failRemoval = false;
  const retry = await app.send({ action: 'refresh', id: active.id, version: withdrawn.version });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.papers[0].cleanupPending, false);
  assert.equal(retry.data.papers[0].state, 'withdrawn');
  assert.equal(attempts.length, 2);
});

test('normalizes punctuation-preserving source excerpts across line wrapping and rejects short excerpts', async () => {
  const app = setup();
  expectError(
    await app.send({ ...registration, paper: { ...paper, quote: '     short\r\n ' } }),
    400,
    'INVALID_PAPER',
  );
  const result = await app.send({
    ...registration,
    paper: { ...paper, quote: ' A useful  example\n \tcontains supporting text.\r\n' },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.papers[0].quote, 'A useful example contains supporting text.');
});

const approvedId = 'emotion-naming';
const fixtureApproval = (sourceVersion = 'v1', sha256 = 'a'.repeat(64)) => ({
  id: approvedId,
  paper: {
    ...paper,
    url: '',
    sourceVersion,
    edition: 'Approved edition',
    licenceUrl: 'https://example.test/licence',
  },
  sha256,
});

test('canonical registration reuses the active or pending revision without uploading again', async () => {
  const app = setup({ authorizeUpload: () => fixtureApproval() });
  const first = await app.send(registration);
  assert.equal(first.status, 200);
  const [pending] = first.data.papers;
  assert.equal(pending.id, approvedId);
  assert.equal(pending.sourceVersion, 'v1');
  assert.equal(pending.sha256, 'a'.repeat(64));
  assert.equal(pending.edition, 'Approved edition');
  assert.equal(pending.state, 'indexing');
  assert.equal(app.rows.get(approvedId).pending.sha256, pending.sha256);
  assert.deepEqual(await app.send(registration), first);

  const active = await app.send({ action: 'refresh', id: approvedId, version: pending.version });
  assert.equal(active.data.papers[0].state, 'active');
  assert.deepEqual(await app.send(registration), active);
  assert.equal(app.calls.filter(([method]) => method === 'upload').length, 1);
  const withdrawal = await app.send({
    action: 'withdraw',
    id: approvedId,
    version: active.data.papers[0].version,
  });
  assert.equal(withdrawal.data.papers[0].state, 'withdrawn');
  expectError(await app.send(registration), 409, 'INVALID_PAPER_STATE');
  assert.equal(app.calls.filter(([method]) => method === 'upload').length, 1);
});

test('simultaneous canonical registration resolves both responses without a duplicate provider upload', async () => {
  const app = setup({ authorizeUpload: () => fixtureApproval() });
  let releaseBoth;
  const bothStarted = new Promise(resolve => {
    releaseBoth = resolve;
  });
  let started = 0;
  const read = app.catalog.get;
  app.catalog.get = async (...args) => {
    const previous = await read(...args);
    if (++started <= 2) {
      if (started === 2) releaseBoth();
      await bothStarted;
    }
    return previous;
  };

  const responses = await Promise.all([app.send(registration), app.send(registration)]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal(response.data.papers[0].id, approvedId);
  }
  assert.equal(app.rows.size, 1);
  assert.equal(app.calls.filter(([method]) => method === 'upload').length, 1);
});

test('explicit canonical replacement requires the same paper and a new approved version and digest', async () => {
  let approval = fixtureApproval();
  const app = setup({
    authorizeUpload: () => approval,
    update: { attach: async () => 'completed' },
  });
  const {
    data: {
      papers: [initial],
    },
  } = await app.send(registration);
  const replace = { ...registration, action: 'replace', id: initial.id, version: initial.version };
  expectError(await app.send({ ...replace, id: 'different-paper' }), 400, 'CORPUS_SOURCE_MISMATCH');
  approval = fixtureApproval('v2');
  expectError(await app.send(replace), 409, 'DUPLICATE_REVISION');
  approval = fixtureApproval('v1', 'b'.repeat(64));
  expectError(await app.send(replace), 409, 'DUPLICATE_REVISION');
  approval = fixtureApproval('v2', 'b'.repeat(64));
  expectError(await app.send(registration), 409, 'REPLACEMENT_REQUIRED');
  const complete = await app.send(replace);
  assert.equal(complete.status, 200);
  assert.equal(complete.data.papers[0].sourceVersion, 'v2');
  assert.equal(complete.data.papers[0].sha256, 'b'.repeat(64));
  assert.equal(app.calls.filter(([method]) => method === 'upload').length, 2);
  assert.deepEqual(await app.send(replace), complete);
  assert.equal(app.calls.filter(([method]) => method === 'upload').length, 2);
});

test('rejects unauthorized canonical documents before reserving catalog or reaching OpenAI', async () => {
  const app = setup({
    authorizeUpload() {
      throw Object.assign(new Error('private provider information'), {
        code: 'RESEARCH_DOCUMENT_MISMATCH',
      });
    },
  });
  const response = await app.send(registration);
  expectError(response, 400, 'RESEARCH_DOCUMENT_MISMATCH');
  assert.equal(JSON.stringify(response).includes('private provider information'), false);
  assert.equal(app.rows.size, 0);
  assert.deepEqual(app.calls, []);
});

test('only the trusted handler with the local allowance accepts publisher-size PDF bytes', async () => {
  const publisherSizePdf = Buffer.alloc(4_197_000, 0x20);
  publisherSizePdf.write('%PDF-1.7\n');
  publisherSizePdf.write('\n%%EOF\n', publisherSizePdf.length - 7);
  const body = { ...registration, pdf: publisherSizePdf.toString('base64') };
  const web = setup();
  expectError(await web.send(body), 413, 'REQUEST_TOO_LARGE');
  assert.equal(web.rows.size, 0);

  let matchedBytes = false;
  const local = setup({
    maxPdfBytes: 5 * 1024 * 1024,
    update: {
      async upload({ pdf }) {
        matchedBytes = pdf.equals(publisherSizePdf);
        return 'file-publisher-size-fixture';
      },
      async attach() {
        return 'completed';
      },
    },
  });
  const result = await local.send(body);
  assert.equal(result.status, 200);
  assert.equal(result.data.papers[0].state, 'active');
  assert.equal(matchedBytes, true);

  const tooLarge = Buffer.alloc(5 * 1024 * 1024 + 1, 0x20);
  tooLarge.write('%PDF-1.7\n');
  tooLarge.write('\n%%EOF\n', tooLarge.length - 7);
  expectError(
    await local.send({ ...registration, pdf: tooLarge.toString('base64') }),
    400,
    'INVALID_PDF',
  );
});
