// 추가 기능 3 — 우수 작성자·우수 학급 선정 server (docs/EXCELLENCE_SELECTION_20261220.md).
// Every teacher request checks, in this order: same-origin JSON shape (server/staff-http.mjs) →
// fresh token and latest Auth teacher role → temporary administrator duty inside its period →
// active class and active enrollment. Administrators may only read the saved selections.
// Each request touches at most one class, so a school of 700+ students stays far inside the
// function time limit; the browser asks class by class and merges (src/excellence-rules.js).
// - overview: the active classes of the school (no student data).
// - overview-class: numbers for one class (no AI, cost 0). Emotions are never scored or ranked.
// - recommend: one AI request over pseudonymous, scrubbed text of a few students of one class
//   whose paper consent has AI 평가 활용 for this school year. Strict JSON; names stay here.
// - selections / select: the human selection, stored server-side per semester.
// Records, 마음 돌아보기 and homeroom comments of one student open through the staff-access server
// (temp-admin-student), which checks the period, the class and the enrollment and logs the read.
// Decision D5: during the period every active student is in scope (TEMP_ADMIN_SEES_ALL_STUDENTS).
// Every read of student data writes a staffAccessLogs entry (no content) before the answer.
import { classFail } from './class-management-core.mjs';
import { createStaffHandler, shape, validId } from './staff-http.mjs';
import { decodeRecordContent } from '../src/domain.js';
import { tempAdminActive, TEMP_ADMIN_SEES_ALL_STUDENTS } from '../src/school-roster.js';
import {
  AI_LIMITS,
  SELECTION_LIMITS,
  aiAllowed,
  aiBatchSize,
  mapLimit,
  normalizeCriteria,
  normalizeNote,
  pseudonymize,
  recordFeatures,
  reviewAllowed,
  selectionId,
  semesterOf,
  semesterRange,
  studentStats,
  studentTexts,
  validateAiResult,
} from '../src/excellence-rules.js';

export { mapLimit };
const ACTIONS = {
  'overview': ['action'],
  'overview-class': ['action', 'classId'],
  'recommend': ['action', 'criteria', 'classId', 'uids'],
  'selections': ['action'],
  'select': ['action', 'kind', 'classId', 'uid', 'selected', 'note'],
};
const invalid = () => classFail(400, 'INVALID_REQUEST');
export function excellenceInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
  if (!Object.hasOwn(ACTIONS, body.action)) invalid();
  shape(body, ACTIONS[body.action]);
  if (body.action === 'overview-class' && !validId(body.classId)) invalid();
  if (body.action === 'recommend') {
    if (!Array.isArray(body.criteria) || body.criteria.length > AI_LIMITS.criteria) invalid();
    if (!validId(body.classId) || !Array.isArray(body.uids)) invalid();
    if (!body.uids.length || body.uids.length > AI_LIMITS.batchMax) invalid();
    if (!body.uids.every(validId) || new Set(body.uids).size !== body.uids.length) invalid();
  }
  if (body.action === 'select') {
    if (!['student', 'class'].includes(body.kind) || !validId(body.classId)) invalid();
    if (typeof body.selected !== 'boolean') invalid();
    if (body.kind === 'student' ? !validId(body.uid) : body.uid !== undefined) invalid();
    if (normalizeNote(body.note) === null) invalid();
  }
  return body;
}

export const DATE_ONLY = Object.freeze(['date']);
export const FEATURE_FIELDS = Object.freeze([
  'date',
  'title',
  'body',
  'color',
  'colorName',
  'emotions',
  'mindSummary',
]);
export const TEXT_FIELDS = Object.freeze(['date', 'title', 'body', 'mindSummary']);
// A semester has at most 184 days; saved records beyond this per student are not counted.
export const RECORD_LIMIT = 400;

