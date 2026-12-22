import { createHash } from 'node:crypto';
import { ApprovalError, isPendingUser, requireCurrentAdmin } from './user-approval-core.mjs';

const ROLES = ['student', 'teacher', 'admin', 'pending', 'other'];
const SORTS = ['displayName', 'email', 'role', 'status'];
const KEYS = [
  'action',
  'query',
  'role',
  'status',
  'sort',
  'direction',
  'page',
  'pageSize',
  'snapshotId',
  'refresh',
];
const collator = new Intl.Collator('ko', { sensitivity: 'base', numeric: true });
class DirectoryError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code) => {
  throw new DirectoryError(status, code);
};
const normalized = value => value.normalize('NFC').trim().toLocaleLowerCase('ko-KR');
const text = (value, limit) =>
  typeof value === 'string'
    ? value
        .normalize('NFC')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, limit)
    : '';
const validUid = uid =>
  typeof uid === 'string' &&
  uid.length > 0 &&
  uid.length <= 128 &&
  !/[\u0000-\u001f\u007f]/.test(uid);
const pathSegment = value =>
  validUid(value) && !value.includes('/') && value !== '.' && value !== '..';

export function projectDirectoryUser(user) {
  if (!validUid(user?.uid)) fail(503, 'DIRECTORY_UNAVAILABLE');
  const claims = user.customClaims || {},
    claimed = claims.role;
  const role = ROLES.slice(0, 3).includes(claimed)
    ? claimed
    : user.email &&
        !Object.hasOwn(claims, 'role') &&
        claims.admin !== true &&
        claims.isAdmin !== true
      ? 'pending'
      : 'other';
  return {
    uid: user.uid,
    displayName: text(user.displayName, 256),
    email: text(user.email, 254),
    role,
    disabled: user.disabled === true,
    approvalEligible: isPendingUser(user),
  };
}
function input(body) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    body.action !== 'list' ||
    Object.keys(body).some(key => !KEYS.includes(key))
  )
    fail(400, 'INVALID_REQUEST');
  const value = {
    query: '',
    role: 'all',
    status: 'all',
    sort: 'displayName',
    direction: 'asc',
    page: 1,
    pageSize: 20,
    refresh: false,
    ...body,
  };
  if (
    typeof value.query !== 'string' ||
    value.query.normalize('NFC').length > 120 ||
    /[\u0000-\u001f\u007f]/.test(value.query) ||
    !['all', 'unassigned-student', ...ROLES].includes(value.role) ||
    !['all', 'enabled', 'disabled'].includes(value.status) ||
    !SORTS.includes(value.sort) ||
    !['asc', 'desc'].includes(value.direction) ||
    !Number.isSafeInteger(value.page) ||
    value.page < 1 ||
    ![10, 20, 50].includes(value.pageSize) ||
    typeof value.refresh !== 'boolean' ||
    (value.snapshotId !== undefined &&
      (typeof value.snapshotId !== 'string' || !/^[a-f0-9]{64}$/.test(value.snapshotId)))
  )
    fail(400, 'INVALID_REQUEST');
  if (value.refresh && value.page !== 1) fail(400, 'INVALID_REQUEST');
  value.query = normalized(value.query);
  return value;
}
async function readBody(request) {
  if (Number(request.headers.get('content-length')) > 4096) fail(413, 'REQUEST_TOO_LARGE');
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'INVALID_REQUEST');
  const chunks = [];
  let bytes = 0;
  while (true) {
    const item = await reader.read();
    if (item.done) break;
    bytes += item.value.byteLength;
    if (bytes > 4096) {
      await reader.cancel();
      fail(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(item.value);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    fail(400, 'INVALID_REQUEST');
  }
}
function reply(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
async function beforeDeadline(invoke, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) fail(503, 'DIRECTORY_UNAVAILABLE');
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(invoke),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new DirectoryError(503, 'DIRECTORY_UNAVAILABLE')),
          remaining,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function mapBounded(values, limit, task) {
  const output = new Array(values.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, async () => {
      while (next < values.length) {
        const index = next++;
        output[index] = await task(values[index]);
      }
    }),
  );
  return output;
}
function classMetadata(value) {
  if (
    !value ||
    !Array.isArray(value.classes) ||
    !['verified', 'unassigned', 'needs-review'].includes(value.membershipStatus) ||
    value.classes.length > 50
  )
    fail(503, 'DIRECTORY_UNAVAILABLE');
  const ids = new Set(),
    classes = value.classes.map(item => {
      if (
        !pathSegment(item?.id) ||
        typeof item.name !== 'string' ||
        !item.name.trim() ||
        ids.has(item.id)
      )
        fail(503, 'DIRECTORY_UNAVAILABLE');
      ids.add(item.id);
      return { id: item.id, name: text(item.name, 80) };
    });
  if (
    (value.membershipStatus === 'verified' && !classes.length) ||
    (value.membershipStatus === 'unassigned' && classes.length)
  )
    fail(503, 'DIRECTORY_UNAVAILABLE');
  return { classes, membershipStatus: value.membershipStatus };
}
function compare(sort, direction) {
  const sign = direction === 'asc' ? 1 : -1;
  return (a, b) => {
    const primary =
      sort === 'role'
        ? ROLES.indexOf(a.role) - ROLES.indexOf(b.role)
        : sort === 'status'
          ? Number(a.disabled) - Number(b.disabled)
          : collator.compare(a[sort], b[sort]);
    return primary ? primary * sign : a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
  };
}

