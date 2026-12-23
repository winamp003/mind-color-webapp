import {
  learningCriterionApplies,
  LEARNING_TEACHER_REVIEW_CODES,
} from './learning-criteria-documents.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { createApiObservation } from './api-observation.mjs';
import { reserveLearningAi } from './learning-ai-policy.mjs';
import {
  AssistError,
  ASSIST_SCHEMA_VERSION,
  ASSIST_DESIGN_CRITERIA_VERSION,
  AI_OPERATIONS,
  assistHash,
  buildAssistPlan,
  buildTemplate,
  composeAssistContent,
  composedIssues,
  editIssues,
  effectivePurpose,
  proposeVisuals,
  requirementSummaryFor,
  toneIssues,
  toneOptions,
  totalPointsCheck,
  validateAssistConfig,
  validateOutline,
  validateRedesignBody,
  validateTemplate,
  validateVisual,
} from './learning-assist-levels.mjs';
import { convertEndings, studentTextIssues } from './learning-assist-rules.mjs';
import {
  COHORT_KINDS,
  COHORT_MAX_RECIPIENTS,
  COHORT_MAX_STUDENTS,
  COHORT_PERIODS,
  CohortError,
  classPayload,
  cohortDistribution,
  cohortEligibility,
  cohortLateDeliveryId,
  cohortSparse,
  cohortView,
  containsPersonal,
  decisionEdits,
  groupPayload,
  periodRange,
  presetAssist,
  validateClassDecision,
  validateClassProposal,
  validateGroupDecision,
  validateGroupProposal,
  withdrawFromRun,
  withdrawFromSheet,
} from './learning-cohort.mjs';
// Re-exported so the PDF renderer keeps a single relative import (bundling and
// the relocation test depend on it).
export { diagramLayout } from './learning-assist-levels.mjs';
export { isAssistPublicVersion, validateAssistPublicVersion } from './worksheet-assist-public.mjs';

export class WorksheetError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    if (detail) this.detail = detail;
  }
}
export function worksheetFail(status, code, detail) {
  throw new WorksheetError(status, code, detail);
}
const stable = v =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, stable(v[k])]),
        )
      : v;
export const worksheetHash = value =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(stable(value)))
    .digest('hex');
const digest = value => createHash('sha256').update(value).digest('hex');
const id = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
const requestId = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
function keys(value, allowed) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(k => !allowed.includes(k))
  )
    worksheetFail(400, 'INVALID_REQUEST');
}
function text(value, max = 4000, empty = false) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (!empty && !value.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  )
    worksheetFail(400, 'INVALID_REQUEST');
  return value.trim().normalize('NFC');
}
export const WORKSHEET_FIXED_FIELDS = [
  'topic',
  'learningObjectives',
  'achievementStandards',
  'coreContent',
  'requiredTasks',
  'assessmentCriteria',
  'points',
  'achievementLevel',
];
export const WORKSHEET_EDITABLE_FIELDS = [
  'instruction',
  'explanation',
  'example',
  'introduction',
  'hint',
  'activityMode',
  'preparation',
];
const checks = ['curriculum', 'correctness', 'units', 'figures', 'noAnswerLeak'];
const MAX_BYTES = 262144;

function blocks(value = []) {
  if (!Array.isArray(value) || value.length > 20) worksheetFail(400, 'INVALID_CONTENT');
  return value.map(block => {
    if (block?.type === 'paragraph' || block?.type === 'formula') {
      keys(block, ['type', 'text']);
      return { type: block.type, text: text(block.text, 4000) };
    }
    if (block?.type === 'table') {
      keys(block, ['type', 'headers', 'rows']);
      if (
        !Array.isArray(block.headers) ||
        !block.headers.length ||
        block.headers.length > 6 ||
        !Array.isArray(block.rows) ||
        block.rows.length > 30 ||
        block.rows.some(row => !Array.isArray(row) || row.length !== block.headers.length)
      )
        worksheetFail(400, 'INVALID_CONTENT');
      return {
        type: 'table',
        headers: block.headers.map(v => text(v, 200)),
        rows: block.rows.map(row => row.map(v => text(v, 400, true))),
      };
    }
    if (block?.type === 'image') {
      keys(block, ['type', 'mediaType', 'dataBase64', 'alt', 'sha256']);
      if (
        !['image/png', 'image/jpeg'].includes(block.mediaType) ||
        typeof block.dataBase64 !== 'string' ||
        !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(block.dataBase64)
      )
        worksheetFail(400, 'INVALID_CONTENT');
      const bytes = Buffer.from(block.dataBase64, 'base64');
      const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
        jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
      if (
        !bytes.length ||
        bytes.length > 65536 ||
        (block.mediaType === 'image/png' && !png) ||
        (block.mediaType === 'image/jpeg' && !jpeg) ||
        digest(bytes) !== block.sha256
      )
        worksheetFail(400, 'INVALID_CONTENT');
      return {
        type: 'image',
        mediaType: block.mediaType,
        dataBase64: bytes.toString('base64'),
        alt: text(block.alt, 200),
        sha256: block.sha256,
      };
    }
    worksheetFail(400, 'INVALID_CONTENT');
  });
}
export function validateWorksheetBase(base) {
  keys(base, [
    'title',
    'subject',
    'unit',
    'fixed',
    'items',
    'editable',
    'source',
    'studentAssessment',
  ]);
  keys(base.fixed, WORKSHEET_FIXED_FIELDS);
  const fixed = Object.fromEntries(
    WORKSHEET_FIXED_FIELDS.map(k => [
      k,
      text(typeof base.fixed[k] === 'number' ? String(base.fixed[k]) : base.fixed[k], 5000),
    ]),
  );
  if (!Array.isArray(base.items) || !base.items.length || base.items.length > 30)
    worksheetFail(400, 'INVALID_CONTENT');
  const items = base.items.map(item => {
    keys(item, ['id', 'prompt', 'points', 'answerLines', 'blocks']);
    if (
      !id(item.id) ||
      !Number.isFinite(item.points) ||
      item.points < 0 ||
      item.points > 1000 ||
      !Number.isInteger(item.answerLines) ||
      item.answerLines < 0 ||
      item.answerLines > 30
    )
      worksheetFail(400, 'INVALID_CONTENT');
    return {
      id: item.id,
      prompt: text(item.prompt, 5000),
      points: item.points,
      answerLines: item.answerLines,
      blocks: blocks(item.blocks),
    };
  });
  if (new Set(items.map(v => v.id)).size !== items.length) worksheetFail(400, 'DUPLICATE_ITEM');
  if (
    !Array.isArray(base.editable) ||
    base.editable.some(v => !WORKSHEET_EDITABLE_FIELDS.includes(v)) ||
    new Set(base.editable).size !== base.editable.length
  )
    worksheetFail(400, 'INVALID_CONTENT');
  keys(base.source, ['assetId', 'sha256', 'extractionConfirmed']);
  if (
    !id(base.source.assetId) ||
    !/^[a-f0-9]{64}$/.test(base.source.sha256) ||
    base.source.extractionConfirmed !== true
  )
    worksheetFail(409, 'ORIGINAL_REVIEW_REQUIRED');
  const result = {
    title: text(base.title, 100),
    subject: text(base.subject, 80),
    unit: text(base.unit, 100),
    fixed,
    items,
    editable: [...base.editable],
    source: { ...base.source },
    studentAssessment: text(base.studentAssessment ?? '', 2000, true),
  };
  if (Buffer.byteLength(JSON.stringify(result)) > 450000) worksheetFail(413, 'REQUEST_TOO_LARGE');
  return result;
}
function supportInput(value = {}) {
  keys(value, ['teacherNeeds', 'learningLevel', 'preferences', 'useEmotion', 'emotionSourceId']);
  if (!Array.isArray(value.preferences ?? []) || (value.preferences ?? []).length > 5)
    worksheetFail(400, 'INVALID_REQUEST');
  if (value.useEmotion !== undefined && typeof value.useEmotion !== 'boolean')
    worksheetFail(400, 'INVALID_REQUEST');
  if (value.useEmotion && !id(value.emotionSourceId)) worksheetFail(400, 'INVALID_REQUEST');
  return {
    teacherNeeds: text(value.teacherNeeds ?? '', 2000, true),
    learningLevel: text(value.learningLevel ?? '', 500, true),
    preferences: (value.preferences ?? []).map(v => text(v, 80)),
    useEmotion: value.useEmotion === true,
    ...(value.useEmotion ? { emotionSourceId: value.emotionSourceId } : {}),
  };
}
function fixedHash(base) {
  return worksheetHash({ fixed: base.fixed, items: base.items });
}
function validateFixed(sheet) {
  if (fixedHash(sheet.base) !== sheet.fixedHash) worksheetFail(409, 'FIXED_CONTENT_CHANGED');
}
const isAssist = sheet => sheet?.assist?.schemaVersion === ASSIST_SCHEMA_VERSION;
const isAssistAdapt = sheet => isAssist(sheet) && sheet.assist.mode === 'adapt';
// One composition function serves the teacher preview, the approved student copy,
// the PDF and the PPTX. The base copy (원본) always stays the legacy original shape.
function publicVersion(sheet, { basic = false } = {}) {
  validateFixed(sheet);
  if (!basic && isAssistAdapt(sheet)) {
    const content = {
      ...composeAssistContent(sheet),
      id: sheet.id,
      version: sheet.revision,
    };
    return { ...content, hash: worksheetHash(content) };
  }
  if (isAssist(sheet)) basic = true;
  const fixed = Object.fromEntries(
    WORKSHEET_FIXED_FIELDS.filter(k => k !== 'assessmentCriteria').map(k => [
      k,
      sheet.base.fixed[k],
    ]),
  );
  const changes = basic ? [] : (sheet.draft?.changes ?? []).filter(c => c.status === 'approved');
  const content = {
    id: sheet.id,
    version: sheet.revision,
    title: sheet.base.title,
    subject: sheet.base.subject,
    unit: sheet.base.unit,
    fixed,
    studentAssessment: sheet.base.studentAssessment,
    items: sheet.base.items.map(item => ({
      ...item,
      support: Object.fromEntries(
        changes.filter(c => c.itemId === item.id).map(c => [c.field, c.text]),
      ),
    })),
  };
  return { ...content, hash: worksheetHash(content) };
}
function evidenceUsable(criterion, evidence, mockAllowed) {
  const provenance = v =>
    v &&
    typeof v.edition === 'string' &&
    v.edition &&
    typeof v.page === 'string' &&
    v.page &&
    typeof v.quote === 'string' &&
    v.quote &&
    /^[a-f0-9]{64}$/.test(v.documentHash || '');
  const allowed = v =>
    v?.mock === true
      ? mockAllowed === true
      : v?.externalUseAllowed === true && v?.registration === 'approved';
  return (
    criterion?.status === 'approved' &&
    provenance(criterion) &&
    allowed(criterion) &&
    evidence?.verified === true &&
    provenance(evidence) &&
    allowed(evidence) &&
    evidence.criterionId === criterion.id &&
    evidence.documentHash === criterion.documentHash &&
    evidence.edition === criterion.edition &&
    evidence.page === criterion.page &&
    evidence.quote === criterion.quote
  );
}
function assertApproval(sheet) {
  validateFixed(sheet);
  const publicCopy = publicVersion(sheet);
  if (
    sheet.status !== 'approved' ||
    sheet.approval?.revision !== sheet.revision ||
    sheet.approval?.hash !== publicCopy.hash ||
    sheet.approval?.fixedHash !== sheet.fixedHash ||
    (isAssist(sheet) && sheet.approval?.configHash !== assistHash(sheet.assist))
  )
    worksheetFail(409, 'APPROVAL_REQUIRED');
  return publicCopy;
}
function safeSheet(sheet) {
  return structuredClone(sheet);
}
// --- Stage 9 AI 도움 단계 helpers ------------------------------------------
const ASSIST_CHECKS = [
  'curriculum',
  'correctness',
  'units',
  'figures',
  'noAnswerLeak',
  'equivalence',
];
const hasText = v => typeof v === 'string' && v.trim().length > 0;
function assistFail(error) {
  if (error instanceof AssistError) worksheetFail(error.status, error.code, error.detail);
  throw error;
}
function localResult(op, sheet) {
  const base = sheet.base,
    config = sheet.assist,
    item = op.itemIds.length === 1 ? base.items.find(v => v.id === op.itemIds[0]) : null,
    purpose = effectivePurpose(config);
  if (op.kind === 'ending') {
    const result = convertEndings(item.prompt, { tone: config.options.tone });
    return {
      text: result.text,
      changes: result.changes,
      kept: result.kept,
      alternative: purpose === 'practice' ? result.alternative : null,
    };
  }
  if (op.kind === 'visual') {
    // Proposals (local rules today, a model later) always pass the same source check.
    const proposed = op.preview?.visuals ?? proposeVisuals(item, config.options.visualKind);
    return { visuals: proposed.map(v => validateVisual(v, base, item)) };
  }
  if (op.kind === 'worksheetTemplate') {
    const template =
      op.preview?.template ?? buildTemplate(config.options.template, item, base, { purpose });
    return { template: validateTemplate(template, item) };
  }
  if (op.kind === 'slideLayout') return { layout: '16:9' };
  return null;
}
function supportFactsFor(sheet, store, emotion, usable) {
  const support = sheet.support ?? {};
  return {
    confirmedNeed:
      hasText(support.teacherNeeds) ||
      hasText(support.learningLevel) ||
      (support.preferences ?? []).some(hasText),
    studentPreference:
      (support.preferences ?? []).some(hasText) || (emotion?.preferences ?? []).some(hasText),
    researchCriterion: (sheet.criteria ?? []).some(
      c =>
        c.status === 'approved' &&
        (sheet.evidence ?? []).some(e => usable(sheet, c, e, store, 'instruction', emotion)),
    ),
  };
}
function assistView(sheet) {
  if (!sheet?.base) return null;
  const requirements = Object.fromEntries(
    sheet.base.items.map(item => [item.id, requirementSummaryFor(item, sheet.assist)]),
  );
  const totalPoints = totalPointsCheck(sheet.base, sheet.assist);
  if (!isAssist(sheet)) return { state: 'legacy', requirements, totalPoints };
  if (sheet.assist.mode !== 'adapt')
    return {
      state: 'original',
      purpose: effectivePurpose(sheet.assist),
      requirements,
      totalPoints,
    };
  let preview = null,
    issues = [];
  try {
    preview = composeAssistContent(sheet, { proposed: true });
    issues = composedIssues(preview, sheet.base);
  } catch {
    issues = [{ code: 'ASSIST_CONSISTENCY_FAILED' }];
  }
  const redesign = sheet.assistWork?.operations?.find(op => op.kind === 'redesign');
  const outline = redesign?.result?.outline ?? sheet.assistWork?.outline?.value ?? null;
  return {
    state: 'level',
    level: sheet.assist.assistLevel,
    purpose: effectivePurpose(sheet.assist),
    requirements,
    totalPoints,
    preview,
    issues,
    mapping: outline
      ? sheet.base.items.map(item => {
          const row = outline.mapping?.find(r => r.itemId === item.id);
          return {
            itemId: item.id,
            position: row?.position ?? null,
            activity: outline.activities?.find(a => a.id === row?.activity)?.title ?? null,
            task: row?.task ?? null,
            output: row?.output ?? null,
            criteria: requirementSummaryFor(item, sheet.assist),
            points: item.points,
            mappedPoints: row?.points ?? null,
          };
        })
      : null,
  };
}
const sheetPath = id => 'learningWorksheets/' + id;
const deliveryPath = (uid, id) => 'learningDeliveries/' + uid + '/items/' + id;
const consentPath = (uid, cid) => 'learningConsents/' + uid + '/classes/' + cid;
// Record IDs can be reused after a withdrawal. Bind only the server creation
// timestamp and the choices the student permitted, never the journal body.
function emotionSourceHash(source) {
  const { seconds, nanoseconds } = source.createdAt ?? {};
  if (
    !Number.isSafeInteger(seconds) ||
    !Number.isInteger(nanoseconds) ||
    !Array.isArray(source.emotions)
  )
    worksheetFail(409, 'SHARING_CONSENT_REQUIRED');
  return worksheetHash({ seconds, nanoseconds, emotions: source.emotions });
}
async function currentEmotion(store, sheet, { bind = false } = {}) {
  if (bind) delete sheet.learningConsentVersion;
  if (!sheet.support?.useEmotion) return null;
  const consent = await store.get(consentPath(sheet.studentId, sheet.classId));
  if (!consent?.enabled || consent.sourceId !== sheet.support.emotionSourceId)
    worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
  // The Firebase store checks the student's account-wide choice. After a
  // withdrawal, neither a new annual choice nor a new source permission revives
  // a worksheet that was approved using the former permission.
  if (store.currentLearningGrant) {
    if (
      consent.learningGrant !== (await store.currentLearningGrant()) ||
      consent.teacherEpoch !== store.classEpoch ||
      !Number.isSafeInteger(consent.version) ||
      (!bind && sheet.learningConsentVersion !== consent.version)
    )
      worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
    if (bind) sheet.learningConsentVersion = consent.version;
  }
  const source = await store.get(
    'classes/' + sheet.classId + '/sharedRecords/' + sheet.support.emotionSourceId,
  );
  if (!source || source.authorUid !== sheet.studentId || source.active === false)
    worksheetFail(409, 'SHARING_CONSENT_REQUIRED');
  if (store.classEpoch !== undefined && (source.teacherEpoch ?? 0) !== store.classEpoch)
    worksheetFail(409, 'SHARING_CONSENT_REQUIRED');
  if (store.currentLearningGrant && consent.sourceHash !== emotionSourceHash(source))
    worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
  return {
    emotions: Array.isArray(source.emotions)
      ? source.emotions.filter(v => typeof v === 'string').slice(0, 7)
      : [],
    preferences: Array.isArray(consent.preferences)
      ? consent.preferences.filter(v => typeof v === 'string').slice(0, 5)
      : [],
    consentVersion: consent.version,
  };
}
function invalidate(sheet) {
  sheet.status = 'draft';
  sheet.approval = null;
  sheet.revision++;
}
function requestInput(body) {
  const common = ['action', 'classId', 'worksheetId', 'requestId', 'revision'];
  const extra = {
    list: [],
    detail: [],
    import: ['kind', 'name', 'bytesBase64', 'text'],
    create: ['studentId', 'base', 'support'],
    revise: ['base', 'support'],
    search: [],
    'criterion-review': ['criterionId', 'decision'],
    plan: ['changes'],
    generate: [],
    review: ['changeId', 'decision', 'text'],
    approve: ['checks'],
    publish: [],
    pdf: ['basic'],
    consent: ['enabled', 'sourceId', 'preferences'],
    'student-list': [],
    'student-detail': ['deliveryId', 'basic'],
    'student-pdf': ['deliveryId', 'basic'],
    'assist-config': ['assist'],
    'assist-generate': ['excludedOperationIds', 'stage'],
    'assist-outline': ['decision'],
    'assist-review': ['operationId', 'partId', 'decision', 'text'],
    pptx: [],
    // 추가 기능 2: group and class emotion worksheets (server/learning-cohort.mjs).
    'cohort-rooms': [],
    'cohort-start': ['kind', 'period', 'useAi'],
    'cohort-detail': ['runId'],
    'cohort-create': ['runId', 'decision', 'base', 'sourceWorksheetId'],
  };
  if (!Object.hasOwn(extra, body?.action)) worksheetFail(400, 'INVALID_REQUEST');
  keys(body, [...common, ...extra[body.action]]);
  if (body.basic !== undefined && typeof body.basic !== 'boolean')
    worksheetFail(400, 'INVALID_REQUEST');
  // The rooms a teacher may make group or class worksheets for are not tied to one class.
  if (body.action === 'cohort-rooms' ? body.classId !== undefined : !id(body.classId))
    worksheetFail(400, 'INVALID_REQUEST');
  const studentActions = ['consent', 'student-list', 'student-detail', 'student-pdf'];
  const cohortAction = body.action.startsWith('cohort-');
  if (
    !['list', 'create', 'import', ...studentActions].includes(body.action) &&
    !cohortAction &&
    !id(body.worksheetId)
  )
    worksheetFail(400, 'INVALID_REQUEST');
  if (['cohort-detail', 'cohort-create'].includes(body.action) && !id(body.runId))
    worksheetFail(400, 'INVALID_REQUEST');
  if (['student-detail', 'student-pdf'].includes(body.action) && !id(body.deliveryId))
    worksheetFail(400, 'INVALID_REQUEST');
  const reads = ['list', 'detail', 'pdf', 'pptx', 'cohort-rooms', 'cohort-detail'];
  if (
    ![...reads, 'student-list', 'student-detail', 'student-pdf'].includes(body.action) &&
    !requestId(body.requestId)
  )
    worksheetFail(400, 'INVALID_REQUEST');
  if (
    ![...reads, 'create', 'import', 'cohort-start', ...studentActions].includes(body.action) &&
    (!Number.isSafeInteger(body.revision) || body.revision < 1)
  )
    worksheetFail(400, 'INVALID_REQUEST');
  return body;
}

