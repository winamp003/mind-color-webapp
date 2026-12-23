// 학생 명렬 (가입·승인 개편 v2 2단계): the administrator endpoint and the pure planning behind it.
// The workbook arrives as base64 in JSON on this endpoint only, is read in memory
// (server/roster-import.mjs) and never stored. Saving follows the class-management pattern:
// preview → review hash → confirm → commit with a request ID under the global administrator lock.
// The stored roster (server-only):
//   schoolRosterEntries/{schoolYear}_{studentNumber}
//     { schoolYear, grade, code, number, studentNumber, name, names, status, setVersion, uploadId,
//       updatedAt }
//   schoolRosterSets/{schoolYear}_{grade}
//     { schoolYear, grade, version, codes, count, contentHash, updatedAt, updatedBy }
// A file replaces only the classes it carries; other classes are kept. A missing student is never
// marked as having left. A roster change never changes an account's role, class or sharing.
import { ROSTER_IMPORT_LIMITS, RosterImportError, rosterHash } from './roster-import.mjs';
import { schoolClassByCode, schoolClassesFor } from '../src/school-classes.js';

export class RosterAdminError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export function rosterFail(status, code) {
  throw new RosterAdminError(status, code);
}
// 1 MB of xlsx as base64 plus the JSON around it. Other endpoints keep their own small limits.
export const ROSTER_FILE_BASE64_MAX = Math.ceil(ROSTER_IMPORT_LIMITS.fileBytes / 3) * 4;
export const ROSTER_BODY_LIMIT = ROSTER_FILE_BASE64_MAX + 4096;
// Entry writes in one transaction. A set larger than this is saved class by class; each step is
// one transaction that also moves the set version, so the stored roster is whole at every point.
export const ROSTER_STEP_WRITES = 400;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;

export const entryId = (schoolYear, studentNumber) => schoolYear + '_' + studentNumber;
export const setId = (schoolYear, grade) => schoolYear + '_' + grade;
const year = value => Number.isInteger(value) && value >= 2000 && value <= 2100;

function keys(value, allowed) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !allowed.includes(key))
  )
    rosterFail(400, 'INVALID_REQUEST');
}
function fileInput(file) {
  keys(file, ['name', 'data']);
  if (
    typeof file.name !== 'string' ||
    !file.name.trim() ||
    file.name.length > 255 ||
    /[\u0000-\u001f\u007f]/.test(file.name)
  )
    rosterFail(400, 'INVALID_REQUEST');
  if (!/\.xlsx$/i.test(file.name.trim())) rosterFail(400, 'NOT_XLSX');
  if (
    typeof file.data !== 'string' ||
    !file.data ||
    file.data.length > ROSTER_FILE_BASE64_MAX ||
    file.data.length % 4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)
  )
    rosterFail(
      400,
      file.data?.length > ROSTER_FILE_BASE64_MAX ? 'FILE_SIZE_LIMIT' : 'INVALID_REQUEST',
    );
  const bytes = Buffer.from(file.data, 'base64');
  if (!bytes.length || bytes.length > ROSTER_IMPORT_LIMITS.fileBytes)
    rosterFail(400, 'FILE_SIZE_LIMIT');
  // The file name only decides the type; it is never stored, logged or returned.
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
}
export function rosterInput(body) {
  const allowed = {
    status: ['action'],
    preview: ['action', 'file'],
    commit: ['action', 'file', 'review', 'requestId'],
    'delete-preview': ['action', 'schoolYear'],
    'delete-commit': ['action', 'schoolYear', 'review', 'requestId'],
    recover: ['action', 'requestId'],
  };
  keys(body, allowed[body?.action] || []);
  if (!allowed[body.action]) rosterFail(400, 'INVALID_REQUEST');
  const out = { action: body.action };
  if (['preview', 'commit'].includes(body.action)) out.bytes = fileInput(body.file);
  if (['commit', 'delete-commit'].includes(body.action)) {
    if (!HASH.test(body.review || '')) rosterFail(400, 'INVALID_REQUEST');
    out.review = body.review;
  }
  if (['commit', 'delete-commit', 'recover'].includes(body.action)) {
    if (!UUID.test(body.requestId || '')) rosterFail(400, 'INVALID_REQUEST');
    out.requestId = body.requestId.toLowerCase();
  }
  if (body.action.startsWith('delete-')) {
    if (!year(body.schoolYear)) rosterFail(400, 'INVALID_REQUEST');
    out.schoolYear = body.schoolYear;
  }
  return out;
}

