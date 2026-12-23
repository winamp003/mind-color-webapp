import { escapeHtml as esc, icon } from '../ui.js';

// Administrator menu. Each page keeps the existing sections and controls; only where they appear changes.
// Change histories stay on their own pages (사용자 → 계정 변경 이력, 학급 → 학급 변경 이력).
// staff: teacher duties, the paper consent registry and 관리 이력 (docs/ROLES_AND_FIRST_LOGIN_20261220.md),
// shown only where the staff-duty feature is on.
export function adminNav({ classes = true, research = true, staff = false } = {}) {
  return [
    ['admin', 'home', '오늘 할 일'],
    ['users', 'users', '사용자'],
    ...(classes ? [['classes', 'book', '학급']] : []),
    ...(staff
      ? [
          ['staff', 'clipboard', '교사 업무'],
          ['consents', 'lock', '동의서'],
          ['history', 'refresh', '관리 이력'],
        ]
      : []),
    ...(research ? [['research', 'search', '연구 자료']] : []),
  ];
}

export function renderAdminPageHeading(title, description = '') {
  return (
    `<div class="page-heading admin-page-heading"><div><h1>${esc(title)}</h1>` +
    `${description ? `<p class="muted">${esc(description)}</p>` : ''}</div></div>`
  );
}

const number = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);

// state: 'todo' needs action, 'clear' nothing to do, 'info' for reference, 'unknown' while loading or unavailable.
function taskCard({ id, title, count, unit, state, description, href, action }) {
  const label = { todo: '처리 필요', clear: '문제 없음', info: '참고', unknown: '확인 중' }[state];
  const value = count === null ? '<strong>–</strong>' : `<strong>${count}</strong>${esc(unit)}`;
  return (
    `<li class="admin-task is-${state}" data-admin-task="${id}">` +
    `<span class="admin-task-state">${label}</span><h3>${esc(title)}</h3>` +
    `<p class="admin-task-count">${value}</p><p class="admin-task-description">` +
    `${esc(description)}</p>` +
    `${
      href && action ? `<a class="button secondary small" href="${href}">${esc(action)}</a>` : ''
    }` +
    `</li>`
  );
}

/**
 * pending: {count, more, loading, error} from the approval list and directory totals.
 * counts: directory totals (or null while loading). classes: {total, noTeacher, loading, error} or null when class management is off.
 * Numbers are shown only when the server reported a complete total; otherwise the card says to check the page.
 */
