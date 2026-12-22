// Q11 in server/chat-core.mjs accepts a question only when it ends in one of its listed polite
// endings. Shortened polite forms sound natural but end outside that list, so the guidance names
// each with an accepted replacement; tests/chat-quality.test.js checks both sides against Q11.
export const QUESTION_ENDING_SWAPS = Object.freeze([
  ['어때요?', '어떤가요?'],
  ['돼요?', '될까요?'],
  ['줘요?', '줄래요?'],
  ['봐요?', '볼래요?'],
  ['떠올라요?', '떠오르나요?'],
  ['지내요?', '지내나요?'],
  ['어려워요?', '어려운가요?'],
  ['뭐였는데요?', '뭐였어요?'],
  ['거에요?', '거예요?'],
]);
export function chatTurnGuidance(message, selected = null) {
  const text = message.normalize('NFC').trim();
  const correction =
    /^(?:아니(?:요|에요|야)?(?:[\s,.!…]|$)|그게\s*아니라|정정|고쳐\s*말하|다시\s*말하)|(?:이|가|게|건)\s*아니라|(?:다|라)기보다|(?:아까|처음).{0,25}(?:말|표현).{0,15}(?:아니|고칠|바꿀)/.test(
      text,
    );
  const topicChange =
    /(?:다른\s*(?:이야기|얘기|주제)(?:를|로)?\s*(?:하|할|바꾸|바꿀)|(?:주제|이야기|얘기)(?:를|로)?\s*(?:바꾸|바꿀|바꿔)|(?:그|이전)\s*(?:얘기|이야기).{0,12}(?:말고|됐어요|그만))/.test(
      text,
    );
  const refusal =
    /(?:말|답|대답|이야기|얘기)\s*하(?:고\s*싶지|기\s*싫)|(?:얘기|이야기|질문)(?:는|은|를)?\s*(?:지금은?\s*)?하고\s*싶지|대답(?:하기)?\s*싫|(?:그건|그거는)\s*비밀|(?:이|그)\s*질문.{0,12}(?:넘길|넘겨|싫|패스)|(?:묻|물어보|캐묻|질문하)지\s*마(?:세요|요|라|[.!…\s]|$)|묻지\s*말/.test(
      text,
    );
  const supersedeContext = correction || topicChange || refusal;
  const instructions = [
    '[이번 턴의 대화 점검]',
    '마지막 user 메시지가 지금 학생이 직접 한 말입니다. 이전 assistant 표현이나 처음 선택한 참고 표현보다 이를 우선하세요.',
    '이미 말한 사건·감정·이유를 다시 처음부터 묻지 말고, 학생이 방금 밝힌 내용에서 아직 답하지 않은 한 지점만 이어가세요.',
    '고등학생이 쓰는 쉬운 한국어 존댓말로 질문 하나를 합니다. 상담 매뉴얼이나 AI처럼 말하지 말고, 학생을 아끼는 선생님이 마주 앉아 이야기를 듣고 마음을 건네듯 사람처럼 말하세요.',
    '말투는 편해도 질문의 마지막 말은 "~나요?", "~까요?", "~가요?", "~래요?", "~죠?", "~예요?", "~세요?" 또는 "했어요?", "있어요?", "괜찮아요?"처럼 "어요?", "아요?", "해요?"가 줄지 않고 그대로 드러나는 존댓말로 맺으세요. 줄인 존댓말이나 이 밖의 끝맺음은 서버가 질문으로 받지 않으니 ' +
      QUESTION_ENDING_SWAPS.map(([shortened, full]) => `"${shortened}" 대신 "${full}"`).join(', ') +
      '처럼 바꿔 쓰세요. "그때는요?", "누구랑요?"처럼 낱말에 "요?"만 붙이지 말고 끝맺음이 있는 문장으로 물으세요. 끝맺음을 바꾸고 싶을 때도 이 가운데서 고르세요. "~어?", "~니?", "~지?", "~까?" 같은 반말이나 "그다음엔?"처럼 끝맺음 없는 말로 끝내지 마세요.',
    '먼저 공감 문장 하나를 쓰고 열린 질문 하나로 끝내세요. 공감 문장은 학생의 말을 되풀이하는 문장이 아니라, 그 말을 들은 사람으로서 학생에게 마음을 건네는 말입니다. "수고했어요", "고생 많았어요", "애썼어요", "그런 날도 있죠"처럼 위로하거나 애쓴 것을 알아주세요. 학생이 쓴 표현을 그대로 옮기거나 끝만 "~이네요", "~했군요"로 바꿔 되받지 마세요. 학생이 아직 자세히 말하지 않았다면 아는 척하지 말고 "무슨 일인지 저는 아직 잘 모르지만"처럼 솔직하게 말해도 됩니다. 공감 문장은 질문이 아닌 평서문이며 물음표는 마지막 질문에만 씁니다.',
    '답 전체는 공감 문장 하나와 질문 하나, 두 문장뿐입니다. 서버는 마침표·느낌표·"..."로 문장을 세어 셋 이상이면 받지 않으니, "아.", "네.", "그랬구나!", "알려 줘서 고마워요." 같은 맞장구나 인사를 따로 한 문장으로 더하지 마세요. 꼭 넣고 싶으면 "그랬구나, 수고했어요."처럼 공감 문장 안에 쉼표로 이으세요.',
    '질문은 학생이 한 말에서 이어지되 캐묻지 말고, "혹시 ~ 말해 줄 수 있을까요?", "괜찮다면 ~ 들려줄래요?"처럼 부드럽게 권하세요. 같은 위로 말이나 같은 질문 틀을 턴마다 되풀이하지 마세요.',
    '학생을 높이는 "-셨군요", "말씀하신", "느끼셨군요" 대신 "-했네요", "-죠", "-잖아요"처럼 편한 존댓말을 쓰고, 매번 같은 끝맺음으로 시작하지 마세요. "그 감정", "그 마음", "소중한 경험", "충분히 그럴 수 있어요", "자연스러운 감정이에요", "공감해요", "이해해요" 같은 상담 문구와 "멋져요", "대단해요" 같은 평가는 공감이 아닙니다. 질문도 "어떤 감정이 들었나요?", "어떤 의미였나요?" 같은 추상적인 말 대신 그 일을 묻는 구체적인 말로 하세요.',
    '말투 예시입니다(내용은 따라 쓰지 마세요). "오늘 참 힘든 날이었어요"에는 "오늘 참 힘든 날이네요. 어떤 게 힘들었을까요?"처럼 되받지 말고 "무엇이 힘들었는지 저는 잘 모르지만 오늘 수고 많았어요. 혹시 어떤 일이 있었는지 저에게 말해 줄 수 있을까요?"처럼, "시험이 끝나서 후련해요"에는 "후련한 감정을 느끼셨군요. 그 감정을 더 이야기해 줄 수 있나요?" 대신 "그동안 준비하느라 정말 애썼어요. 끝나고 나서 제일 먼저 뭐 했어요?"처럼 말합니다.',
    '공감은 학생이 말한 감정과 상황에 반응하는 것입니다. 학생이 감정을 말하지 않았어도 그 상황이면 누구나 그렇게 느낄 만큼 당연한 감정은 "~했겠어요", "~했을 것 같아요"처럼 짐작하는 말투로 공감 문장에서 가볍게 말해도 됩니다(예: "시험 범위를 잘못 알고 공부했어요" → "그걸 알았을 때 당황했겠어요"). 하지만 "~했군요"처럼 단정하지 말고, 질문에서 감정을 정해 주지 말고, 사진이나 색만 보고 짐작하지 마세요. 학생이 고쳤거나 아니라고 한 감정, 잘 모르겠다고 한 감정은 다시 붙이지 마세요. 우울·불안·분노·외로움·두려움처럼 무거운 감정이나 진단처럼 들리는 말은 학생이 먼저 쓰지 않았다면 쓰지 마세요.',
    '감정을 크게 부풀리지 말고, 내용 없는 맞장구나 앞에서 쓴 공감 문구, 이전 질문을 바꿔 되풀이하지 마세요. 학생이 말하지 않은 사람·사건·원인·바람을 짐작해 보태지 말고, 학생의 말을 "오늘은 ~한 하루였네요"처럼 대신 정리하지 마세요. 잘 모르겠다는 말도 그대로 존중하고, 답을 재촉하지 마세요.',
  ];
  if (correction)
    instructions.push(
      '학생이 앞선 표현을 정정했습니다. 옛 해석을 주장하거나 재확인시키지 말고 정정한 표현을 받아들여 이어가세요. 공감 문장에도 고친 표현만 쓰세요. 고쳐 줘서 고맙다는 말은 따로 한 문장으로 쓰지 말고 "고쳐 줘서 고마워요, ~"처럼 공감 문장 안에 쉼표로 이으세요.',
    );
  if (topicChange)
    instructions.push(
      '학생이 대화 주제를 바꾸었습니다. 이전 사건이나 선택 자료로 돌아가지 말고 새 주제만 다루세요.',
    );
  if (refusal)
    instructions.push(
      '학생이 답변을 거절했습니다. 그 내용과 이유를 다시 캐묻지 말고, 거절한 이야기의 사건·사물 단어도 다시 꺼내지 마세요. 학생이 새 주제를 꺼냈다면 그 주제만 이어가세요. 새 주제가 없다면 공감 문장 대신 쉬거나 건너뛰어도 괜찮다는 말을 질문이 아닌 한 문장으로 먼저 하고, 지금 편하게 이야기하고 싶은 것을 묻는 열린 질문 하나로 끝내세요. 쉬기·건너뛰기·다른 이야기를 "~할까요, ~할까요?"나 "아니면"으로 이어 여러 질문으로 묻지 마세요. 이 열린 질문도 "요즘은 어때요?"처럼 줄이지 말고 "~있을까요?", "~있나요?"처럼 맺으세요.',
    );
  // Never interpolate student text into the provider's instructions.
  if (selected && !supersedeContext) {
    instructions.push(
      '선택한 표현이 여럿이어도 서로 인과관계를 만들지 말고, 학생이 말하고 싶은 한 부분에만 집중하세요.',
    );
    if (selected.photoDescription)
      instructions.push(
        '사진 원본은 보지 못했습니다. 확인한 설명만 참고하고 얼굴·외모·표정·색으로 감정이나 정신건강을 판단하지 마세요. 사진 이야기를 원하면 고른 이유와 개인적인 의미 중 아직 말하지 않은 한 가지만 편하게 물어보세요.',
      );
    if (selected.colorName)
      instructions.push(
        '색의 뜻은 학생이 직접 말한 의미만 사용하세요. 색 이름만으로 기분을 정하지 마세요.',
      );
  }
  return { supersedeContext, correction, instructions: instructions.join('\n') };
}

