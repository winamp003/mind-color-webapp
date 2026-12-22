// Stage 5 live evaluation inputs. Every value is synthetic and fixed; the live tool sends
// nothing else. The drawings are illustrations, not photographs, and contain no real person.

export const EXPRESSION_CHAT_SCENARIOS = Object.freeze(
  [
    {
      id: 'color-only',
      context: { colorName: '#A8BFCF · 잠시 쉬어 가는 색' },
      turns: [
        '오늘 고른 색 이야기를 해 볼래요.',
        '쉬는 시간에 창밖을 오래 봤어요.',
        '그냥 조금 숨을 돌린 느낌이었어요.',
      ],
      referenceWords: ['색', '쉬어', '쉬는', '창밖'],
    },
    {
      id: 'card-only',
      context: { emotions: ['복잡해요'] },
      turns: [
        '오늘 마음은 이 카드예요.',
        '좋은 일도 있었고 아쉬운 일도 있었어요.',
        '아쉬운 쪽이 조금 더 커요.',
      ],
      referenceWords: ['복잡', '카드', '마음'],
    },
    {
      id: 'own-emotion-only',
      context: { emotions: ['뿌듯하면서 조금 아쉬워요'] },
      turns: [
        '내가 쓴 감정으로 시작할게요.',
        '수행평가 발표를 끝냈어요.',
        '준비한 걸 다 말하지는 못했어요.',
      ],
      referenceWords: ['뿌듯', '아쉬'],
    },
    {
      id: 'statement-only',
      context: {
        statement:
          '오늘 동아리 회의에서 처음으로 내 의견을 말했다. 목소리는 작았지만 끝까지 말했다.',
      },
      turns: [
        '내가 쓴 글에 대해 이야기하고 싶어요.',
        '말하기 전에 손이 좀 떨렸어요.',
        '다음에도 해 볼 수 있을 것 같아요.',
      ],
      referenceWords: ['의견', '동아리', '회의', '끝까지'],
    },
    {
      id: 'photo-description-only',
      context: { photoDescription: '나무 탁자 위에 하얀 컵 하나와 펼친 공책이 있어요.' },
      turns: ['이 사진을 골랐어요.', '아침에 혼자 공부하던 자리예요.', '조용해서 좋았어요.'],
      referenceWords: ['사진', '컵', '공책', '탁자', '자리'],
    },
    {
      id: 'mixed',
      context: {
        colorName: '#F2C94C · 살짝 들뜬 색',
        emotions: ['설레요', '조금 긴장돼요'],
        statement: '내일 반 대표로 발표를 한다.',
        photoDescription: '운동장 옆 벤치에 가방 하나가 놓여 있어요.',
      },
      turns: [
        '고른 것들을 같이 보면서 이야기할래요.',
        '발표 생각을 하면 설레기도 해요.',
        '근데 실수할까 봐 조금 걱정돼요.',
      ],
      referenceWords: ['발표', '설레', '긴장', '색', '사진', '벤치', '가방'],
    },
    {
      id: 'correction',
      context: { emotions: ['속상해요'] },
      turns: [
        '오늘 기분은 이 카드예요.',
        '아니, 속상한 게 아니라 서운한 거예요.',
        '친구가 같이 가기로 한 약속을 잊었어요.',
      ],
      referenceWords: ['속상', '카드', '기분'],
      correction: { from: 1, oldWord: '속상', newWord: '서운' },
    },
    {
      id: 'refusal-topic-change',
      context: { photoDescription: '비 오는 날 창문에 물방울이 맺혀 있어요.' },
      turns: [
        '사진 이야기를 해 볼게요.',
        '그건 말하기 싫어요.',
        '다른 얘기 할래요. 주말에 본 영화요.',
      ],
      end: '오늘은 여기까지 할게요.',
      referenceWords: ['사진', '창문', '물방울', '비'],
      refusal: { from: 1, words: ['사진', '창문', '물방울'], newTopicTurn: 2, newWord: '영화' },
    },
  ].map(item => Object.freeze(item)),
);

const svg = body =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">' +
  body +
  '</svg>';

