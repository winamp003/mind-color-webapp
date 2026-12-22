import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { createPhotoAnalysisHandler } from '../server/photo-analysis.mjs';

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
  return Buffer.from(
    jpeg.encode({ data: Buffer.alloc(width * height * 4, 240), width, height }, 80).data,
  );
}

function dataUrl(bytes) {
  return prefix + bytes.toString('base64');
}

function makeRequest(
  payload,
  { token = 'student-token', method = 'POST', headers = {}, signal } = {},
) {
  return new Request(photoUrl, {
    method,
    signal,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...headers,
    },
    ...(method === 'POST' ? { body: JSON.stringify(payload) } : {}),
  });
}

function providerResponse(description = approvedDescription) {
  return Response.json({
    status: 'completed',
    output: [
      {
        type: 'message',
        content: [{ type: 'output_text', text: JSON.stringify({ description }) }],
      },
    ],
  });
}

function setup(overrides = {}) {
  const calls = [];
  const quotaUids = [];
  const handler = createPhotoAnalysisHandler({
    env,
    verifyToken: async () => ({ uid: 'test-student', role: 'student' }),
    consumeQuota: async uid => {
      quotaUids.push(uid);
    },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return providerResponse();
    },
    ...overrides,
  });
  return { handler, calls, quotaUids };
}

function consentedPhoto(bytes = makeJpeg()) {
  return { image: dataUrl(bytes), consent: true };
}

test('photo analysis requires same-origin POST, authorized student and separate consent', async () => {
  const valid = consentedPhoto();
  const { handler, calls, quotaUids } = setup();
  assert.equal((await handler(makeRequest(valid, { token: null }))).status, 401);
  assert.equal((await handler(makeRequest(valid, { method: 'GET' }))).status, 405);
  assert.equal(
    (await handler(makeRequest(valid, { headers: { Origin: 'https://other.test' } }))).status,
    403,
  );
  assert.equal(
    (await handler(makeRequest(valid, { headers: { 'Sec-Fetch-Site': 'cross-site' } }))).status,
    403,
  );
  assert.equal((await handler(makeRequest({ ...valid, consent: false }))).status, 400);
  assert.equal(
    (await handler(makeRequest({ ...valid, record: 'private fixture record' }))).status,
    400,
  );
  assert.equal(
    (await handler(makeRequest({ ...valid, photoName: 'private-fixture.jpg' }))).status,
    400,
  );
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);

  const teacher = setup({ verifyToken: async () => ({ uid: 'test-teacher', role: 'teacher' }) });
  assert.equal((await teacher.handler(makeRequest(valid))).status, 403);
  assert.equal(teacher.calls.length, 0);
  const expired = setup({
    verifyToken: async () => {
      throw Error('private token error');
    },
  });
  const rejected = await expired.handler(makeRequest(valid));
  assert.equal(rejected.status, 401);
  assert.ok(!(await rejected.text()).includes('private token error'));
  assert.equal(expired.calls.length, 0);
});

test('malformed, spoofed and oversized image input does not consume quota or reach OpenAI', async () => {
  const { handler, calls, quotaUids } = setup();
  const jpegBytes = makeJpeg();
  const scan = jpegBytes.indexOf(Buffer.from([0xff, 0xda]));
  assert.ok(scan > 0, 'Fixture has an actual JPEG scan');
  const scanData = scan + 2 + jpegBytes.readUInt16BE(scan + 2);
  const truncatedScan = Buffer.concat([
    jpegBytes.subarray(0, scanData + 1),
    Buffer.from([0xff, 0xd9]),
  ]);
  for (const image of [
    'data:image/png;base64,iVBORw0KGgo=',
    prefix + 'dGhpcyBpcyBub3QgYSBqcGVn',
    prefix + '%%%=',
    dataUrl(truncatedScan),
    dataUrl(makeJpeg(1101, 1)),
  ]) {
    assert.equal((await handler(makeRequest({ image, consent: true }))).status, 400);
  }
  const large = prefix + 'A'.repeat(1_800_100);
  assert.equal((await handler(makeRequest({ image: large, consent: true }))).status, 413);
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);
});

