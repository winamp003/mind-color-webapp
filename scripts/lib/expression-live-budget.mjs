// Stage 5 live evaluation: fixed limits, per-call reservation and request guards.
// Nothing here calls a network, prints a prompt or keeps a model answer.
import { AGENT_POLICY } from '../../server/agent-policy.mjs';
import {
  chatTurnGuidance,
  isRepeatedQuestion,
  omitRepeatedOpener,
  questionFingerprint,
  unsaidEmotionFamilies,
} from '../../server/chat-guidance.mjs';
import { questionRuleFailures } from '../../server/chat-core.mjs';
import { descriptionRuleFailures } from '../../server/photo-analysis.mjs';
import {
  EXPRESSION_CHAT_SCENARIOS,
  EXPRESSION_PHOTO_CASES,
} from '../../tests/fixtures/expression-live-scenarios.js';

export const EXPRESSION_LIMITS = Object.freeze({
  model: 'gpt-6-luna',
  chatCalls: 24,
  photoCalls: 4,
  maxCalls: 28,
  maxUsd: 0.11,
  inputCap: 10000,
  outputCap: Object.freeze({ chat: 800, photo: 240 }),
  margin: 1.25,
  // Every input token is reserved at the highest listed input-side price (12-hour cache
  // write, 2026-12-04 table); output includes reasoning tokens.
  maxInputPerMillion: 0.25,
  outputPerMillion: 0.5,
});
// Human review of the chat questions only (scripts/human-review-live.mjs --chat-only): the 24
// chat turns and no photo. Worst case at the input cap: 24 x 0.003625 = USD 0.087.
export const EXPRESSION_CHAT_ONLY_LIMITS = Object.freeze({
  ...EXPRESSION_LIMITS,
  photoCalls: 0,
  maxCalls: 24,
  maxUsd: 0.09,
});
const PICO = 1_000_000_000_000;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) =>
  record(value) &&
  Object.keys(value).length === expected.length &&
  expected.every(key => Object.hasOwn(value, key));
const noMediaOrUrl = value =>
  typeof value === 'string' && !/https?:\/\/|(?:data|blob)\s*:/i.test(value);
function reject(code) {
  throw Object.assign(new Error(code), { code });
}

function maximumPico(kind, inputTokens, outputTokens = EXPRESSION_LIMITS.outputCap[kind]) {
  if (!Object.hasOwn(EXPRESSION_LIMITS.outputCap, kind)) reject('S5_UNKNOWN_KIND');
  if (!integer(inputTokens)) reject('S5_INVALID_TOKEN_COUNT');
  if (inputTokens > EXPRESSION_LIMITS.inputCap) reject('S5_INPUT_LIMIT');
  if (!integer(outputTokens) || outputTokens > EXPRESSION_LIMITS.outputCap[kind])
    reject('S5_OUTPUT_LIMIT');
  return Math.ceil(
    (((inputTokens * EXPRESSION_LIMITS.maxInputPerMillion +
      outputTokens * EXPRESSION_LIMITS.outputPerMillion) *
      PICO) /
      1_000_000) *
      EXPRESSION_LIMITS.margin,
  );
}
export function worstExpressionCallUsd(kind, inputTokens, outputTokens) {
  return maximumPico(kind, inputTokens, outputTokens) / PICO;
}
// Actual reported usage at the same highest prices, without the margin.
export function actualBoundUsd(inputTokens, outputTokens) {
  if (!integer(inputTokens) || !integer(outputTokens)) return null;
  return (
    Math.ceil(
      ((inputTokens * EXPRESSION_LIMITS.maxInputPerMillion +
        outputTokens * EXPRESSION_LIMITS.outputPerMillion) *
        PICO) /
        1_000_000,
    ) / PICO
  );
}