async function tempPeriod(deps, actor) {
  const assignment = await deps.assignment(actor.identity.uid);
  if (!assignment?.tempAdmin) classFail(403, 'NOT_TEMP_ADMIN');
  if (!tempAdminActive(assignment.tempAdmin, deps.now())) classFail(403, 'PERIOD_CLOSED');
  return assignment.tempAdmin;
}
const roomView = ({ id, name, grade, section }) => ({ id, name, grade, section });
async function activeClass(deps, classId) {
  const room = (await deps.classes()).find(item => item.id === classId);
  if (!room || room.status !== 'active') classFail(404, 'CLASS_NOT_FOUND');
  return room;
}
const log = (deps, actor, action, classId, count) =>
  deps.log({
    actorUid: actor.identity.uid,
    duty: 'temp-admin',
    action,
    classId,
    targetUid: null,
    count,
  });

// The school's active classes, in a fixed order the browser keeps while merging.
async function overview(deps, period) {
  const semester = semesterOf(deps.now());
  const classes = (await deps.classes()).filter(room => room.status === 'active').map(roomView);
  return {
    period,
    semester,
    range: semesterRange(semester),
    seesAll: TEMP_ADMIN_SEES_ALL_STUDENTS,
    ai: deps.ai ? deps.ai.kind : null,
    classes,
  };
}

// Numbers for one class: which features each active student used, never what was written.
async function overviewClass(deps, actor, classId) {
  await activeClass(deps, classId);
  const range = semesterRange(semesterOf(deps.now()));
  const students = await deps.classStudents(classId);
  const consents = await deps.paperConsents(students.map(row => row.uid));
  const now = deps.now();
  const named = reviewAllowed();
  const stats = await mapLimit(students, 16, async row => {
    if (!named) return studentStats(await deps.records(row.uid, range, DATE_ONLY, RECORD_LIMIT));
    const [records, reflections] = await Promise.all([
      deps.records(row.uid, range, FEATURE_FIELDS, RECORD_LIMIT),
      deps.reflectionCount(row.uid, range),
    ]);
    // Only which feature was used leaves this line; the decoded content is dropped here.
    return studentStats(
      records.map(record => ({
        date: record.date,
        features: recordFeatures(decodeRecordContent(record)),
      })),
      reflections,
    );
  });
  await log(deps, actor, 'excellence-overview', classId, students.length);
  return {
    classId,
    rows: students.map((row, index) => {
      const ai = aiAllowed(consents.get(row.uid), now);
      return named
        ? {
            uid: row.uid,
            name: row.name,
            label: row.label || '',
            named: true,
            ai,
            stats: stats[index],
          }
        : { named: false, ai, stats: stats[index] };
    }),
  };
}

// The same scope as staff-access temp-admin-student: an active class and an active student in it.
async function scopedStudent(deps, classId, uid) {
  const room = await activeClass(deps, classId);
  const student = (await deps.classStudents(classId)).find(row => row.uid === uid);
  if (!student) classFail(404, 'STUDENT_NOT_FOUND');
  if (!reviewAllowed()) classFail(403, 'CONSENT_REQUIRED');
  return { room, student };
}

