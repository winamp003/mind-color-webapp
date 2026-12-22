// Whole-message conversation endings only; thoughts about quitting are not chat commands.
export function isConversationEnd(message) {
  if (typeof message !== 'string' || message.length > 600) return false;
  const text = message
    .normalize('NFC')
    .trim()
    .replace(/[\s.!?。！？…~,，～]/gu, '');
  return /^(?:(?:그럼|이제|오늘은|오늘|이번에는|이번엔|저는|나는|지금은|대화는|이대화는|채팅은)){0,3}(?:그만(?:할게요?|할래요?|하자|하겠습니다|하겠어요)?|(?:여기|이쯤)까지(?:만)?(?:할게요?|할래요?|하자|하겠습니다|하겠어요)?|(?:대화|채팅)(?:를|을)?(?:종료|끝|종료할게요?|종료하겠습니다|끝낼게요?|끝낼래요?|끝내자|마칠게요?|마칠래요?|멈출게요?|그만할게요?|그만할래요?|그만하자|끝내고싶어(?:요)?|그만하고싶어(?:요)?)|(?:종료|마침|끝낼게요?|마칠게요?))(?:고마워요?|감사해요|감사합니다)?$/.test(
    text,
  );
}
