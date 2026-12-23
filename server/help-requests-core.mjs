// Stage 8 student help requests (docs/HELP_REQUESTS_20261220.md). One same-origin endpoint:
// students create, follow up and cancel their own requests and see the status only; teachers see
// the requests their duty receives (homeroom of the student's class, counselor duty) and move the
// status. Every request is checked again: the feature switch, a fresh token (verifyIdToken with
// revocation), the latest Auth role, the duty and, for students, the server-derived class.
// Staff reads and status changes are logged in staffAccessLogs without any content or student id.
// No AI, no notification, no score: nothing leaves the app.
import { classFail } from './class-management-core.mjs';
import { createStaffHandler, shape, uuid } from './staff-http.mjs';
import {
  HELP_STAFF_NOTE_MAX,
  HELP_NOTE_MAX,
  HELP_MESSAGE_MAX,
  HelpRequestError,
  applyHelpCancel,
  applyHelpNote,
  applyHelpStatus,
  helpCreateInput,
  helpOpen,
  helpVia,
  planHelpCreate,
  releaseHelpIndex,
  sortStaffRequests,
  staffHelpView,
  studentHelpView,
} from '../src/help-request-policy.js';

const ACTIONS = {
  'mine': ['action'],
  'create': ['action', 'type', 'message', 'presets'],
  'note': ['action', 'id', 'text'],
  'cancel': ['action', 'id'],
  'inbox': ['action', 'view'],
  'update': ['action', 'id', 'status', 'expected', 'note'],
};
const STUDENT_ACTIONS = ['mine', 'create', 'note', 'cancel'];
const invalid = () => classFail(400, 'INVALID_REQUEST');
const text = (value, max, required = false) =>
  typeof value === 'string' && value.length <= max && (!required || value.trim().length > 0);
// Shape and size only; nothing here reads an account. Runs before the token is checked.
export function helpRequestsInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
  if (!Object.hasOwn(ACTIONS, body.action)) invalid();
  shape(body, ACTIONS[body.action]);
  if (['note', 'cancel', 'update'].includes(body.action) && !uuid(body.id)) invalid();
  if (body.action === 'create') {
    if (body.message !== undefined && !text(body.message, HELP_MESSAGE_MAX)) invalid();
    try {
      helpCreateInput(body);
    } catch {
      invalid();
    }
  }
  if (body.action === 'note' && !text(body.text, HELP_NOTE_MAX, true)) invalid();
  if (body.action === 'inbox' && !['open', 'done'].includes(body.view)) invalid();
  if (body.action === 'update') {
    if (!['acknowledged', 'in_progress', 'referred', 'closed'].includes(body.status)) invalid();
    if (!helpOpen(body.expected)) invalid();
    if (body.note !== undefined && !text(body.note, HELP_STAFF_NOTE_MAX)) invalid();
  }
  return body;
}
// Policy errors become the same safe JSON codes as the other staff servers.
const guard = fn => {
  try {
    return fn();
  } catch (error) {
    if (error instanceof HelpRequestError) classFail(error.status, error.code);
    throw error;
  }
};
const log = (deps, actor, action, count) =>
  deps.log({
    actorUid: actor.identity.uid,
    duty: 'help',
    action,
    classId: null,
    // A help request is sensitive: the log never says which student asked.
    targetUid: null,
    count,
  });
