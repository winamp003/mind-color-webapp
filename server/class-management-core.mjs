import { createHash } from 'node:crypto';
import { isClassGrade } from '../src/class-grades.js';

export const CLASS_REASONS = [
  'class-setup',
  'class-correction',
  'staff-change',
  'student-transfer',
  'access-review',
  'term-ended',
];
// Deleting is only for an empty class created by mistake. Classes with history are closed (status inactive) instead.
export const CLASS_DELETE_REASONS = ['created-by-mistake', 'duplicate-class'];
export class ClassManagementError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export function classFail(status, code) {
  throw new ClassManagementError(status, code);
}
const stable = value =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(key => [key, stable(value[key])]),
        )
      : value;
export const classHash = value =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
const id = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
function keys(value, allowed) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !allowed.includes(key))
  )
    classFail(400, 'INVALID_REQUEST');
}
function text(value, max) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    classFail(400, 'INVALID_REQUEST');
  return value.trim().normalize('NFC');
}
export function validateClassChange(change) {
  keys(change, [
    'kind',
    'classId',
    'version',
    'name',
    'year',
    'grade',
    'section',
    'status',
    'role',
    'uids',
    'mode',
    'fromClassId',
  ]);
  if (!['create', 'update', 'membership', 'delete'].includes(change.kind))
    classFail(400, 'INVALID_REQUEST');
  if (
    change.kind !== 'create' &&
    (!id(change.classId) || !Number.isSafeInteger(change.version) || change.version < 0)
  )
    classFail(400, 'INVALID_REQUEST');
  if (change.kind === 'delete') {
    // The administrator retypes the class name; the server compares it with the stored name.
    keys(change, ['kind', 'classId', 'version', 'name']);
    return { ...change, name: text(change.name, 80) };
  }
  if (change.kind === 'membership') {
    keys(change, ['kind', 'classId', 'version', 'role', 'uids', 'mode', 'fromClassId']);
    if (
      !['student', 'teacher'].includes(change.role) ||
      !['assign', 'remove', 'move'].includes(change.mode) ||
      !Array.isArray(change.uids) ||
      !change.uids.length ||
      change.uids.length > 20 ||
      change.uids.some(uid => !id(uid)) ||
      new Set(change.uids).size !== change.uids.length
    )
      classFail(400, 'INVALID_REQUEST');
    if (
      change.mode === 'move' &&
      ((change.role === 'teacher' && change.uids.length !== 1) ||
        !id(change.fromClassId) ||
        change.fromClassId === change.classId)
    )
      classFail(400, 'INVALID_REQUEST');
    if (change.mode !== 'move' && Object.hasOwn(change, 'fromClassId'))
      classFail(400, 'INVALID_REQUEST');
    return { ...change, uids: [...change.uids].sort() };
  }
  keys(
    change,
    change.kind === 'create'
      ? ['kind', 'name', 'year', 'grade', 'section']
      : ['kind', 'classId', 'version', 'name', 'year', 'grade', 'section', 'status'],
  );
  if (
    !Number.isInteger(change.year) ||
    change.year < 2000 ||
    change.year > 2100 ||
    !isClassGrade(change.grade)
  )
    classFail(400, 'INVALID_REQUEST');
  if (change.kind === 'update' && !['active', 'inactive'].includes(change.status))
    classFail(400, 'INVALID_REQUEST');
  return { ...change, name: text(change.name, 80), section: text(change.section, 20) };
}
function input(body) {
  const allowed = {
    list: ['action', 'query', 'year', 'grade', 'section', 'status', 'page'],
    detail: ['action', 'classId'],
    candidates: ['action', 'query', 'role'],
    preview: ['action', 'change', 'reason'],
    apply: ['action', 'change', 'reason', 'review', 'requestId'],
    recover: ['action', 'operationId'],
    history: ['action', 'classId'],
  };
  keys(body, allowed[body?.action] || []);
  if (!allowed[body.action]) classFail(400, 'INVALID_REQUEST');
  if (body.action === 'recover' && !/^[0-9a-f-]{36}$/i.test(body.operationId || ''))
    classFail(400, 'INVALID_REQUEST');
  if (
    ['detail', 'history'].includes(body.action) &&
    body.classId !== undefined &&
    !id(body.classId)
  )
    classFail(400, 'INVALID_REQUEST');
  if (body.action === 'detail' && !id(body.classId)) classFail(400, 'INVALID_REQUEST');
  if (['preview', 'apply'].includes(body.action)) {
    body = { ...body, change: validateClassChange(body.change) };
    if (
      !(body.change.kind === 'delete' ? CLASS_DELETE_REASONS : CLASS_REASONS).includes(body.reason)
    )
      classFail(400, 'INVALID_REASON');
  }
  if (
    body.action === 'apply' &&
    (!/^[a-f0-9]{64}$/.test(body.review || '') ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        body.requestId || '',
      ))
  )
    classFail(400, 'INVALID_REQUEST');
  if (body.query !== undefined && (typeof body.query !== 'string' || body.query.length > 120))
    classFail(400, 'INVALID_REQUEST');
  if (body.action === 'candidates' && !['student', 'teacher'].includes(body.role))
    classFail(400, 'INVALID_REQUEST');
  if (body.action === 'list') {
    if (
      body.page !== undefined &&
      (!Number.isInteger(body.page) || body.page < 1 || body.page > 1000)
    )
      classFail(400, 'INVALID_REQUEST');
    if (
      body.status !== undefined &&
      !['', 'all', 'active', 'inactive', 'no-teacher'].includes(body.status)
    )
      classFail(400, 'INVALID_REQUEST');
    if (
      body.year !== undefined &&
      body.year !== '' &&
      (!Number.isInteger(Number(body.year)) || Number(body.year) < 1 || Number(body.year) > 2100)
    )
      classFail(400, 'INVALID_REQUEST');
    if (body.grade !== undefined && body.grade !== '') {
      const grade =
        typeof body.grade === 'string' && /^\d{1,2}$/.test(body.grade)
          ? Number(body.grade)
          : body.grade;
      if (!isClassGrade(grade)) classFail(400, 'INVALID_REQUEST');
    }
    if (
      body.section !== undefined &&
      (typeof body.section !== 'string' || body.section.length > 20)
    )
      classFail(400, 'INVALID_REQUEST');
  }
  return body;
}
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
export function createClassManagementHandler(deps) {
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        classFail(403, 'ADMIN_REQUIRED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) classFail(401, 'AUTH_REQUIRED');
      const identity = await deps.authorize(token);
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        classFail(400, 'INVALID_REQUEST');
      const reader = request.body?.getReader();
      if (!reader) classFail(400, 'INVALID_REQUEST');
      let size = 0;
      const chunks = [];
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 16384) {
          await reader.cancel();
          classFail(413, 'REQUEST_TOO_LARGE');
        }
        chunks.push(next.value);
      }
      let body;
      try {
        body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        classFail(400, 'INVALID_REQUEST');
      }
      body = input(body);
      const result = await deps[body.action](body, identity, token);
      await deps.authorize(token);
      return reply(200, result);
    } catch (error) {
      if (error instanceof ClassManagementError) return reply(error.status, { code: error.code });
      // Token and account checks reject with 401/403; only their known codes are passed on.
      if ([401, 403].includes(error?.status))
        return reply(error.status, {
          code: ['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(error.code)
            ? error.code
            : error.status === 401
              ? 'AUTH_REQUIRED'
              : 'ADMIN_REQUIRED',
        });
      return reply(503, { code: 'CLASS_MANAGEMENT_UNAVAILABLE' });
    }
  };
}
