import { studentConsentFixture } from '../fixtures/student-consent.js';
import { test, expect } from '@playwright/test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import jpeg from 'jpeg-js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const project = 'demo-mind-color';
const prefix = 'photo-camera-e2e-';
const students = ['a', 'b'].map(key => ({
  key,
  uid: prefix + key,
  email: prefix + key + '@example.test',
}));
let app, auth, db;

test.beforeAll(async () => {
  if (
    process.env.FIREBASE_PROJECT_ID !== project ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    !process.env.MIND_COLOR_TEST_PASSWORD
  )
    throw Error('Explicit loopback demo emulator required.');
  app = initializeApp({ projectId: project }, 'photo-camera-e2e');
  auth = getAuth(app);
  db = getFirestore(app);
  for (const student of students) {
    try {
      await auth.deleteUser(student.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await auth.createUser({
      uid: student.uid,
      email: student.email,
      displayName: 'Synthetic photo student ' + student.key,
      password: process.env.MIND_COLOR_TEST_PASSWORD,
      emailVerified: true,
    });
    await auth.setCustomUserClaims(student.uid, { role: 'student' });
    await db.doc('studentConsents/' + student.uid).set(studentConsentFixture());
    const now = Timestamp.now();
    await db.doc('users/' + student.uid).set({
      displayName: 'Synthetic photo student ' + student.key,
      createdAt: now,
      updatedAt: now,
    });
  }
});
test.afterAll(async () => {
  if (db)
    for (const student of students) {
      const records = await db.collection('privateRecords/' + student.uid + '/records').get();
      const batch = db.batch();
      for (const record of records.docs) batch.delete(record.ref);
      batch.delete(db.doc('users/' + student.uid));
      batch.delete(db.doc('studentConsents/' + student.uid));
      batch.delete(db.doc('accountAccess/' + student.uid));
      await batch.commit();
    }
  if (auth)
    for (const student of students)
      try {
        await auth.deleteUser(student.uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
  if (app) await deleteApp(app);
});

async function login(page, key = 'a') {
  const student = students.find(item => item.key === key);
  await page.route('https://**/*', route => route.abort('blockedbyclient'));
  await page.goto('/#/login');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.evaluate(
    ({ email, password }) => {
      document.querySelector('#login-email').value = email;
      document.querySelector('#login-password').value = password;
      document.querySelector('#login-form').requestSubmit();
    },
    { email: student.email, password: process.env.MIND_COLOR_TEST_PASSWORD },
  );
  await expect(page.locator('.account-role')).toHaveText('학생');
  await expect(page.locator('.activity-card[data-activity="photo"]')).toBeVisible();
}
async function logout(page) {
  await page.locator('.account-menu > summary').click();
  await page.locator('[data-action="logout"]').click();
  await expect(page.locator('#login-form')).toBeVisible();
}
async function openPhoto(page, key = 'a') {
  await login(page, key);
  await page.locator('.activity-card[data-activity="photo"]').click();
  await expect(page.locator('#photo-file')).toBeVisible();
}
async function imageFile(
  page,
  { type = 'image/png', width = 16, height = 10, color = '#6598b2', name = 'synthetic-photo' } = {},
) {
  const encoded = await page.evaluate(
    ({ type, width, height, color }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      return canvas.toDataURL(type, 0.88).split(',')[1];
    },
    { type, width, height, color },
  );
  return {
    name: name + (type === 'image/jpeg' ? '.jpg' : type === 'image/webp' ? '.webp' : '.png'),
    mimeType: type,
    buffer: Buffer.from(encoded, 'base64'),
  };
}
async function monitorObjectUrls(page, events) {
  if (events)
    await page.exposeFunction('recordSyntheticPhotoUrlCounts', counts => events.push(counts));
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL);
    const active = new Set();
    window.photoUrlCounts = { created: 0, revoked: 0, active: 0 };
    const report = () => {
      if (window.recordSyntheticPhotoUrlCounts)
        void window.recordSyntheticPhotoUrlCounts({ ...window.photoUrlCounts });
    };
    URL.createObjectURL = blob => {
      const url = create(blob);
      active.add(url);
      window.photoUrlCounts.created++;
      window.photoUrlCounts.active = active.size;
      report();
      return url;
    };
    URL.revokeObjectURL = url => {
      if (active.delete(url)) window.photoUrlCounts.revoked++;
      window.photoUrlCounts.active = active.size;
      const result = revoke(url);
      report();
      return result;
    };
  });
}

for (const type of ['image/jpeg', 'image/png', 'image/webp'])
  test(
    'browser upload accepts ' + type + ' and releases its source object URL',
    async ({ page }, testInfo) => {
      await monitorObjectUrls(page);
      await openPhoto(page);
      const sourceWidth = type === 'image/jpeg' ? 4000 : 1600,
        sourceHeight = type === 'image/jpeg' ? 3000 : 1000;
      const file = await imageFile(page, { type, width: sourceWidth, height: sourceHeight });
      if (type === 'image/jpeg') file.name = 'synthetic-large-photo.jpeg';
      const started = Date.now();
      await page.locator('#photo-file').setInputFiles(file);
      const image = page.locator('.photo-upload img');
      await expect(image).toBeVisible();
      const dimensions = await image.evaluate(node => ({
        width: node.naturalWidth,
        height: node.naturalHeight,
        format: node.src.slice(0, 23),
      }));
      expect(dimensions.width).toBe(1100);
      expect(dimensions.height).toBe(type === 'image/jpeg' ? 825 : 688);
      expect(dimensions.format).toBe('data:image/jpeg;base64,');
      expect(await page.evaluate(() => window.photoUrlCounts)).toMatchObject({
        created: 1,
        revoked: 1,
        active: 0,
      });
      await testInfo.attach('photo-processing-timing', {
        body: JSON.stringify({
          sourceFormat: type,
          sourceWidth,
          sourceHeight,
          resultWidth: dimensions.width,
          resultHeight: dimensions.height,
          elapsedMs: Date.now() - started,
        }),
        contentType: 'application/json',
      });
    },
  );

test('transparent PNG is flattened to white and the processed JPEG contains no source metadata', async ({
  page,
}) => {
  await page.goto('/#/login');
  const result = await page.evaluate(async () => {
    const { readPhoto } = await import('/src/photo.js');
    const canvas = document.createElement('canvas');
    canvas.width = 3;
    canvas.height = 2;
    const bytes = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const value = await readPhoto(
      new File([bytes], 'transparent-fixture.png', { type: 'image/png' }),
    );
    const image = new Image();
    image.src = value.photo;
    await image.decode();
    canvas.getContext('2d').drawImage(image, 0, 0);
    const pixel = Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data);
    return {
      pixel,
      photoName: value.photoName,
      isJpeg: value.photo.startsWith('data:image/jpeg;base64,'),
    };
  });
  expect(result.pixel).toEqual([255, 255, 255, 255]);
  expect(result.photoName).toBe('transparent-fixture.png');
  expect(result.isJpeg).toBe(true);
});