async function create(deps, actor, body) {
  const uid = actor.identity.uid;
  const input = guard(() => helpCreateInput(body));
  // The class comes from the server (active student enrollment), never from the browser.
  const { classId } = await deps.studentPlacement(uid);
  const recipients = await deps.recipients(classId);
  // A request nobody can receive is not stored: the student is told it was not delivered.
  if (input.type === 'homeroom' && !(classId && recipients.homeroom)) classFail(409, 'NO_HOMEROOM');
  if (input.type === 'counselor' && !recipients.counselor) classFail(409, 'NO_COUNSELOR');
  if (input.type === 'urgent' && !(recipients.counselor || (classId && recipients.homeroom)))
    classFail(409, 'NO_RECIPIENT');
  const request = await deps.create(uid, (indexData, now) =>
    guard(() => planHelpCreate(indexData, input, { uid, id: deps.newId(), classId, now })),
  );
  return { request: studentHelpView(request) };
}
async function studentChange(deps, actor, body) {
  const uid = actor.identity.uid;
  const request = await deps.mutate(body.id, (current, indexData, now) =>
    guard(() => {
      if (!current || current.studentUid !== uid) classFail(404, 'REQUEST_NOT_FOUND');
      if (body.action === 'note')
        return { request: applyHelpNote(current, { uid, text: body.text, now }) };
      const next = applyHelpCancel(current, { uid, now });
      return { request: next, index: releaseHelpIndex(indexData, next) };
    }),
  );
  return { request: studentHelpView(request) };
}
const dutiesView = (access, rooms) => ({
  homeroom: access.homeroomClassIds.map(id => rooms(id)).filter(Boolean),
  counselor: access.counselor,
});
async function inbox(deps, actor, body) {
  const uid = actor.identity.uid;
  const access = await deps.staffAccess(uid);
  const now = deps.now();
  if (!access.homeroomClassIds.length && !access.counselor)
    return {
      duties: { homeroom: [], counselor: false },
      view: body.view,
      requests: [],
      loadedAt: now,
    };
  const rows = (await deps.inbox(access, body.view, now))
    .map(request => ({ request, via: helpVia(request, access) }))
    .filter(row => row.via.length);
  const people = await deps.people(
    rows.flatMap(({ request }) => [
      request.studentUid,
      ...(request.history || []).map(item => item.actorUid),
      ...(request.staffNotes || []).map(item => item.actorUid),
    ]),
  );
  const rooms = await deps.rooms([
    ...access.homeroomClassIds,
    ...rows.map(({ request }) => request.classId).filter(Boolean),
  ]);
  await log(deps, actor, 'help-inbox', rows.length);
  return {
    duties: dutiesView(access, rooms),
    view: body.view,
    requests: sortStaffRequests(
      rows.map(({ request, via }) => staffHelpView(request, via, { names: people, room: rooms })),
    ),
    loadedAt: now,
  };
}
async function update(deps, actor, body) {
  const uid = actor.identity.uid;
  const access = await deps.staffAccess(uid);
  // 상담교사 연계 needs someone to receive it.
  if (body.status === 'referred' && !(await deps.recipients(null)).counselor)
    classFail(409, 'NO_COUNSELOR');
  let via = [];
  const request = await deps.mutate(body.id, (current, indexData, now) =>
    guard(() => {
      via = current ? helpVia(current, access) : [];
      // A request outside the duty is reported as missing, never as someone else's.
      if (!current || !via.length) classFail(404, 'REQUEST_NOT_FOUND');
      const next = applyHelpStatus(current, {
        to: body.status,
        expected: body.expected,
        note: body.note || '',
        actorUid: uid,
        via,
        now,
      });
      return {
        request: next,
        index: helpOpen(next.status) ? null : releaseHelpIndex(indexData, next),
      };
    }),
  );
  const people = await deps.people([
    request.studentUid,
    ...(request.history || []).map(item => item.actorUid),
    ...(request.staffNotes || []).map(item => item.actorUid),
  ]);
  const rooms = await deps.rooms([request.classId].filter(Boolean));
  await log(deps, actor, 'help-update', 1);
  return { request: staffHelpView(request, via, { names: people, room: rooms }) };
}
export async function handleHelpRequests(deps, actor, body) {
  const role = actor.identity.role;
  const student = STUDENT_ACTIONS.includes(body.action);
  if ((student && role !== 'student') || (!student && role !== 'teacher'))
    classFail(403, 'NOT_ALLOWED');
  if (body.action === 'mine')
    return { requests: (await deps.mine(actor.identity.uid)).map(studentHelpView) };
  if (body.action === 'create') return create(deps, actor, body);
  if (body.action === 'note' || body.action === 'cancel') return studentChange(deps, actor, body);
  if (body.action === 'inbox') return inbox(deps, actor, body);
  return update(deps, actor, body);
}
// deps.enabled() is the HELP_REQUESTS_ENABLED switch. When it is off nothing is read or stored,
// not even the token: the answer is HELP_REQUESTS_UNAVAILABLE.
export function createHelpRequestsHandler(deps) {
  const authorize = token => {
    if (!deps.enabled()) classFail(503, 'HELP_REQUESTS_UNAVAILABLE');
    return deps.authorize(token);
  };
  return createStaffHandler({
    authorize,
    input: body => {
      if (!deps.enabled()) classFail(503, 'HELP_REQUESTS_UNAVAILABLE');
      return helpRequestsInput(body);
    },
    run: (actor, body) => handleHelpRequests(deps, actor, body),
    unavailable: 'HELP_REQUESTS_UNAVAILABLE',
    limit: 4096,
  });
}
