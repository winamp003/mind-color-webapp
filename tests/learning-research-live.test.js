import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEARNING_STORE_NAME,
  LEARNING_RESEARCH_VERSION,
  LEARNING_RESEARCH_SOURCES,
  LEARNING_APPLICATION_CRITERIA,
} from '../server/learning-research-catalog.mjs';
import {
  LEARNING_SEARCH_QUERY,
  learningSourceKey,
  getLearningResearchConfiguration,
  createLiveLearningResearchProvider,
} from '../server/learning-research-live.mjs';

const paper = LEARNING_RESEARCH_SOURCES[0],
  definition = paper.evidence[0],
  criterion = LEARNING_APPLICATION_CRITERIA[0];
function setup() {
  const doc = {
    sourceId: paper.id,
    edition: paper.edition.id,
    sha256: paper.documentHash,
    fileId: 'file-learningfixture',
    sourceKey: learningSourceKey(paper.id, paper.documentHash),
    indexingStatus: 'completed',
    rights: {
      approved: true,
      basis: 'written-permission',
      reviewedBy: 'synthetic-reviewer',
      reviewedAt: '2026-12-07T00:00:00.000Z',
      reference: 'SYNTHETIC_PERMISSION_REFERENCE',
    },
  };
  const approved = {
    criterionId: criterion.id,
    sourceId: paper.id,
    version: criterion.version,
    approved: true,
    reviewedBy: 'synthetic-teacher',
    reviewedAt: '2026-12-07T00:00:00.000Z',
    allowedSubjects: ['수학'],
    allowedGrades: ['7'],
  };
  const receipt = {
    schemaVersion: 1,
    storeName: LEARNING_STORE_NAME,
    corpusVersion: LEARNING_RESEARCH_VERSION,
    vectorStoreId: 'vs_learningfixture',
    sources: [doc],
  };
  const permissions = { schemaVersion: 1, criteria: [approved] };
  const env = {
    OPENAI_API_KEY: 'SYNTHETIC_API_AUTH',
    OPENAI_MODEL: 'gpt-6-luna',
    VECTOR_STORE_ID: 'vs_emotionfixture',
    LEARNING_VECTOR_STORE_ID: receipt.vectorStoreId,
    LEARNING_RESEARCH_API_ENABLED: 'true',
    LEARNING_RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(receipt),
    LEARNING_APPROVED_CRITERIA: JSON.stringify(permissions),
  };
  return {
    env,
    doc,
    approved,
    receipt,
    permissions,
    sync() {
      env.LEARNING_RESEARCH_APPROVED_DOCUMENTS = JSON.stringify(receipt);
      env.LEARNING_APPROVED_CRITERIA = JSON.stringify(permissions);
    },
  };
}
const validText = () => definition.quote + '\n' + definition.page + '\n';
const result = (hits = [{ file_id: 'file-learningfixture', text: validText() }]) => ({
  status: 'completed',
  model: 'gpt-6-luna',
  usage: { input_tokens: 100, output_tokens: 2, total_tokens: 102 },
  output: [{ type: 'file_search_call', status: 'completed', results: hits }],
});
const response = v =>
  new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
function harness(s = setup(), build = () => result()) {
  const calls = [];
  const provider = createLiveLearningResearchProvider({
    env: s.env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options, payload: JSON.parse(options.body) });
      return response(await build());
    },
  });
  return { s, calls, provider };
}