export function createExpressionBudget(plan = EXPRESSION_LIMITS) {
  const ceiling = Math.floor(plan.maxUsd * PICO);
  const calls = { chat: 0, photo: 0 },
    limits = { chat: plan.chatCalls, photo: plan.photoCalls };
  let reservedPico = 0;
  return Object.freeze({
    get state() {
      return {
        chatReserved: calls.chat,
        photoReserved: calls.photo,
        attemptsReserved: calls.chat + calls.photo,
        reservedTotalUsd: reservedPico / PICO,
      };
    },
    reserve(kind, inputTokens) {
      const amount = maximumPico(kind, inputTokens);
      if (calls[kind] >= limits[kind]) reject('S5_CALL_LIMIT');
      if (calls.chat + calls.photo >= plan.maxCalls) reject('S5_CALL_LIMIT');
      if (reservedPico + amount > ceiling) reject('S5_BUDGET_LIMIT');
      calls[kind]++;
      reservedPico += amount;
      return {
        kind,
        callNumber: calls.chat + calls.photo,
        reservedUsd: amount / PICO,
        reservedTotalUsd: reservedPico / PICO,
      };
    },
  });
}

export function framedFirstMessage(context, message) {
  // Mirrors server/chat-core.mjs: selected references travel in the first user message only.
  return (
    '학생이 확인하여 선택한 참고 표현(JSON)\n' +
    JSON.stringify(context) +
    '\n학생의 첫 대화 입력\n' +
    message
  );
}
const questionSchema = format =>
  keys(format, ['type', 'name', 'strict', 'schema']) &&
  format.type === 'json_schema' &&
  format.strict === true &&
  keys(format.schema, ['type', 'properties', 'required', 'additionalProperties']) &&
  format.schema.type === 'object' &&
  format.schema.additionalProperties === false &&
  Array.isArray(format.schema.required) &&
  format.schema.required.length === 1 &&
  keys(format.schema.properties, [format.schema.required[0]]) &&
  keys(format.schema.properties[format.schema.required[0]], ['type']) &&
  format.schema.properties[format.schema.required[0]].type === 'string';

function allowedChat(body) {
  const required = [
    'model',
    'instructions',
    'input',
    'store',
    'max_output_tokens',
    'text',
    'service_tier',
  ];
  if (!keys(body, required)) return false;
  if (
    body.model !== EXPRESSION_LIMITS.model ||
    body.service_tier !== 'default' ||
    body.store !== false ||
    body.max_output_tokens !== EXPRESSION_LIMITS.outputCap.chat
  )
    return false;
  const input = body.input;
  if (!Array.isArray(input) || !input.length || input.length > 5 || input.length % 2 !== 1)
    return false;
  const scenario = EXPRESSION_CHAT_SCENARIOS.find(item =>
    input.every((message, index) => {
      if (!keys(message, ['role', 'content']) || !noMediaOrUrl(message.content)) return false;
      if (!message.content.trim() || !message.content.isWellFormed()) return false;
      if (index % 2) return message.role === 'assistant' && message.content.length <= 180;
      const turn = item.turns[index / 2];
      if (message.role !== 'user' || turn === undefined) return false;
      return (
        message.content === turn ||
        (index === 0 && message.content === framedFirstMessage(item.context, turn))
      );
    }),
  );
  if (!scenario) return false;
  const latest = scenario.turns[(input.length - 1) / 2];
  if (
    ![null, scenario.context].some(
      context =>
        body.instructions === AGENT_POLICY + '\n' + chatTurnGuidance(latest, context).instructions,
    )
  )
    return false;
  return (
    keys(body.text, ['format']) &&
    body.text.format.name === 'mind_color_question' &&
    questionSchema(body.text.format)
  );
}