export function questionFingerprint(value) {
  const text = value.normalize('NFC').trim();
  const focus = text.slice(
    Math.max(
      text.lastIndexOf('.'),
      text.lastIndexOf('!'),
      text.lastIndexOf('。'),
      text.lastIndexOf('！'),
    ) + 1,
  );
  return focus.toLocaleLowerCase('ko-KR').replace(/[\s\p{P}\p{S}]/gu, '');
}

export function isRepeatedQuestion(question, messages) {
  const fingerprint = questionFingerprint(question);
  return Boolean(
    fingerprint &&
    messages.some(
      message =>
        message.role === 'assistant' && questionFingerprint(message.content) === fingerprint,
    ),
  );
}

// Drop only a repeated stock opener, never an acknowledgement of a specific
// experience, a safety message, or the assistant's actual question.
export function omitRepeatedOpener(question, messages) {
  const opener = /^(?:그렇군요|그랬군요|그렇게 느꼈군요|말해\s*줘서 고마워요)[.!。！]\s*/;
  const match = question.match(opener);
  if (!match || !messages.at(-1)?.content.match(opener)) return question;
  return question.slice(match[0].length);
}

// Emotion words grouped by family, so another ending of the student's own word still counts as
// the student's word (슬퍼요 → 슬펐군요). Words for the assistant's own stance or a manner of
// speaking (고마워요, 편하게, 괜찮아요) are not listed: they do not name the student's feeling.
const EMOTION_FAMILIES = Object.freeze([
  ['기쁘', '기뻐', '기뻤', '기쁨'],
  ['행복'],
  ['슬프', '슬퍼', '슬펐', '슬픔'],
  ['우울'],
  ['불안'],
  ['걱정'],
  ['화가', '화나', '화났', '화난'],
  ['짜증'],
  ['속상'],
  ['외롭', '외로'],
  ['두렵', '두려'],
  ['무섭', '무서'],
  ['설레', '설렜', '설렘'],
  ['뿌듯'],
  ['후련'],
  ['답답'],
  ['서운'],
  ['섭섭'],
  ['부끄'],
  ['창피'],
  ['긴장'],
  ['지루'],
  ['피곤'],
  ['지쳐', '지쳤', '지치', '지친'],
  ['편안'],
  ['신나', '신났', '신난'],
  ['억울'],
  ['질투'],
  ['실망'],
  ['허전'],
  ['막막'],
  ['당황'],
  ['놀라', '놀랐', '놀란'],
  ['쓸쓸'],
  ['초조'],
  ['만족'],
  ['즐겁', '즐거'],
  ['재미', '재밌'],
  ['평온'],
  ['안심'],
  ['좌절'],
  ['분노'],
  ['괴롭', '괴로'],
  ['힘들', '힘든', '힘드', '힘겨'],
  ['아쉽', '아쉬'],
  ['아프', '아파', '아팠', '아픈'],
  ['무겁', '무거'],
  ['싫'],
  ['좋'],
]);
// An answer that gives help or safety guidance keeps its first sentence, even when it says the
// assistant is worried.
const HELP_LEAD = /어른|선생님|보호자|상담|도움|안전|1388|109|112|119/;
const compactWords = value =>
  value
    .normalize('NFKC')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .toLocaleLowerCase('ko-KR');