// The fields that make an entry what it is (bookkeeping fields left out).
export const comparable = entry => ({
  schoolYear: entry.schoolYear,
  grade: entry.grade,
  code: entry.code,
  number: entry.number,
  studentNumber: entry.studentNumber,
  name: entry.name,
  names: [...(entry.names || [])],
  status: entry.status,
});
const sameEntry = (a, b) => rosterHash(comparable(a)) === rosterHash(comparable(b));
const byNumber = (a, b) => String(a.studentNumber).localeCompare(String(b.studentNumber));
export const stateHash = entries => rosterHash([...entries].sort(byNumber).map(comparable));
const label = (schoolYear, grade, code) =>
  schoolClassByCode(schoolYear, grade, code)?.label || code + '번 학급';

// One year+grade: the stored entries, the set document and the classes to replace
// (Map code → entries; an empty list empties that class). Returns the plan of every class.
export function planSet({ schoolYear, grade, entries = [], set = null, replace }) {
  const current = new Map(entries.map(entry => [entryId(schoolYear, entry.studentNumber), entry]));
  const version = Number.isSafeInteger(set?.version) ? set.version : 0;
  const classes = [];
  for (const [code, incoming] of [...replace].sort((a, b) => a[0] - b[0])) {
    const old = entries.filter(entry => entry.code === code);
    const ids = new Set(incoming.map(entry => entryId(schoolYear, entry.studentNumber)));
    const row = {
      code,
      label: label(schoolYear, grade, code),
      count: incoming.length,
      added: [],
      changed: [],
      unchanged: [],
      removed: [],
      check: incoming.filter(entry => entry.status === 'check').map(entry => entry.number),
      left: incoming.filter(entry => entry.status === 'left').length,
      writes: [],
      deletes: [],
    };
    for (const entry of incoming) {
      const id = entryId(schoolYear, entry.studentNumber),
        before = current.get(id);
      if (!before) row.added.push(entry.number);
      else if (!sameEntry(before, entry)) row.changed.push(entry.number);
      else {
        row.unchanged.push(entry.number);
        continue;
      }
      row.writes.push({ id, entry: comparable(entry) });
    }
    for (const entry of old) {
      const id = entryId(schoolYear, entry.studentNumber);
      if (ids.has(id)) continue;
      row.removed.push(entry.number);
      row.deletes.push(id);
    }
    classes.push(row);
  }
  // Classes of the table not in this file (or not readable in it) keep what is stored.
  const table = schoolClassesFor(schoolYear, grade) || [];
  const codes = [...new Set([...table.map(entry => entry.code), ...entries.map(e => e.code)])];
  const missing = codes
    .filter(code => !replace.has(code))
    .sort((a, b) => a - b)
    .map(code => ({
      code,
      label: label(schoolYear, grade, code),
      kept: entries.filter(entry => entry.code === code).length,
    }));
  return {
    id: setId(schoolYear, grade),
    schoolYear,
    grade,
    version,
    beforeHash: stateHash(entries),
    current,
    classes,
    missing,
  };
}
// The steps of one set: whole classes, at most ROSTER_STEP_WRITES writes each (a class has at most
// 99 students). Each step carries the state after it, so its set document can be written.
export function planSteps(plan, limit = ROSTER_STEP_WRITES) {
  const groups = [];
  let open = null;
  for (const row of plan.classes) {
    const size = row.writes.length + row.deletes.length;
    if (!size) continue;
    if (!open || open.size + size > limit) {
      open = { size: 0, classes: [] };
      groups.push(open);
    }
    open.size += size;
    open.classes.push(row);
  }
  const state = new Map(plan.current);
  return groups.map((group, index) => {
    for (const row of group.classes) {
      for (const id of row.deletes) state.delete(id);
      for (const write of row.writes) state.set(write.id, write.entry);
    }
    const after = [...state.values()];
    return {
      setId: plan.id,
      schoolYear: plan.schoolYear,
      grade: plan.grade,
      expectedVersion: plan.version + index,
      writes: group.classes.flatMap(row => row.writes),
      deletes: group.classes.flatMap(row => row.deletes),
      codes: group.classes.map(row => row.code),
      set: {
        codes: [...new Set(after.map(entry => entry.code))].sort((a, b) => a - b),
        count: after.length,
        contentHash: stateHash(after),
      },
    };
  });
}
export const planTotals = plan =>
  plan.classes.reduce(
    (sum, row) => ({
      added: sum.added + row.added.length,
      changed: sum.changed + row.changed.length,
      unchanged: sum.unchanged + row.unchanged.length,
      removed: sum.removed + row.removed.length,
      check: sum.check + row.check.length,
      left: sum.left + row.left,
      count: sum.count + row.count,
    }),
    { added: 0, changed: 0, unchanged: 0, removed: 0, check: 0, left: 0, count: 0 },
  );
