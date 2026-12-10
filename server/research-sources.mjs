import { createHash } from 'node:crypto';

const licenceUrl = 'https://creativecommons.org/licenses/by/4.0/';

function defineSource({ paper, alternateQuotes = [], additionalEvidence = [], ...details }) {
  return Object.freeze({
    ...details,
    licenceUrl,
    alternateQuotes: Object.freeze(alternateQuotes),
    additionalEvidence: Object.freeze(additionalEvidence.map(pair => Object.freeze(pair))),
    paper: Object.freeze({
      ...paper,
      authors: Object.freeze(paper.authors),
      url: 'https://doi.org/' + paper.doi,
    }),
  });
}

export const RESEARCH_SOURCES = Object.freeze([
  defineSource({
    id: 'colour-emotion',
    edition: 'publisher-pdf',
    sourceUrl: 'https://link.springer.com/article/10.3758/s13423-024-02615-z',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/39806242/',
    alternateQuotes: ['one colour category corresponded to several emotions'],
    scopeNote:
      '성인 대상 연구를 종합한 결과예요. 학생이 고른 색으로 실제 감정을 판정하거나 색이 감정을 일으킨다고 해석하는 데에는 사용할 수 없어요.',
    paper: {
      title:
        'Do we feel colours? A systematic review of 128 years of psychological research linking colours and emotions',
      authors: ['Domicele Jonauskaite', 'Christine Mohr'],
      year: 2025,
      journal: 'Psychonomic Bulletin & Review',
      doi: '10.3758/s13423-024-02615-z',
      topic: 'self-understanding',
      claim: '성인 대상 연구를 모아 보니 하나의 색이 여러 감정과 연결되는 경우가 많았어요.',
      quote:
        'Most correspondences were many-to-many, with systematic effects driven by lightness, saturation, and hue',
    },
  }),
  defineSource({
    id: 'photo-elicitation',
    edition: 'text-only-extract',
    sourceUrl: 'https://link.springer.com/article/10.1186/s13034-017-0186-z',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/29042905/',
    scopeNote:
      '청소년 15명과 부모 17명이 참여한 가족 식사에 관한 질적 면담이에요. 사진으로 감정을 판별하거나 이 결과를 일반 학생에게 확대해 해석할 수 없어요. 참여자 사진과 임상 세부정보를 제외한 검토된 본문 발췌본만 등록할 수 있어요.',
    paper: {
      title:
        'Photo-elicitation with adolescents in qualitative research: an example of its use in exploring family interactions in adolescent psychiatry',
      authors: [
        'J. Sibeoni',
        'E. Costa-Drolon',
        'L. Poulmarc’h',
        'S. Colin',
        'M. Valentin',
        'J. Pradère',
        'A. Revah-Levy',
      ],
      year: 2017,
      journal: 'Child and Adolescent Psychiatry and Mental Health',
      doi: '10.1186/s13034-017-0186-z',
      topic: 'communication',
      claim:
        '이 면담에서 청소년은 자신이 찍은 가족 식사 사진을 보며 자신의 기억과 경험을 이야기했어요.',
      quote:
        'The teens leaned on the photo to verbalize their memories and their emotional experiences.',
    },
  }),
  defineSource({
    id: 'emotion-naming',
    edition: 'publisher-pdf',
    sourceUrl: 'https://link.springer.com/article/10.1007/s42761-021-00036-y',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/36043172/',
    additionalEvidence: [
      {
        claim:
          '성인 대상 두 번째 실험에서는 감정에 먼저 이름을 붙였을 때 마음챙김 수용을 통한 정서조절 효과가 줄었어요.',
        quote: 'emotion naming also impeded regulation via mindful acceptance',
      },
    ],
    scopeNote:
      '불쾌한 이미지를 본 성인의 실험 결과예요. 청소년의 일상이나 감정 표현 활동의 효과까지 이 결과로 판단할 수 없어요.',
    paper: {
      title:
        'Emotion Naming Impedes Both Cognitive Reappraisal and Mindful Acceptance Strategies of Emotion Regulation',
      authors: ['Erik C. Nook', 'Ajay B. Satpute', 'Kevin N. Ochsner'],
      year: 2021,
      journal: 'Affective Science',
      doi: '10.1007/s42761-021-00036-y',
      topic: 'expression',
      claim:
        '성인 실험에서 불쾌한 이미지가 주는 감정에 먼저 이름을 붙인 참가자는 이미지의 의미를 다르게 해석할 때 불쾌감이 덜 줄었어요.',
      quote: 'emotion naming impeded emotion regulation via reappraisal.',
    },
  }),
]);

