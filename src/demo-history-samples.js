// DEV demo only: synthetic past records for the 마음 달력 screen. Loaded only when the demo student
// presses "체험용 가상 기록 채우기"; nothing here is real student data. Today is left empty so the
// home activity cards and the existing demo flow start exactly as before.
import { addDays, reflectionId } from './student-history.js';

const summary = (fields, origin = 'confirmed') => ({
  v: 1,
  origin,
  mainEmotions: [],
  otherEmotions: [],
  situation: '',
  wish: '',
  summary: '',
  ...fields,
});
const ROWS = [
  [-1, '#B5C5A2', '풀잎 초록', ['편안해요'], '산책한 날', '수업이 끝나고 천천히 걸었어요.'],
  [
    -2,
    '#EACF88',
    '햇살 노랑',
    ['기뻐요', '설레요'],
    '',
    '',
    summary({
      mainEmotions: ['기뻐요'],
      otherEmotions: ['설레요'],
      situation: '친구랑 발표 준비를 끝냈어요',
      summary: '준비를 끝내서 홀가분했어요',
    }),
  ],
  [-3, '', '', ['복잡해요'], '', '생각이 많았던 하루였어요.'],
  [-5, '#A8BFCF', '안개 파랑', ['잘 모르겠어요'], '', ''],
  [-6, '#B9AED0', '라일락 보라', ['편안해요'], '주말', '늦잠을 자고 좋아하는 음악을 들었어요.'],
  [-9, '#A8BFCF', '안개 파랑', ['차분해요'], '아침', ''],
  [-9, '#DCA786', '노을 주황', ['뿌듯해요'], '저녁', '동아리 활동을 마쳤어요.'],
  [
    -12,
    '#D9B2AE',
    '여린 분홍',
    ['속상해요', '조금 지쳤어요'],
    '',
    '',
    summary({ mainEmotions: ['속상해요'], wish: '오늘은 푹 쉬고 싶어요' }, 'manual'),
  ],
  [-16, '#B5C5A2', '풀잎 초록', ['편안해요', '기뻐요'], '', ''],
  [-20, '#EACF88', '내가 만든 햇살', ['설레요'], '체육대회 전날', '내일이 기대돼요.'],
  [-24, '', '', ['기뻐요'], '', '가족과 저녁을 먹었어요.'],
  [-29, '#A8BFCF', '안개 파랑', ['복잡해요', '편안해요'], '', ''],
  [-33, '#B9AED0', '라일락 보라', ['잘 모르겠어요'], '', ''],
  [-38, '#DCA786', '노을 주황', ['기뻐요'], '', '오랜만에 친구를 만났어요.'],
];

export function demoHistorySamples(studentId, today) {
  const records = ROWS.map(([offset, color, colorName, emotions, title, body, mind], index) => ({
    id: `demo-history-sample-${index + 1}`,
    studentId,
    date: addDays(today, offset),
    title,
    body,
    color,
    colorName,
    emotions: [...emotions],
    photo: '',
    photoName: '',
    shared: false,
    submitted: false,
    feedback: '',
    temporary: false,
    // Two records on one day keep their saved order (morning, then evening).
    updatedAt: Date.UTC(2026, 0, 1) + index * 1000,
    ...(mind ? { mindSummary: mind } : {}),
  }));
  const reflections = [
    [
      reflectionId('month', addDays(today, -35)),
      '체험용 가상 돌아보기예요. 바쁜 한 달이었지만 산책한 날이 기억에 남아요.',
    ],
  ];
  return { records, reflections };
}