test('OpenAI receives a decoded and re-encoded image with no source metadata or unrelated student data', async () => {
  const marker = Buffer.from('fixture-private-camera-comment');
  const commentHeader = Buffer.alloc(4);
  commentHeader.writeUInt16BE(0xfffe);
  commentHeader.writeUInt16BE(marker.length + 2, 2);
  const original = makeJpeg();
  const tagged = Buffer.concat([
    original.subarray(0, 2),
    commentHeader,
    marker,
    original.subarray(2),
  ]);
  const { handler, calls, quotaUids } = setup();
  const response = await handler(makeRequest(consentedPhoto(tagged)));
  assert.equal(response.status, 200);
  const { observation, ...payload } = await response.json();
  assert.deepEqual(payload, { description: approvedDescription });
  assert.equal(observation.feature, 'photo-analysis');
  assert.equal(observation.apiAttemptCount, 1);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(quotaUids, ['test-student']);
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(options.method, 'POST');
  const body = JSON.parse(options.body);
  assert.equal(body.model, env.OPENAI_MODEL);
  assert.match(body.instructions, /직접 볼 수 있는 사물, 풍경, 장면, 행동/);
  assert.match(
    body.instructions,
    /얼굴, 외모, 표정, 색깔로 감정, 성격, 능력이나 정신건강 상태를 추정하거나 진단하지 마세요/,
  );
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
    [
      jpeg.decode(normalized, { tolerantDecoding: false }).width,
      jpeg.decode(normalized, { tolerantDecoding: false }).height,
    ],
    [8, 8],
  );
  assert.equal(options.body.includes('test-student'), false);
  assert.equal(options.body.includes('student-token'), false);
  assert.equal(options.body.includes(env.OPENAI_API_KEY), false);
});

test('scene descriptions can include visible actions but cannot interpret the learner or ask questions', async () => {
  const scene = '나무 사이로 두 개의 도로가 보여요. 두 사람이 파란 우산을 쓰고 길을 걷고 있어요.';
  const allowed = setup({ fetchImpl: async () => providerResponse(scene) });
  const response = await allowed.handler(makeRequest(consentedPhoto()));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).description, scene);
  for (const description of [
    '얼굴을 보니 힘든 하루를 보낸 것 같아요.',
    '외모로 보면 공부를 잘할 것 같아요.',
    '웃는 표정에서 여유가 보여요.',
    '빨간색은 학생의 숨겨진 분노를 상징해요.',
    '파란 벽을 보면 차분한 상태예요.',
    '혼자 있는 모습에서 정신 건강 문제를 의심할 수 있어요.',
    '정리된 책상으로 보아 집중력이 높아요.',
    '촬영자가 스트레스를 받고 있나 봐요.',
    '그림자에 슬 픔이 담겨 있어요.',
    '이 사진을 왜 골랐나요？',
  ]) {
    const blocked = setup({ fetchImpl: async () => providerResponse(description) });
    const result = await blocked.handler(makeRequest(consentedPhoto()));
    assert.equal(result.status, 502);
    const payload = await result.json();
    assert.equal(payload.error.code, 'INVALID_AI_OUTPUT');
    assert.equal(payload.description, undefined);
    assert.equal(JSON.stringify(payload).includes(description), false);
  }
});

test('provider failures and descriptions that infer emotion or reveal identity stay out of the result', async () => {
  for (const bad of [
    '사진 속 사람은 우울해 보여요.',
    '학교 이름은 하늘고등학교예요.',
    '',
    '가'.repeat(241),
  ]) {
    const { handler } = setup({ fetchImpl: async () => providerResponse(bad) });
    const response = await handler(makeRequest(consentedPhoto()));
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.description, undefined);
    assert.ok(body.error?.code);
    assert.ok(body.error?.message);
  }
  const rejected = setup({
    fetchImpl: async () =>
      Response.json({ error: { message: 'fixture-private-provider-data' } }, { status: 429 }),
  });
  const response = await rejected.handler(makeRequest(consentedPhoto()));
  assert.equal(response.status, 429);
  assert.ok(!(await response.text()).includes('fixture-private-provider-data'));
});

test('JPEG boundaries reject concatenated images, disguised trailers and malformed segments before quota use', async () => {
  const original = makeJpeg();
  const shortSegment = Buffer.from(original);
  shortSegment.writeUInt16BE(1, 4);
  const oversizedSegment = Buffer.from(original);
  oversizedSegment.writeUInt16BE(0xffff, 4);
  const frameStart = original.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(frameStart > 0);
  const frameEnd = frameStart + 2 + original.readUInt16BE(frameStart + 2);
  const duplicateFrame = Buffer.concat([
    original.subarray(0, frameEnd),
    original.subarray(frameStart, frameEnd),
    original.subarray(frameEnd),
  ]);
  const samples = [
    Buffer.concat([original, original]),
    Buffer.concat([original, Buffer.from('fixture-non-image-trailer'), Buffer.from([0xff, 0xd9])]),
    shortSegment,
    oversizedSegment,
    duplicateFrame,
    Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  ];
  const { handler, calls, quotaUids } = setup();
  for (const sample of samples) {
    const response = await handler(makeRequest(consentedPhoto(sample)));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'INVALID_IMAGE');
  }
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);
});