function orientedJpeg() {
  const width = 40,
    height = 20,
    data = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    data[index * 4] = index % width < 20 ? 220 : 30;
    data[index * 4 + 1] = index % width < 20 ? 20 : 190;
    data[index * 4 + 2] = 40;
    data[index * 4 + 3] = 255;
  }
  const encoded = jpeg.encode({ width, height, data }, 90).data;
  // Synthetic TIFF orientation and a harmless ASCII metadata canary, kept in memory.
  const tiff = Buffer.from([
    0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
  ]);
  const payload = Buffer.concat([
    Buffer.from('Exif\0\0', 'binary'),
    tiff,
    Buffer.from('SYNTHETIC_GPS_METADATA_CANARY'),
  ]);
  const marker = Buffer.alloc(4);
  marker[0] = 0xff;
  marker[1] = 0xe1;
  marker.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([encoded.subarray(0, 2), marker, payload, encoded.subarray(2)]);
}

test('EXIF portrait orientation is applied before resize and source metadata is stripped', async ({
  page,
}) => {
  await page.goto('/#/login');
  const result = await page.evaluate(async bytes => {
    const { readPhoto } = await import('/src/photo.js');
    const value = await readPhoto(
      new File([new Uint8Array(bytes)], 'oriented-fixture.jpg', { type: 'image/jpeg' }),
    );
    const image = new Image();
    image.src = value.photo;
    await image.decode();
    const binary = atob(value.photo.split(',')[1]);
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      hasExif: binary.includes('Exif'),
      hasCanary: binary.includes('SYNTHETIC_GPS_METADATA_CANARY'),
    };
  }, Array.from(orientedJpeg()));
  expect(result).toEqual({ width: 20, height: 40, hasExif: false, hasCanary: false });
});

