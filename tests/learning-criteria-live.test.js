import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  getLearningCriteriaCorpus,
  LEARNING_CRITERIA_VERSION,
  TEACHER_CRITERIA_KIND,
} from '../server/learning-criteria-documents.mjs';
import {
  LEARNING_RESEARCH_SOURCES,
  LEARNING_RESEARCH_VERSION,
  LEARNING_APPLICATION_CRITERIA,
} from '../server/learning-research-catalog.mjs';
import {
  createLiveLearningResearchProvider,
  getLearningResearchConfiguration,
  getLearningSearchQuery,
  LEARNING_CRITERIA_SEARCH_QUERY,
  LEARNING_SEARCH_QUERY,
  learningSourceKey,
} from '../server/learning-research-live.mjs';

const corpus = getLearningCriteriaCorpus(),
  source = corpus.sources[0],
  criterion = corpus.criteria[0],
  evidence = source.evidence[0];
function fixture() {
  const doc = {
    sourceId: source.id,
    edition: source.edition.id,
    sha256: source.documentHash,
    fileId: 'file-teacher_criteria_fixture',
    sourceKey: learningSourceKey(source.id, source.documentHash),
    indexingStatus: 'completed',
    rights: {
      approved: true,
      basis: 'author-created',
      reviewedBy: 'synthetic-owner',
      reviewedAt: '2026-12-07T00:00:00.000Z',
      reference: 'SYNTHETIC_TEACHER_DOCUMENT_APPROVAL_ONLY',
    },
  };
  const approved = {
    criterionId: criterion.id,
    sourceId: source.id,
    version: criterion.version,
    approved: true,
    reviewedBy: 'synthetic-teacher',
    reviewedAt: '2026-12-07T00:00:00.000Z',
    allowedSubjects: ['신재생에너지', '전기전자'],
    allowedGrades: ['10', '11', '12'],
  };
  const receipt = {
      schemaVersion: 1,
      storeName: corpus.storeName,
      corpusVersion: LEARNING_CRITERIA_VERSION,
      vectorStoreId: 'vs_teacher_criteria_fixture',
      sources: [doc],
    },
    permissions = { schemaVersion: 1, criteria: [approved] };
  const env = {
    OPENAI_API_KEY: 'SYNTHETIC_PROVIDER_AUTH',
    OPENAI_MODEL: 'gpt-6-luna',
    VECTOR_STORE_ID: 'vs_existing_emotion',
    LEARNING_VECTOR_STORE_ID: receipt.vectorStoreId,
    LEARNING_RESEARCH_API_ENABLED: 'true',
    LEARNING_CRITERIA_EXPIRES_AT: '2099-01-01T00:00:00.000Z',
  };
  const value = {
    doc,
    approved,
    receipt,
    permissions,
    env,
    sync() {
      env.LEARNING_RESEARCH_APPROVED_DOCUMENTS = JSON.stringify(receipt);
      env.LEARNING_APPROVED_CRITERIA = JSON.stringify(permissions);
    },
  };
  value.sync();
  return value;
}
const content = () => '기준: ' + evidence.page + '\n' + evidence.quote + '\n';
const response = (hits = [{ file_id: 'file-teacher_criteria_fixture', text: content() }]) => ({
  status: 'completed',
  model: 'gpt-6-luna',
  usage: { input_tokens: 80, output_tokens: 2, total_tokens: 82 },
  output: [{ type: 'file_search_call', status: 'completed', results: hits }],
});
function harness(f = fixture(), result = () => response()) {
  const calls = [];
  const provider = createLiveLearningResearchProvider({
    env: f.env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options, payload: JSON.parse(options.body) });
      return new Response(JSON.stringify(await result()), {
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  return { f, calls, provider };
}

test('teacher criteria use independent Markdown hashes, editions, sections and version-three approvals', () => {
  const f = fixture(),
    c = getLearningResearchConfiguration(f.env);
  assert.equal(c.configured, true);
  assert.equal(c.documents.length, 1);
  assert.equal(c.documentKind, TEACHER_CRITERIA_KIND);
  assert.equal(c.corpusVersion, LEARNING_CRITERIA_VERSION);
  assert.equal(c.searchQuery, LEARNING_CRITERIA_SEARCH_QUERY);
  assert.equal(getLearningSearchQuery(c), c.searchQuery);
  assert.notEqual(c.searchQuery, LEARNING_SEARCH_QUERY);
  assert.equal(c.criteria[0].version, 3);
  assert.equal(c.criteria[0].status, 'draft');
  assert.equal(c.criteria[0].documentKind, TEACHER_CRITERIA_KIND);
  assert.equal(
    source.documentHash,
    createHash('sha256').update(source.content, 'utf8').digest('hex'),
  );
  assert.notEqual(source.documentHash, LEARNING_RESEARCH_SOURCES[0].documentHash);
  assert.equal(evidence.page, 'FACET-01');
  assert.equal(evidence.pdfPage, null);
  assert.notEqual(evidence.quote, LEARNING_RESEARCH_SOURCES[0].evidence[0].quote);
});
test('author-created rights do not authorize the original-paper corpus or other rights bases for teacher documents', () => {
  for (const basis of ['written-permission', 'license-reviewed', 'institutional-review']) {
    const f = fixture();
    f.doc.rights.basis = basis;
    f.sync();
    assert.equal(harness(f).provider.canSearch, false);
  }
  const f = fixture(),
    paper = LEARNING_RESEARCH_SOURCES[0];
  f.receipt.corpusVersion = LEARNING_RESEARCH_VERSION;
  Object.assign(f.doc, {
    edition: paper.edition.id,
    sha256: paper.documentHash,
    sourceKey: learningSourceKey(paper.id, paper.documentHash),
  });
  f.approved.version = LEARNING_APPLICATION_CRITERIA[0].version;
  f.sync();
  assert.equal(harness(f).provider.canSearch, false);
});
test('original PDF hashes/editions, old criterion versions and unknown corpus versions remain held', async () => {
  for (const mutate of [
    f => (f.doc.sha256 = LEARNING_RESEARCH_SOURCES[0].documentHash),
    f => (f.doc.edition = LEARNING_RESEARCH_SOURCES[0].edition.id),
    f => (f.approved.version = 1),
    f => (f.receipt.corpusVersion = 'invented-corpus'),
  ]) {
    const f = fixture();
    mutate(f);
    f.sync();
    const h = harness(f);
    assert.equal(h.provider.canSearch, false);
    const found = await h.provider.search();
    assert.equal(h.calls.length, 0);
    assert.deepEqual(found.evidence, []);
    assert.equal(found.mock, false);
  }
});
test('one fixed teacher-criteria query excludes student inputs and original-paper search phrases', async () => {
  const h = harness(),
    found = await h.provider.search({
      query: 'SYNTHETIC_PRIVATE_QUERY',
      support: { teacherNeeds: 'SYNTHETIC_PRIVATE_STUDENT_CONTEXT' },
      photo: 'SYNTHETIC_PRIVATE_PHOTO',
    });
  assert.equal(h.calls.length, 1);
  const p = h.calls[0].payload;
  assert.equal(p.input, LEARNING_CRITERIA_SEARCH_QUERY);
  assert.ok(!JSON.stringify(p).includes('SYNTHETIC_PRIVATE'));
  assert.ok(!p.input.includes(LEARNING_RESEARCH_SOURCES[0].evidence[0].quote));
  assert.equal(p.max_tool_calls, 1);
  assert.equal(p.max_output_tokens, 512);
  assert.equal(p.store, false);
  assert.deepEqual(p.tools[0].filters.value, [h.f.doc.sourceKey]);
  assert.equal(found.provider, 'openai-teacher-criteria-search');
  assert.equal(found.originalTextRetrieved, false);
  assert.equal(found.observation.apiAttemptCount, 1);
  assert.equal(found.observation.rag.fileSearchCalls, 1);
});
test('same-file own anchor and section return draft criteria with honest provenance and safe bibliographic references', async () => {
  const h = harness(),
    found = await h.provider.search(),
    e = found.evidence[0],
    c = found.criteria[0];
  assert.equal(found.evidence.length, 1);
  assert.equal(found.criteria.length, 1);
  assert.equal(c.status, 'draft');
  assert.equal(c.title, source.title);
  for (const row of [e, c]) {
    assert.equal(row.documentKind, TEACHER_CRITERIA_KIND);
    assert.equal(row.evidenceKind, TEACHER_CRITERIA_KIND);
    assert.equal(row.originalTextRetrieved, false);
    assert.equal(row.page, 'FACET-01');
    assert.equal(row.pdfPage, null);
    assert.equal(row.quote, evidence.quote);
    assert.equal(row.documentHash, source.documentHash);
  }
  assert.equal(e.researchReference.title, LEARNING_RESEARCH_SOURCES[0].title);
  assert.equal(e.researchReference.doi, LEARNING_RESEARCH_SOURCES[0].doi);
  assert.ok(e.researchReference.pageReference);
  assert.deepEqual(
    Object.keys(e.researchReference).sort(),
    ['title', 'authors', 'year', 'doi', 'edition', 'pageReference'].sort(),
  );
  assert.ok(!Object.hasOwn(e.researchReference, 'originalDocumentHash'));
  assert.ok(!Object.hasOwn(e.researchReference, 'localEvidenceIds'));
  assert.ok(
    !JSON.stringify(e.researchReference).includes(LEARNING_RESEARCH_SOURCES[0].evidence[0].quote),
  );
  assert.ok(!JSON.stringify(found).includes('originalDocumentHash'));
  assert.ok(!JSON.stringify(found).includes('localEvidenceIds'));
  assert.equal(h.provider.validateEvidence(e, c), true);
  assert.equal(h.provider.validateEvidence(structuredClone(e), structuredClone(c)), true);
});
test('complete independently authored document hits can verify without any numeric PDF page token', async () => {
  const h = harness(fixture(), () =>
    response([{ file_id: 'file-teacher_criteria_fixture', text: source.content }]),
  );
  const found = await h.provider.search();
  assert.equal(found.evidence.length, 1);
  assert.equal(found.evidence[0].page, 'FACET-01');
  assert.equal(found.evidence[0].originalTextRetrieved, false);
});
test('missing, wrong, inline or ambiguous section labels, split hits and original quotes never pass', async () => {
  const original = LEARNING_RESEARCH_SOURCES[0].evidence[0];
  for (const hits of [
    [{ file_id: 'file-other', text: content() }],
    [{ file_id: 'file-teacher_criteria_fixture', text: evidence.quote }],
    [{ file_id: 'file-teacher_criteria_fixture', text: '기준: MALIK-01\n' + evidence.quote }],
    [{ file_id: 'file-teacher_criteria_fixture', text: '참고 기준: FACET-01 ' + evidence.quote }],
    [{ file_id: 'file-teacher_criteria_fixture', text: '기준 : FACET-01\n' + evidence.quote }],
    [{ file_id: 'file-teacher_criteria_fixture', text: content() + '기준: MALIK-01\n' }],
    [
      { file_id: 'file-teacher_criteria_fixture', text: '기준: FACET-01' },
      { file_id: 'file-teacher_criteria_fixture', text: evidence.quote },
    ],
    [
      {
        file_id: 'file-teacher_criteria_fixture',
        text: '기준: FACET-01\n' + original.quote + '\n' + original.page,
      },
    ],
    [
      {
        file_id: 'file-teacher_criteria_fixture',
        text: '기준: FACET-01\n## 참고 연구\n' + evidence.quote,
      },
    ],
  ]) {
    const h = harness(fixture(), () => response(hits)),
      found = await h.provider.search();
    assert.deepEqual(found.evidence, []);
    assert.deepEqual(found.criteria, []);
    assert.equal(found.provider, 'openai-teacher-criteria-search');
    assert.equal(found.actualApiAttempts, 1);
  }
});
test('proof validation rejects altered kinds, original-text claims, research references and misleading paper pages/titles', async () => {
  const h = harness(),
    found = await h.provider.search(),
    e = found.evidence[0],
    c = found.criteria[0];
  for (const [key, value] of [
    ['documentKind', 'original-paper'],
    ['evidenceKind', 'original-paper'],
    ['originalTextRetrieved', true],
    ['page', '7166'],
    ['pdfPage', 2],
    ['researchReference', { ...e.researchReference, quote: 'invented original text' }],
  ]) {
    assert.equal(h.provider.validateEvidence({ ...e, [key]: value }, c), false, key);
  }
  for (const [key, value] of [
    ['documentKind', 'original-paper'],
    ['evidenceKind', 'original-paper'],
    ['originalTextRetrieved', true],
    ['title', LEARNING_RESEARCH_SOURCES[0].title],
    ['researchReference', { ...c.researchReference, pageReference: 'invented page' }],
  ])
    assert.equal(h.provider.validateEvidence(e, { ...c, [key]: value }), false, key);
});
test('individual rights/criteria holds remain partial and a zero-approved corpus never falls back to mock evidence', async () => {
  const f = fixture(),
    h = harness(f),
    found = await h.provider.search();
  assert.equal(found.heldSources.length, 2);
  assert.equal(found.criteria.length, 1);
  f.approved.approved = false;
  f.sync();
  const held = await h.provider.search();
  assert.equal(held.heldSources.length, 3);
  assert.equal(held.actualApiAttempts, 0);
  assert.equal(held.mock, false);
  assert.equal(h.calls.length, 1);
  assert.equal(h.provider.validateEvidence(found.evidence[0], found.criteria[0]), false);
});
test('teacher-document search and stored evidence expire at the trusted fixed deadline while old-paper configuration is unchanged', async () => {
  for (const expires of [
    undefined,
    '2000-01-01T00:00:00.000Z',
    '2099-01-01',
    '2099-02-30T00:00:00.000Z',
    '2099-01-01T00:00:00+09:00',
  ]) {
    const f = fixture();
    if (expires === undefined) delete f.env.LEARNING_CRITERIA_EXPIRES_AT;
    else f.env.LEARNING_CRITERIA_EXPIRES_AT = expires;
    const h = harness(f);
    assert.equal(h.provider.canSearch, false);
    const found = await h.provider.search();
    assert.equal(h.calls.length, 0);
    assert.deepEqual(found.evidence, []);
  }
  const h = harness(),
    found = await h.provider.search();
  h.f.env.LEARNING_CRITERIA_EXPIRES_AT = '2000-01-01T00:00:00.000Z';
  assert.equal(h.provider.validateEvidence(found.evidence[0], found.criteria[0]), false);
  const f = fixture(),
    paper = LEARNING_RESEARCH_SOURCES[0];
  f.receipt.corpusVersion = LEARNING_RESEARCH_VERSION;
  Object.assign(f.doc, {
    edition: paper.edition.id,
    sha256: paper.documentHash,
    sourceKey: learningSourceKey(paper.id, paper.documentHash),
    rights: { ...f.doc.rights, basis: 'written-permission' },
  });
  f.approved.version = 1;
  delete f.env.LEARNING_CRITERIA_EXPIRES_AT;
  f.sync();
  assert.equal(harness(f).provider.canSearch, true);
});
test('criterion approval revoked while retrieval is pending discards late teacher-document evidence', async () => {
  const f = fixture(),
    h = harness(f, () => {
      f.approved.approved = false;
      f.sync();
      return response();
    });
  const found = await h.provider.search();
  assert.equal(found.actualApiAttempts, 1);
  assert.deepEqual(found.evidence, []);
  assert.deepEqual(found.criteria, []);
});
