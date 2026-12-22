import { apiEndpoint } from './api.js';
import { RESEARCH_TOPICS } from './research-topics.js';
import { readResearchReference } from './chat.js';

const emptyState = () => ({
  open: false,
  topic: '',
  consent: false,
  busy: false,
  status: 'idle',
  sources: [],
  error: '',
  reference: null,
});
const displayText = (value, limit) =>
  typeof value === 'string' ? value.trim().slice(0, limit) : '';
const fallbackError = '자료를 가져오지 못했어요. 잠시 후 다시 시도해 주세요.';

function publicUrl(value) {
  if (typeof value !== 'string' || value.length > 1000) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function readEvidence(value) {
  if (
    typeof value?.claim !== 'string' ||
    typeof value?.quote !== 'string' ||
    value.claim.length > 800 ||
    value.quote.length > 500
  )
    return null;
  const claim = value.claim.trim(),
    quote = value.quote.trim();
  return claim && quote ? { claim, quote } : null;
}

function readSource(value) {
  if (!value || typeof value !== 'object') return null;
  const title = displayText(value.title, 360),
    journal = displayText(value.journal, 240);
  const primary = readEvidence(value);
  const year = value.year;
  const sourceVersion =
    typeof value.sourceVersion === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(value.sourceVersion)
      ? value.sourceVersion
      : '';
  const authors = Array.isArray(value.authors)
    ? value.authors
        .slice(0, 40)
        .map(author => displayText(author, 150))
        .filter(Boolean)
    : [];
  if (
    !title ||
    !journal ||
    !primary ||
    !Number.isInteger(year) ||
    year < 1500 ||
    year > 2100 ||
    !authors.length
  )
    return null;
  const extra = Array.isArray(value.additionalEvidence)
    ? readEvidence(value.additionalEvidence[0])
    : null;
  return {
    title,
    journal,
    ...primary,
    year,
    authors,
    doi: displayText(value.doi, 250),
    url: publicUrl(value.url),
    additionalEvidence:
      extra && (extra.claim !== primary.claim || extra.quote !== primary.quote) ? [extra] : [],
    sourceVersion,
    scopeNote: displayText(value.scopeNote, 350),
    edition: sourceVersion && value.edition === 'text-only-extract' ? 'text-only-extract' : '',
    licenceUrl:
      value.licenceUrl === 'https://creativecommons.org/licenses/by/4.0/' ? value.licenceUrl : '',
  };
}

function researchError(status) {
  if (status === 401 || status === 403) return '승인된 학생 계정으로 다시 로그인해 주세요.';
  if (status === 429) return '잠시 후 다시 자료를 찾아 주세요.';
  if (status === 503)
    return '참고 자료 검색 연결을 확인해 주세요. 마음 기록과 대화는 계속할 수 있어요.';
  return fallbackError;
}

export function createResearchController({
  getToken,
  onChange = () => {},
  fetchImpl = (...args) => fetch(...args),
}) {
  let state = emptyState();
  let generation = 0;
  let activeRequest = null;

  function abort() {
    generation++;
    activeRequest?.abort();
    activeRequest = null;
  }

  function reset({ notify = false, keepConsent = false } = {}) {
    const consent = keepConsent && state.consent;
    abort();
    state = { ...emptyState(), consent };
    if (notify) onChange();
  }

  return {
    get state() {
      return structuredClone(state);
    },
    reset,
    cancel() {
      if (!state.busy) return;
      abort();
      state = { ...state, busy: false, status: 'idle', sources: [], error: '', reference: null };
      onChange();
    },
    toggle() {
      if (state.open) {
        reset({ notify: true, keepConsent: true });
        return;
      }
      state.open = true;
      onChange();
    },
    setTopic(value) {
      if (!state.open) return;
      const topic = typeof value === 'string' && Object.hasOwn(RESEARCH_TOPICS, value) ? value : '';
      if (topic === state.topic) return;
      abort();
      state = { ...emptyState(), open: true, topic, consent: state.consent };
      onChange();
    },
    setConsent(value) {
      if (!state.open || state.consent === (value === true)) return;
      if (value === true) state.consent = true;
      else {
        abort();
        state = { ...emptyState(), open: true, topic: state.topic };
      }
      onChange();
    },
    async search() {
      if (
        !state.open ||
        state.busy ||
        !state.consent ||
        !Object.hasOwn(RESEARCH_TOPICS, state.topic)
      )
        return;
      const topic = state.topic;
      // Repeated searches still go to the server: its five-minute cache answers the same
      // topic without another File Search call and issues a fresh reference each time.
      const attempt = ++generation;
      const request = new AbortController();
      activeRequest = request;
      state = { ...state, busy: true, error: '', status: 'idle', sources: [], reference: null };
      onChange();

      try {
        const token = await getToken();
        if (attempt !== generation) return;
        const response = await fetchImpl(apiEndpoint('research-search'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ topic, consent: true }),
          redirect: 'error',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
        });
        if (attempt !== generation) return;
        if (!response.ok) {
          state.error = researchError(response.status);
          return;
        }

        const result = await response.json();
        if (attempt !== generation) return;
        if (!Array.isArray(result?.sources) || !['ok', 'no-evidence'].includes(result.status)) {
          state.error = fallbackError;
          return;
        }
        if (result.status === 'no-evidence') {
          state.status = 'no-evidence';
          return;
        }

        const unique = new Map();
        for (const value of result.sources.slice(0, 10)) {
          const source = readSource(value);
          if (!source) continue;
          const key =
            source.doi.toLowerCase() || JSON.stringify([source.title, source.year, source.journal]);
          if (!unique.has(key)) unique.set(key, source);
          if (unique.size === 3) break;
        }
        if (!unique.size) {
          state.error = fallbackError;
          return;
        }
        state.status = 'ok';
        state.sources = [...unique.values()];
        const reference = readResearchReference({
          topic,
          reference: result.reference,
          expiresAt: result.referenceExpiresAt,
        });
        state.reference = reference;
      } catch (error) {
        if (attempt !== generation) return;
        state.error =
          error?.name === 'TimeoutError'
            ? '자료를 찾는 데 시간이 걸리고 있어요. 잠시 후 다시 시도해 주세요.'
            : error?.code?.startsWith('auth/')
              ? researchError(401)
              : fallbackError;
      } finally {
        if (attempt === generation) {
          state.busy = false;
          activeRequest = null;
          onChange();
        }
      }
    },
  };
}
