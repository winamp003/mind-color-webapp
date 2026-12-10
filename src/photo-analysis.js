import { apiEndpoint } from './api.js';

export const PHOTO_DESCRIPTION_MAX_LENGTH = 240;
const idle = () => ({ phase: 'idle', consent: false, description: '', error: '' });
const generalError = '사진 설명을 가져오지 못했어요. 설명 없이 계속할 수 있어요.';
function uploadError(status) {
  if (status === 401 || status === 403) return '학생 계정으로 다시 로그인해 주세요.';
  if (status === 429) return '사진 설명 이용 한도에 도달했어요. 설명 없이 계속할 수 있어요.';
  if ([400, 413, 415].includes(status))
    return '이 사진은 분석할 수 없어요. 다른 사진을 선택하거나 설명 없이 계속해 주세요.';
  if (status === 504) return '응답을 기다리는 시간이 길어졌어요. 설명 없이 계속할 수 있어요.';
  return generalError;
}
export function createPhotoAnalysisController({
  getToken,
  onChange,
  fetchImpl = (...args) => fetch(...args),
}) {
  let state = idle(),
    generation = 0,
    active = null;
  const requested = new Set();
  function clear({ newDraft = false, notify = true } = {}) {
    generation++;
    active?.abort();
    active = null;
    if (newDraft) requested.clear();
    state = idle();
    if (notify) onChange();
  }
  return {
    get state() {
      return { ...state };
    },
    get confirmedDescription() {
      return state.phase === 'confirmed' ? state.description : '';
    },
    clear,
    cancel(options) {
      if (state.phase === 'loading') clear(options);
    },
    writeDescription() {
      generation++;
      active?.abort();
      active = null;
      state = { ...idle(), phase: 'review' };
      onChange();
    },
    setConsent(value) {
      if (state.phase !== 'idle' && state.phase !== 'error') return;
      state.consent = value === true;
      onChange();
    },
    async analyze(image) {
      if (!state.consent || (state.phase !== 'idle' && state.phase !== 'error')) return;
      if (
        typeof image !== 'string' ||
        !image.startsWith('data:image/jpeg;base64,') ||
        image.length > 1_800_000
      ) {
        state = { ...idle(), phase: 'error', error: uploadError(400) };
        onChange();
        return;
      }
      const attempt = ++generation,
        request = new AbortController();
      active = request;
      state = { ...idle(), phase: 'loading' };
      onChange();
      try {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(image));
        if (attempt !== generation) return;
        const fingerprint = Array.from(new Uint8Array(digest), byte =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        if (requested.has(fingerprint)) {
          state = {
            ...idle(),
            phase: 'error',
            error:
              '이 사진은 이미 분석을 요청했어요. 다른 사진을 선택하거나 설명 없이 계속할 수 있어요.',
          };
          return;
        }
        const token = await getToken();
        if (attempt !== generation) return;
        requested.add(fingerprint);
        const response = await fetchImpl(apiEndpoint('photo-analyze'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ image, consent: true }),
          redirect: 'error',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
        });
        if (attempt !== generation) return;
        if (!response.ok) {
          state = { ...idle(), phase: 'error', error: uploadError(response.status) };
          return;
        }
        const payload = await response.json();
        if (attempt !== generation) return;
        const description =
          typeof payload?.description === 'string' ? payload.description.trim() : '';
        if (!description || description.length > PHOTO_DESCRIPTION_MAX_LENGTH) throw Error();
        state = { ...idle(), phase: 'review', description };
      } catch (error) {
        if (attempt === generation)
          state = {
            ...idle(),
            phase: 'error',
            error: uploadError(error?.name === 'TimeoutError' ? 504 : undefined),
          };
      } finally {
        if (attempt === generation) {
          active = null;
          onChange();
        }
      }
    },
    setDescription(value) {
      if (state.phase === 'review')
        state.description = value.slice(0, PHOTO_DESCRIPTION_MAX_LENGTH);
    },
    confirm() {
      if (state.phase !== 'review') return;
      const description = state.description.trim();
      if (description) state = { ...idle(), phase: 'confirmed', description };
      else state.error = '설명을 적거나 설명 없이 계속해 주세요.';
      onChange();
    },
    edit() {
      if (state.phase !== 'confirmed') return;
      state.phase = 'review';
      onChange();
    },
  };
}
