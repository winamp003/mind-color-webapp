// Staff access (D1, D3): the only path by which a teacher duty reads student data.
// homeroom   → every record and "마음 돌아보기" note (private included) of active students in the
//              homeroom class whose paper consent has 담임 열람 (homeroomRead).
// subject    → student-chosen emotions only (no colour, no text), for classes the teacher teaches,
//              of students whose paper consent has 교과담임 감정 열람 (subjectEmotion).
// temp admin → during the appointed period only, records and notes of every active student of
//              every active class, without a paper consent item (decision D5, 2026-12-20;
//              TEMP_ADMIN_SEES_ALL_STUDENTS in src/school-roster.js).
// Every duty reads this school year only, and a class duty (homeroom, subject) reads nothing from
// before the student joined the class (readWindow in src/school-roster.js; the month asked for is
// clamped to it, and a month outside it is refused).
// Every answer is preceded by an access log entry (who, when, class, student, how many). Record
// content is never logged. Firestore Rules keep privateRecords owner-only; this server uses the
// Admin SDK after a fresh token, the latest Auth role, the assignment and the registry.
import { classFail } from './class-management-core.mjs';
import { decodeRecordContent } from '../src/domain.js';
import { createStaffHandler, shape, validId } from './staff-http.mjs';
import {
  HOMEROOM_ACTIONS,
  handleHomeroomAction,
  homeroomInput,
  visibleComments,
} from './homeroom-comments-core.mjs';
import {
  clampRange,
  monthRange,
  noteInWindow,
  paperConsentActive,
  readWindow,
  recentRange,
  recordInWindow,
  tempAdminActive,
  TEMP_ADMIN_SEES_ALL_STUDENTS,
  windowMonths,
} from '../src/school-roster.js';
// The temporary administrator's read needs no paper consent item (decision D5).
const TEMP_ADMIN_ITEM = null;

const ACTIONS = {
  'mine': ['action'],
  'homeroom-class': ['action', 'classId'],
  'homeroom-student': ['action', 'classId', 'uid', 'month'],
  'subject-mood': ['action', 'classId', 'days'],
  'temp-admin-classes': ['action'],
  'temp-admin-class': ['action', 'classId'],
  'temp-admin-student': ['action', 'classId', 'uid', 'month'],
  // 우리 반 한눈에, homeroom comments and hiding (server/homeroom-comments-core.mjs).
  ...HOMEROOM_ACTIONS,
};
const invalid = () => classFail(400, 'INVALID_REQUEST');
export function staffAccessInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
  if (!Object.hasOwn(ACTIONS, body.action)) invalid();
  shape(body, ACTIONS[body.action]);
  for (const key of ['classId', 'uid'])
    if (ACTIONS[body.action].includes(key) && !validId(body[key])) invalid();
  if (ACTIONS[body.action].includes('month') && !monthRange(body.month)) invalid();
  if (body.action === 'subject-mood' && ![7, 30].includes(body.days)) invalid();
  if (Object.hasOwn(HOMEROOM_ACTIONS, body.action)) homeroomInput(body);
  return body;
}
export const teacherMembershipActive = ({ classroom, member, mirror }, classId) =>
  Boolean(
    classroom &&
    (classroom.status ?? 'active') === 'active' &&
    member?.role === 'teacher' &&
    member.status === 'active' &&
    mirror?.role === 'teacher' &&
    mirror.status === 'active' &&
    (mirror.classId === undefined || mirror.classId === classId),
  );
export const subjectTeaches = (assignment, classId) =>
  Boolean(assignment?.subjects?.some(item => item.classIds?.includes(classId)));
