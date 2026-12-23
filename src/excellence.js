// 우수작 선정 (추가 기능 3, docs/EXCELLENCE_SELECTION_20261220.md): the temporary administrator's
// one-page screen — 1 순위 보기 → 2 기록 보기 → 3 AI 추천 → 4 선정 — and the administrator's
// read-only result. Numbers, AI recommendations and selections come from the excellence server;
// a student's records, 마음 돌아보기 and homeroom comments open through the staff-access server
// (temp-admin-student). Every server answer is checked again on the server for the period; this
// controller keeps answers in tab memory only and drops late answers.
// Each request covers one class (numbers) or a few students of one class (AI), so no request runs
// into the function time limit; this controller drives them with a progress line, stops at the
// first error and offers to continue from there.
import { apiEndpoint } from './api.js';
import { currentMonth, shiftMonth } from './staff-access.js';
import {
  AI_CLASS_CHOICES,
  AI_LIMITS,
  AI_STUDENT_CHOICES,
  CLASS_SORTS,
  OVERVIEW_CONCURRENCY,
  TOP_CHOICES,
  aiPlan,
  mapLimit,
  mergeClassParts,
  normalizeCriteria,
  normalizeNote,
  recommendFrom,
  selectionId,
} from './excellence-rules.js';

export const EXCELLENCE_PAGE = 'excellence';
export const EXCELLENCE_STEPS = Object.freeze(['rank', 'records', 'ai', 'select']);
// The menu appears only while the temporary administrator duty is running.
export const excellenceNav = duties =>
  duties?.tempAdmin?.active ? [[EXCELLENCE_PAGE, 'sun', '우수작 선정']] : [];

const errors = {
  AUTH_REQUIRED: '권한을 다시 확인해 주세요. 다시 로그인하면 해결될 수 있어요.',
  NOT_ALLOWED: '지금 계정으로는 이 화면을 볼 수 없어요.',
  NOT_TEMP_ADMIN: '임시 관리자로 지정되어 있지 않아요.',
  PERIOD_CLOSED: '임시 관리자 기간이 아니에요.',
  CLASS_NOT_FOUND: '학급을 찾을 수 없어요. 운영이 끝났을 수 있어요.',
  STUDENT_NOT_FOUND: '이 학급에서 학생을 찾을 수 없어요. 학급이 바뀌었을 수 있어요.',
  CONSENT_REQUIRED: '이 학생의 기록은 열 수 없어요.',
  STAFF_DUTIES_UNAVAILABLE: '교사 업무 기능이 아직 켜져 있지 않아요.',
  EXCELLENCE_AI_UNAVAILABLE:
    'AI 추천이 아직 켜져 있지 않아요. 숫자 순위와 기록을 보고 골라 주세요.',
  EXCELLENCE_AI_DAILY_LIMIT:
    '오늘 학교 전체에서 쓸 수 있는 AI 추천 횟수를 다 썼어요. 내일 다시 해 주세요.',
  AI_UNAVAILABLE: 'AI가 지금 답하지 못했어요. 잠시 뒤 다시 눌러 주세요.',
  CRITERIA_REQUIRED: '기준을 하나 이상 적어 주세요.',
  CRITERION_TOO_SHORT: '기준은 두 글자 이상으로 적어 주세요.',
  CRITERION_NOT_ALLOWED:
    '감정의 좋고 나쁨이나 위험은 기준으로 쓸 수 없어요. 글의 내용이나 표현 방식으로 적어 주세요.',
  SELECTION_LIMIT: '더 고를 수 없어요. 한 학급의 우수 작성자는 5명, 우수 학급은 10개까지예요.',
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
};
const fallback = '정보를 불러오지 못했어요. 잠시 뒤 다시 해 주세요.';
export const excellenceMessage = error => errors[error?.code] || fallback;

