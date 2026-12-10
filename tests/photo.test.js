import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { readPhoto, inspectPhoto, PHOTO_MAX_BYTES, PHOTO_MAX_PIXELS } from '../src/photo.js';

function png(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
function file(bytes, type = 'image/png') {
  return new File([bytes], 'synthetic-photo.png', { type });
}
function browser(
  t,
  {
    width = 1600,
    height = 1000,
    decodeError = false,
    context = true,
    result = 'data:image/jpeg;base64,c3ludGhldGlj',
    pending = false,
  } = {},
) {
  const originalImage = globalThis.Image,
    originalDocument = globalThis.document;
  const counts = { created: 0, revoked: 0, decoded: 0, exported: null };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => (context ? { fillRect() {}, drawImage() {} } : null),
    toDataURL(type, quality) {
      counts.exported = { type, quality, width: this.width, height: this.height };
      return result;
    },
  };
  let image;
  globalThis.Image = class {
    constructor() {
      image = this;
      this.naturalWidth = width;
      this.naturalHeight = height;
    }
    decode() {
      counts.decoded++;
      return pending
        ? new Promise(() => {})
        : decodeError
          ? Promise.reject(Error('Synthetic decode failure'))
          : Promise.resolve();
    }
  };
  globalThis.document = {
    createElement: type => {
      assert.equal(type, 'canvas');
      return canvas;
    },
  };
  t.mock.method(URL, 'createObjectURL', () => {
    counts.created++;
    return 'blob:synthetic';
  });
  t.mock.method(URL, 'revokeObjectURL', url => {
    assert.equal(url, 'blob:synthetic');
    counts.revoked++;
  });
  t.after(() => {
    if (originalImage === undefined) delete globalThis.Image;
    else globalThis.Image = originalImage;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  return {
    counts,
    canvas,
    get image() {
      return image;
    },
  };
}
test('photo headers recognize JPEG, PNG and all three WebP dimension encodings', () => {
  assert.deepEqual(inspectPhoto(png(1200, 800)), { type: 'image/png', width: 1200, height: 800 });
  const encoded = jpeg.encode({ data: Buffer.alloc(12 * 8 * 4), width: 12, height: 8 }, 80).data;
  assert.deepEqual(inspectPhoto(encoded), { type: 'image/jpeg', width: 12, height: 8 });
  for (const kind of ['VP8 ', 'VP8L', 'VP8X']) {
    const bytes = Buffer.alloc(30);
    bytes.write('RIFF');
    bytes.writeUInt32LE(22, 4);
    bytes.write('WEBP', 8);
    bytes.write(kind, 12);
    if (kind === 'VP8 ') {
      bytes.set([157, 1, 42], 23);
      bytes.writeUInt16LE(10, 26);
      bytes.writeUInt16LE(8, 28);
    }
    if (kind === 'VP8L') {
      bytes[20] = 47;
      bytes.writeUInt32LE(9 | (7 << 14), 21);
    }
    if (kind === 'VP8X') {
      bytes[24] = 9;
      bytes[27] = 7;
    }
    assert.deepEqual(inspectPhoto(bytes), { type: 'image/webp', width: 10, height: 8 });
  }
});
test('unsupported, empty and oversized sources are rejected without creating a bitmap or URL', async t => {
  const b = browser(t);
  await assert.rejects(() => readPhoto(file(Buffer.from('heic'), 'image/heic')), /HEIC/);
  await assert.rejects(() => readPhoto(file(Buffer.alloc(0))), /8MB/);
  await assert.rejects(() => readPhoto(file(Buffer.alloc(PHOTO_MAX_BYTES + 1))), /8MB/);
  assert.equal(b.counts.created, 0);
  assert.equal(b.counts.decoded, 0);
});
test('a supported MIME cannot disguise text, SVG or a mismatched image header', async t => {
  const b = browser(t);
  for (const source of [
    file(Buffer.from('<svg/>')),
    file(png(2, 2), 'image/jpeg'),
    file(Buffer.from('synthetic text'), ''),
  ])
    await assert.rejects(() => readPhoto(source));
  assert.equal(b.counts.created, 0);
});
test('source pixel and side limits are enforced before decode', async t => {
  const b = browser(t);
  assert.equal(PHOTO_MAX_PIXELS, 32_000_000);
  for (const [width, height] of [
    [6000, 6000],
    [16385, 1],
    [0, 10],
  ])
    await assert.rejects(() => readPhoto(file(png(width, height))), /화소/);
  assert.equal(b.counts.created, 0);
  assert.equal(b.counts.decoded, 0);
});
test('empty MIME is accepted only with a supported actual image header', async t => {
  const b = browser(t);
  await readPhoto(file(png(2, 2), ''));
  assert.equal(b.counts.decoded, 1);
  assert.equal(b.counts.revoked, 1);
});
test('canvas keeps aspect ratio and JPEG quality, then releases bitmap, canvas and object URL', async t => {
  const b = browser(t);
  const value = await readPhoto(file(png(1600, 1000)));
  assert.equal(value.photoName, 'synthetic-photo.png');
  assert.deepEqual(b.counts.exported, {
    type: 'image/jpeg',
    quality: 0.8,
    width: 1100,
    height: 688,
  });
  assert.equal(b.counts.revoked, 1);
  assert.equal(b.image.src, '');
  assert.equal(b.canvas.width, 1);
  assert.equal(b.canvas.height, 1);
});
test('small portrait images are not enlarged', async t => {
  const b = browser(t, { width: 16, height: 24 });
  await readPhoto(file(png(16, 24)));
  assert.deepEqual(b.counts.exported, { type: 'image/jpeg', quality: 0.8, width: 16, height: 24 });
});
test('native decode errors release the URL and expose a safe error', async t => {
  const b = browser(t, { decodeError: true });
  await assert.rejects(() => readPhoto(file(png(2, 2))), /사진을 준비하지 못했어요/);
  assert.equal(b.counts.revoked, 1);
  assert.equal(b.image.src, '');
});
test('canvas failures and output overflow still release temporary resources', async t => {
  const b = browser(t, { result: 'data:image/jpeg;base64,' + 'A'.repeat(1_800_000) });
  await assert.rejects(() => readPhoto(file(png(2, 2))));
  assert.equal(b.counts.revoked, 1);
  assert.equal(b.canvas.width, 1);
});
test('a native decode that never settles times out and releases its source', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = browser(t, { pending: true });
  const processing = readPhoto(file(png(2, 2)));
  const rejected = assert.rejects(processing, /사진을 준비하지 못했어요/);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(10_000);
  await rejected;
  assert.equal(b.counts.revoked, 1);
  assert.equal(b.image.src, '');
});

test('cancellation releases the URL immediately even when native decoding remains pending', async t => {
  const b = browser(t, { pending: true }),
    controller = new AbortController();
  const processing = readPhoto(file(png(2, 2)), { signal: controller.signal });
  const rejected = assert.rejects(processing);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await rejected;
  assert.equal(b.counts.revoked, 1);
  assert.equal(b.image.src, '');
  assert.equal(b.counts.exported, null);
});
