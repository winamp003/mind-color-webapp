// Stage 8 student help requests (docs/HELP_REQUESTS_20261220.md). Pure rules shared by the
// server (server/help-requests-core.mjs), the browser controller and the DEV demo: the three
// kinds of help, the statuses, who may move a request where, what the student and the staff see.
// No AI, no score, no ranking: a request carries only what the student chose and wrote.
import { kstDateKey } from './school-roster.js';

export const HELP_TYPES = ['homeroom', 'counselor', 'urgent'];
export const HELP_TYPE_LABELS = {
  homeroom: '담임 선생님과 이야기하고 싶어요',
  counselor: '상담 선생님의 도움을 받고 싶어요',
  urgent: '지금 도움이 필요해요',
};
// Who receives each kind (the student sees this before sending).
export const HELP_TYPE_RECEIVERS = {
  homeroom: '담임 선생님',
  counselor: '상담 선생님',
  urgent: '담임 선생님과 상담 선생님',
};
// Short phrases a student may pick instead of (or with) writing.
export const HELP_PRESETS = [
  ['meet', '직접 만나서 이야기하고 싶어요'],
  ['when', '언제 시간이 되는지 알려 주세요'],
  ['quiet', '다른 친구들이 모르게 이야기하고 싶어요'],
];
export const HELP_MESSAGE_MAX = 500;
export const HELP_NOTE_MAX = 200;
export const HELP_STAFF_NOTE_MAX = 300;
export const HELP_NOTES_PER_REQUEST = 5;
export const HELP_CREATES_PER_DAY = 5;
export const HELP_RECENT_KEPT = 20;
// Retention is a pending school decision (roadmap §8-4). This placeholder is written on each
// request as `reviewAfter` so a later, approved clean-up can find them; nothing deletes anything.
export const HELP_RETENTION = Object.freeze({ days: 365, decided: false });

export const HELP_STATUSES = [
  'open',
  'acknowledged',
  'in_progress',
  'referred',
  'closed',
  'cancelled',
];
export const HELP_OPEN_STATUSES = ['open', 'acknowledged', 'in_progress', 'referred'];
// What the student reads. "Sent" never claims that a teacher has seen it.
export const HELP_STUDENT_STATUS = {
  open: '보냈어요 · 선생님이 아직 확인하지 않았어요',
  acknowledged: '선생님이 확인했어요',
  in_progress: '상담 진행 중이에요',
  referred: '상담 선생님께 연결했어요',
  closed: '마무리됐어요',
  cancelled: '내가 취소했어요',
};
// What the staff reads (chips and buttons).
export const HELP_STAFF_STATUS = {
  open: '새 요청',
  acknowledged: '확인함',
  in_progress: '상담 진행 중',
  referred: '상담교사 연계',
  closed: '마무리',
  cancelled: '학생이 취소',
};
export const HELP_STAFF_ACTIONS = {
  acknowledged: '확인했어요',
  in_progress: '상담 시작',
  referred: '상담 선생님께 연결',
  closed: '마무리하기',
};
const DAY = 86400000;
const NEXT = {
  open: ['acknowledged', 'in_progress', 'referred', 'closed'],
  acknowledged: ['in_progress', 'referred', 'closed'],
  in_progress: ['referred', 'closed'],
  referred: ['in_progress', 'closed'],
};

