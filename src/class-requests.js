import { apiEndpoint } from './api.js';

const errors = {
  AUTH_REQUIRED: '권한이 달라졌을 수 있어요. 권한을 다시 확인하거나 다시 로그인해 주세요.',
  NOT_ALLOWED: '현재 계정에서는 이 신청을 처리할 수 없어요.',
  REQUEST_PENDING: '이미 처리 중인 신청이 있어요. 신청 상태를 새로고침해 주세요.',
  REQUEST_NOT_FOUND: '신청 내역을 확인할 수 없어요.',
  REQUEST_CLOSED: '이미 처리하거나 취소한 신청이에요. 신청 상태를 새로고침해 주세요.',
  CONSENT_WITHDRAWAL_REQUIRED:
    '학생이 이전 학급의 자동 공유와 공유·제출 동의를 먼저 철회해야 이동할 수 있어요.',
  MEMBERSHIP_MISMATCH: '현재 소속 정보가 일치하지 않아요. 관리자가 학급 배정을 확인해 주세요.',
  STALE_REQUEST:
    '신청 당시와 정보가 달라졌어요. 현재 상태를 확인하고 필요하면 반려 후 다시 신청해 주세요.',
  CLASS_CHANGED: '학급 정보가 바뀌었어요. 다시 검토해 주세요.',
  ACCOUNT_CHANGE_BUSY: '다른 관리 작업이 진행 중이에요. 완료 후 다시 검토해 주세요.',
  VERIFY_REQUIRED: '처리 결과 확인이 필요해요. 다시 신청하지 말고 관리 이력을 확인해 주세요.',
};
const messages = {
  submit: '신청을 접수했어요. 관리자 승인 전에는 권한과 학급이 바뀌지 않아요.',
  cancel: '신청을 취소했어요.',
  approve: '승인을 완료했어요.',
  reject: '신청을 반려했어요.',
};
const initial = role => ({
  role,
  loaded: false,
  busy: false,
  requests: [],
  assigned: [],
  classes: [],
  reasons: {},
  grade: '',
  fromClassId: '',
  toClassId: '',
  preview: null,
  error: '',
  message: '',
});

export function createClassRequestsController({
  getToken,
  onChange,
  onApplied,
  onAssigned,
  onDenied,
  send = fetch,
}) {
  let state = initial(null);
  const reset = (role = null) => {
    state = initial(role);
  };
  async function call(current, body) {
    const token = await getToken();
    if (current !== state) return;
    const response = await send(apiEndpoint('class-requests'), {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(Error('REQUEST_FAILED'), { code: data.code, status: response.status });
    return data;
  }
  async function act(action, id, kind, { silent = false } = {}) {
    const current = state,
      admin = current.role === 'admin';
    if (!current.role || current.busy || (!current.loaded && action !== 'refresh')) return;
    const preview = current.preview;
    Object.assign(current, { message: '', error: '', preview: null });
    if (action === 'back') return onChange('back', id);
    const body = { action };
    if (action === 'submit') {
      body.kind = kind;
      if (!kind.endsWith('-role')) body.toClassId = current.toClassId;
      if (kind.endsWith('-move'))
        body.fromClassId =
          current.role === 'student' ? current.assigned[0]?.id : current.fromClassId;
    } else if (action !== 'refresh') body.id = id;
    if (action === 'approve' || action === 'reject') {
      body.reason = current.reasons[id]?.trim();
      if (!body.reason) {
        current.preview = preview;
        current.error = '신청자에게 전달할 처리 사유를 입력해 주세요.';
        return onChange('reason', id);
      }
      if (action === 'approve') {
        if (preview?.request.id !== id) return;
        body.review = preview.review;
      }
    }
    current.busy = true;
    onChange();
    let committed = false;
    try {
      if (action !== 'refresh') {
        const result = await call(current, body);
        if (current !== state) return;
        if (action === 'preview') {
          current.preview = result;
          return;
        }
        if (result?.ok !== true) throw Error('UNCONFIRMED');
        committed = true;
        if (admin) onApplied(kind);
      }
      const result = await call(current, { action: admin ? 'list' : 'mine' });
      if (current !== state) return;
      if (result?.role !== current.role || !Array.isArray(result.requests))
        throw Error('INVALID_RESULT');
      if (action === 'refresh' && ['student', 'teacher'].includes(current.role)) {
        await onAssigned?.(result.assigned);
        if (current !== state) return;
      }
      const reasons = Object.fromEntries(
        result.requests
          .filter(row => row.status === 'pending' && current.reasons[row.id])
          .map(row => [row.id, current.reasons[row.id]]),
      );
      Object.assign(current, initial(current.role), result, {
        loaded: true,
        reasons,
        message: messages[action] || '',
      });
    } catch (error) {
      if (current !== state) return;
      if (admin && [401, 403].includes(error.status)) return onDenied();
      if ([401, 403].includes(error.status) || committed || action === 'refresh')
        Object.assign(current, initial(current.role));
      current.error = committed
        ? '처리는 완료됐지만 목록을 불러오지 못했어요. 신청 상태를 새로고침해 주세요.'
        : errors[error.code] ||
          '신청 결과를 확인할 수 없어요. 다시 제출하기 전에 신청 상태를 새로고침해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(silent ? undefined : current.error ? 'error' : action, id);
      }
    }
  }
  function input(event) {
    const { requestField: field, id } = event.target.dataset;
    if (field !== 'reason') return false;
    if (!state.busy && state.role === 'admin') {
      state.reasons[id] = event.target.value;
      event.target.dataset.composing = String(event.isComposing === true);
    }
    return true;
  }
  function change(event) {
    const field = event.target.dataset.requestField;
    if (!['grade', 'toClassId', 'fromClassId'].includes(field)) return false;
    if (!state.busy) {
      state[field] = event.target.value;
      if (field === 'grade') state.toClassId = '';
      state.error = state.message = '';
      onChange();
    }
    return true;
  }
  return {
    get state() {
      return state;
    },
    reset,
    input,
    change,
    act,
  };
}

export function focusRequestResult(action, id) {
  const panel = document.querySelector('#class-requests');
  if (!panel || !action) return;
  const card = [...panel.querySelectorAll('[data-request-id]')].find(
    item => item.dataset.requestId === id,
  );
  const target =
    action === 'reason'
      ? card?.querySelector('input')
      : action === 'back'
        ? card?.querySelector('button')
        : panel.querySelector(
            '#class-request-error,#class-request-message,#class-request-preview',
          ) ||
          panel.querySelector(
            '[data-request-field]:not(:disabled),[data-request-action="submit"],[data-request-action="cancel"]',
          ) ||
          panel.querySelector('[data-request-action="refresh"]');
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: action === 'preview' ? 'start' : 'center', behavior: 'instant' });
}
