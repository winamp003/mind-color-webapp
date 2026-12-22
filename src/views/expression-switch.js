import { expressionLabels } from '../expression-choices.js';

export function renderExpressionSwitch(current, drafts = {}) {
  if (!Object.hasOwn(expressionLabels, current)) return '';
  const options = Object.entries(expressionLabels).map(([kind, label]) => {
    if (kind === current) return '<span aria-current="step">' + label + '</span>';
    const pending = drafts[kind]?.dirty;
    return (
      '<button type="button" data-expression-go="' +
      kind +
      '">' +
      label +
      (pending ? ' <span class="expression-pending" aria-label="작성 중">•</span>' : '') +
      '</button>'
    );
  });
  return (
    '<div class="expression-switch"><nav aria-label="오늘의 표현 바꾸기">' +
    options.join('') +
    '</nav>' +
    '<p class="record-meta">원하는 활동만 골라요. 작성 중인 내용은 이 탭에서 이어 쓸 수 있어요.</p></div>'
  );
}
