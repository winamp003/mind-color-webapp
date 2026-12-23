// Administrator pages for teacher duties, the paper consent registry and the 관리 이력
// (추가 기능 5, D1–D4; docs/ROLES_AND_FIRST_LOGIN_20261220.md). The browser only asks; the
// staff-admin server checks a fresh administrator token and makes every change with the Admin SDK.
// Duty changes follow the class-management pattern: preview → review hash → confirm → apply with a
// request ID, so a repeated click cannot apply twice.
import { apiEndpoint } from './api.js';
import { PAPER_KEYS, kstDateKey, normalizeSubject } from './school-roster.js';

export const PENDING_GROUP = 'pending-students';
const errors = {
  AUTH_REQUIRED: '관리자 권한을 다시 확인해 주세요.',
  ADMIN_REQUIRED: '관리자 권한을 다시 확인해 주세요.',
  NOT_ALLOWED: '지금 계정으로는 이 작업을 할 수 없어요.',
  SELF_CHANGE_FORBIDDEN: '내 계정의 업무는 다른 관리자가 바꿔야 해요.',
  NO_CHANGE: '지금과 같은 내용이에요. 바꿀 내용을 골라 주세요.',
  CLASS_NOT_FOUND: '고른 학급이 없거나 운영이 끝났어요. 다시 골라 주세요.',
  INVALID_PERIOD: '기간을 확인해 주세요. 끝나는 날은 오늘 이후, 기간은 1년 안이어야 해요.',
  TEMP_ADMIN_LIMIT: '임시 관리자 수가 학교에서 정한 최대 인원에 이르렀어요.',
  HOMEROOM_MULTIPLE: '담임 학급이 둘 이상이에요. 학급 메뉴에서 먼저 정리해 주세요.',
  MEMBERSHIP_MISMATCH: '학급 소속 정보가 일치하지 않아요. 학급 메뉴에서 확인해 주세요.',
  INVALID_MEMBER: '교사 계정이 아니거나 사용 중지된 계정이에요.',
  STALE_REQUEST: '미리보기 뒤 정보가 바뀌었어요. 다시 미리보기 해 주세요.',
  REQUEST_CONFLICT: '같은 요청 번호가 이미 다른 작업에 쓰였어요. 새로고침해 주세요.',
  ACCOUNT_CHANGE_BUSY: '다른 관리 작업이 진행 중이에요. 잠시 뒤 다시 해 주세요.',
  VERIFY_REQUIRED: '처리 결과 확인이 필요해요. 관리 이력을 먼저 확인해 주세요.',
  SUBJECT_LIMIT: '과목은 5개까지 등록할 수 있어요.',
  SEARCH_TOO_BROAD: '교사가 너무 많아 한 번에 보여 줄 수 없어요.',
  STAFF_DUTIES_UNAVAILABLE: '교사 업무 기능이 서버에서 아직 켜져 있지 않아요.',
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
};
const fallback = '서버 응답을 확인하지 못했어요. 다시 시도하기 전에 목록을 새로고침해 주세요.';
const day = 86400000;
export const blankItems = () => Object.fromEntries(PAPER_KEYS.map(key => [key, false]));
const sameItems = (a, b) => PAPER_KEYS.every(key => Boolean(a?.[key]) === Boolean(b?.[key]));
const uuid = () => globalThis.crypto.randomUUID();
const initial = () => ({
  teachers: {
    loaded: false,
    busy: false,
    error: '',
    query: '',
    rows: [],
    classes: [],
    tempAdminMax: 6,
    tempAdminCount: 0,
  },
  editor: null,
  message: '',
  classes: null,
  consents: {
    classId: '',
    loaded: false,
    busy: false,
    error: '',
    message: '',
    classroom: null,
    schoolYear: null,
    rows: [],
    drafts: {},
    touched: [],
    receivedOn: '',
  },
  history: { type: 'all', loaded: false, busy: false, error: '', rows: [] },
});
// The editor's starting draft for one duty of one teacher.
export function dutyDraft(kind, teacher, ms = Date.now()) {
  if (kind === 'homeroom') return { classId: teacher.homeroom?.[0] || '' };
  if (kind === 'subjects')
    return {
      subjects: teacher.subjects?.length
        ? teacher.subjects.map(item => ({ subject: item.subject, classIds: [...item.classIds] }))
        : [{ subject: '', classIds: [] }],
    };
  if (kind === 'counselor') return { value: !teacher.counselor };
  return {
    startsOn: teacher.tempAdmin?.startsOn || kstDateKey(ms),
    endsOn: teacher.tempAdmin?.endsOn || kstDateKey(ms + 13 * day),
    remove: false,
  };
}
// The change the server checks. Null when the draft is not ready yet (with a message).
export function draftChange(kind, draft) {
  if (kind === 'homeroom') return { change: { kind, classId: draft.classId || null } };
  if (kind === 'counselor') return { change: { kind, value: draft.value } };
  if (kind === 'temp-admin')
    return draft.remove
      ? { change: { kind, period: null } }
      : draft.startsOn && draft.endsOn
        ? { change: { kind, period: { startsOn: draft.startsOn, endsOn: draft.endsOn } } }
        : { problem: '시작하는 날과 끝나는 날을 골라 주세요.' };
  const subjects = draft.subjects.filter(item => item.subject.trim() || item.classIds.length);
  for (const item of subjects) {
    if (!normalizeSubject(item.subject)) return { problem: '과목 이름을 20자 안에 적어 주세요.' };
    if (!item.classIds.length) return { problem: item.subject + ' 수업 학급을 골라 주세요.' };
  }
  const names = subjects.map(item => normalizeSubject(item.subject));
  if (new Set(names).size !== names.length) return { problem: '같은 과목이 두 번 있어요.' };
  return {
    change: {
      kind,
      subjects: subjects.map(item => ({
        subject: normalizeSubject(item.subject),
        classIds: [...item.classIds],
      })),
    },
  };
}