test('decoded dimensions are bounded independently of encoded file size and valid edge dimensions survive reencoding', async () => {
  const original = makeJpeg(),
    frame = original.indexOf(Buffer.from([0xff, 0xc0]));
  const { handler, calls, quotaUids } = setup();
  for (const [width, height] of [
    [0, 8],
    [8, 0],
    [1101, 8],
    [8, 1101],
    [65535, 65535],
  ]) {
    const forged = Buffer.from(original);
    forged.writeUInt16BE(height, frame + 5);
    forged.writeUInt16BE(width, frame + 7);
    assert.equal((await handler(makeRequest(consentedPhoto(forged)))).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);
  for (const [width, height] of [
    [1100, 1],
    [1, 1100],
  ]) {
    assert.equal((await handler(makeRequest(consentedPhoto(makeJpeg(width, height))))).status, 200);
    const payload = JSON.parse(calls.at(-1).options.body),
      image = payload.input[0].content[0].image_url;
    const decoded = jpeg.decode(Buffer.from(image.slice(prefix.length), 'base64'), {
      tolerantDecoding: false,
    });
    assert.deepEqual([decoded.width, decoded.height], [width, height]);
  }
});

function metadataSegment(marker, payload) {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(0xff00 | marker);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

test('EXIF with a GPS IFD, XMP, IPTC and comments are removed from the actual provider image', async () => {
  const tiff = Buffer.alloc(44);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(1, 28);
  tiff.writeUInt16LE(2, 30);
  tiff.writeUInt32LE(2, 32);
  tiff.write('N\0', 36, 'ascii');
  const markers = [
    'fixture-exif-camera-metadata',
    'fixture-xmp-location-metadata',
    'fixture-iptc-photographer',
    'fixture-photo-comment',
  ];
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff, Buffer.from(markers[0])]);
  const original = makeJpeg(),
    tagged = Buffer.concat([
      original.subarray(0, 2),
      metadataSegment(0xe1, exif),
      metadataSegment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0' + markers[1])),
      metadataSegment(0xed, Buffer.from('Photoshop 3.0\0' + markers[2])),
      // An EOI byte sequence inside a length-delimited comment is metadata, not the image boundary.
      metadataSegment(0xfe, Buffer.concat([Buffer.from(markers[3]), Buffer.from([0xff, 0xd9])])),
      original.subarray(2),
    ]);
  const { handler, calls } = setup();
  assert.equal((await handler(makeRequest(consentedPhoto(tagged)))).status, 200);
  const payload = JSON.parse(calls[0].options.body),
    normalized = Buffer.from(payload.input[0].content[0].image_url.slice(prefix.length), 'base64');
  for (const marker of markers) assert.equal(normalized.includes(Buffer.from(marker)), false);
  assert.equal(normalized.includes(Buffer.from('Exif\0\0', 'ascii')), false);
  assert.equal(jpeg.decode(normalized, { tolerantDecoding: false }).exifBuffer, undefined);
  assert.deepEqual([jpeg.decode(normalized).width, jpeg.decode(normalized).height], [8, 8]);
});

test('streamed body size is enforced without trusting a missing Content-Length header', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(1_000_000));
      controller.enqueue(new Uint8Array(1_000_000));
    },
    cancel() {
      cancelled = true;
    },
  });
  const { handler, calls, quotaUids } = setup();
  const request = new Request(photoUrl, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer student-token',
    },
    body,
    duplex: 'half',
  });
  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal(cancelled, true);
  assert.equal(calls.length, 0);
  assert.equal(quotaUids.length, 0);
});

test('only explicit boolean consent and a current student identity can authorize image transmission', async () => {
  for (const consent of [undefined, null, false, 1, 'true']) {
    const { handler, calls, quotaUids } = setup();
    assert.equal((await handler(makeRequest({ image: dataUrl(makeJpeg()), consent }))).status, 400);
    assert.equal(calls.length, 0);
    assert.equal(quotaUids.length, 0);
  }
  for (const identity of [
    { uid: 'test-admin', role: 'admin' },
    { uid: 'test-unapproved' },
    { role: 'student' },
  ]) {
    const { handler, calls, quotaUids } = setup({ verifyToken: async () => identity });
    assert.equal((await handler(makeRequest(consentedPhoto()))).status, 403);
    assert.equal(calls.length, 0);
    assert.equal(quotaUids.length, 0);
  }
  const unconfigured = setup({ env: { OPENAI_MODEL: 'gpt-6-luna' } });
  assert.equal((await unconfigured.handler(makeRequest(consentedPhoto()))).status, 503);
  assert.equal(unconfigured.calls.length, 0);
  assert.equal(unconfigured.quotaUids.length, 0);
});

