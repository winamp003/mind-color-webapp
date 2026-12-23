import { escapeHtml as esc } from '../ui.js';
import { CONSENT_VERSION, CHOICES } from '../consent-policy.js';
import { helpRequestLine, privacyText } from '../privacy-text.js';

const labels = {
  service: [
    '개인 마음 기록 저장',
    '계정에 날짜, 색과 의미, 감정, 제목과 글을 저장해요. 동의하지 않으면 새 기록을 저장하거나 수정할 수 없어요.',
  ],
  teacher: [
    '선생님께 기록 공유하기',
    '기록별 공유를 직접 선택할 수 있어요. 색과 감정은 아래에서 별도로 동의해야 저장할 때 자동 공유돼요.',
  ],
  text: [
    'AI 텍스트 대화에 동의해요',
    '보내는 메시지와 직접 고른 참고 표현만 OpenAI에 보내요. 이름이나 연락처를 쓰지 마세요.',
  ],
  photo: [
    'AI 사진 설명에 동의해요',
    '설명을 요청한 사진만 OpenAI에 보내요. 얼굴과 이름이 보이는 사진은 피하세요.',
  ],
  research: [
    '연구 자료 검색',
    '검색을 누르면 정해진 연구 주제만 OpenAI에 보내요. 글이나 사진을 검색어로 쓰지 않아요.',
  ],
  learning: [
    '맞춤 학습지에 감정 활용',
    '기록을 따로 선택해야 해요. 동의한 감정·학습 선호, 교사가 입력한 지원 요구·학습 수준과 문항 등이 OpenAI로 전송될 수 있어요. 동의하지 않아도 기본 학습지는 이용할 수 있어요.',
  ],
};
const stamp = ms =>
  new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ms);
const action = (key, label, primary = false) =>
  '<button type="button" class="button ' +
  (primary ? 'primary' : 'secondary') +
  ' small" id="consent-action-' +
  key +
  '" data-consent-action="' +
  key +
  '">' +
  label +
  '</button>';