// Puts a result in sight, next to the button that asked for it (focusStaffResult pattern).
const resultTargets = {
  'viewer': '#excellence-viewer',
  'ai-result': '#excellence-ai-result',
  'ai-error': '#excellence-ai-error',
  'picks': '#excellence-picks-message',
  'picks-error': '#excellence-picks-error',
};
export function focusExcellenceResult(hint) {
  const selector =
    resultTargets[hint] || (/^criterion-\d+$/.test(hint || '') && '#excellence-' + hint);
  const target = selector && globalThis.document?.querySelector(selector);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

const viewer = () => ({
  classId: '',
  uid: '',
  month: '',
  detail: null,
  loading: false,
  error: '',
  pickClass: '',
  pickUid: '',
});
const initial = () => ({
  step: 'rank',
  loaded: false,
  loading: false,
  error: '',
  overview: null,
  // Class-by-class numbers: the class list, the answers so far and the progress line.
  index: null,
  parts: {},
  progress: { done: 0, total: 0 },
  rankKind: 'activity',
  classSort: 'total',
  top: 20,
  viewer: viewer(),
  ai: {
    criteria: ['', '', ''],
    students: 5,
    classes: 3,
    grade: 0,
    loading: false,
    error: '',
    result: null,
    // The run in progress or stopped by an error (continued with 이어서 하기).
    run: null,
  },
  picks: {
    items: null,
    semester: null,
    loading: false,
    error: '',
    busy: '',
    message: '',
    notes: {},
  },
  admin: { items: null, semester: null, loading: false, error: '' },
});

function defaultPrint() {
  const body = globalThis.document?.body;
  if (!body || typeof globalThis.print !== 'function') return;
  body.dataset.print = 'excellence';
  globalThis.addEventListener?.('afterprint', () => delete body.dataset.print, { once: true });
  globalThis.print();
}

export function createExcellenceController({
  getToken,
  onChange,
  send = fetch,
  now = Date.now,
  print = defaultPrint,
}) {
  let state = initial();
  // A loop of requests reuses one fresh token instead of refreshing it for every request.
  async function call(current, action, body, token = null) {
    token ??= await getToken();
    if (current !== state) return null;
    const response = await send(apiEndpoint(action), {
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
  // One request at a time per part of the page; a late answer for an old state is dropped.
  async function run(target, action, body, apply, hints = {}) {
    const current = state;
    target.loading = true;
    target.error = '';
    onChange();
    let hint = '';
    try {
      const result = await call(current, action, body);
      if (!result || current !== state) return;
      apply(result);
      hint = hints.done || '';
    } catch (error) {
      if (current !== state) return;
      target.error = excellenceMessage(error);
      hint = hints.failed || '';
    } finally {
      if (current === state) {
        target.loading = false;
        hints.settle?.();
        onChange(hint);
      }
    }
  }
  const loadPicks = () =>
    run(state.picks, 'excellence', { action: 'selections' }, result => {
      state.picks.items = result.items || [];
      state.picks.semester = result.semester || null;
    });
  const syncProgress = () => {
    const classes = state.index?.classes || [];
    state.progress = {
      done: classes.filter(room => state.parts[room.id]).length,
      total: classes.length,
    };
  };
  // The class list first, then every class not read yet, a few at once. The first error stops new
  // requests; the classes already read are kept for 이어서 계산하기.
  async function loadOverview() {
    if (state.loading) return;
    const current = state;
    let stopped = false;
    state.loading = true;
    state.error = '';
    onChange();
    try {
      const token = await getToken();
      if (current !== state) return;
      if (!state.index) {
        const index = await call(current, 'excellence', { action: 'overview' }, token);
        if (!index || current !== state) return;
        state.index = index;
        state.parts = {};
      }
      syncProgress();
      onChange();
      const todo = state.index.classes.filter(room => !state.parts[room.id]);
      await mapLimit(
        todo,
        OVERVIEW_CONCURRENCY,
        async room => {
          try {
            const part = await call(
              current,
              'excellence',
              { action: 'overview-class', classId: room.id },
              token,
            );
            if (!part || current !== state) return;
            state.parts[room.id] = part;
          } catch (error) {
            if (current !== state) return;
            if (error.code !== 'CLASS_NOT_FOUND') {
              stopped = true;
              throw error;
            }
            // The class ended meanwhile: it is left out, as a fresh start would do.
            state.index.classes = state.index.classes.filter(item => item.id !== room.id);
          }
          syncProgress();
          onChange();
        },
        () => stopped || current !== state,
      );
      if (current !== state) return;
      const classes = state.index.classes;
      if (classes.some(room => !state.parts[room.id])) return;
      state.overview = {
        ...state.index,
        ...mergeClassParts(
          classes,
          classes.map(room => state.parts[room.id]),
        ),
      };
      state.loaded = true;
    } catch (error) {
      if (current !== state) return;
      state.error = excellenceMessage(error);
    } finally {
      if (current === state) {
        state.loading = false;
        onChange();
      }
    }
  }
  function ensure() {
    if (!state.loaded && !state.loading && !state.error) void loadOverview();
    if (!state.picks.items && !state.picks.loading && !state.picks.error) void loadPicks();
  }
  // The administrator's read-only list.
  function ensureAdmin() {
    const target = state.admin;
    if (target.items || target.loading || target.error) return;
    void run(target, 'excellence', { action: 'selections' }, result => {
      target.items = result.items || [];
      target.semester = result.semester || null;
    });
  }
  const firstMonth = () => (state.overview?.semester?.from || '').slice(0, 7);
  function openStudent(classId, uid, month = currentMonth(now())) {
    const target = state.viewer;
    if (!classId || !uid || target.loading) return;
    Object.assign(target, { classId, uid, month, detail: null, pickClass: classId, pickUid: uid });
    state.step = 'records';
    void run(
      target,
      'staff-access',
      { action: 'temp-admin-student', classId, uid, month },
      result => {
        target.detail = result;
      },
      { done: 'viewer', failed: 'viewer' },
    );
  }
  function pick({ kind, classId, uid, selected, note, from }) {
    const target = state.picks;
    if (target.busy || target.loading) return;
    const id = selectionId(kind, classId, uid);
    target.busy = id;
    target.message = '';
    const body = { action: 'select', kind, classId, selected, note: note ?? '' };
    if (kind === 'student') body.uid = uid;
    void run(
      target,
      'excellence',
      body,
      result => {
        target.items = result.items || [];
        target.semester = result.semester || target.semester;
        delete target.notes[id];
        target.message = selected
          ? note !== undefined
            ? '메모를 저장했어요.'
            : '선정 목록에 넣었어요.'
          : '선정 목록에서 뺐어요.';
      },
      {
        ...(from === 'select' ? { done: 'picks' } : {}),
        failed: 'picks-error',
        settle: () => {
          target.busy = '';
        },
      },
    );
  }
  // One AI run: planned here from the numbers (who may be read, most writing first), sent in
  // small requests of one class each. Stops at the first error; 이어서 하기 sends what is left.
  async function runAi() {
    const ai = state.ai;
    const job = ai.run;
    if (!job || ai.loading) return;
    const current = state;
    const live = () => current === state && ai.run === job;
    let stopped = false;
    let hint = '';
    ai.loading = true;
    ai.error = '';
    onChange();
    try {
      const token = await getToken();
      if (!live()) return;
      const todo = job.requests.filter(request => !request.done);
      await mapLimit(
        todo,
        AI_LIMITS.concurrency,
        async request => {
          let answer;
          try {
            answer = await call(
              current,
              'excellence',
              {
                action: 'recommend',
                criteria: job.criteria,
                classId: request.classId,
                uids: request.uids,
              },
              token,
            );
          } catch (error) {
            stopped = true;
            throw error;
          }
          if (!answer || !live()) return;
          for (const row of answer.fits || []) job.fits.set(row.uid, row.fits);
          job.skipped += answer.skipped || 0;
          job.noText += answer.noText || 0;
          job.failed += answer.failed || 0;
          job.provider = answer.provider || job.provider;
          if (answer.usage) {
            job.usage.calls++;
            for (const key of ['inputTokens', 'cachedTokens', 'outputTokens']) {
              const value = answer.usage[key];
              if (Number.isSafeInteger(value)) job.usage[key] += value;
              else job.usage.known = false;
            }
          }
          request.done = true;
          onChange();
        },
        () => stopped || !live(),
      );
      if (!live() || job.requests.some(request => !request.done)) return;
      if (job.requests.length && !job.fits.size)
        throw Object.assign(Error('AI_UNAVAILABLE'), { code: 'AI_UNAVAILABLE' });
      ai.result = {
        ...recommendFrom({
          fits: job.fits,
          students: job.students,
          classes: job.classes,
          criteria: job.criteria,
          top: job.top,
          classTop: job.classTop,
        }),
        // Students who left the class or withdrew AI 평가 활용 meanwhile are no longer eligible.
        eligible: job.eligible - job.skipped,
        read: job.fits.size,
        noText: job.noText,
        trimmed: job.trimmed,
        failed: job.failed,
        provider: job.provider,
        usage: job.usage.calls ? job.usage : null,
      };
      ai.run = null;
      hint = 'ai-result';
    } catch (error) {
      if (!live()) return;
      ai.error = excellenceMessage(error);
      hint = 'ai-error';
    } finally {
      if (current === state && (ai.run === job || ai.run === null)) {
        ai.loading = false;
        onChange(hint);
      }
    }
  }
  function recommend() {
    const ai = state.ai;
    if (ai.loading || !state.overview) return;
    const checked = normalizeCriteria(ai.criteria);
    if (checked.error) {
      ai.error = excellenceMessage({ code: checked.error });
      ai.result = null;
      ai.run = null;
      return onChange('ai-error');
    }
    const plan = aiPlan(state.overview, {
      grade: ai.grade,
      criteriaCount: checked.criteria.length,
    });
    ai.result = null;
    ai.run = {
      ...plan,
      requests: plan.requests.map(request => ({ ...request, done: false })),
      criteria: checked.criteria,
      top: ai.students,
      classTop: ai.classes,
      fits: new Map(),
      skipped: 0,
      failed: 0,
      provider: state.overview.ai,
      usage: { calls: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, known: true },
    };
    void runAi();
  }
  function click(button) {
    const data = button.dataset;
    const action = data.excellenceAction;
    if (action === 'admin-reload') {
      state.admin = initial().admin;
      ensureAdmin();
      return onChange();
    }
    if (action === 'reload') {
      // Everything is read again, because the period or a class may have changed meanwhile.
      const step = state.step;
      state = initial();
      state.step = step;
      ensure();
      return onChange();
    }
    if (action === 'step' && EXCELLENCE_STEPS.includes(data.step)) {
      state.step = data.step;
      return onChange();
    }
    if (action === 'rank-kind' && ['activity', 'feature'].includes(data.kind)) {
      state.rankKind = data.kind;
      return onChange();
    }
    if (action === 'class-sort' && CLASS_SORTS.includes(data.sort)) {
      state.classSort = data.sort;
      return onChange();
    }
    if (action === 'view') return openStudent(data.classId, data.uid);
    if (action === 'viewer-open') {
      const { pickClass, pickUid } = state.viewer;
      return openStudent(pickClass, pickUid);
    }
    if (action === 'viewer-close') {
      if (state.viewer.loading) return;
      const { pickClass } = state.viewer;
      state.viewer = { ...viewer(), pickClass };
      return onChange();
    }
    if (action === 'month') {
      const target = state.viewer;
      if (!target.uid || target.loading) return;
      const next = shiftMonth(target.month, Number(data.step) === -1 ? -1 : 1);
      if (next > currentMonth(now()) || (firstMonth() && next < firstMonth())) return;
      return openStudent(target.classId, target.uid, next);
    }
    if (action === 'criterion-add') {
      const list = state.ai.criteria;
      if (state.ai.loading || list.length >= AI_LIMITS.criteria) return;
      list.push('');
      return onChange('criterion-' + (list.length - 1));
    }
    if (action === 'criterion-remove') {
      const list = state.ai.criteria;
      const index = Number(data.index);
      if (state.ai.loading || !Number.isInteger(index) || index < 0 || index >= list.length) return;
      list.splice(index, 1);
      if (!list.length) list.push('');
      return onChange('criterion-' + Math.min(index, list.length - 1));
    }
    if (action === 'recommend') return recommend();
    if (action === 'ai-resume') return void runAi();
    if (action === 'resume') {
      if (!state.loading && state.error && state.index) void loadOverview();
      return;
    }
    if (action === 'pick') {
      const kind = data.kind === 'class' ? 'class' : 'student';
      return pick({
        kind,
        classId: data.classId,
        uid: kind === 'student' ? data.uid : undefined,
        selected: data.selected === 'true',
        from: data.from,
      });
    }
    if (action === 'note-save') {
      const item = state.picks.items?.find(row => row.id === data.id);
      if (!item) return;
      const note = normalizeNote(state.picks.notes[item.id] ?? item.note);
      if (note === null) {
        state.picks.error = '메모는 100자까지 적을 수 있어요.';
        return onChange('picks-error');
      }
      return pick({
        kind: item.kind,
        classId: item.classId,
        uid: item.kind === 'student' ? item.uid : undefined,
        selected: true,
        note,
        from: 'select',
      });
    }
    if (action === 'print') return print();
  }
  function change(target) {
    const field = target.dataset?.excellenceField;
    const value = Number(target.value);
    if (field === 'top') {
      if (TOP_CHOICES.includes(value)) state.top = value;
    } else if (field === 'ai-students') {
      if (AI_STUDENT_CHOICES.includes(value) && !state.ai.loading) state.ai.students = value;
    } else if (field === 'ai-classes') {
      if (AI_CLASS_CHOICES.includes(value) && !state.ai.loading) state.ai.classes = value;
    } else if (field === 'ai-grade') {
      if (Number.isInteger(value) && value >= 0 && value <= 12 && !state.ai.loading)
        state.ai.grade = value;
    } else if (field === 'viewer-class') {
      Object.assign(state.viewer, { pickClass: target.value, pickUid: '' });
    } else if (field === 'viewer-student') {
      state.viewer.pickUid = target.value;
    } else return false;
    onChange();
    return true;
  }
  // Criteria and notes keep their draft without a redraw, so a Korean syllable stays whole.
  function input(event) {
    const target = event?.target;
    const field = target?.dataset?.excellenceField;
    if (field !== 'criterion' && field !== 'note') return false;
    if (event.type === 'compositionend') delete target.dataset.composing;
    else target.dataset.composing = String(event.isComposing === true);
    if (field === 'criterion') {
      const index = Number(target.dataset.index);
      if (!state.ai.loading && Number.isInteger(index) && index < state.ai.criteria.length)
        state.ai.criteria[index] = target.value;
    } else if (target.dataset.id) state.picks.notes[target.dataset.id] = target.value;
    if (target.dataset.renderDeferred === 'true' && target.dataset.composing !== 'true') {
      delete target.dataset.renderDeferred;
      onChange();
    }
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
    ensureAdmin,
    click,
    change,
    input,
  };
}