// Counts student-chosen emotion words. Nothing is scored, ranked or inferred.
export function emotionDistribution(rows) {
  const counts = new Map();
  for (const { uid, records } of rows)
    for (const record of records)
      for (const emotion of record.emotions || []) {
        const entry = counts.get(emotion) || { emotion, count: 0, students: new Set() };
        entry.count++;
        entry.students.add(uid);
        counts.set(emotion, entry);
      }
  return [...counts.values()]
    .map(entry => ({ emotion: entry.emotion, count: entry.count, students: entry.students.size }))
    .sort((a, b) => b.count - a.count || a.emotion.localeCompare(b.emotion, 'ko'));
}
// Stored records keep placeholders for omitted fields (src/domain.js). Decode first, so an omitted
// emotion is never counted and an omitted title, text or colour is never shown.
const recordView = (stored, full) => {
  const record = decodeRecordContent(stored);
  return full
    ? {
        id: record.id,
        date: record.date,
        title: record.title,
        body: record.body,
        color: record.color,
        colorName: record.colorName,
        emotions: record.emotions || [],
        ...(record.mindSummary ? { mindSummary: record.mindSummary } : {}),
        updatedAt: record.updatedAt ?? null,
      }
    : // 교과담임 감정 열람: the date and the student-chosen emotion words only, no colour or text.
      { date: record.date, emotions: record.emotions || [] };
};
const studentView = ({ uid, name, number, label }) => ({ uid, name, number, label });