// What the administrator reviewed. Any change of the file, the stored entries or a set version
// changes it, and the commit asks for a new preview.
export function rosterReview({ actor, kind, content, plans }) {
  return rosterHash({
    actor,
    kind,
    content,
    sets: plans.map(plan => [plan.id, plan.version, plan.beforeHash]),
  });
}
// The preview the browser shows: counts and numbers, never names or memo text.
export function previewView(parsed, plans, review) {
  return {
    review,
    canSave: parsed.entries.length > 0,
    sheets: parsed.sheets.map(sheet => ({
      index: sheet.index,
      name: sheet.name,
      state: sheet.state,
      reason: sheet.reason || '',
      excluded: sheet.excluded || '',
      schoolYear: sheet.schoolYear ?? null,
      grade: sheet.grade ?? null,
      code: sheet.code ?? null,
      label: sheet.label || '',
      count: sheet.count ?? 0,
      skipped: sheet.skipped ?? 0,
      stop: sheet.stop || '',
      statuses: sheet.statuses || null,
    })),
    duplicates: parsed.duplicates,
    sets: plans.map(plan => ({
      schoolYear: plan.schoolYear,
      grade: plan.grade,
      version: plan.version,
      totals: planTotals(plan),
      classes: plan.classes.map(row => ({
        code: row.code,
        label: row.label,
        count: row.count,
        added: row.added.length,
        changed: row.changed,
        unchanged: row.unchanged.length,
        removed: row.removed,
        check: row.check,
        left: row.left,
      })),
      missing: plan.missing,
    })),
  };
}
export const operationView = data =>
  Object.fromEntries(
    ['id', 'type', 'status', 'code', 'schoolYear', 'result', 'createdAt', 'finishedAt']
      .filter(key => data?.[key] !== undefined)
      .map(key => [key, data[key]]),
  );

function reply(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
// deps: { authorize(token) → identity, status, preview, commit, 'delete-preview', 'delete-commit',
// recover } — each (input, identity, token). The administrator is checked before the body is read.
export function createRosterAdminHandler(deps) {
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        rosterFail(403, 'ADMIN_REQUIRED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) rosterFail(401, 'AUTH_REQUIRED');
      const identity = await deps.authorize(token);
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        rosterFail(400, 'INVALID_REQUEST');
      if (Number(request.headers.get('content-length')) > ROSTER_BODY_LIMIT)
        rosterFail(413, 'REQUEST_TOO_LARGE');
      const reader = request.body?.getReader();
      if (!reader) rosterFail(400, 'INVALID_REQUEST');
      let size = 0;
      const chunks = [];
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > ROSTER_BODY_LIMIT) {
          await reader.cancel();
          rosterFail(413, 'REQUEST_TOO_LARGE');
        }
        chunks.push(next.value);
      }
      let body;
      try {
        body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        rosterFail(400, 'INVALID_REQUEST');
      }
      const input = rosterInput(body);
      const result = await deps[input.action](input, identity, token);
      await deps.authorize(token);
      return reply(200, result);
    } catch (error) {
      if (error instanceof RosterAdminError) return reply(error.status, { code: error.code });
      if (error instanceof RosterImportError) return reply(400, { code: error.code });
      if ([401, 403].includes(error?.status))
        return reply(error.status, {
          code: ['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(error.code)
            ? error.code
            : error.status === 401
              ? 'AUTH_REQUIRED'
              : 'ADMIN_REQUIRED',
        });
      return reply(503, { code: 'ROSTER_UNAVAILABLE' });
    }
  };
}