test('a camera file with an empty MIME is accepted only through a supported image header', async ({
  page,
}) => {
  await page.goto('/#/login');
  const result = await page.evaluate(async () => {
    const { readPhoto } = await import('/src/photo.js');
    const canvas = document.createElement('canvas');
    canvas.width = 12;
    canvas.height = 8;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    const value = await readPhoto(new File([blob], 'synthetic-camera-no-mime', { type: '' }));
    let invalidRejected = false;
    try {
      await readPhoto(new File(['synthetic text'], 'not-an-image', { type: '' }));
    } catch {
      invalidRejected = true;
    }
    return { isJpeg: value.photo.startsWith('data:image/jpeg;base64,'), invalidRejected };
  });
  expect(result).toEqual({ isJpeg: true, invalidRejected: true });
});

for (const fixture of [
  { name: 'declared HEIC', type: 'image/heic', bytes: Buffer.from('synthetic-heic') },
  { name: 'non-image', type: 'text/plain', bytes: Buffer.from('synthetic text') },
  {
    name: 'corrupt JPEG',
    type: 'image/jpeg',
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 20, 0, 0]),
  },
  {
    name: 'mismatched MIME',
    type: 'image/jpeg',
    bytes: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  },
])
  test(
    'photo decoder rejects ' + fixture.name + ' without leaving an object URL',
    async ({ page }) => {
      await monitorObjectUrls(page);
      await page.goto('/#/login');
      const result = await page.evaluate(
        async ({ type, bytes }) => {
          const { readPhoto } = await import('/src/photo.js');
          let rejected = false;
          try {
            await readPhoto(
              new File([new Uint8Array(bytes)], 'synthetic-invalid-upload', { type }),
            );
          } catch {
            rejected = true;
          }
          return { rejected, ...window.photoUrlCounts };
        },
        { type: fixture.type, bytes: Array.from(fixture.bytes) },
      );
      expect(result.rejected).toBe(true);
      expect(result.active).toBe(0);
      expect(result.created).toBe(result.revoked);
    },
  );

test('source byte and pixel bounds reject oversized input before image allocation', async ({
  page,
}) => {
  await monitorObjectUrls(page);
  await page.goto('/#/login');
  const result = await page.evaluate(async () => {
    const { readPhoto } = await import('/src/photo.js');
    const oversized = new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'oversized.png', {
      type: 'image/png',
    });
    const header = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 255, 255, 0, 0, 255, 255,
      8, 2, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const huge = new File([header], 'huge-side-fixture.png', { type: 'image/png' });
    const pixelHeader = header.slice();
    const view = new DataView(pixelHeader.buffer);
    view.setUint32(16, 6000);
    view.setUint32(20, 6000);
    const tooManyPixels = new File([pixelHeader], 'huge-pixel-fixture.png', { type: 'image/png' });
    const rejected = [];
    for (const file of [oversized, huge, tooManyPixels]) {
      try {
        await readPhoto(file);
        rejected.push(false);
      } catch {
        rejected.push(true);
      }
    }
    return { rejected, ...window.photoUrlCounts };
  });
  expect(result.rejected).toEqual([true, true, true]);
  expect(result.created).toBe(0);
  expect(result.active).toBe(0);
});

