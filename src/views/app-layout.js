// The signed-in app frame of the real app: header, notices above the page, footer, the guide
// dialog and the fixed panels shown instead of a page. Pure HTML builders; src/main.js decides
// what goes in. Moved unchanged out of src/main.js (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 1).
import { icon, escapeHtml as esc } from '../ui.js';
import { renderAppHeader, renderAppFooter } from './shell.js';

export function renderProviderFeedback({ error, notice }) {
  return error
    ? `<p class="access-note access-error" role="alert">${esc(error)}</p>`
    : notice
      ? `<p class="access-note" role="status">${esc(notice)}</p>`
      : '';
}
export function renderClassNotice({ role, classId, loading, error, consentEpoch }) {
  return (
    (role === 'student' && !classId && !loading && !error
      ? '<p class="access-note" id="class-pending-note">학급 미배정 · 개인 기록부터 시작해요. 학급·반·번호는 나중에 관리자가 배정해요. 공유와 제출은 학급 배정 후 직접 동의할 때만 가능해요.</p>'
      : '') +
    (role === 'student' && consentEpoch > 0
      ? '<p class="access-note">담당 교사 변경 전의 기록은 새 교사에게 자동으로 공개되지 않아요. 공유·제출 관리에서 현재 교사에게 공유할지 다시 확인해 주세요. 이전 제출 사본은 그대로 보존되며 새 활동에서 따로 제출할 수 있어요.</p>'
      : '')
  );
}
export function renderClassPicker(classes, selectedId) {
  return classes?.length
    ? `<label class="class-selector" for="class-selector"><span>승인된 학급</span>` +
        `<select id="class-selector">` +
        `${classes
          .map(
            item =>
              `<option value="${esc(item.id || item.classId)}" ${
                (item.id || item.classId) === selectedId ? 'selected' : ''
              }>` +
              `${esc(
                item.className || item.name || item.id || item.classId,
              )}${item.status === 'inactive' ? ' · 이전 학급(철회 가능)' : ''}` +
              `</option>`,
          )
          .join('')}` +
        `</select></label>`
    : '';
}
export function renderPrivacyNotice({ role, page, noticeRead }) {
  return role === 'student' && page !== 'settings' && !noticeRead
    ? '<aside class="access-note privacy-notice" aria-label="개인정보 이용 안내">' +
        '<p>내 기록은 기본 비공개예요. 별도로 동의한 새 마음색과 감정은 저장할 때 담당 선생님께 공유돼요. AI를 사용할 때는 텍스트와 사진 전송을 각각 선택할 수 있어요.</p>' +
        '<a class="text-link" href="#/student/settings">개인정보와 AI 이용 안내</a>' +
        '<button type="button" class="button secondary small" data-action="dismiss-consent-notice">확인</button>' +
        '</aside>'
    : '';
}
export function renderAccountControls({ busy, googleLinked }) {
  return (
    `<button class="button secondary small google-link-button" data-action="google-link" ${
      busy || googleLinked ? 'disabled' : ''
    }>` +
    `${busy ? 'Google 연결 중…' : googleLinked ? 'Google 연결됨' : 'Google 계정 연결'}` +
    `</button>` +
    `<button class="button secondary small" data-action="logout" ${busy ? 'disabled' : ''}>로그아웃</button>`
  );
}
export function renderDataStatus({ error, loading }) {
  return (
    `${error ? `<p class="access-note access-error" role="alert">${esc(error)}</p>` : ''}` +
    `${loading ? '<p class="access-note" role="status">승인된 기록을 불러오고 있어요.</p>' : ''}`
  );
}
export function renderTeacherDataError() {
  return (
    '<section class="panel empty-state"><h1>학급 데이터를 확인할 수 없어요</h1>' +
    '<p class="muted">서버에서 접근 권한과 기록을 확인할 때까지 통계와 학생 상세를 숨깁니다. 연결과 담당 학급 배정을 확인해 주세요.</p>' +
    '</section>'
  );
}
export function renderTeacherAlertsInactive() {
  return (
    '<section class="panel teacher-support-inactive"><h1>확인 필요 알림</h1>' +
    '<p class="access-note">알림 시범 기능은 실제 서비스에서 활성화되지 않았습니다.</p>' +
    '<p>비공개 기록이나 AI 대화를 자동으로 감시하지 않습니다. 전달 범위·사전 안내·학교 대응 절차·담당자·보존 기간을 확정한 뒤 별도 승인으로 적용합니다.</p>' +
    '<p class="principle-note">교사 알림만으로 긴급 대응이 보장되지 않습니다. 급한 도움이 필요하면 가까운 신뢰할 수 있는 성인에게 바로 알려 주세요.</p>' +
    '</section>'
  );
}
export function renderRecordsLoading() {
  return (
    '<section class="panel empty-state"><h1>기록을 준비하고 있어요</h1>' +
    '<p class="muted">인증된 사용자와 승인된 학급 정보를 확인하고 있어요.</p></section>'
  );
}
export function renderNoTeacherClass() {
  return (
    '<section class="panel empty-state"><h1>승인된 학급이 없어요</h1>' +
    '<p class="muted">관리자에게 교사 배정을 요청해 주세요. 다른 학급의 기록에는 접근할 수 없습니다.</p></section>'
  );
}
export function renderGuideDialog() {
  return (
    `<dialog id="guide-dialog" aria-labelledby="guide-title">` +
    `<form method="dialog">` +
    `<button class="dialog-close button ghost small" aria-label="안내 닫기">` +
    `${icon('close')}</button></form><span class="tiny-icon">${icon('leaf')}</span>` +
    `<h2 id="guide-title">내 마음의 주인은 나예요</h2>` +
    `<p>사진이나 색으로 감정을 단정하지 않아요. 나의 감정은 직접 선택하고 언제든 바꿀 수 있어요.</p>` +
    `<p>기록은 기본 비공개예요. 별도로 동의하면 새 마음색과 감정만 자동 공유돼요. 공유·제출 관리에서 자동 공유, 개별 공유, 수행평가 제출을 모두 해제하면 현재 학급의 선생님께 보이지 않아요. 다른 학급의 동의는 학급을 바꿔 각각 확인해요.</p>` +
    `<p>감정의 종류나 긍정적인 정도로 점수를 매기지 않아요. 관찰하고 표현하며 돌아보는 과정을 함께 살펴봐요.</p>` +
    `<div class="principle-note"><strong>현재는 테스트 계정으로 이용해요.</strong>` +
    `<p>인증된 계정과 승인된 학급에 따라 접근을 제한합니다. 실제 학생 정보는 입력하지 마세요. 글·색·감정과 저장한 마음 정리는 Firestore에 저장해요.</p>` +
    // Everything that can reach OpenAI, each behind its own consent (docs/DEPLOY_PREP_20261219.md 1-2 #5).
    `<p>OpenAI에는 기능마다 따로 동의한 것만 보내요. AI 대화에 입력한 말과 고른 표현(마음 정리를 만들 때는 그 대화도), 설명을 요청한 사진, 연구 자료 검색 주제, 맞춤 학습지에 감정 활용을 동의하고 고른 기록의 감정·학습 선호예요.</p>` +
    `<p>사진과 설명은 기록에 자동으로 저장되지 않아요. 사진 미리보기와 작성 중인 초안은 새로고침이나 로그아웃 시 사라집니다.</p>` +
    `</div></dialog>`
  );
}
// The whole signed-in page: header, notices and page content, footer, guide and leave dialogs.
export function renderAppFrame({
  role,
  activePage,
  nav,
  accountName,
  accountControls,
  notices,
  content,
  className,
  classNotice,
  leaveDialog,
}) {
  return (
    `<div class="ui-preview">` +
    `${renderAppHeader({ role, activePage, nav, accountName, accountControls })}` +
    `<div class="app-layout ui-layout"><div class="workspace">` +
    `<main id="main-content" tabindex="-1">` +
    `${notices}${content}` +
    `</main>` +
    `${renderAppFooter({
      role,
      accountLabel: role === 'admin' ? '운영자' : role === 'teacher' ? '교사' : '학생',
      className,
      classNotice,
    })}` +
    `</div></div>${renderGuideDialog()}` +
    `${leaveDialog}` +
    `</div>`
  );
}
