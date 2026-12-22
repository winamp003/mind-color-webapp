import { CHOICES, currentConsent, consentTerm, emptyConsent } from './consent-policy.js';

// No browser persistence. Only a confirmed server snapshot may enable a feature.
export function createConsentController({
  onChange,
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
}) {
  let pending = null,
    epoch = 0,
    account = null,
    stop = null,
    timer = null,
    record = null,
    mode = 'idle',
    busy = false,
    error = '',
    events = null,
    historyRequest = 0;
  const active = () => mode === 'ready' && currentConsent(record, now());
  function state() {
    const valid = active();
    const choices = valid ? { ...record.choices } : emptyConsent();
    // A pending grant cannot enable an operation. A pending withdrawal blocks it now.
    if (pending) for (const key of CHOICES) choices[key] &&= pending[key];
    return {
      ...choices,
      autoShare: valid && choices.teacher ? (record.autoShare ?? null) : null,
      pending: pending && { ...pending },
      ready: mode === 'ready',
      loading: mode === 'loading',
      current: valid,
      expired: Boolean(mode === 'ready' && record && !valid),
      updatedAt: valid ? record.updatedAt.toMillis() : null,
      busy,
      error,
      events,
      term: consentTerm(now()),
    };
  }
  function armExpiry() {
    cancel(timer);
    if (!active()) return;
    const session = epoch;
    timer = schedule(
      () => {
        if (session !== epoch) return;
        if (active()) armExpiry();
        else {
          events = null;
          onChange();
        }
      },
      Math.min(2147483647, Math.max(1, record.expiresAt.toMillis() - now() + 1)),
    );
  }
  function bind(next) {
    const session = ++epoch;
    stop?.();
    cancel(timer);
    pending = null;
    account = next;
    record = null;
    events = null;
    historyRequest++;
    busy = false;
    error = '';
    mode = next ? 'loading' : 'idle';
    if (!next) return;
    stop = next.watch(
      data => {
        if (session !== epoch) return;
        if (
          mode === 'ready' &&
          record?.revision === data?.revision &&
          record?.eventId === data?.eventId
        )
          return;
        record = data;
        mode = 'ready';
        events = null;
        historyRequest++;
        error = '';
        armExpiry();
        onChange();
      },
      terminal => {
        if (session !== epoch || (!terminal && mode === 'loading')) return;
        mode = 'unavailable';
        record = null;
        events = null;
        historyRequest++;
        cancel(timer);
        error = '서버에서 내 선택을 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
        onChange();
      },
    );
  }
  async function set(key, allowed, automatic) {
    if (busy || mode !== 'ready' || !CHOICES.includes(key) || typeof allowed !== 'boolean')
      return false;
    const previous = state();
    if (key !== 'service' && !previous.service) return false;
    const choices = Object.fromEntries(CHOICES.map(k => [k, previous[k]]));
    choices[key] = allowed;
    const session = epoch,
      revision = record?.revision ?? 0;
    busy = true;
    pending = choices.service ? choices : emptyConsent();
    error = '';
    onChange();
    try {
      const eventId = await account.save(choices, revision, automatic);
      if (session !== epoch || mode !== 'ready') return false;
      if ((record?.revision ?? 0) <= revision) {
        const latest = await account.read();
        if (session !== epoch || mode !== 'ready') return false;
        if ((record?.revision ?? 0) <= revision && latest?.revision > revision) {
          record = latest;
          events = null;
          historyRequest++;
          armExpiry();
        }
      }
      if (record?.eventId !== eventId || !active()) throw Error('CONSENT_CHANGED');
      return true;
    } catch {
      if (session === epoch)
        error = '변경을 저장하지 못했어요. 현재 선택과 연결 상태를 확인한 뒤 다시 시도해 주세요.';
      return false;
    } finally {
      if (session === epoch) {
        busy = false;
        pending = null;
        onChange();
      }
    }
  }
  async function history() {
    if (!account || mode !== 'ready' || busy) return;
    if (events) {
      events = null;
      onChange();
      return;
    }
    const request = ++historyRequest;
    try {
      const rows = await account.history();
      if (request === historyRequest) {
        events = rows;
        error = '';
        onChange();
      }
    } catch {
      if (request === historyRequest) {
        error = '변경 이력을 불러오지 못했어요.';
        onChange();
      }
    }
  }
  return {
    get state() {
      return state();
    },
    bind,
    set,
    setAutomatic(value) {
      if (!state().teacher) return false;
      return set('teacher', true, value);
    },
    history,
    retry() {
      if (account && !busy) bind(account);
    },
  };
}
