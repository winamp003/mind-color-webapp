import { dateKey, EMOTIONS } from './data.js';
import { activityHasContent } from './student-activities.js';
import { normalizeExpressionContext } from './chat.js';

const cardLabels = new Set(EMOTIONS.map(item => item.label));
export const expressionLabels = {
  color: '마음색',
  emotion: '감정',
  photo: '사진',
  write: '글쓰기',
  chat: 'AI 대화',
};

export function todayExpression(records, uid, kind, day = dateKey()) {
  return records.find(
    row =>
      row.studentId === uid &&
      row.date === day &&
      row.persisted !== false &&
      (kind === 'photo' || !row.temporary) &&
      activityHasContent(row, kind),
  );
}

// Values shown to the student are the exact candidate text, never whole record objects.
// A deliberately cleared field must not fall back to a previous saved value.
export function expressionChoices({ color, emotion, write, description = '' }) {
  const available = {};
  if (/^#[a-f0-9]{6}$/i.test(color?.color || '')) {
    const meaning = color.colorName?.trim();
    available.colorName = color.color + (meaning ? ' · ' + meaning : '');
  }
  const emotions = emotion?.emotions || [];
  const cards = emotions.filter(label => cardLabels.has(label));
  const own = emotions.filter(label => !cardLabels.has(label));
  if (cards.length) available.emotions = cards;
  if (own.length) available.ownEmotions = own;
  const source = (write?.body?.trim() || write?.title?.trim() || '').replace(/\r\n?/g, '\n');
  if (source)
    available.statement = source
      .slice(0, 280)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trim();
  if (description.trim()) available.photoDescription = description.trim();
  return { available, source, selected: {}, excerptOpen: false };
}
export function selectedExpressionContext(picker) {
  if (!picker) return null;
  const { selected, available } = picker;
  return normalizeExpressionContext({
    emotions: [
      ...(selected.emotions ? available.emotions || [] : []),
      ...(selected.ownEmotions ? available.ownEmotions || [] : []),
    ],
    colorName: selected.colorName ? available.colorName : '',
    statement: selected.statement ? available.statement : '',
    photoDescription: selected.photoDescription ? available.photoDescription : '',
  });
}

// In a /u class a paired surrogate is one code point, so this matches only a
// half-selected character. String#isWellFormed is missing before Safari 16.4.
const loneSurrogate = /[\uD800-\uDFFF]/u;
export function chooseExcerpt(picker, start, end) {
  const value = picker.source.slice(start, end).trim();
  if (!value || value.length > 280 || loneSurrogate.test(value)) return false;
  picker.available.statement = value;
  delete picker.selected.statement;
  picker.excerptOpen = false;
  return true;
}
