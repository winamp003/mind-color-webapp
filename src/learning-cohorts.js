// 추가 기능 2: group and class emotion worksheets inside the teacher's worksheet page.
// The server decides who may read what (homeroom class, or classes of the subject assignment)
// and which students count (this year's paper consent item 감정 학습지 활용). This module only
// keeps the teacher's choices in tab memory until they are sent: the class, the period, the
// group members, group names, the mood memo and the form of each worksheet.

export const AUDIENCES = Object.freeze([
  ['individual', '개인', '학생 한 명에게 맞춰 만들어요.'],
  ['group', '그룹', '고른 감정이 비슷한 학생끼리 모둠을 나누고, 모둠마다 만들어요.'],
  ['class', '학급', '반 전체가 고른 감정을 보고 한 가지로 만들어요.'],
]);
export const COHORT_PERIOD_TEXT = Object.freeze({ today: '오늘', week: '이번 주' });
// Each form is one AI 도움 단계 setting; the worksheet's tasks and points never change.
export const COHORT_PRESET_TEXT = Object.freeze({
  'original': ['원본 그대로', '바꾸지 않아요.'],
  'gentle': ['부드러운 말투', '지시문 끝을 부드러운 존댓말로 바꿔요.'],
  'friendly': ['친근한 말투', '지시문 끝을 친근한 말로 바꿔요.'],
  'activity-card': ['활동 카드', '문항을 단계별 활동 카드로 보여 줘요.'],
  'mission': ['미션형', '문항을 차례로 해결하는 미션으로 보여 줘요.'],
  'case-analysis': ['사례 분석', '사례를 읽고 분석하는 틀로 보여 줘요.'],
  'compare-table': ['비교표', '비교표를 채우는 틀로 보여 줘요.'],
  'slides': ['수업 슬라이드', '같은 내용을 슬라이드로도 볼 수 있게 해요.'],
  'discussion': ['토론·발표 수업', '짝·모둠 토론과 발표 흐름으로 짜요. 새 점수는 없어요.'],
});
export const COHORT_PRESETS = Object.freeze(Object.keys(COHORT_PRESET_TEXT));
export const COHORT_MAX_GROUPS = 6;
export const cohortErrorText = Object.freeze({
  COHORT_UNAVAILABLE: '그룹·학급 학습지를 지금 쓸 수 없어요. 담당 정보 설정을 확인해 주세요.',
  COHORT_CLASS_TOO_LARGE: '학생이 너무 많은 학급이에요. 관리자에게 알려 주세요.',
  COHORT_NOT_FOUND: '이 기록을 찾을 수 없어요. 처음부터 다시 시작해 주세요.',
  COHORT_CHANGED: '다른 곳에서 바뀌었어요. 다시 열어 주세요.',
  COHORT_LOCKED: '이미 학습지를 만든 기록이에요. 그룹을 바꾸려면 새로 시작해 주세요.',
  COHORT_MEMBER_NOT_ALLOWED:
    '동의서가 없거나 이 기간 기록이 없는 학생은 그룹에 넣을 수 없어요. 기본 학습지를 받아요.',
  COHORT_GROUP_NAME_INVALID: '그룹 이름에는 감정 낱말이나 학생 이름을 쓰지 말아 주세요.',
  COHORT_GROUP_NAME_DUPLICATE: '같은 이름의 그룹이 있어요. 이름을 하나씩 다르게 해 주세요.',
  COHORT_GROUP_EMPTY: '빈 그룹이 있어요. 학생을 넣거나 그룹을 빼 주세요.',
  COHORT_GROUPS_INVALID: '모든 학생을 한 그룹이나 기본 학습지에 한 번씩 넣어 주세요.',
  COHORT_PRESET_INVALID: '학습지 형태를 다시 골라 주세요.',
  COHORT_TEXT_INVALID: '분위기 메모는 16자 이내로, 점수나 진단 같은 말 없이 적어 주세요.',
  COHORT_NO_RECIPIENTS: '지금 이 학습지를 받을 수 있는 학생이 없어요.',
  COHORT_BASIC_ORIGINAL: '기본 학습지는 원본 그대로 줘요.',
  COHORT_SUPPORT_NOT_ALLOWED: '그룹·학급 학습지에는 개인 지원 내용을 넣지 않아요.',
});

