// Teacher duty screens (추가 기능 5, D1·D3; docs/ROLES_AND_FIRST_LOGIN_20261220.md). Every read
// goes through the staff-access server, which checks a fresh token, the latest Auth role, the
// assignment, the active enrollment and the paper consent registry, and logs the access without
// content. This controller keeps the answers in tab memory only and drops late answers.
import { apiEndpoint } from './api.js';
import { kstDateKey } from './school-roster.js';
import { normalizeFeedbackInput } from './feedback-notes.js';
import { periodStartsAfter, shiftOverviewAnchor } from './homeroom-overview.js';
import { askHideComment } from './comment-hide-dialog.js';

const errors = {
  AUTH_REQUIRED: '권한을 다시 확인해 주세요. 다시 로그인하면 해결될 수 있어요.',
  NOT_ALLOWED: '지금 계정으로는 이 화면을 볼 수 없어요.',
  NOT_HOMEROOM: '이 학급의 담임으로 확인되지 않아요. 관리자에게 학급 배정을 확인해 주세요.',
  NOT_SUBJECT_TEACHER: '이 학급의 수업 담당으로 등록되어 있지 않아요.',
  NOT_TEMP_ADMIN: '임시 관리자로 지정되어 있지 않아요.',
  PERIOD_CLOSED: '임시 관리자 기간이 아니에요.',
  STUDENT_NOT_FOUND: '이 학급에서 학생을 찾을 수 없어요. 학급이 바뀌었을 수 있어요.',
  CONSENT_REQUIRED: '종이 동의서가 확인되지 않은 학생이에요. 기록을 볼 수 없어요.',
  CLASS_NOT_FOUND: '학급을 찾을 수 없어요. 운영이 끝났을 수 있어요.',
  STAFF_DUTIES_UNAVAILABLE: '교사 업무 기능이 아직 켜져 있지 않아요.',
  RECORD_NOT_FOUND: '이 기록을 찾을 수 없어요. 학생이 기록을 지웠을 수 있어요.',
  INVALID_COMMENT: '전할 말을 1,000자 이내로 적거나 스티커를 하나 골라 주세요.',
  REQUEST_ID_CONFLICT: '같은 요청이 다른 내용으로 이미 처리됐어요. 다시 보내 주세요.',
  COMMENT_NOT_FOUND: '소통을 찾을 수 없어요. 이미 가려졌을 수 있어요.',
  NOT_COMMENT_AUTHOR: '내가 남긴 소통만 가릴 수 있어요.',
  MONTH_OUT_OF_RANGE: '이번 학년도에, 이 학급에 들어온 뒤의 기록만 볼 수 있어요.',
};
const fallback = '정보를 불러오지 못했어요. 잠시 뒤 다시 불러와 주세요.';
export const DUTY_PAGES = ['homeroom', 'mood', 'browse'];
const homeroomClasses = duties => duties?.homeroom || [];
const subjectClasses = duties => {
  const seen = new Map();
  for (const item of duties?.subjects || [])
    for (const room of item.classes || [])
      if (!seen.has(room.id)) seen.set(room.id, { ...room, subject: item.subject });
  return [...seen.values()];
};
export const dutyClasses = (page, duties) =>
  page === 'homeroom' ? homeroomClasses(duties) : page === 'mood' ? subjectClasses(duties) : [];
