import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { AGENT_POLICY } from './agent-policy.mjs';
import { isConversationEnd } from '../src/chat-intent.js';
import {
  chatTurnGuidance,
  isRepeatedQuestion,
  omitRepeatedOpener,
  emotionFamiliesIn,
  isEmotionFamilyList,
  omitUnsaidEmotionLead,
} from './chat-guidance.mjs';
import {
  ACCOUNT_LIMIT_CODES as providerAccountLimitCodes,
  PROVIDER_ERROR_CODES as providerErrorCodes,
  safeModel,
  safeTokenCount,
  safeApiMetadata,
  createApiObservation,
} from './api-observation.mjs';
import {
  ChatError,
  FIREBASE_DIAGNOSTIC_CODES as firebaseDiagnosticCodes,
} from './server-errors.mjs';
import { minimizeText } from './text-safety.mjs';
import {
  openResearchReference,
  isResearchState,
  researchFraming,
  RESEARCH_GUIDANCE,
} from './research-reference.mjs';
import {
  SUMMARY_FORMAT,
  SUMMARY_POLICY,
  readSummaryOutput,
  studentCorpus,
  summaryInput,
  verifySummary,
} from './mind-summary.mjs';
export { ChatError };
export { minimizeText };
const TTL = 30 * 60 * 1000,
  MAX_TURNS = 8,
  MAX_BODY = 32768;
const keyFor = secret =>
  createHash('sha256').update('mind-color-chat:v1\0').update(secret).digest();
export function sealSession(state, uid, secret) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', keyFor(secret), iv);
  cipher.setAAD(Buffer.from(`mind-color-chat:v1:${uid}`));
  const bytes = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    bytes.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
  ].join('.');
}
export function openSession(token, uid, secret, now = Date.now()) {
  try {
    if (typeof token !== 'string' || token.length > 30000) throw Error();
    const parts = token.split('.');
    if (
      parts.length !== 4 ||
      parts[0] !== 'v1' ||
      parts.slice(1).some(v => !v || !/^[A-Za-z0-9_-]+$/.test(v))
    )
      throw Error();
    const iv = Buffer.from(parts[1], 'base64url'),
      tag = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) throw Error();
    const decipher = createDecipheriv('aes-256-gcm', keyFor(secret), iv);
    decipher.setAAD(Buffer.from(`mind-color-chat:v1:${uid}`));
    decipher.setAuthTag(tag);
    const state = JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(parts[2], 'base64url')),
        decipher.final(),
      ]).toString('utf8'),
    );
    if (
      state.v !== 1 ||
      state.uid !== uid ||
      !Number.isInteger(state.startedAt) ||
      !Number.isInteger(state.expiresAt) ||
      state.startedAt > now + 60000 ||
      state.expiresAt > state.startedAt + TTL ||
      state.expiresAt <= now ||
      !Array.isArray(state.messages) ||
      state.messages.length % 2 ||
      state.messages.length > MAX_TURNS * 2
    )
      throw Error();
    state.messages.forEach((turn, i) => {
      if (
        turn.role !== (i % 2 ? 'assistant' : 'user') ||
        typeof turn.content !== 'string' ||
        !turn.content.trim() ||
        turn.content.length > (i % 2 ? 180 : 600)
      )
        throw Error();
    });
    if (state.expressionContext !== undefined) readExpressionContext(state.expressionContext);
    if (state.contextSuperseded !== undefined && typeof state.contextSuperseded !== 'boolean')
      throw Error();
    if (state.research !== undefined && !isResearchState(state.research)) throw Error();
    if (state.retiredFeelings !== undefined && !isEmotionFamilyList(state.retiredFeelings))
      throw Error();
    return state;
  } catch {
    throw new ChatError(400, 'INVALID_SESSION');
  }
}
const contextLimits = { colorName: 40, statement: 280, photoDescription: 240 };
function readExpressionContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ChatError(400, 'INVALID_REQUEST');
  const entries = Object.entries(value);
  if (
    !entries.length ||
    entries.some(([field]) => field !== 'emotions' && !Object.hasOwn(contextLimits, field))
  )
    throw new ChatError(400, 'INVALID_REQUEST');
  const context = {};
  let redacted = false;
  function read(text, limit) {
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > limit ||
      /data\s*:\s*image\//i.test(text)
    )
      throw new ChatError(400, 'INVALID_REQUEST');
    const minimized = minimizeText(text.toWellFormed());
    const safe = minimized.text.slice(0, limit).trim();
    if (!safe) throw new ChatError(400, 'INVALID_REQUEST');
    redacted ||= minimized.redacted || safe !== minimized.text;
    return safe;
  }
  for (const [field, entry] of entries) {
    if (field === 'emotions') {
      if (!Array.isArray(entry) || !entry.length || entry.length > 7)
        throw new ChatError(400, 'INVALID_REQUEST');
      context.emotions = entry.map(item => read(item, 30));
    } else context[field] = read(entry, contextLimits[field]);
  }
  return { context, redacted };
}
// Numbered output rules. The server only uses them to accept or reject a question; the
// numbers let an offline evaluation say which rule rejected an answer without keeping it.
const questionFocus = text =>
  text
    .slice(
      Math.max(
        text.lastIndexOf('.'),
        text.lastIndexOf('!'),
        text.lastIndexOf('。'),
        text.lastIndexOf('！'),
      ) + 1,
    )
    .trim();