export function cohortDefaults() {
  return {
    rooms: null,
    classId: '',
    period: 'week',
    run: null,
    roster: [],
    draft: null,
    baseMode: 'existing',
    sourceId: '',
    runs: [],
  };
}

/** The editable copy of a run: the AI proposal, the saved decision, or a plain start. */
export function draftFromRun(run) {
  if (!run) return null;
  if (run.kind === 'class') {
    const from = run.decision ?? run.proposal?.class ?? null;
    return { moodLabel: from?.moodLabel ?? '', preset: from?.preset ?? 'original' };
  }
  if (run.decision)
    return {
      groups: run.decision.groups.map(g => ({ ...g, members: [...g.members] })),
      basic: run.decision.basic.filter(uid => run.members.included.includes(uid)),
    };
  const groups = run.proposal?.groups?.length
    ? run.proposal.groups.map((g, i) => ({
        id: g.id,
        name: '그룹 ' + (i + 1),
        members: [...g.members],
        preset: g.preset,
      }))
    : [{ id: 'g1', name: '그룹 1', members: [...run.members.included], preset: 'original' }];
  return { groups, basic: [] };
}

/** What is sent. Empty groups are left out; names stay as the teacher typed them. */
export function decisionFromDraft(run, draft) {
  if (run.kind === 'class') return { moodLabel: draft.moodLabel.trim(), preset: draft.preset };
  return {
    groups: draft.groups
      .filter(g => g.members.length)
      .map(g => ({ id: g.id, name: g.name.trim(), members: [...g.members], preset: g.preset })),
    basic: [...draft.basic],
  };
}

export function moveMember(draft, uid, target) {
  for (const group of draft.groups) group.members = group.members.filter(v => v !== uid);
  draft.basic = draft.basic.filter(v => v !== uid);
  const group = draft.groups.find(g => g.id === target);
  if (group) group.members.push(uid);
  else draft.basic.push(uid);
}

export function addGroup(draft) {
  if (draft.groups.length >= COHORT_MAX_GROUPS) return null;
  let n = 1;
  while (draft.groups.some(g => g.id === 'g' + n)) n++;
  const group = {
    id: 'g' + n,
    name: '그룹 ' + (draft.groups.length + 1),
    members: [],
    preset: 'original',
  };
  draft.groups.push(group);
  return group;
}

/** A removed group's students go to the basic worksheet; at least one group stays. */
export function removeGroup(draft, id) {
  if (draft.groups.length <= 1) return;
  const group = draft.groups.find(g => g.id === id);
  if (!group) return;
  draft.basic.push(...group.members);
  draft.groups = draft.groups.filter(g => g !== group);
}

/**
 * Click, input and change handling for the cohort steps. ctx holds the worksheet controller's
 * state, request, notify, clearDetail, load and focusResult.
 */