const sourcesById = new Map(RESEARCH_SOURCES.map(source => [source.id, source]));
const sourcesByDoi = new Map(RESEARCH_SOURCES.map(source => [source.paper.doi, source]));
const scalarFields = ['title', 'year', 'journal', 'doi', 'url', 'topic', 'claim', 'quote'];
const approvalFields = ['sha256', 'version', 'edition'];
const validVersion = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const validHash = /^[a-f0-9]{64}$/;

export function getResearchSource(doi) {
  if (typeof doi !== 'string') return null;
  return (
    sourcesByDoi.get(
      doi
        .trim()
        .replace(/^https:\/\/doi\.org\//i, '')
        .toLowerCase(),
    ) || null
  );
}

export function matchesApprovedPaper(paper) {
  const approved = getResearchSource(paper?.doi)?.paper;
  return Boolean(
    approved &&
    scalarFields.every(field => paper[field] === approved[field]) &&
    Array.isArray(paper.authors) &&
    paper.authors.length === approved.authors.length &&
    approved.authors.every((author, index) => author === paper.authors[index]),
  );
}

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readResearchApprovals(env = process.env) {
  const raw = env.RESEARCH_APPROVED_DOCUMENTS;
  if (raw === undefined || (typeof raw === 'string' && !raw.trim())) return Object.freeze({});
  if (typeof raw !== 'string' || raw.length > 4096) fail('RESEARCH_APPROVALS_INVALID');

  let entries;
  try {
    entries = JSON.parse(raw);
  } catch {
    fail('RESEARCH_APPROVALS_INVALID');
  }
  if (!isRecord(entries)) fail('RESEARCH_APPROVALS_INVALID');
  const documents = Object.entries(entries);
  // JSON.parse keeps the last value of a repeated key. An approval has one outer and three inner keys.
  const keyCount = [...raw.matchAll(/"(?:[^"\\]|\\.)*"/gs)].filter(match =>
    /^\s*:/.test(raw.slice(match.index + match[0].length)),
  ).length;
  if (keyCount !== documents.length * (1 + approvalFields.length))
    fail('RESEARCH_APPROVALS_INVALID');

  const hashes = new Set();
  const result = {};
  for (const [id, approval] of documents) {
    const source = sourcesById.get(id);
    if (
      !source ||
      !isRecord(approval) ||
      Object.keys(approval).length !== approvalFields.length ||
      !approvalFields.every(field => Object.hasOwn(approval, field)) ||
      typeof approval.sha256 !== 'string' ||
      !validHash.test(approval.sha256) ||
      hashes.has(approval.sha256) ||
      typeof approval.version !== 'string' ||
      !validVersion.test(approval.version) ||
      approval.edition !== source.edition
    ) {
      fail('RESEARCH_APPROVALS_INVALID');
    }
    hashes.add(approval.sha256);
    result[id] = Object.freeze(approval);
  }
  return Object.freeze(result);
}

export function authorizeCorpusUpload(paper, pdf, env = process.env) {
  if (!matchesApprovedPaper(paper)) fail('RESEARCH_SOURCE_NOT_APPROVED');
  const source = getResearchSource(paper.doi);
  const approval = readResearchApprovals(env)[source.id];
  if (!approval) fail('RESEARCH_DOCUMENT_NOT_APPROVED');
  if (!(pdf instanceof Uint8Array)) fail('RESEARCH_DOCUMENT_MISMATCH');
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  if (sha256 !== approval.sha256) fail('RESEARCH_DOCUMENT_MISMATCH');

  return {
    id: source.id,
    paper: {
      ...source.paper,
      sourceVersion: approval.version,
      edition: approval.edition,
      licenceUrl: source.licenceUrl,
    },
    sha256,
  };
}
