// Stage 7 add-on 1: homeroom teacher comments (text and stickers) on consented copies.
// Pure helpers shared by the Firebase repository, the DEV demo and the views. A comment is
// immutable once sent: the first one is the existing feedback document
// (classes/{cid}/feedback/{fid}), later ones are classes/{cid}/feedback/{fid}/notes/{nid}.
// firestore.rules keeps the same sticker list (feedbackSticker) and the same size limit.

// Warm, fixed stickers. None of them judges the writing or names the student's feeling.
export const FEEDBACK_STICKERS = Object.freeze([
  Object.freeze({ id: 'read', emoji: '✅', label: '잘 읽었어요' }),
  Object.freeze({ id: 'best', emoji: '👍', label: '최고야' }),
  Object.freeze({ id: 'cheer', emoji: '💪', label: '힘내' }),
  Object.freeze({ id: 'thanks', emoji: '💌', label: '고마워' }),
  Object.freeze({ id: 'pat', emoji: '🤗', label: '토닥토닥' }),
  Object.freeze({ id: 'idea', emoji: '💡', label: '멋진 생각' }),
  Object.freeze({ id: 'support', emoji: '📣', label: '응원해' }),
  Object.freeze({ id: 'together', emoji: '🤝', label: '함께할게' }),
  Object.freeze({ id: 'more', emoji: '✏️', label: '조금 더 들려줘' }),
  Object.freeze({ id: 'talk', emoji: '💬', label: '이야기 나눠요' }),
]);
export const FEEDBACK_TEXT_MAX = 1000;
// A comment counts as recently arrived for this many days (no read receipt is stored).
export const FEEDBACK_RECENT_DAYS = 3;

const stickerIds = new Set(FEEDBACK_STICKERS.map(sticker => sticker.id));
export const isFeedbackSticker = value => typeof value === 'string' && stickerIds.has(value);
export const feedbackSticker = value =>
  FEEDBACK_STICKERS.find(sticker => sticker.id === value) || null;

// feedbackDrafts (src/app/state.js) keeps the comment text under the copy id and the chosen
// sticker under this key, so every existing clear() also forgets the sticker.
export const stickerDraftKey = id => 'sticker\u0000' + String(id);

// Text and sticker of a new comment. Text may be empty when a sticker is chosen.
export function normalizeFeedbackInput({ text = '', sticker = '' } = {}) {
  const value = typeof text === 'string' ? text.trim() : '';
  const chosen = isFeedbackSticker(sticker) ? sticker : '';
  if (value.length > FEEDBACK_TEXT_MAX)
    return { text: '', sticker: '', error: '피드백을 1,000자 이내로 적어 주세요.' };
  if (!value && !chosen)
    return { text: '', sticker: '', error: '전할 말을 적거나 스티커를 하나 골라 주세요.' };
  return { text: value, sticker: chosen, error: '' };
}

// Firestore Timestamp, {seconds, nanoseconds}, Date or epoch milliseconds → milliseconds.
// A pending server timestamp (null) stays null and is shown as "방금".
export function feedbackMillis(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value.toMillis === 'function') {
    const ms = value.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value.seconds === 'number' && Number.isFinite(value.seconds))
    return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  return null;
}

const clean = (value, limit) => (typeof value === 'string' ? value.slice(0, limit) : '');
// Where a comment is stored, so its author can ask the server to hide it (user decision C1):
// a shared or submitted copy's feedback document and note, or a private-record comment.
function cleanRef(ref) {
  if (!ref || typeof ref !== 'object') return null;
  const id = value => typeof value === 'string' && value !== '' && value.length <= 128;
  if (id(ref.commentId)) return { commentId: ref.commentId };
  // The first comment of a copy is the feedback document itself: its note id is ''.
  const noteId = ref.noteId ?? '';
  if (id(ref.feedbackId) && (noteId === '' || id(noteId)))
    return { feedbackId: ref.feedbackId, noteId };
  return null;
}
// One displayable comment. Unknown fields (author UID, target, raw timestamps) are dropped. A
// hidden comment keeps no text or sticker on the server and is never shown.
function entry(source, fallbackId, uid) {
  if (!source || typeof source !== 'object' || source.hidden === true) return null;
  const text = clean(source.text, FEEDBACK_TEXT_MAX).trim();
  const sticker = isFeedbackSticker(source.sticker) ? source.sticker : '';
  if (!text && !sticker) return null;
  const at = feedbackMillis(source.at ?? source.createdAt);
  return {
    id: clean(source.id, 128) || fallbackId,
    text,
    sticker,
    at,
    mine: typeof uid === 'string' && uid !== '' && source.authorUid === uid,
    ...(cleanRef(source.ref) ? { ref: cleanRef(source.ref) } : {}),
  };
}
const byTime = (a, b) =>
  (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id);

