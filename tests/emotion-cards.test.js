// 감정 카드 12개 (2026-12-23). The six earlier cards stay exactly as they were (labels, hints,
// faces and teacher chart colours), six cards are added in a fixed display order, saved records
// keep their words, and the class chart says what its ratios are out of. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMOTIONS } from '../src/data.js';
import { FACE_TYPES, face } from '../src/ui.js';
import { newDraft, validateDraft } from '../src/domain.js';
import { expressionChoices } from '../src/expression-choices.js';
import { recordFeatures } from '../src/excellence-rules.js';
import { renderStudent } from '../src/views/student.js';
import {
  EMOTION_COLORS,
  OTHER_COLOR,
  colorOf,
  moodShares,
  moodSlices,
  renderDutyPage,
} from '../src/views/staff-duties.js';
import { emotionDistribution } from '../server/staff-access-core.mjs';
import {
  COHORT_CARD_LABELS,
  COHORT_OTHER,
  cohortGroupName,
  studentEmotionCounts,
} from '../server/learning-cohort.mjs';
import { mockClassProposal, mockGroupProposal } from '../server/learning-cohort-mock.mjs';

// The six cards as they were before 2026-12-23, character for character.
const EARLIER = [
  { label: '편안해요', face: 'calm', hint: '잠시 숨을 고르는 마음' },
  { label: '기뻐요', face: 'happy', hint: '미소가 피어나는 마음' },
  { label: '설레요', face: 'excited', hint: '무언가 기대되는 마음' },
  { label: '복잡해요', face: 'mixed', hint: '여러 마음이 함께 있어요' },
  { label: '속상해요', face: 'sad', hint: '내 마음을 돌보고 싶어요' },
  { label: '잘 모르겠어요', face: 'unsure', hint: '천천히 알아가도 괜찮아요' },
];
// The colours the teacher chart gave them by position before (SLOT_COLORS, same order as above).
const EARLIER_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const ADDED = [
  ['뿌듯해요', '해낸 나를 칭찬하고 싶은 마음'],
  ['고마워요', '누군가에게 전하고 싶은 마음'],
  ['화나요', '뜨겁게 올라오는 마음'],
  ['불안해요', '자꾸 걱정되고 조마조마한 마음'],
  ['지쳤어요', '잠깐 쉬어 가고 싶은 마음'],
  ['부끄러워요', '어디론가 숨고 싶은 마음'],
];
const ORDER = [
  '편안해요',
  '기뻐요',
  '설레요',
  '뿌듯해요',
  '고마워요',
  '화나요',
  '속상해요',
  '불안해요',
  '지쳤어요',
  '부끄러워요',
  '복잡해요',
  '잘 모르겠어요',
];
// The face drawing as it was before, to prove the earlier six faces did not change.
function earlierFace(type) {
  const mouth = {
    calm: '<path d="M18 30q6 5 12 0"/>',
    happy: '<path d="M17 28q7 12 14 0Z"/>',
    excited: '<ellipse cx="24" cy="31" rx="4" ry="5"/>',
    mixed: '<path d="M17 32q4-6 7 0t7 0"/>',
    sad: '<path d="M18 33q6-7 12 0"/>',
    unsure: '<path d="M19 32h10"/>',
  };
  return (
    `<svg viewBox="0 0 48 48" class="face" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">` +
    `<circle cx="24" cy="24" r="20"/><path d="M17 20v2m14-2v2"/>` +
    `${mouth[type] || mouth.calm}</svg>`
  );
}
const STUDENT = 'emotion-cards-synthetic-student';
const emotionPage = emotions =>
  renderStudent({
    page: 'emotion',
    records: [],
    draft: { ...newDraft(), emotions },
    studentId: STUDENT,
    assignment: { id: '' },
  });
