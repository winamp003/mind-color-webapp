// 추가 기능 2 · 그룹별·학급별 감정 학습지 (ROADMAP D4: AI proposes, the teacher decides).
// Pure rules shared by the worksheet server, the DEV memory server and the tests:
// - only emotion cards the students chose themselves are counted (a word a student wrote is
//   counted as one neutral "직접 쓴 감정", never sent as text);
// - only students with this school year's paper consent 감정 학습지 활용 (emotionWorksheet);
// - the class proposal sees aggregated counts only; the group proposal sees pseudonyms
//   (S01, S02, …) in a random order, mapped back to students on the server only;
// - groups are built from chosen emotions only, never from ability, scores or "synergy";
// - a proposal only picks the tone and activity form (an AI 도움 단계 preset). Difficulty,
//   tasks, points, objectives, standards and safety rules stay those of the original.
import { createHash, randomInt } from 'node:crypto';
import { EMOTIONS } from '../src/data.js';
import { kstDateKey } from '../src/school-roster.js';

export const COHORT_KINDS = Object.freeze(['class', 'group']);
export const COHORT_PERIODS = Object.freeze(['today', 'week']);
export const COHORT_CARD_LABELS = Object.freeze(EMOTIONS.map(item => item.label));
export const COHORT_OTHER = '직접 쓴 감정';
// Below these numbers the teacher is told the records are too few; the AI is not asked.
export const COHORT_MIN_CLASS = 5;
export const COHORT_MIN_GROUP = 4;
export const COHORT_MAX_GROUPS = 6;
export const COHORT_MIN_GROUP_SIZE = 2;
export const COHORT_MAX_STUDENTS = 60;
export const COHORT_MAX_RECIPIENTS = 400;
export const COHORT_PROPOSAL_VERSION = 'cohort-v1';
// The level 6 direction is a fixed server sentence: the teacher's choice never adds new
// scored duties (토론·발표에는 새 점수나 의무를 붙이지 않음).
export const COHORT_DISCUSSION_DIRECTION =
  '짝이나 모둠이 생각을 나누고 발표하는 흐름으로 구성해 주세요. 토론과 발표에는 새 점수나 의무를 붙이지 않습니다.';
// Each preset is an AI 도움 단계 setting. Nothing else about the worksheet can change.
export const COHORT_PRESETS = Object.freeze({
  'original': Object.freeze({ mode: 'original' }),
  'gentle': Object.freeze({ mode: 'adapt', assistLevel: 1, options: { tone: 'polite' } }),
  'friendly': Object.freeze({ mode: 'adapt', assistLevel: 1, options: { tone: 'friendly' } }),
  'activity-card': Object.freeze({
    mode: 'adapt',
    assistLevel: 5,
    options: { template: 'activity-card' },
  }),
  'mission': Object.freeze({ mode: 'adapt', assistLevel: 5, options: { template: 'mission' } }),
  'case-analysis': Object.freeze({
    mode: 'adapt',
    assistLevel: 5,
    options: { template: 'case-analysis' },
  }),
  'compare-table': Object.freeze({
    mode: 'adapt',
    assistLevel: 5,
    options: { template: 'compare-table' },
  }),
  'slides': Object.freeze({ mode: 'adapt', assistLevel: 4, options: {} }),
  'discussion': Object.freeze({
    mode: 'adapt',
    assistLevel: 6,
    options: { lessonMinutes: 45, direction: COHORT_DISCUSSION_DIRECTION, includePractice: false },
  }),
});
export const COHORT_PRESET_IDS = Object.freeze(Object.keys(COHORT_PRESETS));

export class CohortError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    if (detail) this.detail = detail;
  }
}
const fail = (status, code, detail) => {
  throw new CohortError(status, code, detail);
};
const plain = (value, keys) =>
  Boolean(value) &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key));
const exact = (value, keys) => plain(value, keys) && keys.every(key => Object.hasOwn(value, key));

