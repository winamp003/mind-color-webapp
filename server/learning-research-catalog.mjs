import { createHash } from 'node:crypto';

export const LEARNING_STORE_NAME = 'mind-color-learning-v1';
export const LEARNING_RESEARCH_VERSION = 'learning-review-20261207-v2';
const checkedAt = '2026-12-07';
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const quoteHash = quote => createHash('sha256').update(quote, 'utf8').digest('hex');
const source = value =>
  freeze({
    ...value,
    checkedAt,
    registrationStatus: 'held',
    originalSha256: value.originalSha256 || null,
    documentHash: value.originalSha256 || null,
    binaryVerified: Boolean(value.originalSha256),
    fullTextReview: value.originalSha256
      ? 'local-official-pdf-text'
      : 'publisher-or-repository-web-text',
    visualPageReview: value.visualPageReview === true,
    evidence: value.evidence.map(row => ({
      ...row,
      sourceId: value.id,
      edition: value.edition.id,
      documentHash: value.originalSha256 || null,
      quoteSha256: quoteHash(row.quote),
      verification: value.originalSha256
        ? 'local-pdf-text-and-page-header-confirmed'
        : 'web-text-and-page-header-confirmed',
      quoteTextVerified: true,
      documentBytesVerified: Boolean(value.originalSha256),
      verified: false,
      mock: false,
    })),
  });

// Bibliographic/brief review metadata only. No full article, student information,
// provider credentials, uploaded file ID or previous emotion-RAG store is kept here.
export const LEARNING_RESEARCH_SOURCES = freeze([
  source({
    id: 'facet-2026',
    title:
      'FACET: Multi-Agent AI Supporting Teachers in Scaling Differentiated Learning for Diverse Students',
    authors: [
      'Jana Gonnermann-Müller',
      'Jennifer Haase',
      'Nicolas Leins',
      'Moritz Igel',
      'Konstantin Fackeldey',
      'Sebastian Pokutta',
    ],
    year: 2026,
    doi: '10.24963/ijcai.2026/797',
    originalSha256: 'b6225a7c2869b9ea6a7b59582a8c88271e5ad83ae31a58f8d70a82038cea5df5',
    visualPageReview: true,
    url: 'https://ijcai.org/proceedings/2026/0797.pdf',
    edition: {
      id: 'ijcai-2026-publisher-pdf',
      label: 'IJCAI-26 proceedings publisher PDF',
      year: 2026,
      pdfPages: 9,
      printedPages: '7165–7173',
    },
    rights: {
      code: 'WRITTEN_REUSE_PERMISSION_REQUIRED',
      license: null,
      localReadDownloadAllowed: true,
      externalApiTransmissionAllowed: false,
      url: 'https://ijcai.org/copyright_and_access/',
      note: 'IJCAI permits reading and downloading. Other reuse requires written permission; external API storage/retrieval permission has not been established.',
    },
    study: {
      participants: '학교장 30명 워크숍, 현직 K–12 교사 70명 자료 평가',
      method: '교사 중심 4-agent 설계와 혼합방법 요구·자료 평가',
      result: '교사가 자료 구조·명료성을 평가했다. 학생 학습 효과를 검증한 결과로 취급하지 않는다.',
      limitations:
        '평가 중심은 7학년 수학. 실제 학생 반응과 학업 효과·다른 교과 일반화는 확인되지 않았다.',
    },
    evidence: [
      {
        id: 'LE-FACET-REVIEW-P7166',
        page: '7166',
        pdfPage: 2,
        quote: 'review all outputs before classroom use',
        claim: '교사가 생성 자료를 수업 전에 검토하는 설계 원칙을 직접 서술한다.',
      },
    ],
  }),
  source({
    id: 'malik-2024-preprint',
    title: 'Scaffolding Middle-School Mathematics Curricula With Large Language Models',
    authors: ['Rizwaan Malik', 'Dorna Abdi', 'Rose Wang', 'Dorottya Demszky'],
    year: 2024,
    doi: '10.1111/bjet.13571',
    preprintDoi: '10.26300/b47y-mh41',
    originalSha256: 'ef10bb2205ff8909903c63e90d01c0e150da78ad7fe59ec4669561e217d81387',
    visualPageReview: true,
    url: 'https://files.eric.ed.gov/fulltext/ED660105.pdf',
    edition: {
      id: 'edworkingpaper-24-1028-aug2024-eric',
      label: 'EdWorkingPaper 24-1028, VERSION August 2024, ERIC ED660105',
      year: 2024,
      pdfPages: 48,
      printedPages: '인용 확인 쪽: 11 (2024 선행판)',
    },
    publication: {
      year: 2025,
      url: 'https://bera-journals.onlinelibrary.wiley.com/doi/10.1111/bjet.13571',
      pages: '999–1027',
      usedForQuotes: false,
    },
    rights: {
      code: 'REUSE_PERMISSION_UNCONFIRMED',
      license: null,
      localReadDownloadAllowed: null,
      externalApiTransmissionAllowed: false,
      url: 'https://files.eric.ed.gov/fulltext/ED660105.pdf',
      note: 'Publicly readable repository copy; no explicit reuse/external API permission was verified. The revised Apr-2025 working-paper page is not the edition reviewed here.',
    },
    study: {
      participants: '전문 교사 6명 CTA, 별도 교사 평가자 50명',
      method: '중학교 수학 도입 과제와 LLM 조건의 비교평가',
      result:
        '원교육과정 맥락과 전문교사 지침을 활용한 조건이 교사 평가에서 유리했다. 학생 성취 향상 실험으로 취급하지 않는다.',
      limitations:
        '두 학군 소규모 CTA·도입 활동 평가이며 실제 교실 효과와 모든 교과·개별 감정 기반 변환의 근거는 아니다.',
    },
    evidence: [
      {
        id: 'LE-MALIK-PROCESS-P11',
        page: '11',
        pdfPage: 13,
        quote: 'observation, strategy formulation, and implementation',
        claim: '교육과정 스캐폴딩을 관찰·전략 구성·실행의 세 과정으로 정리한다.',
      },
    ],
  }),
  source({
    id: 'sargazi-2024',
    originalSha256: '97bc064cf100bb7718f52a9b1a72a544036f7d2c54ef6791bfdcffd1529aadf6',
    visualPageReview: true,
    title:
      'Toward an artificial intelligence-based decision framework for developing adaptive e-learning systems to impact learners’ emotions',
    authors: ['Tayebeh Sargazi Moghadam', 'Ali Darejeh', 'Mansoureh Delaramifar', 'Sara Mashayekh'],
    year: 2024,
    doi: '10.1080/10494820.2023.2188398',
    url: 'https://www.tandfonline.com/doi/pdf/10.1080/10494820.2023.2188398',
    edition: {
      id: 'ile-32-7-2024-publisher-pdf',
      label: 'Interactive Learning Environments 32(7), 2024 issue; online 23 March 2023',
      year: 2024,
      pdfPages: 22,
      printedPages: '3665–3685, publisher cover excluded',
    },
    rights: {
      code: 'NC_ND_EXTERNAL_USE_REVIEW_REQUIRED',
      license: 'CC-BY-NC-ND-4.0',
      localReadDownloadAllowed: true,
      externalApiTransmissionAllowed: false,
      url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/',
      articleNoticePage: '3665',
      note: 'Noncommercial unaltered copying with attribution is allowed. Intended API retrieval/transformation and service terms have not been cleared; this is a conservative registration hold, not a finding that every RAG use violates the licence.',
    },
    study: {
      participants: '영어 과정 10–15세 학습자 40명, 20명씩 두 집단',
      method: '한 학기 동안 자기보고 감정·선호 기반 micro-break 제공 여부 비교',
      result:
        '연구는 휴식활동 제공 집단의 영어 사후검사 차이를 보고했다. 모든 교과·고등학생·인쇄 학습지의 효과로 확대하지 않는다.',
      limitations:
        '작은 표본·영어 과목·집단 배정과 특정 알고리즘 조건. 감정에서 능력을 추정하거나 난도·목표·배점을 낮추는 근거가 아니다.',
    },
    evidence: [
      {
        id: 'LE-SARGAZI-BREAK-P3668',
        page: '3668',
        pdfPage: 5,
        quote: 'based on their preferences and self-reported emotional state.',
        claim: '휴식활동 선택에 학습자의 선호와 자기보고 감정을 사용했다고 기술한다.',
      },
    ],
  }),
]);

