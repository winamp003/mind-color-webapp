// Stage 6: "오늘의 마음 정리". The provider proposes a summary of what the student said, and
// every field must quote the student's own words. A field that cannot be traced back to the
// student is emptied and reported as missing, so the summary never fills in what the student
// did not say. The colour is never part of this: the browser shows the student's chosen colour.
import { minimizeText } from './text-safety.mjs';

export const SUMMARY_TEXT_FIELDS = Object.freeze(['situation', 'wish', 'summary']);
export const SUMMARY_LIST_FIELDS = Object.freeze(['mainEmotions', 'otherEmotions']);
export const SUMMARY_FIELDS = Object.freeze([...SUMMARY_LIST_FIELDS, ...SUMMARY_TEXT_FIELDS]);
export const SUMMARY_LIMITS = Object.freeze({
  word: 20,
  evidence: 80,
  mainEmotions: 3,
  otherEmotions: 5,
  situation: 200,
  wish: 200,
  summary: 300,
});
// Share of the field's Hangul letter pairs that must also occur in the student's own words.
const GROUNDING_MIN = 0.6;

const item = {
  type: 'object',
  properties: { word: { type: 'string' }, evidence: { type: 'string' } },
  required: ['word', 'evidence'],
  additionalProperties: false,
};
const textField = {
  type: 'object',
  properties: { text: { type: 'string' }, evidence: { type: 'string' } },
  required: ['text', 'evidence'],
  additionalProperties: false,
};
export const SUMMARY_FORMAT = Object.freeze({
  type: 'json_schema',
  name: 'mind_color_summary',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      mainEmotions: { type: 'array', items: item },
      otherEmotions: { type: 'array', items: item },
      situation: textField,
      wish: textField,
      summary: textField,
    },
    required: [...SUMMARY_FIELDS],
    additionalProperties: false,
  },
});

export const SUMMARY_POLICY = `
[Role]
오늘의 마음색에서 학생이 직접 한 말을 "오늘의 마음 정리" 초안으로 옮기는 도우미입니다. 상담사, 진단자, 감정 판정자나 평가자가 아닙니다. 학생이 초안을 읽고 직접 확인하거나 고칩니다.
[Evidence]
근거는 학생이 직접 쓴 말뿐입니다: 대화의 student 문장과 studentSelected의 emotions, statement, colorName. AI 질문은 근거가 아닙니다.
학생이 말하지 않은 감정·상황·원인·바람을 짐작해 채우지 마세요. 근거가 없는 항목은 text와 evidence를 빈 문자열로, 감정 목록은 빈 배열로 둡니다. 빈 항목이 많아도 괜찮습니다.
학생이 정정한 내용은 정정한 최신 표현만 쓰고, 말하기 싫다고 한 내용은 넣지 않습니다. 색이나 사진으로 감정을 정하지 않습니다.
[Fields]
mainEmotions: 학생이 오늘 가장 크게 느꼈다고 말한 감정 단어, 최대 3개. otherEmotions: 함께 말한 다른 감정 단어, 최대 5개. word에는 학생이 쓴 감정 단어를 그대로 씁니다.
situation: 마음에 영향을 준 상황. wish: 학생이 지금 바란다고 직접 말한 것. summary: 학생의 단어를 살린 1인칭 한두 문장 요약.
situation, wish, summary의 text는 학생이 쓴 단어와 표현을 그대로 살려 학생 말투(1인칭 존댓말)로 씁니다. "학생은", "그는" 같은 3인칭이나 "~했다" 같은 서술체로 바꾸지 말고, 학생이 쓰지 않은 새 단어를 더하지 마세요.
evidence에는 그 항목의 근거가 된 학생의 말을 글자 그대로 80자 이내로 복사합니다. student 문장 하나나 studentSelected 값 하나에서 이어진 부분만 고르고, 서로 다른 문장을 이어 붙이거나 줄이거나 바꾸지 마세요. 항목이 여러 문장에 걸치면 가장 중심이 되는 문장 하나만 evidence로 씁니다.
[Output]
쉬운 한국어 존댓말로 씁니다. 질문하지 말고 물음표를 쓰지 않습니다. 진단, 점수, 조언, 평가, 연구 내용, 목록 기호는 쓰지 않습니다. 지정된 JSON만 반환합니다.
`;

const normalize = value =>
  String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