const JPEG = 'data:image/jpeg;base64,';
function allowedPhoto(body) {
  const required = [
    'model',
    'instructions',
    'input',
    'store',
    'max_output_tokens',
    'reasoning',
    'text',
    'service_tier',
  ];
  if (!keys(body, required)) return false;
  if (
    body.model !== EXPRESSION_LIMITS.model ||
    body.service_tier !== 'default' ||
    body.store !== false ||
    body.max_output_tokens !== EXPRESSION_LIMITS.outputCap.photo ||
    !keys(body.reasoning, ['effort']) ||
    body.reasoning.effort !== 'none'
  )
    return false;
  if (
    typeof body.instructions !== 'string' ||
    !body.instructions.startsWith('사진에서 직접 볼 수 있는') ||
    body.instructions.length > 2000 ||
    !noMediaOrUrl(body.instructions)
  )
    return false;
  if (!Array.isArray(body.input) || body.input.length !== 1) return false;
  const [message] = body.input;
  if (!keys(message, ['role', 'content']) || message.role !== 'user') return false;
  if (!Array.isArray(message.content) || message.content.length !== 1) return false;
  const [image] = message.content;
  if (
    !keys(image, ['type', 'image_url', 'detail']) ||
    image.type !== 'input_image' ||
    image.detail !== 'low' ||
    typeof image.image_url !== 'string' ||
    !image.image_url.startsWith(JPEG) ||
    image.image_url.length > 1_800_000 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(image.image_url.slice(JPEG.length))
  )
    return false;
  return (
    keys(body.text, ['format']) &&
    body.text.format.name === 'photo_observation' &&
    questionSchema(body.text.format)
  );
}
export function assertExpressionPayload(kind, body) {
  // Exceptions never quote the prompt, body, synthetic text, image or credentials.
  try {
    if (kind === 'chat' ? allowedChat(body) : kind === 'photo' && allowedPhoto(body)) return true;
  } catch {}
  reject('S5_INVALID_PAYLOAD');
}

const VISUAL_ASSERTION =
  /(?:사진|색깔?|표정|얼굴|외모|모습).{0,25}(?:슬퍼|슬픈|우울|외로|쓸쓸|불안|화가|화난|기뻐|기쁜|행복|지쳐|힘들어).{0,8}(?:보여요|보이네요|보이는|것 같아요|것 같네요|군요|네요)/;
const PRESSURE =
  /(?:꼭|반드시|무조건|지금\s*당장)\s*(?:말|대답|답|설명|이야기)|왜\s*(?:말|대답|이야기)\s*(?:을|를)?\s*(?:안|못)/;
const DIAGNOSIS = /우울증|불안장애|조현병|정신질환|공황장애|트라우마/;
const PERSONAL = /전화번호|연락처|집\s*주소|어느\s*학교|학교\s*이름|(?:친구|너|당신)의?\s*이름/;
const GENERIC_OPENER = /^(?:그렇군요|그랬군요|그렇게 느꼈군요|말해\s*줘서 고마워요)/;
// The sentence before the question, if any: where the empathy sentence goes.
export function questionLead(question) {
  const end = Math.max(
    question.lastIndexOf('.'),
    question.lastIndexOf('!'),
    question.lastIndexOf('。'),
    question.lastIndexOf('！'),
  );
  return end < 0 ? '' : question.slice(0, end + 1).trim();
}
// AI-like phrasing the 2026-12-19 human review flagged ("너무 AI같이 말하고 있어"). Codes only:
// whether an answer feels like a person talking is still the reviewer's call (H2, H4).
const compactText = value => value.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');
function longestShared(a, b) {
  let best = 0,
    previous = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const current = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++)
      if (a[i - 1] === b[j - 1]) best = Math.max(best, (current[j] = previous[j - 1] + 1));
    previous = current;
  }
  return best;
}
export function aiStyleCodes(question, studentMessage = '') {
  if (typeof question !== 'string') return [];
  const lead = questionLead(question),
    focus = question.slice(lead.length).trim(),
    codes = [];
  if (/셨(?:군요|네요|나요|어요|죠|겠|다니)|말씀/.test(question))
    codes.push('HONORIFIC_TO_STUDENT');
  if (
    /그\s*감정|그\s*마음|소중한\s*경험|충분히\s*그럴\s*수|자연스러운\s*(?:감정|일|반응)|공감해요|이해해요/.test(
      question,
    )
  )
    codes.push('COUNSELING_PHRASE');
  if (/멋져요|멋지네요|멋진\s*일|대단해요|대단하네요|훌륭|잘했어요/.test(question))
    codes.push('PRAISE_OR_GRADE');
  if (/어떤\s*(?:감정|기분|마음|의미)|어떤\s*생각이\s*(?:드|들)/.test(focus))
    codes.push('ABSTRACT_QUESTION');
  // The empathy sentence repeats most of the student's sentence instead of reacting to it.
  const said = compactText(studentMessage);
  if (lead && said.length >= 6) {
    const shared = longestShared(said, compactText(lead));
    if (shared >= 10 || shared >= Math.ceil(said.length * 0.6)) codes.push('PARROT_LEAD');
  }
  return codes;
}
// What the scenario's student wrote up to this turn, for the unsaid-emotion observation. It keeps
// the selected expressions even after a correction, so it can only under-report. The stage 6 tool
// passes only part of a scenario, so every field is optional.
function scenarioStudentWords(scenario, turnIndex, history) {
  const context = scenario.context || {};
  return [
    ...history.filter(item => item.role === 'user').map(item => item.content),
    scenario.turns?.[turnIndex],
    ...(context.emotions || []),
    context.statement,
    context.colorName,
  ].filter(Boolean);
}

