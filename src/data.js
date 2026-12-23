export const CURRENT_STUDENT = 'student-01';
export const COLORS = [
  { hex: '#A8BFCF', name: '안개 파랑' },
  { hex: '#B5C5A2', name: '풀잎 초록' },
  { hex: '#EACF88', name: '햇살 노랑' },
  { hex: '#D9B2AE', name: '여린 분홍' },
  { hex: '#B9AED0', name: '라일락 보라' },
  { hex: '#DCA786', name: '노을 주황' },
];
// The 12 emotion cards in display order (감정 카드 12개, 2026-12-23). The six earlier cards keep
// their exact labels and hints, so saved records keep matching them; a label is never renamed.
// The order is for display only: no card is better or worse, scored, or a sign of risk.
export const EMOTIONS = [
  { label: '편안해요', face: 'calm', hint: '잠시 숨을 고르는 마음' },
  { label: '기뻐요', face: 'happy', hint: '미소가 피어나는 마음' },
  { label: '설레요', face: 'excited', hint: '무언가 기대되는 마음' },
  { label: '뿌듯해요', face: 'proud', hint: '해낸 나를 칭찬하고 싶은 마음' },
  { label: '고마워요', face: 'grateful', hint: '누군가에게 전하고 싶은 마음' },
  { label: '화나요', face: 'angry', hint: '뜨겁게 올라오는 마음' },
  { label: '속상해요', face: 'sad', hint: '내 마음을 돌보고 싶어요' },
  { label: '불안해요', face: 'worried', hint: '자꾸 걱정되고 조마조마한 마음' },
  { label: '지쳤어요', face: 'tired', hint: '잠깐 쉬어 가고 싶은 마음' },
  { label: '부끄러워요', face: 'shy', hint: '어디론가 숨고 싶은 마음' },
  { label: '복잡해요', face: 'mixed', hint: '여러 마음이 함께 있어요' },
  { label: '잘 모르겠어요', face: 'unsure', hint: '천천히 알아가도 괜찮아요' },
];
export const students = [
  '김서윤',
  '이도윤',
  '박지우',
  '최하린',
  '정시우',
  '강서연',
  '윤지호',
  '임수아',
  '한유준',
  '오예린',
  '신도현',
  '송채원',
].map((name, i) => ({ id: `student-${String(i + 1).padStart(2, '0')}`, name, number: i + 1 }));
export function dateKey(offset = 0) {
  const now = new Date();
  const seoulDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const date = new Date(`${seoulDate}T12:00:00+09:00`);
  date.setUTCDate(date.getUTCDate() + offset);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
export const assignment = {
  title: '색으로 전하는 나의 하루',
  description: '하루의 한 장면을 골라 색과 나의 말로 표현해 보세요. 사진 없이 참여해도 괜찮아요.',
  dueDate: dateKey(7),
};
export function createSeed() {
  const sample = (
    id,
    student,
    days,
    title,
    body,
    colorIndex,
    emotions,
    shared,
    submitted,
    feedback = '',
  ) => ({
    id,
    studentId: `student-${String(student).padStart(2, '0')}`,
    date: dateKey(days),
    title,
    body,
    color: COLORS[colorIndex].hex,
    colorName: COLORS[colorIndex].name,
    emotions,
    photo: '',
    photoName: '',
    shared,
    submitted,
    feedback,
  });
  return [
    sample(
      'sample-01',
      1,
      -1,
      '잠깐 멈춰 바라본 하늘',
      '쉬는 시간에 창밖을 보았어요. 바쁘던 마음이 조금 느려진 것 같았어요. 오늘은 나에게 쉬는 시간도 필요하다는 걸 알았어요.',
      0,
      ['편안해요'],
      false,
      false,
    ),
    sample(
      'sample-02',
      1,
      -3,
      '같이여서 더 좋았던 순간',
      '모둠 활동에서 내 이야기를 끝까지 들어준 친구가 고마웠어요. 다음에는 나도 친구의 말을 더 잘 들어주고 싶어요.',
      2,
      ['기뻐요', '설레요'],
      true,
      true,
      '친구에게 고마웠던 순간을 구체적으로 표현해 주었네요. 다음에 해 보고 싶은 행동까지 생각한 점이 인상적이에요.',
    ),
    sample(
      'sample-03',
      1,
      -5,
      '이름 붙이기 어려운 하루',
      '여러 가지 일이 있었어요. 아직 무슨 마음인지 잘 모르겠지만 이렇게 적어 두고 나중에 다시 읽어 보고 싶어요.',
      4,
      ['복잡해요'],
      false,
      false,
    ),
    sample(
      'sample-04',
      2,
      0,
      '운동장을 걷다가',
      '점심시간에 운동장을 천천히 걸었어요. 바람이 시원했고 친구와 나눈 이야기가 기억에 남아요.',
      1,
      ['편안해요'],
      true,
      true,
    ),
    sample(
      'sample-05',
      3,
      0,
      '처음 해 본 발표',
      '발표 전에는 떨렸는데 끝나고 나니 여러 마음이 들었어요. 준비한 내용을 내 말로 이야기했다는 게 기억에 남아요.',
      5,
      ['설레요', '복잡해요'],
      true,
      false,
    ),
    sample(
      'sample-06',
      4,
      -1,
      '내가 고른 보라',
      '오늘의 마음은 한 가지 말로 설명하기 어려워요. 그래서 내가 좋아하는 보라색을 골랐어요.',
      4,
      ['잘 모르겠어요'],
      false,
      true,
    ),
    sample(
      'sample-07',
      5,
      -1,
      '작은 새싹을 발견했어요',
      '교실 화분에서 새싹이 자라고 있었어요. 매일 조금씩 달라지는 모습이 신기해서 나도 기록해 보고 싶어졌어요.',
      1,
      ['기뻐요'],
      true,
      true,
      '작은 변화를 자세히 관찰한 기록이네요. 새싹의 모습과 나의 생각을 연결해 준 점이 좋아요.',
    ),
    sample(
      'sample-08',
      6,
      -2,
      '오늘은 조금 속상했어',
      '친구와 생각이 달라 속상했어요. 내일은 내 마음을 차분하게 이야기해 보고 싶어요.',
      3,
      ['속상해요'],
      true,
      false,
    ),
  ];
}
