import { apiEndpoint } from './api.js';

export const ACCOUNT_CHANGE_REASONS = [
  ['role-correction', '역할 정보 정정'],
  ['staff-change', '담당 업무 변경'],
  ['access-review', '접근 권한 검토'],
  ['account-security', '계정 보안 조치'],
  ['account-restored', '계정 이용 복구'],
  ['other-administrative', '기타 운영 조치'],
];
const reasonCodes = ACCOUNT_CHANGE_REASONS.map(([value]) => value);
const roleValues = ['student', 'teacher', 'admin'];
const statuses = ['processing', 'needs-verification', 'completed', 'rejected'];
const messages = {
  AUTH_REQUIRED: '로그인 상태를 다시 확인해 주세요.',
  ADMIN_REQUIRED: '현재 관리자 권한을 확인할 수 없어 계정 정보를 숨겼습니다.',
  SELF_CHANGE_FORBIDDEN: '이 화면에서 본인 계정을 변경할 수 없습니다.',
  LAST_ADMIN: '마지막 관리자 계정은 변경할 수 없습니다.',
  SELF_MANAGEMENT_FORBIDDEN: '이 화면에서 본인 계정을 변경할 수 없습니다.',
  LAST_ADMIN_REQUIRED: '마지막 관리자 계정은 변경할 수 없습니다.',
  NO_CHANGE: '현재 상태와 같은 변경입니다. 다른 변경 내용을 선택해 주세요.',
  TARGET_UNSUPPORTED: '이 계정은 일반 계정 관리에서 변경할 수 없습니다.',
  TARGET_NOT_FOUND: '대상 계정을 찾지 못했습니다. 사용자 목록을 다시 확인해 주세요.',
  CLAIMS_TOO_LARGE: '계정 권한 정보를 확인해야 합니다. 신뢰된 운영 환경에서 점검해 주세요.',
  APPROVAL_IN_PROGRESS: '기존 가입 승인 처리가 진행 중입니다. 승인 결과를 먼저 확인해 주세요.',
  LEGACY_APPROVAL_PENDING: '기존 가입 승인 결과를 먼저 확인해 주세요.',
  REQUEST_CONFLICT: '다른 요청과 충돌했습니다. 기존 처리 결과를 먼저 확인해 주세요.',
  IDEMPOTENCY_CONFLICT:
    '요청 식별자와 변경 내용이 일치하지 않습니다. 기존 처리 내역을 확인해 주세요.',
  ACCOUNT_OPERATION_BUSY: '대상 계정의 기존 변경 결과를 먼저 확인해 주세요.',
  OPERATION_CONFLICT: '변경 처리 상태가 바뀌었습니다. 저장된 결과를 먼저 확인해 주세요.',
  ACTIVE_MEMBERSHIP: '활성 학급 배정을 먼저 확인해 주세요.',
  CLASS_CONSTRAINT: '학급 배정 상태를 먼저 확인해 주세요.',
  ROLE_CONSTRAINT: '현재 역할과 배정 상태에서 이 변경을 처리할 수 없습니다.',
  MANUAL_REVIEW_REQUIRED:
    '자동으로 처리 결과를 확정할 수 없습니다. 같은 변경을 반복하지 말고 신뢰된 운영 환경에서 수동 점검해 주세요.',
  AUTH_OUTCOME_UNKNOWN:
    '계정 권한 변경 결과가 아직 확인되지 않았습니다. 새 변경을 보내지 말고 기존 결과를 확인해 주세요.',
  REVOKE_OUTCOME_UNKNOWN:
    '기존 세션의 취소 결과가 아직 확인되지 않았습니다. 새 변경을 보내지 말고 기존 결과를 확인해 주세요.',
  READBACK_MISMATCH:
    '계정 상태와 처리 기록이 일치하지 않습니다. 같은 변경을 반복하지 말고 신뢰된 운영 환경에서 점검해 주세요.',
  ORIGINAL_ACTOR_REQUIRED:
    '처음 요청한 관리자의 확인이 필요합니다. 같은 변경을 다시 보내지 마세요.',
  INVALID_CURSOR: '이력 조회 위치가 바뀌었습니다. 최근 이력을 다시 조회해 주세요.',
  CLASS_CONFLICT: '학급 배정 상태를 먼저 확인해 주세요.',
  CONSENT_WITHDRAWAL_REQUIRED: '학생이 기존 공유와 제출을 먼저 철회해야 합니다.',
  TARGET_CHANGED: '대상 계정 정보가 바뀌었습니다. 변경 내용을 다시 미리 확인해 주세요.',
  ACCOUNT_CHANGE_BUSY: '대상 계정에 처리 중인 작업이 있습니다. 기존 결과를 먼저 확인해 주세요.',
  INVALID_REQUEST: '대상 계정과 변경 내용, 변경 사유를 확인해 주세요.',
  OPERATION_NOT_FOUND: '저장된 처리 내역을 찾지 못했습니다. 같은 요청으로 다시 확인할 수 있습니다.',
  NOT_CONFIGURED: '계정 관리 서버 설정을 확인해 주세요.',
  ADMIN_NOT_CONFIGURED: '계정 관리 서버 설정을 확인해 주세요.',
  ACCOUNT_MANAGEMENT_UNAVAILABLE:
    '계정 관리 서버에 연결하지 못했습니다. 잠시 후 다시 확인해 주세요.',
  OUTCOME_UNKNOWN: '처리 결과를 확인하지 못했습니다. 새 변경을 보내기 전에 결과를 재확인해 주세요.',
};
const validUid = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const validAccount = value =>
  value &&
  Object.hasOwn(value, 'role') &&
  (value.role === null || roleValues.includes(value.role)) &&
  typeof value.disabled === 'boolean';
