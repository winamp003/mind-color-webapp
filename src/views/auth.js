import { escapeHtml as esc, icon, brandMark } from '../ui.js';
import { privacyText } from '../privacy-text.js';
export function renderAuth({
  status,
  error = '',
  busy = false,
  user = null,
  providerBusy = false,
  providerError = '',
  providerNotice = '',
  requestPanel = '',
  studentStartBusy = false,
  studentStartError = '',
  demoAvailable = false,
}) {
  const unavailable = status === 'unconfigured' || status === 'error';
  const restoring = status === 'restoring';
  const unassigned = status === 'unassigned';
  const authFailed = status === 'auth-error';
  const googleLinked = Boolean(user?.providerData?.some(item => item.providerId === 'google.com'));
  const googleLink = user
    ? `<button class="button secondary full google-link-button" data-action="google-link" ${
        providerBusy || studentStartBusy || googleLinked ? 'disabled' : ''
      }>` +
      `${providerBusy ? 'Google 연결 중…' : googleLinked ? 'Google 연결됨' : 'Google 계정 연결'}` +
      `</button>`
    : '';
  const studentStartAvailable = unassigned;
  const studentStartCard = studentStartAvailable
    ? `<p class="muted">학생 역할을 승인받은 계정만 사용할 수 있어요. 버튼을 누르면 최신 권한을 확인해요.</p>` +
      `<button type="button" class="button primary full" data-action="student-start" ${studentStartBusy || providerBusy ? 'disabled' : ''}>` +
      `${studentStartBusy ? '학생 승인 확인 중…' : '학생으로 시작'}</button>` +
      `${
        studentStartError ? `<p class="form-error" role="alert">${esc(studentStartError)}</p>` : ''
      }`
    : '';
  const providerFeedback = providerError
    ? `<p class="form-error" role="alert">${esc(providerError)}</p>`
    : providerNotice
      ? `<p class="record-meta" role="status">${esc(providerNotice)}</p>`
      : '';
  return (
    `<div class="auth-shell ui-preview">` +
    `<header class="topbar ui-topbar auth-topbar"><a class="brand" href="#/login">` +
    `${brandMark}<strong>오늘의 마음색</strong></a>` +
    `<span class="auth-header-label">로그인</span></header>` +
    `<main id="main-content" class="auth-main" tabindex="-1">` +
    `<section class="auth-intro" aria-labelledby="auth-intro-heading">` +
    `<p class="auth-intro-label">나의 방식으로 표현하는 마음</p>` +
    `<h1 id="auth-intro-heading">오늘의 마음을<br>편하게 표현해 보세요.</h1>` +
    `<p class="muted">색, 감정, 사진, 글, 대화 중<br>지금 나에게 맞는 방법을 선택해요.</p>` +
    `<ul class="auth-features"><li>${icon('check')}<span>원하는 활동만, 부담 없이</span></li>` +
    `<li>${icon('lock')}<span>${privacyText().loginBullet}</span></li><li>${icon('share')}` +
    `<span>내가 선택한 내용만 공유</span></li></ul></section>` +
    `<section class="panel auth-panel"><span class="tiny-icon">${icon('lock')}` +
    `</span><h2>` +
    `${
      restoring
        ? '로그인 상태를 확인하고 있어요'
        : unavailable
          ? 'Firebase 설정이 필요해요'
          : authFailed
            ? '계정 권한을 확인하지 못했어요'
            : unassigned
              ? studentStartAvailable
                ? requestPanel
                  ? '이용 승인을 확인해 주세요'
                  : '학생 승인을 확인해 주세요'
                : '계정 권한을 확인해 주세요'
              : '오늘의 마음색에 로그인'
    }` +
    `</h2>` +
    `${
      restoring
        ? '<p class="muted" role="status">인증 상태가 확인될 때까지 기록을 불러오지 않아요.</p>'
        : unavailable
          ? `<p class="muted">현재 연결 설정이 없어 개인 기록에 접근할 수 없습니다.</p>` +
            `<p class="principle-note">관리자가 제공한 Firebase 웹 설정을 <code>.env.local</code>에 입력한 뒤 개발 서버를 다시 시작해 주세요. 실제 키나 프로젝트 정보를 임의로 만들지 마세요.</p>` +
            `<p class="record-meta">설정 방법: README와 docs/FIREBASE_SETUP.md</p>`
          : unassigned || authFailed
            ? `<p class="muted">${esc(user?.email || '')}</p><p class="principle-note">` +
              `${
                authFailed
                  ? esc(error || '인증 서버 연결을 확인한 뒤 다시 시도해 주세요.')
                  : studentStartAvailable
                    ? requestPanel
                      ? '학생 또는 교사 이용을 신청하세요. 승인 후 권한 다시 확인을 눌러 주세요.'
                      : '학생 이용 승인이 필요합니다. 관리자 승인 후 학생으로 시작을 눌러 주세요.'
                    : '이 계정에 승인된 학생·교사·운영자 역할이 없습니다. 로그인 방식과 관계없이 관리자 승인이 필요합니다. 승인 후 최신 권한을 확인해 주세요.'
              }` +
              `</p>${unassigned ? requestPanel : ''}${studentStartCard}` +
              `<button class="button ${studentStartAvailable ? 'secondary' : 'primary'} full" data-action="refresh-role" ${studentStartBusy || providerBusy ? 'disabled' : ''}>권한 다시 확인</button>` +
              `${googleLink}${providerFeedback}` +
              `<button class="button secondary full" data-action="logout" ${providerBusy ? 'disabled' : ''}>로그아웃</button>`
            : `<p class="muted">승인된 계정으로 시작하세요.</p>` +
              `<button type="button" class="button secondary full google-login-button" data-action="google-login" ${busy ? 'disabled' : ''}>Google로 로그인</button>` +
              `<p class="record-meta">또는 이메일로 로그인</p><form id="login-form">` +
              `<label class="field" for="login-email"><span>이메일</span>` +
              `<input id="login-email" name="email" type="email" autocomplete="username" required maxlength="254" ${busy ? 'disabled' : ''}>` +
              `</label><label class="field" for="login-password"><span>비밀번호</span>` +
              `<input id="login-password" name="password" type="password" autocomplete="current-password" required ${busy ? 'disabled' : ''}>` +
              `</label><p id="auth-error" class="form-error" role="alert">${esc(error)}</p>` +
              `<button class="button primary full" type="submit" ${busy ? 'disabled' : ''}>` +
              `${busy ? '로그인 중…' : '로그인'}</button></form>` +
              `<p class="record-meta">로그인과 학생 역할 승인은 별개예요. 역할과 학급은 관리자가 승인해요.</p>`
    }${unavailable && error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}${
      demoAvailable
        ? '<div class="demo-entry">' +
          '<a class="button secondary full" href="/?demo=student#/student/home">개발용 체험 모드</a>' +
          '<p class="record-meta">실제 계정·서버 연결 없이 가상 데이터로 학생 활동을 시험해요.</p></div>'
        : ''
    }` +
    `<div class="auth-principles">${icon('heart')}` +
    `<p>사진과 색으로 감정을 판단하지 않아요.<br>학생이 자신의 표현과 공유 여부를 직접 선택해요.</p></div></section>` +
    `</main>` +
    `<footer class="auth-footer">개인정보는 학교에서 받은 동의서 안내에 따라 처리해요.</footer>` +
    `</div>`
  );
}
export { syncAdminActionFocus as syncApprovalFocus } from './admin-action-focus.js';