export function createLearningWorksheetService(deps) {
  const now = () => new Date(deps.now?.() ?? Date.now()).toISOString();
  function usable(sheet, criterion, evidence, store, field, emotion) {
    if (
      !evidenceUsable(criterion, evidence, deps.mockProviderAllowed) ||
      !learningCriterionApplies(criterion, sheet.support, emotion)
    )
      return false;
    if (evidence.mock === true) return deps.mockProviderAllowed === true;
    return (
      deps.liveProviderAllowed === true &&
      deps.provider?.trustedLive === true &&
      deps.provider.validateEvidence?.(evidence, criterion) === true &&
      Array.isArray(criterion.allowedSubjects) &&
      criterion.allowedSubjects.includes(sheet.base.subject) &&
      Array.isArray(criterion.allowedGrades) &&
      criterion.allowedGrades.includes(String(store.classGrade)) &&
      (!field || criterion.allowedChanges?.includes(field))
    );
  }
  function checkChanges(sheet, changes, store, emotion) {
    for (const c of changes)
      if (
        !c.evidenceIds.length ||
        !c.evidenceIds.every(eid => {
          const e = sheet.evidence.find(v => v.id === eid);
          return usable(
            sheet,
            sheet.criteria.find(v => v.id === e?.criterionId),
            e,
            store,
            c.field,
            emotion,
          );
        })
      )
        worksheetFail(409, 'EVIDENCE_NOT_VERIFIED');
  }
  // --- Stage 9 AI 도움 단계 --------------------------------------------------
  function makeAssistWork(sheet, store, emotion) {
    const config = sheet.assist;
    let plan;
    try {
      plan = buildAssistPlan({
        base: sheet.base,
        config,
        support: sheet.support,
        supportFacts: supportFactsFor(sheet, store, emotion, usable),
      });
    } catch (error) {
      assistFail(error);
    }
    return {
      configHash: assistHash(config),
      criteriaVersion: ASSIST_DESIGN_CRITERIA_VERSION,
      purpose: plan.purpose,
      stage: config.mode === 'adapt' ? 'planned' : 'original',
      operations: plan.operations.map(op => ({ ...op, planStatus: op.status, planCode: op.code })),
      outline: null,
      outlineStatus: null,
      mode: null,
      emotionHash: null,
      consistency: [],
      createdAt: now(),
    };
  }
  function assistWorkReady(sheet) {
    if (
      !isAssistAdapt(sheet) ||
      !sheet.assistWork ||
      sheet.assistWork.configHash !== assistHash(sheet.assist)
    )
      worksheetFail(409, 'ASSIST_PLAN_REQUIRED');
    return sheet.assistWork;
  }
  function assistStage(sheet, body) {
    const work = assistWorkReady(sheet),
      config = sheet.assist;
    // The purpose is confirmed before any real draft is generated.
    if (!config.purposeConfirmed) worksheetFail(409, 'ASSIST_PURPOSE_REQUIRED');
    const level6 = config.assistLevel === 6,
      stage = body.stage ?? (level6 ? 'outline' : 'draft');
    if (level6 ? !['outline', 'body'].includes(stage) : stage !== 'draft')
      worksheetFail(400, 'INVALID_REQUEST');
    if (stage === 'body' && work.outlineStatus !== 'confirmed')
      worksheetFail(409, 'ASSIST_OUTLINE_REQUIRED');
    const excluded = body.excludedOperationIds ?? [];
    if (
      !Array.isArray(excluded) ||
      excluded.some(v => typeof v !== 'string' || !work.operations.some(op => op.id === v)) ||
      new Set(excluded).size !== excluded.length
    )
      worksheetFail(400, 'INVALID_REQUEST');
    return { work, config, stage, excluded };
  }
  function assistGenerationInput(sheet, body, store, emotion) {
    const { work, config, stage, excluded } = assistStage(sheet, body);
    const purpose = effectivePurpose(config),
      facts = supportFactsFor(sheet, store, emotion, usable);
    const active = work.operations.filter(
      op =>
        op.planStatus === 'ready' && !excluded.includes(op.id) && AI_OPERATIONS.includes(op.kind),
    );
    const wanted =
      stage === 'draft'
        ? active.filter(op => op.kind === 'tone')
        : active.filter(op => op.kind === 'redesign');
    if (!wanted.length) return { aiInput: null };
    // Student preference sentences never leave the server: they only switch the
    // server-computed tone options (sentence splitting, one empathy line) below.
    const aiInput = {
      version: 'assist-v2',
      stage: stage === 'draft' ? 'tone' : stage,
      purpose,
      subject: sheet.base.subject,
      unit: sheet.base.unit,
      fixed: Object.fromEntries(
        WORKSHEET_FIXED_FIELDS.filter(k => k !== 'assessmentCriteria').map(k => [
          k,
          sheet.base.fixed[k],
        ]),
      ),
      items: sheet.base.items.map(item => ({
        id: item.id,
        prompt: item.prompt,
        points: item.points,
        locked: config.lockedTextItemIds.includes(item.id),
        target: config.targetItemIds.includes(item.id),
        requirements: requirementSummaryFor(item, null),
        blocks: (item.blocks ?? []).filter(b => b.type !== 'image'),
      })),
    };
    if (stage === 'draft')
      aiInput.operations = wanted.map(op => ({
        id: op.id,
        kind: 'tone',
        itemId: op.itemIds[0],
        options: toneOptions(config, op, facts, purpose),
      }));
    else
      aiInput.options = {
        lessonMinutes: config.options.lessonMinutes,
        direction: config.options.direction,
        includePractice: config.options.includePractice === true && purpose === 'practice',
      };
    if (stage === 'body') aiInput.outline = structuredClone(work.outline.value);
    return { aiInput };
  }
  function providerFailure(error) {
    const allowed = new Set([
      'INVALID_REQUEST',
      'REQUEST_TOO_LARGE',
      'AI_UNAVAILABLE',
      'AI_RATE_LIMIT',
      'AI_ACCOUNT_LIMIT',
      'NOT_CONFIGURED',
      'LEARNING_PROVIDER_NOT_CONFIGURED',
      'LEARNING_PRIVATE_INPUT',
      'LEARNING_GENERATION_UNAVAILABLE',
      'INVALID_AI_OUTPUT',
      'AI_TIMEOUT',
      'LEARNING_CANCELLED',
    ]);
    const failure =
      error instanceof WorksheetError
        ? error
        : new WorksheetError(
            [400, 413, 429, 499, 502, 503, 504].includes(error?.status) ? error.status : 503,
            allowed.has(error?.code) ? error.code : 'LEARNING_UNAVAILABLE',
          );
    failure.observation = error?.observation;
    return failure;
  }
  function checkAssistEvidence(sheet, store, emotion) {
    if (!isAssistAdapt(sheet)) return;
    const work = sheet.assistWork;
    if (work?.emotionHash && work.emotionHash !== worksheetHash(emotion))
      worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
    const needsResearch = (work?.operations ?? []).some(
      op => op.status === 'approved' && op.basis.includes('research-teacher'),
    );
    if (needsResearch && !supportFactsFor(sheet, store, emotion, usable).researchCriterion)
      worksheetFail(409, 'EVIDENCE_NOT_VERIFIED');
  }
  function applyAssistGeneration(sheet, body, store, emotion, generation) {
    const { work, config, stage, excluded } = assistStage(sheet, body);
    if (!generation || generation.emotionHash !== worksheetHash(emotion))
      worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
    const value = generation.value,
      forbidden = store.forbiddenPersonalValues ?? [],
      origin = deps.mockProviderAllowed === true ? 'mock' : 'ai',
      purpose = effectivePurpose(config),
      facts = supportFactsFor(sheet, store, emotion, usable);
    const hold = (op, code, issues) => {
      op.status = 'held';
      op.code = code;
      op.result = null;
      if (issues?.length) op.issues = issues.slice(0, 20);
    };
    let aiUsed = false;
    if (stage === 'outline') {
      const op = work.operations.find(v => v.kind === 'redesign');
      if (op.planStatus !== 'ready' || excluded.includes(op.id)) {
        op.status = op.planStatus === 'held' ? 'held' : 'excluded';
        op.code = op.planCode;
      } else if (generation.providerMissing) hold(op, 'PROVIDER_REQUIRED');
      else {
        aiUsed = true;
        if (!value || (value.reviewCode !== 'NONE' && value.outline !== null))
          worksheetFail(409, 'GENERATED_CONTENT_INVALID');
        if (value.reviewCode !== 'NONE') {
          hold(op, 'AI_HELD');
          op.modelCode = value.reviewCode;
          work.outline = null;
          work.outlineStatus = null;
        } else {
          const checked = validateOutline(value.outline, sheet.base, config, { forbidden });
          work.outline = {
            value: value.outline,
            complete: checked.complete,
            issues: checked.issues,
            origin,
          };
          work.outlineStatus = 'proposed';
          op.status = 'outline-proposed';
          op.code = checked.complete ? null : 'MAPPING_INCOMPLETE';
          op.origin = origin;
        }
      }
      work.stage = 'outlined';
    } else {
      const toneRows = new Map();
      if (value?.operations) {
        if (!Array.isArray(value.operations)) worksheetFail(409, 'GENERATED_CONTENT_INVALID');
        for (const row of value.operations) {
          if (!row || typeof row.id !== 'string' || toneRows.has(row.id))
            worksheetFail(409, 'GENERATED_CONTENT_INVALID');
          toneRows.set(row.id, row);
        }
      }
      const expectedTone = work.operations.filter(
        op => op.kind === 'tone' && op.planStatus === 'ready' && !excluded.includes(op.id),
      );
      if (
        value?.operations &&
        (toneRows.size !== expectedTone.length || expectedTone.some(op => !toneRows.has(op.id)))
      )
        worksheetFail(409, 'GENERATED_CONTENT_INVALID');
      for (const op of work.operations) {
        op.issues = undefined;
        op.code = op.planCode;
        if (op.planStatus === 'held') {
          op.status = 'held';
          op.result = null;
          continue;
        }
        if (excluded.includes(op.id)) {
          op.status = 'excluded';
          op.result = null;
          continue;
        }
        if (!AI_OPERATIONS.includes(op.kind)) {
          try {
            op.result = localResult(op, sheet);
            op.status = 'pending';
            op.origin = 'rule';
          } catch (error) {
            if (!(error instanceof AssistError)) throw error;
            hold(
              op,
              ['VISUAL_VALUE_UNVERIFIED', 'VISUAL_INVALID', 'VISUAL_ORDER_CHANGED'].includes(
                error.code,
              )
                ? 'VISUAL_VALUE_UNVERIFIED'
                : 'TEMPLATE_INVALID',
              [{ code: error.code }],
            );
          }
          continue;
        }
        if (generation.providerMissing) {
          hold(op, 'PROVIDER_REQUIRED');
          continue;
        }
        aiUsed = true;
        if (op.kind === 'tone') {
          const row = toneRows.get(op.id);
          if (!row) worksheetFail(409, 'GENERATED_CONTENT_INVALID');
          if (row.reviewCode !== 'NONE') {
            if (row.text !== null) worksheetFail(409, 'GENERATED_CONTENT_INVALID');
            hold(op, 'AI_HELD');
            op.modelCode = row.reviewCode;
            continue;
          }
          const item = sheet.base.items.find(v => v.id === op.itemIds[0]);
          const issues = toneIssues(item, row.text, toneOptions(config, op, facts, purpose), {
            forbidden,
          });
          if (issues.length) {
            const unsafe = issues.some(i =>
              [
                'PRIVATE_TEXT',
                'PRIVATE_MENTION',
                'TASK_EXEMPTION',
                'HINT_ADDED',
                'MARKUP',
              ].includes(i.code),
            );
            hold(op, unsafe ? 'UNSAFE_OUTPUT' : 'REQUIREMENT_CHANGED', issues);
            continue;
          }
          op.result = { text: String(row.text).normalize('NFC').trim() };
          op.status = 'pending';
          op.origin = origin;
        } else {
          if (work.outlineStatus !== 'confirmed') worksheetFail(409, 'ASSIST_OUTLINE_REQUIRED');
          if (!value || (value.reviewCode !== 'NONE' && value.body !== null))
            worksheetFail(409, 'GENERATED_CONTENT_INVALID');
          if (value.reviewCode !== 'NONE') {
            hold(op, 'AI_HELD');
            op.modelCode = value.reviewCode;
            continue;
          }
          const issues = validateRedesignBody(value.body, work.outline.value, sheet.base, config, {
            forbidden,
          });
          if (issues.length) {
            hold(op, 'BODY_INVALID', issues);
            continue;
          }
          op.result = { outline: work.outline.value, body: value.body, parts: {} };
          op.status = 'pending';
          op.origin = origin;
        }
      }
      work.stage = 'drafted';
    }
    work.mode = aiUsed ? (origin === 'mock' ? 'synthetic-mock' : 'openai') : 'rule-only';
    work.emotionHash = worksheetHash(emotion);
    work.generatedAt = now();
    work.consistency = assistConsistency(sheet);
  }
  function assistConsistency(sheet) {
    try {
      return composedIssues(composeAssistContent(sheet, { proposed: true }), sheet.base);
    } catch {
      return [{ code: 'ASSIST_CONSISTENCY_FAILED' }];
    }
  }
  // --- 추가 기능 2: group and class emotion worksheets ----------------------------
  // The duty (homeroom or subject teacher of this class) is checked by deps.run on every
  // request. The emotion source reads only students' chosen emotions of students with this
  // school year's paper consent 감정 학습지 활용, through the staff-access read path.
  async function cohortCall(work) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof WorksheetError) throw error;
      if (error?.code === 'CLASS_LIMIT') worksheetFail(409, 'COHORT_CLASS_TOO_LARGE');
      worksheetFail(503, 'COHORT_UNAVAILABLE');
    }
  }
  const cohortSourceReady = () =>
    deps.cohortSource &&
    ['rooms', 'gather', 'students', 'log'].every(
      key => typeof deps.cohortSource[key] === 'function',
    );
  // Names for the teacher's group editor are read fresh and never stored with the run.
  async function cohortRoster(classId, view) {
    if (view?.kind !== 'group') return undefined;
    const wanted = new Set([...(view.members?.included ?? []), ...(view.members?.basic ?? [])]);
    const students = await cohortCall(() => deps.cohortSource.students(classId));
    return students
      .filter(row => wanted.has(row.uid))
      .map(row => ({ uid: row.uid, name: String(row.name || ''), label: String(row.label || '') }));
  }
  const COHORT_AI_CODES = new Set([
    'AI_TIMEOUT',
    'AI_RATE_LIMIT',
    'AI_ACCOUNT_LIMIT',
    'AI_UNAVAILABLE',
    'INVALID_AI_OUTPUT',
    'NOT_CONFIGURED',
    'REQUEST_TOO_LARGE',
  ]);
  // Gathers counts, asks for a proposal (mock or the explicitly enabled live adapter) and
  // returns what the final transaction stores. Runs outside the transaction, like generation.
  async function prepareCohortStart(body, identity, gate, signal) {
    if (
      !COHORT_KINDS.includes(body.kind) ||
      !COHORT_PERIODS.includes(body.period) ||
      (body.useAi !== undefined && typeof body.useAi !== 'boolean')
    )
      worksheetFail(400, 'INVALID_REQUEST');
    const at = deps.now?.() ?? Date.now();
    const range = periodRange(body.period, at);
    const source = await cohortCall(() =>
      deps.cohortSource.gather({ classId: body.classId, range, now: at }),
    );
    const students = source.students ?? [];
    if (students.length > COHORT_MAX_STUDENTS) worksheetFail(409, 'COHORT_CLASS_TOO_LARGE');
    const { included, basic } = cohortEligibility({
      students,
      consented: source.consented,
      records: source.records,
    });
    // The access log is written before anything is answered: who, which class, how many
    // records were read. No emotion, name or record content.
    await cohortCall(() =>
      deps.cohortSource.log({
        actorUid: identity.uid,
        duty: gate.access === 'subject' ? 'subject' : 'homeroom',
        action: 'worksheet-cohort',
        classId: body.classId,
        targetUid: null,
        count: [...source.records.values()].reduce((sum, list) => sum + list.length, 0),
      }),
    );
    const sparse = cohortSparse(body.kind, included);
    const distribution = cohortDistribution(included);
    const forbidden = [
      ...gate.forbidden,
      ...students.flatMap(row => [row.uid, row.name, row.label]),
    ].filter(Boolean);
    let proposal = null,
      proposalCode = null,
      observation = null;
    const provider = deps.cohortProvider;
    const live =
      deps.liveProviderAllowed === true &&
      provider?.trustedLive === true &&
      provider.ready === true;
    // A mock answers only where mocks are allowed, and only a provider that says it is a mock.
    const mockReady = deps.mockProviderAllowed === true && provider?.mode === 'mock' && !live;
    const ready = typeof provider?.propose === 'function' && (mockReady || live);
    if (body.useAi === false) proposalCode = 'TEACHER_ONLY';
    else if (sparse) proposalCode = 'TOO_FEW_RECORDS';
    else if (!ready) proposalCode = 'AI_NOT_CONFIGURED';
    else {
      const built =
        body.kind === 'class'
          ? { payload: classPayload({ period: body.period, included }) }
          : groupPayload({ period: body.period, included });
      // Only card labels, counts and pseudonyms may leave the server.
      if (containsPersonal(built.payload, forbidden)) worksheetFail(400, 'LEARNING_PRIVATE_INPUT');
      if (live)
        await deps.run({ identity, classId: body.classId, studentId: null, cohort: true }, store =>
          reserveLearningAi(store, {
            policy: deps.aiPolicy,
            uid: identity.uid,
            action: 'generate',
            now: deps.now?.() ?? Date.now(),
          }),
        );
      try {
        if (signal?.aborted) worksheetFail(499, 'LEARNING_CANCELLED');
        const out = await provider.propose(structuredClone(built.payload), { signal });
        if (signal?.aborted) worksheetFail(499, 'LEARNING_CANCELLED');
        observation = out?.observation ?? null;
        const checked =
          body.kind === 'class'
            ? validateClassProposal(out?.value, { distribution, forbidden })
            : validateGroupProposal(out?.value, { aliases: built.aliases, included, forbidden });
        if (checked.held) proposalCode = 'AI_HELD';
        else
          proposal = {
            origin: live ? 'ai' : 'mock',
            createdAt: now(),
            ...(body.kind === 'class' ? { class: checked } : { groups: checked.groups }),
          };
      } catch (error) {
        if (error?.code === 'LEARNING_CANCELLED' || signal?.aborted) throw providerFailure(error);
        observation = error?.observation ?? observation;
        proposalCode =
          error instanceof CohortError || COHORT_AI_CODES.has(error?.code)
            ? error.code === 'NOT_CONFIGURED'
              ? 'AI_NOT_CONFIGURED'
              : error.code
            : 'AI_UNAVAILABLE';
      }
    }
    return {
      kind: body.kind,
      period: body.period,
      range,
      sparse,
      counts: {
        total: students.length,
        consented: students.filter(row => source.consented.has(row.uid)).length,
        included: included.length,
        basic: basic.length,
      },
      distribution: body.kind === 'class' ? distribution : [],
      members: body.kind === 'group' ? { included: included.map(row => row.uid), basic } : null,
      // C34: who a withdrawal must be looked up for (array-contains query, server/staff-firebase.mjs).
      ...(body.kind === 'group' ? { memberUids: included.map(row => row.uid) } : {}),
      proposal,
      proposalCode,
      observation,
    };
  }
  // One worksheet per decided group (and one basic worksheet for everyone not placed by
  // emotion), or one class worksheet. Every sheet keeps the original's fixed content and
  // starts from the chosen preset in the normal AI 도움 단계 review.
  function cohortSheets(run, decision, base, store, identity) {
    const kind = run.kind;
    const parts =
      kind === 'class'
        ? [{ id: 'class', name: '학급 전체', preset: decision.preset, members: null }]
        : [
            ...decision.groups,
            ...(decision.basic.length
              ? [{ id: 'basic', name: '기본 학습지', preset: 'original', members: decision.basic }]
              : []),
          ];
    return parts.map(part => {
      const sheet = {
        id: 'worksheet-' + randomUUID(),
        classId: run.classId,
        studentId: null,
        ownerUid: identity.uid,
        revision: 1,
        status: 'draft',
        base: structuredClone(base),
        fixedHash: fixedHash(base),
        support: { teacherNeeds: '', learningLevel: '', preferences: [], useEmotion: false },
        criteria: [],
        evidence: [],
        plan: null,
        draft: null,
        approval: null,
        deliveryId: null,
        cohort: {
          kind,
          runId: run.id,
          groupId: part.id,
          name: part.name,
          preset: part.preset,
          ...(part.members ? { members: [...part.members] } : {}),
          duty: store.access === 'subject' ? 'subject' : 'homeroom',
        },
        createdAt: now(),
        updatedAt: now(),
      };
      let config;
      try {
        config = validateAssistConfig(presetAssist(part.preset, base, kind), base, {
          audience: kind,
        });
      } catch (error) {
        assistFail(error);
      }
      sheet.assist = { ...config, setBy: identity.uid, setAt: now() };
      sheet.assistWork = makeAssistWork(sheet, store, null);
      return sheet;
    });
  }
  function cohortFail(error) {
    if (error instanceof CohortError) worksheetFail(error.status, error.code, error.detail);
    throw error;
  }
  // C34: students whose 감정 학습지 활용 consent ended. Members found without it now (still in
  // the class, e.g. the school year ended without a new form) leave the run here, exactly like a
  // withdrawal the administrator saved (server/staff-firebase.mjs). Then everyone on the run's
  // late list who is still in the class and holds no copy from this run receives the original
  // worksheet with this publish. Returns those students; the run and other sheets are stored.
  async function cohortLateStudents(sheet, lapsed, deliveryId, store) {
    if (sheet.cohort.kind !== 'group') return [];
    const runPath = 'learningCohorts/' + sheet.cohort.runId;
    let run = await store.get(runPath);
    if (!run) return [];
    const others = (
      await Promise.all(
        (run.worksheets ?? [])
          .filter(row => row.id !== sheet.id)
          .map(row => store.get(sheetPath(row.id))),
      )
    ).filter(Boolean);
    const copies = [
      ...new Set(
        [
          deliveryId,
          sheet.deliveryId,
          ...others.map(other => other.deliveryId),
          cohortLateDeliveryId(run.id),
        ].filter(Boolean),
      ),
    ];
    const holdsCopy = async uid => {
      for (const id of copies) if (await store.get(deliveryPath(uid, id))) return true;
      return false;
    };
    let changed = false;
    for (const uid of lapsed) {
      const next = withdrawFromRun(run, uid, { delivered: await holdsCopy(uid) });
      if (next) {
        run = next;
        changed = true;
      }
      const mine = withdrawFromSheet(sheet, uid);
      if (mine) sheet.cohort.members = mine.cohort.members;
      for (const other of others) {
        const scrubbed = withdrawFromSheet(other, uid);
        if (scrubbed) store.set(sheetPath(other.id), scrubbed);
      }
    }
    const waiting = run.late?.length ? await store.activeStudents(run.late) : [];
    const late = [];
    for (const uid of waiting) if (!(await holdsCopy(uid))) late.push(uid);
    if (changed || late.length) {
      run.late = (run.late ?? []).filter(uid => !late.includes(uid));
      run.updatedAt = now();
      store.set(runPath, run);
    }
    return late;
  }
  function withAssistView(result, identity) {
    if (identity.role === 'teacher' && result?.worksheet)
      result.assistView = assistView(result.worksheet);
    return result;
  }
  async function execute(input, identity, options = {}) {
    const result = await executeInner(input, identity, options);
    return withAssistView(result, identity);
  }
  async function executeInner(input, identity, { signal } = {}) {
    const body = requestInput(input),
      studentAction = body.action.startsWith('student-') || body.action === 'consent';
    if (studentAction ? identity.role !== 'student' : identity.role !== 'teacher')
      worksheetFail(403, studentAction ? 'STUDENT_REQUIRED' : 'TEACHER_REQUIRED');
    if (body.action === 'cohort-rooms') {
      if (!cohortSourceReady()) worksheetFail(503, 'COHORT_UNAVAILABLE');
      return { rooms: await cohortCall(() => deps.cohortSource.rooms(identity.uid)) };
    }
    const pre = body.worksheetId ? await deps.read(sheetPath(body.worksheetId)) : null;
    if (body.worksheetId && (!pre || pre.classId !== body.classId))
      worksheetFail(404, 'WORKSHEET_NOT_FOUND');
    // A group or class worksheet has no single student. A subject teacher reaches only these
    // worksheets (and their own originals) in classes of their subject assignment; individual
    // worksheets keep requiring the class membership (deps.run with cohort false).
    const cohortSheet = Boolean(pre?.cohort);
    const cohort =
      cohortSheet || ['list', 'import'].includes(body.action) || body.action.startsWith('cohort-');
    const studentId = studentAction
      ? identity.uid
      : body.action === 'create'
        ? body.studentId
        : cohortSheet
          ? null
          : pre?.studentId;
    if (
      (body.action === 'create' || (studentId !== undefined && studentId !== null)) &&
      !id(studentId)
    )
      worksheetFail(400, 'INVALID_REQUEST');
    let cohortPrepared = null;
    if (body.action === 'cohort-start') {
      if (!cohortSourceReady()) worksheetFail(503, 'COHORT_UNAVAILABLE');
      const fingerprint = worksheetHash({ identity: identity.uid, body });
      const gate = await deps.run(
        { identity, classId: body.classId, studentId: null, cohort: true },
        async store => {
          const previous = await store.get('learningWorksheetOperations/' + body.requestId);
          if (previous) {
            if (previous.fingerprint !== fingerprint) worksheetFail(409, 'REQUEST_CONFLICT');
            return { replay: previous.result };
          }
          return { access: store.access, forbidden: store.forbiddenPersonalValues ?? [] };
        },
      );
      if (gate.replay) {
        const replay = structuredClone(gate.replay);
        const roster = await cohortRoster(body.classId, replay.cohort);
        return roster ? { ...replay, roster } : replay;
      }
      try {
        cohortPrepared = await prepareCohortStart(body, identity, gate, signal);
      } catch (error) {
        cohortFail(error);
      }
    }
    let generation = null,
      research = null,
      reservation = null;
    // The legacy support-text flow and the AI 도움 단계 flow never mix on one version.
    if (['plan', 'generate', 'review'].includes(body.action) && isAssist(pre))
      worksheetFail(409, 'ASSIST_FLOW_ACTIVE');
    if (body.action === 'assist-generate') {
      const prepared = await deps.run(
        { identity, classId: body.classId, studentId, cohort },
        async store => {
          const sheet = await store.get(sheetPath(body.worksheetId));
          if (
            !sheet ||
            sheet.ownerUid !== identity.uid ||
            sheet.classId !== body.classId ||
            sheet.studentId !== studentId
          )
            worksheetFail(403, 'TEACHER_REQUIRED');
          const emotion = await currentEmotion(store, sheet),
            fingerprint = worksheetHash({ identity: identity.uid, body }),
            previous = await store.get('learningWorksheetOperations/' + body.requestId);
          if (previous) {
            if (previous.fingerprint !== fingerprint) worksheetFail(409, 'REQUEST_CONFLICT');
            if (previous.result.worksheet) await currentEmotion(store, previous.result.worksheet);
            return { replay: previous.result };
          }
          if (sheet.revision !== body.revision) worksheetFail(409, 'WORKSHEET_CHANGED');
          validateFixed(sheet);
          const { aiInput } = assistGenerationInput(sheet, body, store, emotion);
          const lockPath = 'learningAiLocks/' + worksheetHash(sheet.id),
            lock = await store.get(lockPath);
          if (lock?.revision === sheet.revision)
            worksheetFail(
              409,
              lock.requestId === body.requestId
                ? 'LEARNING_REQUEST_PENDING'
                : 'LEARNING_REQUEST_UNCERTAIN',
            );
          // A live provider also needs its own level 2·6 switch (assistReady, C36). Off: no
          // budget is reserved and the change is held with PROVIDER_REQUIRED.
          const live =
            deps.liveProviderAllowed === true &&
            deps.provider?.trustedLive === true &&
            deps.provider?.assistReady === true;
          const providerReady =
            typeof deps.provider?.generateAssist === 'function' &&
            (deps.mockProviderAllowed === true || live);
          if (aiInput && providerReady) {
            // Nothing that identifies the student may leave the server.
            const comparable = v =>
              v
                .normalize('NFKC')
                .replace(/\p{Cf}/gu, '')
                .toLowerCase();
            const serialized = comparable(JSON.stringify(aiInput));
            if (
              (store.forbiddenPersonalValues ?? [])
                .filter(v => typeof v === 'string' && v.length >= 2)
                .some(v => serialized.includes(comparable(v)))
            )
              worksheetFail(400, 'LEARNING_PRIVATE_INPUT');
            if (live)
              await reserveLearningAi(store, {
                policy: deps.aiPolicy,
                uid: identity.uid,
                action: 'generate',
                now: deps.now?.() ?? Date.now(),
              });
          }
          const reservation = {
            path: lockPath,
            requestId: body.requestId,
            revision: sheet.revision,
            fingerprint,
            status: 'pending',
          };
          store.set(lockPath, reservation);
          return {
            reservation,
            emotionHash: worksheetHash(emotion),
            aiInput: aiInput && providerReady ? aiInput : null,
            providerMissing: Boolean(aiInput && !providerReady),
          };
        },
      );
      if (prepared.replay) return structuredClone(prepared.replay);
      reservation = prepared.reservation;
      try {
        if (signal?.aborted) worksheetFail(499, 'LEARNING_CANCELLED');
        generation = {
          emotionHash: prepared.emotionHash,
          providerMissing: prepared.providerMissing,
          value: prepared.aiInput
            ? await deps.provider.generateAssist(structuredClone(prepared.aiInput), { signal })
            : null,
        };
        if (signal?.aborted) worksheetFail(499, 'LEARNING_CANCELLED');
      } catch (error) {
        throw providerFailure(error);
      }
    }
    if (['search', 'generate'].includes(body.action)) {
      const prepared = await deps.run(
        { identity, classId: body.classId, studentId, cohort },
        async store => {
          const sheet = await store.get(sheetPath(body.worksheetId));
          if (
            !sheet ||
            sheet.ownerUid !== identity.uid ||
            sheet.classId !== body.classId ||
            sheet.studentId !== studentId
          )
            worksheetFail(403, 'TEACHER_REQUIRED');
          const emotion = await currentEmotion(store, sheet),
            fingerprint = worksheetHash({ identity: identity.uid, body }),
            previous = await store.get('learningWorksheetOperations/' + body.requestId);
          if (previous) {
            if (previous.fingerprint !== fingerprint) worksheetFail(409, 'REQUEST_CONFLICT');
            if (previous.result.worksheet) await currentEmotion(store, previous.result.worksheet);
            return { replay: previous.result };
          }
          if (sheet.revision !== body.revision) worksheetFail(409, 'WORKSHEET_CHANGED');
          validateFixed(sheet);
          let changes = [];
          if (body.action === 'generate') {
            if (!sheet.plan || sheet.plan.fixedHash !== sheet.fixedHash)
              worksheetFail(409, 'PLAN_REQUIRED');
            changes = sheet.plan.changes.filter(c => c.status === 'ready');
            checkChanges(sheet, changes, store, emotion);
            if (
              changes.length &&
              (!deps.provider?.generate ||
                !(
                  deps.mockProviderAllowed === true ||
                  (deps.liveProviderAllowed === true && deps.provider.trustedLive === true)
                ))
            )
              worksheetFail(503, 'LEARNING_PROVIDER_NOT_CONFIGURED');
          }
          const lockPath = 'learningAiLocks/' + worksheetHash(sheet.id),
            lock = await store.get(lockPath);
          if (lock?.revision === sheet.revision)
            worksheetFail(
              409,
              lock.requestId === body.requestId
                ? 'LEARNING_REQUEST_PENDING'
                : 'LEARNING_REQUEST_UNCERTAIN',
            );
          const live = deps.liveProviderAllowed === true && deps.provider?.trustedLive === true,
            paid =
              live &&
              (body.action === 'search' ? deps.provider.canSearch === true : changes.length > 0);
          const input = {
            base: sheet.base,
            changes,
            criteria: sheet.criteria,
            evidence: sheet.evidence,
            support: {
              teacherNeeds: sheet.support.teacherNeeds,
              learningLevel: sheet.support.learningLevel,
              preferences: sheet.support.preferences,
              useEmotion: sheet.support.useEmotion,
              ...(emotion
                ? {
                    studentExpression: {
                      emotions: emotion.emotions,
                      preferences: emotion.preferences,
                    },
                  }
                : {}),
            },
          };
          if (paid && body.action === 'generate') {
            const comparable = v =>
                v
                  .normalize('NFKC')
                  .replace(/\p{Cf}/gu, '')
                  .toLowerCase(),
              outward = {
                base: {
                  subject: sheet.base.subject,
                  unit: sheet.base.unit,
                  fixed: Object.fromEntries(
                    Object.entries(sheet.base.fixed).filter(
                      ([key]) => key !== 'assessmentCriteria',
                    ),
                  ),
                  items: sheet.base.items.map(item => ({
                    prompt: item.prompt,
                    blocks: (item.blocks ?? []).filter(block => block.type !== 'image'),
                  })),
                },
                changes: changes.map(change => ({
                  field: change.field,
                  proposed: change.proposed,
                  reason: change.reason,
                  method: change.method,
                })),
                support: input.support,
              },
              serialized = comparable(JSON.stringify(outward));
            if (
              (store.forbiddenPersonalValues ?? [])
                .filter(v => typeof v === 'string' && v.length >= 2)
                .some(v => serialized.includes(comparable(v)))
            )
              worksheetFail(400, 'LEARNING_PRIVATE_INPUT');
          }
          if (paid)
            await reserveLearningAi(store, {
              policy: deps.aiPolicy,
              uid: identity.uid,
              action: body.action,
              now: deps.now?.() ?? Date.now(),
            });
          const reservation = {
            path: lockPath,
            requestId: body.requestId,
            revision: sheet.revision,
            fingerprint,
            status: 'pending',
          };
          store.set(lockPath, reservation);
          return { reservation, emotionHash: worksheetHash(emotion), input };
        },
      );
      if (prepared.replay) return structuredClone(prepared.replay);
      reservation = prepared.reservation;
      try {
        if (signal?.aborted) worksheetFail(499, 'LEARNING_CANCELLED');
        if (body.action === 'search')
          research = deps.provider?.search
            ? await deps.provider.search(...(signal ? [{ signal }] : []))
            : {
                criteria: [],
                evidence: [],
                pendingCriteria: [],
                heldSources: ['LEARNING_PROVIDER_NOT_CONFIGURED'],
              };
        else
          generation = {
            emotionHash: prepared.emotionHash,
            value: prepared.input.changes.length
              ? await deps.provider.generate(structuredClone(prepared.input), { signal })
              : { changes: [] },
          };
        if (signal?.aborted) worksheetFail(499, 'LEARNING_CANCELLED');
      } catch (error) {
        const allowed = new Set([
          'INVALID_REQUEST',
          'REQUEST_TOO_LARGE',
          'AI_UNAVAILABLE',
          'AI_RATE_LIMIT',
          'AI_ACCOUNT_LIMIT',
          'NOT_CONFIGURED',
          'LEARNING_PROVIDER_NOT_CONFIGURED',
          'LEARNING_RESEARCH_UNAVAILABLE',
          'LEARNING_PRIVATE_INPUT',
          'LEARNING_INPUT_TOO_LARGE',
          'LEARNING_GENERATION_UNAVAILABLE',
          'INVALID_AI_OUTPUT',
          'AI_TIMEOUT',
          'LEARNING_CANCELLED',
        ]);
        const failure =
          error instanceof WorksheetError
            ? error
            : new WorksheetError(
                [400, 413, 429, 499, 502, 503, 504].includes(error?.status) ? error.status : 503,
                allowed.has(error?.code) ? error.code : 'LEARNING_UNAVAILABLE',
              );
        failure.observation = error?.observation;
        throw failure;
      }
    }
    const outcome = await deps.run(
      { identity, classId: body.classId, studentId, cohort },
      async store => {
        // A subject teacher's list holds only their group and class worksheets of this class.
        const subjectOnly = store.access === 'subject';
        if (body.action === 'list')
          return {
            worksheets: (await store.list('learningWorksheets'))
              .filter(
                s =>
                  s.classId === body.classId &&
                  s.ownerUid === identity.uid &&
                  (!subjectOnly || Boolean(s.cohort)),
              )
              .map(s => ({
                id: s.id,
                title: s.base.title,
                studentId: s.studentId,
                revision: s.revision,
                status: s.status,
                deliveryId: s.deliveryId ?? null,
                // Teacher-only: '기존 방식' (no level recorded), '원본 그대로' or the level number.
                assist: isAssist(s)
                  ? s.assist.mode === 'adapt'
                    ? s.assist.assistLevel
                    : 'original'
                  : 'legacy',
                ...(s.cohort
                  ? {
                      cohort: {
                        kind: s.cohort.kind,
                        runId: s.cohort.runId,
                        groupId: s.cohort.groupId,
                        name: s.cohort.name,
                      },
                    }
                  : {}),
              })),
            cohorts: (await store.list('learningCohorts'))
              .filter(run => run.classId === body.classId && run.ownerUid === identity.uid)
              .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
              .slice(0, 10)
              .map(run => ({
                id: run.id,
                kind: run.kind,
                period: run.period,
                range: { ...run.range },
                createdAt: run.createdAt,
                decided: Boolean(run.decision),
                worksheets: run.worksheets?.length ?? 0,
              })),
          };
        if (body.action === 'cohort-detail') {
          const run = await store.get('learningCohorts/' + body.runId);
          if (!run || run.ownerUid !== identity.uid || run.classId !== body.classId)
            worksheetFail(404, 'COHORT_NOT_FOUND');
          return { cohort: cohortView(run) };
        }
        if (body.action === 'student-list') {
          const values = await store.list('learningDeliveries/' + identity.uid + '/items');
          return {
            deliveries: values
              .filter(v => v.classId === body.classId && v.active === true)
              .map(v => ({
                id: v.id,
                title: v.publicVersion.title,
                version: v.publicVersion.version,
                hash: v.publicVersion.hash,
                publishedAt: v.publishedAt,
              })),
          };
        }
        if (['student-detail', 'student-pdf'].includes(body.action)) {
          const value = await store.get(deliveryPath(identity.uid, body.deliveryId));
          if (
            !value ||
            value.classId !== body.classId ||
            value.studentUid !== identity.uid ||
            value.active !== true
          )
            worksheetFail(404, 'DELIVERY_NOT_FOUND');
          return {
            publicVersion: structuredClone(body.basic ? value.basicVersion : value.publicVersion),
            deliveryId: value.id,
            pdf: body.action === 'student-pdf',
          };
        }
        let sheet = body.worksheetId ? await store.get(sheetPath(body.worksheetId)) : null;
        if (
          sheet &&
          (sheet.ownerUid !== identity.uid ||
            sheet.studentId !== studentId ||
            sheet.classId !== body.classId)
        )
          worksheetFail(403, 'TEACHER_REQUIRED');
        // Withdrawal must block reuse, while still allowing a teacher to explicitly
        // remove emotion use and start a new, unapproved version.
        let emotion = null;
        if (sheet && body.action !== 'revise')
          try {
            emotion = await currentEmotion(store, sheet);
          } catch (error) {
            if (
              body.action !== 'detail' ||
              !(error instanceof WorksheetError) ||
              !['LEARNING_CONSENT_REQUIRED', 'SHARING_CONSENT_REQUIRED'].includes(error.code)
            )
              throw error;
            const recovery = safeSheet(sheet);
            Object.assign(recovery, {
              support: { teacherNeeds: '', learningLevel: '', preferences: [], useEmotion: false },
              status: 'draft',
              criteria: [],
              evidence: [],
              pendingCriteria: [],
              heldSources: [],
              plan: null,
              draft: null,
              approval: null,
              deliveryId: null,
              assist: null,
              assistWork: null,
            });
            return { worksheet: recovery, consentRecoveryRequired: true };
          }
        if (body.action === 'detail') return { worksheet: safeSheet(sheet) };
        if (body.action === 'pptx') {
          checkAssistEvidence(sheet, store, emotion);
          const approved = assertApproval(sheet);
          if (!approved.slides) worksheetFail(409, 'PPTX_NOT_AVAILABLE');
          return { publicVersion: approved, pptx: true };
        }
        if (body.action === 'pdf') {
          if (!body.basic) {
            checkChanges(
              sheet,
              sheet.draft?.changes.filter(c => c.status === 'approved') ?? [],
              store,
              emotion,
            );
            checkAssistEvidence(sheet, store, emotion);
          }
          const approved = assertApproval(sheet);
          return {
            publicVersion: body.basic ? publicVersion(sheet, { basic: true }) : approved,
            pdf: true,
          };
        }
        const opPath = 'learningWorksheetOperations/' + body.requestId,
          previous = await store.get(opPath);
        const fingerprint = worksheetHash({ identity: identity.uid, body });
        if (previous) {
          if (previous.fingerprint !== fingerprint) worksheetFail(409, 'REQUEST_CONFLICT');
          if (body.action === 'consent' && store.currentLearningGrant) {
            const current = await store.get(consentPath(identity.uid, body.classId));
            if (!current || current.version !== previous.result.consent?.version)
              worksheetFail(409, 'REQUEST_CONFLICT');
            if (body.enabled)
              await currentEmotion(store, {
                studentId: identity.uid,
                classId: body.classId,
                learningConsentVersion: current.version,
                support: { useEmotion: true, emotionSourceId: body.sourceId },
              });
          }
          if (previous.result.worksheet) await currentEmotion(store, previous.result.worksheet);
          return structuredClone(previous.result);
        }
        if (sheet && sheet.revision !== body.revision) worksheetFail(409, 'WORKSHEET_CHANGED');
        let result;
        if (body.action === 'consent') {
          if (
            typeof body.enabled !== 'boolean' ||
            (body.enabled &&
              (!id(body.sourceId) ||
                !Array.isArray(body.preferences ?? []) ||
                (body.preferences ?? []).length > 5))
          )
            worksheetFail(400, 'INVALID_REQUEST');
          const path = consentPath(identity.uid, body.classId),
            old = await store.get(path);
          const value = {
            uid: identity.uid,
            classId: body.classId,
            enabled: body.enabled,
            sourceId: body.enabled ? body.sourceId : '',
            preferences: body.enabled ? (body.preferences ?? []).map(v => text(v, 80)) : [],
            version: (old?.version ?? 0) + 1,
            updatedAt: now(),
          };
          let binding = {};
          if (body.enabled) {
            const source = await store.get(
              'classes/' + body.classId + '/sharedRecords/' + body.sourceId,
            );
            if (
              !source ||
              source.authorUid !== identity.uid ||
              source.active === false ||
              (source.teacherEpoch ?? 0) !== (store.classEpoch ?? 0)
            )
              worksheetFail(409, 'SHARING_CONSENT_REQUIRED');
            if (store.currentLearningGrant)
              binding = {
                learningGrant: await store.currentLearningGrant(),
                teacherEpoch: store.classEpoch,
                sourceHash: emotionSourceHash(source),
              };
          }
          store.set(path, { ...value, ...binding });
          result = { consent: value };
        } else if (body.action === 'cohort-start') {
          if (!cohortPrepared) worksheetFail(400, 'INVALID_REQUEST');
          const { observation, ...prepared } = cohortPrepared;
          const run = {
            id: 'cohort-' + randomUUID(),
            classId: body.classId,
            ownerUid: identity.uid,
            duty: subjectOnly ? 'subject' : 'homeroom',
            revision: 1,
            ...prepared,
            decision: null,
            base: null,
            worksheets: [],
            createdAt: now(),
            updatedAt: now(),
          };
          store.set('learningCohorts/' + run.id, run);
          result = { cohort: cohortView(run), ...(observation ? { observation } : {}) };
        } else if (body.action === 'cohort-create') {
          const path = 'learningCohorts/' + body.runId,
            run = await store.get(path);
          if (!run || run.ownerUid !== identity.uid || run.classId !== body.classId)
            worksheetFail(404, 'COHORT_NOT_FOUND');
          if (run.revision !== body.revision) worksheetFail(409, 'COHORT_CHANGED');
          // Once worksheets exist, the groups stay as decided; a new run starts a new decision.
          if (run.worksheets?.length) worksheetFail(409, 'COHORT_LOCKED');
          const forbidden = store.forbiddenPersonalValues ?? [];
          let decision;
          try {
            decision =
              run.kind === 'class'
                ? validateClassDecision(body.decision, { forbidden })
                : validateGroupDecision(body.decision, run, { forbidden });
          } catch (error) {
            cohortFail(error);
          }
          let base;
          if (body.sourceWorksheetId !== undefined) {
            if (body.base !== undefined || !id(body.sourceWorksheetId))
              worksheetFail(400, 'INVALID_REQUEST');
            const source = await store.get(sheetPath(body.sourceWorksheetId));
            if (!source || source.ownerUid !== identity.uid || source.classId !== body.classId)
              worksheetFail(404, 'WORKSHEET_NOT_FOUND');
            validateFixed(source);
            base = structuredClone(source.base);
          } else {
            base = validateWorksheetBase(body.base);
            const asset = await store.get('learningWorksheetAssets/' + base.source.assetId);
            if (
              !asset ||
              asset.ownerUid !== identity.uid ||
              asset.classId !== body.classId ||
              asset.sha256 !== base.source.sha256 ||
              asset.status === 'unsupported'
            )
              worksheetFail(409, 'ORIGINAL_REVIEW_REQUIRED');
          }
          const sheets = cohortSheets(run, decision, base, store, identity);
          for (const sheet of sheets) store.set(sheetPath(sheet.id), sheet);
          // The AI proposal stays as it was; the teacher's decision and what changed are separate.
          run.decision = {
            ...decision,
            edits: decisionEdits(run.kind, decision, run.proposal),
            savedBy: identity.uid,
            savedAt: now(),
          };
          run.base = {
            title: base.title,
            subject: base.subject,
            unit: base.unit,
            itemCount: base.items.length,
            points: base.items.reduce((sum, item) => sum + item.points, 0),
            fixedHash: fixedHash(base),
            sourceWorksheetId: body.sourceWorksheetId ?? null,
          };
          run.worksheets = sheets.map(sheet => ({
            id: sheet.id,
            groupId: sheet.cohort.groupId,
            name: sheet.cohort.name,
            preset: sheet.cohort.preset,
            members: sheet.cohort.members?.length ?? null,
          }));
          run.revision++;
          run.updatedAt = now();
          store.set(path, run);
          result = { cohort: cohortView(run) };
        } else if (body.action === 'import') {
          if (!['text', 'pdf', 'docx'].includes(body.kind))
            worksheetFail(400, 'UNSUPPORTED_SOURCE');
          const name = text(body.name, 120);
          if (body.kind === 'text') text(body.text, MAX_BYTES);
          const bytes =
            body.kind === 'text'
              ? Buffer.from(body.text, 'utf8')
              : typeof body.bytesBase64 === 'string' &&
                  /^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
                    body.bytesBase64,
                  )
                ? Buffer.from(body.bytesBase64, 'base64')
                : null;
          if (!bytes?.length || bytes.length > MAX_BYTES) worksheetFail(413, 'SOURCE_TOO_LARGE');
          const extracted =
            body.kind === 'text'
              ? {
                  text: bytes.toString('utf8'),
                  issues: [],
                  complete: true,
                  status: 'review-required',
                }
              : deps.extractSource
                ? await deps.extractSource({
                    name,
                    mimeType:
                      body.kind === 'pdf'
                        ? 'application/pdf'
                        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    bytes,
                  })
                : {
                    text: '',
                    issues: ['EXTRACTION_UNAVAILABLE'],
                    complete: false,
                    status: 'unsupported',
                  };
          const assetId = 'asset-' + randomUUID(),
            asset = {
              id: assetId,
              classId: body.classId,
              ownerUid: identity.uid,
              kind: body.kind,
              name,
              sha256: digest(bytes),
              bytesBase64: bytes.toString('base64'),
              text: String(extracted.text ?? '').slice(0, 50000),
              issues: Array.isArray(extracted.issues)
                ? extracted.issues
                    .filter(v => typeof v === 'string' && /^[A-Z0-9_]{1,60}$/.test(v))
                    .slice(0, 20)
                : [],
              complete: extracted.complete === true,
              status: extracted.status === 'unsupported' ? 'unsupported' : 'review-required',
              createdAt: now(),
            };
          store.set('learningWorksheetAssets/' + assetId, asset);
          const { bytesBase64, ...metadata } = asset;
          result = { asset: metadata };
        } else if (body.action === 'create' || body.action === 'revise') {
          const base = validateWorksheetBase(body.base),
            support = supportInput(body.support),
            asset = await store.get('learningWorksheetAssets/' + base.source.assetId);
          // A group or class worksheet never carries one student's needs, preferences or emotions.
          if (
            sheet?.cohort &&
            (support.teacherNeeds ||
              support.learningLevel ||
              support.preferences.length ||
              support.useEmotion)
          )
            worksheetFail(400, 'COHORT_SUPPORT_NOT_ALLOWED');
          if (
            !asset ||
            asset.ownerUid !== identity.uid ||
            asset.classId !== body.classId ||
            asset.sha256 !== base.source.sha256 ||
            asset.status === 'unsupported'
          )
            worksheetFail(409, 'ORIGINAL_REVIEW_REQUIRED');
          if (
            body.action === 'revise' &&
            fixedHash(base) !== sheet.fixedHash &&
            base.source.sha256 === sheet.base.source.sha256
          )
            worksheetFail(409, 'ORIGINAL_VERSION_REQUIRED');
          if (body.action === 'create')
            sheet = {
              id: 'worksheet-' + randomUUID(),
              classId: body.classId,
              studentId,
              ownerUid: identity.uid,
              revision: 1,
              status: 'draft',
              base,
              fixedHash: fixedHash(base),
              support,
              criteria: [],
              evidence: [],
              plan: null,
              draft: null,
              approval: null,
              deliveryId: null,
              createdAt: now(),
              updatedAt: now(),
            };
          else {
            sheet = {
              ...sheet,
              base,
              fixedHash: fixedHash(base),
              support,
              criteria: [],
              evidence: [],
              plan: null,
              draft: null,
              // A new original or support version is reviewed from the start: the
              // teacher chooses the AI 도움 단계 again for this new version.
              assist: null,
              assistWork: null,
            };
            invalidate(sheet);
          }
          await currentEmotion(store, sheet, { bind: true });
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (body.action === 'search') {
          const observation = createApiObservation('rag', { now: deps.now ?? Date.now });
          const found = research ?? {
            criteria: [],
            evidence: [],
            pendingCriteria: [],
            heldSources: ['LEARNING_PROVIDER_NOT_CONFIGURED'],
          };
          const criteria = (found.criteria ?? [])
            .filter(c => c && id(c.id))
            .map(c => ({ ...c, status: 'draft' }));
          sheet.criteria = criteria;
          sheet.evidence = Array.isArray(found.evidence) ? found.evidence : [];
          sheet.pendingCriteria = found.pendingCriteria ?? [];
          sheet.heldSources = found.heldSources ?? [];
          sheet.plan = null;
          sheet.draft = null;
          if (isAssist(sheet)) sheet.assistWork = makeAssistWork(sheet, store, emotion);
          invalidate(sheet);
          observation.setRag({
            fileSearchCalls: 0,
            rawResultCount: sheet.evidence.length,
            returnedCards: criteria.length,
            approvalVerification: criteria.length ? 'not-checked' : 'no-evidence',
            cardsAvailable: criteria.length > 0,
            cache: 'not-applicable',
          });
          store.set(sheetPath(sheet.id), sheet);
          result = {
            worksheet: safeSheet(sheet),
            observation: found.observation ?? observation.finish(200),
            researchMode:
              found.mock === true
                ? 'synthetic-mock'
                : found.actualApiAttempts > 0 &&
                    ['openai-file-search', 'openai-teacher-criteria-search'].includes(
                      found.provider,
                    )
                  ? found.provider
                  : 'local-review-only',
          };
        } else if (body.action === 'criterion-review') {
          if (!['approved', 'rejected'].includes(body.decision))
            worksheetFail(400, 'INVALID_REQUEST');
          const criterion = sheet.criteria.find(c => c.id === body.criterionId);
          if (!criterion) worksheetFail(404, 'CRITERION_NOT_FOUND');
          if (
            body.decision === 'approved' &&
            !sheet.evidence.some(e =>
              usable(sheet, { ...criterion, status: 'approved' }, e, store, undefined, emotion),
            )
          )
            worksheetFail(409, 'EVIDENCE_NOT_VERIFIED');
          criterion.status = body.decision;
          criterion.reviewedBy = identity.uid;
          criterion.reviewedAt = now();
          sheet.plan = null;
          sheet.draft = null;
          if (isAssist(sheet)) sheet.assistWork = makeAssistWork(sheet, store, emotion);
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (['plan', 'generate', 'review'].includes(body.action) && isAssist(sheet)) {
          worksheetFail(409, 'ASSIST_FLOW_ACTIVE');
        } else if (body.action === 'plan') {
          if (!Array.isArray(body.changes) || body.changes.length > 30)
            worksheetFail(400, 'INVALID_REQUEST');
          const seen = new Set();
          const changes = body.changes.map(c => {
            keys(c, ['id', 'itemId', 'field', 'proposed', 'reason', 'method', 'evidenceIds']);
            if (
              !id(c.id) ||
              seen.has(c.id) ||
              !sheet.base.items.some(i => i.id === c.itemId) ||
              !sheet.base.editable.includes(c.field) ||
              !Array.isArray(c.evidenceIds) ||
              c.evidenceIds.length > 5
            )
              worksheetFail(400, 'INVALID_CHANGE');
            seen.add(c.id);
            const supported =
              c.evidenceIds.length > 0 &&
              c.evidenceIds.every(eid => {
                const e = sheet.evidence.find(v => v.id === eid),
                  criterion = sheet.criteria.find(v => v.id === e?.criterionId);
                return usable(sheet, criterion, e, store, c.field, emotion);
              });
            return {
              id: c.id,
              itemId: c.itemId,
              field: c.field,
              proposed: text(c.proposed, 4000),
              reason: text(c.reason, 2000),
              method: text(c.method, 300),
              evidenceIds: [...c.evidenceIds],
              status: supported ? 'ready' : 'held',
              code: supported
                ? null
                : c.evidenceIds.some(eid => {
                      const e = sheet.evidence.find(v => v.id === eid),
                        criterion = sheet.criteria.find(v => v.id === e?.criterionId);
                      return (
                        criterion?.documentKind === 'teacher-authored-criteria' &&
                        !learningCriterionApplies(criterion, sheet.support, emotion)
                      );
                    })
                  ? 'SUPPORT_REQUIREMENT_UNCONFIRMED'
                  : 'EVIDENCE_REQUIRED',
            };
          });
          if (
            new Set(changes.filter(c => c.status === 'ready').map(c => c.itemId + '|' + c.field))
              .size !== changes.filter(c => c.status === 'ready').length
          )
            worksheetFail(400, 'DUPLICATE_CHANGE');
          sheet.plan = { fixedHash: sheet.fixedHash, changes, createdAt: now() };
          sheet.draft = null;
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (body.action === 'generate') {
          validateFixed(sheet);
          if (!sheet.plan || sheet.plan.fixedHash !== sheet.fixedHash)
            worksheetFail(409, 'PLAN_REQUIRED');
          const ready = sheet.plan.changes.filter(c => c.status === 'ready');
          checkChanges(sheet, ready, store, emotion);
          if (
            ready.length &&
            (!deps.provider?.generate ||
              !(
                deps.mockProviderAllowed === true ||
                (deps.liveProviderAllowed === true && deps.provider.trustedLive === true)
              ))
          )
            worksheetFail(503, 'LEARNING_PROVIDER_NOT_CONFIGURED');
          if (!generation || generation.emotionHash !== worksheetHash(emotion))
            worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
          const generated = generation.value;
          if (
            !Array.isArray(generated.changes) ||
            generated.changes.length !== ready.length ||
            (generated.fixedHash && generated.fixedHash !== sheet.fixedHash) ||
            generated.items ||
            generated.fixed
          )
            worksheetFail(409, 'GENERATED_CONTENT_INVALID');
          const changes = ready.map(c => {
            const value = generated.changes.find(v => v.id === c.id);
            if (!value) worksheetFail(409, 'GENERATED_CONTENT_INVALID');
            const teacherCriteria = c.evidenceIds.every(
              eid =>
                sheet.evidence.find(e => e.id === eid)?.documentKind ===
                'teacher-authored-criteria',
            );
            keys(value, teacherCriteria ? ['id', 'text', 'reviewCode'] : ['id', 'text']);
            if (teacherCriteria && !Object.hasOwn(value, 'reviewCode'))
              worksheetFail(409, 'GENERATED_CONTENT_INVALID');
            if (teacherCriteria && value.reviewCode && value.reviewCode !== 'NONE') {
              if (!LEARNING_TEACHER_REVIEW_CODES.includes(value.reviewCode) || value.text !== null)
                worksheetFail(409, 'GENERATED_CONTENT_INVALID');
              return { ...c, text: '', status: 'held', code: value.reviewCode };
            }
            return { ...c, text: text(value.text, 4000), status: 'pending' };
          });
          sheet.draft = {
            changes,
            mock: ready.length > 0 && deps.mockProviderAllowed === true,
            mode: ready.length
              ? deps.mockProviderAllowed === true
                ? 'synthetic-mock'
                : 'openai'
              : 'original-only',
            createdAt: now(),
            checksRequired: [...checks],
          };
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = {
            worksheet: safeSheet(sheet),
            ...(generated.observation ? { observation: generated.observation } : {}),
          };
        } else if (body.action === 'review') {
          const change = sheet.draft?.changes.find(c => c.id === body.changeId);
          if (!change || !['approved', 'rejected', 'edit'].includes(body.decision))
            worksheetFail(400, 'INVALID_CHANGE');
          if (body.decision === 'approved' && (change.status === 'held' || !change.text?.trim()))
            worksheetFail(409, 'TEACHER_REVIEW_REQUIRED');
          if (body.decision === 'edit') {
            change.text = text(body.text, 4000);
            change.status = 'pending';
            change.code = null;
            change.origin = 'teacher-edited';
          } else change.status = body.decision;
          change.reviewedBy = identity.uid;
          change.reviewedAt = now();
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (body.action === 'assist-config') {
          let config;
          try {
            config = validateAssistConfig(body.assist, sheet.base, {
              audience: sheet.cohort?.kind ?? 'individual',
            });
          } catch (error) {
            assistFail(error);
          }
          // Students not placed by emotion keep the original as their basic worksheet.
          if (sheet.cohort?.groupId === 'basic' && config.mode !== 'original')
            worksheetFail(409, 'COHORT_BASIC_ORIGINAL');
          // The only free text that can reach a model is the level 6 direction.
          if (
            config.options.direction &&
            studentTextIssues('', config.options.direction, {
              forbidden: store.forbiddenPersonalValues ?? [],
            }).some(issue => ['PRIVATE_TEXT', 'PRIVATE_MENTION'].includes(issue.code))
          )
            worksheetFail(400, 'LEARNING_PRIVATE_INPUT');
          sheet.assist = { ...config, setBy: identity.uid, setAt: now() };
          sheet.assistWork = makeAssistWork(sheet, store, emotion);
          sheet.plan = null;
          sheet.draft = null;
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (body.action === 'assist-generate') {
          validateFixed(sheet);
          applyAssistGeneration(sheet, body, store, emotion, generation);
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = {
            worksheet: safeSheet(sheet),
            ...(generation?.value?.observation
              ? { observation: generation.value.observation }
              : {}),
          };
        } else if (body.action === 'assist-outline') {
          const work = assistWorkReady(sheet);
          if (!['confirm', 'reject'].includes(body.decision)) worksheetFail(400, 'INVALID_REQUEST');
          const op = work.operations.find(v => v.kind === 'redesign');
          if (!op || work.outlineStatus !== 'proposed' || !work.outline)
            worksheetFail(409, 'ASSIST_OUTLINE_REQUIRED');
          if (body.decision === 'confirm') {
            // The body is generated only after a complete per-item mapping is confirmed.
            if (!work.outline.complete)
              worksheetFail(409, 'MAPPING_INCOMPLETE', { issues: work.outline.issues });
            work.outlineStatus = 'confirmed';
            op.status = 'outline-confirmed';
          } else {
            work.outlineStatus = 'rejected';
            op.status = 'ready';
          }
          work.outlineReviewedAt = now();
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (body.action === 'assist-review') {
          const work = assistWorkReady(sheet);
          const op = work.operations.find(v => v.id === body.operationId);
          if (!op || !['apply', 'keep', 'edit', 'alternative'].includes(body.decision))
            worksheetFail(400, 'INVALID_CHANGE');
          if (work.stage !== 'drafted') worksheetFail(409, 'TEACHER_REVIEW_REQUIRED');
          const forbidden = store.forbiddenPersonalValues ?? [];
          const item =
            op.itemIds.length === 1 ? sheet.base.items.find(v => v.id === op.itemIds[0]) : null;
          if (body.partId !== undefined) {
            // Level 6: each original item inside the new structure can be applied,
            // kept as the original wording or edited by the teacher.
            const part = sheet.base.items.find(v => v.id === body.partId);
            if (op.kind !== 'redesign' || !op.result || !part || body.decision === 'alternative')
              worksheetFail(400, 'INVALID_CHANGE');
            const locked =
              sheet.assist.lockedTextItemIds.includes(part.id) ||
              !sheet.assist.targetItemIds.includes(part.id);
            if (body.decision === 'edit') {
              if (locked) worksheetFail(409, 'LOCKED_TEXT');
              const edited = text(body.text, 600);
              const issues = editIssues('tone', part.prompt, edited, { forbidden });
              if (issues.length)
                worksheetFail(409, 'ASSIST_EDIT_INVALID', {
                  itemId: part.id,
                  issues: issues.slice(0, 10),
                });
              op.result.parts[part.id] = {
                decision: 'edit',
                text: edited,
                origin: 'teacher-edited',
              };
            } else op.result.parts[part.id] = { decision: body.decision };
          } else if (body.decision === 'apply') {
            if (!op.result || !['pending', 'kept', 'approved'].includes(op.status))
              worksheetFail(409, 'TEACHER_REVIEW_REQUIRED');
            op.status = 'approved';
          } else if (body.decision === 'keep') {
            op.status = 'kept';
          } else if (body.decision === 'edit') {
            if (!['ending', 'tone'].includes(op.kind) || !item)
              worksheetFail(400, 'INVALID_CHANGE');
            if (op.planStatus === 'held')
              worksheetFail(
                409,
                op.planCode === 'LOCKED_TEXT' ? 'LOCKED_TEXT' : 'TEACHER_REVIEW_REQUIRED',
              );
            const edited = text(body.text, 1200);
            const issues = editIssues(op.kind, item.prompt, edited, { forbidden });
            if (issues.length)
              worksheetFail(409, 'ASSIST_EDIT_INVALID', {
                itemId: item.id,
                issues: issues.slice(0, 10),
              });
            op.result = { ...(op.result ?? {}), text: edited };
            op.origin = 'teacher-edited';
            op.status = 'approved';
            op.code = null;
            op.issues = undefined;
          } else {
            // The single explicit short alternative, practice worksheets only.
            if (
              op.kind !== 'ending' ||
              !op.result?.alternative ||
              effectivePurpose(sheet.assist) !== 'practice'
            )
              worksheetFail(409, 'ASSIST_ALTERNATIVE_UNAVAILABLE');
            op.result = { ...op.result, text: op.result.alternative, alternativeUsed: true };
            op.origin = 'rule';
            op.status = 'approved';
          }
          op.reviewedBy = identity.uid;
          op.reviewedAt = now();
          work.consistency = assistConsistency(sheet);
          invalidate(sheet);
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet) };
        } else if (body.action === 'approve' && isAssist(sheet)) {
          validateFixed(sheet);
          keys(body.checks, ASSIST_CHECKS);
          if (ASSIST_CHECKS.some(k => body.checks[k] !== true))
            worksheetFail(409, 'TEACHER_REVIEW_REQUIRED');
          const work = sheet.assistWork;
          if (!work || work.configHash !== assistHash(sheet.assist))
            worksheetFail(409, 'ASSIST_PLAN_REQUIRED');
          if (sheet.assist.mode === 'adapt') {
            if (!sheet.assist.purposeConfirmed) worksheetFail(409, 'ASSIST_PURPOSE_REQUIRED');
            if (
              work.stage !== 'drafted' ||
              work.operations.some(op => !['approved', 'kept', 'excluded'].includes(op.status))
            )
              worksheetFail(409, 'TEACHER_REVIEW_REQUIRED');
            checkAssistEvidence(sheet, store, emotion);
            const issues = composedIssues(composeAssistContent(sheet), sheet.base);
            if (issues.length) worksheetFail(409, 'ASSIST_CONSISTENCY_FAILED', { issues });
          }
          const points = totalPointsCheck(sheet.base, sheet.assist);
          if (!['match', 'teacher-confirmed'].includes(points.status))
            worksheetFail(409, 'TOTAL_POINTS_UNCONFIRMED', { points });
          const publicCopy = publicVersion(sheet);
          // The review record links the original, the criteria version, the setting,
          // every operation's basis and decision, and the exact public copy.
          const review = {
            originalHash: sheet.fixedHash,
            criteriaVersion: work.criteriaVersion,
            configHash: work.configHash,
            purpose: effectivePurpose(sheet.assist),
            operations: work.operations.map(op => ({
              id: op.id,
              kind: op.kind,
              itemIds: op.itemIds,
              basis: op.basis,
              origin: op.origin,
              status: op.status,
              code: op.code ?? null,
              checks: op.checks,
            })),
            publicHash: publicCopy.hash,
          };
          sheet.status = 'approved';
          sheet.approval = {
            revision: sheet.revision,
            hash: publicCopy.hash,
            fixedHash: sheet.fixedHash,
            configHash: work.configHash,
            checks: { ...body.checks },
            teacherUid: identity.uid,
            approvedAt: now(),
            review,
            reviewHash: worksheetHash(review),
          };
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet), publicVersion: publicCopy };
        } else if (body.action === 'approve') {
          validateFixed(sheet);
          keys(body.checks, checks);
          if (
            checks.some(k => body.checks[k] !== true) ||
            !sheet.draft ||
            sheet.draft.changes.some(c => !['approved', 'rejected'].includes(c.status))
          )
            worksheetFail(409, 'TEACHER_REVIEW_REQUIRED');
          for (const change of sheet.draft.changes.filter(c => c.status === 'approved'))
            if (
              !change.evidenceIds.every(eid => {
                const e = sheet.evidence.find(v => v.id === eid);
                return usable(
                  sheet,
                  sheet.criteria.find(c => c.id === e?.criterionId),
                  e,
                  store,
                  change.field,
                  emotion,
                );
              })
            )
              worksheetFail(409, 'EVIDENCE_NOT_VERIFIED');
          const publicCopy = publicVersion(sheet);
          sheet.status = 'approved';
          sheet.approval = {
            revision: sheet.revision,
            hash: publicCopy.hash,
            fixedHash: sheet.fixedHash,
            checks: { ...body.checks },
            teacherUid: identity.uid,
            approvedAt: now(),
          };
          store.set(sheetPath(sheet.id), sheet);
          result = { worksheet: safeSheet(sheet), publicVersion: publicCopy };
        } else if (body.action === 'publish') {
          checkAssistEvidence(sheet, store, emotion);
          checkChanges(
            sheet,
            sheet.draft?.changes.filter(c => c.status === 'approved') ?? [],
            store,
            emotion,
          );
          const publicCopy = assertApproval(sheet),
            deliveryId =
              'delivery-' +
              worksheetHash({ sheet: sheet.id, revision: sheet.revision }).slice(0, 40);
          if (sheet.cohort) {
            // Class: every active student of the class now. Group: the decided members who are
            // still active (and, for an emotion group, still hold the paper consent).
            const { uids, skipped, lapsed = [] } = await store.cohortRecipients(sheet);
            const late = await cohortLateStudents(sheet, lapsed, deliveryId, store);
            if (!uids.length && !late.length) worksheetFail(409, 'COHORT_NO_RECIPIENTS');
            if (uids.length > COHORT_MAX_RECIPIENTS) worksheetFail(409, 'COHORT_CLASS_TOO_LARGE');
            const basicVersion = publicVersion(sheet, { basic: true });
            // The original under a hashed id of the run: no group, sheet or run id reaches the
            // student copy (C34).
            const lateId = late.length ? cohortLateDeliveryId(sheet.cohort.runId) : null;
            const lateVersion = late.length
              ? publicVersion(
                  { ...sheet, id: lateId.replace(/^delivery-/, ''), revision: 1 },
                  { basic: true },
                )
              : null;
            for (const uid of late)
              store.set(deliveryPath(uid, lateId), {
                id: lateId,
                classId: sheet.classId,
                studentUid: uid,
                active: true,
                publicVersion: lateVersion,
                basicVersion: lateVersion,
                publishedAt: now(),
              });
            let created = 0;
            for (const uid of uids) {
              const target = deliveryPath(uid, deliveryId),
                found = await store.get(target);
              if (found && found.publicVersion.hash !== publicCopy.hash)
                worksheetFail(409, 'DELIVERY_CONFLICT');
              if (!found) {
                store.set(target, {
                  id: deliveryId,
                  classId: sheet.classId,
                  studentUid: uid,
                  active: true,
                  publicVersion: publicCopy,
                  basicVersion,
                  publishedAt: now(),
                });
                created++;
              }
            }
            sheet.deliveryId = deliveryId;
            sheet.delivered = { count: uids.length, at: now() };
            store.set(sheetPath(sheet.id), sheet);
            const served = lapsed.filter(uid => late.includes(uid)).length;
            result = {
              worksheet: safeSheet(sheet),
              deliveryId,
              duplicate: created === 0 && !late.length,
              delivered: {
                count: uids.length,
                created,
                skipped: Math.max(0, skipped - served),
                ...(late.length ? { original: late.length } : {}),
              },
            };
          } else {
            const path = deliveryPath(sheet.studentId, deliveryId),
              existing = await store.get(path);
            if (existing && existing.publicVersion.hash !== publicCopy.hash)
              worksheetFail(409, 'DELIVERY_CONFLICT');
            if (!existing)
              store.set(path, {
                id: deliveryId,
                classId: sheet.classId,
                studentUid: sheet.studentId,
                active: true,
                publicVersion: publicCopy,
                basicVersion: publicVersion(sheet, { basic: true }),
                publishedAt: now(),
              });
            sheet.deliveryId = deliveryId;
            store.set(sheetPath(sheet.id), sheet);
            result = { worksheet: safeSheet(sheet), deliveryId, duplicate: !!existing };
          }
        }
        if (!result) worksheetFail(400, 'INVALID_REQUEST');
        if (reservation) {
          const lock = await store.get(reservation.path);
          if (lock?.requestId !== body.requestId || lock?.fingerprint !== reservation.fingerprint)
            worksheetFail(409, 'LEARNING_REQUEST_UNCERTAIN');
          store.set(reservation.path, { ...reservation, status: 'completed' });
        }
        store.set(opPath, {
          fingerprint,
          actorUid: identity.uid,
          classId: body.classId,
          result,
          createdAt: now(),
        });
        return result;
      },
    );
    // Names for the group editor are added after the transaction and never stored.
    const roster = ['cohort-start', 'cohort-detail'].includes(body.action)
      ? await cohortRoster(body.classId, outcome?.cohort)
      : undefined;
    return roster ? { ...outcome, roster } : outcome;
  }
  return { execute };
}
const response = (status, value) =>
  new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
