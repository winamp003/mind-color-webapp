// Deterministic mock for the group and class proposals (추가 기능 2). Used only by the DEV
// memory demo and synthetic tests, and always shown as "모의 제안". It reads only what the real
// request would carry: aggregated counts (class) or pseudonyms with card counts (group).
// It is not a model and its wording is not evidence of real model quality.
import { COHORT_CARD_LABELS, COHORT_OTHER } from './learning-cohort.mjs';

// The cards added on 2026-12-23 (감정 카드 12개) get the same neutral row as a written word: each
// is still its own group in the mock, but no new card suggests a tone or form of its own. Either
// way it is only a proposal the teacher changes or keeps (D4); nothing here decides a level.
const NEUTRAL = ['여러 마음이 섞인 편', 'gentle', 'gentle'];
const MOODS = {
  '기뻐요': ['밝고 들뜬 편', 'discussion', 'case-analysis'],
  '설레요': ['밝고 들뜬 편', 'discussion', 'case-analysis'],
  '편안해요': ['차분한 편', 'activity-card', 'activity-card'],
  '속상해요': ['조금 지친 편', 'friendly', 'friendly'],
  '복잡해요': ['조금 지친 편', 'friendly', 'friendly'],
  '잘 모르겠어요': NEUTRAL,
  '뿌듯해요': NEUTRAL,
  '고마워요': NEUTRAL,
  '화나요': NEUTRAL,
  '불안해요': NEUTRAL,
  '지쳤어요': NEUTRAL,
  '부끄러워요': NEUTRAL,
  [COHORT_OTHER]: NEUTRAL,
};
const final = word => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0;
};
const and = word => word + (final(word) ? '과' : '와');
const object = word => word + (final(word) ? '을' : '를');
const order = label =>
  COHORT_CARD_LABELS.includes(label)
    ? COHORT_CARD_LABELS.indexOf(label)
    : COHORT_CARD_LABELS.length;

export function mockClassProposal(payload) {
  const top = payload.counts.slice(0, 2).map(row => row.emotion);
  if (!top.length)
    return { reviewCode: 'TOO_FEW_RECORDS', moodLabel: null, summary: null, preset: null };
  const [mood, preset] = MOODS[top[0]] ?? MOODS[COHORT_OTHER];
  const when = payload.period === 'today' ? '오늘' : '이번 주';
  return {
    reviewCode: 'NONE',
    moodLabel: mood,
    summary:
      when +
      '에는 ' +
      (top.length > 1 ? and(top[0]) + ' ' + object(top[1]) : object(top[0])) +
      ' 고른 학생이 많아요.',
    preset,
  };
}

export function mockGroupProposal(payload) {
  const buckets = new Map();
  for (const student of payload.students) {
    const top = student.emotions[0]?.emotion ?? COHORT_OTHER;
    const key = MOODS[top] ? top : COHORT_OTHER;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(student.id);
  }
  // Similar cards next to each other; tiny groups join their neighbour.
  let groups = [...buckets]
    .sort((a, b) => order(a[0]) - order(b[0]))
    .map(([label, members]) => ({ label, members: members.sort() }));
  const merged = [];
  for (const group of groups) {
    const last = merged[merged.length - 1];
    if (
      last &&
      (group.members.length < payload.minGroupSize || last.members.length < payload.minGroupSize)
    )
      last.members.push(...group.members);
    else merged.push({ ...group, members: [...group.members] });
  }
  groups = merged;
  while (groups.length > payload.maxGroups) {
    const smallest = groups.reduce(
      (best, group, index) => (group.members.length < groups[best].members.length ? index : best),
      0,
    );
    const into = smallest === 0 ? 1 : smallest - 1;
    groups[into].members.push(...groups[smallest].members);
    groups.splice(smallest, 1);
  }
  if (groups.length > 1 && groups[groups.length - 1].members.length < payload.minGroupSize) {
    const tail = groups.pop();
    groups[groups.length - 1].members.push(...tail.members);
  }
  return {
    reviewCode: 'NONE',
    groups: groups.map(group => {
      const [mood, , preset] = MOODS[group.label] ?? MOODS[COHORT_OTHER];
      return { members: group.members, preset, moodLabel: mood };
    }),
  };
}

export function createCohortMockProvider({ override = null } = {}) {
  return {
    mode: 'mock',
    async propose(payload) {
      if (override) {
        const forced = await override(structuredClone(payload));
        if (forced) return { value: forced };
      }
      return {
        value: payload.kind === 'class' ? mockClassProposal(payload) : mockGroupProposal(payload),
      };
    },
  };
}
