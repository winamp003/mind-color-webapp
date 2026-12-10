import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createLearningRegistrationTemplate,
  inspectLearningRegistrationPdf,
  runLearningRegistration,
} from '../scripts/register-learning-papers.mjs';
const sha = value => createHash('sha256').update(value).digest('hex'),
  storeName = 'mind-color-learning-v1';
async function fixture(action) {
  const parent = mkdtempSync(path.join(tmpdir(), 'learning-registration-test-')),
    root = path.join(parent, 'workspace'),
    cache = path.join(root, '.tools', 'learning-research');
  mkdirSync(cache, { recursive: true });
  const catalog = { storeName, version: 'fixture-learning-v1', sources: [], criteria: [] };
  for (const id of ['fixture-a', 'fixture-b', 'fixture-c']) {
    const bytes = Buffer.from('%PDF-1.7\nSYNTHETIC_TEST_ONLY ' + id + '\n%%EOF\n');
    catalog.sources.push({
      id,
      originalSha256: sha(bytes),
      edition: { id: 'fixture-publisher-v1' },
    });
    catalog.criteria.push({ id: 'CRITERION-' + id, sourceId: id, version: 1 });
    writeFileSync(path.join(cache, id + '.pdf'), bytes);
  }
  const manifest = createLearningRegistrationTemplate({ corpus: catalog });
  for (const row of manifest.sources) {
    row.rights = {
      approved: true,
      basis: 'institutional-review',
      reviewedBy: 'Synthetic reviewer',
      reviewedAt: '2026-12-07T00:00:00.000Z',
      reference: 'SYNTHETIC_TEST_PERMISSION_NOT_A_REAL_GRANT',
    };
    for (const c of row.criteria)
      Object.assign(c, {
        approved: true,
        reviewedBy: 'Synthetic teacher',
        reviewedAt: '2026-12-07T00:00:00Z',
        allowedSubjects: ['Science'],
        allowedGrades: ['Grade 10'],
      });
  }
  const manifestPath = path.join(cache, 'approval.local.json'),
    output = path.join(cache, 'registration.local.json'),
    env = {
      OPENAI_API_KEY: 'synthetic-learning-provider-value',
      LEARNING_RESEARCH_UPLOADS_ENABLED: 'true',
      VECTOR_STORE_ID: 'vs_existing_emotion_fixture',
    };
  const save = () => writeFileSync(manifestPath, JSON.stringify(manifest));
  save();
  const args = ['--manifest', manifestPath],
    options = { root, corpus: catalog, env, sleep: async () => {} };
  try {
    await action({
      parent,
      root,
      cache,
      catalog,
      manifest,
      manifestPath,
      output,
      env,
      args,
      options,
      save,
    });
  } finally {
    if (
      path.dirname(parent) !== path.resolve(tmpdir()) ||
      !path.basename(parent).startsWith('learning-registration-test-')
    )
      throw Error('UNSAFE_FIXTURE_CLEANUP');
    rmSync(parent, { recursive: true, force: true });
  }
}
async function plan(f) {
  const value = await runLearningRegistration(f.args, {
    ...f.options,
    fetchImpl: () => {
      throw Error('OFFLINE_REQUEST_FORBIDDEN');
    },
  });
  assert.equal(value.status, 'ready-for-review');
  return value;
}
const applyArgs = (f, p) => [
  '--apply',
  '--confirm-live',
  ...f.args,
  '--confirm-review',
  p.review,
  '--out',
  f.output,
];
function provider(
  f,
  { pending = false, store = storeName, wrongAttachment = false, failUpload = false } = {},
) {
  const calls = [],
    files = new Map();
  let forceComplete = false;
  const fetchImpl = async (url, options) => {
    const route = new URL(url).pathname.replace('/v1', '');
    calls.push({ method: options.method, route });
    assert.equal(options.headers.Authorization, 'Bearer ' + f.env.OPENAI_API_KEY);
    assert.equal(options.redirect, 'error');
    if (route === '/vector_stores' && options.method === 'POST') {
      assert.equal(JSON.parse(options.body).name, storeName);
      return Response.json({ id: 'vs_learning_fixture', name: store, file_counts: { total: 0 } });
    }
    if (route === '/vector_stores/vs_learning_fixture' && options.method === 'GET')
      return Response.json({
        id: 'vs_learning_fixture',
        name: store,
        file_counts: { total: files.size },
      });
    if (route === '/files' && options.method === 'POST') {
      if (failUpload) throw Error('PRIVATE_RAW_UPSTREAM_CANARY');
      assert.equal(options.body.get('purpose'), 'assistants');
      const file = options.body.get('file'),
        id = file.name.replace(/\.pdf$/, '');
      assert.equal(
        sha(Buffer.from(await file.arrayBuffer())),
        f.catalog.sources.find(v => v.id === id).originalSha256,
      );
      return Response.json({ id: 'file-' + id, purpose: 'assistants' });
    }
    if (route === '/vector_stores/vs_learning_fixture/files' && options.method === 'POST') {
      const body = JSON.parse(options.body),
        id = body.file_id;
      const value = {
        id,
        vector_store_id: 'vs_learning_fixture',
        status: 'in_progress',
        attributes: body.attributes,
      };
      assert.equal(
        value.attributes.source_key,
        value.attributes.source_id + ':' + value.attributes.sha256,
      );
      files.set(id, value);
      return Response.json({
        ...value,
        ...(wrongAttachment ? { attributes: { ...value.attributes, source_key: 'forged' } } : {}),
      });
    }
    if (route.startsWith('/vector_stores/vs_learning_fixture/files/') && options.method === 'GET') {
      const id = route.split('/').at(-1),
        value = files.get(id);
      assert.ok(value);
      return Response.json({
        ...value,
        status: pending && !forceComplete ? 'in_progress' : 'completed',
      });
    }
    throw Error('UNEXPECTED_SYNTHETIC_API_ROUTE');
  };
  return {
    calls,
    fetchImpl,
    complete() {
      forceComplete = true;
    },
  };
}