export class HelpRequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code) => {
  throw new HelpRequestError(status, code);
};
export const helpOpen = status => HELP_OPEN_STATUSES.includes(status);
// homeroom → the homeroom teachers of the student's class; counselor → counselor-duty holders;
// urgent → both.
export const helpRoutes = type => ({
  homeroom: type === 'homeroom' || type === 'urgent',
  counselor: type === 'counselor' || type === 'urgent',
});
// Text as typed, minus control characters and runs of blank lines. null when too long or not text.
export function cleanHelpText(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > max ? null : text;
}
// A new request as the student chose it. Nothing else (records, chat, photos, colours, emotions)
// is ever read or attached.
export function helpCreateInput({ type, message, presets } = {}) {
  if (!HELP_TYPES.includes(type)) fail(400, 'INVALID_REQUEST');
  const text = cleanHelpText(message, HELP_MESSAGE_MAX);
  if (text === null) fail(400, 'INVALID_REQUEST');
  const keys = HELP_PRESETS.map(([key]) => key);
  if (presets !== undefined && !Array.isArray(presets)) fail(400, 'INVALID_REQUEST');
  const chosen = presets || [];
  if (
    chosen.length > keys.length ||
    chosen.some(key => !keys.includes(key)) ||
    new Set(chosen).size !== chosen.length
  )
    fail(400, 'INVALID_REQUEST');
  return { type, message: text, presets: keys.filter(key => chosen.includes(key)) };
}
export const presetLabel = key => HELP_PRESETS.find(([value]) => value === key)?.[1] || '';
const doneKey = now => 'done-' + kstDateKey(now).slice(0, 7);
// The months whose finished requests the staff "마무리된 요청" list shows (this and last month).
export function helpDoneKeys(now = Date.now()) {
  const month = kstDateKey(now).slice(0, 7);
  const [year, value] = month.split('-').map(Number);
  const previous = new Date(Date.UTC(year, value - 2, 1)).toISOString().slice(0, 7);
  return ['done-' + month, 'done-' + previous];
}

