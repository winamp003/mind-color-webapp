import { apiEndpoint } from './api.js';
const messages = {
  AUTH_REQUIRED: '로그인 상태를 다시 확인해 주세요.',
  ADMIN_REQUIRED: '현재 관리자 권한을 확인할 수 없습니다.',
  ADMIN_NOT_CONFIGURED:
    '관리자 승인 서버 설정이 필요합니다. 개발 서버를 다시 시작하고 설정 안내를 확인해 주세요.',
  ADMIN_SERVER_UNAVAILABLE:
    '관리자 서버에 연결하지 못했습니다. 서버 인증과 Firestore 접근 권한을 확인해 주세요.',
  INVALID_REQUEST: '요청을 확인해 주세요.',
  INVALID_APPROVAL: '승인할 UID와 역할을 확인해 주세요.',
  TARGET_CHANGED: '계정 정보가 바뀌었습니다. 목록을 새로 불러와 확인해 주세요.',
  NOT_PENDING: '이미 승인되었거나 승인 대상이 아닌 계정입니다.',
  APPROVAL_LOCKED: '이 계정에 처리 중인 승인 기록이 있습니다. 승인 결과를 재확인해 주세요.',
  APPROVAL_STORE_UNAVAILABLE: '승인 기록을 준비하지 못했습니다. 역할은 변경하지 않았습니다.',
  APPROVAL_OUTCOME_UNKNOWN:
    '처리 결과를 확인하지 못했습니다. 다시 승인하기 전에 결과를 재확인해 주세요.',
  APPROVAL_APPLIED_AUDIT_PENDING:
    '역할 등록은 확인됐지만 승인 기록 확인이 필요합니다. 결과 재확인을 눌러 주세요.',
  APPROVAL_NOT_FOUND: '이 계정의 승인 기록이 없습니다.',
  SELF_APPROVAL_FORBIDDEN: '본인 계정의 역할은 이 화면에서 변경할 수 없습니다.',
};
export function createAdminController({
  getToken,
  onChange = () => {},
  onAccessDenied = () => {},
  fetchImpl = fetch,
}) {
  let version = 0,
    controller = null;
  const state = {
    users: [],
    cursor: null,
    loading: false,
    busy: false,
    error: '',
    notice: '',
    reveal: null,
    selectedUid: '',
    role: 'student',
    confirmed: false,
  };
  const changed = (target, context) => {
    if (target) state.reveal = { target, context };
    onChange(state);
  };
  async function request(body, stamp) {
    let token;
    try {
      token = await getToken();
    } catch {
      if (stamp !== version) return null;
      onAccessDenied();
      throw Object.assign(Error(messages.AUTH_REQUIRED), { code: 'AUTH_REQUIRED' });
    }
    if (stamp !== version) return null;
    if (!token) {
      onAccessDenied();
      throw Object.assign(Error(messages.AUTH_REQUIRED), { code: 'AUTH_REQUIRED' });
    }
    const response = await fetchImpl(apiEndpoint('admin-users'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
    const data = await response.json().catch(() => null);
    if (stamp !== version) return null;
    if (!response.ok || !data || typeof data !== 'object') {
      if ([401, 403].includes(response.status)) onAccessDenied();
      const error = new Error(messages[data?.code] || messages.ADMIN_SERVER_UNAVAILABLE);
      error.code = data?.code;
      error.applied = data?.applied;
      throw error;
    }
    return data;
  }
  const api = {
    state,
    reset() {
      version++;
      controller?.abort();
      controller = null;
      Object.assign(state, {
        users: [],
        cursor: null,
        loading: false,
        busy: false,
        error: '',
        notice: '',
        reveal: null,
        selectedUid: '',
        role: 'student',
        confirmed: false,
      });
    },
    async load(next = false) {
      if (state.loading || state.busy) return;
      const stamp = version;
      controller?.abort();
      controller = new AbortController();
      state.loading = true;
      state.error = '';
      changed();
      try {
        const data = await request(
          { action: 'list', ...(next && state.cursor ? { cursor: state.cursor } : {}) },
          stamp,
        );
        if (!data) return;
        if (
          !Array.isArray(data.users) ||
          data.users.some(
            user =>
              typeof user.uid !== 'string' ||
              typeof user.email !== 'string' ||
              typeof user.review !== 'string',
          )
        )
          throw Error(messages.ADMIN_SERVER_UNAVAILABLE);
        state.users = next
          ? [...new Map([...state.users, ...data.users].map(user => [user.uid, user])).values()]
          : data.users;
        state.cursor = data.cursor || null;
        state.selectedUid = '';
        state.confirmed = false;
        if (!state.users.some(user => user.uid === state.selectedUid)) {
          state.selectedUid = '';
          state.confirmed = false;
        }
      } catch (error) {
        if (stamp === version && error.name !== 'AbortError')
          state.error = error.code ? error.message : messages.ADMIN_SERVER_UNAVAILABLE;
      } finally {
        if (stamp === version) {
          state.loading = false;
          changed();
        }
      }
    },
    select(uid) {
      if (state.busy || state.loading) return;
      if (!state.users.some(user => user.uid === uid && !user.approvalState)) return;
      state.selectedUid = uid;
      state.role = 'student';
      state.confirmed = false;
      state.error = '';
      state.notice = '';
      changed('approval-role', 'approval-form');
    },
    async openTarget(uid) {
      if (state.loading || state.busy) return;
      const stamp = ++version;
      controller?.abort();
      controller = new AbortController();
      state.loading = true;
      state.error = '';
      state.notice = '';
      state.selectedUid = '';
      state.confirmed = false;
      changed();
      try {
        const data = await request({ action: 'lookup', uid }, stamp);
        if (!data) return;
        const user = data.user;
        if (
          !user ||
          user.uid !== uid ||
          typeof user.email !== 'string' ||
          typeof user.review !== 'string'
        )
          throw Error(messages.ADMIN_SERVER_UNAVAILABLE);
        state.users = [user, ...state.users.filter(item => item.uid !== uid)];
        state.selectedUid = user.approvalState ? '' : uid;
        state.role = 'student';
        if (user.approvalState) state.notice = '이전 승인 처리 상태를 먼저 재확인해 주세요.';
      } catch (error) {
        if (stamp === version && error.name !== 'AbortError') {
          state.users = [];
          state.cursor = null;
          state.error = error.code ? error.message : messages.ADMIN_SERVER_UNAVAILABLE;
        }
      } finally {
        if (stamp === version) {
          state.loading = false;
          if (state.selectedUid) changed('approval-role', 'approval-form');
          else changed(state.error ? 'approval-error' : 'approval-notice');
        }
      }
    },
    setRole(role) {
      if (!state.busy && ['student', 'teacher'].includes(role)) {
        state.role = role;
        state.confirmed = false;
        changed();
      }
    },
    confirm(value) {
      state.confirmed = value === true;
      changed();
    },
    async approve() {
      const target = state.users.find(user => user.uid === state.selectedUid);
      if (state.busy || state.loading) return;
      if (!target || !state.confirmed || target.approvalState) {
        state.error = '이메일과 UID를 확인한 뒤 확인 항목에 체크해 주세요.';
        changed('approval-error');
        return;
      }
      const stamp = version;
      controller = new AbortController();
      state.busy = true;
      state.notice = '';
      state.error = '';
      changed();
      try {
        const data = await request(
          {
            action: 'approve',
            uid: target.uid,
            email: target.email,
            role: state.role,
            review: target.review,
            confirmedUid: target.uid,
          },
          stamp,
        );
        if (!data) return;
        if (
          data.uid !== target.uid ||
          data.role !== state.role ||
          data.verified !== true ||
          data.approved !== true
        )
          throw Object.assign(Error(messages.APPROVAL_OUTCOME_UNKNOWN), {
            code: 'APPROVAL_OUTCOME_UNKNOWN',
          });
        state.users = state.users.filter(user => user.uid !== target.uid);
        state.selectedUid = '';
        state.confirmed = false;
        state.notice =
          (data.role === 'student' ? '학생' : '교사') +
          ' 역할 승인을 서버에서 확인했습니다. 사용자는 권한 다시 확인을 눌러 주세요.';
      } catch (error) {
        if (stamp === version) {
          if (!error.code)
            error = Object.assign(Error(messages.APPROVAL_OUTCOME_UNKNOWN), {
              code: 'APPROVAL_OUTCOME_UNKNOWN',
            });
          state.error = error.code ? error.message : messages.ADMIN_SERVER_UNAVAILABLE;
          if (
            [
              'APPROVAL_LOCKED',
              'APPROVAL_OUTCOME_UNKNOWN',
              'APPROVAL_APPLIED_AUDIT_PENDING',
            ].includes(error.code)
          )
            target.approvalState = 'needs-verification';
        }
      } finally {
        if (stamp === version) {
          state.busy = false;
          changed(state.error ? 'approval-error' : 'approval-notice');
        }
      }
    },
    async verify(uid) {
      if (state.busy || state.loading) return;
      const stamp = version;
      controller = new AbortController();
      state.busy = true;
      state.notice = '';
      state.error = '';
      changed();
      try {
        const data = await request({ action: 'verify', uid }, stamp);
        if (!data) return;
        if (data.verified === true) {
          state.users = state.users.filter(user => user.uid !== uid);
          state.selectedUid = '';
          state.confirmed = false;
          state.notice = '역할 등록과 승인 기록을 서버에서 재확인했습니다.';
        } else
          state.error =
            '역할 등록이 확인되지 않았습니다. 신뢰된 관리자 환경에서 상태를 확인해 주세요.';
      } catch (error) {
        if (stamp === version)
          state.error = error.code ? error.message : messages.ADMIN_SERVER_UNAVAILABLE;
      } finally {
        if (stamp === version) {
          state.busy = false;
          changed(state.error ? 'approval-error' : 'approval-notice');
        }
      }
    },
  };
  return api;
}
