import { apiEndpoint } from './api.js';

const roles = ['all', 'student', 'teacher', 'admin', 'pending', 'other'];
const statuses = ['all', 'enabled', 'disabled'];
const sorts = ['displayName', 'email', 'role', 'status'];
const directions = ['asc', 'desc'];
const pageSizes = [10, 20, 50];
const rowRoles = roles.filter(value => value !== 'all');
const messages = {
  AUTH_REQUIRED: '로그인 상태를 다시 확인해 주세요.',
  ADMIN_REQUIRED: '현재 관리자 권한을 확인할 수 없습니다. 사용자 목록을 숨겼습니다.',
  ADMIN_NOT_CONFIGURED: '사용자 조회 서버 설정을 확인해 주세요.',
  NOT_CONFIGURED: '사용자 조회 서버 설정을 확인해 주세요.',
  DIRECTORY_CHANGED: '사용자 목록이 바뀌었습니다. 목록을 새로 조회해 주세요.',
  DIRECTORY_EXPIRED: '조회한 목록의 유효 시간이 지났습니다. 목록을 새로 조회해 주세요.',
  DIRECTORY_UNAVAILABLE: '사용자 목록을 조회하지 못했습니다. 잠시 후 다시 조회해 주세요.',
  DIRECTORY_TOO_LARGE: '사용자 목록의 조회 범위를 확인해 주세요. 관리자에게 문의해 주세요.',
  INVALID_REQUEST: '검색 조건을 확인한 뒤 다시 조회해 주세요.',
  PAGE_OUT_OF_RANGE: '조회할 페이지가 없습니다. 목록을 새로 조회해 주세요.',
  RATE_LIMITED: '조회 요청이 많습니다. 잠시 후 다시 조회해 주세요.',
};
const safeInteger = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string';
const timestamp = value => text(value) && value.length <= 64 && Number.isFinite(Date.parse(value));

function validResponse(data, request) {
  if (
    !data ||
    typeof data !== 'object' ||
    data.complete !== true ||
    !Array.isArray(data.users) ||
    !data.counts
  )
    return false;
  if (![...rowRoles, 'total', 'enabled', 'disabled'].every(key => safeInteger(data.counts[key])))
    return false;
  if (
    rowRoles.reduce((sum, key) => sum + data.counts[key], 0) !== data.counts.total ||
    data.counts.enabled + data.counts.disabled !== data.counts.total
  )
    return false;
  if (
    !safeInteger(data.filteredTotal) ||
    data.filteredTotal > data.counts.total ||
    data.page !== request.page ||
    data.pageSize !== request.pageSize
  )
    return false;
  if (
    data.pageCount !== Math.max(1, Math.ceil(data.filteredTotal / data.pageSize)) ||
    data.page < 1 ||
    data.page > data.pageCount
  )
    return false;
  if (
    !text(data.snapshotId) ||
    !data.snapshotId ||
    data.snapshotId.length > 256 ||
    !timestamp(data.asOf) ||
    !timestamp(data.expiresAt)
  )
    return false;
  if (
    data.users.length > data.pageSize ||
    data.users.length > data.filteredTotal ||
    new Set(data.users.map(user => user?.uid)).size !== data.users.length
  )
    return false;
  return data.users.every(
    user =>
      user &&
      text(user.uid) &&
      user.uid.length > 0 &&
      user.uid.length <= 128 &&
      text(user.displayName) &&
      user.displayName.length <= 256 &&
      text(user.email) &&
      user.email.length <= 254 &&
      rowRoles.includes(user.role) &&
      typeof user.disabled === 'boolean' &&
      typeof user.approvalEligible === 'boolean' &&
      (user.approval === undefined ||
        (['approved', 'processing', 'needs-verification'].includes(user.approval?.state) &&
          ['student', 'teacher'].includes(user.approval.role) &&
          timestamp(user.approval.at))) &&
      ['verified', 'unassigned', 'needs-review'].includes(user.membershipStatus) &&
      Array.isArray(user.classes) &&
      user.classes.length <= 200 &&
      user.classes.every(
        item =>
          item &&
          text(item.id) &&
          item.id.length > 0 &&
          item.id.length <= 128 &&
          text(item.name) &&
          item.name.length <= 256,
      ),
  );
}