/** 오늘 or 이번 주 (Monday to today), Korea time. */
export function periodRange(period, ms = Date.now()) {
  if (!COHORT_PERIODS.includes(period)) fail(400, 'INVALID_REQUEST');
  const to = kstDateKey(ms);
  if (period === 'today') return { from: to, to };
  const back = (new Date(to + 'T00:00:00Z').getUTCDay() + 6) % 7;
  return { from: kstDateKey(ms - back * 86400000), to };
}

const cardOf = word => (COHORT_CARD_LABELS.includes(word) ? word : COHORT_OTHER);
const labelOrder = label =>
  COHORT_CARD_LABELS.includes(label) ? COHORT_CARD_LABELS.indexOf(label) : 99;
const byCount = (a, b) => b.count - a.count || labelOrder(a.emotion) - labelOrder(b.emotion);

/** One student's chosen emotion cards in the period. A written word becomes 직접 쓴 감정. */
export function studentEmotionCounts(records = []) {
  const counts = new Map();
  for (const record of records)
    for (const value of Array.isArray(record?.emotions) ? record.emotions : [])
      if (typeof value === 'string' && value.trim()) {
        const key = cardOf(value.trim().normalize('NFC'));
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
  return [...counts].map(([emotion, count]) => ({ emotion, count })).sort(byCount);
}

/** Totals for the class: times chosen and how many students chose each card. */
export function cohortDistribution(included) {
  const totals = new Map();
  for (const row of included)
    for (const { emotion, count } of row.counts) {
      const entry = totals.get(emotion) ?? { emotion, count: 0, students: 0 };
      entry.count += count;
      entry.students += 1;
      totals.set(emotion, entry);
    }
  return [...totals.values()].sort(byCount);
}

/**
 * Who can take part. Students without this year's 감정 학습지 활용 consent, or without a chosen
 * emotion in the period, are never placed by emotion: they receive the basic worksheet.
 * basic holds UIDs only: why a student is there (no paper consent or no record) is neither
 * answered nor stored, so the teacher's response never reveals a student's consent status.
 */
export function cohortEligibility({ students, consented, records }) {
  const included = [],
    basic = [];
  for (const student of students) {
    if (!consented.has(student.uid)) {
      basic.push(student.uid);
      continue;
    }
    const counts = studentEmotionCounts(records.get(student.uid) ?? []);
    if (counts.length) included.push({ uid: student.uid, counts });
    else basic.push(student.uid);
  }
  return { included, basic };
}

export const cohortSparse = (kind, included) =>
  included.length < (kind === 'class' ? COHORT_MIN_CLASS : COHORT_MIN_GROUP);

/** The class request: aggregated counts only. No name, ID, text, colour or photo. */
export function classPayload({ period, included }) {
  return {
    version: COHORT_PROPOSAL_VERSION,
    kind: 'class',
    period,
    students: included.length,
    counts: cohortDistribution(included),
  };
}

function shuffled(length, pick = randomInt) {
  const order = Array.from({ length }, (_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
/** The group request: pseudonyms in a random order and each one's card counts. */
export function groupPayload({ period, included }, { pick = randomInt } = {}) {
  const aliases = new Map();
  const students = shuffled(included.length, pick).map((index, position) => {
    const alias = 'S' + String(position + 1).padStart(2, '0');
    aliases.set(alias, included[index].uid);
    return { id: alias, emotions: included[index].counts.map(row => ({ ...row })) };
  });
  return {
    payload: {
      version: COHORT_PROPOSAL_VERSION,
      kind: 'group',
      period,
      maxGroups: Math.max(1, Math.min(COHORT_MAX_GROUPS, Math.floor(included.length / 2))),
      minGroupSize: COHORT_MIN_GROUP_SIZE,
      students,
    },
    aliases,
  };
}

// Words a proposal, a teacher memo or a group name never carries: scores, ranks, risk,
// diagnosis or judgement of a class or a student.
const BANNED_WORDS = [
  '위험',
  '점수',
  '순위',
  '등수',
  '등급',
  '진단',
  '우울증',
  '장애',
  '문제아',
  '문제 학생',
  '문제학생',
  '부진',
  '열등',
  '불량',
  '성적',
  '능력',
  '수준이 낮',
  '나쁜 반',
  '좋은 반',
  '못하는',
];
// A group name is shown to the teacher only, but it must stay neutral: no emotion or mood words.
const MOOD_STEMS = [
  ...COHORT_CARD_LABELS.map(label => label.replace(/해요$|워요$|레요$|요$/, '')),
  '기쁘',
  '기쁜',
  '즐거',
  '즐겁',
  '편안',
  '편한',
  '설레',
  '설렌',
  '들뜬',
  '들떠',
  '차분',
  '활기',
  '지쳐',
  '피곤',
  '긴장',
  '걱정',
  '두려',
  '무서',
  '외롭',
  '슬퍼',
  '화가',
  '복잡',
  '속상',
  '슬프',
  '슬픈',
  '화나',
  '화난',
  '우울',
  '불안',
  '신나',
  '신난',
  '행복',
  '짜증',
  '외로',
  '지친',
  '지침',
  // The cards added on 2026-12-23 (감정 카드 12개), in their other endings.
  '지쳤',
  '고맙',
  '부끄',
  '뿌듯',
  '힘든',
  '힘들',
  '밝은',
  '어두운',
  '기분',
  '감정',
  '분위기',
  '마음',
  '모르겠',
];
const PRIVATE_SHAPE =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/|\bS\d{2}\b|\d{1,2}\s*학년\s*\d{1,2}\s*반|\d{5})/i;
const comparable = value =>
  String(value)
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase();
/** True when any forbidden personal value (UID, name, email) appears in the serialized value. */
export function containsPersonal(value, forbidden = []) {
  const serialized = comparable(typeof value === 'string' ? value : JSON.stringify(value));
  return forbidden
    .filter(item => typeof item === 'string' && item.trim().length >= 2)
    .some(item => serialized.includes(comparable(item.trim())));
}
function cleanWords(value, max, { code, forbidden = [], empty = false, neutral = false }) {
  if (typeof value !== 'string') fail(400, code);
  const text = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (
    text.length > max ||
    (!empty && !text) ||
    /[\u0000-\u001f\u007f<>{}[\]`\\]/.test(text) ||
    PRIVATE_SHAPE.test(text) ||
    BANNED_WORDS.some(word => text.includes(word)) ||
    (neutral && MOOD_STEMS.some(stem => stem && text.includes(stem))) ||
    containsPersonal(text, forbidden)
  )
    fail(400, code);
  return text;
}
export const cohortGroupName = (value, index, forbidden = []) =>
  cleanWords(value ?? '', 12, {
    code: 'COHORT_GROUP_NAME_INVALID',
    forbidden,
    empty: true,
    neutral: true,
  }) || '그룹 ' + (index + 1);
export const cohortMoodMemo = (value, forbidden = []) =>
  cleanWords(value ?? '', 16, { code: 'COHORT_TEXT_INVALID', forbidden, empty: true });

const REVIEW_CODES = ['NONE', 'TOO_FEW_RECORDS', 'NEEDS_TEACHER'];
const presetOf = value =>
  COHORT_PRESET_IDS.includes(value) ? value : fail(502, 'INVALID_AI_OUTPUT');
function aiWords(value, max, forbidden) {
  try {
    return cleanWords(value, max, { code: 'INVALID_AI_OUTPUT', forbidden });
  } catch {
    fail(502, 'INVALID_AI_OUTPUT');
  }
}
/**
 * The class proposal: a short mood label and one plain sentence for the teacher, and a preset.
 * The sentence may only name emotion cards that were actually counted and has no numbers.
 */
export function validateClassProposal(raw, { distribution, forbidden = [] }) {
  if (!exact(raw, ['reviewCode', 'moodLabel', 'summary', 'preset'])) fail(502, 'INVALID_AI_OUTPUT');
  if (!REVIEW_CODES.includes(raw.reviewCode)) fail(502, 'INVALID_AI_OUTPUT');
  if (raw.reviewCode !== 'NONE') {
    if (raw.moodLabel !== null || raw.summary !== null || raw.preset !== null)
      fail(502, 'INVALID_AI_OUTPUT');
    return { held: raw.reviewCode };
  }
  const moodLabel = aiWords(raw.moodLabel, 16, forbidden),
    summary = aiWords(raw.summary, 100, forbidden);
  if (/\d/.test(summary)) fail(502, 'INVALID_AI_OUTPUT');
  const counted = new Set(distribution.map(row => row.emotion));
  if (COHORT_CARD_LABELS.some(label => summary.includes(label) && !counted.has(label)))
    fail(502, 'INVALID_AI_OUTPUT');
  return { moodLabel, summary, preset: presetOf(raw.preset) };
}
/** Top cards of a proposed group (labels only), so the teacher can see why it was grouped. */
export function groupCommon(members, included) {
  const rows = included.filter(row => members.includes(row.uid));
  return cohortDistribution(rows)
    .filter(row => row.emotion !== COHORT_OTHER)
    .slice(0, 2)
    .map(row => row.emotion);
}
/** The group proposal: every pseudonym exactly once, groups of at least two, known presets. */
export function validateGroupProposal(raw, { aliases, included, forbidden = [] }) {
  if (!exact(raw, ['reviewCode', 'groups'])) fail(502, 'INVALID_AI_OUTPUT');
  if (!REVIEW_CODES.includes(raw.reviewCode)) fail(502, 'INVALID_AI_OUTPUT');
  if (raw.reviewCode !== 'NONE') {
    if (raw.groups !== null) fail(502, 'INVALID_AI_OUTPUT');
    return { held: raw.reviewCode };
  }
  const max = Math.max(1, Math.min(COHORT_MAX_GROUPS, Math.floor(aliases.size / 2)));
  if (!Array.isArray(raw.groups) || !raw.groups.length || raw.groups.length > max)
    fail(502, 'INVALID_AI_OUTPUT');
  const seen = new Set();
  const groups = raw.groups.map((group, index) => {
    if (!exact(group, ['members', 'preset', 'moodLabel'])) fail(502, 'INVALID_AI_OUTPUT');
    if (!Array.isArray(group.members) || group.members.length < COHORT_MIN_GROUP_SIZE)
      fail(502, 'INVALID_AI_OUTPUT');
    const members = group.members.map(alias => {
      if (typeof alias !== 'string' || !aliases.has(alias) || seen.has(alias))
        fail(502, 'INVALID_AI_OUTPUT');
      seen.add(alias);
      return aliases.get(alias);
    });
    return {
      id: 'g' + (index + 1),
      members,
      preset: presetOf(group.preset),
      moodLabel: aiWords(group.moodLabel, 16, forbidden),
      common: groupCommon(members, included),
    };
  });
  if (seen.size !== aliases.size) fail(502, 'INVALID_AI_OUTPUT');
  return { groups };
}

/** The teacher's class decision (teacher-only memo and the preset). */
export function validateClassDecision(input, { forbidden = [] } = {}) {
  if (!plain(input, ['moodLabel', 'preset'])) fail(400, 'INVALID_REQUEST');
  if (!COHORT_PRESET_IDS.includes(input.preset)) fail(400, 'COHORT_PRESET_INVALID');
  return { moodLabel: cohortMoodMemo(input.moodLabel ?? '', forbidden), preset: input.preset };
}
/**
 * The teacher's groups. Every student who could be placed appears exactly once, in a group or
 * in the basic worksheet. A student without consent or without a chosen emotion can only be in
 * the basic worksheet: nobody is placed by emotion without consent.
 */
export function validateGroupDecision(input, run, { forbidden = [] } = {}) {
  if (!plain(input, ['groups', 'basic'])) fail(400, 'INVALID_REQUEST');
  const included = new Set(run.members?.included ?? []),
    basicOnly = new Set((run.members?.basic ?? []).filter(uid => typeof uid === 'string'));
  if (
    !Array.isArray(input.groups) ||
    !input.groups.length ||
    input.groups.length > COHORT_MAX_GROUPS ||
    !Array.isArray(input.basic ?? [])
  )
    fail(400, 'COHORT_GROUPS_INVALID');
  const placed = new Set(),
    ids = new Set();
  const place = uid => {
    if (typeof uid !== 'string' || placed.has(uid)) fail(400, 'COHORT_GROUPS_INVALID');
    if (basicOnly.has(uid)) fail(409, 'COHORT_MEMBER_NOT_ALLOWED');
    if (!included.has(uid)) fail(400, 'COHORT_GROUPS_INVALID');
    placed.add(uid);
    return uid;
  };
  const groups = input.groups.map((group, index) => {
    if (!plain(group, ['id', 'name', 'members', 'preset'])) fail(400, 'COHORT_GROUPS_INVALID');
    if (typeof group.id !== 'string' || !/^g[1-9]$/.test(group.id) || ids.has(group.id))
      fail(400, 'COHORT_GROUPS_INVALID');
    ids.add(group.id);
    if (!COHORT_PRESET_IDS.includes(group.preset)) fail(400, 'COHORT_PRESET_INVALID');
    if (!Array.isArray(group.members) || !group.members.length)
      fail(400, 'COHORT_GROUP_EMPTY', { groupId: group.id });
    return {
      id: group.id,
      name: cohortGroupName(group.name, index, forbidden),
      members: group.members.map(place),
      preset: group.preset,
    };
  });
  const movedToBasic = (input.basic ?? []).map(place);
  if (placed.size !== included.size) fail(400, 'COHORT_GROUPS_INVALID');
  const names = groups.map(group => group.name);
  if (new Set(names).size !== names.length) fail(400, 'COHORT_GROUP_NAME_DUPLICATE');
  return { groups, basic: [...movedToBasic, ...basicOnly] };
}
const sameSet = (a = [], b = []) =>
  a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
/** Marks what the teacher changed against the AI proposal (or 'teacher' without one). */
export function decisionEdits(kind, decision, proposal) {
  if (kind === 'class') {
    const ai = proposal?.class;
    return {
      source: ai ? 'ai-reviewed' : 'teacher',
      moodLabel: !ai || decision.moodLabel !== ai.moodLabel,
      preset: !ai || decision.preset !== ai.preset,
    };
  }
  const aiGroups = proposal?.groups ?? [];
  return {
    source: aiGroups.length ? 'ai-reviewed' : 'teacher',
    groups: decision.groups.map((group, index) => {
      const ai = aiGroups.find(row => row.id === group.id);
      return {
        id: group.id,
        added: !ai,
        members: !ai || !sameSet(ai.members, group.members),
        preset: !ai || ai.preset !== group.preset,
        name: group.name !== '그룹 ' + (index + 1),
      };
    }),
    removed: aiGroups.filter(row => !decision.groups.some(g => g.id === row.id)).map(r => r.id),
    movedToBasic: decision.basic.filter(uid => aiGroups.some(row => row.members.includes(uid)))
      .length,
  };
}

/** Initial AI 도움 단계 request for a group or class worksheet; the teacher reviews it after. */
export function presetAssist(presetId, base, audience) {
  const preset = COHORT_PRESETS[presetId];
  if (!preset || !['group', 'class'].includes(audience)) fail(400, 'COHORT_PRESET_INVALID');
  if (preset.mode === 'original')
    return { schemaVersion: 2, audience, mode: 'original', purpose: 'unset' };
  return {
    schemaVersion: 2,
    audience,
    mode: 'adapt',
    purpose: 'unset',
    assistLevel: preset.assistLevel,
    targetItemIds: base.items.map(item => item.id),
    lockedTextItemIds: [],
    extraOperations: [],
    options: structuredClone(preset.options),
    designCriteriaAccepted: [],
  };
}

// C34 (2026-12-22): when a student's 감정 학습지 활용 consent ends, a group run forgets which
// emotion group the student was in. Called by the paper consent save (server/staff-firebase.mjs)
// and, for a consent that lapsed without a save (the school year ended), at publish time.
const without = (list, uid) => (Array.isArray(list) ? list.filter(value => value !== uid) : []);
const holds = (list, uid) => Array.isArray(list) && list.includes(uid);
/** The one delivery of the original worksheet that a withdrawn student receives from a run. */
export const cohortLateDeliveryId = runId =>
  'delivery-late-' + createHash('sha256').update(String(runId)).digest('hex').slice(0, 32);
/**
 * Takes a withdrawn student out of a group run. Afterwards the run keeps no link between the
 * student and a group, its mood memo or its common cards; the student is listed with the basic
 * worksheet like anyone who was never placed by emotion. A student who has no worksheet of the
 * run yet also joins `late` and receives the original worksheet the next time a sheet of this
 * run is published. One who already received a copy keeps it. Null when nothing changes.
 */
export function withdrawFromRun(run, uid, { delivered = false } = {}) {
  if (run?.kind !== 'group' || typeof uid !== 'string') return null;
  const linked =
    holds(run.memberUids, uid) ||
    holds(run.members?.included, uid) ||
    (run.proposal?.groups ?? []).some(group => holds(group.members, uid)) ||
    (run.decision?.groups ?? []).some(group => holds(group.members, uid));
  if (!linked) return null;
  const next = structuredClone(run);
  next.memberUids = without(next.memberUids, uid);
  if (holds(next.members?.included, uid) && next.counts) {
    next.counts.included = Math.max(0, (next.counts.included ?? 0) - 1);
    next.counts.consented = Math.max(0, (next.counts.consented ?? 0) - 1);
    next.counts.basic = (next.counts.basic ?? 0) + 1;
  }
  if (next.members) {
    next.members.included = without(next.members.included, uid);
    if (!holds(next.members.basic, uid)) next.members.basic = [...(next.members.basic ?? []), uid];
  }
  for (const group of next.proposal?.groups ?? []) group.members = without(group.members, uid);
  if (next.decision) {
    for (const group of next.decision.groups ?? []) group.members = without(group.members, uid);
    if (!delivered) {
      if (!holds(next.decision.basic, uid))
        next.decision.basic = [...(next.decision.basic ?? []), uid];
      if (!holds(next.late, uid)) next.late = [...(next.late ?? []), uid];
    }
    for (const row of next.worksheets ?? []) {
      const group = next.decision.groups?.find(item => item.id === row.groupId);
      if (group) row.members = group.members.length;
    }
  }
  return next;
}
/** The same for one stored group worksheet: its member list loses the student. */
export function withdrawFromSheet(sheet, uid) {
  if (sheet?.cohort?.kind !== 'group' || !holds(sheet.cohort.members, uid)) return null;
  const next = structuredClone(sheet);
  next.cohort.members = without(next.cohort.members, uid);
  return next;
}

/** What the teacher sees about a run. Student names are added by the caller when needed. */
export function cohortView(run) {
  if (!run) return null;
  return {
    id: run.id,
    kind: run.kind,
    classId: run.classId,
    period: run.period,
    range: { ...run.range },
    revision: run.revision,
    duty: run.duty,
    counts: { ...run.counts },
    sparse: run.sparse === true,
    distribution: run.kind === 'class' ? structuredClone(run.distribution ?? []) : [],
    members:
      run.kind === 'group'
        ? {
            included: [...(run.members?.included ?? [])],
            basic: (run.members?.basic ?? []).filter(uid => typeof uid === 'string'),
          }
        : null,
    proposal: run.proposal ? structuredClone(run.proposal) : null,
    proposalCode: run.proposalCode ?? null,
    decision: run.decision ? structuredClone(run.decision) : null,
    base: run.base
      ? {
          title: run.base.title,
          subject: run.base.subject,
          unit: run.base.unit,
          items: run.base.itemCount,
          points: run.base.points,
        }
      : null,
    worksheets: structuredClone(run.worksheets ?? []),
    createdAt: run.createdAt,
  };
}
