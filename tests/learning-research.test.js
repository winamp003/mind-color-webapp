import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  LEARNING_STORE_NAME,
  LEARNING_RESEARCH_SOURCES,
  LEARNING_APPLICATION_CRITERIA,
  getLearningEvidenceCatalog,
  validateLearningCitation,
  validateLearningEvidence,
  createLearningResearchProvider,
  prepareLearningResearchRegistration,
} from '../server/learning-research-catalog.mjs';
import { RESEARCH_SOURCES } from '../server/research-sources.mjs';

const source = LEARNING_RESEARCH_SOURCES[0],
  evidence = source.evidence[0];
const citation = () => ({
  sourceId: source.id,
  evidenceId: evidence.id,
  criterionId: LEARNING_APPLICATION_CRITERIA[0].id,
  edition: evidence.edition,
  page: evidence.page,
  quote: evidence.quote,
  documentHash: source.documentHash,
  doi: source.doi,
});

test('learning namespace and sources remain separate from the existing three emotion sources', () => {
  assert.equal(LEARNING_STORE_NAME, 'mind-color-learning-v1');
  assert.equal(RESEARCH_SOURCES.length, 3);
  assert.equal(LEARNING_RESEARCH_SOURCES.length, 3);
  assert.ok(
    LEARNING_RESEARCH_SOURCES.every(
      paper =>
        !RESEARCH_SOURCES.some(
          existing => existing.id === paper.id || existing.paper.doi === paper.doi,
        ),
    ),
  );
});
test('all actual sources remain held and application criteria remain unapproved drafts', () => {
  assert.ok(
    LEARNING_RESEARCH_SOURCES.every(
      paper =>
        paper.registrationStatus === 'held' &&
        paper.rights.externalApiTransmissionAllowed === false,
    ),
  );
  assert.ok(
    LEARNING_APPLICATION_CRITERIA.every(
      criterion =>
        criterion.status === 'draft' &&
        criterion.teacherApproval === null &&
        criterion.scope === 'extension',
    ),
  );
});
test('the 2024 working-paper edition is not confused with the 2025 publication pages', () => {
  const paper = LEARNING_RESEARCH_SOURCES.find(row => row.id === 'malik-2024-preprint');
  assert.equal(paper.edition.year, 2024);
  assert.equal(paper.publication.year, 2025);
  assert.equal(paper.publication.usedForQuotes, false);
  assert.equal(paper.evidence[0].page, '11');
  assert.equal(paper.evidence[0].pdfPage, 13);
  assert.notEqual(paper.evidence[0].page, paper.publication.pages);
});
test('all acquired official PDFs have independently verified original-byte hashes', () => {
  assert.match(source.originalSha256, /^[a-f0-9]{64}$/);
  assert.equal(source.documentHash, source.originalSha256);
  assert.equal(source.evidence[0].documentHash, source.originalSha256);
  const malik = LEARNING_RESEARCH_SOURCES.find(row => row.id === 'malik-2024-preprint');
  assert.equal(
    malik.originalSha256,
    'ef10bb2205ff8909903c63e90d01c0e150da78ad7fe59ec4669561e217d81387',
  );
  assert.equal(malik.documentHash, malik.originalSha256);
  assert.equal(malik.binaryVerified, true);
  assert.equal(malik.visualPageReview, true);
  for (const paper of LEARNING_RESEARCH_SOURCES.filter(row => row.id === 'sargazi-2024')) {
    assert.equal(
      paper.originalSha256,
      '97bc064cf100bb7718f52a9b1a72a544036f7d2c54ef6791bfdcffd1529aadf6',
    );
    assert.equal(paper.documentHash, paper.originalSha256);
    assert.equal(paper.binaryVerified, true);
    assert.equal(paper.visualPageReview, true);
    assert.equal(paper.edition.pdfPages, 22);
  }
});
test('short evidence quotes have distinct excerpt hashes and stay below the per-source limit', () => {
  for (const paper of LEARNING_RESEARCH_SOURCES) {
    let wordCount = 0;
    for (const row of paper.evidence) {
      wordCount += row.quote.split(/\s+/).length;
      assert.equal(row.quoteSha256, createHash('sha256').update(row.quote, 'utf8').digest('hex'));
      assert.notEqual(row.quoteSha256, paper.documentHash);
      assert.equal(row.mock, false);
      assert.equal(row.verified, false);
    }
    assert.ok(wordCount <= 25);
  }
});
test('a true quote-location match is distinct from authorisation and semantic applicability', () => {
  const result = validateLearningCitation(citation());
  assert.equal(result.quoteLocationMatches, true);
  assert.equal(result.ok, false);
  for (const code of [
    'SOURCE_REGISTRATION_HELD',
    'CRITERION_NOT_TEACHER_APPROVED',
    'SEMANTIC_APPLICABILITY_REQUIRES_TEACHER_REVIEW',
  ])
    assert.ok(result.reasons.includes(code));
});
test('fabricated page, edition, quote, DOI and document hash cannot pass citation validation', () => {
  for (const [field, value, code] of [
    ['page', '9999', 'PAGE_MISMATCH'],
    ['edition', 'invented-edition', 'EDITION_MISMATCH'],
    ['quote', 'This sentence is invented.', 'QUOTE_MISMATCH'],
    ['doi', '10.0000/invented', 'DOI_MISMATCH'],
    ['documentHash', '0'.repeat(64), 'DOCUMENT_HASH_MISMATCH'],
  ]) {
    const result = validateLearningCitation({ ...citation(), [field]: value });
    assert.equal(result.ok, false);
    assert.ok(result.reasons.includes(code));
  }
});
test('unknown evidence and malformed requests are rejected without defaulting to a source', () => {
  assert.deepEqual(validateLearningEvidence({ sourceId: source.id, evidenceId: 'invented' }), {
    ok: false,
    reasons: ['UNKNOWN_SOURCE_OR_EVIDENCE'],
  });
  for (const input of [null, 'citation', []])
    assert.deepEqual(validateLearningCitation(input), { ok: false, reasons: ['INVALID_CITATION'] });
});
test('request-supplied approval and a cloned catalog cannot change trusted registration state', () => {
  const copy = getLearningEvidenceCatalog();
  copy.sources[0].registrationStatus = 'approved';
  copy.sources[0].rights.externalApiTransmissionAllowed = true;
  copy.criteria[0].status = 'approved';
  copy.criteria[0].teacherApproval = { actor: 'fake' };
  assert.equal(
    validateLearningCitation({
      ...citation(),
      status: 'approved',
      verified: true,
      teacherApproval: { actor: 'fake' },
      externalUseAllowed: true,
    }).ok,
    false,
  );
  assert.equal(LEARNING_RESEARCH_SOURCES[0].registrationStatus, 'held');
  assert.equal(LEARNING_APPLICATION_CRITERIA[0].status, 'draft');
  assert.ok(Object.isFrozen(source.evidence));
});
test('draft criteria bind to known source and evidence IDs while preserving all fixed fields', () => {
  const allowed = new Set([
    'instruction',
    'explanation',
    'example',
    'introduction',
    'hint',
    'activityMode',
    'preparation',
  ]);
  for (const criterion of LEARNING_APPLICATION_CRITERIA) {
    const paper = LEARNING_RESEARCH_SOURCES.find(row => row.id === criterion.sourceId);
    assert.ok(paper);
    assert.ok(criterion.evidenceIds.every(id => paper.evidence.some(row => row.id === id)));
    assert.ok(criterion.allowedChanges.every(field => allowed.has(field)));
    for (const field of [
      'topic',
      'learningObjectives',
      'achievementStandards',
      'coreContent',
      'requiredTasks',
      'assessmentCriteria',
      'points',
      'requiredAchievementLevel',
    ])
      assert.ok(criterion.immutableFields.includes(field));
  }
});
test('the local review provider returns no approved retrieval hits or API attempts', async () => {
  const result = await createLearningResearchProvider().search({
    support: {
      teacherNeeds: 'SYNTHETIC_PERSONAL_STORY',
      studentId: 'SYNTHETIC_UID',
      photo: 'SYNTHETIC_PHOTO',
    },
    base: {},
  });
  assert.deepEqual(result.criteria, []);
  assert.deepEqual(result.evidence, []);
  assert.equal(result.actualApiAttempts, 0);
  assert.equal(result.mock, false);
  assert.equal(result.provider, 'local-review-only');
  assert.equal(result.pendingCriteria.length, 3);
  assert.equal(result.heldSources.length, 3);
  assert.ok(!JSON.stringify(result).includes('SYNTHETIC_'));
});
test('registration preparation reports each missing condition without permitting upload', () => {
  const plan = prepareLearningResearchRegistration();
  assert.equal(plan.uploadAllowed, false);
  assert.equal(plan.actualApiAttempts, 0);
  assert.equal(plan.sources.length, 3);
  assert.ok(
    !plan.sources
      .find(row => row.id === 'facet-2026')
      .reasons.includes('DOCUMENT_HASH_UNAVAILABLE'),
  );
  assert.ok(
    !plan.sources
      .find(row => row.id === 'malik-2024-preprint')
      .reasons.includes('DOCUMENT_HASH_UNAVAILABLE'),
  );
  assert.ok(
    !plan.sources
      .find(row => row.id === 'sargazi-2024')
      .reasons.includes('DOCUMENT_HASH_UNAVAILABLE'),
  );
  assert.ok(
    plan.sources.every(
      row => row.status === 'held' && row.reasons.includes('TEACHER_CRITERIA_DRAFT'),
    ),
  );
});
test('offline preparation CLI emits a review plan and has no upload operation', () => {
  const result = spawnSync(process.execPath, ['scripts/prepare-learning-research.mjs'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.uploadAllowed, false);
  assert.equal(plan.actualApiAttempts, 0);
  assert.equal(plan.storeName, LEARNING_STORE_NAME);
});