test('photo choice cancel, cancelled exit, tab save and same-file reselect preserve the intended draft state', async ({
  page,
}) => {
  await monitorObjectUrls(page);
  await openPhoto(page);
  await expect(page.locator('#camera-file')).toHaveAttribute('capture', 'environment');
  const input = page.locator('#photo-file');
  await input.setInputFiles([]);
  await expect(page.locator('.photo-upload img')).toHaveCount(0);
  const file = await imageFile(page, { name: 'reselect-fixture' });
  await input.setInputFiles(file);
  await expect(page.locator('.photo-upload img')).toBeVisible();
  const before = await page.locator('.photo-upload img').getAttribute('src');
  await page.locator('#photo-file').setInputFiles([]);
  await expect(page.locator('.photo-upload img')).toHaveAttribute('src', before);
  await page.locator('[data-action="activity-home"]').click();
  await expect(page.locator('#activity-leave-dialog')).toBeVisible();
  await page.locator('[data-action="activity-leave-cancel"]').click();
  await expect(page.locator('#activity-leave-dialog')).not.toBeVisible();
  await expect(page.locator('.photo-upload img')).toHaveAttribute('src', before);
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await expect(page.locator('.activity-card[data-activity="photo"]')).toHaveClass(/is-temporary/);
  await page.locator('.activity-card[data-activity="photo"]').click();
  await expect(page.locator('.photo-upload img')).toHaveAttribute('src', before);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp('student/home$'));
  await page.locator('.activity-card[data-activity="photo"]').click();
  await expect(page.locator('.photo-upload img')).toHaveAttribute('src', before);
  await page.locator('[data-action="remove-photo"]').click();
  await expect(page.locator('.photo-upload img')).toHaveCount(0);
  await page.locator('#photo-file').setInputFiles(file);
  await expect(page.locator('.photo-upload img')).toHaveAttribute('src', before);
  expect(await page.evaluate(() => window.photoUrlCounts)).toMatchObject({
    created: 2,
    revoked: 2,
    active: 0,
  });
});

test('an invalid upload clears the file input and the same valid file can be selected again', async ({
  page,
}) => {
  await openPhoto(page);
  const file = await imageFile(page, { name: 'same-file-after-error' });
  await page.locator('#photo-file').setInputFiles({
    name: 'invalid.heic',
    mimeType: 'image/heic',
    buffer: Buffer.from('synthetic unsupported container'),
  });
  await expect(page.locator('#photo-file')).toHaveValue('');
  await page.locator('#photo-file').setInputFiles(file);
  await expect(page.locator('.photo-upload img')).toBeVisible();
  await page.locator('[data-action="remove-photo"]').click();
  await page.locator('#photo-file').setInputFiles(file);
  await expect(page.locator('.photo-upload img')).toBeVisible();
});

for (const transition of ['discard-to-home', 'logout'])
  test(
    'a pending native image decode cannot restore a preview after ' + transition,
    async ({ page }) => {
      const urlEvents = [];
      await monitorObjectUrls(page, urlEvents);
      await openPhoto(page);
      await page.evaluate(() => {
        const original = Image.prototype.decode;
        let release;
        const held = new Promise(resolve => {
          release = resolve;
        });
        window.releaseSyntheticDecode = release;
        window.syntheticDecodeStarted = false;
        window.syntheticDecodeFinished = false;
        Image.prototype.decode = async function () {
          await original.call(this);
          if (this.src.startsWith('blob:')) {
            window.syntheticDecodeStarted = true;
            await held;
            window.syntheticDecodeFinished = true;
          }
        };
      });
      await page.locator('#photo-file').setInputFiles(await imageFile(page));
      await page.waitForFunction(() => window.syntheticDecodeStarted);
      if (transition === 'discard-to-home') {
        await page.locator('[data-action="activity-home"]').click();
        await expect(page.locator('#activity-leave-dialog')).toBeVisible();
        await page.locator('[data-action="activity-leave-discard"]').click();
        await expect(page).toHaveURL(new RegExp('student/home$'));
        await expect
          .poll(() =>
            urlEvents.some(
              counts => counts.created === 1 && counts.revoked === 1 && counts.active === 0,
            ),
          )
          .toBe(true);
        await page.evaluate(() => window.releaseSyntheticDecode());
        await page.waitForFunction(() => window.syntheticDecodeFinished);
        await page.locator('.activity-card[data-activity="photo"]').click();
        await expect(page).toHaveURL(new RegExp('student/photo$'));
        await expect(page.locator('.photo-upload img')).toHaveCount(0);
      } else {
        await logout(page);
        // The real logout reloads the document. The Node-side binding observes cleanup
        // from the old document before checking that the new session has no preview.
        await expect
          .poll(() =>
            urlEvents.some(
              counts => counts.created === 1 && counts.revoked === 1 && counts.active === 0,
            ),
          )
          .toBe(true);
        await openPhoto(page);
        await expect(page.locator('.photo-upload img')).toHaveCount(0);
      }
      expect(urlEvents.filter(counts => counts.revoked === 1 && counts.active === 0)).toHaveLength(
        1,
      );
    },
  );

