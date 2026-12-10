export function chatTurnGuidance(message) {
  const text = message.normalize('NFC');
  const correction =
    /^(?:아니(?:요|에요)|그게\s*아니라|정정|고쳐\s*말하|다시\s*말하)|(?:아까|처음).{0,25}(?:말|표현).{0,15}(?:아니|고칠|바꿀)/.test(
      text,
    );
  const topicChange =
    /(?:다른\s*(?:이야기|얘기|주제)(?:를|로)?\s*(?:하|할|바꾸|바꿀)|(?:주제|이야기|얘기)(?:를|로)?\s*(?:바꾸|바꿀|바꿔)|(?:그|이전)\s*(?:얘기|이야기).{0,12}(?:말고|됐어요|그만))/.test(
      text,
    );
  const refusal =
    /(?:말하|답하|대답하|이야기하)고\s*싶지|대답(?:하기)?\s*싫|(?:그건|그거는)\s*비밀|(?:이|그)\s*질문.{0,12}(?:넘길|넘겨|싫)|(?:다시\s*)?묻지\s*말/.test(
      text,
    );
  const instructions = [
    '[이번 턴의 대화 점검]',
    '마지막 user 메시지가 지금 학생이 직접 한 말입니다. 이전 assistant 표현이나 처음 선택한 참고 표현보다 이를 우선하세요.',
    '이미 말한 사건·감정·이유를 다시 처음부터 묻지 말고, 학생이 방금 밝힌 내용에서 아직 답하지 않은 한 지점만 이어가세요.',
    '이전 assistant의 질문을 그대로 반복하지 마세요. 학생이 쓴 단어를 기계적으로 되풀이할 필요는 없습니다.',
    ...(correction
      ? [
          '학생이 앞선 표현을 정정했습니다. 옛 해석을 주장하거나 재확인시키지 말고 정정한 표현을 받아들여 이어가세요.',
        ]
      : []),
    ...(topicChange
      ? [
          '학생이 대화 주제를 바꾸었습니다. 이전 사건이나 선택 자료로 돌아가지 말고 새 주제에서 질문 하나만 하세요.',
        ]
      : []),
    ...(refusal
      ? [
          '학생이 답변을 거절했습니다. 같은 내용이나 그 이유를 캐묻지 말고, 건너뛰거나 다른 방식으로 이야기할 선택을 존중하세요.',
        ]
      : []),
  ].join('\n');
  return { supersedeContext: correction || topicChange, instructions };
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
