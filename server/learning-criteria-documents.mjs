import { createHash } from 'node:crypto';
import {
  LEARNING_RESEARCH_SOURCES,
  LEARNING_APPLICATION_CRITERIA,
  LEARNING_STORE_NAME,
} from './learning-research-catalog.mjs';

export const LEARNING_CRITERIA_VERSION = 'teacher-criteria-20261208-v2';
export const TEACHER_CRITERIA_KIND = 'teacher-authored-criteria';
export const LEARNING_TRANSFORMATION_PRIORITIES = Object.freeze([
  '① 개인정보 보호, 학생 동의 및 교과 안전수칙 준수',
  '② 원본 학습목표, 성취기준, 핵심내용, 필수 과제, 학습 수준, 평가기준 및 배점 유지',
  '③ 교사가 승인한 변경 범위 준수',
  '④ 확인된 지원 요구에 따른 연구 기반 적용 기준 활용',
  '⑤ 해결되지 않는 기준 간 충돌은 AI가 임의로 결정하지 않고 교사 검토 대상으로 표시',
]);
export const LEARNING_TRANSFORMATION_RULES = Object.freeze([
  '세 기준의 역할은 서로 다르며 모든 학생에게 일괄 적용하지 않는다. 교사가 확인한 지원 요구와 변경 계획에 연결한 기준만 선택적으로 사용한다.',
  '상위 우선순위에 어긋나는 하위 기준은 적용하지 않는다. FACET·Malik·Sargazi의 논문 이름이나 검색 순서를 우선순위로 사용하지 않는다.',
  '승인된 근거가 없거나 교과·학년·지원 요구·동의·허용 변경 조건을 충족하지 못한 변경은 수행하지 않고 원본을 유지한다.',
  '평가용 학습지에서 힌트·예시가 정답이나 풀이를 드러내거나 측정할 능력·평가 타당성을 훼손해서는 안 된다. 평가 목적이나 허용 여부가 불명확하면 추측하지 않고 교사 검토로 보류한다.',
  '전기·전자·신재생에너지 실습의 안전수칙·경고·보호 절차를 삭제·완화하지 않는다. 안전성을 확인할 수 없는 새 실습 지시나 기준 간 충돌은 교사 검토로 보류한다.',
  '보류 항목은 정상 생성 문장으로 표시하지 않는다. 교사가 반려하면 원본을 유지하고, 직접 수정하면 개별 검토와 최종 승인을 다시 거친다.',
]);
export const LEARNING_TEACHER_REVIEW_CODES = Object.freeze([
  'CRITERIA_CONFLICT',
  'SUPPORT_REQUIREMENT_UNCONFIRMED',
  'ASSESSMENT_VALIDITY_REVIEW',
  'SUBJECT_SAFETY_REVIEW',
]);
const freeze = v => {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  }
  return v;
};
const sha = v => createHash('sha256').update(v, 'utf8').digest('hex');
const hasText = v => typeof v === 'string' && v.trim().length > 0;
export function learningCriterionApplies(criterion, support = {}, studentExpression = null) {
  if (criterion?.documentKind !== TEACHER_CRITERIA_KIND) return true;
  if (criterion.supportRequirement === 'student-choice')
    return (
      (Array.isArray(support.preferences) && support.preferences.some(hasText)) ||
      (support.useEmotion === true &&
        studentExpression &&
        ['emotions', 'preferences'].some(
          k => Array.isArray(studentExpression[k]) && studentExpression[k].some(hasText),
        )) === true
    );
  if (criterion.supportRequirement === 'teacher-confirmed-need')
    return hasText(support.teacherNeeds) || hasText(support.learningLevel);
  return false;
}
const common =
  '적용 대상: 고등학교 1~3학년, 전기전자·신재생에너지 관련 교과.' +
  ' 다른 교과는 담당 교사 검토 후 별도 승인한다.\n공통 고정: 학습목표, 성취기준, 핵심내용, 필수 과제, 학습 수준, 평가기준과 배점을 바꾸지 않는다. 감정과 학습 능력을 구분한다.\n검색 구분: 이 파일은 프로젝트를 위해 새로 작성한 교사용 적용 기준이다. 논문 원문·번역본·원문 인용 모음이 아니며, 검색 결과를 실제 논문 원문 검색으로 표시하지 않는다.\n이용 범위: 최종 확인한 이 문서만 OpenAI Files/Vector Store에 보관·검색하고 가상 학생 학습지 지원 생성에 참고한다. 원문 PDF·대량 발췌·단순 번역본·원문 표와 그림·원문 구절 검증 자료·학생 개인정보는 등록하지 않는다. 제안 이용·검색 기간은 등록일부터 30일이며 프로젝트 소유자가 삭제를 실행·확인한다. 공급자의 물리 삭제 완료일을 보장하는 뜻은 아니다. 추가 저장비가 발생하면 실행하지 않는다.\n작성·승인: 프로젝트 요청에 따라 AI 보조로 독립 작성한 검토안이다. 프로젝트 소유자의 최종 내용·외부 제공 권한 확인 전에는 외부 등록하지 않는다. 원문 이용허락은 별도로 보류한다.';