test('default and template are offline and never grant upload or teacher approval', async () =>
  fixture(async f => {
    let calls = 0;
    const options = {
      ...f.options,
      fetchImpl: () => {
        calls++;
        throw Error('no request');
      },
    };
    const empty = await runLearningRegistration([], options),
      template = await runLearningRegistration(['--template'], options);
    assert.equal(empty.status, 'approval-required');
    assert.equal(template.status, 'template');
    assert.ok(
      template.template.sources.every(
        row => row.rights.approved === false && row.criteria.every(c => c.approved === false),
      ),
    );
    assert.equal(calls, 0);
    assert.equal(existsSync(f.output), false);
  }));

test('local inspection checks exact bytes without granting rights and rejects unsafe paths', async () =>
  fixture(async f => {
    const first = f.catalog.sources[0],
      file = path.join(f.cache, first.id + '.pdf'),
      value = inspectLearningRegistrationPdf(first.id, file, { root: f.root, corpus: f.catalog });
    assert.equal(value.sha256, first.originalSha256);
    assert.equal(value.matchesCatalog, true);
    assert.equal(value.externalUploadApproved, false);
    assert.equal(JSON.stringify(value).includes(file), false);
    writeFileSync(path.join(f.root, 'not-a-source.pdf'), readFileSync(file));
    assert.throws(
      () =>
        inspectLearningRegistrationPdf(first.id, path.join(f.root, 'not-a-source.pdf'), {
          root: f.root,
          corpus: f.catalog,
        }),
      error => error.code === 'UNSAFE_LOCAL_PATH',
    );
    const external = path.join(f.parent, 'external-pdfs');
    mkdirSync(external);
    writeFileSync(path.join(external, first.id + '.pdf'), readFileSync(file));
    const link = path.join(f.cache, 'linked-directory');
    symlinkSync(external, link, 'junction');
    assert.throws(
      () =>
        inspectLearningRegistrationPdf(first.id, path.join(link, first.id + '.pdf'), {
          root: f.root,
          corpus: f.catalog,
        }),
      error => error.code === 'UNSAFE_LOCAL_PATH',
    );
  }));

test('plan binds bytes, edition, rights, criterion version and subject/grade scopes without provider calls', async () =>
  fixture(async f => {
    const first = await plan(f);
    f.manifest.sources[0].criteria[0].allowedGrades = ['Grade 11'];
    f.save();
    assert.notEqual((await plan(f)).review, first.review);
    f.manifest.sources[0].edition = 'unapproved-edition';
    f.save();
    const held = await runLearningRegistration(f.args, f.options);
    assert.equal(held.sourceCount, 2);
    assert.ok(held.heldSources.some(row => row.code === 'CATALOG_APPROVAL_MISMATCH'));
    assert.equal(existsSync(f.output), false);
  }));

test('unknown papers, missing rights and empty criterion scopes are excluded while approved papers remain selectable', async () =>
  fixture(async f => {
    f.manifest.sources[0].rights.approved = false;
    f.manifest.sources[1].criteria[0].allowedSubjects = [];
    f.manifest.sources[2] = { sourceId: 'unlisted-file' };
    f.save();
    const value = await runLearningRegistration(f.args, f.options);
    assert.equal(value.status, 'held');
    assert.equal(value.sourceCount, 0);
    assert.deepEqual(
      value.heldSources.map(row => row.code),
      ['RIGHTS_APPROVAL_REQUIRED', 'CRITERION_APPROVAL_REQUIRED', 'UNKNOWN_SOURCE_EXCLUDED'],
    );
  }));