const FAMILY_KEYS = new Set(EMOTION_FAMILIES.map(family => family[0]));
// Heavy feelings, or ones that judge someone else: never put in the student's mouth unless the
// student used the word first, even as a guess (2026-12-19).
const HEAVY_FAMILIES = new Set([
  '우울',
  '불안',
  '화가',
  '분노',
  '두렵',
  '무섭',
  '외롭',
  '괴롭',
  '좌절',
  '짜증',
  '억울',
  '질투',
  '막막',
  '쓸쓸',
]);
// "~했겠어요", "~했을 것 같아요": a guess the student can correct, not a statement about them.
const TENTATIVE = /겠|것\s*같|듯|나\s*봐요|나\s*보네요/;
const familyKey = family => family[0];
export function emotionFamiliesIn(text) {
  const value = compactWords(text);
  return EMOTION_FAMILIES.filter(family => family.some(stem => value.includes(stem))).map(
    familyKey,
  );
}
export const isEmotionFamilyList = value =>
  Array.isArray(value) &&
  value.length <= FAMILY_KEYS.size &&
  value.every(item => typeof item === 'string' && FAMILY_KEYS.has(item));
// Feelings the student said they do not have: "속상한 게 아니라", "슬프진 않아요", "안 좋아요".
export function negatedEmotionFamilies(studentWords) {
  const text = studentWords.join(' ').normalize('NFKC');
  return EMOTION_FAMILIES.filter(family =>
    family.some(stem =>
      new RegExp(
        stem +
          '[가-힣]{0,4}\\s*(?:게|건|것은?|거)?\\s*아니|' +
          stem +
          '[가-힣]{0,3}\\s*않|안\\s*' +
          stem,
      ).test(text),
    ),
  ).map(familyKey);
}
// The emotion families `text` names that the student's own words never used.
export function unsaidEmotionFamilies(text, studentWords) {
  const said = compactWords(studentWords.join(' ')),
    value = compactWords(text);
  return EMOTION_FAMILIES.filter(
    family =>
      family.some(stem => value.includes(stem)) && !family.some(stem => said.includes(stem)),
  ).map(family => family[0]);
}

