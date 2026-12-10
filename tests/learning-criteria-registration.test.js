import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, relative, isAbsolute, sep, basename } from 'node:path';
import { getLearningCriteriaCorpus } from '../server/learning-criteria-documents.mjs';
import {
  createLearningRegistrationTemplate,
  runLearningRegistration,
} from '../scripts/register-learning-papers.mjs';
const corpus = getLearningCriteriaCorpus(),
  STORE = 'vs_criteria_registration_fixture';
const json = value =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'mind-color-criteria-test-'));
  mkdirSync(join(root, '.tools/learning-research'), { recursive: true });
  t.after(() => {
    const base = resolve(tmpdir()),
      target = resolve(root),
      r = relative(base, target);
    if (
      !r ||
      isAbsolute(r) ||
      r === '..' ||
      r.startsWith('..' + sep) ||
      !basename(target).startsWith('mind-color-criteria-test-')
    )
      throw Error('UNSAFE_TEST_CLEANUP');
    rmSync(target, { recursive: true, force: true });
  });
  const manifest = createLearningRegistrationTemplate({ corpus });
  for (const source of corpus.sources)
    writeFileSync(join(root, '.tools/learning-research', source.fileName), source.content);
  for (const s of manifest.sources) {
    s.rights = {
      approved: true,
      basis: 'author-created',
      reviewedBy: 'synthetic-owner',
      reviewedAt: '2026-12-07T00:00:00.000Z',
      reference: 'SYNTHETIC_DOCUMENT_APPROVAL',
    };
    for (const c of s.criteria)
      Object.assign(c, {
        approved: true,
        reviewedBy: 'synthetic-teacher',
        reviewedAt: '2026-12-07T00:00:00.000Z',
        allowedSubjects: ['신재생에너지'],
        allowedGrades: ['10'],
      });
  }
  const manifestPath = '.tools/learning-research/approval.json',
    out = '.tools/learning-research/registration.json',
    env = {
      OPENAI_API_KEY: 'SYNTHETIC_REGISTRATION_KEY',
      LEARNING_RESEARCH_UPLOADS_ENABLED: 'true',
      LEARNING_STORAGE_BUDGET_USD: '0.05',
      VECTOR_STORE_ID: 'vs_emotion_fixture',
    };
  const f = {
    root,
    manifest,
    manifestPath,
    out,
    env,
    save() {
      writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    },
    async plan() {
      f.save();
      return runLearningRegistration(['--criteria', '--plan', '--manifest', manifestPath], {
        root,
        env,
      });
    },
    async apply(fetchImpl) {
      const plan = await f.plan();
      return runLearningRegistration(
        [
          '--criteria',
          '--apply',
          '--confirm-live',
          '--manifest',
          manifestPath,
          '--confirm-review',
          plan.review,
          '--out',
          out,
        ],
        { root, env, fetchImpl, sleep: async () => {} },
      );
    },
  };
  f.save();
  return f;
}
function provider({ beforeRows = [], afterRows, bodyCheck } = {}) {
  const calls = [],
    files = new Map();
  let created = false,
    listing = 0;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    const p = new URL(url).pathname;
    if (opts.method === 'GET' && p === '/v1/vector_stores') {
      listing++;
      return json({
        data: created
          ? (afterRows ?? [
              {
                id: STORE,
                name: 'mind-color-learning-v1',
                usage_bytes: 30000,
                status: 'completed',
              },
            ])
          : beforeRows,
        has_more: false,
      });
    }
    if (opts.method === 'POST' && p === '/v1/vector_stores') {
      const body = JSON.parse(opts.body);
      assert.deepEqual(body.expires_after, { anchor: 'last_active_at', days: 30 });
      created = true;
      return json({ id: STORE, name: 'mind-color-learning-v1', file_counts: { total: 0 } });
    }
    if (opts.method === 'POST' && p === '/v1/files') {
      const form = opts.body,
        file = form.get('file');
      assert.equal(form.get('purpose'), 'assistants');
      assert.equal(form.get('expires_after[anchor]'), 'created_at');
      assert.equal(form.get('expires_after[seconds]'), '2592000');
      assert.equal(file.type, 'text/markdown');
      const source = corpus.sources.find(s => s.fileName === file.name);
      assert.ok(source);
      assert.equal(await file.text(), source.content);
      bodyCheck?.(file);
      const id = 'file-criteria_registration_' + files.size;
      files.set(id, { source });
      return json({ id, purpose: 'assistants' });
    }
    if (opts.method === 'POST' && p === '/v1/vector_stores/' + STORE + '/files') {
      const body = JSON.parse(opts.body),
        row = files.get(body.file_id);
      assert.ok(row);
      assert.deepEqual(body.chunking_strategy, {
        type: 'static',
        static: { max_chunk_size_tokens: 4096, chunk_overlap_tokens: 0 },
      });
      assert.ok(Buffer.byteLength(row.source.content, 'utf8') <= 64 * 1024);
      assert.ok(row.source.content.indexOf(row.source.evidence[0].quote) < 500);
      assert.ok(row.source.content.indexOf('기준: ' + row.source.evidence[0].page) < 500);
      row.attributes = body.attributes;
      return json({
        id: body.file_id,
        vector_store_id: STORE,
        status: 'in_progress',
        attributes: row.attributes,
      });
    }
    if (opts.method === 'GET' && p.startsWith('/v1/vector_stores/' + STORE + '/files/')) {
      const id = p.split('/').at(-1),
        row = files.get(id);
      return json({ id, vector_store_id: STORE, status: 'completed', attributes: row.attributes });
    }
    throw Error('UNEXPECTED_MOCK_REQUEST');
  };
  return { fetchImpl, calls };
}
test('criteria template and unapproved manifest remain offline with independent MD hashes', async t => {
  const f = setup(t),
    template = createLearningRegistrationTemplate({ corpus });
  assert.equal(template.sources[0].rights.approved, false);
  assert.ok(template.sources[0].filePath.endsWith('-teacher-criteria.md'));
  for (const s of f.manifest.sources) s.rights.approved = false;
  const plan = await f.plan();
  assert.equal(plan.status, 'held');
  assert.equal(plan.sourceCount, 0);
  assert.equal(plan.apiAttempts, 0);
});
test('only canonical independent documents and author-created rights are selected', async t => {
  for (const change of ['text', 'pdf', 'rights']) {
    const f = setup(t);
    if (change === 'text')
      writeFileSync(
        join(f.root, f.manifest.sources[0].filePath),
        corpus.sources[0].content + 'extra',
      );
    if (change === 'pdf')
      writeFileSync(
        join(f.root, f.manifest.sources[0].filePath),
        '%PDF-1.7\nORIGINAL_DOCUMENT\n%%EOF',
      );
    if (change === 'rights') f.manifest.sources[0].rights.basis = 'written-permission';
    const p = await f.plan();
    assert.equal(p.sourceCount, 2);
    assert.ok(p.heldSources.some(s => s.sourceId === corpus.sources[0].id));
    assert.equal(p.apiAttempts, 0);
  }
});
test('new-store paid budget replaces organization and free-allowance gates while duplicates remain blocked', async t => {
  for (const rows of [
    [{ id: 'vs_other', name: 'other', usage_bytes: 2147483648, status: 'completed' }],
    [{ id: 'vs_other', name: 'other' }],
  ]) {
    const f = setup(t),
      mock = provider({ beforeRows: rows });
    assert.equal((await f.apply(mock.fetchImpl)).status, 'registered');
  }
  const duplicate = setup(t),
    mock = provider({
      beforeRows: [{ id: 'vs_existing_learning', name: 'mind-color-learning-v1' }],
    });
  const blocked = await duplicate.apply(mock.fetchImpl);
  assert.equal(blocked.code, 'DUPLICATE_LEARNING_STORE_REVIEW_REQUIRED');
  assert.ok(mock.calls.every(c => c.opts.method === 'GET'));
  const costly = setup(t),
    oversize = provider({
      afterRows: [
        { id: STORE, name: 'mind-color-learning-v1', usage_bytes: 18000000, status: 'completed' },
      ],
    });
  const result = await costly.apply(oversize.fetchImpl);
  assert.equal(result.code, 'STORAGE_BUDGET_EXCEEDED');
  const state = JSON.parse(readFileSync(join(costly.root, costly.out), 'utf8'));
  assert.equal(state.registration.status, 'review-required');
  assert.ok(state.management.storageAfter.estimated30DayUsd > 0.05);
  const unknown = setup(t),
    missing = provider({
      afterRows: [{ id: STORE, name: 'mind-color-learning-v1', status: 'completed' }],
    });
  assert.equal((await unknown.apply(missing.fetchImpl)).code, 'STORAGE_USAGE_UNAVAILABLE');
});
test('three approved criteria upload only canonical Markdown, verify both storage reads and resume with zero requests', async t => {
  const f = setup(t),
    mock = provider({
      beforeRows: [
        {
          id: 'vs_emotion_fixture',
          name: 'mind-color-research-v1',
          usage_bytes: 100,
          status: 'completed',
        },
      ],
    });
  const out = await f.apply(mock.fetchImpl);
  assert.equal(out.status, 'registered');
  assert.equal(out.sourceCount, 3);
  assert.equal(out.apiAttempts, 12);
  assert.equal(out.receipt.corpusVersion, corpus.version);
  assert.equal(out.receipt.sources.length, 3);
  assert.ok(out.receipt.sources.every(r => r.indexingStatus === 'completed'));
  const state = JSON.parse(readFileSync(join(f.root, f.out), 'utf8'));
  assert.equal(state.management.deletionOwner, 'project-owner');
  assert.equal(state.management.originalPaperUploads, false);
  assert.equal(
    Date.parse(state.management.reviewDueAt) - Date.parse(state.management.createdAt),
    30 * 86400000,
  );
  assert.equal(state.management.storageBefore.usedBytes, 100);
  assert.equal(state.management.storageAfter.newStoreBytes, 30000);
  assert.equal(state.management.storageAfter.freeAllowanceAssumed, false);
  assert.ok(state.management.storageAfter.estimated30DayUsd < 0.05);
  assert.equal(mock.calls.filter(c => c.url.includes('/responses')).length, 0);
  const repeated = await f.apply(async () => {
    throw Error('NO_DUPLICATE_REQUEST');
  });
  assert.equal(repeated.status, 'already-registered');
  assert.equal(repeated.apiAttempts, 0);
});