test('independent live namespace uses only approved corpus and explicit per-criterion scope', () => {
  const s = setup(),
    c = getLearningResearchConfiguration(s.env);
  assert.equal(c.storeName, LEARNING_STORE_NAME);
  assert.equal(c.storeId, 'vs_learningfixture');
  assert.equal(c.documents.length, 1);
  assert.equal(c.criteria.length, 1);
  assert.equal(c.heldSources.length, 2);
  assert.deepEqual(c.criteria[0].allowedSubjects, ['수학']);
  assert.deepEqual(c.criteria[0].allowedGrades, ['7']);
  assert.equal(c.criteria[0].status, 'draft');
});
test('disabled, missing, empty and emotion-store collision configurations stay held without fetch', async () => {
  for (const mutate of [
    s => (s.env.LEARNING_RESEARCH_API_ENABLED = 'false'),
    s => delete s.env.OPENAI_API_KEY,
    s => {
      s.receipt.sources = [];
      s.sync();
    },
    s => (s.env.LEARNING_VECTOR_STORE_ID = s.env.VECTOR_STORE_ID),
    s => (s.env.LEARNING_RESEARCH_APPROVED_DOCUMENTS = '{}'),
  ]) {
    const s = setup();
    mutate(s);
    const h = harness(s);
    assert.equal(h.provider.canSearch, false);
    const found = await h.provider.search();
    assert.equal(h.calls.length, 0);
    assert.deepEqual(found.evidence, []);
    assert.equal(found.mock, false);
    assert.equal(found.actualApiAttempts, 0);
    assert.equal(found.observation.apiAttemptCount, 0);
  }
});
test('rights, exact hash, edition, file ID, indexing status and source key are independently mandatory', () => {
  const changes = [
    ['sha256', '0'.repeat(64)],
    ['edition', 'other-edition'],
    ['fileId', 'attacker'],
    ['sourceKey', 'arbitrary'],
    ['indexingStatus', 'in_progress'],
  ];
  for (const [field, value] of changes) {
    const s = setup();
    s.doc[field] = value;
    s.sync();
    assert.equal(harness(s).provider.canSearch, false, field);
  }
  for (const mutate of [
    r => (r.approved = false),
    r => (r.basis = 'public-url'),
    r => (r.reference = ''),
    r => (r.reviewedAt = 'yesterday'),
  ]) {
    const s = setup();
    mutate(s.doc.rights);
    s.sync();
    assert.equal(harness(s).provider.canSearch, false);
  }
});
test('draft, wrong source/version, duplicate and unspecified-scope criteria cannot authorize search', () => {
  for (const mutate of [
    a => (a.approved = false),
    a => (a.sourceId = 'sargazi-2024'),
    a => (a.version = 99),
    a => (a.allowedSubjects = []),
    a => (a.allowedGrades = []),
    a => (a.allowedSubjects = ['*']),
  ]) {
    const s = setup();
    mutate(s.approved);
    s.sync();
    assert.equal(harness(s).provider.canSearch, false);
  }
  const s = setup();
  s.permissions.criteria.push({ ...s.approved });
  s.sync();
  assert.equal(harness(s).provider.canSearch, false);
});
test('duplicate JSON keys and duplicate document IDs/file IDs are rejected rather than last-value wins', () => {
  const s = setup();
  s.env.LEARNING_RESEARCH_APPROVED_DOCUMENTS = s.env.LEARNING_RESEARCH_APPROVED_DOCUMENTS.replace(
    '"schemaVersion":1',
    '"schemaVersion":0,"schemaVersion":1',
  );
  assert.equal(harness(s).provider.canSearch, false);
  const other = setup();
  other.receipt.sources.push({ ...other.doc });
  other.sync();
  assert.equal(harness(other).provider.canSearch, false);
});
test('one fixed Responses request sends no student, worksheet, photo, support or arbitrary query', async () => {
  const h = harness();
  const found = await h.provider.search({
    support: { teacherNeeds: 'SYNTHETIC_STUDENT_STORY' },
    query: 'SYNTHETIC_PRIVATE_QUERY',
    studentId: 'SYNTHETIC_UID',
    photo: 'SYNTHETIC_PHOTO',
    base: { title: 'SYNTHETIC_BASE' },
  });
  assert.equal(h.calls.length, 1);
  const { url, options, payload } = h.calls[0];
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.signal instanceof AbortSignal, true);
  assert.equal(payload.model, 'gpt-6-luna');
  assert.equal(payload.input, LEARNING_SEARCH_QUERY);
  assert.equal(payload.store, false);
  assert.equal(payload.max_tool_calls, 1);
  assert.equal(payload.max_output_tokens, 512);
  assert.deepEqual(payload.include, ['file_search_call.results']);
  assert.deepEqual(payload.tool_choice, { type: 'file_search' });
  assert.equal(payload.tools.length, 1);
  assert.deepEqual(payload.tools[0].vector_store_ids, ['vs_learningfixture']);
  assert.deepEqual(payload.tools[0].filters, {
    type: 'in',
    key: 'source_key',
    value: [h.s.doc.sourceKey],
  });
  assert.ok(Buffer.byteLength(options.body, 'utf8') <= 4096);
  assert.ok(!JSON.stringify(payload).includes('SYNTHETIC_'));
  assert.equal(found.actualApiAttempts, 1);
  assert.equal(found.observation.apiAttemptCount, 1);
  assert.equal(found.observation.rag.fileSearchCalls, 1);
  assert.equal(found.observation.usage.inputTokens, 100);
});
test('verified hits return proof-bound draft criteria while leaving individual teacher review required', async () => {
  const h = harness(),
    found = await h.provider.search(),
    e = found.evidence[0],
    c = found.criteria[0];
  assert.equal(found.evidence.length, 1);
  assert.equal(found.criteria.length, 1);
  assert.equal(found.mock, false);
  assert.equal(c.status, 'draft');
  assert.equal(c.id, criterion.id);
  assert.equal(e.verified, true);
  assert.equal(e.mock, false);
  assert.equal(e.externalUseAllowed, true);
  assert.equal(e.registration, 'approved');
  assert.equal(e.fileId, h.s.doc.fileId);
  assert.equal(e.page, definition.page);
  assert.equal(e.quote, definition.quote);
  assert.match(e.retrievalProof, /^[a-f0-9]{64}$/);
  assert.equal(h.provider.trustedLive, true);
  assert.equal(h.provider.validateEvidence(e, c), true);
});
test('only same-file contiguous quotes with an unambiguous standalone printed-page line are evidence', async () => {
  const cases = [
    [{ file_id: 'file-other', text: validText() }],
    [{ file_id: 'file-learningfixture', text: definition.quote + '\n9999' }],
    [{ file_id: 'file-learningfixture', text: definition.quote + ' page ' + definition.page }],
    [
      {
        file_id: 'file-learningfixture',
        text: definition.quote + '\n' + definition.page + '\n7167\n',
      },
    ],
    [{ file_id: 'file-learningfixture', text: definition.quote }],
    [
      {
        file_id: 'file-learningfixture',
        text: definition.quote.slice(0, 20) + '\n' + definition.page,
      },
      { file_id: 'file-learningfixture', text: definition.quote.slice(20) },
    ],
    [{ file_id: 'file-learningfixture', text: 'References\n' + validText() }],
  ];
  for (const hits of cases) {
    const h = harness(setup(), () => result(hits));
    const found = await h.provider.search();
    assert.deepEqual(found.evidence, []);
    assert.deepEqual(found.criteria, []);
    assert.equal(found.observation.rag.approvalVerification, 'no-evidence');
  }
});
test('soft hyphen and line-wrap normalization preserve a real contiguous excerpt without joining hits', async () => {
  const text =
    definition.quote.replace('outputs', 'out\u00adputs').replaceAll(' ', '\n') +
    '\n' +
    definition.page;
  const h = harness(setup(), () => result([{ file_id: 'file-learningfixture', text }]));
  assert.equal((await h.provider.search()).evidence.length, 1);
});
test('model answers and citation annotations never substitute for missing File Search tool results', async () => {
  for (const value of [
    {
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: validText(),
              annotations: [{ file_id: 'file-learningfixture' }],
            },
          ],
        },
      ],
    },
    { ...result(), output: [{ type: 'file_search_call', status: 'completed' }] },
    { ...result(), output: [...result().output, ...result().output] },
    { ...result(), status: 'incomplete' },
  ]) {
    const h = harness(setup(), () => value);
    await assert.rejects(
      h.provider.search(),
      e => e.code === 'LEARNING_RESEARCH_UNAVAILABLE' && e.observation.apiAttemptCount === 1,
    );
    assert.equal(h.calls.length, 1);
  }
});
test('stored evidence detects tampered hash/page/quote/file/proof and changed criterion methods/scopes', async () => {
  const h = harness(),
    found = await h.provider.search(),
    e = found.evidence[0],
    c = found.criteria[0];
  for (const [key, value] of [
    ['documentHash', '0'.repeat(64)],
    ['page', '9999'],
    ['quote', 'invented quote'],
    ['fileId', 'file-other'],
    ['retrievalProof', '0'.repeat(64)],
    ['registration', 'held'],
  ])
    assert.equal(h.provider.validateEvidence({ ...e, [key]: value }, c), false, key);
  for (const [key, value] of [
    ['quote', 'invented'],
    ['version', 99],
    ['method', 'invented method'],
    ['allowedChanges', ['requiredTasks']],
    ['allowedSubjects', ['국어']],
    ['allowedGrades', ['12']],
  ])
    assert.equal(h.provider.validateEvidence(e, { ...c, [key]: value }), false, key);
  assert.equal(h.provider.validateEvidence({ ...e, retrievalProof: undefined }, c), false);
  assert.equal(h.provider.validateEvidence({ ...e, untrusted: 'extra' }, c), false);
});
test('current rights or criterion revocation immediately invalidates previously verified evidence', async () => {
  for (const revoke of [
    s => (s.doc.rights.approved = false),
    s => (s.approved.approved = false),
    s => (s.doc.fileId = 'file-replaced'),
    s => (s.approved.allowedGrades = ['8']),
  ]) {
    const h = harness(),
      found = await h.provider.search();
    revoke(h.s);
    h.s.sync();
    assert.equal(h.provider.validateEvidence(found.evidence[0], found.criteria[0]), false);
  }
});
test('revocation while upstream search is pending discards late evidence', async () => {
  const s = setup(),
    h = harness(s, () => {
      s.doc.rights.approved = false;
      s.sync();
      return result();
    });
  const found = await h.provider.search();
  assert.deepEqual(found.evidence, []);
  assert.deepEqual(found.criteria, []);
  assert.equal(found.actualApiAttempts, 1);
});
test('HTTP/network failures are safe, never retried and never replaced with mock evidence', async () => {
  for (const upstream of [
    async () => new Response('SYNTHETIC_PRIVATE_UPSTREAM_ERROR', { status: 429 }),
    async () => {
      throw Error('SYNTHETIC_PRIVATE_UPSTREAM_ERROR');
    },
  ]) {
    let calls = 0;
    const s = setup(),
      provider = createLiveLearningResearchProvider({
        env: s.env,
        fetchImpl: async () => {
          calls++;
          return upstream();
        },
      });
    await assert.rejects(provider.search(), e => {
      assert.equal(e.code, 'LEARNING_RESEARCH_UNAVAILABLE');
      assert.ok(!JSON.stringify(e).includes('SYNTHETIC_PRIVATE'));
      assert.ok(!e.message.includes('SYNTHETIC_PRIVATE'));
      assert.equal(e.observation.apiAttemptCount, 1);
      return true;
    });
    assert.equal(calls, 1);
  }
});
test('already-cancelled requests do not make a paid attempt', async () => {
  const h = harness(),
    controller = new AbortController();
  controller.abort();
  await assert.rejects(
    h.provider.search({ signal: controller.signal }),
    e =>
      e.code === 'LEARNING_RESEARCH_UNAVAILABLE' &&
      e.observation.apiAttemptCount === 0 &&
      e.observation.diagnosticCode === 'CANCELLED',
  );
  assert.equal(h.calls.length, 0);
});
test('cancellation bounds a pending fetch even if the mock ignores its signal', async () => {
  const s = setup(),
    controller = new AbortController();
  let calls = 0;
  const provider = createLiveLearningResearchProvider({
    env: s.env,
    fetchImpl: async () => {
      calls++;
      return new Promise(() => {});
    },
  });
  const pending = provider.search({ signal: controller.signal });
  controller.abort();
  await assert.rejects(
    pending,
    e => e.observation.diagnosticCode === 'CANCELLED' && e.observation.apiAttemptCount === 1,
  );
  assert.equal(calls, 1);
});
test('timeout bounds one attempt and records unknown usage instead of inventing zero', async () => {
  const s = setup();
  let calls = 0;
  const keeper = setTimeout(() => {}, 100);
  try {
    const provider = createLiveLearningResearchProvider({
      env: s.env,
      timeoutMs: 5,
      fetchImpl: async () => {
        calls++;
        return new Promise(() => {});
      },
    });
    await assert.rejects(
      provider.search(),
      e => e.observation.diagnosticCode === 'TIMEOUT' && e.observation.usage.inputTokens === null,
    );
    assert.equal(calls, 1);
  } finally {
    clearTimeout(keeper);
  }
});
test('invalid timeout is rejected before a provider or external request is created', () => {
  for (const timeoutMs of [0, -1, 60001, NaN, 1.5])
    assert.throws(
      () => createLiveLearningResearchProvider({ timeoutMs }),
      /INVALID_LEARNING_RESEARCH_TIMEOUT/,
    );
});

test('only the approved gpt-6-luna model can make a reserved search attempt', async () => {
  for (const model of ['gpt-6', 'gpt-6-luna-2099', 'other-model']) {
    const s = setup();
    s.env.OPENAI_MODEL = model;
    const h = harness(s);
    assert.equal(h.provider.canSearch, false);
    const found = await h.provider.search();
    assert.equal(found.actualApiAttempts, 0);
    assert.deepEqual(found.evidence, []);
    assert.equal(h.calls.length, 0);
  }
});
test('oversized or malformed response streams fail safely after one bounded attempt', async () => {
  for (const body of ['x'.repeat(131073), '{invalid-json']) {
    const s = setup();
    let calls = 0;
    const provider = createLiveLearningResearchProvider({
      env: s.env,
      fetchImpl: async () => {
        calls++;
        return new Response(body);
      },
    });
    await assert.rejects(
      provider.search(),
      e =>
        e.code === 'LEARNING_RESEARCH_UNAVAILABLE' &&
        e.observation.apiAttemptCount === 1 &&
        e.observation.diagnosticCode === 'INVALID_AI_OUTPUT',
    );
    assert.equal(calls, 1);
  }
});