export function createAdminDirectoryHandler(
  deps,
  {
    ttlMs = 60_000,
    scanTimeoutMs = 8_000,
    maxUsers = 10_000,
    maxPages = 10,
    maxBytes = 4 * 1024 * 1024,
    metadataTimeoutMs = 8_000,
  } = {},
) {
  const now = deps.now || Date.now;
  // Account creation dates bind approval events to an Auth account, never to a reused UID.
  const accountCreated = new WeakMap();
  let cached = null,
    inflight = null,
    generation = 0;
  async function build(version) {
    const deadline = Date.now() + scanTimeoutMs,
      rows = [],
      uids = new Set(),
      cursors = new Set();
    let cursor,
      bytes = 2;
    for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
      const page = await beforeDeadline(() => deps.listUsers(1000, cursor), deadline);
      if (!page || !Array.isArray(page.users) || page.users.length > 1000)
        fail(503, 'DIRECTORY_UNAVAILABLE');
      for (const user of page.users) {
        const row = projectDirectoryUser(user);
        accountCreated.set(row, user.metadata?.creationTime);
        if (uids.has(row.uid) || rows.length >= maxUsers) fail(503, 'DIRECTORY_UNAVAILABLE');
        uids.add(row.uid);
        bytes += Buffer.byteLength(JSON.stringify(row), 'utf8') + 1;
        if (bytes > maxBytes) fail(503, 'DIRECTORY_UNAVAILABLE');
        rows.push(Object.freeze(row));
      }
      const next = page.pageToken;
      if (next === undefined || next === null || next === '') {
        rows.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
        const counts = {
          total: rows.length,
          student: 0,
          teacher: 0,
          admin: 0,
          pending: 0,
          other: 0,
          enabled: 0,
          disabled: 0,
        };
        for (const row of rows) {
          counts[row.role]++;
          counts[row.disabled ? 'disabled' : 'enabled']++;
        }
        const created = now(),
          result = Object.freeze({
            rows: Object.freeze(rows),
            counts: Object.freeze(counts),
            id: createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
            created,
            expires: created + ttlMs,
          });
        if (version !== generation) fail(503, 'DIRECTORY_UNAVAILABLE');
        cached = result;
        return result;
      }
      if (
        typeof next !== 'string' ||
        next.length > 4096 ||
        /[\u0000-\u001f\u007f]/.test(next) ||
        cursors.has(next) ||
        rows.length >= maxUsers
      )
        fail(503, 'DIRECTORY_UNAVAILABLE');
      cursors.add(next);
      cursor = next;
    }
    fail(503, 'DIRECTORY_UNAVAILABLE');
  }
  async function snapshot(refresh) {
    if (inflight) return inflight.promise;
    if (!refresh && cached && now() < cached.expires) return cached;
    cached = null;
    const version = ++generation,
      request = { version, promise: null };
    request.promise = build(version).finally(() => {
      if (inflight === request) inflight = null;
    });
    inflight = request;
    return request.promise;
  }
  async function checkAdmin(identity) {
    try {
      await requireCurrentAdmin(deps, identity);
    } catch (error) {
      if (error instanceof ApprovalError || error?.code === 'auth/user-not-found')
        fail(403, 'ADMIN_REQUIRED');
      throw error;
    }
  }
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, {
          status: 405,
          headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
        });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        fail(403, 'ADMIN_REQUIRED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) fail(401, 'AUTH_REQUIRED');
      let identity;
      try {
        identity = await deps.verifyToken(token);
      } catch (error) {
        fail(
          error?.status === 503 ? 503 : 401,
          error?.status === 503 ? 'ADMIN_NOT_CONFIGURED' : 'AUTH_REQUIRED',
        );
      }
      await checkAdmin(identity);
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        fail(400, 'INVALID_REQUEST');
      const options = input(await readBody(request)),
        current = await snapshot(options.refresh);
      if (!options.refresh && options.snapshotId && options.snapshotId !== current.id)
        fail(409, 'DIRECTORY_CHANGED');
      const onlyUnassigned = options.role === 'unassigned-student';
      const role = onlyUnassigned ? 'student' : options.role;
      let matches = current.rows
        .filter(
          row =>
            (role === 'all' || row.role === role) &&
            (options.status === 'all' || row.disabled === (options.status === 'disabled')) &&
            (!options.query ||
              normalized(row.displayName).includes(options.query) ||
              normalized(row.email).includes(options.query)),
        )
        .sort(compare(options.sort, options.direction));
      const deadline = Date.now() + metadataTimeoutMs;
      const lookup = async row =>
        !pathSegment(row.uid)
          ? { classes: [], membershipStatus: 'needs-review' }
          : classMetadata(
              await beforeDeadline(() => deps.readClasses(row.uid, row.role), deadline),
            );
      const metadata = new Map();
      // Filter before pagination. Unverified enrollments never count as unassigned.
      if (onlyUnassigned) {
        await mapBounded(matches, 8, async row => metadata.set(row, await lookup(row)));
        matches = matches.filter(row => metadata.get(row).membershipStatus === 'unassigned');
      }
      const filteredTotal = matches.length,
        pageCount = Math.max(1, Math.ceil(filteredTotal / options.pageSize));
      if (options.page > pageCount) fail(400, 'PAGE_OUT_OF_RANGE');
      const start = (options.page - 1) * options.pageSize,
        selected = matches.slice(start, start + options.pageSize);
      const users = await mapBounded(selected, 5, async row => ({
        ...row,
        ...(metadata.get(row) ?? (await lookup(row))),
      }));
      if (deps.readApprovals && selected.length) {
        const accounts = selected
          .filter(row => pathSegment(row.uid))
          .map(row => ({ uid: row.uid, creationTime: accountCreated.get(row) }));
        const approvals = await beforeDeadline(() => deps.readApprovals(accounts), deadline);
        for (const row of users) if (approvals.has(row.uid)) row.approval = approvals.get(row.uid);
      }
      let latest;
      try {
        latest = await deps.verifyToken(token);
      } catch (error) {
        fail(
          error?.status === 503 ? 503 : 401,
          error?.status === 503 ? 'ADMIN_NOT_CONFIGURED' : 'AUTH_REQUIRED',
        );
      }
      if (latest?.uid !== identity.uid || latest?.role !== identity.role)
        fail(403, 'ADMIN_REQUIRED');
      await checkAdmin(latest);
      if (now() >= current.expires) fail(409, 'DIRECTORY_EXPIRED');
      return reply(200, {
        users,
        counts: current.counts,
        filteredTotal,
        page: options.page,
        pageSize: options.pageSize,
        pageCount,
        snapshotId: current.id,
        asOf: new Date(current.created).toISOString(),
        expiresAt: new Date(current.expires).toISOString(),
        complete: true,
      });
    } catch (error) {
      if (error instanceof DirectoryError) return reply(error.status, { code: error.code });
      return reply(503, { code: 'DIRECTORY_UNAVAILABLE' });
    }
  };
}
