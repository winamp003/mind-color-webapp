import { escapeHtml as esc, icon, brandMark } from '../ui.js';

export function renderAppHeader({
  role = 'student',
  activePage = 'home',
  nav = [],
  accountControls = '',
  accountName = '',
  demo = false,
}) {
  const home = role === 'teacher' ? 'overview' : role === 'admin' ? 'admin' : 'home';
  return (
    `<header class="topbar ui-topbar"><a class="brand" href="#/${role}/${home}">` +
    `${brandMark}<strong>오늘의 마음색</strong></a>` +
    `<nav class="main-nav" aria-label="${
      demo ? '체험' : role === 'student' ? '학생' : role === 'teacher' ? '교사' : '관리자'
    } 메뉴">` +
    // Each item carries its icon for the phone tab bar (UI v4); wider screens show the label only.
    `${nav
      .map(
        ([path, glyph, label]) =>
          `<a href="#/${role}/${path}" class="nav-item ${activePage === path ? 'active' : ''}" ${activePage === path ? 'aria-current="page"' : ''}>` +
          `<span class="nav-icon">${icon(glyph)}</span><span class="nav-text">${esc(label)}</span></a>`,
      )
      .join('')}${
      role === 'student' && !nav.some(([path]) => path === 'worksheets')
        ? '<span class="nav-item nav-unavailable" role="link" aria-disabled="true" title="학습지 기능이 준비되면 사용할 수 있어요">' +
          `<span class="nav-icon">${icon('document')}</span><span class="nav-text">내 학습지</span></span>`
        : role === 'teacher' && !nav.some(([path]) => path === 'worksheets')
          ? '<span class="nav-item nav-unavailable" role="link" aria-disabled="true" title="3차 개발 전까지 사용할 수 없어요">' +
            `<span class="nav-icon">${icon('document')}</span><span class="nav-text">맞춤 학습지</span></span>`
          : ''
    }` +
    `</nav><details class="account-menu"><summary aria-label="계정 메뉴">` +
    `${icon('users')}</summary><div class="account-menu-content">` +
    `${
      accountName ? `<p class="account-identity">${esc(accountName)}</p>` : ''
    }${accountControls}` +
    `</div></details></header>`
  );
}

export function renderAppFooter({
  role = 'student',
  accountLabel = '',
  className = '',
  classNotice = '',
  demo = false,
}) {
  return (
    `<footer class="page-footer ui-footer"><div class="footer-links">` +
    `${
      role === 'student'
        ? '<a href="#/student/settings">개인정보 및 AI 설정</a>' +
          '<a href="#/student/records">기록별 공유 설정</a>'
        : ''
    }` +
    `<button type="button" class="footer-guide" data-action="guide">` +
    `${demo ? '개인정보 및 공유 안내' : '이용 안내'}</button></div><div class="footer-status">` +
    `<span class="account-role">${esc(accountLabel)}</span>` +
    `${className ? `<span>${esc(className)}</span>` : ''}${demo ? '<span>실제 계정·서버 연결 없음</span>' : ''}` +
    `</div>` +
    `${classNotice ? `<div class="footer-account-notice">${classNotice}</div>` : ''}` +
    `</footer>`
  );
}