test('apply requires both live flags, exact reviewed batch, enabled uploads and a server key before requests', async () =>
  fixture(async f => {
    const p = await plan(f);
    let calls = 0;
    const fetchImpl = () => {
      calls++;
      throw Error('unexpected');
    };
    const cases = [
      { args: ['--apply', ...f.args], code: 'LIVE_CONFIRMATION_REQUIRED' },
      { args: applyArgs(f, { review: '0'.repeat(64) }), code: 'REVIEW_MISMATCH' },
      {
        env: { ...f.env, LEARNING_RESEARCH_UPLOADS_ENABLED: 'false' },
        code: 'LEARNING_UPLOADS_DISABLED',
      },
      { env: { ...f.env, OPENAI_API_KEY: '' }, code: 'OPENAI_NOT_CONFIGURED' },
      {
        env: { ...f.env, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' },
        code: 'UNSAFE_LIVE_ENVIRONMENT',
      },
    ];
    for (const row of cases) {
      const result = await runLearningRegistration(row.args ?? applyArgs(f, p), {
        ...f.options,
        env: row.env ?? f.env,
        fetchImpl,
      });
      assert.equal(result.code, row.code);
    }
    assert.equal(calls, 0);
    assert.equal(existsSync(f.output), false);
  }));

test('three approved files use fixed learning store, exact source keys and provider-compatible completed receipts', async () =>
  fixture(async f => {
    const p = await plan(f),
      api = provider(f),
      value = await runLearningRegistration(applyArgs(f, p), {
        ...f.options,
        fetchImpl: api.fetchImpl,
      });
    assert.equal(value.status, 'registered');
    assert.equal(value.apiAttempts, 10);
    assert.equal(value.receipt.storeName, storeName);
    assert.equal(value.receipt.sources.length, 3);
    assert.ok(
      value.receipt.sources.every(
        row =>
          row.indexingStatus === 'completed' && row.sourceKey === row.sourceId + ':' + row.sha256,
      ),
    );
    assert.deepEqual(
      Object.keys(value.receipt).sort(),
      ['schemaVersion', 'storeName', 'corpusVersion', 'vectorStoreId', 'sources'].sort(),
    );
    assert.deepEqual(
      Object.keys(value.receipt.sources[0]).sort(),
      ['sourceId', 'edition', 'sha256', 'fileId', 'sourceKey', 'indexingStatus', 'rights'].sort(),
    );
    assert.equal(value.approvedCriteria.criteria.length, 3);
    assert.equal(api.calls.filter(row => row.method === 'POST').length, 7);
    assert.equal(api.calls.filter(row => row.method === 'DELETE').length, 0);
    const stored = JSON.parse(readFileSync(f.output, 'utf8'));
    assert.equal(stored.registration.status, 'registered');
    assert.equal(JSON.stringify(stored).includes(f.env.OPENAI_API_KEY), false);
  }));

test('held sources are never uploaded as an unrequested convenience', async () =>
  fixture(async f => {
    f.manifest.sources[1].rights.approved = false;
    f.manifest.sources[2].criteria[0].approved = false;
    f.save();
    const p = await plan(f),
      api = provider(f),
      value = await runLearningRegistration(applyArgs(f, p), {
        ...f.options,
        fetchImpl: api.fetchImpl,
      });
    assert.equal(value.status, 'registered');
    assert.deepEqual(
      value.receipt.sources.map(row => row.sourceId),
      ['fixture-a'],
    );
    assert.equal(api.calls.filter(row => row.route === '/files').length, 1);
  }));

test('emotion store IDs and a different remote name are rejected without writing into another namespace', async () =>
  fixture(async f => {
    f.manifest.vectorStoreId = f.env.VECTOR_STORE_ID;
    f.save();
    const blocked = await runLearningRegistration(f.args, f.options);
    assert.equal(blocked.code, 'EMOTION_STORE_FORBIDDEN');
    f.manifest.vectorStoreId = null;
    f.save();
    const p = await plan(f),
      api = provider(f, { store: 'mind-color-research-v1' }),
      value = await runLearningRegistration(applyArgs(f, p), {
        ...f.options,
        fetchImpl: api.fetchImpl,
      });
    assert.equal(value.code, 'LEARNING_STORE_MISMATCH');
    assert.equal(api.calls.length, 1);
    assert.equal(api.calls.filter(row => row.route === '/files').length, 0);
  }));

test('bounded pending indexing resumes only GETs and completed reruns make zero requests', async () =>
  fixture(async f => {
    const p = await plan(f),
      api = provider(f, { pending: true }),
      options = { ...f.options, fetchImpl: api.fetchImpl };
    const first = await runLearningRegistration(applyArgs(f, p), options);
    assert.equal(first.status, 'indexing-pending');
    assert.equal(first.apiAttempts, 16);
    assert.equal(api.calls.filter(row => row.method === 'GET').length, 9);
    assert.equal(first.receipt, undefined);
    api.complete();
    api.calls.length = 0;
    const second = await runLearningRegistration(applyArgs(f, p), options);
    assert.equal(second.status, 'registered');
    assert.equal(second.writeAttempted, false);
    assert.ok(api.calls.every(row => row.method === 'GET'));
    assert.equal(api.calls.length, 4);
    api.calls.length = 0;
    const third = await runLearningRegistration(applyArgs(f, p), options);
    assert.equal(third.status, 'already-registered');
    assert.equal(third.apiAttempts, 0);
    assert.equal(api.calls.length, 0);
  }));

test('uncertain provider writes are never retried or automatically cleaned up', async () =>
  fixture(async f => {
    const p = await plan(f),
      api = provider(f, { failUpload: true }),
      options = { ...f.options, fetchImpl: api.fetchImpl };
    const first = await runLearningRegistration(applyArgs(f, p), options);
    assert.equal(first.code, 'PROVIDER_TRANSPORT_UNCERTAIN');
    assert.equal(first.writeAttempted, true);
    assert.equal(api.calls.length, 2);
    assert.equal(JSON.stringify(first).includes('PRIVATE_RAW_UPSTREAM_CANARY'), false);
    assert.equal(
      JSON.parse(readFileSync(f.output, 'utf8')).registration.pendingOperation,
      'upload:fixture-a',
    );
    api.calls.length = 0;
    assert.equal(
      (await runLearningRegistration(applyArgs(f, p), options)).code,
      'REMOTE_STATE_REVIEW_REQUIRED',
    );
    assert.equal(api.calls.length, 0);
  }));

test('forged attachment attributes prevent registration and leave a manual-review checkpoint', async () =>
  fixture(async f => {
    const p = await plan(f),
      api = provider(f, { wrongAttachment: true }),
      value = await runLearningRegistration(applyArgs(f, p), {
        ...f.options,
        fetchImpl: api.fetchImpl,
      });
    assert.equal(value.code, 'ATTACHMENT_PROVENANCE_MISMATCH');
    assert.equal(value.receipt, undefined);
    assert.equal(JSON.parse(readFileSync(f.output, 'utf8')).registration.status, 'review-required');
  }));

test('a provider ignoring cancellation still hits a bounded deadline once without raw errors', async () =>
  fixture(async f => {
    const p = await plan(f);
    let calls = 0;
    const value = await runLearningRegistration(applyArgs(f, p), {
      ...f.options,
      timeoutMs: 5,
      fetchImpl: () => {
        calls++;
        return new Promise(() => {});
      },
    });
    assert.equal(value.code, 'PROVIDER_TIMEOUT');
    assert.equal(calls, 1);
    assert.equal(value.apiAttempts, 1);
    assert.equal(value.receipt, undefined);
  }));

test('checkpoint rights or criterion tampering cannot produce a completed reusable receipt', async () =>
  fixture(async f => {
    const p = await plan(f),
      api = provider(f),
      options = { ...f.options, fetchImpl: api.fetchImpl };
    assert.equal((await runLearningRegistration(applyArgs(f, p), options)).status, 'registered');
    const stored = JSON.parse(readFileSync(f.output, 'utf8'));
    stored.sources[0].rights.approved = false;
    writeFileSync(f.output, JSON.stringify(stored));
    api.calls.length = 0;
    assert.equal(
      (await runLearningRegistration(applyArgs(f, p), options)).code,
      'CHECKPOINT_REVIEW_REQUIRED',
    );
    assert.equal(api.calls.length, 0);
  }));

test('changing approved PDF bytes invalidates the reviewed apply before any request', async () =>
  fixture(async f => {
    const p = await plan(f);
    writeFileSync(path.join(f.cache, 'fixture-a.pdf'), '%PDF-1.7\nOTHER_SYNTHETIC_BYTES\n%%EOF\n');
    let calls = 0;
    const value = await runLearningRegistration(applyArgs(f, p), {
      ...f.options,
      fetchImpl: () => {
        calls++;
        throw Error('unexpected');
      },
    });
    assert.equal(value.code, 'REVIEW_MISMATCH');
    assert.equal(calls, 0);
    assert.equal(existsSync(f.output), false);
  }));
