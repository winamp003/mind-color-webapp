export const escapeHtml = (value = '') =>
  String(value).replace(
    /[&<>"']/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
export function formatDate(value, full = false) {
  const date = new Date(`${value}T12:00:00+09:00`);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'long',
    day: 'numeric',
    ...(full ? { year: 'numeric', weekday: 'long' } : {}),
  }).format(date);
}
const paths = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
  pen: '<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14Z"/><path d="M12 20h9"/>',
  book: '<path d="M4 3h13a2 2 0 0 1 2 2v16H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm0 13h15M7 7h8M7 10h5"/>',
  document: '<path d="M7 3h7l5 5v13H7Z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4Z"/><path d="M10 21h4"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3Z"/><circle cx="12" cy="13" r="4"/>',
  image:
    '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1"/>' +
    '<path d="m3 17 6-6 4 4 3-3 5 5"/>',
  palette:
    '<path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h4c5 0 6-3 3-6a10 10 0 0 0-7-4Z"/>' +
    '<path d="M7 8h.01M12 6h.01M6 13h.01M17 8h.01"/>',
  heart: '<path d="M20 5a5 5 0 0 0-8 1 5 5 0 0 0-8-1C-1 10 6 16 12 21c6-5 13-11 8-16Z"/>',
  lock:
    '<rect x="5" y="10" width="14" height="11" rx="2"/>' +
    '<path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  users:
    '<circle cx="9" cy="8" r="3"/>' +
    '<path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a6 6 0 0 1 3 5v2"/>',
  share:
    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/>' +
    '<circle cx="18" cy="19" r="3"/><path d="m9 10 6-4M9 14l6 4"/>',
  clipboard:
    '<path d="M8 5H5v16h14V5h-3"/><rect x="8" y="2" width="8" height="5" rx="1"/>' +
    '<path d="m8 14 3 3 5-6"/>',
  chat: '<path d="M21 4H3v14h4v4l5-4h9Z"/><path d="M7 9h10M7 13h6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="m14 5-7 7 7 7"/>',
  sun:
    '<circle cx="12" cy="12" r="4"/>' +
    '<path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.01"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  leaf: '<path d="M20 3c-9-2-18 5-15 12 4 9 17 2 15-12ZM4 21 16 9"/>',
  refresh: '<path d="M20 8a8 8 0 1 0 0 9M20 3v5h-5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  phone:
    '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/>',
};
// Three overlapping mood dots used as the app mark. Decorative only.
export const brandMark =
  '<span class="brand-mark" aria-hidden="true"><span></span><span></span><span>' + '</span></span>';
export const icon = (name, cls = '') =>
  `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `${paths[name] || paths.book}</svg>`;
export const flower = (cls = '') =>
  `<svg class="flower ${cls}" viewBox="0 0 200 200" fill="none" aria-hidden="true">` +
  `<path d="M100 100C8 112 20 8 80 32c20 8 20 40 20 68Z" fill="#D6A18A"/>` +
  `<path d="M100 100C88 8 192 20 168 80c-8 20-40 20-68 20Z" fill="#A9B996"/>` +
  `<path d="M100 100c92-12 80 92 20 68-20-8-20-40-20-68Z" fill="#B1B8CD"/>` +
  `<path d="M100 100c12 92-92 80-68 20 8-20 40-20 68-20Z" fill="#E0C57D"/>` +
  `<circle cx="100" cy="100" r="5" fill="#F7F3EB"/></svg>`;
// Line-drawn faces for the emotion cards (src/data.js EMOTIONS `face`): eyes (with brows or cheek
// marks where a face needs them) and a mouth. No emoji, no colour, nothing that marks a feeling
// as good, bad or risky. The first six are unchanged.
const DOT_EYES = '<path d="M17 20v2m14-2v2"/>';
const FACES = {
  calm: [DOT_EYES, '<path d="M18 30q6 5 12 0"/>'],
  happy: [DOT_EYES, '<path d="M17 28q7 12 14 0Z"/>'],
  excited: [DOT_EYES, '<ellipse cx="24" cy="31" rx="4" ry="5"/>'],
  mixed: [DOT_EYES, '<path d="M17 32q4-6 7 0t7 0"/>'],
  sad: [DOT_EYES, '<path d="M18 33q6-7 12 0"/>'],
  unsure: [DOT_EYES, '<path d="M19 32h10"/>'],
  // 뿌듯해요: smiling closed eyes and a wide smile.
  proud: [
    '<path d="M14.5 21.5q2.5-3.5 5 0m9 0q2.5-3.5 5 0"/>',
    '<path d="M16.5 28.5q7.5 7 15 0"/>',
  ],
  // 고마워요: softly closed eyes, a small smile and warm cheek marks.
  grateful: [
    '<path d="M14.5 20q2.5 2.5 5 0m9 0q2.5 2.5 5 0"/><path d="M12 26.5h3m18 0h3"/>',
    '<path d="M19 30q5 4 10 0"/>',
  ],
  // 화나요: brows drawn in and a tight mouth.
  angry: ['<path d="M14 15l6 3m14-3l-6 3"/>' + DOT_EYES, '<path d="M18 33q6-4 12 0"/>'],
  // 불안해요: raised brows and a wobbling mouth.
  worried: [
    '<path d="M14 17l6-2.5m14 2.5l-6-2.5"/>' + DOT_EYES,
    '<path d="M17 32l3.5-2.5 3.5 2.5 3.5-2.5 3.5 2.5"/>',
  ],
  // 지쳤어요: heavy eyelids and a small sigh.
  tired: ['<path d="M15 21h5m8 0h5"/>', '<ellipse cx="24" cy="32" rx="2.5" ry="2"/>'],
  // 부끄러워요: eyes looking down, cheek marks and a small smile.
  shy: [
    '<path d="M17 21v2m14-2v2"/><path d="M11 28l2-2m1 2l2-2m16 2l2-2m1 2l2-2"/>',
    '<path d="M20.5 30.5q3.5 3 7 0"/>',
  ],
};
export const FACE_TYPES = Object.freeze(Object.keys(FACES));
export function face(type) {
  const [eyes, mouth] = Object.hasOwn(FACES, type) ? FACES[type] : FACES.calm;
  return (
    `<svg viewBox="0 0 48 48" class="face" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">` +
    `<circle cx="24" cy="24" r="20"/>${eyes}` +
    `${mouth}</svg>`
  );
}
