// Stage 8 help requests in the browser (docs/HELP_REQUESTS_20261220.md). Students choose one
// kind of help, may pick short phrases or write a little, and see an honest status; teachers with
// a homeroom or counselor duty see the requests they receive and move the status. Everything is
// kept in tab memory only; reset() (logout, account change) forgets drafts and drops late answers.
// Only what the student chose or wrote is sent: never records, AI chat, photos, colours, emotions.
import { apiEndpoint } from './api.js';
import {
  HELP_MESSAGE_MAX,
  HELP_NOTE_MAX,
  HELP_PRESETS,
  HELP_STAFF_NOTE_MAX,
  HELP_TYPES,
  cleanHelpText,
  helpNeedsConfirm,
} from './help-request-policy.js';

// Messages for a request that did not go through. Each one says plainly that nothing was delivered.
export const HELP_SEND_ERRORS = {
  HELP_REQUESTS_UNAVAILABLE: '앱에서 보내는 도움 요청은 아직 열리지 않았어요.',
  NO_HOMEROOM:
    '담임 선생님이 아직 앱에 연결되어 있지 않아요. 선생님께 직접 말하거나 상담 선생님 요청을 골라 주세요.',
  NO_COUNSELOR: '상담 선생님이 아직 앱에 지정되지 않았어요. 담임 선생님께 직접 말해 주세요.',
  NO_RECIPIENT: '요청을 받을 선생님이 아직 앱에 지정되지 않았어요.',
  RATE_LIMITED: '오늘은 요청을 많이 보냈어요. 보낸 요청에 말을 덧붙여 주세요.',
  AUTH_REQUIRED: '로그인을 다시 확인해 주세요.',
  NOT_ALLOWED: '지금 계정으로는 도움 요청을 보낼 수 없어요.',
  INVALID_REQUEST: '보낼 내용을 다시 확인해 주세요.',
};
const studentErrors = {
  ...HELP_SEND_ERRORS,
  REQUEST_NOT_FOUND: '이 요청을 찾을 수 없어요. 목록을 다시 불러와 주세요.',
  REQUEST_CLOSED: '이미 마무리되었거나 취소한 요청이에요.',
  NOTE_LIMIT: '이 요청에는 더 덧붙일 수 없어요. 선생님께 직접 말해 주세요.',
};
const staffErrors = {
  HELP_REQUESTS_UNAVAILABLE: '도움 요청 기능이 아직 켜져 있지 않아요.',
  AUTH_REQUIRED: '권한을 다시 확인해 주세요. 다시 로그인하면 해결될 수 있어요.',
  NOT_ALLOWED: '지금 계정으로는 도움 요청을 볼 수 없어요.',
  REQUEST_NOT_FOUND: '이 요청을 볼 수 없어요. 담당이 바뀌었을 수 있어요.',
  STATUS_CHANGED: '다른 선생님이 먼저 상태를 바꿨어요. 목록을 다시 불러왔어요.',
  INVALID_STATUS: '지금 상태에서는 고를 수 없는 단계예요.',
  NOTE_REQUIRED: '마무리 메모를 짧게 적어 주세요.',
  NO_COUNSELOR:
    '상담 선생님이 아직 지정되지 않아 연결할 수 없어요. 관리자에게 상담 업무 지정을 요청해 주세요.',
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
};
const fallback = '서버와 연결하지 못했어요.';
const studentInitial = () => ({
  loaded: false,
  loading: false,
  error: '',
  unavailable: false,
  requests: [],
  draft: { type: '', message: '', presets: [] },
  sending: false,
  // { kind: 'sent' | 'failed' | 'existing', id?, code? }
  result: null,
  note: { id: '', text: '', busy: false, error: '' },
  cancel: { id: '', busy: false, error: '' },
});
const staffInitial = () => ({
  loaded: false,
  loading: false,
  error: '',
  view: 'open',
  duties: null,
  requests: [],
  loadedAt: null,
  pending: null,
  busyId: '',
  notice: null,
});
const initial = () => ({ student: studentInitial(), staff: staffInitial() });

