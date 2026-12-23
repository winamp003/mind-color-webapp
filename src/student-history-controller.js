// Stage 7: the student's 마음 달력 screen state and the "마음 돌아보기" actions. Used by the real app
// (src/app/controllers.js) and the DEV demo. The notes themselves live in the reflection store of
// the current session (getStore); this controller keeps only the shown period and request states,
// so a new session (another store) starts from this month with nothing carried over.
import { dateKey } from './data.js';
import { staffDutiesMode } from './privacy-text.js';
import {
  HISTORY_HASH,
  HISTORY_PERIODS,
  reflectionWording,
  normalizeHistory,
  shiftAnchor,
  dayAfterMove,
  periodRange,
  reflectionId,
  parseReflectionId,
  reflectionError,
} from './student-history.js';

const LOAD_ERROR = '마음 돌아보기를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
const SAVE_ERROR = '저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
const DENIED_ERROR = '저장하지 못했어요. 개인정보와 AI 이용에서 기본 기록 저장을 확인해 주세요.';
const CONSENT_ERROR = '마음 돌아보기를 저장하려면 기본 기록 저장에 동의해 주세요.';
const isCalendar = hash => hash === HISTORY_HASH || hash.startsWith(`${HISTORY_HASH}/`);

export function createStudentHistoryController({
  getStore = () => null,
  isActive = () => true,
  canWrite = () => true,
  today = () => dateKey(),
  onChange = () => {},
  notify = () => {},
  focus = selector => globalThis.document?.querySelector(selector)?.focus({ preventScroll: false }),
  // Goes to the place the student chose after "저장하지 않고 나가기".
  navigate = target => {
    globalThis.location.hash = target;
  },
} = {}) {
  let view = { period: 'month', anchor: today(), day: today() };
  let store = null;
  const loading = new Set(),
    failed = new Set();
  let editing = '',
    confirming = '',
    busy = '',
    error = { id: '', message: '' },
    // The held link or address while the leave question is open: { target, record }.
    leave = null,
    // A record opened from the calendar: its "뒤로" returns to the calendar.
    origin = '';

  function clearRequests() {
    loading.clear();
    failed.clear();
    editing = '';
    confirming = '';
    busy = '';
    error = { id: '', message: '' };
    leave = null;
    origin = '';
  }
  // A different store means another session: nothing of the previous one stays visible.
  function currentStore() {
    const next = getStore() || null;
    if (next !== store) {
      store = next;
      clearRequests();
      view = { period: 'month', anchor: today(), day: today() };
    }
    return store;
  }
  function currentView() {
    view = normalizeHistory(view, today());
    return view;
  }
  const currentId = () => reflectionId(currentView().period, currentView().anchor);
  const setError = (id, message) => {
    error = { id, message };
  };
  // A note typed but not saved, in any week or month of this session.
  const hasUnsaved = () => isActive() && Boolean(currentStore()?.unsaved().length);
  // 계속 쓰기 (or Escape): close the leave question, show the week or month whose note is not
  // saved and put the cursor back in it.
  function stay() {
    leave = null;
    const source = currentStore(),
      now = today();
    const unsaved = source?.unsaved() || [];
    const pending = unsaved.includes(currentId()) ? null : parseReflectionId(unsaved[0]);
    if (pending) {
      const anchor = pending.period === 'month' ? `${pending.key}-01` : pending.key;
      view = normalizeHistory(
        { period: pending.period, anchor, day: dayAfterMove(pending.period, anchor, now) },
        now,
      );
      ensureLoaded();
    }
    onChange();
    focus('#history-reflection-text');
  }

  async function load(id) {
    const source = store;
    loading.add(id);
    failed.delete(id);
    try {
      await source.load(id);
    } catch {
      if (source === store) failed.add(id);
    } finally {
      if (source === store) {
        loading.delete(id);
        onChange();
      }
    }
  }

  function ensureLoaded() {
    if (!isActive()) return;
    const source = currentStore(),
      id = currentId();
    if (!source || !id || loading.has(id) || failed.has(id) || source.peek(id) !== undefined)
      return;
    void load(id);
  }

  async function save(form) {
    const source = currentStore(),
      id = currentId();
    if (!source || !id || busy || form.dataset.periodId !== id) return;
    const field = form.elements?.text;
    const text = typeof field?.value === 'string' ? field.value : (source.draft(id) ?? '');
    source.setDraft(id, text);
    if (!canWrite()) {
      setError(id, CONSENT_ERROR);
      onChange();
      focus('#history-reflection-error');
      return;
    }
    const invalid = reflectionError(text);
    if (invalid) {
      setError(id, invalid);
      onChange();
      focus('#history-reflection-text');
      return;
    }
    busy = id;
    setError('', '');
    onChange();
    let saved = false;
    try {
      await source.save(id, text);
      if (source !== store) return;
      saved = true;
      editing = '';
      source.setDraft(id, undefined);
      notify(`마음 돌아보기를 저장했어요. ${reflectionWording(staffDutiesMode()).visibility}`);
    } catch (failure) {
      if (source === store)
        setError(id, failure?.code === 'permission-denied' ? DENIED_ERROR : SAVE_ERROR);
    } finally {
      if (source === store) {
        busy = '';
        onChange();
        focus(saved ? '#history-reflection-saved' : '#history-reflection-error');
      }
    }
  }

  async function remove(id) {
    const source = store;
    busy = id;
    confirming = '';
    setError('', '');
    onChange();
    let removed = false;
    try {
      await source.remove(id);
      if (source !== store) return;
      removed = true;
      editing = '';
      source.setDraft(id, undefined);
      notify('마음 돌아보기를 지웠어요.');
    } catch (failure) {
      if (source === store)
        setError(id, failure?.code === 'permission-denied' ? DENIED_ERROR : SAVE_ERROR);
    } finally {
      if (source === store) {
        busy = '';
        onChange();
        focus(removed ? '#history-reflection-text' : '#history-reflection-error');
      }
    }
  }

  return {
    get state() {
      const source = currentStore(),
        shown = currentView(),
        id = currentId();
      let reflection = null;
      if (id) {
        const saved = source ? source.peek(id) : undefined;
        const status = !source
          ? 'unavailable'
          : failed.has(id)
            ? 'error'
            : loading.has(id) || saved === undefined
              ? 'loading'
              : 'ready';
        const draft = source?.draft(id);
        reflection = {
          id,
          status,
          saved: saved || null,
          draft: draft ?? (editing === id ? saved?.text || '' : ''),
          // Without a saved note the editor is open; a saved one opens with 고치기.
          editing: status === 'ready' && (!saved || editing === id),
          confirming: confirming === id,
          busy: busy === id,
          error: error.id === id ? error.message : '',
          canWrite: Boolean(canWrite()),
        };
      }
      return {
        ...shown,
        today: today(),
        range: periodRange(shown.period, shown.anchor),
        reflection,
        leaving: Boolean(leave),
      };
    },
    ensureLoaded,
    hasUnsaved,
    // An in-app link was chosen: the real app's capture click listener passes the link, the demo
    // passes its destination. A record opened from the calendar (data-history-record) is
    // remembered for its "뒤로". Returns true when the link is held because a note is not saved;
    // the leave question (stay or leave without saving, AGENTS.md §6) then decides.
    followLink(target, record = '') {
      const href = typeof target === 'string' ? target : target?.getAttribute?.('href') || '';
      const recordId = typeof target === 'string' ? record : target?.dataset?.historyRecord || '';
      if (!isActive() || !href || !currentStore()) return false;
      if (!isCalendar(href) && hasUnsaved()) {
        leave = { target: href, record: recordId };
        onChange();
        return true;
      }
      if (recordId) origin = recordId;
      return false;
    },
    // The back button or a typed address left the calendar with a note not saved: returns the
    // calendar address to put back (the caller replaces the address and redraws), or ''.
    holdHash(hash) {
      if (typeof hash !== 'string' || isCalendar(hash) || !hasUnsaved()) return '';
      leave = { target: hash, record: '' };
      return HISTORY_HASH;
    },
    // Every student render. The calendar origin lasts while the student stays on the calendar
    // or on that record's own pages (detail, 공유·제출 관리); any other page forgets it.
    visit(page, id = '') {
      if (!origin || page === 'history') return;
      if ((page === 'record' || page === 'sharing') && id === origin) return;
      origin = '';
    },
    cameFromCalendar(id) {
      return Boolean(origin) && origin === id && isActive() && getStore() === store;
    },
    // data-action="history-…" buttons. Returns true when the action belongs here.
    async click(action, button) {
      if (typeof action !== 'string' || !action.startsWith('history-')) return false;
      if (!isActive()) return true;
      const source = currentStore(),
        shown = currentView(),
        now = today(),
        id = currentId();
      if (action === 'history-period') {
        const period = button?.dataset?.period;
        if (!HISTORY_PERIODS.includes(period) || period === shown.period) return true;
        const anchor = shown.day || shown.anchor;
        view = normalizeHistory({ period, anchor, day: shown.day || anchor }, now);
      } else if (action === 'history-prev' || action === 'history-next') {
        const anchor = shiftAnchor(shown.period, shown.anchor, action === 'history-prev' ? -1 : 1);
        if (periodRange(shown.period, anchor).start > now) return true;
        view = normalizeHistory(
          { period: shown.period, anchor, day: dayAfterMove(shown.period, anchor, now) },
          now,
        );
      } else if (action === 'history-today') {
        view = normalizeHistory({ period: shown.period, anchor: now, day: now }, now);
      } else if (action === 'history-day') {
        view = normalizeHistory({ ...shown, day: button?.dataset?.day }, now);
      } else if (action === 'history-leave-stay') {
        stay();
        return true;
      } else if (action === 'history-leave-discard') {
        if (!leave) return true;
        const { target, record } = leave;
        leave = null;
        source?.discardDrafts();
        editing = '';
        confirming = '';
        setError('', '');
        if (record) origin = record;
        navigate(target);
        return true;
      } else if (!source || !id || busy) {
        return true;
      } else if (action === 'history-reflection-edit') {
        const saved = source.peek(id);
        if (!saved) return true;
        editing = id;
        if (source.draft(id) === undefined) source.setDraft(id, saved.text);
        onChange();
        focus('#history-reflection-text');
        return true;
      } else if (action === 'history-reflection-cancel') {
        editing = '';
        source.setDraft(id, undefined);
        setError('', '');
        onChange();
        focus('#history-reflection-edit');
        return true;
      } else if (action === 'history-reflection-delete') {
        if (!source.peek(id)) return true;
        confirming = id;
        onChange();
        focus('#history-reflection-delete-confirm');
        return true;
      } else if (action === 'history-reflection-delete-cancel') {
        confirming = '';
        onChange();
        focus('#history-reflection-delete');
        return true;
      } else if (action === 'history-reflection-delete-confirm') {
        if (confirming === id && source.peek(id)) await remove(id);
        return true;
      } else if (action === 'history-reflection-retry') {
        failed.delete(id);
        ensureLoaded();
        onChange();
        return true;
      } else return true;
      // Period, step and day changes: load that period's note, then redraw (focus stays by id).
      ensureLoaded();
      onChange();
      return true;
    },
    // input and compositionend of the note. No redraw while typing: Korean syllables stay whole.
    input(event) {
      const target = event?.target;
      if (target?.id !== 'history-reflection-text') return false;
      if (event.type === 'compositionend') delete target.dataset.composing;
      else target.dataset.composing = String(event.isComposing === true);
      const source = isActive() ? currentStore() : null,
        id = target.form?.dataset?.periodId;
      if (source && id && id === currentId()) source.setDraft(id, target.value);
      const count = globalThis.document?.querySelector('#history-reflection-count');
      if (count) count.textContent = String(target.value.length);
      return true;
    },
    // Synchronous: other forms get false right away, so the caller can still call preventDefault
    // before any await (a form sent by requestSubmit(), such as the chat Enter key, would
    // otherwise navigate). Our own form returns a promise that settles once it is saved.
    submit(event) {
      const form = event?.target;
      if (form?.id !== 'history-reflection-form') return false;
      event.preventDefault();
      return isActive() ? save(form).then(() => true) : true;
    },
    // The cancel event (Escape) of the leave question: the same as 계속 쓰기.
    dismiss(event) {
      if (event?.target?.id !== 'history-leave-dialog') return false;
      event.preventDefault();
      if (isActive()) stay();
      return true;
    },
    // Logout or account change: the store is stopped by its owner; forget the screen state too.
    reset() {
      store = null;
      clearRequests();
      view = { period: 'month', anchor: today(), day: today() };
    },
  };
}
