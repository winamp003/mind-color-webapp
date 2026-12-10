import { icon } from '../ui.js';

// Fixed public counselling lines (24 hours, nationwide). The numbers are static text:
// nothing is dialled automatically and no student input is attached to these links.
const HOTLINES = [
  { tel: '1388', label: '청소년상담' },
  { tel: '109', label: '자살예방상담' },
];

export function renderHelpContacts({ compact = false } = {}) {
  const lines = HOTLINES.map(
    line =>
      `<a class="help-contact" href="tel:${line.tel}">${icon('phone')}<strong>` +
      `${line.tel}</strong><span>${line.label}</span></a>`,
  ).join('');
  return (
    `<aside class="help-contacts${compact ? ' help-contacts--compact' : ''}" aria-labelledby="help-contacts-title">` +
    `<div class="help-contacts-copy">` +
    `<h2 id="help-contacts-title">마음이 많이 힘들 때는 혼자 견디지 않아도 돼요</h2>` +
    `<p>지금 안전이 걱정된다면 가까운 어른에게 바로 알려 주세요. 두 번호는 24시간 연결돼요.</p></div>` +
    `<div class="help-contact-list">${lines}` +
    `<span class="help-contact help-contact--person">담임·상담 선생님</span></div></aside>`
  );
}
