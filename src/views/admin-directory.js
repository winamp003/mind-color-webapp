import { escapeHtml as esc } from '../ui.js';

const roleOptions = [
  ['all', '전체 역할'],
  ['student', '학생'],
  ['unassigned-student', '학급 미배정 학생'],
  ['teacher', '교사'],
  ['admin', '관리자'],
  ['pending', '승인 대기'],
  ['other', '확인 필요'],
];
const roleLabels = Object.fromEntries(roleOptions);
const optionList = (options, value) =>
  options
    .map(
      ([key, label]) =>
        `<option value="${esc(key)}" ${String(value) === key ? 'selected' : ''}>` +
        `${esc(label)}</option>`,
    )
    .join('');
const number = value =>
  Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('ko-KR') : '—';
function asOfLabel(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value));
}
function approvalInfo(approval) {
  if (!approval) return '<span class="record-meta">—</span>';
  const status =
    approval.state === 'approved'
      ? '승인'
      : approval.state === 'processing'
        ? '승인 처리 중'
        : '승인 확인 필요';
  return (
    '<span class="record-meta">' +
    esc(roleLabels[approval.role]) +
    ' ' +
    status +
    '</span><br><time class="record-meta" datetime="' +
    esc(approval.at) +
    '">' +
    esc(asOfLabel(approval.at)) +
    '</time>'
  );
}
function classesOf(user) {
  const classes = Array.isArray(user.classes) ? user.classes : [];
  const names = classes.length
    ? `<ul class="admin-directory-classes">` +
      `${classes.map(item => `<li>${esc(item.name || item.id)}</li>`).join('')}</ul>`
    : '';
  if (user.membershipStatus === 'needs-review')
    return `${names}<span class="record-meta">학급 배정 확인 필요</span>`;
  return names || '<span class="record-meta">학급 미배정</span>';
}