export function createLearningWorksheetHandler(deps) {
  const service = createLearningWorksheetService(deps);
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        worksheetFail(403, 'ACCESS_DENIED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) worksheetFail(401, 'AUTH_REQUIRED');
      const identity = await deps.authorize(token);
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        worksheetFail(400, 'INVALID_REQUEST');
      const reader = request.body?.getReader();
      if (!reader) worksheetFail(400, 'INVALID_REQUEST');
      let size = 0;
      const values = [];
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 600000) {
          await reader.cancel();
          worksheetFail(413, 'REQUEST_TOO_LARGE');
        }
        values.push(next.value);
      }
      let body;
      try {
        body = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(values)));
      } catch {
        worksheetFail(400, 'INVALID_REQUEST');
      }
      const result = await service.execute(body, identity, { signal: request.signal });
      await deps.authorize(token);
      if (result.pdf) {
        if (!deps.renderPdf) worksheetFail(503, 'PDF_UNAVAILABLE');
        const pdf = await deps.renderPdf(result.publicVersion);
        if (!pdf?.bytes?.length || pdf.contentHash !== result.publicVersion.hash)
          worksheetFail(503, 'PDF_FAILED');
        // Recheck the same scope and exact approved/delivered version after rendering.
        const checked = await service.execute(body, await deps.authorize(token));
        if (checked.publicVersion.hash !== result.publicVersion.hash)
          worksheetFail(409, 'WORKSHEET_CHANGED');
        const filename = String(pdf.filename || 'worksheet.pdf')
          .replace(/[\r\n"\\/]/g, '')
          .slice(0, 160);
        return new Response(pdf.bytes, {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition':
              "attachment; filename=worksheet.pdf; filename*=UTF-8''" +
              encodeURIComponent(filename),
            'Cache-Control': 'no-store, private',
            'X-Content-Type-Options': 'nosniff',
            'X-Worksheet-Version': String(result.publicVersion.version),
            'X-Worksheet-Hash': result.publicVersion.hash,
          },
        });
      }
      if (result.pptx) {
        // PPTX output is a separate module loaded only when a teacher asks for it.
        const render =
          deps.renderPptx ??
          (async value => (await import('./worksheet-pptx.mjs')).renderWorksheetPptx(value));
        const pptx = await render(result.publicVersion);
        if (!pptx?.bytes?.length || pptx.contentHash !== result.publicVersion.hash)
          worksheetFail(503, 'PPTX_FAILED');
        const checked = await service.execute(body, await deps.authorize(token));
        if (checked.publicVersion.hash !== result.publicVersion.hash)
          worksheetFail(409, 'WORKSHEET_CHANGED');
        const filename = String(pptx.filename || 'worksheet.pptx')
          .replace(/[\r\n"\\/]/g, '')
          .slice(0, 160);
        return new Response(pptx.bytes, {
          headers: {
            'Content-Type':
              'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'Content-Disposition':
              "attachment; filename=worksheet.pptx; filename*=UTF-8''" +
              encodeURIComponent(filename),
            'Cache-Control': 'no-store, private',
            'X-Content-Type-Options': 'nosniff',
            'X-Worksheet-Version': String(result.publicVersion.version),
            'X-Worksheet-Hash': result.publicVersion.hash,
          },
        });
      }
      return response(200, result);
    } catch (error) {
      if (error instanceof WorksheetError)
        return response(error.status, {
          code: error.code,
          ...(error.detail ? { detail: error.detail } : {}),
          ...(error.observation ? { observation: error.observation } : {}),
        });
      if ([401, 403].includes(error?.status)) {
        const allowed = new Set([
          'AUTH_REQUIRED',
          'ACCESS_DENIED',
          'FORBIDDEN',
          'STUDENT_REQUIRED',
          'TEACHER_REQUIRED',
        ]);
        return response(error.status, {
          code: allowed.has(error.code)
            ? error.code
            : error.status === 401
              ? 'AUTH_REQUIRED'
              : 'ACCESS_DENIED',
        });
      }
      return response(503, { code: 'LEARNING_UNAVAILABLE' });
    }
  };
}