// The per-student index serializes the student's writes (duplicate guard and daily limit).
export function normalizeHelpIndex(data, uid) {
  const open = {};
  for (const type of HELP_TYPES)
    open[type] = typeof data?.open?.[type] === 'string' ? data.open[type] : null;
  return {
    uid,
    open,
    recent: Array.isArray(data?.recent)
      ? data.recent.filter(id => typeof id === 'string').slice(0, HELP_RECENT_KEPT)
      : [],
    creates: Array.isArray(data?.creates) ? data.creates.filter(Number.isSafeInteger) : [],
    version: Number.isSafeInteger(data?.version) ? data.version : 0,
  };
}
// Duplicate guard and the daily limit, then the stored request. The class comes from the server.
export function planHelpCreate(indexData, input, { uid, id, classId = null, now }) {
  const index = normalizeHelpIndex(indexData, uid);
  if (index.open[input.type]) fail(409, 'ALREADY_OPEN');
  const creates = index.creates.filter(at => now - at < DAY && at <= now);
  if (creates.length >= HELP_CREATES_PER_DAY) fail(429, 'RATE_LIMITED');
  const routes = helpRoutes(input.type);
  const request = {
    id,
    studentUid: uid,
    type: input.type,
    classId: classId || null,
    homeroom: routes.homeroom,
    counselor: routes.counselor,
    message: input.message,
    presets: input.presets,
    notes: [],
    status: 'open',
    stateKey: 'open',
    createdAt: now,
    updatedAt: now,
    history: [],
    staffNotes: [],
    reviewAfter: now + HELP_RETENTION.days * DAY,
    version: 1,
  };
  return {
    request,
    index: {
      ...index,
      open: { ...index.open, [input.type]: id },
      recent: [id, ...index.recent.filter(item => item !== id)].slice(0, HELP_RECENT_KEPT),
      creates: [...creates, now],
      version: index.version + 1,
    },
  };
}
const ownOpen = (request, uid) => {
  if (!request || request.studentUid !== uid) fail(404, 'REQUEST_NOT_FOUND');
  if (!helpOpen(request.status)) fail(409, 'REQUEST_CLOSED');
};
// A short follow-up note from the student on an open request (instead of a duplicate request).
export function applyHelpNote(request, { uid, text, now }) {
  ownOpen(request, uid);
  const note = cleanHelpText(text, HELP_NOTE_MAX);
  if (!note) fail(400, 'INVALID_REQUEST');
  if ((request.notes || []).length >= HELP_NOTES_PER_REQUEST) fail(429, 'NOTE_LIMIT');
  return {
    ...request,
    notes: [...(request.notes || []), { text: note, at: now }],
    updatedAt: now,
    version: (request.version || 0) + 1,
  };
}
// Frees the open slot of a request that left the open statuses.
export function releaseHelpIndex(indexData, request) {
  const index = normalizeHelpIndex(indexData, request.studentUid);
  if (index.open[request.type] !== request.id) return null;
  return { ...index, open: { ...index.open, [request.type]: null }, version: index.version + 1 };
}
// The student cancels: kept as cancelled (never deleted), visible to staff as 학생이 취소.
export function applyHelpCancel(request, { uid, now }) {
  ownOpen(request, uid);
  return {
    ...request,
    status: 'cancelled',
    stateKey: doneKey(now),
    updatedAt: now,
    history: [
      ...(request.history || []),
      { from: request.status, to: 'cancelled', at: now, actorUid: uid, duty: 'student' },
    ],
    version: (request.version || 0) + 1,
  };
}
// Why a staff member sees a request: the homeroom of its class, or the counselor duty.
export function helpVia(request, { homeroomClassIds = [], counselor = false } = {}) {
  const via = [];
  if (request?.homeroom && request.classId && homeroomClassIds.includes(request.classId))
    via.push('homeroom');
  if (request?.counselor && counselor) via.push('counselor');
  return via;
}
// The statuses this staff member may choose next. 상담교사 연계 makes a homeroom request visible
// to the counselors, so it is offered only by the homeroom and only before counselors see it.
export function staffNextStatuses(request, via) {
  if (!via?.length || !helpOpen(request?.status)) return [];
  return NEXT[request.status].filter(
    status => status !== 'referred' || (!request.counselor && via.includes('homeroom')),
  );
}
export const helpNeedsConfirm = status => status === 'referred' || status === 'closed';
export function applyHelpStatus(request, { to, expected, note = '', actorUid, via, now }) {
  if (!via?.length) fail(404, 'REQUEST_NOT_FOUND');
  if (request.status !== expected) fail(409, 'STATUS_CHANGED');
  if (!staffNextStatuses(request, via).includes(to)) fail(409, 'INVALID_STATUS');
  const text = cleanHelpText(note, HELP_STAFF_NOTE_MAX);
  if (text === null) fail(400, 'INVALID_REQUEST');
  if (to === 'closed' && !text) fail(400, 'NOTE_REQUIRED');
  const duty = via.includes('homeroom') && to === 'referred' ? 'homeroom' : via[0];
  return {
    ...request,
    status: to,
    stateKey: to === 'closed' ? doneKey(now) : 'open',
    counselor: request.counselor || to === 'referred',
    updatedAt: now,
    history: [...(request.history || []), { from: request.status, to, at: now, actorUid, duty }],
    staffNotes: text
      ? [...(request.staffNotes || []), { text, at: now, actorUid, status: to }]
      : request.staffNotes || [],
    version: (request.version || 0) + 1,
  };
}
// The student's view: their own words and the status. No staff notes, no staff identities.
export function studentHelpView(request) {
  const last = (request.history || []).at(-1);
  return {
    id: request.id,
    type: request.type,
    status: request.status,
    createdAt: request.createdAt,
    statusAt: last?.at ?? request.createdAt,
    message: request.message || '',
    presets: request.presets || [],
    notes: (request.notes || []).map(({ text, at }) => ({ text, at })),
    canNote: helpOpen(request.status) && (request.notes || []).length < HELP_NOTES_PER_REQUEST,
    canCancel: helpOpen(request.status),
  };
}
// The staff view: the student's own words, the status history and staff-only notes.
// names(uid) gives a display name; rooms(classId) a class name.
export function staffHelpView(request, via, { names = () => '', room = () => null } = {}) {
  const history = request.history || [];
  const lastStaff = history.filter(item => item.duty !== 'student').at(-1)?.at ?? 0;
  const notes = (request.notes || []).map(({ text, at }) => ({ text, at }));
  return {
    id: request.id,
    type: request.type,
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    message: request.message || '',
    presets: request.presets || [],
    notes,
    newNote: notes.some(note => note.at > lastStaff) && lastStaff > 0,
    student: names(request.studentUid) || { name: '이름 미등록 학생', label: '' },
    classroom: request.classId ? room(request.classId) : null,
    via,
    next: staffNextStatuses(request, via),
    history: history.map(item => ({
      from: item.from,
      to: item.to,
      at: item.at,
      by: item.duty === 'student' ? '학생' : names(item.actorUid)?.name || '선생님',
    })),
    staffNotes: (request.staffNotes || []).map(item => ({
      text: item.text,
      at: item.at,
      status: item.status,
      by: names(item.actorUid)?.name || '선생님',
    })),
  };
}
// New requests first, then by time (newest first).
export function sortStaffRequests(rows) {
  const rank = status => (status === 'open' ? 0 : helpOpen(status) ? 1 : 2);
  return [...rows].sort((a, b) => rank(a.status) - rank(b.status) || b.createdAt - a.createdAt);
}