export function createCohortFlow(ctx) {
  const { state } = ctx;
  const c = () => state.cohort;
  function setRun(run, roster) {
    c().run = run;
    if (roster) c().roster = roster;
    c().draft = draftFromRun(run);
  }
  function restart() {
    c().run = null;
    c().roster = [];
    c().draft = null;
    c().sourceId = '';
  }
  async function chooseAudience(audience) {
    if (!AUDIENCES.some(([id]) => id === audience) || state.audience === audience) return;
    state.audience = audience;
    restart();
    ctx.clearDetail();
    state.worksheets = [];
    state.error = '';
    state.notice = '';
    ctx.reload();
  }
  async function click(action, button) {
    if (action === 'worksheet-audience') {
      await chooseAudience(button.dataset.audience);
      ctx.notify();
      ctx.focusResult('worksheet-audience-' + state.audience);
      return true;
    }
    if (action === 'worksheet-cohort-from-mood') {
      // From 수업 분위기: a class worksheet for this class, on the worksheet page.
      state.audience = 'class';
      restart();
      ctx.clearDetail();
      state.worksheets = [];
      c().classId = button.dataset.classId || '';
      ctx.reload();
      ctx.navigate('#/teacher/worksheets');
      return true;
    }
    if (action === 'worksheet-cohort-period') {
      if (COHORT_PERIOD_TEXT[button.dataset.period]) c().period = button.dataset.period;
      ctx.notify();
      return true;
    }
    if (action === 'worksheet-cohort-start') {
      if (!c().classId) {
        state.error = '학급을 먼저 골라 주세요.';
        ctx.notify();
        return true;
      }
      ctx.clearDetail();
      const result = await ctx.request('cohort-start', {
        kind: state.audience,
        period: c().period,
        ...(button.dataset.ai === 'false' ? { useAi: false } : {}),
      });
      if (result) ctx.focusResult('cohort-result');
      return true;
    }
    if (action === 'worksheet-cohort-restart') {
      restart();
      ctx.clearDetail();
      ctx.notify();
      ctx.focusResult('cohort-step-start');
      return true;
    }
    if (action === 'worksheet-cohort-run') {
      ctx.clearDetail();
      const result = await ctx.request('cohort-detail', { runId: button.dataset.id });
      if (result) ctx.focusResult('cohort-result');
      return true;
    }
    if (action === 'worksheet-cohort-add-group') {
      const group = c().draft?.groups ? addGroup(c().draft) : null;
      ctx.notify();
      if (group) ctx.focusResult('cohort-name-' + group.id);
      return true;
    }
    if (action === 'worksheet-cohort-remove-group') {
      if (c().draft?.groups) removeGroup(c().draft, button.dataset.group);
      ctx.notify();
      ctx.focusResult('cohort-groups');
      return true;
    }
    if (action === 'worksheet-cohort-base') {
      c().baseMode = button.dataset.mode === 'new' ? 'new' : 'existing';
      state.editing = c().baseMode === 'new';
      ctx.notify();
      ctx.focusResult(c().baseMode === 'new' ? 'worksheet-registration' : 'cohort-source');
      return true;
    }
    if (action === 'worksheet-cohort-create') {
      const run = c().run;
      if (!run || !c().draft) return true;
      if (!c().sourceId) {
        state.error = '바탕이 될 학습지를 골라 주세요.';
        ctx.notify();
        return true;
      }
      const result = await ctx.request('cohort-create', {
        runId: run.id,
        revision: run.revision,
        decision: decisionFromDraft(run, c().draft),
        sourceWorksheetId: c().sourceId,
      });
      if (result) {
        // The class list is read again so the new worksheets appear there too. The notice that
        // says how many were made stays through that read.
        ctx.reload({ keepNotice: true });
        ctx.notify();
        ctx.focusResult('cohort-sheets');
      }
      return true;
    }
    if (action === 'worksheet-cohort-open') {
      ctx.clearDetail();
      const result = await ctx.request('detail', { worksheetId: button.dataset.id });
      if (result) ctx.focusResult('worksheet-detail');
      return true;
    }
    return false;
  }
  /** Typed text is kept without a redraw so Korean input is never cut. */
  function input(t) {
    const draft = c().draft;
    if (t.dataset.cohortName !== undefined) {
      const group = draft?.groups?.find(g => g.id === t.dataset.cohortName);
      if (group) group.name = t.value;
      return true;
    }
    if (t.dataset.cohortMood !== undefined) {
      if (draft && 'moodLabel' in draft) draft.moodLabel = t.value;
      return true;
    }
    return false;
  }
  function change(t) {
    const draft = c().draft;
    if (t.id === 'cohort-class') {
      c().classId = t.value;
      restart();
      ctx.clearDetail();
      state.worksheets = [];
      ctx.reload();
      ctx.notify();
      return true;
    }
    if (t.id === 'cohort-source') {
      c().sourceId = t.value;
      return true;
    }
    if (t.dataset.cohortMove !== undefined) {
      if (draft?.groups) moveMember(draft, t.dataset.cohortMove, t.value);
      ctx.notify();
      return true;
    }
    if (t.dataset.cohortPreset !== undefined) {
      if (!COHORT_PRESETS.includes(t.value)) return true;
      if (t.dataset.cohortPreset === 'class') {
        if (draft) draft.preset = t.value;
      } else {
        const group = draft?.groups?.find(g => g.id === t.dataset.cohortPreset);
        if (group) group.preset = t.value;
      }
      return true;
    }
    if (t.dataset.cohortName !== undefined || t.dataset.cohortMood !== undefined) return input(t);
    return false;
  }
  return { click, input, change, setRun, restart };
}