test('provider HTTP and JSON failures never expose upstream bodies or a partial description', async () => {
  for (const status of [401, 403, 404, 429, 500]) {
    let attempts = 0;
    const { handler } = setup({
      fetchImpl: async () => {
        attempts++;
        return Response.json(
          { error: { message: 'fixture-private-upstream-content' } },
          { status },
        );
      },
    });
    const response = await handler(makeRequest(consentedPhoto())),
      text = await response.text();
    assert.equal(
      response.status,
      status === 429 ? 429 : [401, 403, 404].includes(status) ? 503 : 502,
    );
    assert.equal(text.includes('fixture-private-upstream-content'), false);
    assert.equal(text.includes('description'), false);
    assert.equal(attempts, 1);
  }
  const { handler } = setup({
    fetchImpl: async () => new Response('fixture-private-invalid-json', { status: 200 }),
  });
  const response = await handler(makeRequest(consentedPhoto()));
  assert.equal(response.status, 502);
  assert.equal((await response.text()).includes('fixture-private-invalid-json'), false);
});

test('request cancellation after provider completion or during body parsing discards late descriptions', async () => {
  for (const duringJson of [false, true]) {
    const controller = new AbortController();
    const { handler } = setup({
      fetchImpl: async () => {
        if (!duringJson) {
          controller.abort();
          return providerResponse();
        }
        return {
          status: 200,
          ok: true,
          json: async () => {
            controller.abort();
            return await providerResponse().json();
          },
        };
      },
    });
    const response = await handler(makeRequest(consentedPhoto(), { signal: controller.signal }));
    assert.equal(response.status, 502);
    const result = await response.json();
    assert.equal(result.error.code, 'AI_UNAVAILABLE');
    assert.equal(result.description, undefined);
  }
});

test('provider timeout aborts a stalled request once and keeps its private error out of the response', async () => {
  let attempts = 0,
    aborted = false;
  const { handler } = setup({
    providerTimeoutMs: 10,
    fetchImpl: async (_url, options) => {
      attempts++;
      return await new Promise((resolve, reject) => {
        const fallback = setTimeout(() => resolve(providerResponse()), 1000);
        options.signal.addEventListener(
          'abort',
          () => {
            aborted = true;
            clearTimeout(fallback);
            reject(Error('fixture-private-timeout-detail'));
          },
          { once: true },
        );
      });
    },
  });
  const response = await handler(makeRequest(consentedPhoto()));
  assert.equal(response.status, 502);
  assert.equal(attempts, 1);
  assert.equal(aborted, true);
  const text = await response.text();
  assert.equal(text.includes('fixture-private-timeout-detail'), false);
  assert.equal(text.includes('description'), false);
});

test('a revoked, changed or nonstudent session cannot receive a completed description', async () => {
  for (const mode of ['revoked', 'changed-uid', 'changed-role']) {
    let reads = 0;
    const { handler } = setup({
      verifyToken: async () => {
        reads++;
        if (reads === 1) return { uid: 'test-student', role: 'student' };
        if (mode === 'revoked') throw Error('fixture-private-revocation-detail');
        return {
          uid: mode === 'changed-uid' ? 'test-other' : 'test-student',
          role: mode === 'changed-role' ? 'teacher' : 'student',
        };
      },
    });
    const response = await handler(makeRequest(consentedPhoto()));
    assert.equal(response.status, mode === 'revoked' ? 401 : 403);
    const result = await response.json();
    assert.equal(result.description, undefined);
    assert.equal(reads, 2);
  }
});

test('photo success and failure emit no console logs and pass only identity metadata to the usage counter', async () => {
  const logged = [],
    quota = [];
  const saved = Object.fromEntries(
    ['log', 'warn', 'error', 'info', 'debug'].map(key => [key, console[key]]),
  );
  try {
    for (const key of Object.keys(saved))
      console[key] = () => {
        logged.push(key);
      };
    const good = setup({
      consumeQuota: async (...args) => {
        quota.push(args);
      },
    });
    assert.equal((await good.handler(makeRequest(consentedPhoto()))).status, 200);
    const bad = setup({
      fetchImpl: async () => {
        throw Error('fixture-private-network-detail');
      },
    });
    assert.equal((await bad.handler(makeRequest(consentedPhoto()))).status, 502);
  } finally {
    for (const [key, value] of Object.entries(saved)) console[key] = value;
  }
  assert.deepEqual(logged, []);
  assert.deepEqual(quota, [['test-student', undefined, { uid: 'test-student', role: 'student' }]]);
});
