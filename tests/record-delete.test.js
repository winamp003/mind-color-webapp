import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecordDeleteHandler, RecordDeleteError } from '../server/record-delete.mjs';
import { deletePrivateRecord } from '../src/record-delete.js';

const makeRequest = (body = { recordId: 'record-one' }, headers = {}) =>
  new Request('https://example.test/.netlify/functions/record-delete', {
    method: 'POST',
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: 'Bearer synthetic-token',
      ...headers,
    },
    body: JSON.stringify(body),
  });

test('verified students delete only the UID-bound record and duplicate deletion is idempotent', async () => {
  const calls = [];
  const handler = createRecordDeleteHandler({
    verifyToken: async () => ({ uid: 'student-a', role: 'student' }),
    deleteRecord: async input => {
      calls.push(input);
      return { alreadyDeleted: calls.length > 1 };
    },
  });
  const first = await handler(makeRequest()),
    second = await handler(makeRequest());
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { deleted: true, alreadyDeleted: false });
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { deleted: true, alreadyDeleted: true });
  assert.deepEqual(calls, [
    { uid: 'student-a', recordId: 'record-one' },
    { uid: 'student-a', recordId: 'record-one' },
  ]);
});

test('anonymous, staff, cross-origin and undeclared inputs never reach record deletion', async () => {
  let deletes = 0;
  const dependencies = {
    deleteRecord: async () => {
      deletes++;
      return {};
    },
  };
  const anonymous = createRecordDeleteHandler({
    ...dependencies,
    verifyToken: async () => {
      throw Error('invalid');
    },
  });
  assert.equal((await anonymous(makeRequest())).status, 401);
  const teacher = createRecordDeleteHandler({
    ...dependencies,
    verifyToken: async () => ({ uid: 'teacher-a', role: 'teacher' }),
  });
  assert.equal((await teacher(makeRequest())).status, 403);
  const student = createRecordDeleteHandler({
    ...dependencies,
    verifyToken: async () => ({ uid: 'student-a', role: 'student' }),
  });
  assert.equal(
    (await student(makeRequest({ recordId: 'record-one', uid: 'student-b' }))).status,
    400,
  );
  assert.equal(
    (await student(makeRequest(undefined, { Origin: 'https://attacker.test' }))).status,
    403,
  );
  assert.equal(deletes, 0);
});

test('a body over 2048 bytes is refused even when sent in chunks without Content-Length', async () => {
  let deletes = 0;
  const handler = createRecordDeleteHandler({
    verifyToken: async () => ({ uid: 'student-a', role: 'student' }),
    deleteRecord: async () => {
      deletes++;
      return {};
    },
  });
  const chunked = parts =>
    new Request('https://example.test/.netlify/functions/record-delete', {
      method: 'POST',
      headers: {
        Origin: 'https://example.test',
        'Content-Type': 'application/json',
        Authorization: 'Bearer synthetic-token',
      },
      body: new ReadableStream({
        start(controller) {
          for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
          controller.close();
        },
      }),
      duplex: 'half',
    });
  const padded = '{"recordId":"record-one"' + ' '.repeat(2100) + '}';
  const oversized = await handler(chunked([padded.slice(0, 1000), padded.slice(1000)]));
  assert.equal(oversized.status, 400);
  assert.equal((await oversized.json()).error.code, 'INVALID_REQUEST');
  assert.equal(deletes, 0);
  const small = await handler(chunked(['{"recordId":', '"record-one"}']));
  assert.equal(small.status, 200);
  assert.equal(deletes, 1);
});

test('active visibility returns a bounded withdrawal error without deleting history', async () => {
  const handler = createRecordDeleteHandler({
    verifyToken: async () => ({ uid: 'student-a', role: 'student' }),
    deleteRecord: async () => {
      throw new RecordDeleteError(409, 'WITHDRAW_REQUIRED');
    },
  });
  const response = await handler(makeRequest());
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.error.code, 'WITHDRAW_REQUIRED');
  assert.equal(JSON.stringify(body).includes('record-one'), false);
});

test('client deletion uses the fixed same-origin route and masks transport failures', async () => {
  let observed;
  const result = await deletePrivateRecord({
    recordId: 'record-one',
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      observed = { url, options };
      return Response.json({ deleted: true, alreadyDeleted: false });
    },
    provider: 'netlify',
  });
  assert.deepEqual(result, { deleted: true, alreadyDeleted: false });
  assert.equal(observed.url, '/.netlify/functions/record-delete');
  assert.deepEqual(JSON.parse(observed.options.body), { recordId: 'record-one' });
  assert.equal(observed.options.headers.Authorization, 'Bearer synthetic-token');
  await assert.rejects(
    () =>
      deletePrivateRecord({
        recordId: 'record-one',
        getToken: async () => 'synthetic-token',
        fetchImpl: async () => {
          throw Error('raw network secret');
        },
        provider: 'netlify',
      }),
    error => error.message === '기록을 삭제하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
  );
});