for (const transition of ['replace', 'logout', 'account-switch'])
  test('a delayed photo-analysis response is discarded after ' + transition, async ({ page }) => {
    const started = Promise.withResolvers(),
      release = Promise.withResolvers(),
      finished = Promise.withResolvers();
    let requests = 0;
    await page.route('**/.netlify/functions/photo-analyze', async route => {
      requests++;
      started.resolve();
      await release.promise;
      try {
        await route.fulfill({ json: { description: 'STALE_PHOTO_RESPONSE_MUST_STAY_HIDDEN' } });
      } catch (error) {
        if (!/abort|close|cancel|interception/i.test(error.message)) throw error;
      } finally {
        finished.resolve();
      }
    });
    try {
      await openPhoto(page);
      await page.locator('#photo-file').setInputFiles(await imageFile(page));
      await expect(page.locator('.photo-upload img')).toBeVisible();
      if (await page.locator('#photo-analysis-consent').count())
        await page.locator('#photo-analysis-consent').click();
      await expect(page.locator('[data-action="analyze-photo"]')).toBeEnabled();
      await page.locator('[data-action="analyze-photo"]').click();
      await started.promise;
      if (transition === 'replace') {
        await page.locator('#photo-file').setInputFiles(
          await imageFile(page, {
            type: 'image/jpeg',
            color: '#ca854c',
            name: 'replacement-fixture',
          }),
        );
        await expect(page.locator('.photo-upload img')).toBeVisible();
      } else {
        await logout(page);
        if (transition === 'account-switch') await openPhoto(page, 'b');
      }
      release.resolve();
      await finished.promise;
      await expect(page.locator('#app')).not.toContainText('STALE_PHOTO_RESPONSE_MUST_STAY_HIDDEN');
      await expect(page.locator('#photo-description')).toHaveCount(0);
      expect(requests).toBe(1);
    } finally {
      release.resolve();
    }
  });

for (const width of [360, 768, 1440])
  test(
    'photo and camera fallback controls support keyboard and fit ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openPhoto(page);
      const album = page.locator('#photo-file'),
        camera = page.locator('#camera-file');
      await expect(album).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
      await expect(camera).toHaveAttribute('capture', 'environment');
      await album.focus();
      expect(await album.evaluate(node => node === document.activeElement)).toBe(true);
      await camera.setInputFiles(
        await imageFile(page, { type: 'image/jpeg', name: 'camera-fallback-fixture' }),
      );
      await expect(page.locator('.photo-upload img')).toBeVisible();
      const remove = page.locator('[data-action="remove-photo"]');
      await remove.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.photo-upload img')).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await expect(page.locator('[data-action="activity-home"]')).toBeEnabled();
      await page.locator('[data-action="activity-home"]').click();
      await expect(page).toHaveURL(new RegExp('student/home$'));
      await expect(page.locator('.activity-card[data-activity="photo"]')).not.toHaveClass(
        /is-complete/,
      );
    },
  );