const account = value => ({ role: value.role, disabled: value.disabled });
const equalAccount = (left, right) =>
  left?.role === right?.role && left?.disabled === right?.disabled;
function cleanOperation(value) {
  if (
    !value ||
    !validUid(value.id) ||
    !validUid(value.actorUid) ||
    !validUid(value.uid) ||
    !validAccount(value.before) ||
    !validAccount(value.after) ||
    !reasonCodes.includes(value.reason) ||
    !['role', 'status'].includes(value.type) ||
    typeof value.createdAt !== 'string' ||
    value.createdAt.length > 64 ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !statuses.includes(value.status)
  )
    return null;
  return {
    id: value.id,
    actorUid: value.actorUid,
    uid: value.uid,
    before: account(value.before),
    after: account(value.after),
    reason: value.reason,
    type: value.type,
    createdAt: value.createdAt,
    status: value.status,
    ...(messages[value.code] ? { code: value.code } : {}),
  };
}
const initial = () => ({
  reveal: null,
  selected: null,
  changeType: 'role',
  nextRole: 'student',
  nextDisabled: true,
  reason: '',
  preview: null,
  confirming: false,
  busy: false,
  phase: '',
  error: '',
  errorCode: '',
  notice: '',
  operation: null,
  requestId: '',
  recoveryRequired: false,
  manualRequired: false,
  canRetry: false,
  history: [],
  historyCursor: null,
  historyLoading: false,
  historyLoaded: false,
  historyError: '',
});