// The comments of one feedback target, oldest first: the first feedback document, then its notes.
// `headerId` (the feedback document id) lets the author's own entries carry a hide reference.
export function feedbackThread({ header = null, notes = [], uid = '', headerId = '' } = {}) {
  const ref = noteId => (headerId ? { ref: { feedbackId: headerId, noteId } } : {});
  const first = header ? entry({ ...header, id: 'first', ...ref('') }, 'first', uid) : null;
  const rest = (Array.isArray(notes) ? notes : [])
    .map((note, index) =>
      entry(
        { ...note, ...(typeof note?.id === 'string' ? ref(note.id) : {}) },
        'note-' + index,
        uid,
      ),
    )
    .filter(Boolean)
    .sort(byTime);
  return first ? [first, ...rest] : rest;
}

const sources = new Set(['shared', 'submission', 'record']);
// A copy's comments as the views need them. An explicit thread wins; otherwise a saved legacy
// feedback string becomes the one comment. Entries are re-checked so that a demo fixture or an
// enlarged response cannot inject a sticker outside the fixed set.
export function copyFeedbackThread(source, persistedText = '') {
  if (Array.isArray(source?.feedbackThread))
    return source.feedbackThread
      .map((item, index) => {
        const value = entry(item, 'entry-' + index, '');
        return value
          ? {
              ...value,
              mine: item.mine === true,
              ...(sources.has(item.source) ? { source: item.source } : {}),
              ...(cleanRef(item.ref) ? { ref: cleanRef(item.ref) } : {}),
            }
          : null;
      })
      .filter(Boolean)
      .sort(byTime);
  const text = clean(persistedText, FEEDBACK_TEXT_MAX).trim();
  return text ? [{ id: 'first', text, sticker: '', at: null, mine: false }] : [];
}

// The identity a conversation belongs to: the student's own record in a class, not the copy it
// was sent through. Today a teacher comments through a consented copy (shared or submitted), and
// both copies of one record show one conversation. A later homeroom path can add a 'record'
// source for the same key without changing how threads are merged or shown.
export const feedbackRecordKey = (classId, studentUid, recordId) =>
  JSON.stringify([String(classId || ''), String(studentUid || ''), String(recordId || '')]);

// One record's conversation from the thread of each copy (shared copy, each submission copy),
// oldest first. `mine` is kept for the teacher's view and is false on the student's side.
export function mergeFeedbackThreads(parts = []) {
  return (Array.isArray(parts) ? parts : [])
    .flatMap(({ source, entries }) => {
      const kind = sources.has(source) ? source : 'shared';
      return (Array.isArray(entries) ? entries : []).map(item => ({
        id: kind + ':' + item.id,
        text: item.text,
        sticker: item.sticker,
        at: item.at,
        mine: item.mine === true,
        source: kind,
        ...(cleanRef(item.ref) ? { ref: cleanRef(item.ref) } : {}),
      }));
    })
    .sort(byTime);
}

// Homeroom comments on the student's own records (homeroomComments/{uid}/items, written only by
// the staff-access server; decision D1). Groups them by record, each comment once, oldest first.
// They join the record's conversation as source 'record' (mergeFeedbackThreads).
export function homeroomCommentsByRecord(docs = []) {
  const seen = new Map();
  for (const item of Array.isArray(docs) ? docs : []) {
    if (!item || typeof item.recordId !== 'string' || !item.recordId) continue;
    const id = clean(item.id, 128);
    if (!id || seen.has(id)) continue;
    const value = entry({ ...item, id, authorUid: undefined, ref: undefined }, id, '');
    if (value) seen.set(id, { ...value, recordId: item.recordId });
  }
  const byRecord = new Map();
  for (const { recordId, ...value } of seen.values()) {
    if (!byRecord.has(recordId)) byRecord.set(recordId, []);
    byRecord.get(recordId).push(value);
  }
  for (const list of byRecord.values()) list.sort(byTime);
  return byRecord;
}

const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
export function formatFeedbackTime(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? timeFormat.format(new Date(ms)) : '방금';
}
export function feedbackTimeIso(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

// Whether a comment arrived in the last FEEDBACK_RECENT_DAYS days. Nothing is stored about
// reading it, so this is "recent", not "unread". A comment without a known time is not recent.
export function hasRecentFeedback(entries, now = Date.now()) {
  const limit = now - FEEDBACK_RECENT_DAYS * 24 * 3600 * 1000;
  return (Array.isArray(entries) ? entries : []).some(
    item => typeof item.at === 'number' && item.at >= limit,
  );
}