async function homeroomRoom(deps, actor, classId) {
  const context = await deps.teacherClass(actor.identity.uid, classId);
  if (!teacherMembershipActive(context, classId)) classFail(403, 'NOT_HOMEROOM');
  return context.classroom;
}
async function subjectRoom(deps, actor, classId) {
  const [assignment, classes] = await Promise.all([
    deps.assignment(actor.identity.uid),
    deps.classes(),
  ]);
  const room = classes.find(item => item.id === classId);
  if (!subjectTeaches(assignment, classId) || !room || room.status !== 'active')
    classFail(403, 'NOT_SUBJECT_TEACHER');
  return room;
}
async function tempPeriod(deps, actor) {
  const assignment = await deps.assignment(actor.identity.uid);
  if (!assignment?.tempAdmin) classFail(403, 'NOT_TEMP_ADMIN');
  if (!tempAdminActive(assignment.tempAdmin, deps.now())) classFail(403, 'PERIOD_CLOSED');
  return assignment.tempAdmin;
}
// Each row carries its read window: this school year, and for a class duty only from the day the
// student joined the class. The scope and memberSince never reach a teacher (studentView).
async function consentedStudents(deps, classId, item) {
  const students = await deps.classStudents(classId);
  const now = deps.now();
  // No item (temporary administrator): the period and the active enrollment decide alone, and the
  // window is the school year (the administrator is not a member of the class).
  if (item === TEMP_ADMIN_ITEM)
    return students.map(row => ({
      ...row,
      consent: TEMP_ADMIN_SEES_ALL_STUDENTS,
      scope: readWindow({ ms: now }),
    }));
  const consents = await deps.paperConsents(students.map(row => row.uid));
  return students.map(row => ({
    ...row,
    consent: paperConsentActive(consents.get(row.uid), item, now),
    scope: readWindow({ memberSince: row.memberSince ?? null, ms: now }),
  }));
}
async function classOverview(deps, actor, classroom, item, duty, action) {
  const students = await consentedStudents(deps, classroom.id, item);
  const allowed = students.filter(row => row.consent);
  const range = recentRange(30, deps.now());
  const counts = await deps.recordCounts(
    allowed.map(row => row.uid),
    range,
    new Map(allowed.map(row => [row.uid, clampRange(range, row.scope)])),
  );
  await deps.log({
    actorUid: actor.identity.uid,
    duty,
    action,
    classId: classroom.id,
    targetUid: null,
    count: allowed.length,
  });
  return {
    classroom,
    students: students.map(row => ({
      ...studentView(row),
      consent: row.consent,
      recentCount: row.consent ? (counts.get(row.uid) ?? 0) : null,
    })),
  };
}
async function studentRecords(deps, actor, { classId, uid, month }, item, duty, action) {
  const students = await consentedStudents(deps, classId, item);
  const student = students.find(row => row.uid === uid);
  if (!student) classFail(404, 'STUDENT_NOT_FOUND');
  if (!student.consent) classFail(403, 'CONSENT_REQUIRED');
  const scope = student.scope;
  const range = clampRange(monthRange(month), scope);
  if (!range) classFail(403, 'MONTH_OUT_OF_RANGE');
  const [stored, notes, comments] = await Promise.all([
    deps.records(uid, range, { full: true, limit: 100 }),
    // Stage 7 "마음 돌아보기" notes of this month (the month note and the weeks touching it).
    deps.reflections(uid, month),
    // Homeroom comments written in this class (read-only for the temporary administrator).
    deps.comments(uid, classId),
  ]);
  // Checked again here, so a record outside the asked range or the window never goes out.
  const records = stored.filter(record => recordInWindow(record, { ...scope, ...range }));
  const reflections = notes.filter(note => noteInWindow(note, scope));
  const commentsOf = id =>
    visibleComments(
      comments.filter(item => item.recordId === id),
      classId,
      actor.identity.uid,
    );
  await deps.log({
    actorUid: actor.identity.uid,
    duty,
    action,
    classId,
    targetUid: uid,
    count: records.length + reflections.length,
  });
  return {
    student: studentView(student),
    month,
    // The months the screen may offer: from the window's first month up to this month.
    allowed: windowMonths(scope, deps.now()),
    records: records.map(record => ({
      ...recordView(record, true),
      comments: commentsOf(record.id),
    })),
    reflections: reflections.map(({ id, period, periodKey, text, updatedAt }) => ({
      id,
      period,
      periodKey,
      text,
      updatedAt: updatedAt ?? null,
    })),
  };
}
export async function handleStaffAccess(deps, actor, body) {
  if (body.action === 'mine') return { duties: await deps.duties(actor.identity.uid) };
  if (Object.hasOwn(HOMEROOM_ACTIONS, body.action))
    return handleHomeroomAction(deps, actor, body, {
      homeroomRoom,
      consentedStudents,
      studentView,
    });
  if (body.action === 'homeroom-class') {
    const classroom = await homeroomRoom(deps, actor, body.classId);
    return classOverview(deps, actor, classroom, 'homeroomRead', 'homeroom', body.action);
  }
  if (body.action === 'homeroom-student') {
    await homeroomRoom(deps, actor, body.classId);
    return studentRecords(deps, actor, body, 'homeroomRead', 'homeroom', body.action);
  }
  if (body.action === 'subject-mood') {
    const classroom = await subjectRoom(deps, actor, body.classId);
    const students = await consentedStudents(deps, classroom.id, 'subjectEmotion');
    const allowed = students.filter(row => row.consent);
    const range = recentRange(body.days, deps.now());
    const rows = [];
    for (const student of allowed) {
      const own = clampRange(range, student.scope);
      const stored = own ? await deps.records(student.uid, own, { full: false, limit: 62 }) : [];
      rows.push({
        ...student,
        records: stored
          .filter(record => recordInWindow(record, { ...student.scope, ...own }))
          .map(record => recordView(record, false)),
      });
    }
    await deps.log({
      actorUid: actor.identity.uid,
      duty: 'subject',
      action: body.action,
      classId: classroom.id,
      targetUid: null,
      count: rows.reduce((sum, row) => sum + row.records.length, 0),
    });
    return {
      classroom,
      days: body.days,
      range,
      total: students.length,
      included: rows.length,
      distribution: emotionDistribution(rows),
      students: rows.map(row => ({
        ...studentView(row),
        recordCount: row.records.length,
        top: emotionDistribution([row])
          .slice(0, 3)
          .map(({ emotion, count }) => ({ emotion, count })),
        latest: row.records[0] || null,
      })),
    };
  }
  const period = await tempPeriod(deps, actor);
  if (body.action === 'temp-admin-classes') {
    const classes = (await deps.classes()).filter(item => item.status === 'active');
    return { period, classes };
  }
  const room = (await deps.classes()).find(item => item.id === body.classId);
  if (!room || room.status !== 'active') classFail(404, 'CLASS_NOT_FOUND');
  if (body.action === 'temp-admin-class')
    return {
      period,
      ...(await classOverview(deps, actor, room, TEMP_ADMIN_ITEM, 'temp-admin', body.action)),
    };
  return {
    period,
    ...(await studentRecords(deps, actor, body, TEMP_ADMIN_ITEM, 'temp-admin', body.action)),
  };
}
export function createStaffAccessHandler(deps) {
  return createStaffHandler({
    authorize: token => deps.authorize(token),
    input: staffAccessInput,
    run: (actor, body) => handleStaffAccess(deps, actor, body),
    unavailable: 'STAFF_ACCESS_UNAVAILABLE',
    // A 1,000-character comment is up to about 3 KB of UTF-8 plus its ids.
    limit: 8192,
  });
}
