const topics = Object.freeze({
  color: 'self-understanding',
  emotion: 'expression',
  photo: 'communication',
  write: 'expression',
  chat: 'expression',
  assist: 'expression',
});
const text = (v, max = 240) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export function getActivityResearchContext({
  page,
  draft = {},
  photoAnalysis = null,
  demo = false,
} = {}) {
  if (!Object.hasOwn(topics, page)) return null;
  const base = {
    activity: page,
    topic: topics[page],
    available: true,
    demo: demo === true,
    localOnly: true,
    localLabel: '',
    localText: '',
  };
  if (page === 'color')
    return {
      ...base,
      title: '선택한 색과 마음을 이해하는 참고 연구',
      available: /^#[\da-f]{6}$/i.test(draft.color || ''),
      intro:
        '하나의 색은 여러 감정과 연결될 수 있어요. 이 연구로 내가 고른 색의 감정을 확정하지 않아요.',
      localLabel: '내가 정한 색의 이름과 의미',
      localText: text(draft.colorName, 30),
      question: '이 색은 지금 나에게 어떤 뜻인가요? 내 말로 표현해 봐도 좋아요.',
    };
  if (page === 'photo')
    return {
      ...base,
      title: '사진으로 내 경험을 표현하는 참고 연구',
      available:
        Boolean(text(draft.photo)) &&
        photoAnalysis?.phase === 'confirmed' &&
        Boolean(text(photoAnalysis.description)),
      intro:
        '내가 확인한 장면 설명을 보며 경험을 돌아봐요. 인물의 표정이나 외형으로 마음을 판단하지 않아요.',
      localLabel: '내가 확인한 사진 설명 · 이 화면에서만 사용',
      localText: photoAnalysis?.phase === 'confirmed' ? text(photoAnalysis.description) : '',
      question: '이 장면을 고른 이유나 떠오르는 경험이 있나요? 말하고 싶은 만큼만 표현해요.',
    };
  return {
    ...base,
    title: '감정 표현과 자기성찰 참고 연구',
    intro:
      '감정에 이름을 붙이는 일이 언제나 도움이 된다는 뜻은 아니에요. 표현을 고치거나 말하지 않을 수도 있어요.',
    question: '지금 내 마음을 내 말로 표현하면 어떤 말에 가까울까요?',
  };
}
function allowed(context) {
  return context?.available === true && topics[context.activity] === context.topic;
}
export function toggleActivityResearch(controller, context) {
  if (!allowed(context)) return;
  if (controller.state.open) {
    controller.toggle();
    return;
  }
  controller.toggle();
  controller.setTopic(context.topic);
}
export async function searchActivityResearch(controller, context) {
  if (
    !allowed(context) ||
    !controller.state.open ||
    !controller.state.consent ||
    controller.state.busy
  )
    return;
  controller.setTopic(context.topic);
  await controller.search();
}
