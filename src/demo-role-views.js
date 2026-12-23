import { renderTeacher } from './views/teacher.js';
import { renderAdmin } from './views/auth.js';
import { renderAdminOverview, renderAdminPageHeading } from './views/admin-overview.js';
import { renderAdminDirectory } from './views/admin-directory.js';
import {
  renderAccountManagement,
  syncAccountManagementDialog,
} from './views/account-management.js';
import {
  renderClassManagement,
  syncClassManagementDialog,
  syncClassManagementDraft,
} from './views/class-management.js';
import { createRoleDemoData } from './demo-role-data.js';
import { escapeHtml as esc } from './ui.js';
import { dateKey } from './data.js';
import { getTeacherPeriod, isDateInTeacherPeriod } from './teacher-dashboard.js';
import { createTeacherSupportDemo } from './teacher-support-demo.js';
import { renderTeacherAlerts, renderStudentHelpDemo } from './views/teacher-support.js';
import { renderTeacherPeriodControls } from './views/teacher-dashboard.js';
import { normalizeFeedbackInput } from './feedback-notes.js';

const clone = value => structuredClone(value);
const normalize = value =>
  String(value || '')
    .trim()
    .toLocaleLowerCase('ko-KR');
const account = value => ({
  role: value.role === 'pending' ? null : value.role,
  disabled: value.disabled,
});

