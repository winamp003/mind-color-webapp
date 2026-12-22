import { syncAdminActionFocus } from './admin-action-focus.js';
import { escapeHtml as esc } from '../ui.js';
import { ACCOUNT_CHANGE_REASONS } from '../account-management.js';

const roles = {
  student: '학생',
  teacher: '교사',
  admin: '관리자',
  pending: '미승인',
  other: '확인 필요',
};
const roleLabel = value => (value === null ? '미승인' : roles[value] || '확인 필요');
const reasonLabels = Object.fromEntries(ACCOUNT_CHANGE_REASONS);
const outcomeLabels = {
  completed: '완료',
  rejected: '거부됨',
  processing: '처리 중',
  'needs-verification': '결과 확인 필요',
};
const manualCodes = ['MANUAL_REVIEW_REQUIRED', 'ORIGINAL_ACTOR_REQUIRED', 'READBACK_MISMATCH'];
const pending = (value, code) =>
  ['processing', 'needs-verification'].includes(value) && !manualCodes.includes(code);
const summary = value => `${roleLabel(value?.role)} · ${value?.disabled ? '비활성' : '활성'}`;
const selected = (actual, value) => (actual === value ? 'selected' : '');
const timeLabel = value =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(new Date(value))
    : '';
function comparison(before, after, { beforeLabel = '현재 상태', afterLabel = '변경 후' } = {}) {
  return (
    `<dl class="account-change-comparison"><div><dt>${esc(beforeLabel)}</dt><dd>` +
    `<span>역할</span><strong>${esc(roleLabel(before?.role))}</strong><span>계정</span>` +
    `<strong>${before?.disabled ? '비활성' : '활성'}</strong></dd></div><div><dt>` +
    `${esc(afterLabel)}</dt><dd><span>역할</span><strong>` +
    `${esc(roleLabel(after?.role))}</strong><span>계정</span><strong>` +
    `${after?.disabled ? '비활성' : '활성'}</strong></dd></div></dl>`
  );
}
function result(operation, busy) {
  if (!operation) return '';
  return (
    `<article id="account-change-result" class="account-change-result" aria-labelledby="account-change-result-title">` +
    `<h3 id="account-change-result-title">변경 처리 결과</h3><p>` +
    `<span class="tag ${
      operation.status === 'completed'
        ? 'green'
        : operation.status === 'rejected'
          ? 'peach'
          : 'lilac'
    }">` +
    `${esc(outcomeLabels[operation.status] || '확인 필요')}</span></p>` +
    `${comparison(operation.before, operation.after, {
      beforeLabel: '변경 전',
      afterLabel: operation.status === 'completed' ? '변경 후' : '요청한 상태',
    })}` +
    `<p class="record-meta">대상 UID <code>${esc(operation.uid)}</code></p>` +
    `${
      pending(operation.status, operation.code)
        ? `<button id="account-change-recover" type="button" class="button secondary" data-action="account-recover" data-operation-id="${esc(operation.id)}" ${busy ? 'disabled' : ''}>결과 재확인</button>`
        : ''
    }` +
    `</article>`
  );
}