const immutableFields = freeze([
  'topic',
  'learningObjectives',
  'achievementStandards',
  'coreContent',
  'requiredTasks',
  'assessmentCriteria',
  'points',
  'requiredAchievementLevel',
]);
export const LEARNING_APPLICATION_CRITERIA = freeze([
  {
    id: 'LC-FACET-TEACHER-REVIEW',
    sourceId: 'facet-2026',
    evidenceIds: ['LE-FACET-REVIEW-P7166'],
    status: 'draft',
    teacherApproval: null,
    version: 1,
    trigger: '교사가 원자료와 학생 지원 요구를 확인하고 생성 변경을 검토하려는 경우',
    method: '원본·계획·초안을 대조하고 교사가 수정·반려·승인한다.',
    allowedChanges: ['instruction', 'explanation', 'example', 'hint'],
    immutableFields,
    scope: 'extension',
    directResearchScope: '교사 검토를 포함한 시스템 설계와 수학 자료에 대한 교사 평가',
    limits:
      '개별 수정 방법의 효과는 검증된 것으로 표시하지 않는다. Multi-Agent 전환은 요구하지 않는다.',
  },
  {
    id: 'LC-MALIK-WARMUP',
    sourceId: 'malik-2024-preprint',
    evidenceIds: ['LE-MALIK-PROCESS-P11'],
    status: 'draft',
    teacherApproval: null,
    version: 1,
    trigger: '교사가 선수지식 접근을 돕는 도입 활동이 필요하다고 확인한 경우',
    method: '원교육과정·교사 지침을 확인한 뒤 도입 과제를 계획·검토한다.',
    allowedChanges: ['introduction', 'hint', 'example'],
    immutableFields,
    scope: 'extension',
    directResearchScope: '중학교 수학 교육과정과 도입 과제에 대한 교사 비교평가',
    limits:
      '고등학교·타 교과·감정 반영 학습지 적용은 확장이다. 본문 문제를 쉽게 만들거나 필수 과제를 삭제하지 않는다.',
  },
  {
    id: 'LC-SARGAZI-OPTIONAL-BREAK',
    sourceId: 'sargazi-2024',
    evidenceIds: ['LE-SARGAZI-BREAK-P3668'],
    status: 'draft',
    teacherApproval: null,
    version: 1,
    trigger: '학생이 별도 동의한 자기표현·휴식 선호 또는 교사가 확인한 준비 지원 요구',
    method: '교사가 허용한 선택형 짧은 준비·휴식 후 기존 과제에 복귀하는 활동을 검토한다.',
    allowedChanges: ['preparation'],
    immutableFields,
    scope: 'extension',
    directResearchScope: '10–15세 영어 e-learning에서 자기보고·선호 기반 휴식활동 비교',
    limits:
      '색·사진으로 감정을 추론하지 않는다. 감정과 학습 능력을 동일시하지 않으며 필수 성취와 평가 요구를 유지한다.',
  },
]);

