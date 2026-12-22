import {
  learningCriterionApplies,
  LEARNING_TEACHER_REVIEW_CODES,
} from './learning-criteria-documents.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { createApiObservation } from './api-observation.mjs';
import { reserveLearningAi } from './learning-ai-policy.mjs';

export class WorksheetError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export function worksheetFail(status, code) {
  throw new WorksheetError(status, code);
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
function publicVersion(sheet, { basic = false } = {}) {
  validateFixed(sheet);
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
    sheet.approval?.fixedHash !== sheet.fixedHash
  )
    worksheetFail(409, 'APPROVAL_REQUIRED');
  return publicCopy;
}
function safeSheet(sheet) {
  return structuredClone(sheet);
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
  };
  if (!Object.hasOwn(extra, body?.action)) worksheetFail(400, 'INVALID_REQUEST');
  keys(body, [...common, ...extra[body.action]]);
  if (body.basic !== undefined && typeof body.basic !== 'boolean')
    worksheetFail(400, 'INVALID_REQUEST');
  if (!id(body.classId)) worksheetFail(400, 'INVALID_REQUEST');
  const studentActions = ['consent', 'student-list', 'student-detail', 'student-pdf'];
  if (
    !['list', 'create', 'import', ...studentActions].includes(body.action) &&
    !id(body.worksheetId)
  )
    worksheetFail(400, 'INVALID_REQUEST');
  if (['student-detail', 'student-pdf'].includes(body.action) && !id(body.deliveryId))
    worksheetFail(400, 'INVALID_REQUEST');
  if (
    !['list', 'detail', 'pdf', 'student-list', 'student-detail', 'student-pdf'].includes(
      body.action,
    ) &&
    !requestId(body.requestId)
  )
    worksheetFail(400, 'INVALID_REQUEST');
  if (
    !['list', 'detail', 'pdf', 'create', 'import', ...studentActions].includes(body.action) &&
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
  async function execute(input, identity, { signal } = {}) {
    const body = requestInput(input),
      studentAction = body.action.startsWith('student-') || body.action === 'consent';
    if (studentAction ? identity.role !== 'student' : identity.role !== 'teacher')
      worksheetFail(403, studentAction ? 'STUDENT_REQUIRED' : 'TEACHER_REQUIRED');
    const pre = body.worksheetId ? await deps.read(sheetPath(body.worksheetId)) : null;
    if (body.worksheetId && (!pre || pre.classId !== body.classId))
      worksheetFail(404, 'WORKSHEET_NOT_FOUND');
    const studentId = studentAction
      ? identity.uid
      : body.action === 'create'
        ? body.studentId
        : pre?.studentId;
    if ((body.action === 'create' || studentId !== undefined) && !id(studentId))
      worksheetFail(400, 'INVALID_REQUEST');
    let generation = null,
      research = null,
      reservation = null;
    if (['search', 'generate'].includes(body.action)) {
      const prepared = await deps.run(
        { identity, classId: body.classId, studentId },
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
    return deps.run({ identity, classId: body.classId, studentId }, async store => {
      if (body.action === 'list')
        return {
          worksheets: (await store.list('learningWorksheets'))
            .filter(s => s.classId === body.classId && s.ownerUid === identity.uid)
            .map(s => ({
              id: s.id,
              title: s.base.title,
              studentId: s.studentId,
              revision: s.revision,
              status: s.status,
              deliveryId: s.deliveryId ?? null,
            })),
        };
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
          });
          return { worksheet: recovery, consentRecoveryRequired: true };
        }
      if (body.action === 'detail') return { worksheet: safeSheet(sheet) };
      if (body.action === 'pdf') {
        if (!body.basic)
          checkChanges(
            sheet,
            sheet.draft?.changes.filter(c => c.status === 'approved') ?? [],
            store,
            emotion,
          );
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
      } else if (body.action === 'import') {
        if (!['text', 'pdf', 'docx'].includes(body.kind)) worksheetFail(400, 'UNSUPPORTED_SOURCE');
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
                  ['openai-file-search', 'openai-teacher-criteria-search'].includes(found.provider)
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
        invalidate(sheet);
        store.set(sheetPath(sheet.id), sheet);
        result = { worksheet: safeSheet(sheet) };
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
              sheet.evidence.find(e => e.id === eid)?.documentKind === 'teacher-authored-criteria',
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
        checkChanges(
          sheet,
          sheet.draft?.changes.filter(c => c.status === 'approved') ?? [],
          store,
          emotion,
        );
        const publicCopy = assertApproval(sheet),
          deliveryId =
            'delivery-' + worksheetHash({ sheet: sheet.id, revision: sheet.revision }).slice(0, 40),
          path = deliveryPath(sheet.studentId, deliveryId),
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
    });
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
      return response(200, result);
    } catch (error) {
      if (error instanceof WorksheetError)
        return response(error.status, {
          code: error.code,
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
