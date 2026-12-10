export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const PHOTO_MAX_PIXELS = 32_000_000;
export const PHOTO_MAX_SOURCE_SIDE = 16_384;
export const PHOTO_MAX_OUTPUT_SIDE = 1100;
const supported = ['image/jpeg', 'image/png', 'image/webp'];
const invalidImage = () =>
  Error('사진을 준비하지 못했어요. 손상되지 않은 JPG, PNG, WebP 사진을 선택해 주세요.');

// Inspect dimensions before allocating a bitmap. Native decoding applies EXIF
// orientation, then canvas exports pixels without the original metadata.
export function inspectPhoto(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (
    bytes.length >= 24 &&
    bytes[0] === 137 &&
    ascii(1, 3) === 'PNG' &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    ascii(12, 4) === 'IHDR'
  ) {
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8)
        return {
          type: 'image/jpeg',
          width: view.getUint16(offset + 5),
          height: view.getUint16(offset + 3),
        };
      offset += length;
    }
  }
  if (
    bytes.length >= 25 &&
    ascii(0, 4) === 'RIFF' &&
    ascii(8, 4) === 'WEBP' &&
    view.getUint32(4, true) + 8 === bytes.length
  ) {
    const kind = ascii(12, 4);
    if (kind === 'VP8X' && bytes.length >= 30)
      return {
        type: 'image/webp',
        width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
        height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16),
      };
    if (
      kind === 'VP8 ' &&
      bytes.length >= 30 &&
      bytes[23] === 157 &&
      bytes[24] === 1 &&
      bytes[25] === 42
    )
      return {
        type: 'image/webp',
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    if (kind === 'VP8L' && bytes[20] === 47) {
      const bits = view.getUint32(21, true);
      return {
        type: 'image/webp',
        width: 1 + (bits & 0x3fff),
        height: 1 + ((bits >>> 14) & 0x3fff),
      };
    }
  }
  throw invalidImage();
}
function checkResolution(width, height) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > PHOTO_MAX_SOURCE_SIDE ||
    height > PHOTO_MAX_SOURCE_SIDE ||
    width * height > PHOTO_MAX_PIXELS
  ) {
    throw Error('3,200만 화소 이하이며 가로·세로가 각각 16,384px 이하인 사진을 선택해 주세요.');
  }
}
export async function readPhoto(file, { signal } = {}) {
  signal?.throwIfAborted();
  if (!file || (file.type && !supported.includes(file.type)))
    throw Error(
      'JPG, JPEG, PNG, WebP 사진을 선택해 주세요. HEIC는 JPEG로 내보낸 뒤 선택해 주세요.',
    );
  if (file.size < 1 || file.size > PHOTO_MAX_BYTES) throw Error('8MB 이하의 사진을 선택해 주세요.');
  let info;
  try {
    info = inspectPhoto(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw invalidImage();
  }
  signal?.throwIfAborted();
  if (file.type && file.type !== info.type) throw invalidImage();
  checkResolution(info.width, info.height);
  const url = URL.createObjectURL(file),
    image = new Image();
  let canvas, timer, onAbort;
  try {
    image.src = url;
    const interrupted = new Promise((_, reject) => {
      timer = setTimeout(() => reject(invalidImage()), 10_000);
      onAbort = () => reject(signal.reason || invalidImage());
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
    await Promise.race([image.decode(), interrupted]);
    const width = image.naturalWidth || image.width,
      height = image.naturalHeight || image.height;
    checkResolution(width, height);
    const ratio = Math.min(1, PHOTO_MAX_OUTPUT_SIDE / Math.max(width, height));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw invalidImage();
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL('image/jpeg', 0.8);
    if (!photo.startsWith('data:image/jpeg;base64,') || photo.length > 1_800_000)
      throw invalidImage();
    return { photo, photoName: file.name };
  } catch {
    throw invalidImage();
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    image.src = '';
    URL.revokeObjectURL(url);
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
}
