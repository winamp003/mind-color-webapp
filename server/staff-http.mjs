// Same-origin JSON endpoint shell shared by the staff administration and staff access servers.
// The body is validated before any account read; authorization is checked again before replying.
import { ClassManagementError, classFail } from './class-management-core.mjs';

export function staffReply(status, data) {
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
export function createStaffHandler({ authorize, input, run, unavailable, limit = 16384 }) {
  return async request => {
    try {
      if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        classFail(403, 'NOT_ALLOWED');
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,6000})$/)?.[1];
      if (!token) classFail(401, 'AUTH_REQUIRED');
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        classFail(400, 'INVALID_REQUEST');
      if (Number(request.headers.get('content-length')) > limit)
        classFail(413, 'REQUEST_TOO_LARGE');
      const reader = request.body?.getReader();
      if (!reader) classFail(400, 'INVALID_REQUEST');
      const chunks = [];
      let size = 0;
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > limit) {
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
      const actor = await authorize(token);
      const result = await run(actor, body, token);
      await authorize(token);
      return staffReply(200, result);
    } catch (error) {
      if (error instanceof ClassManagementError)
        return staffReply(error.status, { code: error.code });
      if (error?.status === 401) return staffReply(401, { code: 'AUTH_REQUIRED' });
      if (error?.status === 403) return staffReply(403, { code: 'NOT_ALLOWED' });
      // Upstream messages, record content and identifiers never leave the server.
      return staffReply(503, { code: unavailable });
    }
  };
}
// Strict object shape for request bodies.
export function shape(value, allowed) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !allowed.includes(key))
  )
    classFail(400, 'INVALID_REQUEST');
  return value;
}
export const validId = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\\\u0000-\u001f\u007f]/.test(value) &&
  !['.', '..'].includes(value);
export const uuid = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