// heading: optional page heading HTML; the default keeps the original single-page administrator title.
export function renderAdmin(user, state = {}, directoryContent = '', { heading = '' } = {}) {
  const users = state.users || [],
    selected = users.find(item => item.uid === state.selectedUid),
    busy = state.loading || state.busy;
  const locked = user => Boolean(user.approvalState);
  const approvalForm =
    selected && !locked(selected)
      ? `<form id="approval-form" class="approval-form"><h3>선택한 계정 승인</h3><p><strong>` +
        `${esc(selected.email)}</strong></p><p class="approval-uid">` +
        `<span>Firebase UID</span><code>${esc(selected.uid)}</code></p>` +
        `<label class="field" for="approval-role"><span>승인할 역할</span>` +
        `<select id="approval-role" ${busy ? 'disabled' : ''}>` +
        `<option value="student" ${state.role === 'student' ? 'selected' : ''}>학생</option>` +
        `<option value="teacher" ${state.role === 'teacher' ? 'selected' : ''}>교사</option>` +
        `</select></label><label class="check-option">` +
        `<input id="approval-confirm" type="checkbox" ${state.confirmed ? 'checked' : ''} ${busy ? 'disabled' : ''}>` +
        `<span>위 이메일과 UID가 승인할 계정임을 확인했습니다.</span></label>` +
        `<button class="button primary" type="submit" ${busy || !state.confirmed ? 'disabled' : ''}>` +
        `${
          state.busy
            ? '승인 처리 중…'
            : state.role === 'student'
              ? '학생 역할 승인'
              : '교사 역할 승인'
        }` +
        `</button></form>`
      : '';
  return (
    `${
      heading ||
      `<div class="page-heading"><div><p class="eyebrow">TRUSTED ADMINISTRATION</p>` +
        `<h1>운영자 공간</h1><p class="muted">${esc(user?.email || '')}</p></div></div>`
    }${directoryContent}` +
    `<section id="admin-approval-section" class="panel"><div class="panel-heading">` +
    `<div><h2>계정과 학급 권한 관리</h2>` +
    `<p class="muted">가입 대기 계정의 이메일과 UID를 확인하고 한 명씩 승인해 주세요.</p></div>` +
    `<button class="button secondary small" data-action="admin-reload" ${busy ? 'disabled' : ''}>목록 새로고침</button>` +
    `</div>` +
    `<p class="principle-note">학생은 본인의 기록을 작성할 수 있습니다. 교사는 별도 학급 배정 후 공유된 기록과 제출물만 볼 수 있습니다.</p>` +
    `${
      state.error
        ? `<p id="approval-error" tabindex="-1" class="access-note access-error" role="alert">${esc(state.error)}</p>`
        : ''
    }${state.notice ? `<p id="approval-notice" tabindex="-1" class="access-note" role="status">${esc(state.notice)}</p>` : ''}` +
    `<h3>가입 대기 사용자 <span class="record-meta">${users.length}명</span></h3>` +
    `${
      state.loading ? '<p class="muted" role="status">가입 대기 사용자를 확인하고 있어요.</p>' : ''
    }${
      !users.length && !state.loading && !state.error
        ? '<p class="muted">현재 페이지에 가입 대기 사용자가 없습니다.</p>'
        : ''
    }` +
    `<div class="approval-list">` +
    `${users
      .map(
        item =>
          `<article class="approval-user" data-approval-user="${esc(item.uid)}"><div>` +
          `<strong>${esc(item.displayName || item.email)}</strong><p class="record-meta">` +
          `${esc(item.email)}</p><p class="approval-uid"><span>Firebase UID</span><code>` +
          `${esc(item.uid)}</code></p><p class="record-meta">` +
          `${
            item.providers?.includes('google.com') ? 'Google 로그인' : '이메일 로그인'
          }${locked(item) ? ' · 이전 승인 처리 확인 필요' : ''}` +
          `</p></div>` +
          `<button class="button secondary small" data-action="${locked(item) ? 'admin-verify' : 'admin-select'}" data-uid="${esc(item.uid)}" ${busy ? 'disabled' : ''}>` +
          `${locked(item) ? '승인 결과 재확인' : '승인 대상 선택'}</button></article>` +
          (item === selected ? approvalForm : ''),
      )
      .join('')}` +
    `</div>` +
    `${
      state.cursor
        ? `<button class="button secondary" data-action="admin-next" ${busy ? 'disabled' : ''}>다음 가입 대기 목록</button>`
        : ''
    }` +
    `</section>`
  );
}