function term(s) {
  return (
    s.term.schoolYear +
    '학년도 · 동의서 v' +
    CONSENT_VERSION +
    ' · ' +
    stamp(s.term.ends) +
    ' 전까지 (한국 시간)'
  );
}
function status(s) {
  if (s.loading) return '<p role="status">내 동의 상태를 확인하고 있어요.</p>';
  if (s.error)
    return (
      '<p role="alert" class="form-error">' +
      esc(s.error) +
      '</p>' +
      (!s.ready ? action('retry', '다시 확인') : '')
    );
  if (s.busy) return '<p role="status">선택을 저장하고 있어요.</p>';
  if (s.expired)
    return '<p class="principle-note">유효기간이나 동의서가 바뀌었어요. 이전 선택은 적용되지 않아요.</p>';
  if (!s.current) return '<p>아직 선택을 저장하지 않았어요.</p>';
  return (
    '<p class="record-meta" role="status">' +
    (s.service ? '기록 저장에 동의함' : '기록 저장에 동의하지 않음') +
    ' · 마지막 선택 ' +
    stamp(s.updatedAt) +
    '</p>'
  );
}
export function renderConsentStart(s, page) {
  if (page === 'settings') return '';
  if (!s.ready || s.error) return '<aside class="access-note">' + status(s) + '</aside>';
  if (s.service) return '';
  if (s.current)
    return '<aside class="access-note">현재 새 기록 저장과 AI 이용은 꺼져 있어요. <a class="text-link" href="#/student/settings">내 선택 바꾸기</a></aside>';
  return (
    '<section class="panel consent-start" aria-labelledby="consent-start-title">' +
    '<h2 id="consent-start-title">내 기록을 어떻게 사용할까요?</h2>' +
    '<p>' +
    labels.service[1] +
    privacyText().consentStart +
    '</p>' +
    '<p class="record-meta">' +
    term(s) +
    '</p>' +
    status(s) +
    '<div class="consent-actions">' +
    (s.busy
      ? ''
      : action('accept', '기본 기록 저장에 동의', true) + action('decline', '동의하지 않기')) +
    '<a class="text-link" href="#/student/settings">자세한 안내와 항목별 선택</a></div></section>'
  );
}
function history(s) {
  if (!s.events) return '';
  return (
    '<section class="consent-history"><h3>최근 변경 이력 · 최대 10건</h3>' +
    (!s.events.length
      ? '<p>저장된 이력이 없어요.</p>'
      : '<ol>' +
        s.events
          .map(row => {
            const chosen = CHOICES.filter(k => row.choices[k]).map(k => labels[k][0]);
            return (
              '<li><strong>' +
              esc(stamp(row.updatedAt.toMillis())) +
              '</strong> · ' +
              esc(row.schoolYear) +
              '학년도 v' +
              esc(row.version) +
              '<p>' +
              (chosen.join(' · ') || '동의한 항목 없음') +
              (row.autoShare
                ? ' · 자동 공유 ' +
                  [
                    row.autoShare.color ? '마음색' : '',
                    row.autoShare.emotions ? '감정' : '',
                    row.autoShare.statistics ? '변화 통계' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : '') +
              '</p></li>'
            );
          })
          .join('') +
        '</ol>') +
    '</section>'
  );
}
export function renderAccountConsent(s) {
  const option = key =>
    '<label class="check-option"><input type="checkbox" id="ai-consent-' +
    key +
    '" data-ai-consent="' +
    key +
    '" ' +
    ((s.pending ?? s)[key] ? 'checked ' : '') +
    (!s.ready || s.busy || (!s.service && key !== 'service') ? 'disabled' : '') +
    '><span><strong>' +
    labels[key][0] +
    '</strong><small>' +
    labels[key][1] +
    '</small></span></label>';
  return (
    '<section class="panel ai-consent-settings" aria-labelledby="ai-consent-title">' +
    '<h1 id="ai-consent-title">개인정보와 AI 이용</h1><p class="record-meta">' +
    term(s) +
    '</p>' +
    '<p>' +
    privacyText().settingsLead +
    '</p>' +
    // Staff duties on: reading under the paper consent does not follow the choices below.
    (privacyText().settingsNote
      ? '<p class="principle-note">' + privacyText().settingsNote + '</p>'
      : '') +
    status(s) +
    '<h2>기록 저장에 필요해요</h2>' +
    option('service') +
    (!s.current && s.ready && !s.busy ? action('decline', '동의하지 않기') : '') +
    '<p class="record-meta">기록 저장을 끄면 아래 선택도 모두 꺼져요. 이미 저장한 기록은 직접 확인하고 삭제할 수 있어요.</p>' +
    '<h2>원하는 기능만 선택해요</h2>' +
    CHOICES.slice(1).map(option).join('') +
    '<p class="principle-note">교사 공유를 끄면 자동 공유 사본의 열람과 새 공유가 중단돼요. 개별 공유하거나 제출한 기록은 <a class="text-link" href="#/student/records">마음 기록</a>에서 학급별로 취소해 주세요. 수행평가 제출은 별도 선택이에요.</p>' +
    '<p>AI 동의를 끄면 다음 전송부터 중단돼요. 이미 전송한 내용은 회수되지 않아요. 학습지 활용을 다시 켤 때는 기록도 다시 선택해 주세요.</p>' +
    `<p>${helpRequestLine()}</p>` +
    // Decided 2026-12-22 (C33): no longer marked virtual-only. Retention, overseas processing and the
    // contact point are the school's, stated on its paper consent form. CONSENT_VERSION stays 1 (C25).
    '<details><summary>개인정보 처리 안내</summary>' +
    '<p>Firebase에서 로그인과 학급 접근을 확인하고 Firestore에 기록과 동의 이력을 저장해요. 사진과 AI 대화 원문은 내 마음 기록이나 교사 화면에 자동 저장하지 않아요.</p>' +
    '<p>수행평가 제출을 취소해도 제출 사본은 보존돼요. 동의 기간은 데이터 삭제 날짜가 아니에요. 보관·파기 기간, 국외 처리, 문의처는 학교에서 받은 동의서 안내를 따라요.</p>' +
    '<p>이 화면의 선택은 학교 동의서나 보호자 확인을 대신하지 않아요.</p></details>' +
    '<div class="consent-actions">' +
    (s.ready ? action('history', s.events ? '이력 닫기' : '내 변경 이력 보기') : '') +
    '<a class="button secondary small" href="#/student/home">학생 홈으로</a></div>' +
    history(s) +
    '</section>'
  );
}
