// Stage 6: "오늘의 마음 정리" as the student confirmed or edited it. Only this shape is saved,
// and only after the student pressed a confirmation button. The colour is not part of it:
// "오늘의 마음색" is always the colour the student chose for the record.
export const MIND_SUMMARY_LIST_FIELDS = Object.freeze(['mainEmotions', 'otherEmotions']);
export const MIND_SUMMARY_TEXT_FIELDS = Object.freeze(['situation', 'wish', 'summary']);
export const MIND_SUMMARY_FIELDS = Object.freeze([
  ...MIND_SUMMARY_LIST_FIELDS,
  ...MIND_SUMMARY_TEXT_FIELDS,
]);
export const MIND_SUMMARY_LIMITS = Object.freeze({
  word: 20,
  mainEmotions: 3,
  otherEmotions: 5,
  situation: 200,
  wish: 200,
  summary: 300,
});
export const MIND_SUMMARY_LABELS = Object.freeze({
  color: '오늘의 마음색',
  mainEmotions: '주요 감정',
  otherEmotions: '함께 표현한 감정',
  situation: '마음에 영향을 준 상황',
  wish: '지금 바라는 것',
  summary: '오늘의 마음 요약',
});
// Fixed follow-up questions for an empty field: the app wrote them, not the AI.
export const MIND_SUMMARY_PROMPTS = Object.freeze({
  mainEmotions: '오늘 가장 크게 느낀 마음은 무엇이었나요?',
  otherEmotions: '그 마음과 함께 든 다른 마음도 있었나요?',
  situation: '어떤 일이 지금 마음에 영향을 주었나요?',
  wish: '지금 바라는 것이 있다면 무엇인가요?',
  summary: '오늘의 마음을 한두 문장으로 남긴다면 어떻게 말하고 싶나요?',
});
export const MIND_SUMMARY_ORIGINS = Object.freeze(['confirmed', 'edited', 'manual']);
const KEYS = ['v', 'origin', ...MIND_SUMMARY_FIELDS];
const reserved = value => value.includes('\uE000');

export function emptyMindSummaryFields() {
  return { mainEmotions: [], otherEmotions: [], situation: '', wish: '', summary: '' };
}

// "기쁨, 설렘" → ['기쁨', '설렘'], keeping the student's words and order.
export function parseEmotionList(text) {
  const seen = new Set();
  return String(text || '')
    .split(/[,，、\n]/)
    .map(value => value.trim())
    .filter(value => value && !seen.has(value) && seen.add(value));
}

export function mindSummaryError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return '마음 정리를 다시 확인해 주세요.';
  const keys = Object.keys(value);
  if (keys.length !== KEYS.length || keys.some(key => !KEYS.includes(key)) || value.v !== 1)
    return '마음 정리를 다시 확인해 주세요.';
  if (!MIND_SUMMARY_ORIGINS.includes(value.origin)) return '마음 정리를 다시 확인해 주세요.';
  for (const field of MIND_SUMMARY_LIST_FIELDS) {
    const list = value[field];
    if (!Array.isArray(list)) return '마음 정리를 다시 확인해 주세요.';
    if (list.length > MIND_SUMMARY_LIMITS[field])
      return `${MIND_SUMMARY_LABELS[field]}은 ${MIND_SUMMARY_LIMITS[field]}개까지 적어 주세요.`;
    if (
      list.some(
        word =>
          typeof word !== 'string' ||
          !word.trim() ||
          word !== word.trim() ||
          word.length > MIND_SUMMARY_LIMITS.word ||
          reserved(word),
      )
    )
      return `${MIND_SUMMARY_LABELS[field]}은 하나당 ${MIND_SUMMARY_LIMITS.word}자 이내로 적어 주세요.`;
    if (new Set(list).size !== list.length) return '같은 감정을 두 번 적지 않아도 돼요.';
  }
  for (const field of MIND_SUMMARY_TEXT_FIELDS) {
    const text = value[field];
    if (typeof text !== 'string' || text !== text.trim() || reserved(text))
      return '마음 정리를 다시 확인해 주세요.';
    if (text.length > MIND_SUMMARY_LIMITS[field])
      return `${MIND_SUMMARY_LABELS[field]}은 ${MIND_SUMMARY_LIMITS[field]}자 이내로 적어 주세요.`;
  }
  if (
    MIND_SUMMARY_FIELDS.every(field =>
      Array.isArray(value[field]) ? !value[field].length : !value[field],
    )
  )
    return '마음 정리에 한 가지 이상 남겨 주세요.';
  return '';
}

// Builds the saved shape from editable fields; returns { summary, error }.
export function buildMindSummary(fields, origin) {
  const summary = { v: 1, origin };
  for (const field of MIND_SUMMARY_LIST_FIELDS)
    summary[field] = Array.isArray(fields?.[field])
      ? fields[field].map(value => String(value).trim()).filter(Boolean)
      : parseEmotionList(fields?.[field]);
  for (const field of MIND_SUMMARY_TEXT_FIELDS)
    summary[field] = String(fields?.[field] || '')
      .replace(/\s+/g, ' ')
      .trim();
  const error = mindSummaryError(summary);
  return { summary: error ? null : summary, error };
}

export function sameMindSummaryFields(a, b) {
  return MIND_SUMMARY_FIELDS.every(
    field => JSON.stringify(a?.[field] ?? null) === JSON.stringify(b?.[field] ?? null),
  );
}