export function createAccountManagementController({
  getToken,
  onChange = () => {},
  onAccessDenied = () => {},
  onApplied = () => {},
  fetchImpl = fetch,
  makeRequestId = () => globalThis.crypto.randomUUID(),
}) {
  let version = 0,
    historyVersion = 0,
    controller = null,
    historyController = null,
    intent = null;
  const state = initial(),
    changed = (target, context) => {
      if (target) state.reveal = { target, context };
      onChange(state);
    };
  function stop() {
    version++;
    controller?.abort();
    controller = null;
    state.busy = false;
    state.phase = '';
  }
  function stopHistory() {
    historyVersion++;
    historyController?.abort();
    historyController = null;
    state.historyLoading = false;
  }
  function denied(code) {
    stop();
    stopHistory();
    intent = null;
    Object.assign(state, initial(), { errorCode: code, error: messages[code] });
    onAccessDenied(code);
    changed();
  }
  function invalidatePreview() {
    state.reveal = null;
    state.operation = null;
    state.preview = null;
    state.confirming = false;
    state.requestId = '';
    intent = null;
    state.error = '';
    state.errorCode = '';
    state.notice = '';
  }
  const editable = () => !state.busy && !state.confirming && !state.recoveryRequired;
  async function request(body, signal, current) {
    let token;
    try {
      token = await getToken();
    } catch {
      throw Object.assign(Error(messages.AUTH_REQUIRED), { code: 'AUTH_REQUIRED', status: 401 });
    }
    if (!current()) return null;
    const response = await fetchImpl(apiEndpoint('account-management'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal,
    });
    if (!current()) return null;
    const data = await response.json().catch(() => null);
    if (!current()) return null;
    if (!response.ok) {
      const business =
        messages[data?.code] && !['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(data.code);
      const code = business
        ? data.code
        : response.status === 401
          ? 'AUTH_REQUIRED'
          : response.status === 403
            ? 'ADMIN_REQUIRED'
            : 'ACCOUNT_MANAGEMENT_UNAVAILABLE';
      throw Object.assign(Error(messages[code]), { code, status: response.status });
    }
    return data;
  }
  function applyResult(operation) {
    state.operation = operation;
    state.confirming = false;
    state.canRetry = false;
    state.recoveryRequired = ['processing', 'needs-verification'].includes(operation.status);
    state.manualRequired = [
      'MANUAL_REVIEW_REQUIRED',
      'ORIGINAL_ACTOR_REQUIRED',
      'READBACK_MISMATCH',
    ].includes(operation.code);
    if (operation.status === 'completed') {
      state.notice =
        '계정 변경 결과를 서버에서 확인했습니다. 대상 사용자는 다시 로그인해야 합니다.';
      if (state.selected?.uid === operation.uid) {
        Object.assign(state.selected, operation.after);
        state.nextRole = operation.after.role;
        state.nextDisabled = !operation.after.disabled;
      }
      state.preview = null;
      state.reason = '';
      intent = null;
      try {
        Promise.resolve(onApplied(operation)).catch(() => {});
      } catch {}
    } else if (operation.status === 'rejected') {
      state.notice =
        '변경이 완료되지 않았습니다. 처리 내역을 확인한 뒤 새 미리보기로 다시 시작해 주세요.';
      state.preview = null;
      intent = null;
    } else
      state.notice = state.manualRequired
        ? messages[operation.code]
        : '처리 결과를 추가로 확인해야 합니다. 결과 재확인을 눌러 주세요.';
    if (state.manualRequired) intent = null;
    // A background refresh must not take focus away from the outcome.
    void api.loadHistory({ reveal: false });
  }
  async function writeIntent() {
    if (!intent || state.busy) return false;
    stop();
    const stamp = version,
      active = new AbortController();
    controller = active;
    state.busy = true;
    state.phase = 'apply';
    state.confirming = false;
    state.error = '';
    state.errorCode = '';
    state.notice = '';
    changed();
    try {
      const data = await request(
        { ...intent, action: 'apply' },
        active.signal,
        () => stamp === version,
      );
      if (stamp !== version) return false;
      const operation = cleanOperation(data?.operation);
      if (
        !operation ||
        operation.id !== intent.requestId ||
        operation.uid !== intent.uid ||
        operation.reason !== intent.reason ||
        !equalAccount(operation.after, state.preview?.after)
      )
        throw Object.assign(Error(messages.OUTCOME_UNKNOWN), { code: 'OUTCOME_UNKNOWN' });
      applyResult(operation);
      return operation.status === 'completed';
    } catch (error) {
      if (stamp !== version) return false;
      const code = messages[error?.code] ? error.code : 'OUTCOME_UNKNOWN';
      if (['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(code)) {
        denied(code);
        return false;
      }
      state.errorCode = code;
      state.error = messages[code];
      state.recoveryRequired = !error?.status || error.status >= 500 || code === 'OUTCOME_UNKNOWN';
      state.canRetry = false;
      if (!state.recoveryRequired) {
        state.preview = null;
        intent = null;
      }
      return false;
    } finally {
      if (stamp === version) {
        state.busy = false;
        state.phase = '';
        controller = null;
        changed(
          state.error ? 'account-change-error' : 'account-change-notice',
          'account-change-outcome',
        );
      }
    }
  }
  const api = {
    state,
    reset() {
      stop();
      stopHistory();
      intent = null;
      Object.assign(state, initial());
    },
    selectTarget(value) {
      if (!editable() || !value || !validUid(value.uid)) return false;
      stop();
      invalidatePreview();
      state.selected = {
        uid: value.uid,
        displayName: typeof value.displayName === 'string' ? value.displayName : '',
        email: typeof value.email === 'string' ? value.email : '',
        role:
          value.role === 'pending'
            ? null
            : roleValues.includes(value.role) || value.role === null
              ? value.role
              : 'other',
        disabled: value.disabled === true,
      };
      state.changeType = 'role';
      state.nextRole = roleValues.includes(state.selected.role) ? state.selected.role : 'student';
      state.nextDisabled = !state.selected.disabled;
      state.reason = '';
      changed('account-change-type', 'account-change-target');
      return true;
    },
    clearTarget() {
      if (!editable()) return;
      stop();
      invalidatePreview();
      state.selected = null;
      state.reason = '';
      changed('admin-directory-search');
    },
    setChangeType(value) {
      if (!editable() || !['role', 'disabled'].includes(value)) return;
      invalidatePreview();
      state.changeType = value;
      changed();
    },
    setRole(value) {
      const role = value === 'none' ? null : value;
      if (!editable() || !(role === null || roleValues.includes(role))) return;
      invalidatePreview();
      state.nextRole = role;
      changed();
    },
    setDisabled(value) {
      if (!editable() || typeof value !== 'boolean') return;
      invalidatePreview();
      state.nextDisabled = value;
      changed();
    },
    setReason(value) {
      if (!editable()) return;
      invalidatePreview();
      state.reason = reasonCodes.includes(value) ? value : '';
      changed();
    },
    async preview() {
      if (!editable()) return false;
      if (!state.selected || !reasonCodes.includes(state.reason)) {
        state.error = messages.INVALID_REQUEST;
        state.errorCode = 'INVALID_REQUEST';
        changed('account-change-error');
        return false;
      }
      const change =
        state.changeType === 'role' ? { role: state.nextRole } : { disabled: state.nextDisabled };
      const body = { action: 'preview', uid: state.selected.uid, change, reason: state.reason };
      stop();
      invalidatePreview();
      const stamp = version,
        active = new AbortController();
      controller = active;
      state.busy = true;
      state.phase = 'preview';
      changed();
      try {
        const data = await request(body, active.signal, () => stamp === version);
        if (stamp !== version) return false;
        if (
          !data ||
          data.uid !== body.uid ||
          !validAccount(data.before) ||
          !validAccount(data.after) ||
          typeof data.review !== 'string' ||
          !/^[a-f0-9]{64}$/.test(data.review) ||
          (Object.hasOwn(change, 'role')
            ? data.after.role !== change.role || data.after.disabled !== data.before.disabled
            : data.after.disabled !== change.disabled || data.after.role !== data.before.role)
        )
          throw Error('Invalid account preview.');
        state.preview = {
          uid: data.uid,
          before: account(data.before),
          after: account(data.after),
          review: data.review,
        };
        return true;
      } catch (error) {
        if (stamp !== version) return false;
        const code = messages[error?.code] ? error.code : 'ACCOUNT_MANAGEMENT_UNAVAILABLE';
        if (['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(code)) {
          denied(code);
          return false;
        }
        state.preview = null;
        state.errorCode = code;
        state.error = messages[code];
        return false;
      } finally {
        if (stamp === version) {
          state.busy = false;
          state.phase = '';
          controller = null;
          if (state.error) changed('account-change-error');
          else changed('account-open-confirm', 'account-change-preview');
        }
      }
    },
    openConfirmation() {
      if (
        !editable() ||
        !state.preview ||
        !state.selected ||
        state.preview.uid !== state.selected.uid
      )
        return false;
      const requestId = makeRequestId();
      if (
        typeof requestId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          requestId,
        )
      )
        return false;
      state.requestId = requestId;
      state.confirming = true;
      intent = {
        uid: state.preview.uid,
        change:
          state.changeType === 'role' ? { role: state.nextRole } : { disabled: state.nextDisabled },
        reason: state.reason,
        review: state.preview.review,
        requestId,
        confirmedUid: state.preview.uid,
      };
      changed();
      return true;
    },
    cancelConfirmation() {
      if (state.busy) return;
      state.confirming = false;
      state.requestId = '';
      intent = null;
      changed('account-open-confirm', 'account-change-preview');
    },
    apply() {
      if (!state.confirming || !state.preview || !intent) return Promise.resolve(false);
      return writeIntent();
    },
    retryApply() {
      if (!state.canRetry || !state.recoveryRequired || !intent) return Promise.resolve(false);
      state.canRetry = false;
      return writeIntent();
    },
    async recover(operationId = state.operation?.id || state.requestId) {
      if (state.busy || !validUid(operationId)) return false;
      stop();
      const stamp = version,
        active = new AbortController();
      controller = active;
      state.busy = true;
      state.phase = 'recover';
      state.notice = '';
      state.confirming = false;
      state.error = '';
      state.errorCode = '';
      changed();
      try {
        const data = await request(
          { action: 'recover', operationId },
          active.signal,
          () => stamp === version,
        );
        if (stamp !== version) return false;
        const operation = cleanOperation(data?.operation);
        if (!operation || operation.id !== operationId) throw Error('Invalid recovery result.');
        applyResult(operation);
        return operation.status === 'completed';
      } catch (error) {
        if (stamp !== version) return false;
        const code = messages[error?.code] ? error.code : 'ACCOUNT_MANAGEMENT_UNAVAILABLE';
        if (['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(code)) {
          denied(code);
          return false;
        }
        state.errorCode = code;
        state.error = messages[code];
        state.canRetry =
          code === 'OPERATION_NOT_FOUND' && Boolean(intent) && intent.requestId === operationId;
        return false;
      } finally {
        if (stamp === version) {
          state.busy = false;
          state.phase = '';
          controller = null;
          changed(
            state.error ? 'account-change-error' : 'account-change-notice',
            'account-change-outcome',
          );
        }
      }
    },
    async loadHistory({ next = false, reveal = true } = {}) {
      const cursor = next ? state.historyCursor : null;
      if (next && !cursor) return false;
      stopHistory();
      const stamp = historyVersion,
        active = new AbortController();
      historyController = active;
      state.historyLoading = true;
      state.historyError = '';
      state.history = [];
      state.historyLoaded = false;
      changed();
      try {
        const data = await request(
          { action: 'history', ...(cursor ? { cursor } : {}) },
          active.signal,
          () => stamp === historyVersion,
        );
        if (stamp !== historyVersion) return false;
        if (
          !data ||
          !Array.isArray(data.operations) ||
          data.operations.length > 100 ||
          !(
            data.nextCursor === null ||
            data.nextCursor === undefined ||
            (typeof data.nextCursor === 'string' && data.nextCursor.length <= 4096)
          )
        )
          throw Error('Invalid history.');
        const operations = data.operations.map(cleanOperation);
        if (
          operations.some(value => !value) ||
          new Set(operations.map(value => value.id)).size !== operations.length
        )
          throw Error('Invalid operation history.');
        state.history = operations;
        state.historyCursor = data.nextCursor || null;
        state.historyLoaded = true;
        return true;
      } catch (error) {
        if (stamp !== historyVersion) return false;
        const code = messages[error?.code] ? error.code : 'ACCOUNT_MANAGEMENT_UNAVAILABLE';
        if (['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(code)) {
          denied(code);
          return false;
        }
        state.history = [];
        state.historyCursor = null;
        state.historyError = messages[code];
        return false;
      } finally {
        if (stamp === historyVersion) {
          state.historyLoading = false;
          historyController = null;
          if (reveal && !state.busy && !state.confirming)
            changed(state.historyError ? 'account-history-error' : 'account-history-title');
          else changed();
        }
      }
    },
  };
  return api;
}
