import { doc, serverTimestamp } from 'firebase/firestore';
import { apiEndpoint } from '../api.js';

export function signalAutomaticChange(writer, db, classId) {
  writer.set(doc(db, 'classes', classId, 'autoFeed', 'status'), { updatedAt: serverTimestamp() });
}

// Only a notification timestamp is readable through the teacher SDK. Resolve all
// data again on the server. Never reuse a response after a change or disconnection.
export function createTeacherAutoFeed({ getToken, onChange, fetchImpl = fetch }) {
  let generation = 0,
    records = [],
    until = 0,
    abort,
    timer,
    failed = false;
  function clear() {
    generation++;
    abort?.abort();
    clearTimeout(timer);
    records = [];
    until = 0;
    failed = false;
  }
  function expire() {
    const remaining = until - Date.now();
    if (remaining <= 0) {
      clear();
      onChange();
      return;
    }
    timer = setTimeout(expire, Math.min(remaining, 2147483647));
  }
  async function refresh(classId) {
    const visible = records.length || failed;
    clear();
    if (visible) onChange();
    if (!classId || !getToken || globalThis.navigator?.onLine === false) return;
    const version = generation;
    abort = new AbortController();
    try {
      const token = await getToken();
      if (version !== generation) return;
      const response = await fetchImpl(apiEndpoint('auto-sharing'), {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw Error('AUTO_ACCESS');
      const data = await response.json();
      if (version !== generation) return;
      if (
        !Number.isSafeInteger(data.expiresAt) ||
        data.expiresAt <= Date.now() ||
        !Array.isArray(data.records)
      )
        throw Error('AUTO_ACCESS');
      records = data.records;
      until = data.expiresAt;
      expire();
    } catch {
      if (version !== generation) return;
      failed = true;
    }
    onChange();
  }
  return {
    clear,
    refresh,
    get failed() {
      return failed;
    },
    get records() {
      return Date.now() < until ? records : [];
    },
  };
}