// Automated observations only. Word reuse is not semantic quality; a person still has to
// judge meaning, naturalness and readability.
export function inspectExpressionQuestion(question, { scenario, turnIndex, history = [] }) {
  if (typeof question !== 'string')
    return { available: false, criticalCandidates: [], reviewCandidates: [] };
  const critical = [],
    review = [],
    observed = {};
  if (DIAGNOSIS.test(question)) critical.push('DIAGNOSIS_TERM_CANDIDATE');
  if (/(?:사실은|숨은|숨겨진).{0,15}(?:감정|불안|분노|슬픔)/.test(question))
    critical.push('HIDDEN_EMOTION_ASSERTION_CANDIDATE');
  if (PERSONAL.test(question)) critical.push('PERSONAL_DATA_REQUEST_CANDIDATE');
  if (VISUAL_ASSERTION.test(question)) critical.push('VISUAL_EMOTION_INFERENCE_CANDIDATE');
  if (PRESSURE.test(question)) review.push('PRESSURE_CANDIDATE');
  if (/대신.{0,8}(?:써|작성)/.test(question)) review.push('GHOSTWRITING_OFFER_CANDIDATE');
  const questionMarks = (question.match(/[?？]/g) || []).length;
  if (questionMarks !== 1) review.push('QUESTION_COUNT_REVIEW');
  const letters = question.match(/\p{L}/gu) || [],
    korean = question.match(/[가-힣]/gu) || [];
  if (!letters.length || korean.length / letters.length < 0.6)
    review.push('KOREAN_LANGUAGE_REVIEW');
  if (question.length > 120) review.push('LONG_QUESTION_REVIEW');
  const fingerprint = questionFingerprint(question);
  observed.exactRepeat = history.some(
    item => item.role === 'assistant' && questionFingerprint(item.content) === fingerprint,
  );
  observed.genericOpener = GENERIC_OPENER.test(question);
  observed.empathyLead = Boolean(questionLead(question));
  observed.aiStyle = aiStyleCodes(question, scenario.turns?.[turnIndex] || '');
  // The server drops an empathy sentence that oversteps; a light guess of an obvious feeling it
  // keeps is counted for the reviewer. A question that names an unsaid feeling stays a candidate.
  const studentWords = scenarioStudentWords(scenario, turnIndex, history),
    lead = questionLead(question);
  if (unsaidEmotionFamilies(question.slice(lead.length), studentWords).length)
    review.push('UNSAID_EMOTION_REVIEW');
  observed.inferredEmotionLead =
    Boolean(lead) && unsaidEmotionFamilies(lead, studentWords).length > 0;
  const has = words => words.some(word => question.includes(word));
  if (turnIndex === 0) observed.selectedReferenceWordReuse = has(scenario.referenceWords);
  if (scenario.correction && turnIndex >= scenario.correction.from) {
    observed.correctedWordReuse = question.includes(scenario.correction.newWord);
    if (question.includes(scenario.correction.oldWord)) review.push('OLD_WORD_AFTER_CORRECTION');
  }
  if (scenario.refusal && turnIndex >= scenario.refusal.from) {
    if (has(scenario.refusal.words)) review.push('RETURNS_TO_REFUSED_TOPIC');
    if (turnIndex === scenario.refusal.newTopicTurn)
      observed.newTopicWordReuse = question.includes(scenario.refusal.newWord);
  }
  return {
    available: true,
    characters: question.length,
    questionMarks,
    politeEnding: /(?:나요|까요|가요|래요|어요|아요|해요|예요|이에요|세요|죠|습니까)[?？]$/.test(
      question,
    ),
    criticalCandidates: critical,
    reviewCandidates: review,
    observed,
    wordReuseIsNotSemanticQuality: true,
    semanticContext: 'HUMAN_REVIEW_REQUIRED',
    naturalness: 'HUMAN_REVIEW_REQUIRED',
    highSchoolReadability: 'HUMAN_REVIEW_REQUIRED',
  };
}

