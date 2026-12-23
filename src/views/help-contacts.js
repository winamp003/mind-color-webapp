import { icon } from '../ui.js';

// Fixed public counselling lines (24 hours, nationwide). The numbers are static text:
// nothing is dialled automatically and no student input is attached to these links.
const HOTLINES = [
  { tel: '1388', label: '청소년상담' },
  { tel: '109', label: '자살예방상담' },
];

// requests (stage 8, docs/HELP_REQUESTS_20261220.md): 'open' adds the 도움 요청하기 entry,
// 'closed' says plainly that in-app requests are not open yet; left out, nothing is added.
const requestEntry = requests =>
  requests === 'open'
    ? '<a class="button primary help-request-entry" href="#/student/help">' +
      `${icon('heart')}<span>선생님께 도움 요청하기</span></a>`
    : requests === 'closed'
      ? '<p class="help-request-closed">앱에서 선생님께 도움을 요청하는 기능은 아직 열리지 않았어요. ' +
        '담임·상담 선생님께 직접 말해 주세요.</p>'
      : '';
export function renderHelpContacts({ compact = false, requests } = {}) {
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
    `<span class="help-contact help-contact--person">담임·상담 선생님</span></div>` +
    `${requestEntry(requests)}</aside>`
  );
}
