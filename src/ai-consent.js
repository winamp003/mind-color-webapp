// Legacy browser preference. The real app reads only the notice dismissal, never old AI grants.
export const AI_CONSENT_VERSION = 1;
const options = ['text', 'photo'];

const blank = () => ({ noticeRead: false, text: false, photo: false });
function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}
export function createAiConsentStore({ storage = browserStorage(), noticeOnly = false } = {}) {
  const fields = noticeOnly ? ['noticeRead'] : ['noticeRead', ...options];
  let uid = null,
    cache = blank(),
    storageAvailable = Boolean(storage);
  const key = field => 'mind-color:ai-consent:' + encodeURIComponent(uid) + ':' + field;
  function state() {
    if (!uid) return blank();
    if (storageAvailable) {
      try {
        cache = Object.fromEntries(
          fields.map(field => [field, storage.getItem(key(field)) === String(AI_CONSENT_VERSION)]),
        );
      } catch {
        storageAvailable = false;
        cache = blank();
      }
    }
    return { ...cache };
  }
  function save(field, allowed) {
    const current = state();
    if (!uid) return current;
    cache = { ...current, [field]: allowed === true };
    if (storageAvailable) {
      try {
        if (cache[field]) storage.setItem(key(field), String(AI_CONSENT_VERSION));
        else storage.removeItem(key(field));
      } catch {
        storageAvailable = false;
      }
    }
    return { ...cache };
  }
  return {
    get state() {
      return state();
    },
    bind(identity) {
      const next = typeof identity === 'string' && identity ? identity : null;
      if (uid !== next) {
        uid = next;
        cache = blank();
      }
      return state();
    },
    set(field, allowed) {
      return !noticeOnly && options.includes(field) ? save(field, allowed) : state();
    },
    markNoticeRead() {
      return save('noticeRead', true);
    },
    ownsStorageKey(value) {
      return Boolean(uid && (value === null || fields.some(field => value === key(field))));
    },
  };
}
