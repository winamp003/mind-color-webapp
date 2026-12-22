import { apiEndpoint } from './api.js';
import { isConversationEnd } from './chat-intent.js';
import {
  MIND_SUMMARY_FIELDS,
  MIND_SUMMARY_LIST_FIELDS,
  buildMindSummary,
  emptyMindSummaryFields,
  mindSummaryError,
  sameMindSummaryFields,
} from './mind-summary.js';
const referencePattern = /^r1\.[A-Za-z0-9_-]{1,800}\.[A-Za-z0-9_-]{20,100}$/;
// The reference the research panel received with verified cards; only valid before it expires.
export function readResearchReference(value, now = Date.now()) {
  return value &&
    typeof value.topic === 'string' &&
    typeof value.reference === 'string' &&
    referencePattern.test(value.reference) &&
    Number.isSafeInteger(value.expiresAt) &&
    value.expiresAt > now
    ? { topic: value.topic, reference: value.reference, expiresAt: value.expiresAt }
    : null;
}
// A server summary keeps the confirmed shape; anything else is treated as unavailable.
function readSummaryResult(result, turns) {
  const fields = result?.summary;
  if (
    !fields ||
    typeof fields !== 'object' ||
    Object.keys(fields).length !== MIND_SUMMARY_FIELDS.length ||
    !Array.isArray(result.missing) ||
    result.missing.some(field => !MIND_SUMMARY_FIELDS.includes(field)) ||
    result.turns !== turns
  )
    return null;
  const candidate = { v: 1, origin: 'confirmed', ...fields };
  const empty = MIND_SUMMARY_FIELDS.every(field =>
    Array.isArray(fields[field]) ? !fields[field].length : fields[field] === '',
  );
  if (!empty && mindSummaryError(candidate)) return null;
  if (empty && MIND_SUMMARY_FIELDS.some(field => fields[field] === undefined)) return null;
  return { fields: structuredClone(fields), missing: [...result.missing], empty };
}
const summaryInputs = fields =>
  Object.fromEntries(
    MIND_SUMMARY_FIELDS.map(field => [
      field,
      MIND_SUMMARY_LIST_FIELDS.includes(field) ? fields[field].join(', ') : fields[field],
    ]),
  );