export function renderAdminDirectory(state = {}, { manage = false, currentUid = '' } = {}) {
  const {
    users = [],
    counts = null,
    query = '',
    role = 'all',
    status = 'all',
    sort = 'displayName',
    direction = 'asc',
    page = 1,
    pageSize = 20,
    pageCount = 1,
    filteredTotal = 0,
    loaded = false,
    loading = false,
    error = '',
    asOf = '',
    appliedQuery = '',
  } = state;
  const hasResults = loaded && !loading && !error;
  const visibleCounts = hasResults ? counts : null;
  const queryDirty = query.trim() !== appliedQuery;
  const first = filteredTotal ? (page - 1) * pageSize + 1 : 0,
    last = Math.min(page * pageSize, filteredTotal);
  const stats = [
    ['전체 사용자', 'total'],
    ['학생', 'student'],
    ['교사', 'teacher'],
    ['관리자', 'admin'],
    ['승인 대기', 'pending'],
    ['확인 필요', 'other'],
  ];
  return (
    `<section id="admin-directory-section" class="panel admin-directory" aria-labelledby="admin-directory-title" ${loading ? 'aria-busy="true"' : ''}>\n` +
    `  <div class="panel-heading"><div>` +
    `<h2 id="admin-directory-title">전체 사용자 조회</h2>` +
    `<p class="muted">이름이나 이메일로 계정을 찾고 역할과 학급 배정을 확인합니다.</p></div>` +
    `<button id="admin-directory-reload" type="button" class="button secondary small" data-action="directory-reload" ${loading ? 'disabled' : ''}>사용자 목록 새로 조회</button>` +
    `</div>\n` +
    `  <div class="admin-directory-summary" aria-label="조회 목록 전체 사용자 수"><dl>` +
    `${stats
      .map(
        ([label, key]) =>
          `<div><dt>${label}</dt><dd>${number(visibleCounts?.[key])}<small>명</small></dd>` +
          `</div>`,
      )
      .join('')}` +
    `</dl>` +
    `<p class="record-meta">조회 목록 전체 · 활성 ${number(visibleCounts?.enabled)}명 · 비활성 ${number(visibleCounts?.disabled)}명</p>` +
    `</div>\n` +
    `  <form id="admin-directory-search-form" class="admin-directory-search" role="search" aria-label="사용자 검색" ${loading ? 'aria-busy="true"' : ''}>` +
    `<label class="field" for="admin-directory-search"><span>이름 또는 이메일 검색</span>` +
    `<input id="admin-directory-search" name="query" type="search" value="${esc(query)}" maxlength="120" autocomplete="off" placeholder="이름 또는 이메일" aria-describedby="admin-directory-search-note">` +
    `</label>` +
    `<button id="admin-directory-search-submit" type="submit" class="button primary" ${loading ? 'disabled' : ''}>사용자 검색</button>` +
    `</form>\n` +
    `  <p id="admin-directory-search-note" class="record-meta">` +
    `${
      queryDirty
        ? '입력한 조건을 적용하려면 사용자 검색을 눌러 주세요.'
        : '전체 사용자 중 이름 또는 이메일에 검색어가 포함된 계정을 조회합니다.'
    }` +
    `</p>\n` +
    `  <div class="admin-directory-filters">\n` +
    `   <label class="field" for="admin-directory-role"><span>역할</span>` +
    `<select id="admin-directory-role">${optionList(roleOptions, role)}</select>` +
    `</label>\n` +
    `   <label class="field" for="admin-directory-status"><span>계정 상태</span>` +
    `<select id="admin-directory-status">` +
    `${optionList(
      [
        ['all', '전체 상태'],
        ['enabled', '활성'],
        ['disabled', '비활성'],
      ],
      status,
    )}` +
    `</select></label>\n` +
    `   <label class="field" for="admin-directory-sort"><span>정렬 기준</span>` +
    `<select id="admin-directory-sort">` +
    `${optionList(
      [
        ['displayName', '이름'],
        ['email', '이메일'],
        ['role', '역할'],
        ['status', '계정 상태'],
      ],
      sort,
    )}` +
    `</select></label>\n` +
    `   <label class="field" for="admin-directory-direction"><span>정렬 순서</span>` +
    `<select id="admin-directory-direction">` +
    `${optionList(
      [
        ['asc', '오름차순'],
        ['desc', '내림차순'],
      ],
      direction,
    )}` +
    `</select></label>\n` +
    `   <label class="field" for="admin-directory-page-size"><span>페이지당 사용자</span>` +
    `<select id="admin-directory-page-size">` +
    `${optionList(
      [
        ['10', '10명'],
        ['20', '20명'],
        ['50', '50명'],
      ],
      pageSize,
    )}` +
    `</select></label>\n` +
    `  </div>\n` +
    `  ${
      loading
        ? '<p id="admin-directory-loading-status" class="access-note admin-directory-status" role="status">사용자 목록을 확인하고 있습니다.</p>'
        : ''
    }\n` +
    `  ${
      error
        ? `<p id="admin-directory-error" class="access-note access-error" role="alert">` +
          `${esc(error)}</p>` +
          `<p class="record-meta">이전 조회 결과는 숨겼습니다. 사용자 목록을 새로 조회해 주세요.</p>`
        : ''
    }\n` +
    `  ${
      !loaded && !loading && !error
        ? '<p class="admin-directory-status muted">사용자 목록을 조회하면 계정과 학급 배정을 확인할 수 있습니다.</p>'
        : ''
    }\n` +
    `  ${
      hasResults
        ? `<div class="admin-directory-result-meta">` +
          `<p id="admin-directory-result-count" role="status">조건에 맞는 사용자 <strong>` +
          `${number(filteredTotal)}명</strong> <span class="record-meta">· 조회 목록 전체 ${number(counts?.total)}명</span>` +
          `</p><p class="record-meta">조회 목록 기준 · <time datetime="${esc(asOf)}">` +
          `${esc(asOfLabel(asOf))}</time></p></div>\n` +
          `   ${
            users.length
              ? `<p id="admin-directory-table-note" class="record-meta admin-directory-scroll-note">표가 화면보다 넓으면 좌우로 움직여 확인하세요.</p>` +
                `<div id="admin-directory-table-wrap" class="table-wrap admin-directory-table-wrap" tabindex="0" role="region" aria-label="사용자 목록 표" aria-describedby="admin-directory-table-note">` +
                `<table class="data-table admin-directory-table">` +
                `<caption class="sr-only">전체 사용자 조회 결과. 이름, 이메일, 역할, 계정 상태, 소속 학급과 가입 승인 안내</caption>` +
                `<thead><tr><th scope="col">사용자</th><th scope="col">이메일</th>` +
                `<th scope="col">역할</th><th scope="col">계정 상태</th><th scope="col">소속 학급</th>` +
                `<th scope="col">가입 승인</th>${manage ? '<th scope="col">계정 관리</th>' : ''}</tr>` +
                `</thead><tbody>` +
                `${users
                  .map(
                    user =>
                      `<tr data-directory-user="${esc(user.uid)}"><th scope="row"><strong>` +
                      `${esc(user.displayName || '이름 없음')}</strong><code class="admin-directory-uid">` +
                      `${esc(user.uid)}</code></th><td class="admin-directory-email">` +
                      `${esc(user.email || '이메일 없음')}</td><td>` +
                      `<span class="tag ${
                        user.role === 'student'
                          ? 'green'
                          : user.role === 'teacher'
                            ? 'lilac'
                            : user.role === 'pending'
                              ? 'peach'
                              : ''
                      }">` +
                      `${esc(roleLabels[user.role] || '확인 필요')}</span></td><td>` +
                      `<span class="tag ${user.disabled ? '' : 'green'}">` +
                      `${user.disabled ? '비활성' : '활성'}</span></td><td>${classesOf(user)}</td><td>` +
                      `${
                        user.role === 'pending' && !user.disabled && user.approvalEligible
                          ? `<button type="button" class="button secondary small" data-action="directory-approval" data-uid="${esc(user.uid)}">가입 승인에서 확인</button>`
                          : user.role === 'pending'
                            ? '<span class="record-meta">승인 대상 확인 필요</span>'
                            : approvalInfo(user.approval)
                      }` +
                      `</td>` +
                      `${
                        manage
                          ? `<td>` +
                            `${
                              user.uid !== currentUid && user.role !== 'other'
                                ? `<button type="button" class="button secondary small" data-action="account-management-open" data-uid="${esc(user.uid)}">계정 관리</button>`
                                : '<span class="record-meta">—</span>'
                            }` +
                            `</td>`
                          : ''
                      }` +
                      `</tr>`,
                  )
                  .join('')}` +
                `</tbody></table></div>`
              : `<div class="empty-state admin-directory-empty"><h3>` +
                `${counts?.total ? '조건에 맞는 사용자가 없습니다' : '등록된 사용자가 없습니다'}</h3><p class="muted">` +
                `${
                  counts?.total
                    ? '검색어나 역할, 계정 상태를 바꿔 다시 조회해 주세요.'
                    : '새 계정이 가입한 뒤 목록을 다시 조회해 주세요.'
                }` +
                `</p></div>`
          }\n` +
          `   <nav class="admin-directory-pagination" aria-label="사용자 목록 페이지">` +
          `<p class="record-meta">` +
          `${number(first)}–${number(last)}명 / ${number(filteredTotal)}명 · ${number(page)} / ${number(pageCount)}페이지</p>` +
          `<div>` +
          `<button id="admin-directory-prev" type="button" class="button secondary small" data-action="directory-prev" ${page <= 1 ? 'disabled' : ''}>이전 사용자 목록</button>` +
          `<button id="admin-directory-next" type="button" class="button secondary small" data-action="directory-next" ${page >= pageCount ? 'disabled' : ''}>다음 사용자 목록</button>` +
          `</div></nav>`
        : ''
    }\n` +
    ` </section>`
  );
}
