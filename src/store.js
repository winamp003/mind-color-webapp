import { CURRENT_STUDENT, createSeed, dateKey, students } from './data.js';
export const STORAGE_KEY = 'mind-color-demo-v1';
export const canTeacherRead = record => Boolean(record && (record.shared || record.submitted));
export function validateDraft(draft) {
  if (!/^#[0-9a-f]{6}$/i.test(draft.color || '')) return '나를 표현할 색을 하나 골라 주세요.';
  if (
    !Array.isArray(draft.emotions) ||
    !draft.emotions.some(text => typeof text === 'string' && text.trim())
  )
    return '감정을 선택하거나 직접 적어 주세요.';
  if (!draft.title?.trim()) return '기록의 제목을 적어 주세요.';
  if (!draft.body?.trim()) return '오늘의 이야기를 한 줄 이상 적어 주세요.';
  return '';
}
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
const cut = (value, limit) => (typeof value === 'string' ? value.slice(0, limit) : '');
function normalize(record) {
  if (
    !record ||
    !students.some(student => student.id === record.studentId) ||
    typeof record.id !== 'string'
  )
    return null;
  return {
    id: cut(record.id, 100),
    studentId: record.studentId,
    date: /^\d{4}-\d{2}-\d{2}$/.test(record.date) ? record.date : dateKey(),
    title: cut(record.title, 80),
    body: cut(record.body, 2000),
    color: /^#[0-9a-f]{6}$/i.test(record.color) ? record.color : '#A8BFCF',
    colorName: cut(record.colorName, 30),
    emotions: Array.isArray(record.emotions)
      ? record.emotions
          .filter(x => typeof x === 'string')
          .slice(0, 7)
          .map(x => x.slice(0, 30))
      : [],
    photo: /^data:image\/(jpeg|png|webp);base64,/.test(record.photo || '')
      ? record.photo.slice(0, 1800000)
      : '',
    photoName: cut(record.photoName, 150),
    shared: record.shared === true,
    submitted: record.submitted === true,
    feedback: cut(record.feedback, 1000),
  };
}
export function createRepository(storage) {
  let records = createSeed();
  let storageFailed = false;
  try {
    const saved = JSON.parse(storage?.getItem(STORAGE_KEY) || 'null');
    if (saved?.version === 1 && Array.isArray(saved.records))
      records = saved.records.map(normalize).filter(Boolean);
  } catch {
    storageFailed = true;
  }
  function persist() {
    try {
      if (!storage) throw new Error('Storage unavailable');
      storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, records }));
      return true;
    } catch {
      storageFailed = true;
      return false;
    }
  }
  return {
    get records() {
      return structuredClone(records);
    },
    get storageFailed() {
      return storageFailed;
    },
    save(draft) {
      const error = validateDraft(draft);
      if (error) throw new Error(error);
      const existing = records.find(record => record.id === draft.id);
      if (draft.id && (!existing || existing.studentId !== CURRENT_STUDENT))
        throw new Error('수정할 수 없는 기록입니다.');
      const id = existing?.id || globalThis.crypto.randomUUID();
      const record = normalize({
        ...draft,
        id,
        studentId: CURRENT_STUDENT,
        feedback: existing?.feedback || '',
      });
      records = existing
        ? records.map(item => (item.id === id ? record : item))
        : [record, ...records];
      return { record: structuredClone(record), persisted: persist() };
    },
    feedback(id, text) {
      const record = records.find(item => item.id === id);
      if (!canTeacherRead(record))
        throw new Error('공유 또는 제출된 기록에만 피드백을 남길 수 있습니다.');
      if (!text.trim()) throw new Error('피드백 내용을 적어 주세요.');
      record.feedback = text.trim().slice(0, 1000);
      return persist();
    },
    reset() {
      records = createSeed();
      return persist();
    },
  };
}
