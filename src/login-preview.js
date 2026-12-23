import './style.css';
import './ui-preview.css';
import './theme.css';
import { renderAuth } from './views/auth.js';
import { renderClassRequests } from './views/class-requests.js';
import { createFirstLoginPreview } from './demo-staff.js';
if (!import.meta.env.DEV) throw Error('Development-only preview.');
const app = document.querySelector('#app');
// The first-login self-report (docs/ROLES_AND_FIRST_LOGIN_20261220.md) with the real form and a
// fake in-memory server: nothing is sent, stored or approved.
let firstLogin = null;
function render() {
  const old = document.activeElement?.id;
  app.innerHTML = firstLogin
    ? renderAuth({
        status: 'unassigned',
        user: { email: 'new-student@example.test', providerData: [] },
        requestPanel: renderClassRequests(firstLogin.state),
      }) +
      '<p id="login-preview-status" class="login-preview-status" role="status">' +
      '처음 로그인 화면 미리보기 · 가상 정보로만 확인하세요. 신청은 이 탭에만 남아요.' +
      '</p>' +
      '<p class="login-preview-status">' +
      '<button type="button" class="button secondary small" data-preview="login">' +
      '로그인 화면으로 돌아가기' +
      '</button>' +
      '</p>'
    : renderAuth({ status: 'anonymous' }) +
      '<p id="login-preview-status" class="login-preview-status" role="status">' +
      '로그인 화면 미리보기 · 가상 정보로만 확인하세요.' +
      '</p>' +
      '<p class="login-preview-status">' +
      '<button type="button" class="button secondary small" data-preview="first-login">' +
      '처음 로그인(이용 신청) 화면 보기' +
      '</button>' +
      '</p>';
  if (old) document.getElementById(old)?.focus({ preventScroll: true });
}
function explain(event) {
  event.preventDefault();
  document.querySelector('#login-preview-status').textContent =
    '화면 미리보기입니다. 실제 로그인은 진행하지 않아요.';
}
render();
app.addEventListener('submit', explain);
app.addEventListener('click', event => {
  const preview = event.target.closest('[data-preview]');
  if (preview) {
    firstLogin =
      preview.dataset.preview === 'first-login'
        ? createFirstLoginPreview({ onChange: render })
        : null;
    render();
    if (firstLogin) void firstLogin.act('refresh', undefined, undefined, { silent: true });
    document.querySelector('#main-content')?.focus({ preventScroll: true });
    return;
  }
  const request = event.target.closest('#class-requests [data-request-action]');
  if (request && firstLogin) {
    const { requestAction, id, kind } = request.dataset;
    void firstLogin.act(requestAction, id, kind);
    return;
  }
  if (event.target.closest('[data-action]')) explain(event);
});
app.addEventListener('input', event => {
  firstLogin?.input(event);
});
app.addEventListener('change', event => {
  firstLogin?.change(event);
});