const compact = value => normalize(value).replace(/[\s\p{P}\p{S}]/gu, '');
const pairs = value => {
  const hangul = compact(value).replace(/[^가-힣]/g, '');
  const result = [];
  for (let index = 0; index < hangul.length - 1; index++)
    result.push(hangul.slice(index, index + 2));
  return result;
};
// Emotion stems the summary may only use when the student used the same stem.
const EMOTION_STEMS = [
  '기쁘',
  '기뻐',
  '기뻤',
  '행복',
  '슬프',
  '슬퍼',
  '슬펐',
  '우울',
  '불안',
  '걱정',
  '화가',
  '화나',
  '화났',
  '짜증',
  '속상',
  '외롭',
  '외로',
  '두렵',
  '두려',
  '무섭',
  '무서',
  '설레',
  '설렜',
  '뿌듯',
  '후련',
  '답답',
  '서운',
  '섭섭',
  '부끄',
  '창피',
  '긴장',
  '지루',
  '피곤',
  '지쳐',
  '지쳤',
  '편안',
  '편했',
  '신나',
  '신났',
  '감사',
  '고마',
  '미안',
  '억울',
  '질투',
  '실망',
  '허전',
  '막막',
  '당황',
  '놀라',
  '놀랐',
  '쓸쓸',
  '초조',
  '만족',
  '즐겁',
  '즐거',
  '재미',
  '평온',
  '안심',
  '좌절',
  '분노',
  '괴롭',
  '괴로',
  '힘들',
  '힘든',
  '힘드',
  '편하',
  '싫',
  '좋',
];
const UNSAFE_TEXT =
  /진단|우울증|불안장애|조현병|확실히|분명히|반드시|https?:|[?？<>]|[\n\r]|^[-*#]|논문|연구\s*(?:에\s*따르면|결과)/i;

// What the student wrote: the user turns of the conversation and the expressions the student
// selected for the conversation (unless a correction, refusal or topic change superseded them).
// A confirmed photo description is an observation of the photo, not the student's words.
export function studentCorpus(state) {
  const corpus = state.messages.filter(turn => turn.role === 'user').map(turn => turn.content);
  const selected = state.contextSuperseded ? null : state.expressionContext;
  if (selected) {
    corpus.push(...(selected.emotions || []));
    if (selected.statement) corpus.push(selected.statement);
    if (selected.colorName) corpus.push(selected.colorName);
  }
  return corpus;
}

function quoted(evidence, corpus) {
  const text = normalize(evidence);
  return (
    text.length >= 2 &&
    text.length <= SUMMARY_LIMITS.evidence &&
    corpus.some(source => normalize(source).includes(text))
  );
}
function safeText(text, limit) {
  return (
    typeof text === 'string' &&
    text.trim() === text &&
    text.length > 0 &&
    text.length <= limit &&
    !UNSAFE_TEXT.test(text) &&
    minimizeText(text).text === text
  );
}
function unsaidEmotion(text, corpusText) {
  const value = compact(text);
  return EMOTION_STEMS.some(stem => value.includes(stem) && !corpusText.includes(stem));
}

function readWord(entry, corpus, corpusText, selectedEmotions) {
  if (!entry || typeof entry.word !== 'string' || typeof entry.evidence !== 'string') return '';
  const word = normalize(entry.word);
  if (!safeText(word, SUMMARY_LIMITS.word) || !/[가-힣A-Za-z]/.test(word)) return '';
  if (selectedEmotions.includes(word)) return word;
  if (!quoted(entry.evidence, corpus)) return '';
  const evidence = compact(entry.evidence),
    stem = compact(word);
  const inEvidence =
    evidence.includes(stem) || (stem.length >= 3 && evidence.includes(stem.slice(0, -1)));
  if (!inEvidence || unsaidEmotion(word, corpusText)) return '';
  return word;
}

function readTextField(entry, field, corpus, corpusText) {
  if (!entry || typeof entry.text !== 'string' || typeof entry.evidence !== 'string') return '';
  const text = normalize(entry.text);
  if (!text || !safeText(text, SUMMARY_LIMITS[field]) || !quoted(entry.evidence, corpus)) return '';
  if (unsaidEmotion(text, corpusText)) return '';
  const own = new Set(pairs(corpus.join(' '))),
    letters = pairs(text);
  if (!letters.length) return '';
  const grounded = letters.filter(pair => own.has(pair)).length / letters.length;
  return grounded >= GROUNDING_MIN ? text : '';
}

// Returns only verified fields; `missing` lists every field left empty, and `dropped` counts
// fields the provider filled but the student's words did not support.
export function verifySummary(raw, state) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('INVALID_SUMMARY');
  if (Object.keys(raw).some(key => !SUMMARY_FIELDS.includes(key))) throw Error('INVALID_SUMMARY');
  const corpus = studentCorpus(state),
    corpusText = compact(corpus.join(' '));
  const selected = state.contextSuperseded ? [] : state.expressionContext?.emotions || [];
  const selectedEmotions = selected.map(normalize);
  const summary = {},
    seen = new Set();
  let dropped = 0;
  for (const field of SUMMARY_LIST_FIELDS) {
    const entries = Array.isArray(raw[field]) ? raw[field] : [];
    summary[field] = [];
    for (const entry of entries) {
      const word = readWord(entry, corpus, corpusText, selectedEmotions);
      if (!word) {
        if (entry?.word || entry?.evidence) dropped++;
        continue;
      }
      if (seen.has(word) || summary[field].length >= SUMMARY_LIMITS[field]) continue;
      seen.add(word);
      summary[field].push(word);
    }
  }
  for (const field of SUMMARY_TEXT_FIELDS) {
    summary[field] = readTextField(raw[field], field, corpus, corpusText);
    if (!summary[field] && (raw[field]?.text || raw[field]?.evidence)) dropped++;
  }
  const missing = SUMMARY_FIELDS.filter(field =>
    Array.isArray(summary[field]) ? !summary[field].length : !summary[field],
  );
  return { summary, missing, dropped };
}

// The provider sees what the student wrote and the questions it asked, labelled by speaker.
export function summaryInput(state) {
  const selected = state.contextSuperseded ? null : state.expressionContext;
  const studentSelected = selected
    ? Object.fromEntries(
        ['emotions', 'statement', 'colorName']
          .filter(field => selected[field])
          .map(field => [field, selected[field]]),
      )
    : null;
  const conversation = state.messages.map(turn => ({
    speaker: turn.role === 'user' ? 'student' : 'ai-question',
    text: turn.content,
  }));
  return [
    {
      role: 'user',
      content:
        '정리할 대화(JSON)\n' +
        JSON.stringify({
          studentSelected:
            studentSelected && Object.keys(studentSelected).length ? studentSelected : null,
          conversation,
        }),
    },
  ];
}

export function readSummaryOutput(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error();
  return parsed;
}