export function renderAccountManagement(state = {}) {
  const {
    selected: target = null,
    changeType = 'role',
    nextRole = 'student',
    nextDisabled = true,
    reason = '',
    preview = null,
    confirming = false,
    busy = false,
    phase = '',
    error = '',
    notice = '',
    operation = null,
    requestId = '',
    recoveryRequired = false,
    manualRequired = false,
    canRetry = false,
    history = [],
    historyLoading = false,
    historyLoaded = false,
    historyError = '',
    historyCursor = null,
  } = state;
  const locked = busy || confirming || recoveryRequired;
  const selectedRole = nextRole === null ? 'none' : nextRole;
  const recoveryId = operation?.id || requestId;
  const manualOperationId = manualRequired ? operation?.id : null;
  return (
    `<section id="account-management-section" class="panel account-management" aria-labelledby="account-management-title" ${busy ? 'aria-busy="true"' : ''}>\n` +
    `  <div class="panel-heading"><div>` +
    `<h2 id="account-management-title">계정 권한과 이용 상태</h2>` +
    `<p class="muted">사용자 목록에서 대상을 선택한 뒤 변경 내용을 먼저 확인해 주세요.</p></div>` +
    `${
      target
        ? `<button id="account-clear-target" type="button" class="button secondary small" data-action="account-clear-target" ${locked ? 'disabled' : ''}>대상 선택 해제</button>`
        : ''
    }` +
    `</div>\n` +
    `  ${
      target
        ? `<div id="account-change-target" class="account-change-target"><h3>선택한 계정</h3>` +
          `<strong>${esc(target.displayName || '이름 없음')}</strong><p>` +
          `${esc(target.email || '이메일 없음')}</p><p class="record-meta">Firebase UID <code>` +
          `${esc(target.uid)}</code></p>` +
          `<p class="record-meta">목록에서 확인한 상태 · ${esc(summary(target))}</p></div>\n` +
          `   <form id="account-change-preview-form" class="account-change-form">` +
          `<div class="account-change-controls">` +
          `<label class="field" for="account-change-type"><span>변경 항목</span>` +
          `<select id="account-change-type" ${locked ? 'disabled' : ''}>` +
          `<option value="role" ${selected(changeType, 'role')}>역할 변경·철회</option>` +
          `<option value="disabled" ${selected(changeType, 'disabled')}>계정 활성·비활성</option>` +
          `</select></label>\n` +
          `    ${
            changeType === 'role'
              ? `<label class="field" for="account-next-role"><span>변경할 역할</span>` +
                `<select id="account-next-role" ${locked ? 'disabled' : ''}>` +
                `<option value="student" ${selected(selectedRole, 'student')}>학생</option>` +
                `<option value="teacher" ${selected(selectedRole, 'teacher')}>교사</option>` +
                `<option value="admin" ${selected(selectedRole, 'admin')}>관리자</option>` +
                `<option value="none" ${selected(selectedRole, 'none')}>역할 철회 · 미승인</option>` +
                `</select></label>`
              : `<label class="field" for="account-next-disabled"><span>변경할 계정 상태</span>` +
                `<select id="account-next-disabled" ${locked ? 'disabled' : ''}>` +
                `<option value="enabled" ${nextDisabled ? '' : 'selected'}>활성</option>` +
                `<option value="disabled" ${nextDisabled ? 'selected' : ''}>비활성</option>` +
                `</select></label>`
          }\n` +
          `    <label class="field" for="account-change-reason"><span>변경 사유 · 필수</span>` +
          `<select id="account-change-reason" required ${locked ? 'disabled' : ''}>` +
          `<option value="">변경 사유 선택</option>` +
          `${ACCOUNT_CHANGE_REASONS.map(
            ([value, label]) =>
              `<option value="${esc(value)}" ${selected(reason, value)}>${esc(label)}` +
              `</option>`,
          ).join('')}` +
          `</select></label></div>\n` +
          `    <p class="record-meta">변경은 서버에서 권한과 대상 상태를 다시 확인한 뒤 처리합니다. 변경 후 대상 사용자는 다시 로그인해야 합니다.</p>` +
          `<button id="account-change-preview-submit" type="submit" class="button secondary" ${locked || !reason ? 'disabled' : ''}>변경 내용 미리 확인</button>\n` +
          `   </form>\n` +
          `   ${
            preview
              ? `<article id="account-change-preview" class="account-change-preview" aria-labelledby="account-change-preview-title">` +
                `<h3 id="account-change-preview-title">서버에서 확인한 변경 내용</h3>` +
                `${comparison(preview.before, preview.after)}` +
                `<p class="record-meta">변경 사유 · ${esc(reasonLabels[reason] || '확인 필요')}</p>` +
                `<button id="account-open-confirm" type="button" class="button primary" data-action="account-open-confirm" ${locked ? 'disabled' : ''}>변경 확인으로 이동</button>` +
                `</article>`
              : ''
          }`
        : !operation
          ? '<p class="account-change-empty muted">전체 사용자 목록에서 계정 관리 버튼을 눌러 대상을 선택해 주세요.</p>'
          : ''
    }\n` +
    `<div id="account-change-outcome">` +
    `  ${
      error
        ? `<p id="account-change-error" tabindex="-1" class="access-note access-error" role="alert">` +
          `${esc(error)}</p>`
        : ''
    }\n` +
    `  ${
      notice
        ? `<p id="account-change-notice" tabindex="-1" class="access-note" role="status">${esc(notice)}` +
          `</p>`
        : ''
    }\n` +
    `  ${
      busy
        ? `<p id="account-change-status" class="record-meta" role="status">` +
          `${
            phase === 'preview'
              ? '변경 가능한 내용을 확인하고 있습니다.'
              : phase === 'recover'
                ? '저장된 처리 결과를 확인하고 있습니다.'
                : '계정 변경 결과를 확인하고 있습니다.'
          }` +
          `</p>`
        : ''
    }\n` +
    `  ${result(operation, busy)}</div>\n` +
    `  ${
      recoveryRequired && !operation && recoveryId
        ? `<div class="account-change-recovery">` +
          `<p class="record-meta">요청 결과가 확인되지 않아 새 변경을 잠시 막았습니다. 저장된 결과부터 확인해 주세요.</p>` +
          `<button id="account-change-recover" type="button" class="button secondary" data-action="account-recover" data-operation-id="${esc(recoveryId)}" ${busy ? 'disabled' : ''}>결과 재확인</button>` +
          `</div>`
        : ''
    }\n` +
    `  ${
      canRetry
        ? `<div class="account-change-recovery">` +
          `<p class="record-meta">저장된 요청이 아직 확인되지 않았습니다. 처음 확인한 변경 내용을 같은 요청으로 재확인합니다.</p>` +
          `<button id="account-change-retry" type="button" class="button secondary" data-action="account-retry-apply" ${busy ? 'disabled' : ''}>같은 요청으로 다시 확인</button>` +
          `</div>`
        : ''
    }\n` +
    `  ${
      confirming && preview && target
        ? `<dialog id="account-change-confirm-dialog" class="account-change-dialog" aria-labelledby="account-change-confirm-title" aria-describedby="account-change-confirm-note">` +
          `<h2 id="account-change-confirm-title">계정 변경을 확인해 주세요</h2><p><strong>` +
          `${esc(target.displayName || '이름 없음')}` +
          `</strong> · ${esc(target.email || '이메일 없음')}</p>` +
          `<p class="record-meta">Firebase UID <code>${esc(preview.uid)}</code></p>` +
          `${comparison(preview.before, preview.after)}<p>변경 사유 · <strong>` +
          `${esc(reasonLabels[reason] || '확인 필요')}</strong></p>` +
          `<p id="account-change-confirm-note" class="principle-note">위 계정과 변경 내용을 확인했습니다. 적용하면 기존 로그인과 접근 권한이 달라질 수 있으며, 대상 사용자는 다시 로그인해야 합니다.</p>` +
          `<div class="account-change-dialog-actions">` +
          `<button id="account-change-cancel" type="button" class="button secondary" data-action="account-cancel-confirm" autofocus>취소</button>` +
          `<button id="account-change-apply" type="button" class="button primary" data-action="account-apply">확인하고 적용</button>` +
          `</div></dialog>`
        : ''
    }\n` +
    ` </section>\n` +
    ` <section id="account-history-section" class="panel account-history" aria-labelledby="account-history-title" ${historyLoading ? 'aria-busy="true"' : ''}>` +
    `<div class="panel-heading"><div><h2 id="account-history-title" tabindex="-1">계정 변경 이력</h2>` +
    `<p class="muted">최근 작업과 처리 결과를 확인할 수 있습니다.</p></div>` +
    `<button id="account-history-reload" type="button" class="button secondary small" data-action="account-history-reload" ${historyLoading ? 'disabled' : ''}>최근 이력 조회</button>` +
    `</div>\n` +
    `  ${
      historyLoading
        ? '<p class="record-meta" role="status">계정 변경 이력을 확인하고 있습니다.</p>'
        : ''
    }\n` +
    `  ${
      historyError
        ? `<p id="account-history-error" tabindex="-1" class="access-note access-error" role="alert">` +
          `${esc(historyError)}</p>`
        : ''
    }\n` +
    `  ${
      !historyLoaded && !historyLoading && !historyError
        ? '<p class="muted">최근 이력 조회를 눌러 변경 내역을 확인해 주세요.</p>'
        : ''
    }\n` +
    `  ${
      historyLoaded && !historyLoading && !historyError
        ? history.length
          ? `<p id="account-history-scroll-note" class="record-meta">표가 화면보다 넓으면 좌우로 움직여 확인하세요.</p>` +
            `<div id="account-history-table-wrap" class="table-wrap account-history-table-wrap" tabindex="0" role="region" aria-label="계정 변경 이력 표" aria-describedby="account-history-scroll-note">` +
            `<table class="data-table account-history-table">` +
            `<caption class="sr-only">계정 변경 시각, 수행자, 대상, 변경 종류, 이전·이후 상태, 사유와 결과</caption>` +
            `<thead><tr><th scope="col">시각</th><th scope="col">수행자·대상</th>` +
            `<th scope="col">변경 내용</th><th scope="col">사유</th><th scope="col">처리 결과</th>` +
            `</tr></thead><tbody>` +
            `${history
              .map(
                item =>
                  `<tr data-account-operation="${esc(item.id)}"><th scope="row">` +
                  `<time datetime="${esc(new Date(item.createdAt).toISOString())}">` +
                  `${esc(timeLabel(item.createdAt))}</time></th><td>` +
                  `<span class="record-meta">수행자</span><code>${esc(item.actorUid)}</code>` +
                  `<span class="record-meta">대상</span><code>${esc(item.uid)}</code></td><td>` +
                  `<strong>${item.type === 'role' ? '역할 변경·철회' : '계정 활성·비활성'}</strong><p>` +
                  `${esc(summary(item.before))}<br><span aria-hidden="true">→ </span>` +
                  `<span class="sr-only">변경 후 </span>${esc(summary(item.after))}</p></td><td>` +
                  `${esc(reasonLabels[item.reason] || '확인 필요')}</td><td>` +
                  `<span class="tag ${
                    item.status === 'completed'
                      ? 'green'
                      : item.status === 'rejected'
                        ? 'peach'
                        : 'lilac'
                  }">` +
                  `${esc(
                    manualCodes.includes(item.code) || item.id === manualOperationId
                      ? '수동 점검 필요'
                      : outcomeLabels[item.status] || '확인 필요',
                  )}` +
                  `</span>` +
                  `${
                    pending(item.status, item.code) && item.id !== manualOperationId
                      ? `<button type="button" class="button secondary small" data-action="account-recover" data-operation-id="${esc(item.id)}" ${busy ? 'disabled' : ''}>결과 재확인</button>`
                      : ''
                  }` +
                  `</td></tr>`,
              )
              .join('')}` +
            `</tbody></table></div>`
          : '<p class="account-change-empty muted">아직 계정 변경 내역이 없습니다.</p>'
        : ''
    }\n` +
    `  ${
      historyLoaded && historyCursor && !historyLoading && !historyError
        ? '<button id="account-history-next" type="button" class="button secondary small" data-action="account-history-next">이전 이력 조회</button>'
        : ''
    }\n` +
    ` </section>`
  );
}

const boundDialogs = new WeakSet();
export function syncAccountManagementDialog(state, { onCancel = () => {} } = {}) {
  syncAdminActionFocus(state);
  const dialog = globalThis.document?.getElementById('account-change-confirm-dialog');
  if (!dialog) return;
  if (!boundDialogs.has(dialog)) {
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      onCancel();
    });
    boundDialogs.add(dialog);
  }
  if (state.confirming && !dialog.open) dialog.showModal();
  else if (!state.confirming && dialog.open) dialog.close();
}
