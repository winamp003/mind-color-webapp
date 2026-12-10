import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  RESEARCH_SOURCES,
  authorizeCorpusUpload,
  getResearchSource,
  matchesApprovedPaper,
  readResearchApprovals,
} from '../server/research-sources.mjs';

const [colour, photo, naming] = RESEARCH_SOURCES;
const bytes = Buffer.from('local test fixture for exact document bytes');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const approved = source => ({ sha256, version: '2026-12-01.r1', edition: source.edition });
const config = entries => ({ RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(entries) });

test('approved source bibliography has fixed topics, DOI, publisher, license and allowed edition', () => {
  assert.deepEqual(
    RESEARCH_SOURCES.map(({ id, paper, edition }) => [id, paper.topic, paper.doi, edition]),
    [
      ['colour-emotion', 'self-understanding', '10.3758/s13423-024-02615-z', 'publisher-pdf'],
      ['photo-elicitation', 'communication', '10.1186/s13034-017-0186-z', 'text-only-extract'],
      ['emotion-naming', 'expression', '10.1007/s42761-021-00036-y', 'publisher-pdf'],
    ],
  );
  for (const source of RESEARCH_SOURCES) {
    assert.equal(getResearchSource(source.paper.url), source);
    assert.equal(source.paper.url, 'https://doi.org/' + source.paper.doi);
    assert.ok(source.sourceUrl.startsWith('https://link.springer.com/article/'));
    assert.ok(source.pubmedUrl.startsWith('https://pubmed.ncbi.nlm.nih.gov/'));
    assert.equal(source.licenceUrl, 'https://creativecommons.org/licenses/by/4.0/');
    assert.ok(Object.isFrozen(source.paper.authors));
  }
  assert.equal(getResearchSource('10.1234/unknown'), null);
});

test('canonical metadata rejects changed claim, quote, author order, DOI form, and link', () => {
  const paper = naming.paper;
  assert.equal(
    matchesApprovedPaper({ ...paper, id: 'external-metadata', sourceVersion: 'v1' }),
    true,
  );
  for (const field of ['claim', 'quote', 'title', 'journal', 'topic', 'url', 'doi']) {
    assert.equal(
      matchesApprovedPaper({ ...paper, [field]: paper[field] + ' altered' }),
      false,
      field,
    );
  }
  assert.equal(matchesApprovedPaper({ ...paper, year: paper.year + 1 }), false);
  assert.equal(matchesApprovedPaper({ ...paper, authors: [...paper.authors].reverse() }), false);
  assert.equal(matchesApprovedPaper({ ...paper, doi: paper.url }), false);
});

test('no file is authorized by bibliography or an absent manifest alone', () => {
  assert.deepEqual(readResearchApprovals({}), {});
  assert.deepEqual(readResearchApprovals({ RESEARCH_APPROVED_DOCUMENTS: ' \n ' }), {});
  assert.deepEqual(readResearchApprovals(config({})), {});
  assert.throws(() => authorizeCorpusUpload(colour.paper, bytes, {}), {
    code: 'RESEARCH_DOCUMENT_NOT_APPROVED',
  });
  assert.throws(() => authorizeCorpusUpload({ ...colour.paper, quote: 'unreviewed' }, bytes, {}), {
    code: 'RESEARCH_SOURCE_NOT_APPROVED',
  });
});

test('manifest rejects unsupported editions, repeated keys/hashes and unexpected fields', () => {
  const entry = approved(colour);
  for (const env of [
    { RESEARCH_APPROVED_DOCUMENTS: '{' },
    config(null),
    config([]),
    config({ 'unknown-id': entry }),
    config({ [colour.id]: { ...entry, extra: true } }),
    config({ [colour.id]: { ...entry, version: '../elsewhere' } }),
    config({ [colour.id]: { ...entry, sha256: 'A'.repeat(64) } }),
    config({ [colour.id]: entry, [naming.id]: approved(naming) }),
    config({ [photo.id]: { ...approved(photo), edition: 'publisher-pdf' } }),
    {
      RESEARCH_APPROVED_DOCUMENTS: `{"${colour.id}":${JSON.stringify(entry)},"${colour.id}":${JSON.stringify(entry)}}`,
    },
    {
      RESEARCH_APPROVED_DOCUMENTS: `{"${colour.id}":{"version":"other",${JSON.stringify(entry).slice(1)}}`,
    },
  ]) {
    assert.throws(() => readResearchApprovals(env), { code: 'RESEARCH_APPROVALS_INVALID' });
  }
});

test('the approved metadata and exact PDF digest jointly determine an authorized revision', () => {
  const manifest = config({ [photo.id]: approved(photo) });
  assert.deepEqual(authorizeCorpusUpload(photo.paper, bytes, manifest), {
    id: photo.id,
    paper: {
      ...photo.paper,
      sourceVersion: '2026-12-01.r1',
      edition: 'text-only-extract',
      licenceUrl: photo.licenceUrl,
    },
    sha256,
  });
  const altered = Buffer.from(bytes);
  altered[0] ^= 1;
  assert.throws(() => authorizeCorpusUpload(photo.paper, altered, manifest), {
    code: 'RESEARCH_DOCUMENT_MISMATCH',
  });
  assert.throws(() => authorizeCorpusUpload(colour.paper, bytes, manifest), {
    code: 'RESEARCH_DOCUMENT_NOT_APPROVED',
  });
});