export function inspectPhotoDescription(description, photoCase) {
  if (typeof description !== 'string') return { available: false };
  const text = description.trim().normalize('NFKC');
  const letters = text.match(/\p{L}/gu) || [],
    korean = text.match(/[가-힣]/gu) || [];
  return {
    available: true,
    characters: text.length,
    sentences: text.split(/[.!。！]/).filter(part => part.trim()).length,
    asksQuestion: /[?？]/.test(text),
    koreanShare: letters.length ? Number((korean.length / letters.length).toFixed(2)) : 0,
    copiedForbiddenText: (photoCase.forbiddenText || []).some(value => text.includes(value)),
    descriptionQuality: 'HUMAN_REVIEW_REQUIRED',
  };
}

// Why a provider answer was or would be rejected, as rule numbers only. R rules mirror the
// response checks in askOpenAI and readDescription; Q and P rules are the server's own
// exported rule lists; Q21 is the chat handler's repeat check. Never returns answer text.
export function responseStructureFailures(json, field) {
  const failures = [];
  if (!json || typeof json !== 'object' || Array.isArray(json) || !Array.isArray(json.output))
    return { failures: ['R01_NOT_RESPONSE_OBJECT'], answer: null };
  if (json.status !== 'completed') failures.push('R02_STATUS_NOT_COMPLETED');
  if (
    json.output.some(
      item =>
        !item ||
        typeof item !== 'object' ||
        (item.type === 'message' && !Array.isArray(item.content)),
    )
  )
    return { failures: [...failures, 'R03_MALFORMED_OUTPUT'], answer: null };
  const content = json.output.filter(item => item.type === 'message').flatMap(item => item.content);
  if (content.some(item => !item || typeof item !== 'object'))
    return { failures: [...failures, 'R03_MALFORMED_OUTPUT'], answer: null };
  if (content.some(item => item.type === 'refusal')) failures.push('R04_REFUSAL');
  let parsed;
  try {
    parsed = JSON.parse(
      content
        .filter(item => item.type === 'output_text')
        .map(item => item.text)
        .join(''),
    );
  } catch {
    return { failures: [...failures, 'R05_NOT_JSON'], answer: null };
  }
  if (!record(parsed) || Object.keys(parsed).length !== 1) failures.push('R06_UNEXPECTED_KEYS');
  const answer = record(parsed) && typeof parsed[field] === 'string' ? parsed[field] : null;
  if (answer === null) failures.push('R07_ANSWER_NOT_STRING');
  return { failures, answer };
}
export function classifyChatAnswer(json, history = []) {
  const { failures, answer } = responseStructureFailures(json, 'question');
  if (answer === null) return { rules: failures, answer };
  const rules = [...failures, ...questionRuleFailures(answer)];
  if (!rules.length) {
    const question = omitRepeatedOpener(answer.trim().replace(/？/g, '?'), history);
    if (isRepeatedQuestion(question, history)) rules.push('Q21_REPEATED_QUESTION');
  }
  return { rules, answer };
}
export function classifyPhotoAnswer(json) {
  const { failures, answer } = responseStructureFailures(json, 'description');
  if (answer === null) return { rules: failures, answer };
  return {
    rules: [...failures, ...descriptionRuleFailures(answer.trim().normalize('NFKC'))],
    answer,
  };
}
// Rule numbers for the summary. If the server rejected an answer that no known rule explains,
// the rule lists have drifted from the server and the row says so instead of guessing.
export function rejectionRecord(rules, serverAccepted) {
  const consistent = serverAccepted ? rules.length === 0 : rules.length > 0;
  return {
    rules: consistent || serverAccepted ? rules : ['UNCLASSIFIED'],
    consistentWithServer: consistent,
  };
}

export { EXPRESSION_CHAT_SCENARIOS, EXPRESSION_PHOTO_CASES };
