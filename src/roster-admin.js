// 학생 명렬 on the administrator's 사용자 page (가입·승인 개편 v2 2단계). The browser only asks:
// the roster-admin server checks a fresh administrator token, reads the workbook in memory and
// saves with the Admin SDK. The chosen file stays in this tab's memory until it is saved,
// cancelled or the session ends; it is never written to storage. Saving follows the
// class-management pattern: preview → review hash → 저장 with a request ID, so a repeated click
// replays instead of saving twice. Changing the roster never changes an account's role or class.
import { apiEndpoint } from './api.js';

export const ROSTER_FILE_MAX = 1024 * 1024;
const unreadable = '파일을 읽을 수 없어요. 엑셀에서 .xlsx로 다시 저장한 뒤 올려 주세요.';
const errors = {
  AUTH_REQUIRED: '관리자 권한을 다시 확인해 주세요.',
  ADMIN_REQUIRED: '관리자 권한을 다시 확인해 주세요.',
  NOT_XLSX: '.xlsx 엑셀 파일만 올릴 수 있어요.',
  FILE_SIZE_LIMIT: '파일이 1MB보다 커요. 명렬 시트만 남겨 다시 저장해 주세요.',
  REQUEST_TOO_LARGE: '파일이 1MB보다 커요. 명렬 시트만 남겨 다시 저장해 주세요.',
  ACTIVE_CONTENT: '매크로가 든 파일은 올릴 수 없어요. .xlsx로 다시 저장해 주세요.',
  SHEET_LIMIT: '시트가 너무 많아요. 명렬 시트만 남겨 주세요.',
  ROW_LIMIT: '줄이 너무 많은 시트가 있어요. 명렬만 남겨 주세요.',
  ROSTER_CHANGED: '미리보기 뒤에 명렬이나 파일이 바뀌었어요. 다시 미리보기 해 주세요.',
  REQUEST_CONFLICT: '같은 요청이 이미 다른 내용으로 쓰였어요. 다시 미리보기 해 주세요.',
  ACCOUNT_CHANGE_BUSY: '다른 관리 작업이 진행 중이에요. 잠시 뒤 다시 해 주세요.',
  NOTHING_TO_SAVE: '저장할 수 있는 반이 없어요. 아래 안내를 확인해 주세요.',
  NOTHING_TO_DELETE: '지울 명렬이 없어요.',
  ROSTER_INTERRUPTED: '저장이 중간에 멈췄어요. 다시 미리보기 해서 남은 반을 저장해 주세요.',
  ROSTER_LIMIT: '명렬이 너무 커서 한 번에 다룰 수 없어요.',
  STILL_RUNNING: '저장이 아직 진행 중일 수 있어요. 2분쯤 뒤에 다시 해 주세요.',
  OPERATION_NOT_FOUND: '멈춘 저장 기록을 찾지 못했어요. 새로고침해 주세요.',
  ROSTER_UNAVAILABLE: '학생 명렬 기능이 서버에서 아직 켜져 있지 않아요.',
  INVALID_REQUEST: '보낸 내용을 다시 확인해 주세요.',
};
const fallback = '서버 응답을 확인하지 못했어요. 새로고침한 뒤 다시 해 주세요.';
const uuid = () => globalThis.crypto.randomUUID();
const blankDelete = () => ({
  year: '',
  code: '',
  preview: null,
  confirmed: false,
  requestId: '',
  busy: false,
  error: '',
  message: '',
});
const initial = () => ({
  loaded: false,
  busy: false,
  error: '',
  message: '',
  sets: [],
  stuck: null,
  file: null,
  preview: null,
  requestId: '',
  uncertain: false,
  code: '',
  remove: blankDelete(),
});
export const rosterErrorText = code => errors[code] || (code ? unreadable : fallback);
// Bytes → base64 without building one huge argument list.
export function toBase64(bytes) {
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000)
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return globalThis.btoa(text);
}