export function createRoleDemo({ role, onChange = () => {}, onNotice = () => {} }) {
  const data = createRoleDemoData();
  const teacher = {
    query: '',
    filter: 'all',
    selectedId: '',
    classId: 'demo-class-1',
    period: 'week',
    anchor: dateKey(),
    studentId: '',
  };
  // Stage 7 add-on 1: the unsent comment per copy (text and sticker), tab memory only.
  const feedbackDrafts = new Map();
  const support = createTeacherSupportDemo(),
    supportState = { selectedId: '', nextStatus: '', reason: '', error: '', restoreConsent: false };
  const help = { classId: '', message: '', consent: false, error: '', sent: false, requestId: '' };
  const directory = {
    query: '',
    appliedQuery: '',
    role: 'all',
    status: 'all',
    sort: 'displayName',
    direction: 'asc',
    page: 1,
    pageSize: 10,
  };
  const approval = { selectedUid: '', role: 'student', confirmed: false };
  const accounts = {
    selected: null,
    changeType: 'role',
    nextRole: 'student',
    nextDisabled: true,
    reason: '',
    preview: null,
    confirming: false,
    history: [],
    historyLoaded: true,
  };
  const classroom = {
    classes: [],
    listQuery: '',
    filters: { year: '', grade: '', section: '', status: 'all' },
    classroom: null,
    members: [],
    candidateRole: 'student',
    candidateQuery: '',
    candidates: [],
    selectedUids: [],
    membershipMode: 'assign',
    fromClassId: '',
    reason: '',
    editor: null,
    deleting: false,
    deleteName: '',
    preview: null,
    confirming: false,
    operations: [],
    historyLoaded: true,
  };
  // Demo stand-in for the server's emptiness check: only a class created in this tab and never assigned can be deleted.
  const emptyDemoClasses = new Set();
  const notice = message =>
    onNotice('가상 체험 · ' + message + ' 실제 서버에는 반영하지 않았습니다.');
  const change = () => onChange();
  function searchCandidates() {
    const needle = normalize(classroom.candidateQuery);
    classroom.candidates = data.users
      .filter(
        u =>
          u.role === classroom.candidateRole &&
          (!needle || normalize(u.displayName + ' ' + u.email).includes(needle)),
      )
      .map(u => ({
        ...u,
        enrollments: u.classes.map(c => ({ classId: c.id, className: c.name, status: 'active' })),
      }));
  }
  function teacherClasses() {
    return data.classes.filter(
      c =>
        c.status === 'active' &&
        data.users
          .find(u => u.uid === 'demo-teacher' && !u.disabled && u.role === 'teacher')
          ?.classes.some(k => k.id === c.id),
    );
  }
  function teacherStudents() {
    return data.users
      .filter(
        u => u.role === 'student' && !u.disabled && u.classes.some(c => c.id === teacher.classId),
      )
      .map((u, i) => ({ id: u.uid, name: u.displayName, number: i + 1 }));
  }
  function teacherRecords() {
    const ids = new Set(teacherStudents().map(student => student.id));
    return data.sharedCopies.filter(
      record =>
        record.classId === teacher.classId &&
        record.active !== false &&
        (record.shared === true || record.submitted === true) &&
        ids.has(record.studentId),
    );
  }
  function visibleAlerts() {
    return support.getAlerts({
      records: teacherRecords(),
      students: teacherStudents(),
      classId: teacher.classId,
      period: teacher.period,
      anchor: teacher.anchor,
    });
  }
  function clearTeacherSelection() {
    feedbackDrafts.clear();
    teacher.selectedId = '';
    teacher.studentId = '';
    supportState.selectedId = '';
    supportState.reason = '';
    supportState.nextStatus = '';
    supportState.error = '';
  }
  function teacherTools() {
    const withdrawn = data.sharedCopies.filter(
      record => record.classId === teacher.classId && record.active === false,
    );
    return (
      `<label class="field" for="class-selector"><span>담당 학급</span>` +
      `<select id="class-selector">` +
      `${teacherClasses()
        .map(
          classroom =>
            `<option value="${esc(classroom.id)}" ${classroom.id === teacher.classId ? 'selected' : ''}>` +
            `${esc(classroom.name)}</option>`,
        )
        .join('')}` +
      `</select></label><details class="panel demo-scenario-controls">` +
      `<summary>개발용 공유 동의 철회 시나리오</summary>` +
      `<p class="muted">모의 사본의 열람만 중단하며 사본과 피드백은 삭제하지 않습니다. 실제 계정이나 동의에는 영향을 주지 않습니다.</p>` +
      `<div class="action-row">` +
      `${teacherRecords()
        .map(
          record =>
            `<button type="button" class="button secondary small" data-action="demo-withdraw-source" data-id="${esc(record.id)}">` +
            `${esc(record.title)} · 모의 동의 철회</button>`,
        )
        .join('')}` +
      `</div>` +
      `${
        withdrawn.length
          ? `<label class="consent-row" for="demo-restore-consent">` +
            `<input id="demo-restore-consent" type="checkbox" ${supportState.restoreConsent ? 'checked' : ''}>` +
            `<span>가상 학생의 명시 동의가 다시 주어진 개발용 시나리오를 선택합니다.</span></label>` +
            `<div class="action-row">` +
            `${withdrawn
              .map(
                record =>
                  `<button type="button" class="button secondary small" data-action="demo-restore-source" data-id="${esc(record.id)}" ${supportState.restoreConsent ? '' : 'disabled'}>` +
                  `${esc(record.title)} · 동의 시나리오 복원</button>`,
              )
              .join('')}` +
            `</div>`
          : ''
      }` +
      `</details>`
    );
  }
  function directoryState() {
    const all = data.users,
      needle = normalize(directory.appliedQuery);
    const counts = {
      total: all.length,
      enabled: all.filter(u => !u.disabled).length,
      disabled: all.filter(u => u.disabled).length,
    };
    for (const r of ['student', 'teacher', 'admin', 'pending', 'other'])
      counts[r] = all.filter(u => u.role === r).length;
    const filtered = all.filter(
      u =>
        (directory.role === 'all' || u.role === directory.role) &&
        (directory.status === 'all' || u.disabled === (directory.status === 'disabled')) &&
        (!needle || normalize(u.displayName + ' ' + u.email).includes(needle)),
    );
    const sortKey = directory.sort === 'status' ? 'disabled' : directory.sort;
    filtered.sort(
      (a, b) =>
        String(a[sortKey] ?? '').localeCompare(String(b[sortKey] ?? ''), 'ko') *
        (directory.direction === 'desc' ? -1 : 1),
    );
    const pageCount = Math.max(1, Math.ceil(filtered.length / directory.pageSize));
    directory.page = Math.min(directory.page, pageCount);
    return {
      ...directory,
      users: filtered.slice(
        (directory.page - 1) * directory.pageSize,
        directory.page * directory.pageSize,
      ),
      counts,
      loaded: true,
      loading: false,
      pageCount,
      filteredTotal: filtered.length,
      asOf: new Date().toISOString(),
    };
  }
  function classState() {
    for (const c of data.classes) {
      c.studentCount = data.users.filter(
        u => u.role === 'student' && u.classes.some(k => k.id === c.id),
      ).length;
      c.teacherCount = data.users.filter(
        u => u.role === 'teacher' && u.classes.some(k => k.id === c.id),
      ).length;
    }
    const needle = normalize(classroom.listQuery),
      f = classroom.filters;
    const list = data.classes.filter(
      c =>
        (!needle || normalize(c.name).includes(needle)) &&
        (!f.year || String(c.year) === f.year) &&
        (!f.grade || String(c.grade) === f.grade) &&
        (!f.section || c.section === f.section) &&
        (f.status === 'all' || c.status === f.status),
    );
    return {
      ...classroom,
      classes: list,
      total: list.length,
      page: 1,
      pageCount: 1,
      candidateClasses: data.classes,
      previewChange: classroom.preview?.type === 'delete' ? { kind: 'delete' } : null,
    };
  }
  function selectClass(id) {
    classroom.classroom = clone(data.classes.find(c => c.id === id) || null);
    classroom.members = classroom.classroom
      ? data.users
          .filter(u => u.classes.some(c => c.id === id))
          .map(u => ({ uid: u.uid, displayName: u.displayName, role: u.role, status: 'active' }))
      : [];
    classroom.preview = null;
    classroom.editor = null;
    classroom.selectedUids = [];
    classroom.deleting = false;
    classroom.deleteName = '';
  }
  function render(page) {
    if (role === 'teacher') {
      if (!teacherClasses().some(c => c.id === teacher.classId)) {
        teacher.classId = teacherClasses()[0]?.id || '';
        clearTeacherSelection();
      }
      const students = teacherStudents(),
        records = teacherRecords().map(record => ({
          ...record,
          feedbackInput: feedbackDrafts.get(record.id)?.text ?? '',
          feedbackStickerInput: feedbackDrafts.get(record.id)?.sticker ?? '',
        })),
        alerts = visibleAlerts();
      if (teacher.selectedId && !records.some(record => record.id === teacher.selectedId))
        teacher.selectedId = '';
      if (teacher.studentId && !students.some(student => student.id === teacher.studentId))
        teacher.studentId = '';
      if (supportState.selectedId && !alerts.some(alert => alert.id === supportState.selectedId))
        supportState.selectedId = '';
      const dashboard = {
        period: teacher.period,
        anchor: teacher.anchor,
        studentId: teacher.studentId,
        alerts,
        demo: true,
      };
      const content =
        page === 'alerts'
          ? renderTeacherAlerts({ alerts, students, ...dashboard, ...supportState })
          : renderTeacher({
              page,
              records,
              students,
              assignment: data.assignment,
              selectedId: teacher.selectedId,
              filter: teacher.filter,
              query: teacher.query,
              dashboard,
            });
      const periodTools = page === 'alerts' ? renderTeacherPeriodControls(dashboard) : '';
      return teacherTools() + periodTools + content;
    }
    const pending = data.users
      .filter(u => u.role === 'pending')
      .map(u => ({ ...u, providers: ['google.com'] }));
    if (page === 'users')
      return renderAdmin(
        { email: 'admin@example.test' },
        { ...approval, users: pending },
        renderAdminDirectory(directoryState(), { manage: true, currentUid: 'demo-admin' }) +
          renderAccountManagement(accounts),
        {
          heading: renderAdminPageHeading(
            '사용자',
            '가입한 사람을 승인하고, 역할과 사용 상태를 관리해요.',
          ),
        },
      );
    if (page === 'classes')
      return (
        renderAdminPageHeading(
          '학급',
          '학급을 만들고, 담당 교사와 학생을 배정하고, 학년이 끝나면 정리해요.',
        ) + renderClassManagement(classState())
      );
    classState(); // refreshes the per-class member counts used below
    const active = data.classes.filter(c => c.status === 'active');
    return renderAdminOverview({
      pending: { count: pending.length },
      counts: directoryState().counts,
      classes: {
        total: data.classes.length,
        active: active.length,
        noTeacher: active.filter(c => !c.teacherCount).length,
        error: false,
      },
      research: false,
    });
  }
  function syncDialogs() {
    syncAccountManagementDialog(accounts, {
      onCancel: () => {
        accounts.confirming = false;
        change();
      },
    });
    syncClassManagementDialog(classroom, {
      onCancel: () => {
        classroom.confirming = false;
        change();
      },
    });
  }
  function handleClick(action, button) {
    if (role === 'teacher') {
      if (action === 'select-record') {
        teacher.selectedId = button.dataset.id;
        change();
        return true;
      }
      if (action === 'teacher-select-student') {
        teacher.studentId = button.dataset.studentId;
        teacher.selectedId = '';
        location.hash = '#/teacher/student';
        return true;
      }
      if (action === 'teacher-dashboard-home') {
        teacher.studentId = '';
        location.hash = '#/teacher/overview';
        return true;
      }
      if (action === 'support-select') {
        supportState.selectedId = button.dataset.supportId;
        supportState.nextStatus = '';
        supportState.reason = '';
        supportState.error = '';
        change();
        return true;
      }
      if (action === 'support-open-source') {
        if (teacherRecords().some(record => record.id === button.dataset.id)) {
          teacher.selectedId = button.dataset.id;
          location.hash = '#/teacher/shared';
        }
        return true;
      }
      if (action === 'demo-withdraw-source') {
        const record = data.sharedCopies.find(
          item => item.id === button.dataset.id && item.classId === teacher.classId,
        );
        if (record) {
          record.active = false;
          clearTeacherSelection();
          supportState.restoreConsent = false;
          change();
          notice('동의한 사본의 열람과 파생 요청 표시를 중단했어요. 사본과 피드백은 보존해요.');
        }
        return true;
      }
      if (action === 'demo-restore-source') {
        const record = data.sharedCopies.find(
          item => item.id === button.dataset.id && item.classId === teacher.classId,
        );
        if (record && supportState.restoreConsent) {
          record.active = true;
          supportState.restoreConsent = false;
          change();
          notice('가상 학생의 다시 동의한 시나리오를 복원했어요.');
        }
        return true;
      }
      return false;
    }
    if (
      [
        'directory-reload',
        'admin-reload',
        'account-history-reload',
        'account-history-next',
        'class-history',
      ].includes(action)
    ) {
      change();
      notice('목록을 확인했어요.');
      return true;
    }
    if (action === 'directory-prev' || action === 'directory-next') {
      directory.page += action === 'directory-next' ? 1 : -1;
      directory.page = Math.max(1, directory.page);
      change();
      return true;
    }
    if (action === 'directory-approval' || action === 'admin-select') {
      approval.selectedUid = button.dataset.uid;
      approval.confirmed = false;
      change();
      document.querySelector('#approval-form')?.scrollIntoView({ block: 'center' });
      return true;
    }
    if (action === 'account-management-open') {
      const target = data.users.find(u => u.uid === button.dataset.uid && u.uid !== 'demo-admin');
      if (target) {
        Object.assign(accounts, {
          selected: clone(target),
          nextRole: target.role === 'pending' ? 'student' : target.role,
          nextDisabled: !target.disabled,
          reason: '',
          preview: null,
          confirming: false,
          error: '',
          notice: '',
          operation: null,
        });
        change();
        document.querySelector('#account-management-section')?.scrollIntoView({ block: 'start' });
      }
      return true;
    }
    if (action === 'account-clear-target') {
      accounts.selected = null;
      accounts.preview = null;
      change();
      return true;
    }
    if (action === 'account-open-confirm') {
      accounts.confirming = true;
      change();
      return true;
    }
    if (action === 'account-cancel-confirm') {
      accounts.confirming = false;
      change();
      return true;
    }
    if (action === 'account-apply') {
      const target = data.users.find(u => u.uid === accounts.selected?.uid);
      if (!target || !accounts.preview) return true;
      const operation = {
        id: crypto.randomUUID(),
        actorUid: 'demo-admin',
        uid: target.uid,
        type: accounts.changeType === 'role' ? 'role' : 'status',
        reason: accounts.reason,
        before: clone(accounts.preview.before),
        after: clone(accounts.preview.after),
        createdAt: new Date().toISOString(),
        status: 'completed',
      };
      target.role = operation.after.role || 'pending';
      target.disabled = operation.after.disabled;
      accounts.selected = clone(target);
      accounts.operation = operation;
      accounts.history.unshift(operation);
      accounts.preview = null;
      accounts.confirming = false;
      change();
      notice('가상 계정의 상태만 변경했어요.');
      return true;
    }
    if (action === 'class-select') {
      selectClass(button.dataset.classId);
      change();
      return true;
    }
    if (action === 'class-create') {
      classroom.editor = { kind: 'create', name: '', year: 2026, grade: 2, section: '' };
      classroom.preview = null;
      classroom.deleting = false;
      change();
      return true;
    }
    if (action === 'class-edit' && classroom.classroom) {
      classroom.editor = { kind: 'update', ...clone(classroom.classroom) };
      classroom.preview = null;
      classroom.deleting = false;
      change();
      return true;
    }
    // The same three buttons as src/class-management.js: cancel an open editor, or open the
    // assignment search for a teacher or students with the matching default reason.
    if (action === 'class-cancel-editor') {
      classroom.editor = null;
      classroom.reason = '';
      classroom.preview = null;
      change();
      return true;
    }
    if (
      (action === 'class-assign-teacher' || action === 'class-assign-student') &&
      classroom.classroom
    ) {
      const candidateRole = action === 'class-assign-teacher' ? 'teacher' : 'student';
      classroom.membershipMode = 'assign';
      classroom.candidateRole = candidateRole;
      classroom.selectedUids = [];
      if (!classroom.reason)
        classroom.reason = candidateRole === 'teacher' ? 'staff-change' : 'class-setup';
      searchCandidates();
      change();
      globalThis.document?.querySelector('#class-candidate-query')?.focus({ preventScroll: true });
      return true;
    }
    if (action === 'class-close' && classroom.classroom?.status === 'active') {
      classroom.editor = { kind: 'update', ...clone(classroom.classroom), status: 'inactive' };
      classroom.reason = 'term-ended';
      classroom.preview = null;
      classroom.deleting = false;
      change();
      return true;
    }
    if (action === 'class-delete-start' && classroom.classroom && !classroom.members.length) {
      classroom.deleting = true;
      classroom.deleteName = '';
      classroom.reason = '';
      classroom.editor = null;
      classroom.preview = null;
      classroom.error = '';
      change();
      return true;
    }
    if (action === 'class-delete-cancel') {
      classroom.deleting = false;
      classroom.deleteName = '';
      classroom.reason = '';
      classroom.preview = null;
      classroom.error = '';
      change();
      return true;
    }
    if (action === 'class-open-confirm') {
      classroom.confirming = true;
      change();
      return true;
    }
    if (action === 'class-cancel-confirm') {
      classroom.confirming = false;
      change();
      return true;
    }
    if (action === 'class-apply') {
      const p = classroom.preview;
      if (!p) return true;
      if (p.type === 'delete') {
        const index = data.classes.findIndex(c => c.id === p.classId);
        if (index >= 0) data.classes.splice(index, 1);
        emptyDemoClasses.delete(p.classId);
        classroom.operations.unshift({
          ...clone(p),
          id: crypto.randomUUID(),
          actorUid: 'demo-admin',
          reason: classroom.reason,
          createdAt: new Date().toISOString(),
          status: 'completed',
        });
        Object.assign(classroom, {
          classroom: null,
          members: [],
          preview: null,
          confirming: false,
          deleting: false,
          deleteName: '',
          reason: '',
        });
        change();
        notice('가상 빈 학급을 삭제했어요.');
        return true;
      }
      if (p.type === 'membership') {
        emptyDemoClasses.delete(p.classId);
        for (const uid of p.after.uids) {
          const u = data.users.find(u => u.uid === uid);
          if (!u) continue;
          if (p.after.mode === 'remove') u.classes = u.classes.filter(c => c.id !== p.classId);
          else {
            if (p.after.mode === 'move')
              u.classes = u.classes.filter(c => c.id !== p.after.fromClassId);
            if (!u.classes.some(c => c.id === p.classId))
              u.classes.push({ id: p.classId, name: classroom.classroom.name });
          }
        }
      } else if (p.type === 'create') {
        data.classes.push({ ...p.after, studentCount: 0, teacherCount: 0 });
        emptyDemoClasses.add(p.classId);
      } else
        Object.assign(
          data.classes.find(c => c.id === p.classId),
          p.after,
        );
      const operation = {
        ...clone(p),
        id: crypto.randomUUID(),
        actorUid: 'demo-admin',
        reason: classroom.reason,
        createdAt: new Date().toISOString(),
        status: 'completed',
      };
      classroom.operations.unshift(operation);
      const selectedId = p.classId;
      classroom.preview = null;
      classroom.confirming = false;
      classroom.editor = null;
      selectClass(selectedId);
      change();
      notice('가상 학급 변경을 확인했어요.');
      return true;
    }
    if (['class-prev', 'class-next', 'admin-next'].includes(action)) {
      notice('이 가상 목록은 한 페이지예요.');
      return true;
    }
    return false;
  }
  function handleInput(event) {
    const t = event.target;
    if (t.id === 'teacher-search') {
      teacher.query = t.value;
      return true;
    }
    if (t.id === 'support-reason') {
      supportState.reason = t.value;
      return true;
    }
    if (role === 'teacher' && t.closest?.('#feedback-form')) {
      const id = t.closest('#feedback-form').dataset.id,
        draft = feedbackDrafts.get(id) || { text: '', sticker: '' };
      if (t.id === 'teacher-feedback') draft.text = t.value;
      else if (t.name === 'sticker' && t.checked) draft.sticker = t.value;
      feedbackDrafts.set(id, draft);
      return true;
    }
    if (t.id === 'admin-directory-search') {
      directory.query = t.value;
      return true;
    }
    if (t.id === 'class-list-query') {
      classroom.listQuery = t.value;
      return true;
    }
    if (t.id === 'class-candidate-query') {
      classroom.candidateQuery = t.value;
      return true;
    }
    if (t.id === 'class-delete-name' && classroom.deleting) {
      classroom.deleteName = t.value.slice(0, 80);
      classroom.preview = null;
      syncClassManagementDraft(classState());
      return true;
    }
    if (classroom.editor && t.id.startsWith('class-editor-')) {
      const key = t.id.replace('class-editor-', '');
      if (['name', 'section', 'year', 'grade'].includes(key))
        classroom.editor[key] = ['year', 'grade'].includes(key) ? Number(t.value) : t.value;
      return true;
    }
    return false;
  }
  function handleChange(event) {
    const t = event.target;
    if (t.id === 'teacher-filter') {
      teacher.filter = t.value;
      change();
      return true;
    }
    if (t.id === 'class-selector') {
      if (teacherClasses().some(c => c.id === t.value)) {
        teacher.classId = t.value;
        teacher.query = '';
        teacher.filter = 'all';
        clearTeacherSelection();
        supportState.restoreConsent = false;
        change();
      }
      return true;
    }
    if (t.id === 'teacher-period') {
      teacher.period = t.value;
      clearTeacherSelection();
      change();
      return true;
    }
    if (t.id === 'teacher-date') {
      teacher.anchor = t.value;
      clearTeacherSelection();
      change();
      return true;
    }
    if (t.id === 'support-status') {
      supportState.nextStatus = t.value;
      supportState.error = '';
      return true;
    }
    if (t.id === 'demo-restore-consent') {
      supportState.restoreConsent = t.checked;
      change();
      return true;
    }
    const directoryFields = {
      'admin-directory-role': 'role',
      'admin-directory-status': 'status',
      'admin-directory-sort': 'sort',
      'admin-directory-direction': 'direction',
      'admin-directory-page-size': 'pageSize',
    };
    if (directoryFields[t.id]) {
      directory[directoryFields[t.id]] = t.id.endsWith('page-size') ? Number(t.value) : t.value;
      directory.page = 1;
      change();
      return true;
    }
    const accountFields = {
      'account-change-type': 'changeType',
      'account-next-role': 'nextRole',
      'account-next-disabled': 'nextDisabled',
      'account-change-reason': 'reason',
    };
    if (accountFields[t.id]) {
      accounts[accountFields[t.id]] =
        t.id === 'account-next-role' && t.value === 'none'
          ? null
          : t.id === 'account-next-disabled'
            ? t.value === 'disabled'
            : t.value;
      accounts.preview = null;
      accounts.error = '';
      change();
      return true;
    }
    if (t.id === 'approval-role') {
      approval.role = t.value;
      change();
      return true;
    }
    if (t.id === 'approval-confirm') {
      approval.confirmed = t.checked;
      change();
      return true;
    }
    if (t.id.startsWith('class-filter-')) {
      classroom.filters[t.id.replace('class-filter-', '')] = t.value;
      change();
      return true;
    }
    if (t.id === 'class-change-reason') {
      classroom.reason = t.value;
      classroom.preview = null;
      change();
      return true;
    }
    if (t.id === 'class-delete-reason' && classroom.deleting) {
      classroom.reason = ['created-by-mistake', 'duplicate-class'].includes(t.value) ? t.value : '';
      classroom.preview = null;
      change();
      return true;
    }
    if (t.id === 'class-candidate-role') {
      classroom.candidateRole = t.value;
      classroom.selectedUids = [];
      change();
      return true;
    }
    if (t.id === 'class-membership-mode') {
      classroom.membershipMode = t.value;
      classroom.selectedUids = [];
      change();
      return true;
    }
    if (t.id === 'class-membership-source') {
      classroom.fromClassId = t.value;
      change();
      return true;
    }
    if (t.id === 'class-editor-status' && classroom.editor) {
      classroom.editor.status = t.value;
      return true;
    }
    if (t.dataset.classCandidate) {
      const uid = t.dataset.classCandidate;
      classroom.selectedUids = t.checked
        ? [...new Set([...classroom.selectedUids, uid])]
        : classroom.selectedUids.filter(v => v !== uid);
      change();
      return true;
    }
    return false;
  }
  function handleSubmit(form) {
    if (role === 'teacher' && form.id === 'support-update-form') {
      const result = support.update({
        id: form.dataset.supportId,
        status:
          supportState.nextStatus ||
          visibleAlerts().find(alert => alert.id === form.dataset.supportId)?.status,
        reason: supportState.reason,
        visibleAlerts: visibleAlerts(),
      });
      supportState.error = result.error || '';
      if (result.ok) {
        supportState.reason = '';
        supportState.nextStatus = '';
        notice('모의 확인 이력을 이 탭에 저장했어요.');
      }
      change();
      return true;
    }
    if (role === 'teacher' && form.id === 'feedback-form') {
      const range = getTeacherPeriod({ period: teacher.period, anchor: teacher.anchor });
      const record = teacherRecords().find(
        r => r.id === form.dataset.id && isDateInTeacherPeriod(r.date, range),
      );
      if (!record) return true;
      const input = normalizeFeedbackInput({
        text: String(form.elements.feedback.value),
        sticker: form.elements.sticker?.value || '',
      });
      if (input.error) {
        onNotice(input.error);
        return true;
      }
      // A sent comment is final; the next one is added below it.
      const source = record.submitted ? 'submission' : 'shared';
      record.feedbackThread = [
        ...(Array.isArray(record.feedbackThread)
          ? record.feedbackThread
          : record.feedback
            ? [{ id: 'first', text: record.feedback, sticker: '', at: null, mine: false, source }]
            : []),
        {
          id: crypto.randomUUID(),
          text: input.text,
          sticker: input.sticker,
          at: Date.now(),
          mine: true,
          source,
        },
      ];
      feedbackDrafts.delete(record.id);
      change();
      notice('공유 사본에 가상 피드백을 남겼어요.');
      return true;
    }
    if (role !== 'admin') return false;
    if (form.id === 'admin-directory-search-form') {
      directory.appliedQuery = directory.query.trim();
      directory.page = 1;
      change();
      return true;
    }
    if (form.id === 'approval-form') {
      const target = data.users.find(u => u.uid === approval.selectedUid && u.role === 'pending');
      if (target && approval.confirmed) target.role = approval.role;
      approval.selectedUid = '';
      approval.confirmed = false;
      change();
      notice('가상 가입 승인을 확인했어요.');
      return true;
    }
    if (form.id === 'account-change-preview-form') {
      const target = accounts.selected;
      if (!target) return true;
      const before = account(target),
        after = { ...before };
      if (accounts.changeType === 'role') after.role = accounts.nextRole;
      else after.disabled = accounts.nextDisabled;
      accounts.error = '';
      if (!accounts.reason) accounts.error = '변경 사유를 선택해 주세요.';
      else if (target.classes.length && after.role !== before.role)
        accounts.error = '가상 체험에서도 활성 학급 배정이 있는 역할 변경은 차단해요.';
      else if (after.role === before.role && after.disabled === before.disabled)
        accounts.error = '현재 상태와 같은 변경이에요.';
      accounts.preview = accounts.error ? null : { uid: target.uid, before, after };
      change();
      return true;
    }
    if (form.id === 'class-list-search-form') {
      change();
      return true;
    }
    if (form.id === 'class-delete-form') {
      const c = classroom.classroom;
      classroom.error = '';
      if (!c || !classroom.deleting) return true;
      if (!['created-by-mistake', 'duplicate-class'].includes(classroom.reason))
        classroom.error = '삭제하는 이유를 선택해 주세요.';
      else if (classroom.deleteName.trim().normalize('NFC') !== c.name.trim().normalize('NFC'))
        classroom.error = '입력한 학급 이름이 학급 이름과 달라요. 다시 확인해 주세요.';
      else if (classroom.members.length || !emptyDemoClasses.has(c.id))
        classroom.error =
          '구성원이 배정된 적이 있거나 기록이 남아 있는 학급은 삭제할 수 없어요. 대신 운영 종료를 사용해 주세요.';
      classroom.preview = classroom.error
        ? null
        : { classId: c.id, type: 'delete', before: clone(c), after: null };
      change();
      return true;
    }
    if (form.id === 'class-editor-form') {
      const e = classroom.editor;
      if (!e) return true;
      classroom.error = '';
      if (!classroom.reason) classroom.error = '변경 사유를 선택해 주세요.';
      else if (
        data.classes.some(
          c =>
            (e.kind === 'create' || c.id !== classroom.classroom?.id) &&
            c.year === e.year &&
            c.grade === e.grade &&
            normalize(c.section) === normalize(e.section),
        )
      )
        classroom.error = '같은 학년도·학년·반의 학급이 이미 있어요.';
      else if (!e.name.trim() || !e.section.trim())
        classroom.error = '학급명과 반을 입력해 주세요.';
      const id = e.kind === 'create' ? 'demo-class-' + crypto.randomUUID() : classroom.classroom.id;
      classroom.preview = classroom.error
        ? null
        : {
            classId: id,
            type: e.kind === 'create' ? 'create' : 'update',
            before: e.kind === 'create' ? null : clone(classroom.classroom),
            after: {
              id,
              name: e.name.trim(),
              year: e.year,
              grade: e.grade,
              section: e.section,
              status: e.status || 'active',
              version: (e.version || 0) + 1,
            },
          };
      change();
      return true;
    }
    if (form.id === 'class-candidates-form') {
      searchCandidates();
      change();
      return true;
    }
    if (form.id === 'class-membership-form') {
      const c = classroom.classroom;
      classroom.error = '';
      if (!c || !classroom.reason || !classroom.selectedUids.length)
        classroom.error = '학급, 대상과 변경 사유를 확인해 주세요.';
      else if (c.status !== 'active' && classroom.membershipMode !== 'remove')
        classroom.error = '운영 종료된 학급에는 새로 배정할 수 없어요.';
      else if (
        classroom.selectedUids.some(uid => {
          const u = data.users.find(u => u.uid === uid);
          return (
            !u ||
            (u.disabled && classroom.membershipMode !== 'remove') ||
            u.role !== classroom.candidateRole
          );
        })
      )
        classroom.error = '배정할 계정의 역할과 활성 상태를 확인해 주세요.';
      else if (
        classroom.membershipMode === 'assign' &&
        classroom.selectedUids.some(uid => {
          const u = data.users.find(u => u.uid === uid);
          return u.classes.some(k => k.id === c.id) || (u.role === 'student' && u.classes.length);
        })
      )
        classroom.error =
          '중복 배정은 차단해요. 기존 학급이 있는 학생은 학급 이동을 선택해 주세요.';
      else if (classroom.membershipMode === 'move' && !classroom.fromClassId)
        classroom.error = '이전 학급을 선택해 주세요.';
      else if (
        classroom.membershipMode === 'move' &&
        classroom.selectedUids.some(
          uid =>
            !data.users.find(u => u.uid === uid).classes.some(k => k.id === classroom.fromClassId),
        )
      )
        classroom.error = '선택한 이전 학급의 배정을 확인해 주세요.';
      else if (
        ['remove', 'move'].includes(classroom.membershipMode) &&
        classroom.candidateRole === 'student' &&
        data.sharedCopies.some(
          r => classroom.selectedUids.includes(r.studentId) && (r.shared || r.submitted),
        )
      )
        classroom.error = '체험에서도 기존 공유·제출 동의가 있는 학생은 먼저 동의를 철회해야 해요.';
      classroom.preview = classroom.error
        ? null
        : {
            classId: c.id,
            type: 'membership',
            before: { classroom: clone(c), members: clone(classroom.members) },
            after: {
              classId: c.id,
              role: classroom.candidateRole,
              mode: classroom.membershipMode,
              uids: [...classroom.selectedUids],
              fromClassId: classroom.fromClassId,
            },
          };
      change();
      return true;
    }
    return false;
  }
  function renderHelp() {
    return renderStudentHelpDemo({
      ...help,
      classes: data.classes.filter(
        c =>
          c.status === 'active' &&
          data.users.find(u => u.uid === 'demo-student-a')?.classes.some(k => k.id === c.id),
      ),
    });
  }
  function handleHelpInput(event) {
    if (event.target.id === 'help-message') {
      help.message = event.target.value;
      help.error = '';
      return true;
    }
    return false;
  }
  function handleHelpChange(event) {
    const t = event.target;
    if (t.id === 'help-class') {
      help.classId = t.value;
      return true;
    }
    if (t.id === 'help-consent') {
      help.consent = t.checked;
      return true;
    }
    return false;
  }
  function handleHelpSubmit(form) {
    if (form.id !== 'student-help-form') return false;
    if (help.sent) {
      help.error = '이 탭의 기존 모의 요청을 먼저 철회해 주세요.';
      change();
      return true;
    }
    const students = data.users
      .filter(
        u =>
          u.uid === 'demo-student-a' &&
          u.role === 'student' &&
          !u.disabled &&
          u.classes.some(c => c.id === help.classId),
      )
      .map(u => ({ id: u.uid }));
    const classes = data.classes.filter(
      classroom =>
        classroom.status === 'active' &&
        data.users
          .find(user => user.uid === 'demo-student-a')
          ?.classes.some(membership => membership.id === classroom.id),
    );
    const result = support.submitHelp({ ...help, studentId: 'demo-student-a', classes, students });
    help.error = result.error || '';
    help.sent = result.ok;
    help.requestId = result.id || '';
    if (result.ok) {
      help.message = '';
      help.consent = false;
    }
    change();
    return true;
  }
  function withdrawStudentHelp() {
    if (help.requestId) support.withdrawHelp(help.requestId);
    Object.assign(help, { requestId: '', sent: false, error: '', message: '', consent: false });
    change();
  }
  return {
    renderWorksheetPicker: teacherTools,
    get worksheetContext() {
      return {
        classId: teacher.classId,
        students: teacherStudents(),
        sources: teacherRecords().filter(r => r.shared),
      };
    },
    render,
    syncDialogs,
    handleClick,
    handleInput,
    handleChange,
    handleSubmit,
    renderHelp,
    handleHelpInput,
    handleHelpChange,
    handleHelpSubmit,
    withdrawStudentHelp,
    reset() {
      support.reset();
      Object.assign(help, { message: '', consent: false, requestId: '', sent: false });
    },
    get className() {
      return role === 'teacher'
        ? data.classes.find(c => c.id === teacher.classId)?.name || '담당 학급 없음'
        : data.classes[0].name;
    },
  };
}
