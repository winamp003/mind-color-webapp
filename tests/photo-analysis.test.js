import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {createPhotoAnalysisHandler} from '../server/photo-analysis.mjs';

const origin = 'http://localhost:8888';
const photoUrl = origin + '/.netlify/functions/photo-analyze';
const prefix = 'data:image/jpeg;base64,';
const approvedDescription = '파란색 컵이 나무 테이블 위에 놓여 있어요.';
const env = {
  OPENAI_API_KEY: 'fixture-no-real-key',
  OPENAI_MODEL: 'gpt-6-luna',
  CHAT_SESSION_SECRET: 'fixture-session-secret-at-least-32-bytes',
};

function makeJpeg(width = 8, height = 8) {
  return Buffer.from(jpeg.encode({data: Buffer.alloc(width * height * 4, 240), width, height}, 80).data);
}

function dataUrl(bytes) {
  return prefix + bytes.toString('base64');
}

function makeRequest(payload, {token = 'student-token', method = 'POST', headers = {}} = {}) {
  return new Request(photoUrl, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token ? {Authorization: 'Bearer ' + token} : {}),
      ...headers,
    },
    ...(method === 'POST' ? {body: JSON.stringify(payload)} : {}),
  });
}

function providerResponse(description = approvedDescription) {
  return Response.json({
    status: 'completed',
    output: [{
      type: 'message',
      content: [{type: 'output_text', text: JSON.stringify({description})}],
    }],
  });
}

function setup(overrides = {}) {
  const calls = [];
  const quotaUids = [];
  const handler = createPhotoAnalysisHandler({
    env,
    verifyToken: async () => ({uid: 'test-student', role: 'student'}),
    consumeQuota: async uid => { quotaUids.push(uid); },
    fetchImpl: async (url, options) => {
      calls.push({url, options});
      return providerResponse();
    },
    ...overrides,
  });
  return {handler, calls, quotaUids};
}

function consentedPhoto(bytes = makeJpeg()) {
  return {image: dataUrl(bytes), consent: true};
}

test('photo analysis requires same-origin POST, authorized student and separate consent', async () => {
  const valid = consentedPhoto();
  const {handler, calls, quotaUids} = setup();
  assert.equal((await handler(makeRequest(valid, {token: null}))).status, 401);
  assert.equal((await handler(makeRequest(valid, {method: 'GET'}))).status, 405);
  assert.equal((await handler(makeRequest(valid, {headers: {Origin: 'https://other.test'}}))).status, 403);
  assert.equal((await handler(makeRequest(valid, {headers: {'Sec-Fetch-Site': 'cross-site'}}))).status, 403);
  assert.equal((await handler(makeRequest({...valid, consent: false}))).status, 400);
  assert.equal((await handler(makeRequest({...valid, record: 'private fixture record'}))).status, 400);
  assert.equal((await handler(makeRequest({...valid, photoName: 'private-fixture.jpg'}))).status, 400);
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);

  const teacher = setup({verifyToken: async () => ({uid: 'test-teacher', role: 'teacher'})});
  assert.equal((await teacher.handler(makeRequest(valid))).status, 403);
  assert.equal(teacher.calls.length, 0);
  const expired = setup({verifyToken: async () => { throw Error('private token error'); }});
  const rejected = await expired.handler(makeRequest(valid));
  assert.equal(rejected.status, 401);
  assert.ok(!(await rejected.text()).includes('private token error'));
  assert.equal(expired.calls.length, 0);
});

test('malformed, spoofed and oversized image input does not consume quota or reach OpenAI', async () => {
  const {handler, calls, quotaUids} = setup();
  const jpegBytes = makeJpeg();
  const scan = jpegBytes.indexOf(Buffer.from([0xff, 0xda]));
  assert.ok(scan > 0, 'Fixture has an actual JPEG scan');
  const scanData = scan + 2 + jpegBytes.readUInt16BE(scan + 2);
  const truncatedScan = Buffer.concat([jpegBytes.subarray(0, scanData + 1), Buffer.from([0xff, 0xd9])]);
  for (const image of [
    'data:image/png;base64,iVBORw0KGgo=',
    prefix + 'dGhpcyBpcyBub3QgYSBqcGVn',
    prefix + '%%%=',
    dataUrl(truncatedScan),
    dataUrl(makeJpeg(1101, 1)),
  ]) {
    assert.equal((await handler(makeRequest({image, consent: true}))).status, 400);
  }
  const large = prefix + 'A'.repeat(1_800_100);
  assert.equal((await handler(makeRequest({image: large, consent: true}))).status, 413);
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);
});

test('OpenAI receives a decoded and re-encoded image with no source metadata or unrelated student data', async () => {
  const marker = Buffer.from('fixture-private-camera-comment');
  const commentHeader = Buffer.alloc(4);
  commentHeader.writeUInt16BE(0xfffe);
  commentHeader.writeUInt16BE(marker.length + 2, 2);
  const original = makeJpeg();
  const tagged = Buffer.concat([original.subarray(0, 2), commentHeader, marker, original.subarray(2)]);
  const {handler, calls, quotaUids} = setup();
  const response = await handler(makeRequest(consentedPhoto(tagged)));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {description: approvedDescription});
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(quotaUids, ['test-student']);
  assert.equal(calls.length, 1);
  const [{url, options}] = calls;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(options.method, 'POST');
  const body = JSON.parse(options.body);
  assert.equal(body.model, env.OPENAI_MODEL);
  assert.equal(body.store, false);
  assert.equal(body.text.format.type, 'json_schema');
  assert.equal(body.text.format.strict, true);
  assert.deepEqual(body.text.format.schema.required, ['description']);
  assert.equal(body.tools, undefined);
  const image = body.input.flatMap(turn => turn.content).find(item => item.type === 'input_image');
  assert.ok(image?.image_url.startsWith(prefix));
  const normalized = Buffer.from(image.image_url.slice(prefix.length), 'base64');
  assert.equal(normalized.includes(marker), false);
  assert.deepEqual(
    [jpeg.decode(normalized, {tolerantDecoding: false}).width, jpeg.decode(normalized, {tolerantDecoding: false}).height],
    [8, 8],
  );
  assert.equal(options.body.includes('test-student'), false);
  assert.equal(options.body.includes('student-token'), false);
  assert.equal(options.body.includes(env.OPENAI_API_KEY), false);
});

test('provider failures and descriptions that infer emotion or reveal identity stay out of the result', async () => {
  for (const bad of ['사진 속 사람은 우울해 보여요.', '학교 이름은 하늘고등학교예요.', '', '가'.repeat(241)]) {
    const {handler} = setup({fetchImpl: async () => providerResponse(bad)});
    const response = await handler(makeRequest(consentedPhoto()));
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.description, undefined);
    assert.ok(body.error?.code);
    assert.ok(body.error?.message);
  }
  const rejected = setup({
    fetchImpl: async () => Response.json({error: {message: 'fixture-private-provider-data'}}, {status: 429}),
  });
  const response = await rejected.handler(makeRequest(consentedPhoto()));
  assert.equal(response.status, 429);
  assert.ok(!(await response.text()).includes('fixture-private-provider-data'));
});