const rows = [
  {
    sourceId: 'facet-2026',
    section: 'FACET-01',
    title: '교사 원본 대조와 검토 기준',
    role: '전체 학습지 변환 과정의 교사 중심 설계 및 검토',
    supportRequirement: 'teacher-confirmed-need',
    condition:
      '교사가 확인해 입력한 지원 요구 또는 학습 수준과 이 기준을 선택한 변경 계획이 있을 때 적용한다. 감정만으로 지원 필요나 학습 수준을 추정하지 않는다.',
    fact: '연구는 학교장 30명의 요구 탐색과 K–12 교사 70명의 자료 평가를 포함한 교사 중심 시스템을 다뤘다. 자료 구조와 명료성에 대한 교사 평가는 학생 학업 성취 실험과 다르다.',
    limit:
      '평가 중심은 7학년 수학이며, 실제 학생의 성취 향상이나 고등학교 전기전자·신재생에너지 학습지의 효과가 확인된 것은 아니다.',
    anchor:
      '원본 문항과 고정 항목을 유지하고, 지원 안내의 변경 계획과 수정본을 대조한 뒤 교사가 수정·반려·승인한다.',
    steps:
      '1. 교사가 원본 문항·고정 항목과 확인한 지원 요구를 먼저 대조한다.\n2. 허용된 안내·보조 설명·예시·힌트만 변경 계획에 적고 각 변경의 이유를 연결한다.\n3. 원본과 생성 안내를 나란히 검토한다. 근거가 없거나 개념·단위·정답 노출에 문제가 있으면 반려하고 원본을 유지한다.\n4. 교사가 개별 변경과 최종 판본을 승인한다. 이후 수정하면 다시 승인한다.',
    method:
      '원본 문항·고정 항목과 확인한 지원 요구에 따라 허용 안내를 계획한다. 원본/수정본 비교 후 교사가 수정·반려·승인하며 수정 후 재승인한다.',
    allowedCase:
      '태양광 전력 계산 문항은 유지하면서 주어진 값과 구할 양을 먼저 정리하는 안내를 추가하고 교사가 원본과 비교·검토한다.',
    forbiddenCase:
      '계산 문항을 삭제하거나 배점을 낮추는 변경, 실습 안전 경고를 빼는 변경, 교사 검토 없이 생성물을 배포하는 적용은 금지한다.',
    pages: '설계/교사 검토: 인쇄 7166쪽(PDF 2쪽); 한계: 인쇄 7171쪽(PDF 7쪽).',
  },
  {
    sourceId: 'malik-2024-preprint',
    section: 'MALIK-01',
    title: '선수지식 확인과 도입 지원 기준',
    role: '선수지식 확인, 도입 활동 및 단계별 학습 지원',
    supportRequirement: 'teacher-confirmed-need',
    condition:
      '교사가 선수지식·도입·단계별 지원 필요를 확인해 지원 요구 또는 학습 수준에 기록하고 해당 변경에 이 기준을 선택한 때 적용한다. 감정 표현만으로 선수지식 부족을 추정하지 않는다.',
    fact: '연구는 전문 교사 6명의 과제 분석과 교사 평가자 50명의 중학교 수학 도입 과제 평가를 다뤘다. 교육과정 맥락과 교사 지침을 활용한 조건이 교사 평가에서 유리했으며 학생 성취 향상을 직접 실험한 결과는 아니다.',
    limit:
      '특정 학군·작은 교사 표본·중학교 수학 도입 과제에 한정된다. 고등학교 및 다른 교과의 효과나 감정에 따른 학습 수준 판정을 뒷받침하지 않는다.',
    anchor:
      '교사가 확인한 선수지식과 원래 과제를 연결하는 짧은 도입·단계별 힌트·별도 예시를 제공하고 필수 과제는 그대로 수행하게 한다.',
    steps:
      '1. 교사가 과제에 필요한 개념·기호·단위를 확인하고 학생에게 이미 아는 내용을 짧게 점검하게 한다.\n2. 원래 문제를 풀기 전에 주어진 값·구할 양·관련 개념을 구분하는 선택형 도입을 제안한다.\n3. 필요한 경우 한 단계씩 접근 순서를 안내하거나 원문항의 정답을 드러내지 않는 별도 예시를 검토한다.\n4. 도입 지원 뒤 원래 필수 문항으로 돌아간다. 문제 난도·학습 수준·평가·배점을 낮추거나 과제를 삭제하지 않는다.',
    method:
      '확인한 선수지식 지원 요구에 따라 값·구할 양·개념·단위를 구분하는 도입을 계획한다. 평가 타당성을 훼손하지 않는 힌트·별도 예시 후 동일한 필수 과제로 복귀한다.',
    allowedCase:
      '원래 문제 전에 W·Wh·kWh의 의미를 확인하고, 계산값을 알려주지 않는 단계별 힌트를 교사가 허용한 범위에서 제공한다.',
    forbiddenCase:
      '원문항의 정답을 도입 예시에 그대로 노출하거나 지원이 필요하다는 이유로 필수 계산을 면제하는 적용은 금지한다. 평가용 힌트·예시의 허용 여부가 불명확하면 보류한다.',
    pages:
      '분석 과정/CTA 소표본 한계: 선행판 인쇄 11쪽(PDF 13쪽); 평가 설정: 인쇄 21~23쪽(PDF 23~25쪽); 전체 한계: 인쇄 29~30쪽(PDF 31~32쪽). 정식 출판판의 쪽수와 혼용하지 않는다.',
  },
  {
    sourceId: 'sargazi-2024',
    section: 'SARGAZI-01',
    title: '자기표현·선호에 따른 선택형 준비·휴식 기준',
    role: '학생의 자발적 자기표현과 선호에 따른 선택형 학습 준비 지원',
    supportRequirement: 'student-choice',
    condition:
      '학생이 자발적으로 선택한 선호를 교사가 확인해 입력했거나, 별도 동의된 자기표현·선호가 있는 경우에만 선택적으로 적용한다. 정보가 없으면 추정하거나 교사의 요구만으로 대신하지 않는다.',
    fact: '연구는 10~15세 영어 학습자 40명을 두 집단으로 나누어 한 학기 동안 자기보고 감정과 선호를 반영한 짧은 휴식활동 제공 조건을 비교했다. 영어 사후검사의 집단 차이가 보고되었다.',
    limit:
      '작은 표본과 영어 e-learning 환경·집단 배정·특정 알고리즘 조건의 결과다. 고등학생·전기전자·신재생에너지 또는 인쇄 학습지의 효과로 일반화하지 않는다.',
    anchor:
      '확인된 학생의 자발적 자기표현·선호에 따라 선택형 짧은 준비·휴식을 제안하고 원래 과제로 복귀하도록 돕는다.',
    steps:
      '1. 학생이 자발적으로 선택한 선호 또는 학습지 활용에 별도로 동의한 자기표현·선호만 참고한다. 정보가 없으면 추정하지 않고 기존 과제로 시작할 수 있게 한다.\n2. 조용히 준비하기·짧게 쉬기·바로 시작하기처럼 교사가 허용한 선택지를 제안한다. 참여를 강제하거나 감정 표현에 점수를 주지 않는다.\n3. 준비·휴식 뒤 다시 할 원래 문항과 시작 행동을 짧게 안내한다.\n4. 감정·색·사진으로 능력이나 위험을 추정하지 않으며 학습 수준·필수 과제·평가·배점을 그대로 유지한다.',
    method:
      '확인한 학생의 자발적 선택이나 별도 동의한 자기표현을 참고한다. 바로 시작하기를 포함한 선택형 짧은 준비·휴식 후 원래 문항으로 복귀하며 감정에서 능력을 추론하지 않는다.',
    allowedCase:
      '학생이 선택한 선호를 확인한 뒤 바로 시작하기·짧게 준비하기·잠시 쉬기 중 선택하게 하고 같은 과제로 복귀하도록 안내한다.',
    forbiddenCase:
      '불안·우울 표현을 낮은 능력으로 판단하거나 휴식을 강제하는 적용, 학생 선택 없이 준비 활동을 일괄 부과하는 적용, 감정에 따라 과제·평가를 줄이는 적용은 금지한다.',
    pages:
      '자기보고·선호/방법: 인쇄 3668쪽(PDF 5쪽); 결론: 인쇄 3681쪽(PDF 18쪽); 한계: 인쇄 3682쪽(PDF 19쪽).',
  },
];
const documents = rows.map(row => {
  const original = LEARNING_RESEARCH_SOURCES.find(s => s.id === row.sourceId),
    base = LEARNING_APPLICATION_CRITERIA.find(c => c.sourceId === row.sourceId),
    malik = row.sourceId === 'malik-2024-preprint';
  const reference = {
    title: original.title,
    authors: [...original.authors],
    year: original.year,
    doi: malik ? original.preprintDoi : original.doi,
    ...(malik
      ? { preprintDoi: original.preprintDoi, publicationYear: 2025, publicationDoi: original.doi }
      : {}),
    edition: original.edition.label,
    originalDocumentHash: original.documentHash,
    localEvidenceIds: [...base.evidenceIds],
    pageReference: row.pages,
  };
  const bibliography =
    '제목' +
    ': ' +
    reference.title +
    '\n저자: ' +
    reference.authors.join('; ') +
    '\n' +
    (malik
      ? '실제 사용 선행판 연도: 2024\n실제 사용 선행판 DOI: ' +
        reference.preprintDoi +
        '\n정식 학술지 출판 연도: 2025\n정식 학술지 DOI: ' +
        reference.publicationDoi +
        '\n'
      : '연도: ' + reference.year + '\nDOI: ' + reference.doi + '\n') +
    '실제 사용 판본: ' +
    reference.edition +
    '\n검토 위치: ' +
    row.pages;
  const content =
    '# ' +
    row.title +
    '\n\n문서 종류: 독립 작성 교사용 교수·학습 적용 기준\n버전: ' +
    LEARNING_CRITERIA_VERSION +
    '\n기준: ' +
    row.section +
    '\n검증 기준 문장: ' +
    row.anchor +
    '\n\n' +
    common +
    '\n\n## 역할 및 선택적 적용 조건\n역할: ' +
    row.role +
    '\n' +
    row.condition +
    '\n' +
    LEARNING_TRANSFORMATION_RULES[0] +
    '\n\n## 연구에서 확인한 사실\n' +
    row.fact +
    '\n\n## 연구의 한계\n' +
    row.limit +
    '\n\n## 교사가 제안하는 적용 방법 — 확장 적용\n' +
    row.steps +
    '\n이 적용 절차는 이번 프로젝트의 교사 검토안이며 해당 고교 교과에서 연구로 직접 검증된 효과라고 표시하지 않는다.\n\n## 적용 가능·금지 사례 — 프로젝트 교사 제안\n다음 사례는 논문에서 직접 실험한 사례가 아닌 프로젝트의 교사 제안 사례다.\n적용 가능: ' +
    row.allowedCase +
    '\n적용 금지: ' +
    row.forbiddenCase +
    '\n\n## 기준 충돌 및 생성 우선순위\n' +
    LEARNING_TRANSFORMATION_PRIORITIES.join('\n') +
    '\n' +
    LEARNING_TRANSFORMATION_RULES.slice(1).join('\n') +
    '\n\n## 참고 연구 — 원문은 로컬 별도 관리\n' +
    bibliography +
    '\n원문 구절·원문 SHA·인용 대조 자료는 로컬 검토 기록에만 두며 이 파일에는 원문 문장을 수록하지 않는다.\n';
  const hash = sha(content),
    evidence = {
      id: 'TC-' + row.section,
      sourceId: row.sourceId,
      page: row.section,
      pdfPage: null,
      quote: row.anchor,
      quoteSha256: sha(row.anchor),
      edition: LEARNING_CRITERIA_VERSION,
      documentHash: hash,
      evidenceKind: TEACHER_CRITERIA_KIND,
      verified: false,
      mock: false,
    };
  const source = {
    id: row.sourceId,
    documentKind: TEACHER_CRITERIA_KIND,
    title: row.title,
    doi: reference.doi,
    authors: reference.authors,
    year: 2026,
    edition: { id: LEARNING_CRITERIA_VERSION, label: '독립 작성 교사용 적용 기준 v2' },
    fileName: row.sourceId + '-teacher-criteria.md',
    content,
    originalSha256: hash,
    documentHash: hash,
    evidence: [evidence],
    originalResearch: reference,
  };
  const criterion = {
    ...structuredClone(base),
    version: 3,
    role: row.role,
    supportRequirement: row.supportRequirement,
    trigger: row.condition,
    method: row.method,
    scope: 'extension',
    limits:
      row.limit +
      ' 원문 검색 결과가 아닌 교사 작성 적용 기준이다. ' +
      LEARNING_TRANSFORMATION_RULES.slice(1).join(' '),
    priorityRules: [...LEARNING_TRANSFORMATION_PRIORITIES],
    evidenceIds: [evidence.id],
    documentKind: TEACHER_CRITERIA_KIND,
    researchReference: reference,
  };
  return { source, criterion };
});
const corpus = freeze({
  storeName: LEARNING_STORE_NAME,
  version: LEARNING_CRITERIA_VERSION,
  documentKind: TEACHER_CRITERIA_KIND,
  sources: documents.map(v => v.source),
  criteria: documents.map(v => v.criterion),
});
export function getLearningCriteriaCorpus() {
  return structuredClone(corpus);
}