// Focus after a redraw: the send result, a request card, its note box or the staff confirm box.
export function focusHelpResult(hint) {
  if (!hint || !globalThis.document) return;
  const [kind, id = ''] = String(hint).split(':');
  const selector =
    kind === 'result'
      ? '#help-result'
      : kind === 'note'
        ? `#help-note-text-${CSS.escape(id)}`
        : kind === 'cancel'
          ? `#help-cancel-${CSS.escape(id)}`
          : kind === 'card'
            ? `#help-card-${CSS.escape(id)}`
            : kind === 'confirm'
              ? `#help-confirm-${CSS.escape(id)}`
              : kind === 'compose'
                ? '#help-type-legend'
                : '';
  const target = selector && document.querySelector(selector);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

export function createHelpRequestsController({
  getToken,
  getRole,
  onChange,
  send = fetch,
  now = Date.now,
}) {
  let state = initial();
  async function call(current, body) {
    const token = await getToken();
    if (current !== state) return null;
    const response = await send(apiEndpoint('help-requests'), {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(Error('REQUEST_FAILED'), { code: data.code, status: response.status });
    return current === state ? data : null;
  }
  const codeOf = error => (typeof error?.code === 'string' ? error.code : '');
  const replace = (list, request) => list.map(row => (row.id === request.id ? request : row));

  // ---- student ----
  async function loadMine() {
    const current = state;
    const s = current.student;
    s.loading = true;
    s.error = '';
    onChange();
    try {
      const result = await call(current, { action: 'mine' });
      if (!result || current !== state) return;
      s.requests = Array.isArray(result.requests) ? result.requests : [];
      s.loaded = true;
      s.unavailable = false;
    } catch (error) {
      if (current !== state) return;
      if (codeOf(error) === 'HELP_REQUESTS_UNAVAILABLE') s.unavailable = true;
      else s.error = studentErrors[codeOf(error)] || fallback + ' 보낸 요청을 불러오지 못했어요.';
    } finally {
      if (current === state) {
        s.loading = false;
        onChange();
      }
    }
  }
  async function sendRequest() {
    const current = state;
    const s = current.student;
    const { type, presets } = s.draft;
    if (s.sending || !HELP_TYPES.includes(type)) return;
    const message = cleanHelpText(s.draft.message, HELP_MESSAGE_MAX);
    if (message === null) {
      s.result = { kind: 'failed', code: 'INVALID_REQUEST' };
      return onChange('result');
    }
    s.sending = true;
    s.result = null;
    onChange();
    try {
      const result = await call(current, { action: 'create', type, message, presets });
      if (!result || current !== state) return;
      s.requests = [result.request, ...s.requests.filter(row => row.id !== result.request.id)];
      s.result = { kind: 'sent', id: result.request.id, type };
      s.draft = { type: '', message: '', presets: [] };
    } catch (error) {
      if (current !== state) return;
      const code = codeOf(error);
      if (code === 'ALREADY_OPEN') {
        s.result = { kind: 'existing', type };
        s.loaded = false;
        void loadMine();
      } else {
        // Not delivered. The draft stays so the student can try again or call instead.
        if (code === 'HELP_REQUESTS_UNAVAILABLE') s.unavailable = true;
        s.result = { kind: 'failed', code, type };
      }
    } finally {
      if (current === state) {
        s.sending = false;
        onChange('result');
      }
    }
  }
  async function sendNote() {
    const current = state;
    const s = current.student;
    const { id } = s.note;
    const text = cleanHelpText(s.note.text, HELP_NOTE_MAX);
    if (!id || s.note.busy) return;
    if (!text) {
      s.note.error = '덧붙일 말을 적어 주세요.';
      return onChange('note:' + id);
    }
    s.note.busy = true;
    s.note.error = '';
    onChange();
    try {
      const result = await call(current, { action: 'note', id, text });
      if (!result || current !== state) return;
      s.requests = replace(s.requests, result.request);
      s.note = { id: '', text: '', busy: false, error: '' };
      onChange('card:' + id);
    } catch (error) {
      if (current !== state) return;
      s.note.busy = false;
      s.note.error = (studentErrors[codeOf(error)] || fallback) + ' 덧붙인 말은 전달되지 않았어요.';
      onChange('note:' + id);
    }
  }
  async function cancelRequest() {
    const current = state;
    const s = current.student;
    const { id } = s.cancel;
    if (!id || s.cancel.busy) return;
    s.cancel.busy = true;
    s.cancel.error = '';
    onChange();
    try {
      const result = await call(current, { action: 'cancel', id });
      if (!result || current !== state) return;
      s.requests = replace(s.requests, result.request);
      s.cancel = { id: '', busy: false, error: '' };
      if (s.result?.id === id) s.result = null;
      onChange('card:' + id);
    } catch (error) {
      if (current !== state) return;
      s.cancel.busy = false;
      s.cancel.error = (studentErrors[codeOf(error)] || fallback) + ' 취소하지 못했어요.';
      onChange('cancel:' + id);
    }
  }
  function studentClick(action, data) {
    const s = state.student;
    if (action === 'send' || action === 'retry') return sendRequest();
    if (action === 'reload') {
      if (s.loading) return;
      s.error = '';
      return loadMine();
    }
    if (action === 'again') {
      s.result = null;
      s.draft = { type: '', message: '', presets: [] };
      return onChange('compose');
    }
    if (action === 'note-open') {
      if (!s.requests.some(row => row.id === data.id && row.canNote)) return;
      s.note = { id: data.id, text: '', busy: false, error: '' };
      return onChange('note:' + data.id);
    }
    if (action === 'note-close') {
      if (s.note.busy) return;
      const id = s.note.id;
      s.note = { id: '', text: '', busy: false, error: '' };
      return onChange('card:' + id);
    }
    if (action === 'note-send') return sendNote();
    if (action === 'cancel-ask') {
      if (!s.requests.some(row => row.id === data.id && row.canCancel)) return;
      s.cancel = { id: data.id, busy: false, error: '' };
      return onChange('cancel:' + data.id);
    }
    if (action === 'cancel-keep') {
      if (s.cancel.busy) return;
      const id = s.cancel.id;
      s.cancel = { id: '', busy: false, error: '' };
      return onChange('card:' + id);
    }
    if (action === 'cancel-confirm') return cancelRequest();
  }

  // ---- staff ----
  async function loadInbox() {
    const current = state;
    const t = current.staff;
    t.loading = true;
    t.error = '';
    onChange();
    try {
      const result = await call(current, { action: 'inbox', view: t.view });
      if (!result || current !== state) return;
      t.duties = result.duties || null;
      t.requests = Array.isArray(result.requests) ? result.requests : [];
      t.loadedAt = result.loadedAt ?? now();
      t.loaded = true;
    } catch (error) {
      if (current !== state) return;
      t.error = staffErrors[codeOf(error)] || fallback + ' 요청 목록을 불러오지 못했어요.';
    } finally {
      if (current === state) {
        t.loading = false;
        onChange();
      }
    }
  }
  async function updateStatus(id, status, note = '') {
    const current = state;
    const t = current.staff;
    const row = t.requests.find(item => item.id === id);
    if (!row || t.busyId || !row.next.includes(status)) return;
    t.busyId = id;
    t.notice = null;
    onChange();
    try {
      const result = await call(current, {
        action: 'update',
        id,
        status,
        expected: row.status,
        note,
      });
      if (!result || current !== state) return;
      t.requests = replace(t.requests, result.request);
      t.pending = null;
      t.notice = { id, ok: true, status };
      t.busyId = '';
      onChange('card:' + id);
    } catch (error) {
      if (current !== state) return;
      const code = codeOf(error);
      t.busyId = '';
      t.notice = {
        id,
        ok: false,
        message: staffErrors[code] || fallback + ' 상태를 바꾸지 못했어요.',
      };
      if (code === 'STATUS_CHANGED' || code === 'REQUEST_NOT_FOUND') {
        t.pending = null;
        void loadInbox();
      }
      onChange(t.pending?.id === id ? 'confirm:' + id : 'card:' + id);
    }
  }
  function staffClick(action, data) {
    const t = state.staff;
    if (action === 'staff-reload') {
      if (t.loading) return;
      t.pending = null;
      t.notice = null;
      return loadInbox();
    }
    if (action === 'staff-view') {
      if (t.loading || !['open', 'done'].includes(data.view) || t.view === data.view) return;
      Object.assign(t, {
        view: data.view,
        requests: [],
        loaded: false,
        pending: null,
        notice: null,
      });
      return loadInbox();
    }
    if (action === 'status') {
      const row = t.requests.find(item => item.id === data.id);
      if (!row || t.busyId || !row.next.includes(data.status)) return;
      // Referral widens who sees the request and closing ends it: both ask first.
      if (helpNeedsConfirm(data.status)) {
        t.pending = { id: row.id, status: data.status, note: '', error: '' };
        t.notice = null;
        return onChange('confirm:' + row.id);
      }
      return updateStatus(row.id, data.status);
    }
    if (action === 'status-cancel') {
      const id = t.pending?.id;
      t.pending = null;
      return onChange(id ? 'card:' + id : undefined);
    }
    if (action === 'status-confirm') {
      const pending = t.pending;
      if (!pending || t.busyId) return;
      const note = cleanHelpText(pending.note, HELP_STAFF_NOTE_MAX);
      if (note === null || (pending.status === 'closed' && !note)) {
        pending.error = staffErrors.NOTE_REQUIRED;
        return onChange('confirm:' + pending.id);
      }
      pending.error = '';
      return updateStatus(pending.id, pending.status, note);
    }
  }

  // Called while drawing: loads what the page needs once; a failed load waits for 다시 불러오기.
  function ensure(page) {
    const role = getRole();
    if (role === 'student' && page === 'help') {
      const s = state.student;
      if (!s.loaded && !s.loading && !s.error && !s.unavailable) void loadMine();
    }
    if (role === 'teacher' && page === 'alerts') {
      const t = state.staff;
      if (!t.loaded && !t.loading && !t.error) void loadInbox();
    }
  }
  function click(button) {
    const { helpAction: action, id, status, view } = button.dataset;
    const role = getRole();
    if (role === 'student') return studentClick(action, { id });
    if (role === 'teacher') return staffClick(action, { id, status, view });
  }
  // Text boxes keep their draft without a redraw, so a Korean syllable is never cut.
  function input(event) {
    const target = event.target;
    const field = target?.dataset?.helpField;
    if (!['message', 'note', 'staff-note'].includes(field)) return false;
    target.dataset.composing = String(event.isComposing === true);
    const role = getRole();
    if (field === 'message' && role === 'student' && !state.student.sending) {
      state.student.draft.message = target.value;
      const count = globalThis.document?.querySelector('#help-message-count');
      if (count) count.textContent = target.value.length + ' / ' + HELP_MESSAGE_MAX;
    }
    if (field === 'note' && role === 'student' && state.student.note.id === target.dataset.id)
      state.student.note.text = target.value;
    if (
      field === 'staff-note' &&
      role === 'teacher' &&
      state.staff.pending?.id === target.dataset.id
    )
      state.staff.pending.note = target.value;
    if (event.type === 'compositionend' && target.dataset.renderDeferred === 'true') {
      delete target.dataset.renderDeferred;
      onChange();
    }
    return true;
  }
  function change(event) {
    const target = event.target;
    const field = target?.dataset?.helpField;
    if (!['type', 'preset'].includes(field)) return false;
    const s = state.student;
    if (getRole() !== 'student' || s.sending) return true;
    if (field === 'type' && HELP_TYPES.includes(target.value)) {
      s.draft.type = target.value;
      s.result = null;
      onChange();
    }
    if (field === 'preset' && HELP_PRESETS.some(([key]) => key === target.value)) {
      const chosen = new Set(s.draft.presets);
      if (target.checked) chosen.add(target.value);
      else chosen.delete(target.value);
      s.draft.presets = HELP_PRESETS.map(([key]) => key).filter(key => chosen.has(key));
    }
    return true;
  }
  return {
    get state() {
      return state;
    },
    reset() {
      state = initial();
    },
    ensure,
    click,
    input,
    change,
  };
}
