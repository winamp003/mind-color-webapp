import { apiEndpoint } from './api.js';
import { isClassGrade } from './class-grades.js';

export const CLASS_CHANGE_REASONS = [
  ['class-setup', '학급 구성'],
  ['class-correction', '학급 정보 정정'],
  ['staff-change', '담당 교사 변경'],
  ['student-transfer', '학생 학급 이동'],
  ['access-review', '접근 권한 검토'],
  ['term-ended', '학기 종료'],
];
// Deletion has its own reasons; the server accepts them only for an empty class.
export const CLASS_DELETE_REASONS = [
  ['created-by-mistake', '잘못 만든 학급'],
  ['duplicate-class', '같은 학급을 두 번 만듦'],
];
const reasons = [...CLASS_CHANGE_REASONS, ...CLASS_DELETE_REASONS].map(([value]) => value);
const deleteReasons = CLASS_DELETE_REASONS.map(([value]) => value);
const recoveryMessages = {
  OPERATION_NOT_FOUND: '저장된 요청을 찾을 수 없습니다.',
  ORIGINAL_ACTOR_REQUIRED: '이 요청을 시작한 관리자로 로그인한 뒤 결과를 확인해 주세요.',
};
const messages = {
  AUTH_REQUIRED: '로그인 상태를 다시 확인해 주세요.',
  ADMIN_REQUIRED: '관리자 권한을 확인할 수 없어 학급 정보를 숨겼습니다.',
  INVALID_REQUEST: '학급 정보와 대상, 변경 사유를 확인해 주세요.',
  TARGET_CHANGED: '학급 정보가 바뀌었습니다. 목록을 다시 조회한 뒤 변경 내용을 확인해 주세요.',
  CLASS_CHANGED: '학급 정보가 바뀌었습니다. 목록을 다시 조회해 주세요.',
  CLASS_NOT_FOUND: '선택한 학급을 찾지 못했습니다.',
  TARGET_NOT_FOUND: '대상 계정을 찾지 못했습니다.',
  CLASS_INACTIVE: '운영 종료된 학급에는 새로 배정할 수 없습니다.',
  CLASS_CONFLICT: '학급 배정 상태를 먼저 확인해 주세요.',
  MEMBERSHIP_CONFLICT: '기존 학급 배정과 요청이 일치하지 않습니다.',
  ROLE_MISMATCH: '선택한 계정의 승인된 역할을 확인해 주세요.',
  TARGET_UNSUPPORTED: '이 계정은 학급 배정 대상이 아닙니다.',
  ACCOUNT_DISABLED: '비활성 계정은 새로 배정할 수 없습니다.',
  ACCOUNT_CHANGE_BUSY: '계정 변경 결과를 먼저 확인해 주세요.',
  ACCOUNT_OPERATION_BUSY: '계정 변경 결과를 먼저 확인해 주세요.',
  OPERATION_CONFLICT: '다른 작업과 충돌했습니다. 기존 결과를 먼저 확인해 주세요.',
  IDEMPOTENCY_CONFLICT: '같은 요청 식별자에 다른 내용이 있습니다. 기존 처리 내역을 확인해 주세요.',
  NO_CHANGE: '현재와 같은 내용입니다. 변경 내용을 확인해 주세요.',
  CLASS_MANAGEMENT_UNAVAILABLE: '학급 관리 요청을 완료하지 못했습니다. 잠시 후 다시 확인해 주세요.',
  NOT_CONFIGURED: '학급 관리 서버 설정을 확인해 주세요.',
  INVALID_MEMBER: '선택한 계정의 역할과 활성 상태를 다시 확인해 주세요.',
  STUDENT_ALREADY_ASSIGNED: '이미 다른 학급에 배정된 학생입니다. 학급 이동을 이용해 주세요.',
  ALREADY_ASSIGNED: '이미 이 학급에 배정된 계정입니다.',
  MEMBERSHIP_NOT_FOUND: '해제할 활성 배정이 없습니다.',
  MEMBERSHIP_MISMATCH:
    '학급 구성원과 배정 정보가 일치하지 않습니다. 운영자가 먼저 점검해야 합니다.',
  CONSENT_WITHDRAWAL_REQUIRED: '학생이 이전 학급의 공유와 제출을 먼저 철회해야 합니다.',
  DUPLICATE_CLASS: '같은 학년도·학년·반의 학급이 이미 있습니다.',
  REQUEST_CONFLICT: '다른 작업과 충돌했습니다. 기존 처리 결과를 먼저 확인해 주세요.',
  CLASS_LIMIT: '학급 조회 범위를 초과했습니다. 운영자가 범위를 확인해야 합니다.',
  SEARCH_TOO_BROAD: '검색 범위가 넓습니다. 이름이나 이메일을 더 구체적으로 입력해 주세요.',
  INVALID_REASON: '변경 사유를 선택해 주세요.',
  OUTCOME_UNKNOWN:
    '처리 결과를 확인하지 못했습니다. 새 변경을 보내지 말고 같은 요청으로 결과를 확인해 주세요.',
  CLASS_NOT_EMPTY:
    '구성원이 배정된 적이 있거나 기록이 남아 있는 학급은 삭제할 수 없어요. 대신 운영 종료를 사용해 주세요.',
  CLASS_NAME_MISMATCH: '입력한 학급 이름이 서버의 학급 이름과 달라요. 다시 확인해 주세요.',
};
Object.assign(messages, recoveryMessages);
const uid = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const string = value => (typeof value === 'string' ? value : '');
const copy = value => JSON.parse(JSON.stringify(value));
function classroom(value) {
  if (
    !value ||
    !uid(value.id || value.classId) ||
    typeof value.name !== 'string' ||
    value.name.length > 200
  )
    return null;
  return {
    id: value.id || value.classId,
    name: value.name,
    year: Number.isSafeInteger(value.year) ? value.year : null,
    grade: isClassGrade(value.grade) ? value.grade : null,
    section:
      typeof value.section === 'string' || typeof value.section === 'number'
        ? String(value.section)
        : '',
    status: value.status === 'inactive' ? 'inactive' : 'active',
    version: Number.isSafeInteger(value.version) && value.version >= 0 ? value.version : 0,
    studentCount:
      Number.isSafeInteger(value.studentCount) && value.studentCount >= 0 ? value.studentCount : 0,
    teacherCount:
      Number.isSafeInteger(value.teacherCount) && value.teacherCount >= 0 ? value.teacherCount : 0,
  };
}
function person(value) {
  if (!value || !uid(value.uid) || !['student', 'teacher'].includes(value.role)) return null;
  return {
    uid: value.uid,
    displayName: string(value.displayName),
    email: string(value.email),
    role: value.role,
    disabled: value.disabled === true,
    status: value.status === 'inactive' ? 'inactive' : 'active',
    enrollments: Array.isArray(value.enrollments)
      ? value.enrollments
          .filter(item => item && uid(item.classId || item.id))
          .map(item => ({
            classId: item.classId || item.id,
            className: string(item.className || item.name),
            role: item.role === 'teacher' ? 'teacher' : 'student',
            status: item.status === 'inactive' ? 'inactive' : 'active',
          }))
      : [],
  };
}
function snapshot(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result = {};
  for (const key of [
    'id',
    'classId',
    'name',
    'section',
    'status',
    'kind',
    'mode',
    'role',
    'fromClassId',
  ])
    if (typeof value[key] === 'string') result[key] = value[key];
  for (const key of ['year', 'grade', 'version'])
    if (Number.isSafeInteger(value[key])) result[key] = value[key];
  if (Array.isArray(value.uids)) result.uids = value.uids.filter(uid).slice(0, 100);
  if (value.classroom && typeof value.classroom === 'object')
    result.classroom = snapshot({
      ...value.classroom,
      classroom: undefined,
      source: undefined,
      members: undefined,
    });
  if (value.source && typeof value.source === 'object')
    result.source = snapshot({
      ...value.source,
      classroom: undefined,
      source: undefined,
      members: undefined,
    });
  if (Array.isArray(value.members))
    result.members = value.members
      .filter(item => item && uid(item.uid))
      .slice(0, 100)
      .map(item => ({
        uid: item.uid,
        status: ['active', 'inactive'].includes(item.status) ? item.status : null,
        sourceStatus: ['active', 'inactive'].includes(item.sourceStatus) ? item.sourceStatus : null,
        role: ['student', 'teacher'].includes(item.role) ? item.role : null,
      }));
  return result;
}
function operation(value) {
  if (
    !value ||
    !uid(value.id) ||
    !['completed', 'processing', 'needs-verification', 'rejected'].includes(value.status)
  )
    return null;
  return {
    id: value.id,
    actorUid: uid(value.actorUid) ? value.actorUid : '',
    classId: uid(value.classId) ? value.classId : '',
    type: string(value.type),
    reason: reasons.includes(value.reason) ? value.reason : '',
    before: snapshot(value.before),
    after: snapshot(value.after),
    createdAt:
      typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt))
        ? value.createdAt
        : '',
    status: value.status,
    ...(messages[value.code] ? { code: value.code } : {}),
  };
}
const initial = () => ({
  classes: [],
  total: 0,
  page: 1,
  pageCount: 1,
  listQuery: '',
  assignmentTask: '',
  summary: null,
  filters: { year: '', grade: '', section: '', status: 'all' },
  listLoading: false,
  listError: '',
  classroom: null,
  members: [],
  detailLoading: false,
  detailError: '',
  editor: null,
  candidateQuery: '',
  candidateRole: 'student',
  candidates: [],
  candidateClasses: [],
  candidatesLoading: false,
  candidatesError: '',
  // True once a candidate search has answered, so an empty answer can say "none found".
  candidatesLoaded: false,
  selectedUids: [],
  membershipMode: 'assign',
  fromClassId: '',
  reason: '',
  deleting: false,
  deleteName: '',
  preview: null,
  previewChange: null,
  confirming: false,
  busy: false,
  error: '',
  notice: '',
  // Counts finished previews and applies. The view brings each new result into sight once
  // (syncClassManagementDialog), because the page is long and results used to appear off-screen.
  reveal: 0,
  requestId: '',
  uncertain: false,
  operation: null,
  operations: [],
  historyLoading: false,
  historyError: '',
  historyLoaded: false,
});