// Puts the result of a step next to where it was asked for, inside the screen.
const resultTargets = {
  file: '#roster-file-name',
  preview: '#roster-preview',
  error: '#roster-error',
  saved: '#roster-message',
  'delete-preview': '#roster-delete-preview',
  'delete-error': '#roster-delete-error',
  deleted: '#roster-delete-message',
};
export function focusRosterResult(hint) {
  const selector = resultTargets[hint];
  const target = selector && globalThis.document?.querySelector(selector);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

export function createRosterAdminController({ getToken, onChange, onDenied, send = fetch }) {
  let state = initial();
  async function call(current, body) {
    const token = await getToken();
    if (current !== state) return null;
    const response = await send(apiEndpoint('roster-admin'), {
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
  // Runs one request for a part of the page. Returns true when it answered. A quiet run (the
  // first status) does not redraw when it starts: it begins with the other administrator data at
  // sign-in, and one redraw when it answers is enough.
  async function run(target, body, apply, { quiet = false } = {}) {
    const current = state;
    target.busy = true;
    target.error = '';
    target.code = '';
    if (!quiet) onChange();
    let ok = false;
    try {
      const result = await call(current, body);
      if (!result || current !== state) return false;
      apply(result);
      ok = true;
    } catch (error) {
      if (current !== state) return false;
      if ([401, 403].includes(error.status)) {
        onDenied();
        return false;
      }
      target.error = rosterErrorText(error.code);
      target.code = error.code || '';
    } finally {
      if (current === state) target.busy = false;
    }
    return ok;
  }
  const load = ({ quiet = false } = {}) =>
    run(
      state,
      { action: 'status' },
      result => {
        state.loaded = true;
        state.sets = Array.isArray(result.sets) ? result.sets : [];
        state.stuck = result.stuck || null;
      },
      { quiet },
    ).then(() => onChange());
  // Called while drawing the 사용자 page: loads once, never repeats a failure by itself. The load
  // starts after the current drawing has finished: starting it here would redraw the page in the
  // middle of a redraw, and the user search on the same page then lost its submitted request.
  let queuedFor = null;
  function ensure() {
    if (state.loaded || state.busy || state.error || queuedFor === state) return;
    const current = (queuedFor = state);
    setTimeout(() => {
      if (queuedFor === current) queuedFor = null;
      if (current === state && !state.loaded && !state.busy && !state.error)
        void load({ quiet: true });
    }, 0);
  }
  async function choose(file) {
    if (!file || state.busy) return;
    state.preview = null;
    state.message = '';
    state.error = '';
    state.uncertain = false;
    if (!/\.xlsx$/i.test(file.name || '')) {
      state.file = null;
      state.error = errors.NOT_XLSX;
      return onChange('error');
    }
    if (file.size > ROSTER_FILE_MAX) {
      state.file = null;
      state.error = errors.FILE_SIZE_LIMIT;
      return onChange('error');
    }
    const current = state;
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      if (current !== state) return;
      state.error = unreadable;
      return onChange('error');
    }
    if (current !== state) return;
    state.file = {
      name: String(file.name).slice(0, 255),
      size: bytes.length,
      data: toBase64(bytes),
    };
    onChange('file');
  }
  const fileBody = () => ({ name: state.file.name, data: state.file.data });
  async function preview() {
    if (!state.file || state.busy) return;
    state.preview = null;
    state.message = '';
    state.uncertain = false;
    const ok = await run(state, { action: 'preview', file: fileBody() }, result => {
      state.preview = result;
      // A fresh request ID per reviewed file; a repeated 저장 replays, never saves twice.
      state.requestId = uuid();
    });
    onChange(ok ? 'preview' : 'error');
  }
  async function save() {
    if (!state.preview?.canSave || !state.file || state.busy) return;
    let operation = null;
    const ok = await run(
      state,
      {
        action: 'commit',
        file: fileBody(),
        review: state.preview.review,
        requestId: state.requestId,
      },
      result => {
        operation = result.operation || null;
      },
    );
    if (!ok) {
      // No answer at all: the same request ID can be sent again and replays its result.
      state.uncertain = !state.code && Boolean(state.error);
      if (['ROSTER_CHANGED', 'ROSTER_INTERRUPTED', 'REQUEST_CONFLICT'].includes(state.code))
        state.preview = null;
      return onChange('error');
    }
    if (operation?.status !== 'completed') {
      state.preview = null;
      state.error =
        operation?.status === 'rejected'
          ? rosterErrorText(operation.code)
          : errors.ROSTER_INTERRUPTED;
      return onChange('error');
    }
    const counts = (operation.result?.sets || []).reduce(
      (sum, set) => ({
        added: sum.added + set.added,
        changed: sum.changed + set.changed,
        removed: sum.removed + set.removed,
      }),
      { added: 0, changed: 0, removed: 0 },
    );
    Object.assign(state, { file: null, preview: null, requestId: '', uncertain: false });
    state.loaded = false;
    await load();
    state.message =
      '명렬을 저장했어요. 추가 ' +
      counts.added +
      '명, 수정 ' +
      counts.changed +
      '명, 빠짐 ' +
      counts.removed +
      '명이에요.';
    onChange('saved');
  }
  function cancel() {
    if (state.busy) return;
    Object.assign(state, { file: null, preview: null, requestId: '', error: '', uncertain: false });
    onChange('file');
  }
  async function deletePreview() {
    const target = state.remove;
    const year = Number(target.year);
    if (!year || target.busy) return;
    target.preview = null;
    target.confirmed = false;
    target.message = '';
    const ok = await run(target, { action: 'delete-preview', schoolYear: year }, result => {
      target.preview = result;
      target.requestId = uuid();
    });
    onChange(ok ? 'delete-preview' : 'delete-error');
  }
  async function deleteCommit() {
    const target = state.remove;
    if (!target.preview || !target.confirmed || target.busy) return;
    let operation = null;
    const ok = await run(
      target,
      {
        action: 'delete-commit',
        schoolYear: target.preview.schoolYear,
        review: target.preview.review,
        requestId: target.requestId,
      },
      result => {
        operation = result.operation || null;
      },
    );
    if (!ok || operation?.status !== 'completed') {
      if (ok) target.error = errors.ROSTER_INTERRUPTED;
      if (target.code) target.preview = null;
      return onChange('delete-error');
    }
    const year = target.preview.schoolYear;
    state.remove = {
      ...blankDelete(),
      message: year + '학년도 명렬을 지웠어요. 계정과 학급은 그대로예요.',
    };
    state.loaded = false;
    await load();
    onChange('deleted');
  }
  async function recover() {
    if (!state.stuck || state.busy) return;
    await run(state, { action: 'recover', requestId: state.stuck.requestId }, () => {
      state.stuck = null;
      state.message = '멈춘 저장을 정리했어요. 다시 미리보기 해서 저장해 주세요.';
    });
    state.loaded = false;
    await load();
    onChange(state.error ? 'error' : 'saved');
  }
  function click(button) {
    const action = button.dataset.action;
    if (action === 'roster-reload') {
      state.error = '';
      state.loaded = false;
      return load();
    }
    if (action === 'roster-preview') return preview();
    if (action === 'roster-save') return save();
    if (action === 'roster-cancel') return cancel();
    if (action === 'roster-delete-preview') return deletePreview();
    if (action === 'roster-delete-commit') return deleteCommit();
    if (action === 'roster-delete-cancel' && !state.remove.busy) {
      state.remove = { ...blankDelete(), year: state.remove.year };
      return onChange('delete-error');
    }
    if (action === 'roster-recover') return recover();
  }
  // Returns true when the change belonged to this page.
  async function change(target) {
    const field = target.dataset?.rosterField;
    if (field === 'file') {
      const file = target.files?.[0];
      target.value = '';
      await choose(file);
      return true;
    }
    if (field === 'delete-year') {
      if (state.remove.busy) return true;
      state.remove = { ...blankDelete(), year: target.value };
      onChange();
      return true;
    }
    if (field === 'delete-confirm') {
      if (state.remove.busy || !state.remove.preview) return true;
      state.remove.confirmed = target.checked;
      onChange();
      return true;
    }
    return false;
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
  };
}