export function renderAdminOverview({
  pending = {},
  counts = null,
  classes = null,
  research = true,
  directTasks = false,
} = {}) {
  const pendingCount = number(pending.count);
  const disabled = number(counts?.disabled);
  const noTeacher = classes ? number(classes.noTeacher) : null;
  const cards = [
    taskCard({
      id: 'pending',
      title: '가입 승인 대기',
      count: pendingCount,
      unit: pending.more ? '명 이상' : '명',
      state:
        pending.error || pendingCount === null ? 'unknown' : pendingCount > 0 ? 'todo' : 'clear',
      description: pending.error
        ? '가입 대기 목록을 확인하지 못했어요. 사용자 화면에서 다시 확인해 주세요.'
        : pendingCount > 0
          ? 'Google로 가입한 뒤 역할을 기다리고 있어요.'
          : pendingCount === 0
            ? '기다리는 사람이 없어요.'
            : '가입 대기 목록을 확인하고 있어요.',
      href: directTasks ? '#/admin/users/pending' : '#/admin/users',
      action: '승인하러 가기',
    }),
    ...(classes
      ? [
          taskCard({
            id: 'no-teacher',
            title: '담당 교사가 없는 운영 중 학급',
            count: noTeacher,
            unit: '개',
            state: noTeacher === null ? 'unknown' : noTeacher > 0 ? 'todo' : 'clear',
            description: classes.error
              ? '학급 목록을 확인하지 못했어요. 학급 화면에서 다시 확인해 주세요.'
              : noTeacher === null
                ? '학급 화면에서 학급별 담당 교사를 확인해 주세요.'
                : noTeacher > 0
                  ? '담당 교사를 배정해야 학생이 공유한 기록을 선생님이 볼 수 있어요.'
                  : '모든 운영 중 학급에 담당 교사가 있어요.',
            href: directTasks && noTeacher !== 0 ? '#/admin/classes/no-teacher' : '#/admin/classes',
            action: noTeacher ? '교사 배정하기' : '학급 보기',
          }),
        ]
      : []),
    taskCard({
      id: 'disabled',
      title: '사용 중지된 계정',
      count: disabled,
      unit: '명',
      state: disabled === null ? 'unknown' : 'info',
      description:
        disabled === null
          ? '사용자 목록을 확인하고 있어요.'
          : disabled > 0
            ? '로그인할 수 없는 상태예요. 필요하면 다시 사용하게 할 수 있어요.'
            : '사용 중지된 계정이 없어요.',
      href: directTasks ? '#/admin/users/disabled' : '#/admin/users',
      action: '확인하기',
    }),
  ].join('');
  const shortcuts = [
    ...(directTasks && classes
      ? [
          [
            '#/admin/users/unassigned',
            'users',
            '학급 미배정 학생 확인',
            '승인된 학생 중 현재 소속 학급이 없는 학생을 찾아요.',
          ],
        ]
      : []),
    ...(classes
      ? [
          [
            directTasks ? '#/admin/classes/create' : '#/admin/classes',
            'plus',
            '새 학급 만들기',
            '학년도·학년·반을 정하고 담당 교사와 학생을 배정해요.',
          ],
          [
            directTasks ? '#/admin/classes/move' : '#/admin/classes',
            'users',
            '학생을 다른 학급으로 옮기기',
            '옮기기 전에 이전 학급의 공유·제출 동의가 철회되었는지 확인해요.',
          ],
        ]
      : []),
    [
      '#/admin/users',
      'users',
      '가입 승인과 역할 바꾸기',
      '바꾸기 전에 달라지는 점을 한 번 더 보여드려요.',
    ],
    ...(research
      ? [['#/admin/research', 'search', '연구 자료 관리', '학생에게 보여줄 논문 근거를 확인해요.']]
      : []),
  ]
    .map(
      ([href, glyph, title, description]) =>
        `<li><a class="admin-shortcut" href="${href}">` +
        `<span class="admin-shortcut-icon">${icon(glyph)}</span><span><strong>` +
        `${esc(title)}</strong><small>${esc(description)}</small></span>` +
        `${icon('chevron')}</a></li>`,
    )
    .join('');
  const glance = counts
    ? [
        ['전체 사용자', counts.total],
        ['학생', counts.student],
        ['교사', counts.teacher],
        ['관리자', counts.admin],
        ['승인 대기', counts.pending],
      ]
        .map(
          ([label, value]) =>
            `<div><dt>${label}</dt><dd>${number(value) ?? '–'}<small>명</small></dd></div>`,
        )
        .join('')
    : '';
  const classLine =
    classes && number(classes.total) !== null
      ? `<p class="record-meta">학급 ${classes.total}개${
          number(classes.active) !== null ? ` · 운영 중 ${classes.active}개` : ''
        }` + `</p>`
      : '';
  return (
    `${renderAdminPageHeading(
      '오늘 할 일',
      '처리할 일이 있는 항목부터 보여드려요. 버튼을 누르면 그 일을 하는 화면으로 바로 이동해요.',
    )}\n` +
    `  <section class="admin-tasks" aria-labelledby="admin-tasks-title">` +
    `<h2 id="admin-tasks-title" class="sr-only">확인할 일</h2>` +
    `<ul class="admin-task-grid">${cards}</ul></section>\n` +
    `  <div class="admin-overview-columns">\n` +
    `   <section class="panel admin-shortcuts" aria-labelledby="admin-shortcuts-title">` +
    `<h2 id="admin-shortcuts-title">자주 하는 일</h2><ul class="admin-shortcut-list">` +
    `${shortcuts}</ul></section>\n` +
    `   <div class="admin-overview-side">\n` +
    `    <section class="panel admin-glance" aria-labelledby="admin-glance-title">` +
    `<h2 id="admin-glance-title">한눈에 보기</h2>` +
    `${
      glance
        ? `<dl class="admin-glance-counts">${glance}</dl>`
        : '<p class="muted" role="status">사용자 수를 확인하고 있어요.</p>'
    }${classLine}` +
    `</section>\n` +
    `    <section class="panel admin-guide" aria-labelledby="admin-guide-title">` +
    `<h2 id="admin-guide-title">처음 관리자를 맡았다면</h2><ol class="admin-guide-steps"><li>` +
    `<strong>가입한 사람 승인하기</strong><span>사용자 › 가입 대기 사용자</span></li>` +
    `${
      classes
        ? '<li><strong>학급 만들기</strong><span>학급 › 새 학급 만들기</span></li><li>' +
          '<strong>교사와 학생 배정하기</strong><span>학급 › 학급 선택 › 담당 교사·학생 배정</span></li>'
        : ''
    }` +
    `</ol></section>\n` +
    `   </div>\n` +
    `  </div>`
  );
}

// Shown on every administrator page while the current administrator role cannot be confirmed.
export function renderAdminAccessDenied({ error, loading }) {
  return (
    `<section class="panel"><h1>운영자 권한을 확인해 주세요</h1>` +
    `<p class="access-note access-error" role="alert">` +
    `${esc(error || '현재 관리자 권한을 확인할 수 없어 사용자 정보를 숨겼습니다.')}` +
    `</p>` +
    `<button class="button secondary" data-action="directory-reload" ${loading ? 'disabled' : ''}>관리자 권한 다시 확인</button>` +
    `</section>`
  );
}
