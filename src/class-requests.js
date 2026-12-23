import { apiEndpoint } from './api.js';
import {
  MAX_SUBJECT_CLASSES,
  normalizeName,
  normalizeSubject,
  parseStudentNumber,
  requestProfile,
  studentProfile,
  teacherProfile,
} from './school-roster.js';
import { blankProfileForm, syncProfilePreview } from './views/first-login.js';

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
  CLASS_NOT_FOUND: '고른 학급이 없거나 운영이 끝났어요. 학급을 다시 골라 주세요.',
  BULK_STUDENTS_ONLY: '한꺼번에 승인은 학생 신청만 할 수 있어요.',
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
};
// Approving a self-reported signup may leave the reason empty; this is what the applicant sees.
export const DEFAULT_APPROVAL_REASON = '입력한 학교 정보 확인';
const followUpLabels = {
  roster: '이름·학번 저장',
  classroom: '학급 배정',
  subjects: '수업 학급 등록',
};
const followUpHelp = {
  roster: '교사 업무·동의서 화면에서 이름이 비어 보일 수 있어요.',
  classroom: '학급 메뉴에서 직접 배정해 주세요.',
  subjects: '교사 업무 메뉴에서 수업 학급을 다시 등록해 주세요.',
};
export function followUpMessage(result) {
  if (!result || typeof result !== 'object') return '';
  const entries = Object.entries(result).filter(([key]) => followUpLabels[key]);
  const done = entries.filter(([, value]) => value === 'done').map(([key]) => followUpLabels[key]);
  const failed = entries.filter(([, value]) => value !== 'done').map(([key]) => key);
  return (
    (done.length ? ' ' + done.join('·') + '까지 마쳤어요.' : '') +
    failed.map(key => ' ' + followUpLabels[key] + '은 하지 못했어요. ' + followUpHelp[key]).join('')
  );
}
// The same plan always gives the same text, whatever order the server wrote its keys in.
const canonical = value =>
  Array.isArray(value)
    ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object'
      ? '{' +
        Object.keys(value)
          .sort()
          .map(key => JSON.stringify(key) + ':' + canonical(value[key]))
          .join(',') +
        '}'
      : JSON.stringify(value ?? null);
