import { apiEndpoint } from './api.js';
import { isConversationEnd } from './chat-intent.js';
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
  };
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
    };
    changed();
  };
  const cancel = () => {
    generation++;
    aborter?.abort();
    aborter = null;
    state.busy = false;
    changed();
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
    async send() {
      if (state.busy) return;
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
              : state.expressionContext
                ? { context: state.expressionContext }
                : {}),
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