// One model call for a few students of one class. Students who left the class or have no AI 평가
// 활용 consent this school year are skipped and never sent; the browser plans the run.
async function recommend(deps, actor, body) {
  if (!deps.ai) classFail(503, 'EXCELLENCE_AI_UNAVAILABLE');
  const { criteria, error } = normalizeCriteria(body.criteria);
  if (error) classFail(400, error);
  // A short answer finishes in time: fewer students per request when there are more criteria.
  if (body.uids.length > aiBatchSize(criteria.length)) invalid();
  await activeClass(deps, body.classId);
  const roster = await deps.classStudents(body.classId);
  const members = new Set(roster.map(row => row.uid));
  const listed = body.uids.filter(uid => members.has(uid));
  const consents = await deps.paperConsents(listed);
  const now = deps.now();
  const scope = listed.filter(uid => aiAllowed(consents.get(uid), now));
  const answer = { fits: [], skipped: body.uids.length - scope.length, noText: 0, failed: 0 };
  const result = extra => ({ ...answer, ...extra, provider: deps.ai.kind, usage: null });
  if (!scope.length) return result();
  // Every name the server knows is scrubbed from the texts and from the model's reasons.
  const names = [...new Set([...(await deps.schoolNames()), ...roster.map(row => row.name)])];
  const range = semesterRange(semesterOf(now));
  const withTexts = await mapLimit(scope, 5, async uid => {
    const [records, reflections] = await Promise.all([
      deps.records(uid, range, TEXT_FIELDS, AI_LIMITS.recordsPerStudent),
      deps.reflectionTexts(uid, range, AI_LIMITS.reflectionsPerStudent),
    ]);
    return {
      uid,
      texts: studentTexts({ records: records.map(decodeRecordContent), reflections }, names),
    };
  });
  const readable = withTexts.filter(row => row.texts.length);
  answer.noText = scope.length - readable.length;
  if (!readable.length) return result();
  const { items, map } = pseudonymize(readable, deps.randomInt);
  if (deps.ai.kind === 'live') await deps.reserveCall();
  // Logged before any text is sent: who, when, which class and how many students, never the text.
  await log(deps, actor, 'excellence-recommend', body.classId, items.length);
  let reply;
  try {
    reply = await deps.ai.recommend({ criteria, items });
  } catch {
    // Upstream messages never leave the server; the browser stops and offers to continue.
    classFail(502, 'AI_UNAVAILABLE');
  }
  const valid = validateAiResult(reply.output, { items, criteria, names });
  answer.fits = items
    .filter(item => valid?.get(item.id))
    .map(item => ({ uid: map.get(item.id), fits: valid.get(item.id) }));
  answer.failed = items.length - answer.fits.length;
  const usage = {};
  for (const key of ['inputTokens', 'cachedTokens', 'outputTokens']) {
    const value = reply.usage?.[key];
    usage[key] = Number.isSafeInteger(value) ? value : null;
  }
  return { ...result(), usage: deps.ai.kind === 'live' ? usage : null };
}

async function selections(deps) {
  const semester = semesterOf(deps.now());
  const [items, classes] = await Promise.all([deps.selections(semester.key), deps.classes()]);
  const rooms = new Map(classes.map(room => [room.id, room]));
  const label = await deps.rosterNames(
    items.flatMap(item => [item.uid, item.selectedBy]).filter(Boolean),
  );
  return {
    semester,
    items: items
      .map(item => ({
        id: item.id,
        kind: item.kind,
        classId: item.classId,
        className: rooms.get(item.classId)?.name || '운영이 끝난 학급',
        uid: item.uid || '',
        name: item.uid ? label(item.uid) : '',
        note: item.note || '',
        selectedByName: label(item.selectedBy),
        selectedAt: item.selectedAt ?? null,
      }))
      .sort(
        (a, b) =>
          (a.kind === b.kind ? 0 : a.kind === 'class' ? -1 : 1) ||
          a.className.localeCompare(b.className, 'ko') ||
          a.name.localeCompare(b.name, 'ko'),
      ),
  };
}

async function select(deps, actor, body) {
  const semester = semesterOf(deps.now());
  if (body.kind === 'student') await scopedStudent(deps, body.classId, body.uid);
  else await activeClass(deps, body.classId);
  await deps.saveSelection(semester.key, {
    id: selectionId(body.kind, body.classId, body.uid),
    kind: body.kind,
    classId: body.classId,
    uid: body.kind === 'student' ? body.uid : null,
    note: normalizeNote(body.note),
    selected: body.selected,
    actorUid: actor.identity.uid,
    limits: SELECTION_LIMITS,
  });
  return selections(deps);
}

export async function handleExcellence(deps, actor, body) {
  if (actor.role === 'admin') {
    // The administrator sees the saved result, read-only.
    if (body.action !== 'selections') classFail(403, 'NOT_TEMP_ADMIN');
    return selections(deps);
  }
  const period = await tempPeriod(deps, actor);
  if (body.action === 'overview') return overview(deps, period);
  if (body.action === 'overview-class') return overviewClass(deps, actor, body.classId);
  if (body.action === 'recommend') return recommend(deps, actor, body);
  if (body.action === 'selections') return { period, ...(await selections(deps)) };
  return { period, ...(await select(deps, actor, body)) };
}

export function createExcellenceHandler(deps) {
  return createStaffHandler({
    authorize: token => deps.authorize(token),
    input: excellenceInput,
    run: (actor, body) => handleExcellence(deps, actor, body),
    unavailable: 'EXCELLENCE_UNAVAILABLE',
    // Ten criteria of 80 Korean characters and ten IDs fit with room to spare.
    limit: 8192,
  });
}