const slotOf = key => {
  const [grade, section] = String(key).split('-').map(Number);
  return { grade, section };
};
// The first-login form as the request body the server checks (src/school-roster.js).
export function profileRequest(form) {
  if (form.who === 'teacher')
    return {
      kind: 'teacher-role',
      profile: {
        name: form.name,
        homeroom: form.homeroom
          ? { grade: Number(form.homeroomGrade), section: Number(form.homeroomSection) }
          : null,
        subject: form.teaches
          ? { name: form.subjectName, classes: form.subjectClasses.map(slotOf) }
          : null,
      },
    };
  return {
    kind: 'student-role',
    profile: {
      entryYear: Number(form.entryYear),
      studentNumber: String(form.studentNumber).trim(),
      name: form.name,
    },
  };
}
// The first problem in the form, with the field to focus. Null when the server would accept it.
export function profileProblem(form, ms = Date.now()) {
  if (!String(form.name).trim()) return { field: 'name', message: '이름을 적어 주세요.' };
  if (!normalizeName(form.name))
    return { field: 'name', message: '이름은 글자로 20자까지 적을 수 있어요.' };
  if (form.who === 'teacher') {
    if (form.homeroom && !form.homeroomGrade)
      return { field: 'homeroomGrade', message: '담임 학급의 학년을 골라 주세요.' };
    if (form.homeroom && !form.homeroomSection)
      return { field: 'homeroomSection', message: '담임 학급의 반을 골라 주세요.' };
    if (form.teaches && !normalizeSubject(form.subjectName))
      return { field: 'subjectName', message: '가르치는 과목을 20자 안에 적어 주세요.' };
    if (form.teaches && !form.subjectClasses.length)
      return { field: 'subjectClass', message: '수업하는 학급을 하나 이상 골라 주세요.' };
    if (form.subjectClasses.length > MAX_SUBJECT_CLASSES)
      return { field: 'subjectClass', message: '수업 학급은 30개까지 고를 수 있어요.' };
  } else {
    if (!form.entryYear) return { field: 'entryYear', message: '입학년도를 골라 주세요.' };
    if (!parseStudentNumber(form.studentNumber))
      return {
        field: 'studentNumber',
        message: '학번 다섯 자리를 확인해 주세요. 예: 20312는 2학년 3반 12번이에요.',
      };
  }
  const { kind, profile } = profileRequest(form);
  return requestProfile(kind, profile, ms)
    ? null
    : { field: 'name', message: '입력한 내용을 다시 확인해 주세요.' };
}
// The administrator's editable copy of a self-reported request, with the suggested classes.
function choiceFor(row) {
  const { profile, suggestion } = row;
  return {
    classId: suggestion?.status === 'matched' ? suggestion.classId : '',
    subjectClassIds: [...(suggestion?.subjectClassIds || [])],
    name: profile.name || '',
    studentNumber: profile.studentNumber || '',
    entryYear: profile.entryYear ? String(profile.entryYear) : '',
    subjectName: profile.subject?.name || '',
    editing: false,
  };
}
// What the administrator confirms with a preview or an approval. Null when an edit is invalid.
export function approvalExtras(row, choice) {
  if (!row?.profile) return null;
  let profile;
  if (row.kind === 'student-role') {
    profile = {
      entryYear: Number(choice.entryYear),
      studentNumber: String(choice.studentNumber).trim(),
      name: choice.name,
    };
    if (!studentProfile(profile)) return null;
  } else {
    profile = {
      name: choice.name,
      homeroom: row.profile.homeroom || null,
      subject: row.profile.subject
        ? { name: choice.subjectName, classes: row.profile.subject.classes }
        : null,
    };
    if (!teacherProfile(profile)) return null;
  }
  const extras = { profile };
  if (choice.classId) extras.classId = choice.classId;
  if (row.kind === 'teacher-role' && profile.subject && choice.subjectClassIds.length)
    extras.subjectClassIds = [...choice.subjectClassIds];
  return extras;
}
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
  profile: blankProfileForm(),
  profileError: null,
  choices: {},
  selected: [],
  bulk: null,
  bulkReason: '',
});
const textFields = ['reason', 'name', 'studentNumber', 'subjectName', 'bulkReason'];
const editFields = ['edit-name', 'edit-studentNumber', 'edit-subjectName'];
const classFields = ['grade', 'toClassId', 'fromClassId'];
const profileFields = [
  'who',
  'entryYear',
  'homeroom',
  'homeroomGrade',
  'homeroomSection',
  'teaches',
  'subjectGrade',
  'subjectClass',
];
const adminFields = ['select', 'choice-class', 'choice-subject', 'edit-entryYear'];
const BULK_LIMIT = 25;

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
  // Keeps what the user was typing or choosing across a list reload.
  function carry(current, result) {
    const pending = result.requests.filter(row => row.status === 'pending');
    const reasons = Object.fromEntries(
      pending.filter(row => current.reasons[row.id]).map(row => [row.id, current.reasons[row.id]]),
    );
    const choices = Object.fromEntries(
      pending
        .filter(row => row.profile)
        .map(row => [row.id, current.choices[row.id] || choiceFor(row)]),
    );
    const bulkable = new Set(
      pending.filter(row => row.profile && row.kind === 'student-role').map(row => row.id),
    );
    return {
      reasons,
      choices,
      selected: current.selected.filter(id => bulkable.has(id)),
      profile: current.profile,
      bulkReason: current.bulkReason,
    };
  }
  async function reload(current, action) {
    const result = await call(current, { action: current.role === 'admin' ? 'list' : 'mine' });
    if (current !== state) return false;
    if (result?.role !== current.role || !Array.isArray(result.requests))
      throw Error('INVALID_RESULT');
    if (action === 'refresh' && ['student', 'teacher'].includes(current.role)) {
      await onAssigned?.(result.assigned);
      if (current !== state) return false;
    }
    Object.assign(current, initial(current.role), result, carry(current, result), {
      loaded: true,
    });
    return true;
  }
  async function act(action, id, kind, { silent = false } = {}) {
    const current = state,
      admin = current.role === 'admin';
    if (!current.role || current.busy || (!current.loaded && action !== 'refresh')) return;
    if (['edit', 'select-all', 'bulk-preview', 'bulk-approve', 'bulk-cancel'].includes(action))
      return adminTool(current, action, id);
    const preview = current.preview;
    Object.assign(current, { message: '', error: '', preview: null, profileError: null });
    if (action === 'back') return onChange('back', id);
    const body = { action };
    const row = current.requests.find(item => item.id === id);
    if (action === 'submit') {
      body.kind = kind;
      if (kind.endsWith('-role')) {
        // The first-login self-report goes with the signup. It is checked again on the server.
        const form = { ...current.profile, who: kind === 'teacher-role' ? 'teacher' : 'student' };
        const problem = profileProblem(form);
        if (problem) {
          current.profileError = problem;
          return onChange('profile', problem.field);
        }
        body.profile = profileRequest(form).profile;
      } else body.toClassId = current.toClassId;
      if (kind.endsWith('-move'))
        body.fromClassId =
          current.role === 'student' ? current.assigned[0]?.id : current.fromClassId;
    } else if (action !== 'refresh') body.id = id;
    let extras = null;
    if (action === 'preview' && admin && row?.profile) {
      current.choices[id] ||= choiceFor(row);
      extras = approvalExtras(row, current.choices[id]);
      if (!extras) {
        current.choices[id].editing = true;
        current.error = '고친 이름이나 학번을 다시 확인해 주세요.';
        return onChange('choice', id);
      }
      Object.assign(body, extras);
    }
    if (action === 'approve' || action === 'reject') {
      body.reason =
        current.reasons[id]?.trim() ||
        (action === 'approve' && row?.profile ? DEFAULT_APPROVAL_REASON : '');
      if (!body.reason) {
        current.preview = preview;
        current.error = '신청자에게 전달할 처리 사유를 입력해 주세요.';
        return onChange('reason', id);
      }
      if (action === 'approve') {
        if (preview?.request.id !== id) return;
        body.review = preview.review;
        if (preview.extras) Object.assign(body, preview.extras);
      }
    }
    current.busy = true;
    onChange();
    let committed = false,
      notes = '';
    try {
      if (action !== 'refresh') {
        const result = await call(current, body);
        if (current !== state) return;
        if (action === 'preview') {
          current.preview = extras ? { ...result, extras } : result;
          return;
        }
        if (result?.ok !== true) throw Error('UNCONFIRMED');
        committed = true;
        notes = followUpMessage(result.followUps);
        if (admin) onApplied(kind);
      }
      if (!(await reload(current, action))) return;
      current.message = (messages[action] || '') + notes;
    } catch (error) {
      if (current !== state) return;
      if (admin && [401, 403].includes(error.status)) return onDenied();
      if ([401, 403].includes(error.status) || committed || action === 'refresh')
        Object.assign(current, initial(current.role), {
          profile: current.profile,
        });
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
  const bulkRows = current =>
    current.requests.filter(
      row =>
        row.status === 'pending' &&
        row.kind === 'student-role' &&
        row.profile &&
        current.choices[row.id],
    );
  // Administrator tools for self-reported signups: edit, select, preview several, approve several.
  async function adminTool(current, action, id) {
    if (current.role !== 'admin') return;
    current.error = current.message = '';
    if (action === 'edit') {
      const choice = current.choices[id];
      if (!choice) return;
      choice.editing = !choice.editing;
      if (current.preview?.request?.id === id) current.preview = null;
      current.bulk = null;
      return onChange('edit', id);
    }
    if (action === 'select-all') {
      const ids = bulkRows(current)
        .map(row => row.id)
        .slice(0, BULK_LIMIT);
      current.selected = current.selected.length >= ids.length ? [] : ids;
      current.bulk = null;
      return onChange('select-all');
    }
    if (action === 'bulk-cancel') {
      current.bulk = null;
      return onChange('bulk-cancel');
    }
    if (action === 'bulk-preview') return bulkPreview(current);
    return bulkApprove(current);
  }
  async function bulkPreview(current) {
    const rows = bulkRows(current).filter(row => current.selected.includes(row.id));
    if (!rows.length) {
      current.error = '한꺼번에 승인할 학생을 먼저 골라 주세요.';
      return onChange('error');
    }
    if (rows.length > BULK_LIMIT) {
      current.error = '한 번에 ' + BULK_LIMIT + '명까지 승인할 수 있어요.';
      return onChange('error');
    }
    const items = [];
    for (const row of rows) {
      const extras = approvalExtras(row, current.choices[row.id]);
      if (!extras) {
        current.choices[row.id].editing = true;
        current.error = '고친 이름이나 학번을 다시 확인해 주세요.';
        return onChange('choice', row.id);
      }
      items.push({ id: row.id, ...extras });
    }
    Object.assign(current, { preview: null, bulk: null, busy: true });
    onChange();
    try {
      const result = await call(current, { action: 'bulk-preview', items });
      if (current !== state) return;
      if (!Array.isArray(result?.items)) throw Error('INVALID_RESULT');
      const sent = new Map(items.map(({ id, ...extras }) => [id, extras]));
      current.bulk = {
        items: result.items
          .filter(item => sent.has(item?.id))
          .map(item => ({
            id: item.id,
            review: typeof item.review === 'string' ? item.review : '',
            plan: item.plan || null,
            code: typeof item.code === 'string' ? item.code : '',
            extras: sent.get(item.id),
          })),
        running: false,
        done: 0,
        total: 0,
      };
    } catch (error) {
      if (current !== state) return;
      if ([401, 403].includes(error.status)) return onDenied();
      current.error =
        errors[error.code] || '미리보기를 만들지 못했어요. 신청 목록을 새로고침해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'bulk-preview');
      }
    }
  }
  // A fresh review for one student, taken right before approving them. Approving a student assigns
  // them to the class, which moves the class version that every review binds; so the review from the
  // preview the administrator accepted is stale for the next student of the same class. The server
  // recomputes the plan and its review; it is used only when what the administrator saw (student,
  // name and number, class) is unchanged.
  async function freshReview(current, item) {
    const result = await call(current, {
      action: 'bulk-preview',
      items: [{ id: item.id, ...item.extras }],
    });
    if (current !== state) return null;
    const fresh = Array.isArray(result?.items)
      ? result.items.find(row => row?.id === item.id)
      : null;
    if (!fresh) throw Error('INVALID_RESULT');
    if (typeof fresh.code === 'string' && fresh.code) return { code: fresh.code };
    if (typeof fresh.review !== 'string' || !fresh.review) throw Error('INVALID_RESULT');
    if (canonical(fresh.plan || null) !== canonical(item.plan || null)) return { changed: true };
    return { review: fresh.review };
  }
  // One approval at a time, each with its own reviewed preview. A business refusal (for example a
  // request cancelled meanwhile) skips that student; a plan that changed since the preview or an
  // unknown result stops the rest.
  async function bulkApprove(current) {
    const bulk = current.bulk;
    const ready = bulk?.items.filter(item => item.review && !item.code) || [];
    if (!ready.length) return;
    const reason = current.bulkReason.trim() || DEFAULT_APPROVAL_REASON;
    if (reason.length > 160) {
      current.error = '처리 사유는 160자까지 적을 수 있어요.';
      return onChange('error');
    }
    Object.assign(bulk, { running: true, done: 0, total: ready.length });
    current.busy = true;
    onChange();
    let approved = 0,
      partial = 0,
      stopped = false,
      changed = false,
      denied = false;
    const failed = [];
    try {
      for (const item of ready) {
        try {
          const fresh = await freshReview(current, item);
          if (current !== state) return;
          if (fresh.changed) {
            failed.push(item.id);
            changed = true;
            break;
          }
          if (fresh.code) throw Object.assign(Error('REFUSED'), { code: fresh.code, status: 409 });
          const result = await call(current, {
            action: 'approve',
            id: item.id,
            review: fresh.review,
            reason,
            ...item.extras,
          });
          if (current !== state) return;
          if (result?.ok !== true) throw Error('UNCONFIRMED');
          approved++;
          if (followUpMessage(result.followUps).includes('하지 못했어요')) partial++;
        } catch (error) {
          if (current !== state) return;
          if ([401, 403].includes(error.status)) {
            denied = true;
            break;
          }
          failed.push(item.id);
          if (!error.status || error.status >= 500) {
            stopped = true;
            break;
          }
        }
        bulk.done++;
        onChange();
      }
      if (denied) return onDenied();
      if (approved) onApplied('student-role');
      if (!(await reload(current, 'bulk'))) return;
      current.message =
        approved +
        '명을 승인했어요.' +
        (partial ? ' ' + partial + '명은 학급 배정 같은 후속 처리를 확인해 주세요.' : '') +
        (failed.length
          ? ' ' + failed.length + '명은 승인하지 못했어요. 목록에서 다시 확인해 주세요.'
          : '') +
        (changed
          ? ' 미리보기 뒤에 학생 정보나 배정할 학급이 바뀐 신청이 있어 남은 신청은 처리하지 않았어요. 다시 미리보기를 해 주세요.'
          : '') +
        (stopped ? ' 결과를 확인하지 못해 남은 신청은 처리하지 않았어요.' : '');
    } catch (error) {
      if (current !== state) return;
      Object.assign(current, initial(current.role));
      current.error = approved
        ? '승인은 진행됐지만 목록을 불러오지 못했어요. 신청 상태를 새로고침해 주세요.'
        : errors[error.code] || '승인 결과를 확인할 수 없어요. 신청 상태를 새로고침해 주세요.';
    } finally {
      if (current === state) {
        current.busy = false;
        onChange(current.error ? 'error' : 'bulk-approve');
      }
    }
  }
  function input(event) {
    const target = event.target;
    const { requestField: field, id } = target.dataset || {};
    if (!field) return false;
    if (!textFields.includes(field) && !editFields.includes(field)) return false;
    if (state.busy) return true;
    const composing = String(event.isComposing === true);
    if (field === 'reason' || field === 'bulkReason') {
      if (state.role !== 'admin') return true;
      if (field === 'reason') state.reasons[id] = target.value;
      else state.bulkReason = target.value;
    } else if (editFields.includes(field)) {
      const choice = state.role === 'admin' ? state.choices[id] : null;
      if (!choice) return true;
      choice[field.slice(5)] = target.value;
    } else {
      if (state.role !== 'pending') return true;
      state.profile[field] = target.value;
      if (field === 'studentNumber') syncProfilePreview(target.closest?.('#class-requests'), state);
    }
    target.dataset.composing = composing;
    // A redraw held back while a Korean syllable was being composed runs now.
    if (event.type === 'compositionend' && target.dataset.renderDeferred === 'true') {
      delete target.dataset.renderDeferred;
      onChange();
    }
    return true;
  }
  const slotKey = /^[1-3]-([1-9]|1[0-5])$/;
  function change(event) {
    const target = event.target;
    const { requestField: field, id } = target.dataset || {};
    if (![...classFields, ...profileFields, ...adminFields].includes(field)) return false;
    if (state.busy) return true;
    if (classFields.includes(field)) {
      state[field] = target.value;
      if (field === 'grade') state.toClassId = '';
    } else if (profileFields.includes(field)) {
      if (state.role !== 'pending') return true;
      const form = state.profile;
      if (field === 'homeroom' || field === 'teaches') form[field] = target.checked;
      else if (field === 'subjectClass') {
        if (!slotKey.test(target.value)) return true;
        const chosen = new Set(form.subjectClasses);
        if (target.checked) chosen.add(target.value);
        else chosen.delete(target.value);
        form.subjectClasses = [...chosen].sort((a, b) => {
          const [ga, sa] = a.split('-').map(Number),
            [gb, sb] = b.split('-').map(Number);
          return ga - gb || sa - sb;
        });
      } else form[field] = target.value;
      state.profileError = null;
    } else {
      if (state.role !== 'admin') return true;
      if (field === 'select') {
        state.selected = target.checked
          ? [...new Set([...state.selected, id])]
          : state.selected.filter(item => item !== id);
      } else {
        const choice = state.choices[id];
        if (!choice) return true;
        if (field === 'choice-class') choice.classId = target.value;
        else if (field === 'edit-entryYear') choice.entryYear = target.value;
        else {
          choice.subjectClassIds = target.checked
            ? [...new Set([...choice.subjectClassIds, target.value])]
            : choice.subjectClassIds.filter(item => item !== target.value);
        }
        if (state.preview?.request?.id === id) state.preview = null;
      }
      state.bulk = null;
    }
    state.error = state.message = '';
    onChange();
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
  // Buttons with an id keep their focus through the redraw (renderPreservingFocus).
  if (action === 'select-all') return;
  const special = {
    reason: () => card?.querySelector('[data-request-field="reason"]'),
    edit: () =>
      card?.querySelector('[data-request-field^="edit-"]') ||
      card?.querySelector('[data-request-action="edit"]'),
    choice: () => card?.querySelector('[data-request-field^="edit-"]'),
    profile: () =>
      panel.querySelector(
        id === 'subjectClass' ? '.first-login-section-grid input' : '#first-login-' + id,
      ),
    'bulk-preview': () => panel.querySelector('#class-request-bulk'),
    'bulk-cancel': () => panel.querySelector('#class-request-bulk-start'),
  }[action]?.();
  const target =
    special ||
    (action === 'back'
      ? card?.querySelector('[data-request-action="preview"]') || card?.querySelector('button')
      : panel.querySelector('#class-request-error,#class-request-message,#class-request-preview') ||
        panel.querySelector(
          '[data-request-field]:not(:disabled),[data-request-action="submit"],[data-request-action="cancel"]',
        ) ||
        panel.querySelector('[data-request-action="refresh"]'));
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: action === 'preview' ? 'start' : 'center', behavior: 'instant' });
}