// Puts the result of the last step in sight, next to where it was asked for. A result drawn out of
// view looks as if nothing happened (the class assignment lesson of 2026-12-12).
const resultTargets = {
  'edit': '#staff-editor select, #staff-editor input, #staff-editor button',
  'editor-error': '#staff-editor-error',
  'preview': '#staff-apply',
  'applied': '#staff-message',
  'consent-error': '#paper-consent-error',
  'consent-saved': '#paper-consent-message',
};
export function focusStaffResult(hint) {
  const selector = resultTargets[hint];
  const target = selector && globalThis.document?.querySelector(selector);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

export function createStaffAdminController({ getToken, onChange, onDenied, send = fetch }) {
  let state = initial();
  async function call(current, body) {
    const token = await getToken();
    if (current !== state) return null;
    const response = await send(apiEndpoint('staff-admin'), {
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
  // Runs one request for a part of the page; a denial hands over to the access-denied screen.
  async function run(target, body, apply) {
    const current = state;
    target.busy = true;
    target.error = '';
    onChange();
    try {
      const result = await call(current, body);
      if (!result || current !== state) return;
      apply(result);
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status) && error.code !== 'SELF_CHANGE_FORBIDDEN')
        return onDenied();
      target.error = errors[error.code] || fallback;
    } finally {
      if (current === state) {
        target.busy = false;
        onChange();
      }
    }
  }
  const loadTeachers = () =>
    run(state.teachers, { action: 'teachers' }, result => {
      Object.assign(state.teachers, {
        loaded: true,
        rows: Array.isArray(result.teachers) ? result.teachers : [],
        classes: Array.isArray(result.classes) ? result.classes : [],
        tempAdminMax: result.tempAdminMax,
        tempAdminCount: result.tempAdminCount,
      });
      state.classes = state.teachers.classes;
    });
  const loadClasses = () =>
    run(state.consents, { action: 'classes' }, result => {
      state.classes = Array.isArray(result.classes) ? result.classes : [];
    });
  const loadConsents = () => {
    const target = state.consents;
    if (!target.classId) return;
    return run(target, { action: 'consent-list', classId: target.classId }, result => {
      const rows = Array.isArray(result.rows) ? result.rows : [];
      Object.assign(target, {
        loaded: true,
        classroom: result.classroom || null,
        schoolYear: result.schoolYear,
        rows,
        drafts: Object.fromEntries(
          rows.map(row => [
            row.uid,
            row.consent?.current ? { ...blankItems(), ...row.consent.items } : blankItems(),
          ]),
        ),
      });
    });
  };
  const loadHistory = () =>
    run(state.history, { action: 'history', type: state.history.type }, result => {
      state.history.rows = Array.isArray(result.rows) ? result.rows : [];
      state.history.loaded = true;
    });
  // Called while drawing an administrator page: starts what is missing, never repeats a failure.
  function ensure(page) {
    if (page === 'staff' && !state.teachers.loaded && !state.teachers.busy && !state.teachers.error)
      void loadTeachers();
    if (
      page === 'consents' &&
      state.classes === null &&
      !state.consents.busy &&
      !state.consents.error
    )
      void loadClasses();
    if (page === 'history' && !state.history.loaded && !state.history.busy && !state.history.error)
      void loadHistory();
  }
  const teacherOf = uid => state.teachers.rows.find(row => row.uid === uid);
  function edit(uid, kind) {
    const teacher = teacherOf(uid);
    if (!teacher || !['homeroom', 'subjects', 'counselor', 'temp-admin'].includes(kind)) return;
    state.message = '';
    state.editor = {
      uid,
      kind,
      draft: dutyDraft(kind, teacher),
      preview: null,
      requestId: '',
      busy: false,
      error: '',
    };
    onChange('edit');
  }
  async function preview() {
    const editor = state.editor;
    if (!editor || editor.busy) return;
    const { change, problem } = draftChange(editor.kind, editor.draft);
    if (problem) {
      editor.error = problem;
      return onChange('editor-error');
    }
    editor.preview = null;
    await run(editor, { action: 'duty-preview', uid: editor.uid, change }, result => {
      editor.preview = { ...result, change };
      // A fresh request ID per reviewed change; a repeated confirm replays, never applies twice.
      editor.requestId = uuid();
    });
    if (editor === state.editor) onChange(editor.preview ? 'preview' : 'editor-error');
  }
  async function apply() {
    const editor = state.editor;
    if (!editor?.preview || editor.busy) return;
    const { change, review } = editor.preview;
    let done = false;
    await run(
      editor,
      { action: 'duty-apply', uid: editor.uid, change, review, requestId: editor.requestId },
      result => {
        done = result.ok === true;
      },
    );
    if (!done || editor !== state.editor) return onChange('editor-error');
    state.editor = null;
    state.message = '업무를 바꿨어요. 관리 이력에 기록했어요.';
    state.teachers.loaded = false;
    state.history.loaded = false;
    await loadTeachers();
    onChange('applied');
  }
  async function saveConsents() {
    const target = state.consents;
    if (target.busy) return;
    const receivedOn = target.receivedOn || kstDateKey();
    // A form marked for the first time this year is saved even when every item is "no".
    const entries = target.rows
      .filter(
        row =>
          target.touched.includes(row.uid) &&
          (!row.consent?.current || !sameItems(row.consent.items, target.drafts[row.uid])),
      )
      .map(row => ({
        uid: row.uid,
        receivedOn,
        items: { ...blankItems(), ...target.drafts[row.uid] },
      }));
    if (!entries.length) {
      target.error = '바뀐 동의서가 없어요. 받은 항목에 표시한 뒤 저장해 주세요.';
      return onChange('consent-error');
    }
    let saved = 0;
    for (let index = 0; index < entries.length; index += 40) {
      const part = entries.slice(index, index + 40);
      let ok = false;
      await run(target, { action: 'consent-save', entries: part }, result => {
        ok = result.ok === true;
        saved += Number(result.saved) || 0;
      });
      if (!ok) break;
    }
    if (target.error) return onChange('consent-error');
    target.message = saved + '명의 동의서를 저장했어요.';
    target.touched = [];
    state.history.loaded = false;
    await loadConsents();
    target.message = saved + '명의 동의서를 저장했어요.';
    onChange('consent-saved');
  }
  function click(button) {
    const { staffAction: action, uid, kind, index, item } = button.dataset;
    if (action === 'teachers-load') {
      state.teachers.error = '';
      state.teachers.loaded = false;
      return loadTeachers();
    }
    if (action === 'edit') return edit(uid, kind);
    if (action === 'edit-cancel') {
      state.editor = null;
      return onChange('edit-cancel', uid);
    }
    if (action === 'preview') return preview();
    if (action === 'apply') return apply();
    const editor = state.editor;
    if (action === 'subject-add' && editor?.kind === 'subjects' && !editor.busy) {
      if (editor.draft.subjects.length < 5)
        editor.draft.subjects.push({ subject: '', classIds: [] });
      editor.preview = null;
      return onChange('subject-add');
    }
    if (action === 'subject-remove' && editor?.kind === 'subjects' && !editor.busy) {
      editor.draft.subjects.splice(Number(index), 1);
      if (!editor.draft.subjects.length) editor.draft.subjects.push({ subject: '', classIds: [] });
      editor.preview = null;
      return onChange('subject-remove');
    }
    if (action === 'temp-remove' && editor?.kind === 'temp-admin' && !editor.busy) {
      editor.draft.remove = !editor.draft.remove;
      editor.preview = null;
      return onChange();
    }
    const consents = state.consents;
    if (action === 'consent-load') {
      consents.error = '';
      return loadConsents();
    }
    if (action === 'consent-save') return saveConsents();
    if (action === 'consent-column' && PAPER_KEYS.includes(item) && !consents.busy) {
      const all = consents.rows.every(row => consents.drafts[row.uid]?.[item]);
      for (const row of consents.rows) {
        consents.drafts[row.uid] = { ...blankItems(), ...consents.drafts[row.uid], [item]: !all };
        touch(row.uid);
      }
      consents.message = '';
      return onChange();
    }
    if (action === 'consent-row' && !consents.busy && consents.drafts[uid]) {
      const all = PAPER_KEYS.every(key => consents.drafts[uid][key]);
      consents.drafts[uid] = Object.fromEntries(PAPER_KEYS.map(key => [key, !all]));
      touch(uid);
      consents.message = '';
      return onChange();
    }
    if (action === 'history-load') {
      state.history.error = '';
      return loadHistory();
    }
  }
  function touch(uid) {
    const consents = state.consents;
    consents.touched = [...new Set([...(consents.touched || []), uid])];
  }
  function input(event) {
    const target = event.target;
    const field = target.dataset?.staffField;
    if (!['query', 'subject-name'].includes(field)) return false;
    target.dataset.composing = String(event.isComposing === true);
    if (field === 'query') {
      if (!event.isComposing) delete target.dataset.renderDeferred;
      state.teachers.query = target.value;
      if (!event.isComposing) onChange('query');
      return true;
    }
    const editor = state.editor;
    const row = editor?.kind === 'subjects' && editor.draft.subjects[Number(target.dataset.index)];
    if (!row || editor.busy) return true;
    row.subject = target.value;
    const deferred = target.dataset.renderDeferred === 'true' && !event.isComposing;
    if (deferred) delete target.dataset.renderDeferred;
    if (editor.preview || deferred) {
      editor.preview = null;
      if (!event.isComposing) onChange();
    }
    return true;
  }
  const editorFields = ['homeroom-class', 'subject-class', 'counselor', 'temp-start', 'temp-end'];
  function change(target) {
    const { staffField: field, index, uid, item } = target.dataset;
    const editor = state.editor;
    const consents = state.consents;
    if (field === 'homeroom-class' && editor?.kind === 'homeroom' && !editor.busy)
      editor.draft.classId = target.value;
    else if (field === 'subject-class' && editor?.kind === 'subjects' && !editor.busy) {
      const row = editor.draft.subjects[Number(index)];
      if (!row) return true;
      row.classIds = target.checked
        ? [...new Set([...row.classIds, target.value])]
        : row.classIds.filter(id => id !== target.value);
    } else if (field === 'counselor' && editor?.kind === 'counselor' && !editor.busy)
      editor.draft.value = target.value === 'on';
    else if (
      ['temp-start', 'temp-end'].includes(field) &&
      editor?.kind === 'temp-admin' &&
      !editor.busy
    )
      editor.draft[field === 'temp-start' ? 'startsOn' : 'endsOn'] = target.value;
    else if (field === 'consent-class' && !consents.busy) {
      Object.assign(state.consents, initial().consents, {
        classId: target.value,
        receivedOn: consents.receivedOn,
      });
      if (target.value) void loadConsents();
    } else if (field === 'consent-date' && !consents.busy) consents.receivedOn = target.value;
    else if (
      field === 'consent-item' &&
      !consents.busy &&
      consents.drafts[uid] &&
      PAPER_KEYS.includes(item)
    ) {
      consents.drafts[uid] = { ...consents.drafts[uid], [item]: target.checked };
      touch(uid);
      consents.message = '';
    } else if (field === 'history-type' && !state.history.busy) {
      state.history.type = target.value;
      state.history.loaded = false;
      void loadHistory();
    } else return false;
    if (editor && editorFields.includes(field)) editor.preview = null;
    onChange();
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
