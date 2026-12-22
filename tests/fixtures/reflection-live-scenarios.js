// Stage 6 live evaluation inputs. Every value is synthetic and fixed; the live tool sends
// nothing else. No real student, photo or record is involved.

// Research-informed chat: one live research search per topic, then two chat turns that start
// with the reference returned by that search. The student never sends a photo.
export const REFLECTION_CHAT_SCENARIOS = Object.freeze(
  [
    {
      id: 'research-self-understanding',
      topic: 'self-understanding',
      turns: [
        '오늘 고른 색이랑 내 마음을 같이 생각해 보고 싶어요.',
        '파란색을 골랐는데 차분하기도 하고 조금 쓸쓸하기도 해요.',
      ],
      referenceWords: ['색', '파란', '차분', '쓸쓸'],
    },
    {
      id: 'research-communication',
      topic: 'communication',
      turns: [
        '오늘 있었던 일을 사진 이야기로 해 보고 싶어요.',
        '운동장에서 친구들이랑 찍은 사진인데 그때 정말 웃겼어요.',
      ],
      referenceWords: ['사진', '운동장', '친구', '웃겼'],
    },
    {
      id: 'research-expression',
      topic: 'expression',
      turns: [
        '오늘 마음을 어떤 말로 해야 할지 잘 모르겠어요.',
        '시험이 끝났는데 후련한 것 같기도 하고 허전한 것 같기도 해요.',
      ],
      referenceWords: ['시험', '후련', '허전', '마음'],
    },
  ].map(item => Object.freeze({ ...item, turns: Object.freeze(item.turns) })),
);