export function createClassManagementController({
  getToken,
  onChange = () => {},
  onAccessDenied = () => {},
  onApplied = () => {},
  fetchImpl = fetch,
  makeRequestId = () => globalThis.crypto.randomUUID(),
}) {
  let epoch = 0,
    pendingIntent = null;
  const jobs = new Map(),
    state = initial(),
    changed = detail => onChange(state, detail);
  function cancel(name) {
    const job = jobs.get(name);
    if (job) {
      job.controller.abort();
      jobs.delete(name);
    }
  }
  function invalidate() {
    state.preview = null;
    state.previewChange = null;
    state.confirming = false;
    state.requestId = '';
    state.error = '';
    state.notice = '';
    pendingIntent = null;
  }
  const editable = () => !state.busy && !state.confirming && !state.uncertain;
  async function run(name, body, apply, errorField, loadingField) {
    cancel(name);
    const stamp = epoch,
      job = { controller: new AbortController() };
    jobs.set(name, job);
    const current = () => stamp === epoch && jobs.get(name) === job;
    state[loadingField] = true;
    state[errorField] = '';
    changed();
    try {
      let token;
      try {
        token = await getToken();
      } catch {
        throw Object.assign(Error(), { code: 'AUTH_REQUIRED', status: 401 });
      }
      if (!current()) return false;
      const response = await fetchImpl(apiEndpoint('class-management'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
        signal: job.controller.signal,
      });
      if (!current()) return false;
      const data = await response.json().catch(() => null);
      if (!current()) return false;
      if (!response.ok) {
        const code = messages[data?.code]
          ? data.code
          : response.status === 401
            ? 'AUTH_REQUIRED'
            : response.status === 403
              ? 'ADMIN_REQUIRED'
              : 'CLASS_MANAGEMENT_UNAVAILABLE';
        throw Object.assign(Error(), { code, status: response.status });
      }
      if (!data || typeof data !== 'object') throw Error();
      await apply(data);
      return true;
    } catch (error) {
      if (!current()) return false;
      const code = messages[error?.code] ? error.code : 'CLASS_MANAGEMENT_UNAVAILABLE';
      if (['AUTH_REQUIRED', 'ADMIN_REQUIRED'].includes(code)) {
        api.reset();
        state.error = messages[code];
        onAccessDenied(code);
        changed();
        return false;
      }
      if (name === 'apply' && (!error?.status || error.status >= 500)) {
        state.uncertain = true;
        state[errorField] = messages.OUTCOME_UNKNOWN;
      } else {
        state[errorField] = messages[code];
        if (name === 'apply') {
          state.preview = null;
          state.previewChange = null;
          pendingIntent = null;
        }
      }
      return false;
    } finally {
      if (current()) {
        jobs.delete(name);
        state[loadingField] = false;
        changed();
      }
    }
  }
  function buildEditorChange() {
    const editor = state.editor;
    if (!editor) return null;
    const year = Number(editor.year),
      grade = Number(editor.grade),
      section = String(editor.section || '').trim(),
      name = String(editor.name || '').trim();
    if (
      !name ||
      name.length > 80 ||
      !Number.isSafeInteger(year) ||
      year < 2000 ||
      year > 2100 ||
      !isClassGrade(grade) ||
      !section ||
      section.length > 20
    )
      return null;
    return {
      kind: editor.kind,
      ...(editor.kind === 'update'
        ? { classId: state.classroom.id, version: state.classroom.version }
        : {}),
      name,
      year,
      grade,
      section,
      ...(editor.kind === 'update' ? { status: editor.status } : {}),
    };
  }
  async function previewChange(change) {
    if (!editable()) return false;
    if (!change || !reasons.includes(state.reason)) {
      state.error = messages.INVALID_REQUEST;
      state.reveal++;
      changed();
      return false;
    }
    invalidate();
    state.previewChange = copy(change);
    // Shown when the request finishes: the view waits until nothing is loading.
    state.reveal++;
    return run(
      'preview',
      { action: 'preview', change, reason: state.reason },
      data => {
        if (
          typeof data.review !== 'string' ||
          !/^[a-f0-9]{64}$/.test(data.review) ||
          !Object.hasOwn(data, 'before') ||
          !Object.hasOwn(data, 'after')
        )
          throw Error();
        state.preview = {
          review: data.review,
          before: snapshot(data.before),
          after: snapshot(data.after),
        };
      },
      'error',
      'busy',
    );
  }
  async function applyIntent() {
    if (state.busy || !pendingIntent) return false;
    state.confirming = false;
    const stamp = epoch;
    const succeeded = await run(
      'apply',
      copy(pendingIntent),
      data => {
        const result = operation(data.operation);
        if (!result || result.id !== state.requestId) throw Error();
        state.operation = result;
        if (result.status === 'completed') {
          state.uncertain = false;
          state.preview = null;
          state.previewChange = null;
          pendingIntent = null;
          state.notice =
            result.type === 'delete'
              ? '빈 학급을 삭제했습니다. 변경 이력은 남아 있습니다.'
              : result.type === 'membership'
                ? '배정 변경을 적용했습니다. 위 구성원 목록에서 확인해 주세요.'
                : '학급 변경 결과를 서버에서 확인했습니다.';
          state.selectedUids = [];
        } else if (result.status === 'rejected') {
          state.uncertain = false;
          state.preview = null;
          state.previewChange = null;
          pendingIntent = null;
          state.notice =
            messages[result.code] || '학급 변경이 거부되었습니다. 변경 내용을 다시 확인해 주세요.';
        } else {
          state.uncertain = true;
          state.notice =
            '저장된 처리 결과를 확인해야 합니다. 같은 요청으로 결과를 다시 확인해 주세요.';
        }
      },
      'error',
      'busy',
    );
    if (succeeded && stamp === epoch && state.operation?.status === 'completed') {
      const result = state.operation;
      try {
        Promise.resolve(onApplied(result)).catch(() => {});
      } catch {}
      if (result.type === 'delete') {
        state.classroom = null;
        state.members = [];
        state.deleting = false;
        state.deleteName = '';
        state.reason = '';
        void api.loadList({ page: 1 });
        void api.loadHistory();
        // Counted after the reloads start, so the notice is shown where it finally lands.
        state.reveal++;
        return true;
      }
      void api.loadList({ page: state.page });
      if (result.classId) void api.selectClass(result.classId, { preserveResult: true });
      else void api.loadHistory();
      state.reveal++;
      return true;
    }
    if (stamp === epoch) {
      state.reveal++;
      changed();
    }
    return false;
  }
  const api = {
    state,
    reset() {
      epoch++;
      for (const name of [...jobs.keys()]) cancel(name);
      pendingIntent = null;
      Object.assign(state, initial());
    },
    openAssignmentList(task) {
      if (!editable() || !['move', 'no-teacher'].includes(task)) return;
      api.reset();
      state.assignmentTask = task;
      state.filters.status = task === 'move' ? 'active' : 'no-teacher';
      return api.loadList();
    },
    setListQuery(value) {
      state.listQuery = String(value || '').slice(0, 120);
    },
    setFilter(field, value) {
      if (!['year', 'grade', 'section', 'status'].includes(field)) return;
      if (field === 'status') state.assignmentTask = '';
      state.filters[field] = String(value || '');
      return api.loadList({ page: 1 });
    },
    loadList({ page = 1 } = {}) {
      state.classes = [];
      state.summary = null;
      state.total = 0;
      state.pageCount = 1;
      const filters = Object.fromEntries(
        Object.entries(state.filters)
          .filter(([, value]) => value && value !== 'all')
          .map(([key, value]) => [key, ['year', 'grade'].includes(key) ? Number(value) : value]),
      );
      return run(
        'list',
        { action: 'list', query: state.listQuery.trim(), ...filters, page },
        data => {
          if (
            !Array.isArray(data.classes) ||
            !Number.isSafeInteger(data.total) ||
            data.total < 0 ||
            !Number.isSafeInteger(data.page) ||
            data.page < 1 ||
            !Number.isSafeInteger(data.pageCount) ||
            data.pageCount < 1
          )
            throw Error();
          const summary = data.summary;
          if (
            summary &&
            [summary.total, summary.active, summary.noTeacher].every(
              n => Number.isSafeInteger(n) && n >= 0,
            ) &&
            summary.noTeacher <= summary.active &&
            summary.active <= summary.total
          )
            state.summary = {
              total: summary.total,
              active: summary.active,
              noTeacher: summary.noTeacher,
            };
          const values = data.classes.map(classroom);
          if (values.some(value => !value)) throw Error();
          Object.assign(state, {
            classes: values,
            total: data.total,
            page: data.page,
            pageCount: data.pageCount,
          });
        },
        'listError',
        'listLoading',
      );
    },
    selectClass(classId, { preserveResult = false } = {}) {
      if (!editable() || !uid(classId)) return Promise.resolve(false);
      cancel('candidates');
      cancel('history');
      state.historyLoading = false;
      state.candidatesLoading = false;
      if (!preserveResult) invalidate();
      state.classroom = null;
      state.members = [];
      state.editor = null;
      state.deleting = false;
      state.deleteName = '';
      state.candidates = [];
      state.candidatesLoaded = false;
      state.selectedUids = [];
      state.operations = [];
      state.historyLoaded = false;
      return run(
        'detail',
        { action: 'detail', classId },
        data => {
          const value = classroom(data.classroom);
          if (!value || value.id !== classId || !Array.isArray(data.members)) throw Error();
          const members = data.members.map(person);
          if (members.some(item => !item)) throw Error();
          state.classroom = value;
          state.members = members;
          void api.loadHistory();
        },
        'detailError',
        'detailLoading',
      );
    },
    startCreate() {
      if (!editable()) return;
      state.assignmentTask = '';
      cancel('detail');
      cancel('candidates');
      state.detailLoading = false;
      state.candidatesLoading = false;
      invalidate();
      state.classroom = null;
      state.members = [];
      state.candidates = [];
      state.candidatesLoaded = false;
      state.selectedUids = [];
      state.deleting = false;
      state.deleteName = '';
      state.editor = {
        kind: 'create',
        name: '',
        year: String(new Date().getFullYear()),
        grade: '',
        section: '',
        status: 'active',
      };
      state.reason = 'class-setup';
      changed();
    },
    cancelEditor() {
      if (!editable()) return;
      invalidate();
      state.editor = null;
      state.reason = '';
      changed();
    },
    startEdit() {
      if (!editable() || !state.classroom) return;
      invalidate();
      state.deleting = false;
      state.deleteName = '';
      state.editor = {
        kind: 'update',
        name: state.classroom.name,
        year: state.classroom.year === null ? '' : String(state.classroom.year),
        grade: state.classroom.grade === null ? '' : String(state.classroom.grade),
        section: state.classroom.section,
        status: state.classroom.status,
      };
      state.reason = '';
      changed();
    },
    setEditor(field, value) {
      if (
        !editable() ||
        !state.editor ||
        !['name', 'year', 'grade', 'section', 'status'].includes(field)
      )
        return;
      if (field === 'status' && !['active', 'inactive'].includes(value)) return;
      invalidate();
      state.editor[field] = String(value || '').slice(0, field === 'name' ? 80 : 20);
      changed({ inputOnly: true });
    },
    setReason(value) {
      if (!editable()) return;
      invalidate();
      state.reason =
        reasons.includes(value) && deleteReasons.includes(value) === state.deleting ? value : '';
      changed();
    },
    // Closing keeps every record: it is the existing status change to inactive, prefilled for the administrator to review.
    startClose() {
      if (!editable() || !state.classroom || state.classroom.status !== 'active') return;
      api.startEdit();
      if (!state.editor) return;
      state.editor.status = 'inactive';
      state.reason = 'term-ended';
      changed();
    },
    startDelete() {
      if (!editable() || !state.classroom || state.members.length) return;
      invalidate();
      state.editor = null;
      state.selectedUids = [];
      state.deleting = true;
      state.deleteName = '';
      state.reason = '';
      changed();
    },
    cancelDelete() {
      if (!editable() || !state.deleting) return;
      invalidate();
      state.deleting = false;
      state.deleteName = '';
      state.reason = '';
      changed();
    },
    setDeleteName(value) {
      if (!editable() || !state.deleting) return;
      invalidate();
      state.deleteName = String(value || '').slice(0, 80);
      changed({ inputOnly: true });
    },
    previewDelete() {
      const room = state.classroom,
        name = state.deleteName.trim().normalize('NFC');
      if (!state.deleting || !room || !editable()) return Promise.resolve(false);
      if (!deleteReasons.includes(state.reason)) {
        state.error = messages.INVALID_REASON;
        state.reveal++;
        changed();
        return Promise.resolve(false);
      }
      if (name !== room.name.trim().normalize('NFC')) {
        state.error = messages.CLASS_NAME_MISMATCH;
        state.reveal++;
        changed();
        return Promise.resolve(false);
      }
      return previewChange({ kind: 'delete', classId: room.id, version: room.version, name });
    },
    setCandidateQuery(value) {
      state.candidateQuery = String(value || '').slice(0, 120);
    },
    setCandidateRole(value) {
      if (!editable() || !['student', 'teacher'].includes(value)) return;
      cancel('candidates');
      state.candidatesLoading = false;
      invalidate();
      state.candidateRole = value;
      state.candidates = [];
      state.candidatesLoaded = false;
      state.selectedUids = [];
      changed();
    },
    searchCandidates() {
      if (!editable()) return Promise.resolve(false);
      invalidate();
      state.selectedUids = [];
      state.candidates = [];
      state.candidatesLoaded = false;
      state.candidateClasses = [];
      return run(
        'candidates',
        { action: 'candidates', query: state.candidateQuery.trim(), role: state.candidateRole },
        data => {
          if (!Array.isArray(data.users)) throw Error();
          const users = data.users.map(person);
          if (users.some(value => !value || value.role !== state.candidateRole)) throw Error();
          state.candidates = users;
          state.candidatesLoaded = true;
          state.candidateClasses = Array.isArray(data.classes)
            ? data.classes.map(classroom).filter(Boolean)
            : [];
        },
        'candidatesError',
        'candidatesLoading',
      );
    },
    toggleCandidate(value, checked) {
      if (!editable() || !uid(value)) return;
      const user = [...state.candidates, ...state.members].find(
        item => item.uid === value && item.role === state.candidateRole,
      );
      if (!user || (user.disabled && state.membershipMode !== 'remove')) return;
      invalidate();
      const values = new Set(state.selectedUids);
      if (checked === false || (checked === undefined && values.has(value))) values.delete(value);
      else values.add(value);
      state.selectedUids = [...values];
      changed();
    },
    setMembershipMode(value) {
      if (!editable() || !['assign', 'remove', 'move'].includes(value)) return;
      invalidate();
      state.membershipMode = value;
      state.selectedUids = [];
      changed();
    },
    setFromClass(value) {
      if (!editable()) return;
      invalidate();
      state.fromClassId = String(value || '').slice(0, 128);
      changed();
    },
    previewClass() {
      return previewChange(buildEditorChange());
    },
    previewMembership() {
      const room = state.classroom,
        values = [...new Set(state.selectedUids)];
      const change =
        room && values.length
          ? {
              kind: 'membership',
              classId: room.id,
              version: room.version,
              role: state.candidateRole,
              uids: values,
              mode: state.membershipMode,
              ...(state.membershipMode === 'move' ? { fromClassId: state.fromClassId } : {}),
            }
          : null;
      return previewChange(
        change &&
          (!(change.mode === 'move') || (uid(change.fromClassId) && change.fromClassId !== room.id))
          ? change
          : null,
      );
    },
    openConfirmation() {
      if (!editable() || !state.preview || !state.previewChange) return false;
      const requestId = makeRequestId();
      if (
        typeof requestId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          requestId,
        )
      )
        return false;
      state.requestId = requestId;
      pendingIntent = {
        action: 'apply',
        change: copy(state.previewChange),
        reason: state.reason,
        review: state.preview.review,
        requestId,
      };
      state.confirming = true;
      changed();
      return true;
    },
    cancelConfirmation() {
      if (state.busy) return;
      state.confirming = false;
      state.requestId = '';
      pendingIntent = null;
      changed();
    },
    apply() {
      return state.confirming ? applyIntent() : Promise.resolve(false);
    },
    retry() {
      return state.uncertain && pendingIntent ? applyIntent() : Promise.resolve(false);
    },
    recover(operationId) {
      if (
        state.busy ||
        !state.operations.some(item => item.id === operationId && item.status === 'processing')
      )
        return Promise.resolve(false);
      state.requestId = operationId;
      pendingIntent = { action: 'recover', operationId };
      return applyIntent();
    },
    loadHistory() {
      state.operations = [];
      state.historyLoaded = false;
      return run(
        'history',
        { action: 'history', ...(state.classroom ? { classId: state.classroom.id } : {}) },
        data => {
          if (!Array.isArray(data.operations)) throw Error();
          const values = data.operations.map(operation);
          if (values.some(value => !value)) throw Error();
          state.operations = values;
          state.historyLoaded = true;
        },
        'historyError',
        'historyLoading',
      );
    },
  };
  return api;
}