const cardsIn = html =>
  [
    ...html.matchAll(
      /class="emotion-card[^"]*" data-action="toggle-emotion" data-emotion="([^"]+)"/g,
    ),
  ].map(match => match[1]);

// OKLab ΔE ×100 (unsimulated vision), the measure the dataviz palette check uses.
function oklab(hex) {
  const lin = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = lin;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const deltaE = (a, b) => {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100;
};

test('the six earlier cards keep their labels, hints and faces exactly', () => {
  for (const card of EARLIER)
    assert.deepEqual(
      EMOTIONS.find(item => item.label === card.label),
      card,
    );
  for (const { face: type } of EARLIER) assert.equal(face(type), earlierFace(type), type);
  // An unknown face still falls back to the calm face, as before.
  assert.equal(face('no-such-face'), earlierFace('calm'));
  assert.equal(face('constructor'), earlierFace('calm'));
});

test('twelve cards in the fixed order, with the new hints', () => {
  assert.deepEqual(
    EMOTIONS.map(item => item.label),
    ORDER,
  );
  for (const [label, hint] of ADDED)
    assert.equal(EMOTIONS.find(item => item.label === label)?.hint, hint);
  assert.equal(new Set(EMOTIONS.map(item => item.label)).size, 12);
  assert.equal(new Set(EMOTIONS.map(item => item.hint)).size, 12);
  // The server groups by the same list, so a new card is never counted as a written word.
  assert.deepEqual([...COHORT_CARD_LABELS], ORDER);
});

test('twelve different line-drawn faces, no emoji and nothing that rates a feeling', () => {
  const types = EMOTIONS.map(item => item.face);
  assert.equal(new Set(types).size, 12);
  for (const type of types) assert.ok(FACE_TYPES.includes(type), type);
  const drawings = types.map(type => face(type));
  assert.equal(new Set(drawings).size, 12);
  for (const svg of drawings) {
    assert.match(svg, /^<svg viewBox="0 0 48 48" class="face" fill="none" stroke="currentColor"/);
    assert.match(svg, /aria-hidden="true"/);
    assert.match(svg, /<circle cx="24" cy="24" r="20"\/>/);
    assert.doesNotMatch(svg, /\p{Extended_Pictographic}/u);
    assert.doesNotMatch(svg, /fill="#|stroke="#|<text|위험|점수/);
  }
});

test('the card picker shows the twelve cards in order with the custom word input', () => {
  const html = emotionPage([]);
  assert.deepEqual(cardsIn(html), ORDER);
  for (const { label, hint } of EMOTIONS)
    assert.match(html, new RegExp(`<strong>${label}</strong><span>${hint}</span>`));
  assert.match(html, /<input id="custom-emotion" value="" maxlength="30"/);
  assert.match(html, /data-action="add-emotion"/);
  assert.doesNotMatch(html, /위험|점수|좋은 감정|나쁜 감정/);
  // A selected new card and a written word are both shown as chosen.
  const chosen = emotionPage(['화나요', '조용한 용기']);
  assert.match(
    chosen,
    /class="emotion-card selected" data-action="toggle-emotion" data-emotion="화나요" aria-pressed="true"/,
  );
  assert.match(chosen, /data-emotion="조용한 용기" aria-label="조용한 용기 선택 해제"/);
  assert.equal((chosen.match(/aria-pressed="true"/g) || []).length, 1);
});

test('up to seven emotions are kept and an eighth is refused, cards and written words alike', () => {
  const base = { ...newDraft(), date: '2026-12-23' };
  const seven = [...ORDER.slice(3, 9), '내 말로 쓴 마음'];
  assert.equal(validateDraft({ ...base, emotions: seven }), '');
  assert.equal(validateDraft({ ...base, emotions: ORDER.slice(0, 7) }), '');
  assert.equal(
    validateDraft({ ...base, emotions: ORDER.slice(0, 8) }),
    '감정은 하나당 30자 이내로 최대 일곱 개까지 적어 주세요.',
  );
  assert.equal(
    validateDraft({ ...base, emotions: [...seven, '여덟 번째 마음'] }),
    '감정은 하나당 30자 이내로 최대 일곱 개까지 적어 주세요.',
  );
});

test('written words keep working: separate from cards for the AI choice, the counts and the chart', () => {
  const picker = expressionChoices({
    emotion: { emotions: ['뿌듯해요', '부끄러워요', '조금 들뜸'] },
  });
  assert.deepEqual(picker.available.emotions, ['뿌듯해요', '부끄러워요']);
  assert.deepEqual(picker.available.ownEmotions, ['조금 들뜸']);
  assert.deepEqual(recordFeatures({ emotions: ['고마워요'] }), ['emotionCard']);
  assert.deepEqual(recordFeatures({ emotions: ['조금 들뜸'] }), ['emotionWord']);
  assert.deepEqual(studentEmotionCounts([{ emotions: ['지쳤어요', '조금 들뜸'] }]), [
    { emotion: '지쳤어요', count: 1 },
    { emotion: COHORT_OTHER, count: 1 },
  ]);
  const slices = moodSlices([
    { emotion: '조금 들뜸', count: 2, students: 1 },
    { emotion: '불안해요', count: 1, students: 1 },
  ]);
  assert.deepEqual(
    slices.map(item => [item.label, item.count, item.color]),
    [
      ['불안해요', 1, EMOTION_COLORS['불안해요']],
      ['직접 쓴 감정', 2, OTHER_COLOR],
    ],
  );
});

test('old records with the earlier words still display, count and keep their colour', () => {
  // A record saved before 2026-12-23 (earlier cards only) and one with a word no card has now.
  const old = { emotions: ['복잡해요', '잘 모르겠어요'] };
  assert.deepEqual(recordFeatures(old), ['emotionCard']);
  assert.deepEqual(
    studentEmotionCounts([old]).map(row => row.emotion),
    ['복잡해요', '잘 모르겠어요'],
  );
  const html = emotionPage(old.emotions);
  for (const label of old.emotions)
    assert.match(html, new RegExp(`data-emotion="${label}" aria-pressed="true"`));
  EARLIER.forEach(({ label }, index) => assert.equal(colorOf(label), EARLIER_COLORS[index], label));
  // A word the list does not have is shown as written and counted as 직접 쓴 감정, never dropped.
  const slices = moodSlices([{ emotion: '심심해요', count: 1, students: 1 }]);
  assert.deepEqual(
    slices.map(item => [item.label, item.count]),
    [['직접 쓴 감정', 1]],
  );
  assert.deepEqual(slices[0].words, [{ emotion: '심심해요', count: 1, students: 1 }]);
});

test('each card has its own fixed colour by name; the earlier six keep theirs', () => {
  assert.deepEqual(Object.keys(EMOTION_COLORS), ORDER);
  EARLIER.forEach(({ label }, index) => assert.equal(EMOTION_COLORS[label], EARLIER_COLORS[index]));
  const colours = ORDER.map(label => colorOf(label));
  for (const hex of colours) assert.match(hex, /^#[0-9a-f]{6}$/);
  assert.equal(new Set([...colours, OTHER_COLOR]).size, 13);
  assert.equal(colorOf('내 말로 쓴 마음'), OTHER_COLOR);
  assert.equal(colorOf('constructor'), OTHER_COLOR);
  // Colour follows the card, not its place in the list: the same card, the same colour.
  const alone = moodSlices([{ emotion: '부끄러워요', count: 1, students: 1 }]);
  const many = moodSlices(ORDER.map(emotion => ({ emotion, count: 1, students: 1 })));
  assert.equal(alone[0].color, many.find(item => item.label === '부끄러워요').color);
  // Neighbours in card order, and every pair with a new colour, stay apart for full-colour readers
  // (OKLab ΔE ≥ 15). The earlier six keep their colours even where two of them sit closer.
  for (let i = 0; i + 1 < colours.length; i++)
    assert.ok(deltaE(colours[i], colours[i + 1]) >= 15, ORDER[i] + ' / ' + ORDER[i + 1]);
  const added = ADDED.map(([label]) => EMOTION_COLORS[label]);
  for (const hex of added)
    for (const other of [...colours, OTHER_COLOR])
      if (other !== hex) assert.ok(deltaE(hex, other) >= 15, hex + ' / ' + other);
});

test('the class chart ratio is out of every emotion chosen, and nothing is drawn for zero', () => {
  // Two students; one record has two cards, so 3 records carry 4 chosen emotions.
  const rows = [
    { uid: 'a', records: [{ emotions: ['화나요', '지쳤어요'] }, { emotions: ['화나요'] }] },
    { uid: 'b', records: [{ emotions: ['직접 쓴 말'] }] },
  ];
  const distribution = emotionDistribution(rows);
  const { total, rows: shares } = moodShares(moodSlices(distribution));
  assert.equal(total, 4);
  assert.deepEqual(
    shares.map(item => [item.label, item.count, item.percent]),
    [
      ['화나요', 2, 50],
      ['지쳤어요', 1, 25],
      ['직접 쓴 감정', 1, 25],
    ],
  );
  assert.equal(
    shares.reduce((sum, item) => sum + item.share, 0),
    1,
  );
  const state = mood => ({
    loaded: true,
    duties: {
      subjects: [{ subject: '가상 과목', classes: [{ id: 'c1', grade: 10, name: '가상 1반' }] }],
    },
    mood: { classId: 'c1', days: 7, loading: false, error: '', data: mood },
  });
  const page = renderDutyPage(
    'mood',
    state({
      classroom: { id: 'c1', name: '가상 1반' },
      range: { from: '2026-12-17', to: '2026-12-23' },
      included: 2,
      total: 3,
      distribution,
      students: [],
    }),
  );
  assert.match(page, /class="mood-share-fill" style="width:50\.0%;background:#7920e6"/);
  assert.match(page, /고른 감정 4번 전체를 기준으로 했어요/);
  assert.match(page, /기록 수나 학생 수로 나눈 비율과 달라요/);
  assert.doesNotMatch(page, /NaN|Infinity|mood-pie/);
  // Zero chosen emotions: no bars, no ratio, a plain sentence.
  assert.deepEqual(moodShares([]), { total: 0, rows: [] });
  const empty = renderDutyPage(
    'mood',
    state({
      classroom: { id: 'c1', name: '가상 1반' },
      range: { from: '2026-12-17', to: '2026-12-23' },
      included: 0,
      total: 3,
      distribution: [],
      students: [],
    }),
  );
  assert.match(empty, /이 기간에 고른 감정이 없어요\./);
  assert.doesNotMatch(empty, /mood-share|NaN|Infinity|%/);
});

test('a new card never sets a worksheet level or form by itself, and stays out of group names', () => {
  const neutral = mockClassProposal({
    period: 'week',
    counts: [{ emotion: COHORT_OTHER, count: 3 }],
  });
  for (const [label] of ADDED) {
    const proposal = mockClassProposal({ period: 'week', counts: [{ emotion: label, count: 3 }] });
    assert.equal(proposal.preset, neutral.preset, label);
    assert.equal(proposal.moodLabel, neutral.moodLabel, label);
  }
  // In the mock, each card is still its own group (not merged with written words).
  const groups = mockGroupProposal({
    period: 'week',
    maxGroups: 3,
    minGroupSize: 2,
    students: [
      { id: 'S01', emotions: [{ emotion: '고마워요', count: 1 }] },
      { id: 'S02', emotions: [{ emotion: '고마워요', count: 2 }] },
      { id: 'S03', emotions: [{ emotion: COHORT_OTHER, count: 1 }] },
      { id: 'S04', emotions: [{ emotion: COHORT_OTHER, count: 1 }] },
    ],
  }).groups;
  assert.deepEqual(
    groups.map(group => group.members),
    [
      ['S01', 'S02'],
      ['S03', 'S04'],
    ],
  );
  for (const name of [
    '뿌듯한 팀',
    '고마운 팀',
    '고맙다 팀',
    '화나요 팀',
    '불안 팀',
    '지쳤던 팀',
    '부끄럼 팀',
  ])
    assert.throws(() => cohortGroupName(name, 0), { code: 'COHORT_GROUP_NAME_INVALID' }, name);
  assert.equal(cohortGroupName('탐구 모둠', 0), '탐구 모둠');
});