export function createAdminDirectoryController({
  getToken,
  onChange = () => {},
  onAccessDenied = () => {},
  fetchImpl = fetch,
}) {
  let version = 0,
    controller = null;
  const state = {
    users: [],
    counts: null,
    filteredTotal: 0,
    page: 1,
    pageSize: 20,
    pageCount: 1,
    query: '',
    appliedQuery: '',
    role: 'all',
    status: 'all',
    sort: 'displayName',
    direction: 'asc',
    snapshotId: '',
    asOf: '',
    expiresAt: '',
    complete: false,
    loading: false,
    loaded: false,
    error: '',
    errorCode: '',
  };
  const changed = () => onChange(state);
  function clearResults({ keepSnapshot = false } = {}) {
    state.users = [];
    state.counts = null;
    state.filteredTotal = 0;
    state.pageCount = 1;
    state.asOf = '';
    state.expiresAt = '';
    state.complete = false;
    state.loaded = false;
    if (!keepSnapshot) state.snapshotId = '';
  }
  function invalidate() {
    version++;
    controller?.abort();
    controller = null;
    state.loading = false;
  }
  const api = {
    state,
    reset() {
      invalidate();
      clearResults();
      Object.assign(state, {
        page: 1,
        pageSize: 20,
        query: '',
        appliedQuery: '',
        role: 'all',
        status: 'all',
        sort: 'displayName',
        direction: 'asc',
        error: '',
        errorCode: '',
      });
    },
    setQuery(value) {
      const query = typeof value === 'string' ? value.slice(0, 120) : '';
      if (query === state.query) return;
      invalidate();
      clearResults({ keepSnapshot: true });
      state.query = query;
      state.page = 1;
      state.error = '';
      state.errorCode = '';
      changed();
    },
    updateFilters(values = {}, { refresh = false } = {}) {
      if (roles.includes(values.role) || values.role === 'unassigned-student')
        state.role = values.role;
      if (statuses.includes(values.status)) state.status = values.status;
      if (sorts.includes(values.sort)) state.sort = values.sort;
      if (directions.includes(values.direction)) state.direction = values.direction;
      const pageSize = Number(values.pageSize);
      if (pageSizes.includes(pageSize)) state.pageSize = pageSize;
      return api.load({ page: 1, refresh });
    },
    async load({ page = state.page, refresh = false } = {}) {
      const requestedPage = refresh
        ? 1
        : Number.isSafeInteger(Number(page)) && Number(page) > 0
          ? Number(page)
          : 1;
      const snapshotId = refresh ? '' : state.snapshotId;
      invalidate();
      const stamp = version;
      const requestController = new AbortController();
      controller = requestController;
      const request = {
        action: 'list',
        query: state.query.trim(),
        role: state.role,
        status: state.status,
        sort: state.sort,
        direction: state.direction,
        page: requestedPage,
        pageSize: state.pageSize,
        ...(snapshotId ? { snapshotId } : {}),
        ...(refresh ? { refresh: true } : {}),
      };
      clearResults({ keepSnapshot: !refresh });
      state.page = requestedPage;
      state.loading = true;
      state.error = '';
      state.errorCode = '';
      changed();
      try {
        let token;
        try {
          token = await getToken();
        } catch {
          throw Object.assign(Error(messages.AUTH_REQUIRED), { code: 'AUTH_REQUIRED' });
        }
        if (stamp !== version) return false;
        const response = await fetchImpl(apiEndpoint('admin-directory'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify(request),
          signal: requestController.signal,
        });
        if (stamp !== version) return false;
        const data = await response.json().catch(() => null);
        if (stamp !== version) return false;
        if (!response.ok) {
          const code =
            response.status === 401
              ? 'AUTH_REQUIRED'
              : response.status === 403
                ? 'ADMIN_REQUIRED'
                : messages[data?.code]
                  ? data.code
                  : 'DIRECTORY_UNAVAILABLE';
          throw Object.assign(Error(messages[code]), { code });
        }
        if (!validResponse(data, request))
          throw Object.assign(Error(messages.DIRECTORY_UNAVAILABLE), {
            code: 'DIRECTORY_UNAVAILABLE',
          });
        state.users = data.users.map(user => ({
          uid: user.uid,
          displayName: user.displayName,
          email: user.email,
          role: user.role,
          disabled: user.disabled,
          approvalEligible: user.role === 'pending' && !user.disabled && user.approvalEligible,
          classes: user.classes.map(item => ({ id: item.id, name: item.name })),
          membershipStatus: user.membershipStatus,
          ...(user.approval
            ? {
                approval: {
                  role: user.approval.role,
                  state: user.approval.state,
                  at: user.approval.at,
                },
              }
            : {}),
        }));
        state.counts = Object.fromEntries(
          ['total', ...rowRoles, 'enabled', 'disabled'].map(key => [key, data.counts[key]]),
        );
        Object.assign(state, {
          filteredTotal: data.filteredTotal,
          page: data.page,
          pageSize: data.pageSize,
          pageCount: data.pageCount,
          snapshotId: data.snapshotId,
          asOf: data.asOf,
          expiresAt: data.expiresAt,
          complete: true,
          loaded: true,
          appliedQuery: request.query,
        });
        return true;
      } catch (error) {
        if (stamp !== version) return false;
        clearResults();
        state.errorCode = messages[error?.code] ? error.code : 'DIRECTORY_UNAVAILABLE';
        state.error = messages[state.errorCode];
        if (['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(state.errorCode))
          onAccessDenied(state.errorCode);
        return false;
      } finally {
        if (stamp === version) {
          state.loading = false;
          if (controller === requestController) controller = null;
          changed();
        }
      }
    },
  };
  return api;
}