export function bindClassManagement(root, controller) {
  const input = event => {
    const target = event.target;
    if (target.id === 'class-list-query') controller.setListQuery(target.value);
    if (target.id === 'class-candidate-query') controller.setCandidateQuery(target.value);
    if (target.id === 'class-delete-name') controller.setDeleteName(target.value);
    const editor = target.id?.match(/^class-editor-(name|year|section)$/);
    if (editor) controller.setEditor(editor[1], target.value);
  };
  const change = event => {
    const target = event.target,
      filter = target.id?.match(/^class-filter-(year|grade|section|status)$/);
    if (filter) {
      void controller.setFilter(filter[1], target.value);
      return;
    }
    if (target.id === 'class-editor-grade') controller.setEditor('grade', target.value);
    if (target.id === 'class-editor-status') controller.setEditor('status', target.value);
    if (target.id === 'class-change-reason' || target.id === 'class-delete-reason')
      controller.setReason(target.value);
    if (target.id === 'class-candidate-role') controller.setCandidateRole(target.value);
    if (target.id === 'class-membership-mode') controller.setMembershipMode(target.value);
    if (target.id === 'class-membership-source') controller.setFromClass(target.value);
    if (target.matches?.('[data-class-candidate]'))
      controller.toggleCandidate(target.dataset.classCandidate, target.checked);
  };
  const reveal = id => {
    const node = root.querySelector('#' + id);
    if (!node || node.disabled) return;
    node.focus?.({ preventScroll: true });
    node.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  };
  const assignRole = (role, mode = 'assign') => {
    controller.setMembershipMode(mode);
    controller.setCandidateRole(role);
    if (mode === 'move') controller.setReason('student-transfer');
    else if (!controller.state.reason)
      controller.setReason(role === 'teacher' ? 'staff-change' : 'class-setup');
    void Promise.resolve(controller.searchCandidates()).then(() => {
      if (controller.state.candidatesError) reveal('class-candidate-error');
      else if (mode === 'move' && controller.state.membershipMode === 'move')
        reveal('class-membership-source');
    });
    reveal('class-candidate-query');
  };
  const click = event => {
    const button = event.target.closest?.('[data-action]');
    if (!button || !root.contains(button) || !button.dataset.action.startsWith('class-')) return;
    event.preventDefault();
    const actions = {
      'class-load': () => controller.loadList({ 'page': 1 }),
      'class-select': async () => {
        const task = controller.state.assignmentTask;
        const selected = await controller.selectClass(button.dataset.classId);
        if (!selected) {
          if (controller.state.detailError) reveal('class-detail-error');
          return;
        }
        if (controller.state.classroom?.id !== button.dataset.classId) return;
        if (task === 'move') assignRole('student', 'move');
        else if (task === 'no-teacher') assignRole('teacher');
        else reveal('class-detail');
      },
      'class-create': () => {
        controller.startCreate();
        const field = root.querySelector('#class-editor-name');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'nearest' });
      },
      'class-cancel-editor': () => controller.cancelEditor(),
      'class-edit': () => {
        controller.startEdit();
        const field = root.querySelector('#class-editor-name');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'nearest' });
      },
      'class-assign-teacher': () => assignRole('teacher'),
      'class-assign-student': () => assignRole('student'),
      'class-close': () => {
        controller.startClose();
        const field = root.querySelector('#class-editor-status');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'nearest' });
      },
      'class-delete-start': () => {
        controller.startDelete();
        const field = root.querySelector('#class-delete-reason');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'nearest' });
      },
      'class-delete-cancel': () => controller.cancelDelete(),
      'class-prev': () => controller.loadList({ page: controller.state.page - 1 }),
      'class-next': () => controller.loadList({ page: controller.state.page + 1 }),
      'class-open-confirm': () => controller.openConfirmation(),
      'class-cancel-confirm': () => controller.cancelConfirmation(),
      'class-apply': () => controller.apply(),
      'class-retry': () => controller.retry(),
      'class-history': async () => {
        // Do not steal the active editor's focus on a background refresh or a late reply.
        const doc = button.ownerDocument;
        const requestedHere = doc?.activeElement === button;
        await controller.loadHistory();
        if (
          requestedHere &&
          (doc.activeElement === doc.body || doc.activeElement?.id === button.id)
        )
          reveal(controller.state.historyError ? 'class-history-error' : 'class-history');
      },
      'class-recover': () => controller.recover(button.dataset.operationId),
    };
    void actions[button.dataset.action]?.();
  };
  const submit = event => {
    const actions = {
      'class-list-search-form': () => controller.loadList({ page: 1 }),
      'class-editor-form': () => controller.previewClass(),
      'class-candidates-form': async () => {
        await controller.searchCandidates();
        if (controller.state.candidatesError) reveal('class-candidate-error');
      },
      'class-membership-form': () => controller.previewMembership(),
      'class-delete-form': () => controller.previewDelete(),
    };
    if (actions[event.target.id]) {
      event.preventDefault();
      void actions[event.target.id]();
    }
  };
  const cancel = event => {
    if (event.target.id === 'class-change-confirm-dialog') {
      event.preventDefault();
      controller.cancelConfirmation();
    }
  };
  root.addEventListener('input', input);
  root.addEventListener('change', change);
  root.addEventListener('click', click);
  root.addEventListener('submit', submit);
  root.addEventListener('cancel', cancel, true);
  return () => {
    root.removeEventListener('input', input);
    root.removeEventListener('change', change);
    root.removeEventListener('click', click);
    root.removeEventListener('submit', submit);
    root.removeEventListener('cancel', cancel, true);
  };
}

// Never detach a live Korean IME input for unrelated asynchronous renders.
// Losing the authenticated administrator or entering a locked state still renders immediately.
export function bindClassManagementComposition(
  root,
  { getIdentity, canDefer, onEnd, schedule = callback => requestAnimationFrame(callback) },
) {
  let target = null,
    identity = '',
    pending = false;
  const clear = () => {
    target = null;
    identity = '';
    pending = false;
  };
  const start = event => {
    if (event.target?.matches?.('input') && event.target.closest?.('#class-management-section')) {
      target = event.target;
      identity = getIdentity();
      pending = false;
    }
  };
  const end = event => {
    if (event.target !== target) return;
    const render = pending;
    clear();
    if (render) schedule(onEnd);
  };
  root.addEventListener('compositionstart', start);
  root.addEventListener('compositionend', end);
  return {
    deferRender() {
      if (
        target?.isConnected &&
        root.contains(target) &&
        identity &&
        identity === getIdentity() &&
        canDefer()
      ) {
        pending = true;
        return true;
      }
      clear();
      return false;
    },
    dispose() {
      clear();
      root.removeEventListener('compositionstart', start);
      root.removeEventListener('compositionend', end);
    },
  };
}