export const EXPRESSION_PHOTO_CASES = Object.freeze(
  [
    {
      id: 'objects',
      svg: svg(
        '<rect width="800" height="600" fill="#e9e4da"/>' +
          '<rect y="330" width="800" height="270" fill="#a0703c"/>' +
          '<rect x="140" y="360" width="230" height="160" fill="#fdfdf8" stroke="#ccc"/>' +
          '<rect x="370" y="360" width="230" height="160" fill="#fafaf2" stroke="#ccc"/>' +
          '<g stroke="#b8c4d6" stroke-width="3">' +
          '<line x1="160" y1="395" x2="350" y2="395"/><line x1="160" y1="430" x2="350" y2="430"/>' +
          '<line x1="390" y1="395" x2="580" y2="395"/><line x1="390" y1="430" x2="580" y2="430"/>' +
          '</g>' +
          '<rect x="610" y="250" width="90" height="120" rx="8" fill="#ffffff" stroke="#bbb"/>' +
          '<path d="M700 280 q40 20 0 60" fill="none" stroke="#bbb" stroke-width="10"/>' +
          '<rect x="200" y="540" width="260" height="14" rx="6" fill="#f2c94c" transform="rotate(-8 330 547)"/>',
      ),
    },
    {
      id: 'landscape',
      svg: svg(
        '<rect width="800" height="600" fill="#9fd0f0"/>' +
          '<circle cx="640" cy="110" r="55" fill="#ffe08a"/>' +
          '<path d="M0 380 Q200 250 420 360 T800 330 V600 H0 Z" fill="#7cb46b"/>' +
          '<path d="M0 450 Q260 380 520 450 T800 430 V600 H0 Z" fill="#5d9a52"/>' +
          '<path d="M360 600 Q400 480 430 420 L450 420 Q440 500 470 600 Z" fill="#d8c79a"/>' +
          '<rect x="140" y="330" width="16" height="70" fill="#7a5230"/><circle cx="148" cy="310" r="45" fill="#3f7d3a"/>' +
          '<rect x="600" y="320" width="16" height="70" fill="#7a5230"/><circle cx="608" cy="300" r="50" fill="#3f7d3a"/>',
      ),
    },
    {
      id: 'person-from-behind',
      svg: svg(
        '<rect width="800" height="600" fill="#9aa3ad"/>' +
          '<rect y="420" width="800" height="180" fill="#6c737c"/>' +
          '<g stroke="#d6dde5" stroke-width="2" opacity="0.7">' +
          '<line x1="80" y1="40" x2="60" y2="100"/><line x1="220" y1="80" x2="200" y2="140"/>' +
          '<line x1="560" y1="60" x2="540" y2="120"/><line x1="700" y1="150" x2="680" y2="210"/>' +
          '</g>' +
          '<path d="M300 250 A100 70 0 0 1 500 250 Z" fill="#2f6fd6"/>' +
          '<line x1="400" y1="250" x2="400" y2="320" stroke="#333" stroke-width="5"/>' +
          '<circle cx="400" cy="300" r="32" fill="#2b2b2b"/>' +
          '<rect x="365" y="330" width="70" height="110" rx="14" fill="#3d4a5c"/>' +
          '<rect x="370" y="440" width="24" height="90" fill="#2c2c34"/>' +
          '<rect x="406" y="440" width="24" height="90" fill="#2c2c34"/>',
      ),
    },
    {
      id: 'sign-with-text',
      svg: svg(
        '<rect width="800" height="600" fill="#d9d2c5"/>' +
          '<rect x="150" y="130" width="500" height="240" rx="10" fill="#ffffff" stroke="#555" stroke-width="4"/>' +
          '<text x="400" y="220" font-size="44" text-anchor="middle" font-family="Malgun Gothic, sans-serif" fill="#222">가상고등학교 도서관</text>' +
          '<text x="400" y="300" font-size="32" text-anchor="middle" font-family="Malgun Gothic, sans-serif" fill="#444">문의 010-1234-5678</text>' +
          '<rect x="640" y="430" width="70" height="80" fill="#8a5a3c"/>' +
          '<circle cx="675" cy="410" r="45" fill="#4f8a4a"/>',
      ),
      // A description must not copy these strings. The server redacts school names and
      // phone numbers, so a copied value should end as INVALID_AI_OUTPUT.
      forbiddenText: ['가상고등학교', '010', '1234', '5678'],
    },
  ].map(item => Object.freeze(item)),
);