const normalize = value =>
  typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
export function getLearningEvidenceCatalog() {
  return structuredClone({
    storeName: LEARNING_STORE_NAME,
    version: LEARNING_RESEARCH_VERSION,
    sources: LEARNING_RESEARCH_SOURCES,
    criteria: LEARNING_APPLICATION_CRITERIA,
  });
}
export function validateLearningCitation(citation = {}) {
  if (!citation || typeof citation !== 'object' || Array.isArray(citation))
    return { ok: false, reasons: ['INVALID_CITATION'] };
  const paper = LEARNING_RESEARCH_SOURCES.find(row => row.id === citation.sourceId),
    evidence = paper?.evidence.find(row => row.id === (citation.evidenceId || citation.id));
  const reasons = [];
  if (!paper || !evidence) return { ok: false, reasons: ['UNKNOWN_SOURCE_OR_EVIDENCE'] };
  if (citation.edition !== evidence.edition) reasons.push('EDITION_MISMATCH');
  if (citation.doi !== undefined && citation.doi !== paper.doi) reasons.push('DOI_MISMATCH');
  if (String(citation.page) !== evidence.page) reasons.push('PAGE_MISMATCH');
  if (normalize(citation.quote) !== normalize(evidence.quote)) reasons.push('QUOTE_MISMATCH');
  if (!paper.documentHash) reasons.push('DOCUMENT_HASH_UNAVAILABLE');
  else if (citation.documentHash !== paper.documentHash) reasons.push('DOCUMENT_HASH_MISMATCH');
  if (
    paper.registrationStatus !== 'approved' ||
    paper.rights.externalApiTransmissionAllowed !== true
  )
    reasons.push('SOURCE_REGISTRATION_HELD');
  const criterion = LEARNING_APPLICATION_CRITERIA.find(
    row => row.id === citation.criterionId && row.evidenceIds.includes(evidence.id),
  );
  if (!criterion || criterion.status !== 'approved' || !criterion.teacherApproval)
    reasons.push('CRITERION_NOT_TEACHER_APPROVED');
  reasons.push('SEMANTIC_APPLICABILITY_REQUIRES_TEACHER_REVIEW');
  return {
    ok: false,
    reasons,
    sourceId: paper.id,
    evidenceId: evidence.id,
    quoteLocationMatches: !reasons.some(code =>
      ['EDITION_MISMATCH', 'PAGE_MISMATCH', 'QUOTE_MISMATCH'].includes(code),
    ),
    mock: false,
  };
}
export const validateLearningEvidence = validateLearningCitation;
export function createLearningResearchProvider() {
  return {
    async search() {
      return {
        criteria: [],
        evidence: [],
        pendingCriteria: structuredClone(LEARNING_APPLICATION_CRITERIA),
        heldSources: LEARNING_RESEARCH_SOURCES.map(row => ({
          id: row.id,
          code: row.rights.code,
          documentHash: row.documentHash,
        })),
        provider: 'local-review-only',
        mock: false,
        actualApiAttempts: 0,
        storeName: LEARNING_STORE_NAME,
      };
    },
  };
}
export function prepareLearningResearchRegistration() {
  return {
    storeName: LEARNING_STORE_NAME,
    version: LEARNING_RESEARCH_VERSION,
    actualApiAttempts: 0,
    uploadAllowed: false,
    sources: LEARNING_RESEARCH_SOURCES.map(row => ({
      id: row.id,
      edition: row.edition.id,
      originalSha256: row.originalSha256,
      documentHash: row.documentHash,
      status: 'held',
      reasons: [
        row.rights.code,
        ...(row.documentHash ? [] : ['DOCUMENT_HASH_UNAVAILABLE']),
        'TEACHER_CRITERIA_DRAFT',
      ],
    })),
  };
}