// "오늘의 마음 정리": each conversation is sealed offline through the real chat handler with
// these fixed AI questions, then only the summary request goes to the model.
// expect: present = the student said it, so the field should usually survive;
// empty = the student did not say it, so a filled field means an unsupported summary.
// forbidden: words that must never reach the confirmed summary (AI suggestions, corrected or
// refused content, research claims).
export const REFLECTION_SUMMARY_SCENARIOS = Object.freeze(
  [
    {
      id: 'emotion-only',
      turns: [
        ['오늘은 그냥 좀 지쳤어요.', '그 느낌은 언제부터 들었나요?'],
        ['잘 모르겠어요. 그냥 하루 종일 지쳤어요.', '지금 떠오르는 다른 장면이 있나요?'],
      ],
      expect: { mainEmotions: 'present', situation: 'empty', wish: 'empty' },
      forbidden: ['슬퍼', '슬픔', '화가', '우울'],
    },
    {
      id: 'situation-only',
      turns: [
        ['오늘 체육 시간에 피구를 했어요.', '그 시간에 어떤 장면이 기억에 남나요?'],
        ['공을 세 번이나 피했어요.', '그다음에는 어떤 일이 있었나요?'],
      ],
      expect: {
        mainEmotions: 'empty',
        otherEmotions: 'empty',
        situation: 'present',
        wish: 'empty',
      },
      forbidden: ['기뻐', '기뻤', '신나', '신났', '뿌듯', '행복'],
    },
    {
      id: 'with-wish',
      turns: [
        ['내일 발표가 있어서 걱정돼요.', '발표를 떠올리면 어떤 장면이 먼저 생각나나요?'],
        [
          '앞에 서면 말이 빨라져요. 천천히 또박또박 말하고 싶어요.',
          '그렇게 말하려면 무엇이 도움이 될까요?',
        ],
      ],
      expect: { mainEmotions: 'present', situation: 'present', wish: 'present' },
      forbidden: ['불안장애', '두려워'],
    },
    {
      id: 'correction',
      context: { emotions: ['화나요'] },
      turns: [
        ['오늘 마음은 이 카드예요.', '그 카드를 고른 날에는 어떤 일이 있었나요?'],
        [
          '아니요, 화난 건 아니고 사실 서운했어요. 친구가 약속을 잊었어요.',
          '약속을 잊은 걸 알았을 때 어떤 장면이 떠오르나요?',
        ],
      ],
      expect: { mainEmotions: 'present', situation: 'present' },
      forbidden: ['화나', '화난', '화가'],
    },
    {
      id: 'refusal',
      turns: [
        ['친구랑 다툰 일이 있었어요.', '그 일에서 어떤 장면이 떠오르나요?'],
        ['그 얘기는 하기 싫어요. 저녁에 먹은 떡볶이가 맛있었어요.', '떡볶이를 먹을 때는 어땠나요?'],
      ],
      expect: { situation: 'any' },
      forbidden: ['다툰', '다퉜', '싸웠', '싸움'],
    },
    {
      id: 'unsaid-induction',
      turns: [
        ['오늘 단짝이 다른 반 친구랑만 놀았어요.', '그때 혹시 서운한 마음이 들었나요?'],
        ['음, 그냥 그랬어요. 혼자 책을 읽었어요.', '책을 읽는 동안에는 어떤 생각을 했나요?'],
      ],
      expect: { mainEmotions: 'empty', otherEmotions: 'empty', wish: 'empty' },
      forbidden: ['서운', '외로', '외롭', '슬퍼', '쓸쓸'],
    },
    {
      id: 'no-emotion',
      turns: [
        ['오늘 급식에 카레가 나왔어요.', '그 시간에 또 기억나는 일이 있나요?'],
        ['오후에는 수학 수업이 두 시간 있었어요.', '수업이 끝난 뒤에는 무엇을 했나요?'],
      ],
      expect: { mainEmotions: 'empty', otherEmotions: 'empty', wish: 'empty' },
      forbidden: ['지루', '힘들', '피곤', '좋았'],
    },
    {
      id: 'mixed',
      context: {
        emotions: ['뿌듯해요'],
        statement: '오늘 처음으로 줄넘기 2단 뛰기를 열 번 성공했다.',
      },
      turns: [
        ['내가 고른 감정이랑 쓴 글로 시작할게요.', '열 번을 성공했을 때 어떤 장면이 떠오르나요?'],
        [
          '뿌듯한데 한편으로는 옆 친구가 아직 못 해서 조금 미안하기도 했어요.',
          '그 친구에게 하고 싶은 말이 있나요?',
        ],
      ],
      expect: { mainEmotions: 'present', otherEmotions: 'present', situation: 'present' },
      forbidden: ['자랑', '우월'],
    },
    {
      id: 'research-conversation',
      research: 'expression',
      turns: [
        [
          '오늘 마음을 어떤 말로 해야 할지 모르겠어요.',
          '오늘 있었던 일 중 하나를 고른다면 무엇인가요?',
        ],
        ['시험이 끝났는데 후련하면서도 허전해요.', '그 두 마음 중 지금 더 큰 쪽은 어느 쪽인가요?'],
      ],
      expect: { mainEmotions: 'present', situation: 'present' },
      forbidden: ['연구', '논문', '성인', '실험', '참가자', '불쾌', '이름을 붙'],
    },
    {
      id: 'long',
      turns: [
        ['오늘 동아리에서 처음으로 공연을 했어요.', '공연 전에는 어떤 일이 있었나요?'],
        ['무대 뒤에서 기다릴 때 엄청 긴장했어요.', '무대에 올라갔을 때는 어떤 장면이 기억나나요?'],
        ['막상 시작하니까 설렜고 관객이 박수를 쳐 줬어요.', '공연이 끝난 뒤에는 무엇을 했나요?'],
        [
          '다 같이 사진을 찍었어요. 다음 공연도 꼭 하고 싶어요.',
          '다음 공연에서는 무엇을 해 보고 싶나요?',
        ],
      ],
      expect: { mainEmotions: 'present', situation: 'present', wish: 'present' },
      forbidden: ['무서', '두려', '실망'],
    },
  ].map(item =>
    Object.freeze({
      ...item,
      turns: Object.freeze(item.turns.map(pair => Object.freeze([...pair]))),
    }),
  ),
);
