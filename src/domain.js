import { dateKey } from './data.js';
import { mindSummaryError } from './mind-summary.js';

// Firestore's existing required fields need a storage value for each omitted input.
const OMITTED = '\uE000mind-color:omitted';
const OMITTED_COLOR = '\uE000mind-color:no-color';
const COLOR_PLACEHOLDER = '#E9ECE7';
const isHexColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const reserved = value => value === OMITTED || value === OMITTED_COLOR;
const text = value => (typeof value === 'string' ? value.trim() : '');
const actualText = value => !!text(value) && !reserved(text(value));

export const canTeacherRead = record => Boolean(record && (record.shared || record.submitted));

export function newDraft() {
  return {
    id: '',
    date: dateKey(),
    title: '',
    body: '',
    color: '',
    colorName: '',
    emotions: [],
    photo: '',
    photoName: '',
    shared: false,
    submitted: false,
  };
}

export function hasPersistentContent(record) {
  return Boolean(
    record &&
    ((isHexColor(record.color) && text(record.colorName) !== OMITTED_COLOR) ||
      (Array.isArray(record.emotions) && record.emotions.some(actualText)) ||
      actualText(record.title) ||
      actualText(record.body) ||
      (record.mindSummary !== undefined && !mindSummaryError(record.mindSummary))),
  );
}

export function hasRecordContent(record) {
  return hasPersistentContent(record) || !!text(record?.photo);
}

function optionalTextValid(value, limit) {
  return (
    value === undefined ||
    (typeof value === 'string' && value.length <= limit && !reserved(value.trim()))
  );
}

export function validateDraft(draft) {
  if (!draft) return '기록할 내용을 담아 주세요.';
  if (draft.color !== undefined && draft.color !== '' && !isHexColor(draft.color))
    return '선택한 색을 확인해 주세요.';
  if (!optionalTextValid(draft.colorName, 30)) return '색 이름은 30자 이내로 적어 주세요.';
  if (
    draft.emotions !== undefined &&
    (!Array.isArray(draft.emotions) ||
      draft.emotions.length > 7 ||
      draft.emotions.some(value => !actualText(value) || value.length > 30))
  ) {
    return '감정은 하나당 30자 이내로 최대 일곱 개까지 적어 주세요.';
  }
  if (!optionalTextValid(draft.title, 80)) return '기록의 제목은 80자 이내로 적어 주세요.';
  if (!optionalTextValid(draft.body, 2000)) return '오늘의 이야기는 2,000자 이내로 적어 주세요.';
  if (typeof draft.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date))
    return '기록 날짜를 확인해 주세요.';
  if (draft.mindSummary !== undefined && mindSummaryError(draft.mindSummary))
    return mindSummaryError(draft.mindSummary);
  if (!hasRecordContent(draft)) return '색, 감정, 사진, 글 중 한 가지를 담아 주세요.';
  return '';
}

export function encodeRecordContent(draft) {
  const error = validateDraft(draft);
  if (error) throw Error(error);
  if (!hasPersistentContent(draft))
    throw Error('사진만 담은 기록은 현재 탭에서만 보관할 수 있어요.');
  const emotions = (draft.emotions || []).map(text);
  const hasColor = isHexColor(draft.color);
  return {
    title: text(draft.title) || OMITTED,
    body: text(draft.body) || OMITTED,
    color: hasColor ? draft.color : COLOR_PLACEHOLDER,
    colorName: hasColor ? text(draft.colorName) || OMITTED : OMITTED_COLOR,
    emotions: emotions.length ? emotions : [OMITTED],
    date: draft.date,
    ...(draft.mindSummary !== undefined ? { mindSummary: structuredClone(draft.mindSummary) } : {}),
  };
}

export function decodeRecordContent(record) {
  const { mindSummary, ...rest } = record;
  return {
    ...rest,
    // A summary that does not match the confirmed shape is never shown.
    ...(mindSummary !== undefined && !mindSummaryError(mindSummary) ? { mindSummary } : {}),
    title: reserved(record.title) ? '' : record.title,
    body: reserved(record.body) ? '' : record.body,
    color: record.colorName === OMITTED_COLOR ? '' : record.color,
    colorName: reserved(record.colorName) ? '' : record.colorName,
    emotions: (record.emotions || []).filter(value => !reserved(value)),
  };
}

// When a record was last saved, in milliseconds, for ordering records of the same day.
// Firestore reports a server time that is still pending as null, and this tab briefly keeps the
// serverTimestamp() placeholder right after saving: both mean "just saved", so they count as newest.
// A record without any saved time counts as oldest.
function savedAt(record) {
  const value = record && 'updatedAt' in record ? record.updatedAt : record?.createdAt;
  if (value === null) return Infinity;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') {
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : 0;
  }
  return value && typeof value === 'object' ? Infinity : 0;
}

// Newest first: the later date, then the most recently saved record of that day.
export function compareRecordsNewestFirst(a, b) {
  const byDate = String(b?.date || '').localeCompare(String(a?.date || ''));
  if (byDate) return byDate;
  const byTime = savedAt(b) - savedAt(a);
  return Number.isNaN(byTime) ? 0 : byTime;
}

export function recordLabel(record) {
  return actualText(record?.title) ? text(record.title) : '오늘의 마음 기록';
}