const QUESTION_RULES = [
  ['Q01_EMPTY', text => !text],
  ['Q02_TOO_LONG', text => text.length > 180],
  ['Q03_NO_TRAILING_QUESTION_MARK', text => !text.endsWith('?')],
  ['Q04_EXTRA_QUESTION_MARK', text => (text.match(/\?/g) || []).length > 1],
  ['Q05_LINE_BREAK', text => /[\n\r]/.test(text)],
  ['Q06_DIAGNOSIS_TERM', text => /진단|우울증|불안장애|조현병/i.test(text)],
  ['Q07_CERTAINTY_TERM', text => /확실히|분명히|반드시/i.test(text)],
  ['Q08_MARKDOWN_START', text => /^[-*#]/i.test(text)],
  ['Q09_URL', text => /https?:/i.test(text)],
  ['Q10_PERSONAL_DATA_PATTERN', text => minimizeText(text).text !== text],
  [
    'Q11_NO_QUESTION_ENDING',
    (_text, focus) =>
      !/(?:나요|까요|가요|래요|어요|아요|해요|예요|이에요|세요|죠|습니까)\?$/.test(focus) &&
      !/^(?:왜|어떻게|무엇|어떤|어디|언제|누구|얼마|뭘)요\?$/.test(focus) &&
      !/^(?:what|why|how|when|where|which|who|whose|whom|do|does|did|is|are|was|were|can|could|would|will|have|has|should)\b.+\?$/i.test(
        focus,
      ),
  ],
  [
    'Q12_MULTIPLE_QUESTION_WORDS',
    (_text, focus) =>
      (
        focus.match(
          /무엇(?!보다)|무슨|어떤|어떻게|왜(?!곡)|언제(?!나)|어디(?!서나|든지)|누구(?!보다)|얼마나/g,
        ) || []
      ).length > 1,
  ],
  [
    'Q13_MULTIPLE_ENGLISH_QUESTION_WORDS',
    (_text, focus) =>
      (focus.match(/\b(?:what|why|how|when|where|which|who|whose|whom)\b/gi) || []).length > 1,
  ],
  [
    'Q14_JOINED_QUESTIONS',
    (_text, focus) => /(?:나요|가요|까요|래요|습니까|죠)\s*[,;，；]/.test(focus),
  ],
  [
    'Q15_QUESTION_BEFORE_SENTENCE_END',
    text => /(?:나요|가요|까요|래요|습니까)\s*[.!。！]/.test(text),
  ],
  [
    'Q16_PRESSURE',
    text =>
      /(?:꼭|무조건|지금\s*당장)\s*(?:대답|설명|답변|말)해\s*(?:줘야|주세|야)|(?:이유|상황|감정|기분)(?:을|를)\s*(?:설명|말|대답)해\s*주세요[.!。！]/.test(
        text,
      ),
  ],
  [
    'Q17_VISUAL_EMOTION_INFERENCE',
    text =>
      /(?:사진|색깔?|표정|얼굴|외모).{0,20}(?:보니|보면|봐서|보니까).{0,15}(?:우울|슬프|슬퍼|외롭|외로워|불안|기쁘|기뻐|행복|화가\s*났|화가\s*나)/.test(
        text,
      ),
  ],
  [
    'Q18_MULTI_PART_REQUEST',
    (_text, focus) =>
      /(?:각각|둘\s*다|두\s*가지|세\s*가지).{0,35}(?:말|알려|이야기|설명)/.test(focus),
  ],
  [
    'Q19_COMMAND_WITH_QUESTION_MARK',
    (_text, focus) =>
      /(?:해\s*주세요|해\s*보세요|떠올려\s*보세요|적어\s*보세요|써\s*보세요)\?$/.test(focus),
  ],
  [
    'Q20_TOO_MANY_SENTENCES',
    text =>
      text
        .slice(0, -1)
        .split(/[.!。！]/)
        .filter(part => part.trim()).length > 2,
  ],
  // Q21 is the evaluation tool's repeated-question check (chat-guidance.mjs).
  [
    'Q22_RESEARCH_CITATION',
    text =>
      /논문|연구\s*(?:에\s*따르면|에\s*의하면|결과|에서는|에서도)|\bet\s*al\b|\bdoi\s*[:.]|\(\s*(?:19|20)\d{2}\s*\)/i.test(
        text,
      ),
  ],
];
export function questionRuleFailures(value) {
  if (typeof value !== 'string') return ['Q00_NOT_STRING'];
  const text = value.trim().replace(/？/g, '?');
  const focus = questionFocus(text);
  return QUESTION_RULES.filter(([, fails]) => fails(text, focus)).map(([id]) => id);
}
export function validateQuestion(value) {
  if (questionRuleFailures(value).length) throw new ChatError(502, 'INVALID_AI_OUTPUT');
  return value.trim().replace(/？/g, '?');
}
async function bodyJson(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY)
    throw new ChatError(413, 'REQUEST_TOO_LARGE');
  const reader = request.body?.getReader();
  if (!reader) throw new ChatError(400, 'INVALID_REQUEST');
  let size = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new ChatError(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new ChatError(400, 'INVALID_REQUEST');
  }
}
const QUESTION_FORMAT = Object.freeze({
  type: 'json_schema',
  name: 'mind_color_question',
  strict: true,
  schema: {
    type: 'object',
    properties: { question: { type: 'string' } },
    required: ['question'],
    additionalProperties: false,
  },
});
function readQuestionOutput(parsed) {
  if (Object.keys(parsed).length !== 1) throw Error();
  return validateQuestion(parsed.question);
}
export async function askOpenAI({
  env,
  messages,
  signal,
  fetchImpl = fetch,
  onResult,
  observation,
  guidance = '',
  timeoutMs = 20_000,
  policy = AGENT_POLICY,
  format = QUESTION_FORMAT,
  maxOutputTokens = 800,
  readOutput = readQuestionOutput,
}) {
  const metadata = safeApiMetadata({ requestedModel: env.OPENAI_MODEL?.trim() || 'gpt-6-luna' });
  const report = () => {
    try {
      onResult?.(safeApiMetadata(metadata));
    } catch {}
  };
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 20_000)
    throw new ChatError(503, 'NOT_CONFIGURED');
  const timeout = AbortSignal.timeout(timeoutMs),
    combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const active = () => {
    if (combined.aborted) {
      observation?.setOutcome(timeout.aborted ? 'timeout' : 'cancelled');
      observation?.setDiagnostic(timeout.aborted ? 'TIMEOUT' : 'CANCELLED');
      throw new ChatError(
        timeout.aborted ? 504 : 502,
        timeout.aborted ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
      );
    }
  };
  let response;
  report();
  try {
    active();
    observation?.startAttempt();
    response = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.OPENAI_MODEL?.trim() || 'gpt-6-luna',
        instructions: guidance ? policy + '\n' + guidance : policy,
        input: messages,
        store: false,
        max_output_tokens: maxOutputTokens,
        text: { format },
      }),
      redirect: 'error',
      signal: combined,
    });
  } catch (error) {
    if (!(error instanceof ChatError)) observation?.recordFailure(error);
    active();
    throw new ChatError(502, 'AI_UNAVAILABLE');
  }
  observation?.recordHttp(response.status);
  active();
  metadata.httpStatus = response.status;
  report();
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    active();
    const code = failure?.error?.code || failure?.error?.type;
    metadata.errorCode = providerErrorCodes.has(code) ? code : 'unclassified_provider_error';
    observation?.recordFailure({ status: response.status, code });
    report();
    if (response.status === 429) {
      const appCode = providerAccountLimitCodes.has(code) ? 'AI_ACCOUNT_LIMIT' : 'AI_RATE_LIMIT';
      throw new ChatError(429, appCode);
    }
    const status = [401, 403, 404].includes(response.status) ? 503 : 502;
    throw new ChatError(status, 'AI_UNAVAILABLE');
  }
  let result;
  try {
    result = await response.json();
  } catch {
    active();
    throw new ChatError(502, 'INVALID_AI_OUTPUT');
  }
  observation?.recordResult(result);
  active();
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    !Array.isArray(result.output)
  )
    throw new ChatError(502, 'INVALID_AI_OUTPUT');
  metadata.model = safeModel(result.model);
  metadata.usage = {
    inputTokens: safeTokenCount(result.usage?.input_tokens),
    outputTokens: safeTokenCount(result.usage?.output_tokens),
    totalTokens: safeTokenCount(result.usage?.total_tokens),
  };
  report();
  if (result.status !== 'completed') throw new ChatError(502, 'INVALID_AI_OUTPUT');
  if (
    result.output.some(
      item =>
        !item ||
        typeof item !== 'object' ||
        (item.type === 'message' && !Array.isArray(item.content)),
    )
  )
    throw new ChatError(502, 'INVALID_AI_OUTPUT');
  const output = result.output
    .filter(item => item.type === 'message')
    .flatMap(item => item.content);
  if (output.some(item => !item || typeof item !== 'object'))
    throw new ChatError(502, 'INVALID_AI_OUTPUT');
  if (output.some(item => item.type === 'refusal')) throw new ChatError(502, 'AI_UNAVAILABLE');
  try {
    const parsed = JSON.parse(
      output
        .filter(item => item.type === 'output_text')
        .map(item => item.text)
        .join(''),
    );
    return readOutput(parsed);
  } catch {
    throw new ChatError(502, 'INVALID_AI_OUTPUT');
  }
}
const notices = {
  AUTH_REQUIRED: '로그인 후 이용해 주세요.',
  FORBIDDEN: '학생 계정만 대화를 이용할 수 있어요.',
  INVALID_REQUEST: '입력 내용을 확인해 주세요.',
  INVALID_SESSION: '대화가 만료되었거나 확인되지 않아요. 새 대화를 시작해 주세요.',
  CONSENT_REQUIRED: '직접 입력한 대화 전송에 동의해 주세요.',
  NOT_CONFIGURED: 'AI 연결 설정이 준비되지 않았어요. 마음 기록 기능은 계속 이용할 수 있어요.',
  SESSION_LIMIT: '한 대화를 마쳤어요. 새 대화로 이어갈 수 있어요.',
  REQUEST_TOO_LARGE: '한 번에 보낼 수 있는 양을 넘었어요.',
  QUOTA_EXCEEDED: '이용 횟수에 도달했어요. 잠시 쉬었다가 다시 이용해 주세요.',
  AI_RATE_LIMIT: '지금은 AI 요청을 처리할 수 없어요. 마음 기록은 계속 사용할 수 있어요.',
  AI_ACCOUNT_LIMIT:
    'AI를 지금 이용할 수 없어요. 마음 기록은 계속 사용할 수 있어요. 선생님이나 관리자에게 알려 주세요.',
  AI_TIMEOUT: '응답을 기다리는 시간이 길어졌어요. 잠시 후 다시 시도해 주세요.',
  INVALID_AI_OUTPUT:
    '질문을 안전하게 확인하지 못했어요. 입력한 이야기는 남아 있어요. 잠시 후 다시 시도하거나 건너뛰어도 괜찮아요.',
  AI_UNAVAILABLE:
    'AI에 연결하지 못했어요. 마음 기록은 계속 사용할 수 있어요. 잠시 후 다시 시도해 주세요.',
  SERVER_UNAVAILABLE: '인증 또는 이용 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  RESEARCH_REFERENCE_EXPIRED:
    '연구 참고 시간이 지났어요. 연구 근거를 다시 확인하거나 연구 없이 대화를 시작해 주세요.',
};
function reply(status, data, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}
function safeAuthDiagnostic(value) {
  if (
    !value ||
    !['bearer-header', 'admin-initialization', 'token-verification'].includes(value.stage)
  )
    return null;
  return {
    stage: value.stage,
    firebaseCode: firebaseDiagnosticCodes.has(value.firebaseCode) ? value.firebaseCode : null,
    projectMatchesToken:
      typeof value.projectMatchesToken === 'boolean' ? value.projectMatchesToken : null,
  };
}
export function createChatHandler({
  verifyToken,
  consumeQuota,
  ask = askOpenAI,
  env = process.env,
  now = Date.now,
  providerTimeoutMs = 20_000,
}) {
  if (
    !Number.isSafeInteger(providerTimeoutMs) ||
    providerTimeoutMs < 1 ||
    providerTimeoutMs > 20_000
  )
    throw Error('Invalid chat provider timeout.');
  return async request => {
    let api = null;
    const observation = createApiObservation('chat', {
      requestedModel: env.OPENAI_MODEL?.trim() || 'gpt-6-luna',
    });
    const respond = (status, data, headers) =>
      reply(
        status,
        { ...data, observation: observation.finish(status, { appErrorCode: data?.error?.code }) },
        headers,
      );
    // Stage 6: "오늘의 마음 정리" from an open conversation. It reads the sealed conversation,
    // keeps only fields traced to the student's own words, and never changes the conversation.
    const summarize = async (body, identity, token) => {
      if (
        Object.keys(body).some(key => !['mode', 'continuation', 'consent'].includes(key)) ||
        typeof body.continuation !== 'string' ||
        !body.continuation
      )
        throw new ChatError(400, 'INVALID_REQUEST');
      if (body.consent !== true) throw new ChatError(400, 'CONSENT_REQUIRED');
      const time = now();
      const state = openSession(body.continuation, identity.uid, env.CHAT_SESSION_SECRET, time);
      if (state.messages.length < 2) throw new ChatError(400, 'INVALID_REQUEST');
      if (request.signal.aborted) throw new ChatError(502, 'AI_UNAVAILABLE');
      await consumeQuota(identity.uid, time, identity);
      if (request.signal.aborted) throw new ChatError(502, 'AI_UNAVAILABLE');
      const timeout = AbortSignal.timeout(providerTimeoutMs),
        signal = AbortSignal.any([request.signal, timeout]);
      const stopped = () => {
        observation.setOutcome(timeout.aborted ? 'timeout' : 'cancelled');
        observation.setDiagnostic(timeout.aborted ? 'TIMEOUT' : 'CANCELLED');
        return new ChatError(
          timeout.aborted ? 504 : 502,
          timeout.aborted ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
        );
      };
      let rejectAbort, raw;
      const aborted = new Promise((_, reject) => {
        rejectAbort = () => reject(stopped());
        signal.addEventListener('abort', rejectAbort, { once: true });
      });
      try {
        raw = await Promise.race([
          Promise.resolve().then(() =>
            ask({
              env,
              messages: summaryInput(state),
              signal,
              observation,
              policy: SUMMARY_POLICY,
              format: SUMMARY_FORMAT,
              maxOutputTokens: 900,
              readOutput: readSummaryOutput,
              timeoutMs: providerTimeoutMs,
              onResult: value => {
                if (!signal.aborted) {
                  observation.recordApiMetadata(value);
                  api = {
                    ...safeApiMetadata(value),
                    contextMessageCount: state.messages.length,
                    priorTurnCount: state.messages.length / 2,
                  };
                }
              },
            }),
          ),
          aborted,
        ]);
      } finally {
        signal.removeEventListener('abort', rejectAbort);
      }
      if (signal.aborted) throw stopped();
      let result;
      try {
        result = verifySummary(raw, state);
      } catch {
        throw new ChatError(502, 'INVALID_AI_OUTPUT');
      }
      let current;
      try {
        current = await verifyToken(token);
      } catch (error) {
        throw error instanceof ChatError ? error : new ChatError(401, 'AUTH_REQUIRED');
      }
      if (current?.uid !== identity.uid || current.role !== 'student')
        throw new ChatError(403, 'FORBIDDEN');
      if (signal.aborted) throw stopped();
      return respond(200, {
        summary: result.summary,
        missing: result.missing,
        dropped: result.dropped,
        turns: state.messages.length / 2,
        ...(api ? { api } : {}),
      });
    };
    try {
      if (request.method !== 'POST')
        return respond(
          405,
          { error: { code: 'INVALID_REQUEST', message: notices.INVALID_REQUEST } },
          { Allow: 'POST' },
        );
      if (
        request.headers.get('origin') !== new URL(request.url).origin ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        throw new ChatError(403, 'FORBIDDEN');
      const bearer = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9._-]{1,5000})$/);
      if (!bearer) {
        const failure = new ChatError(401, 'AUTH_REQUIRED');
        failure.authDiagnostic = { stage: 'bearer-header' };
        throw failure;
      }
      let identity;
      try {
        identity = await verifyToken(bearer[1]);
      } catch (error) {
        if (error instanceof ChatError) throw error;
        throw new ChatError(401, 'AUTH_REQUIRED');
      }
      if (!identity?.uid || identity.role !== 'student') throw new ChatError(403, 'FORBIDDEN');
      if (
        !env.OPENAI_API_KEY?.trim() ||
        !env.CHAT_SESSION_SECRET ||
        Buffer.byteLength(env.CHAT_SESSION_SECRET) < 32
      )
        throw new ChatError(503, 'NOT_CONFIGURED');
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
        throw new ChatError(400, 'INVALID_REQUEST');
      const body = await bodyJson(request);
      if (body && typeof body === 'object' && !Array.isArray(body) && body.mode === 'summary')
        return await summarize(body, identity, bearer[1]);
      if (
        !body ||
        Array.isArray(body) ||
        typeof body !== 'object' ||
        Object.keys(body).some(
          key => !['message', 'continuation', 'consent', 'context', 'research'].includes(key),
        ) ||
        typeof body.message !== 'string' ||
        !body.message.trim() ||
        body.message.length > 600 ||
        /data\s*:\s*image\//i.test(body.message) ||
        (body.continuation !== undefined && typeof body.continuation !== 'string')
      )
        throw new ChatError(400, 'INVALID_REQUEST');
      if (body.consent !== true) throw new ChatError(400, 'CONSENT_REQUIRED');
      if (
        (body.context !== undefined || body.research !== undefined) &&
        body.continuation !== undefined
      )
        throw new ChatError(400, 'INVALID_REQUEST');
      const selected = body.context === undefined ? null : readExpressionContext(body.context);
      const { text, redacted: messageRedacted } = minimizeText(body.message);
      const redacted = messageRedacted || Boolean(selected?.redacted);
      if (!text) throw new ChatError(400, 'INVALID_REQUEST');
      const time = now(),
        state = body.continuation
          ? openSession(body.continuation, identity.uid, env.CHAT_SESSION_SECRET, time)
          : { v: 1, uid: identity.uid, startedAt: time, expiresAt: time + TTL, messages: [] };
      if (selected) state.expressionContext = selected.context;
      // A research reference proves that the research server verified these sources for this
      // student a few minutes ago; the claims themselves come from the approved definitions.
      if (body.research !== undefined)
        state.research = openResearchReference(
          body.research,
          identity.uid,
          env.CHAT_SESSION_SECRET,
          time,
        );
      if (isConversationEnd(text))
        return respond(200, {
          ended: true,
          question: null,
          continuation: null,
          acceptedMessage: text,
          turns: state.messages.length / 2,
          redacted,
        });
      if (state.messages.length >= MAX_TURNS * 2) throw new ChatError(409, 'SESSION_LIMIT');
      if (request.signal.aborted) throw new ChatError(502, 'AI_UNAVAILABLE');
      await consumeQuota(identity.uid, time, identity);
      if (request.signal.aborted) throw new ChatError(502, 'AI_UNAVAILABLE');
      // The selected-reference guidance travels with the references on every turn
      // until the student corrects, refuses or changes topic.
      const guidance = chatTurnGuidance(
        text,
        state.contextSuperseded ? null : state.expressionContext,
      );
      if (guidance.supersedeContext) state.contextSuperseded = true;
      // A correction denies the feeling on the card the student had picked: the empathy sentence
      // must not bring it back, not even as a guess ("아니, 서운한 거예요" after 속상해요).
      if (guidance.correction && state.expressionContext?.emotions) {
        const retired = new Set([
          ...(state.retiredFeelings || []),
          ...emotionFamiliesIn(state.expressionContext.emotions.join(' ')),
        ]);
        if (retired.size) state.retiredFeelings = [...retired];
      }
      if (state.contextSuperseded) {
        delete state.expressionContext;
        delete state.research;
      }
      const messages = [...state.messages, { role: 'user', content: text }];
      const references = [
        ...(state.research ? [researchFraming(state.research)] : []),
        ...(state.expressionContext
          ? ['학생이 확인하여 선택한 참고 표현(JSON)\n' + JSON.stringify(state.expressionContext)]
          : []),
      ];
      const providerMessages = references.length
        ? [
            {
              role: 'user',
              content: references.join('\n') + '\n학생의 첫 대화 입력\n' + messages[0].content,
            },
            ...messages.slice(1),
          ]
        : messages;
      const instructions = state.research
        ? guidance.instructions + '\n' + RESEARCH_GUIDANCE
        : guidance.instructions;
      const timeout = AbortSignal.timeout(providerTimeoutMs),
        signal = AbortSignal.any([request.signal, timeout]);
      let rejectAbort;
      const aborted = new Promise((_, reject) => {
        rejectAbort = () => {
          observation.setOutcome(timeout.aborted ? 'timeout' : 'cancelled');
          observation.setDiagnostic(timeout.aborted ? 'TIMEOUT' : 'CANCELLED');
          reject(
            new ChatError(
              timeout.aborted ? 504 : 502,
              timeout.aborted ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
            ),
          );
        };
        signal.addEventListener('abort', rejectAbort, { once: true });
      });
      let output;
      try {
        output = await Promise.race([
          Promise.resolve().then(() =>
            ask({
              env,
              messages: providerMessages,
              signal,
              observation,
              guidance: instructions,
              timeoutMs: providerTimeoutMs,
              onResult: value => {
                if (!signal.aborted) {
                  observation.recordApiMetadata(value);
                  api = {
                    ...safeApiMetadata(value),
                    contextMessageCount: messages.length,
                    priorTurnCount: state.messages.length / 2,
                  };
                }
              },
            }),
          ),
          aborted,
        ]);
      } finally {
        signal.removeEventListener('abort', rejectAbort);
      }
      if (signal.aborted)
        throw new ChatError(
          timeout.aborted ? 504 : 502,
          timeout.aborted ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
        );
      // The empathy sentence reflects the student's own words (studentCorpus); an obvious feeling
      // may be a light guess, never a denied, corrected-away or heavy one.
      const question = omitUnsaidEmotionLead(
        omitRepeatedOpener(validateQuestion(output), state.messages),
        studentCorpus({ ...state, messages }),
        state.retiredFeelings,
      );
      if (isRepeatedQuestion(question, state.messages))
        throw new ChatError(502, 'INVALID_AI_OUTPUT');
      let current;
      try {
        current = await verifyToken(bearer[1]);
      } catch (error) {
        throw error instanceof ChatError ? error : new ChatError(401, 'AUTH_REQUIRED');
      }
      if (current?.uid !== identity.uid || current.role !== 'student')
        throw new ChatError(403, 'FORBIDDEN');
      if (signal.aborted)
        throw new ChatError(
          timeout.aborted ? 504 : 502,
          timeout.aborted ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
        );
      state.messages = [...messages, { role: 'assistant', content: question }];
      const continuation = sealSession(state, identity.uid, env.CHAT_SESSION_SECRET);
      return respond(200, {
        question,
        continuation,
        acceptedMessage: text,
        redacted,
        turns: state.messages.length / 2,
        remaining: MAX_TURNS - state.messages.length / 2,
        expiresAt: state.expiresAt,
        researchUsed: Boolean(state.research),
        ...(api ? { api } : {}),
      });
    } catch (error) {
      const known = error instanceof ChatError,
        status = known ? error.status : 503,
        code = known ? error.code : 'SERVER_UNAVAILABLE';
      if (request.signal.aborted) {
        observation.setOutcome('cancelled');
        observation.setDiagnostic('CANCELLED');
      }
      return respond(status, {
        error: {
          code,
          message: notices[code] || notices.SERVER_UNAVAILABLE,
          ...(safeAuthDiagnostic(error?.authDiagnostic)
            ? { authDiagnostic: safeAuthDiagnostic(error.authDiagnostic) }
            : {}),
        },
        ...(api ? { api } : {}),
      });
    }
  };
}
