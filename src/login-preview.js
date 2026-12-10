import './style.css';
import './ui-preview.css';
import './theme.css';
import { renderAuth } from './views/auth.js';
if (!import.meta.env.DEV) throw Error('Development-only preview.');
const app = document.querySelector('#app');
app.innerHTML =
  renderAuth({ status: 'anonymous' }) +
  '<p id="login-preview-status" class="login-preview-status" role="status">로그인 화면 미리보기 · 가상 정보로만 확인하세요.</p>';
function explain(event) {
  event.preventDefault();
  document.querySelector('#login-preview-status').textContent =
    '화면 미리보기입니다. 실제 로그인은 진행하지 않아요.';
}
app.addEventListener('submit', explain);
app.addEventListener('click', event => {
  if (event.target.closest('[data-action]')) explain(event);
});