const contextLimits = { colorName: 40, statement: 280, photoDescription: 240 };
export function normalizeExpressionContext(value) {
  if (!value) return null;
  const context = {};
  const emotions = Array.isArray(value.emotions)
    ? value.emotions
        .filter(item => typeof item === 'string')
        .slice(0, 7)
        .map(item => item.trim().slice(0, 30))
        .filter(Boolean)
    : [];
  if (emotions.length) context.emotions = emotions;
  for (const [field, limit] of Object.entries(contextLimits)) {
    const text = typeof value[field] === 'string' ? value[field].trim().slice(0, limit) : '';
    if (text) context[field] = text;
  }
  return Object.keys(context).length ? context : null;
}
export function createChatController({
  getToken,
  onChange = () => {},
  fetchImpl = (...args) => fetch(...args),
}) {
  let generation = 0,
    aborter = null;
  let state = {
    messages: [],
    draft: '',
    consent: false,
    expressionContext: null,
    continuation: '',
    busy: false,
    error: '',
    turns: 0,
    remaining: 8,
    ended: false,
    redacted: false,
    research: null,
    researchUsed: false,
    summary: null,
  };
  // One summary per conversation state: asking again without new turns reuses it.
  let summaryCache = null;
  const changed = () => onChange();
  const reset = (ended = false, { keepConsent = false } = {}) => {
    const consent = keepConsent && state.consent;
    generation++;
    aborter?.abort();
    aborter = null;
    state = {
      messages: [],
      draft: '',
      consent,
      expressionContext: null,
      continuation: '',
      busy: false,
      error: '',
      turns: 0,
      remaining: 8,
      ended,
      redacted: false,
      research: null,
      researchUsed: false,
      summary: null,
    };
    summaryCache = null;
    changed();
  };
  const cancel = () => {
    generation++;
    aborter?.abort();
    aborter = null;
    state.busy = false;
    if (state.summary?.phase === 'loading') state.summary = null;
    changed();
  };
  const manualSummary = (error, missing = MIND_SUMMARY_FIELDS) => ({
    phase: 'edit',
    source: 'manual',
    fields: emptyMindSummaryFields(),
    inputs: summaryInputs(emptyMindSummaryFields()),
    missing: [...missing],
    error,
  });
  const reviewSummary = cached =>
    cached.empty
      ? {
          ...manualSummary(
            '대화에서 정리할 표현을 찾지 못했어요. 직접 적거나 더 이야기해도 괜찮아요.',
          ),
        }
      : {
          phase: 'review',
          source: 'ai',
          fields: structuredClone(cached.fields),
          inputs: summaryInputs(cached.fields),
          missing: [...cached.missing],
          error: '',
        };
  return {
    get state() {
      return structuredClone(state);
    },
    setDraft(value) {
      state.draft = value;
    },
    setConsent(value) {
      const next = value === true;
      if (next === state.consent) return;
      if (!next) {
        reset();
        return;
      }
      state.consent = true;
      state.error = '';
      changed();
    },
    reset,
    cancel,
    setExpressionContext(value) {
      const next = state.continuation || state.ended ? null : normalizeExpressionContext(value);
      if (JSON.stringify(next) === JSON.stringify(state.expressionContext)) return;
      state.expressionContext = next;
      if (state.busy) cancel();
      else changed();
    },
    setResearch(value) {
      if (state.continuation || state.ended || state.busy) return;
      const next = value === null ? null : readResearchReference(value);
      if (value !== null && !next) {
        state.error = '연구 참고 시간이 지났어요. 연구 근거를 다시 확인해 주세요.';
        changed();
        return;
      }
      state.research = next;
      state.error = '';
      changed();
    },
    async requestSummary() {
      if (state.busy || state.summary?.phase === 'loading' || !state.continuation || !state.turns)
        return;
      if (!state.consent) {
        state.error = '직접 입력한 대화 텍스트의 전송에 동의해 주세요.';
        changed();
        return;
      }
      if (summaryCache?.continuation === state.continuation) {
        state.summary = reviewSummary(summaryCache.result);
        changed();
        return;
      }
      const continuation = state.continuation,
        turns = state.turns;
      const requestGeneration = ++generation;
      aborter = new AbortController();
      state.summary = { phase: 'loading' };
      state.error = '';
      changed();
      try {
        const token = await getToken();
        if (requestGeneration !== generation) return;
        const response = await fetchImpl(apiEndpoint('chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ mode: 'summary', consent: true, continuation }),
          redirect: 'error',
          signal: AbortSignal.any([aborter.signal, AbortSignal.timeout(30000)]),
        });
        if (requestGeneration !== generation) return;
        const result = response.headers.get('content-type')?.includes('application/json')
          ? await response.json()
          : null;
        if (requestGeneration !== generation) return;
        if (!response.ok || !result)
          throw Error(
            typeof result?.error?.message === 'string'
              ? result.error.message
              : 'AI 정리를 만들지 못했어요.',
          );
        const read = readSummaryResult(result, turns);
        if (!read) throw Error('AI 정리를 확인하지 못했어요.');
        summaryCache = { continuation, result: read };
        state.summary = reviewSummary(read);
      } catch (error) {
        if (requestGeneration !== generation) return;
        state.summary =
          error?.name === 'AbortError'
            ? null
            : manualSummary(
                (error?.name === 'TimeoutError'
                  ? '응답 시간이 길어졌어요.'
                  : error?.code?.startsWith('auth/')
                    ? '로그인 상태를 확인하지 못했어요.'
                    : error.message || 'AI 정리를 만들지 못했어요.') +
                  ' 직접 적어서 정리할 수 있어요.',
              );
      } finally {
        if (requestGeneration === generation) {
          aborter = null;
          changed();
        }
      }
    },
    editSummary() {
      if (state.summary?.phase !== 'review' && state.summary?.phase !== 'confirmed') return;
      state.summary = { ...state.summary, phase: 'edit', error: '' };
      changed();
    },
    // Typing only updates the remembered value; the screen is not redrawn while composing.
    setSummaryField(field, value) {
      if (state.summary?.phase !== 'edit' || !MIND_SUMMARY_FIELDS.includes(field)) return;
      state.summary.inputs[field] = String(value);
    },
    confirmSummary() {
      const current = state.summary;
      if (current?.phase !== 'review' && current?.phase !== 'edit') return null;
      const fields = current.phase === 'review' ? current.fields : current.inputs;
      const draft = buildMindSummary(fields, 'confirmed');
      if (draft.error) {
        state.summary = { ...current, error: draft.error };
        changed();
        return null;
      }
      const origin =
        current.source === 'manual'
          ? 'manual'
          : sameMindSummaryFields(draft.summary, current.fields)
            ? 'confirmed'
            : 'edited';
      const saved = { ...draft.summary, origin };
      state.summary = {
        ...current,
        phase: 'confirmed',
        saved,
        inputs: summaryInputs(saved),
        error: '',
      };
      changed();
      return structuredClone(saved);
    },
    continueTalking() {
      if (!state.summary || state.summary.phase === 'loading') return;
      state.summary = null;
      changed();
    },
    discardSummary() {
      if (state.summary?.phase === 'loading') cancel();
      state.summary = null;
      changed();
    },
    async send() {
      if (state.busy || state.summary) return;
      if (isConversationEnd(state.draft)) {
        reset(true, { keepConsent: true });
        return;
      }
      if (!state.consent) {
        state.error = '직접 입력한 대화 텍스트의 전송에 동의해 주세요.';
        changed();
        return;
      }
      if (!state.draft.trim() || state.draft.length > 600) {
        state.error = '600자 이내의 이야기를 적어 주세요.';
        changed();
        return;
      }
      if (state.remaining === 0 || state.ended) {
        state.error = '새 대화로 시작해 주세요.';
        changed();
        return;
      }
      if (!state.continuation && state.research && !readResearchReference(state.research)) {
        state.research = null;
        state.error = '연구 참고 시간이 지났어요. 연구 근거를 다시 확인하거나 그대로 보내 주세요.';
        changed();
        return;
      }
      const message = state.draft.trim();
      const requestGeneration = ++generation;
      aborter = new AbortController();
      state.busy = true;
      state.error = '';
      changed();
      try {
        const token = await getToken();
        if (requestGeneration !== generation) return;
        const response = await fetchImpl(apiEndpoint('chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            message,
            consent: true,
            ...(state.continuation
              ? { continuation: state.continuation }
              : {
                  ...(state.expressionContext ? { context: state.expressionContext } : {}),
                  ...(state.research ? { research: state.research.reference } : {}),
                }),
          }),
          redirect: 'error',
          signal: AbortSignal.any([aborter.signal, AbortSignal.timeout(30000)]),
        });
        if (requestGeneration !== generation) return;
        if (!response.headers.get('content-type')?.includes('application/json'))
          throw Error(
            'AI 서버를 이용할 수 없어요. 마음 기록은 계속 사용할 수 있어요. 선생님이나 관리자에게 알려 주세요.',
          );
        const result = await response.json();
        if (requestGeneration !== generation) return;
        if (!response.ok && result.error?.code === 'RESEARCH_REFERENCE_EXPIRED')
          state.research = null;
        if (!response.ok)
          throw Error(
            typeof result.error?.message === 'string'
              ? result.error.message
              : '요청을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.',
          );
        if (result.ended === true && result.continuation === null) {
          reset(true, { keepConsent: true });
          return;
        }
        if (
          typeof result.question !== 'string' ||
          !result.question.trim() ||
          result.question.length > 180 ||
          typeof result.continuation !== 'string' ||
          !result.continuation ||
          result.continuation.length > 30000 ||
          typeof result.acceptedMessage !== 'string' ||
          !result.acceptedMessage.trim() ||
          result.acceptedMessage.length > 600 ||
          result.turns !== state.turns + 1 ||
          result.turns > 8 ||
          result.remaining !== 8 - result.turns
        )
          throw Error('AI 응답을 확인하지 못했어요. 다시 시도해 주세요.');
        state.messages.push(
          { role: 'user', content: result.acceptedMessage },
          { role: 'assistant', content: result.question },
        );
        state.expressionContext = null;
        state.researchUsed = !state.continuation
          ? result.researchUsed === true
          : state.researchUsed && result.researchUsed === true;
        state.research = null;
        state.continuation = result.continuation;
        state.turns = result.turns;
        state.remaining = result.remaining;
        state.redacted = Boolean(result.redacted);
        state.draft = '';
      } catch (error) {
        if (requestGeneration === generation)
          state.error =
            error?.name === 'AbortError'
              ? '요청을 취소했어요.'
              : error?.name === 'TimeoutError'
                ? '응답 시간이 길어졌어요. 잠시 후 다시 시도해 주세요.'
                : error?.code?.startsWith('auth/')
                  ? '로그인 상태를 확인하지 못했어요. 다시 로그인해 주세요.'
                  : error.message || '서버에 연결하지 못했어요.';
      } finally {
        if (requestGeneration === generation) {
          state.busy = false;
          aborter = null;
          changed();
        }
      }
    },
  };
}