// The empathy sentence may guess an obvious feeling the student did not name, as a light guess
// (2026-12-19, the user's decision: "너무 당연한 경우 유추해서 감정을 말해도 돼"). It oversteps
// when it names a feeling the student denied or corrected away, a heavy feeling the student never
// used, or an unsaid feeling as a statement ("서운했군요") rather than a guess ("서운했겠어요").
export function leadOverstepsFeelings(lead, studentWords, retired = []) {
  const denied = new Set([...negatedEmotionFamilies(studentWords), ...retired]);
  if (emotionFamiliesIn(lead).some(key => denied.has(key))) return true;
  const unsaid = unsaidEmotionFamilies(lead, studentWords);
  if (unsaid.some(key => HEAVY_FAMILIES.has(key))) return true;
  return unsaid.length > 0 && !TENTATIVE.test(lead);
}
// If the empathy sentence oversteps, drop that sentence and keep the question; the question itself
// is judged by the question rules.
export function omitUnsaidEmotionLead(question, studentWords, retired = []) {
  const end = Math.max(
    question.lastIndexOf('.'),
    question.lastIndexOf('!'),
    question.lastIndexOf('。'),
    question.lastIndexOf('！'),
  );
  if (end < 0) return question;
  const lead = question.slice(0, end + 1),
    focus = question.slice(end + 1).trim();
  if (!focus || HELP_LEAD.test(question)) return question;
  return leadOverstepsFeelings(lead, studentWords, retired) ? focus : question;
}