// Only the menus for the duties the signed-in teacher holds right now.
export function dutyNav(duties) {
  if (!duties) return [];
  return [
    ...(homeroomClasses(duties).length ? [['homeroom', 'users', '우리 반 기록']] : []),
    ...(subjectClasses(duties).length ? [['mood', 'palette', '수업 분위기']] : []),
    ...(duties.tempAdmin?.active ? [['browse', 'search', '기록 둘러보기']] : []),
  ];
}
export const currentMonth = (ms = Date.now()) => kstDateKey(ms).slice(0, 7);
export function shiftMonth(month, step) {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, value - 1 + step, 1));
  return date.toISOString().slice(0, 7);
}
const view = () => ({
  classId: '',
  overview: null,
  studentUid: '',
  month: '',
  // The months the server allows for the open student ({first, last}); kept while paging.
  allowed: null,
  detail: null,
  loading: false,
  error: '',
  // 우리 반 한눈에 (homeroom only): its own period and request state.
  summary: overviewState(),
  // Homeroom comments: the open form, drafts by record (tab memory only) and the last request id.
  commentFor: '',
  commentBusy: false,
  commentError: '',
  commentNotice: '',
  drafts: new Map(),
  pending: null,
});
const overviewState = (period = 'week', anchor = '') => ({
  period,
  anchor,
  data: null,
  loading: false,
  error: '',
});
const newRequestId = () => globalThis.crypto.randomUUID();
// Where keyboard focus goes after a redraw removed or disabled the pressed control (the
// focusStaffResult pattern). The controller passes a list of selectors; the first one that exists
// and is not disabled wins. Only when the focus fell to the page: a teacher who already moved on
// keeps their place, and a focus the redraw kept (by id) stays.
const quoted = value => '"' + String(value).replace(/["\\]/g, '\\$&') + '"';
const studentButton = (page, uid) =>
  `[data-duty-action="student"][data-page=${quoted(page)}][data-uid=${quoted(uid)}]`;
const commentButton = recordId =>
  `[data-duty-action="comment-open"][data-record=${quoted(recordId)}]`;
export function focusDutyResult(hint) {
  const doc = globalThis.document;
  if (!Array.isArray(hint) || !doc) return;
  const active = doc.activeElement;
  if (active && active !== doc.body && active.isConnected !== false) return;
  for (const selector of hint) {
    const target = doc.querySelector(selector);
    if (!target || target.disabled) continue;
    target.focus({ preventScroll: true });
    // A region (tabindex="-1") shows its start; a control just comes into view.
    const region = target.getAttribute?.('tabindex') === '-1';
    const top = target.getBoundingClientRect?.().top;
    if (!region) target.scrollIntoView?.({ block: 'nearest' });
    else if (typeof top === 'number' && (top < 0 || top > (globalThis.innerHeight || 0)))
      target.scrollIntoView?.({ block: 'start' });
    return;
  }
}
const initial = () => ({
  loaded: false,
  loading: false,
  error: '',
  duties: null,
  homeroom: view(),
  browse: view(),
  mood: { classId: '', days: 7, data: null, loading: false, error: '' },
  browseClasses: null,
  period: null,
});

export function createStaffAccessController({
  getToken,
  onChange,
  send = fetch,
  now = Date.now,
  // Hiding a comment on a shared copy needs the teacher's selected class (src/app/controllers.js).
  getClassId = () => '',
  notify = () => {},
  confirmHide = askHideComment,
  requestId = newRequestId,
}) {
  let state = initial();
  async function call(current, body) {
    const token = await getToken();
    if (current !== state) return null;
    const response = await send(apiEndpoint('staff-access'), {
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
  const message = error => errors[error?.code] || fallback;
  // One request at a time per screen; the answer is dropped if the session or screen moved on.
  async function load(target, body, apply, hint) {
    const current = state;
    target.loading = true;
    target.error = '';
    onChange(hint);
    try {
      const result = await call(current, body);
      if (!result || current !== state) return;
      apply(result);
    } catch (error) {
      if (current !== state) return;
      target.error = message(error);
    } finally {
      if (current === state) {
        target.loading = false;
        onChange(hint);
      }
    }
  }
  async function loadDuties() {
    const current = state;
    current.loading = true;
    current.error = '';
    try {
      const result = await call(current, { action: 'mine' });
      if (!result || current !== state) return;
      current.duties = result.duties || null;
      current.loaded = true;
    } catch (error) {
      if (current !== state) return;
      current.error = message(error);
    } finally {
      if (current === state) {
        current.loading = false;
        onChange();
      }
    }
  }
  function ensurePage(page, hint) {
    if (!state.loaded) return;
    if (page === 'homeroom' || page === 'mood') {
      const target = page === 'homeroom' ? state.homeroom : state.mood;
      const rooms = dutyClasses(page, state.duties);
      if (!rooms.some(room => room.id === target.classId)) {
        Object.assign(target, page === 'homeroom' ? view() : { data: null, error: '' });
        target.classId = rooms[0]?.id || '';
      }
      if (!target.classId || target.loading || target.error) return;
      if (page === 'homeroom' && !target.overview)
        void load(
          target,
          { action: 'homeroom-class', classId: target.classId },
          result => {
            target.overview = result;
          },
          hint,
        );
      if (page === 'homeroom') loadSummary(target);
      if (page === 'mood' && !target.data)
        void load(
          target,
          { action: 'subject-mood', classId: target.classId, days: target.days },
          result => {
            target.data = result;
          },
          hint,
        );
      return;
    }
    if (page !== 'browse' || !state.duties?.tempAdmin?.active) return;
    const target = state.browse;
    if (target.loading || target.error) return;
    if (!state.browseClasses) {
      void load(target, { action: 'temp-admin-classes' }, result => {
        state.browseClasses = result.classes || [];
        state.period = result.period || null;
      });
      return;
    }
    if (target.classId && !target.overview)
      void load(
        target,
        { action: 'temp-admin-class', classId: target.classId },
        result => {
          target.overview = result;
          state.period = result.period || state.period;
        },
        hint,
      );
  }
  // 우리 반 한눈에: one request per class and period; an answer for an earlier choice is dropped.
  function loadSummary(target, hint) {
    const summary = target.summary;
    if (!target.classId || summary.data || summary.loading || summary.error) return;
    if (!summary.anchor) summary.anchor = kstDateKey(now());
    void load(
      summary,
      {
        action: 'homeroom-summary',
        classId: target.classId,
        period: summary.period,
        anchor: summary.anchor,
      },
      result => {
        if (target.summary === summary) summary.data = result;
      },
      hint,
    );
  }
  function summaryClick(action, { period, step }) {
    const target = state.homeroom;
    const summary = target.summary;
    if (summary.loading) return;
    const today = kstDateKey(now());
    let next = null;
    if (action === 'summary-period' && ['day', 'week', 'month'].includes(period))
      next = overviewState(period, summary.anchor || today);
    if (action === 'summary-today') next = overviewState(summary.period, today);
    if (action === 'summary-step') {
      const anchor = shiftOverviewAnchor(
        summary.period,
        summary.anchor || today,
        Number(step) === -1 ? -1 : 1,
      );
      if (periodStartsAfter(summary.period, anchor, today)) return;
      next = overviewState(summary.period, anchor);
    }
    if (!next) return;
    target.summary = next;
    // The period buttons are disabled while counting: the overview region takes the focus.
    const focus = ['#homeroom-overview', '#duty-homeroom'];
    loadSummary(target, focus);
    onChange(focus);
  }
  const draftOf = (target, recordId) => target.drafts.get(recordId) || { text: '', sticker: '' };
  // One immutable comment on a record shown in 우리 반 기록. The same request id is sent again for a
  // retry of the same draft, so a lost answer never becomes a second comment.
  async function sendComment(form) {
    const current = state;
    const target = state.homeroom;
    const detail = target.detail;
    const recordId = form?.dataset?.record;
    const record = detail?.records?.find(item => item.id === recordId);
    if (!record || target.commentBusy || target.loading || recordId !== target.commentFor) return;
    const draft = draftOf(target, recordId);
    const input = normalizeFeedbackInput(draft);
    if (input.error) {
      target.commentError = input.error;
      return onChange();
    }
    const same =
      target.pending?.recordId === recordId &&
      target.pending.text === input.text &&
      target.pending.sticker === input.sticker;
    if (!same)
      target.pending = { recordId, text: input.text, sticker: input.sticker, id: requestId() };
    target.commentBusy = true;
    target.commentError = '';
    target.commentNotice = '';
    // The send button is disabled while sending; the (read-only) text keeps the focus.
    onChange(['#duty-comment-text', '#duty-detail']);
    let sent = false;
    try {
      const result = await call(current, {
        action: 'homeroom-comment',
        classId: target.classId,
        uid: target.studentUid,
        recordId,
        requestId: target.pending.id,
        text: input.text,
        sticker: input.sticker,
      });
      if (!result || current !== state || target.detail !== detail) return;
      const list = Array.isArray(record.comments) ? record.comments : [];
      if (!list.some(item => item.id === result.comment?.id))
        record.comments = [...list, result.comment];
      target.drafts.delete(recordId);
      target.pending = null;
      target.commentFor = '';
      target.commentNotice = recordId;
      sent = true;
    } catch (error) {
      if (current !== state) return;
      if (error?.code === 'REQUEST_ID_CONFLICT') target.pending = null;
      target.commentError = message(error);
    } finally {
      if (current === state) {
        target.commentBusy = false;
        // Sent: the form is gone, so back to this record's 소통 남기기 (its notice is announced).
        onChange(
          sent ? [commentButton(recordId), '#duty-detail'] : ['#duty-comment-text', '#duty-detail'],
        );
      }
    }
  }
  // The author hides a comment (user decision C1): on a private record here, or on a shared or
  // submitted copy in the teacher's class screens. The server checks the author and the class.
  let hiding = false;
  async function hideComment(button) {
    const { kind, commentId, feedbackId, noteId } = button.dataset;
    const target = state.homeroom;
    const body =
      kind === 'record'
        ? target.detail && {
            action: 'record-comment-hide',
            classId: target.classId,
            uid: target.studentUid,
            commentId,
          }
        : kind === 'copy' && getClassId()
          ? {
              action: 'copy-comment-hide',
              classId: getClassId(),
              feedbackId,
              noteId: noteId || '',
            }
          : null;
    if (!body || hiding) return;
    hiding = true;
    const current = state,
      detail = target.detail;
    try {
      if (!(await confirmHide())) return;
      if (current !== state) return;
      await call(current, body);
      if (current !== state) return;
      let recordId = '';
      if (kind === 'record' && target.detail === detail)
        for (const record of detail.records || []) {
          if ((record.comments || []).some(item => item.id === commentId)) recordId = record.id;
          record.comments = (record.comments || []).filter(item => item.id !== commentId);
        }
      notify('가렸어요. 학생 화면에서도 보이지 않아요.');
      onChange(recordId ? [commentButton(recordId), '#duty-detail'] : undefined);
    } catch (error) {
      if (current === state) notify(message(error));
    } finally {
      hiding = false;
    }
  }
  // Called while drawing a teacher page: starts what is missing, never repeats a failed load.
  // The duties are read on any teacher page, because the menu shows only the duties held.
  function ensure(page) {
    if (!state.loaded) {
      // The redraw after the answer calls this again for the page shown at that time.
      if (!state.loading && !state.error) void loadDuties();
      return;
    }
    ensurePage(page);
  }
  function openStudent(page, uid, month = currentMonth(now())) {
    const target = state[page];
    if (!target?.classId || target.loading) return;
    if (target.studentUid !== uid) target.allowed = null;
    target.studentUid = uid;
    target.month = month;
    target.detail = null;
    if (page === 'homeroom')
      Object.assign(target, { commentFor: '', commentError: '', commentNotice: '' });
    void load(
      target,
      {
        action: page === 'homeroom' ? 'homeroom-student' : 'temp-admin-student',
        classId: target.classId,
        uid,
        month,
      },
      result => {
        target.detail = result;
        target.allowed =
          typeof result.allowed?.first === 'string' && typeof result.allowed.last === 'string'
            ? { first: result.allowed.first, last: result.allowed.last }
            : null;
        if (result.period) state.period = result.period;
      },
      // The list (or the month buttons, while loading) is replaced: the record view takes focus.
      ['#duty-detail'],
    );
  }
  function click(button) {
    const { dutyAction: action, page, uid, step, days } = button.dataset;
    if (action === 'reload') {
      // Duties are read again too: an assignment may have ended since the last answer.
      state = initial();
      ensure(page);
      // 다시 불러오기 is replaced while loading: its page region takes the focus.
      return onChange(['#duty-' + page]);
    }
    if (action === 'student') return openStudent(page, uid);
    if (['summary-period', 'summary-step', 'summary-today'].includes(action))
      return summaryClick(action, button.dataset);
    if (action === 'comment-hide') return void hideComment(button);
    if (action === 'comment-open' || action === 'comment-cancel') {
      const target = state.homeroom;
      if (target.commentBusy) return;
      const closing = target.commentFor;
      target.commentFor = action === 'comment-open' ? button.dataset.record || '' : '';
      target.commentError = '';
      target.commentNotice = '';
      onChange(action === 'comment-cancel' ? [commentButton(closing), '#duty-detail'] : undefined);
      if (action === 'comment-open')
        globalThis.document?.getElementById('duty-comment-text')?.focus({ preventScroll: true });
      return;
    }
    if (action === 'close') {
      const target = state[page];
      if (!target || target.loading) return;
      const uid = target.studentUid;
      Object.assign(target, {
        studentUid: '',
        month: '',
        allowed: null,
        detail: null,
        error: '',
      });
      // Back to the same student's 기록 보기 in the list.
      return onChange([studentButton(page, uid), `#duty-class-${page}`, `#duty-${page}`]);
    }
    if (action === 'month') {
      const target = state[page];
      if (!target?.studentUid || target.loading) return;
      const next = shiftMonth(target.month, Number(step) === -1 ? -1 : 1);
      // Only the months the server allows (this school year, since the student joined).
      const allowed = target.allowed;
      if (next > (allowed?.last || currentMonth(now())) || (allowed && next < allowed.first))
        return;
      return openStudent(page, target.studentUid, next);
    }
    if (action === 'days') {
      const value = Number(days);
      if (![7, 30].includes(value) || state.mood.loading || state.mood.days === value) return;
      Object.assign(state.mood, { days: value, data: null, error: '' });
      // The period buttons are disabled while counting: the mood region takes focus.
      ensurePage('mood', ['#duty-mood']);
      return onChange(['#duty-mood']);
    }
  }
  function change(target) {
    const { dutyField: field, page } = target.dataset;
    if (field !== 'class' || !['homeroom', 'mood', 'browse'].includes(page)) return false;
    const current = state[page];
    if (current.loading) return true;
    const allowed =
      page === 'browse'
        ? (state.browseClasses || []).map(room => room.id)
        : dutyClasses(page, state.duties).map(room => room.id);
    if (target.value && !allowed.includes(target.value)) return true;
    if (page === 'mood') Object.assign(current, { classId: target.value, data: null, error: '' });
    else Object.assign(current, view(), { classId: target.value });
    // The class picker is disabled while loading: its page region takes focus.
    const hint = [`#duty-class-${page}`, `#duty-${page}`];
    ensurePage(page, hint);
    onChange(hint);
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
    change,
    // input and compositionend of the comment form: the draft is kept without a redraw, so Korean
    // syllables stay whole. A redraw held during composition runs once the syllable is done.
    input(event) {
      const element = event?.target;
      const target = state.homeroom;
      const recordId = element?.closest?.('#duty-comment-form')?.dataset?.record;
      if (element?.id === 'duty-comment-text') {
        if (event.type === 'compositionend') delete element.dataset.composing;
        else element.dataset.composing = String(event.isComposing === true);
        if (recordId && recordId === target.commentFor)
          target.drafts.set(recordId, { ...draftOf(target, recordId), text: element.value });
        const count = globalThis.document?.querySelector('#duty-comment-count');
        if (count) count.textContent = String(element.value.length);
        if (event.type === 'compositionend' && element.dataset.renderDeferred === 'true') {
          delete element.dataset.renderDeferred;
          onChange();
        }
        return true;
      }
      if (element?.hasAttribute?.('data-duty-sticker')) {
        if (element.checked && recordId && recordId === target.commentFor)
          target.drafts.set(recordId, { ...draftOf(target, recordId), sticker: element.value });
        return true;
      }
      return false;
    },
    // Synchronous, so the caller can try it before other forms without delaying their
    // preventDefault; the send itself runs on.
    submit(event) {
      const form = event?.target;
      if (form?.id !== 'duty-comment-form') return false;
      event.preventDefault();
      void sendComment(form);
      return true;
    },
    // For tests and the demo: the same send, awaited.
    send: form => sendComment(form),
    // A redraw while a Korean syllable is being composed in the comment waits for compositionend.
    // A finished or failed send, a closed form or another screen redraws at once.
    holdRender(focused) {
      if (!focused?.matches?.('#duty-comment-text[data-composing="true"]')) return false;
      const target = state.homeroom;
      if (
        !target.detail ||
        target.loading ||
        target.commentBusy ||
        focused.closest('#duty-comment-form')?.dataset.record !== target.commentFor
      )
        return false;
      focused.dataset.renderDeferred = 'true';
      return true;
    },
  };
}
