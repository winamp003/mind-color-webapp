import { escapeHtml as esc } from '../ui.js';
import { activeAutoShare, AUTO_SHARE_FIELDS } from '../auto-sharing.js';
import { privacyText } from '../privacy-text.js';

export function renderAutomaticSettings(consent, scope) {
  const current = activeAutoShare(consent, scope),
    enabled = !!(consent.teacher && scope?.active && !consent.busy);
  const option = key =>
    '<label class="check-option"><input type="checkbox" name="' +
    key +
    '" ' +
    (current?.[key] ? 'checked ' : '') +
    (!enabled ? 'disabled' : '') +
    '><span>' +
    AUTO_SHARE_FIELDS[key] +
    (key === 'color'
      ? '만 · 직접 쓴 색의 의미는 제외'
      : key === 'emotions'
        ? ' · 직접 적은 감정 단어도 포함'
        : ' · 공유한 항목만 집계') +
    '</span></label>';
  return (
    '<section class="panel automatic-settings" aria-labelledby="automatic-heading">' +
    '<h2 id="automatic-heading">저장할 때 선생님께 자동 공유 · 선택</h2>' +
    '<p>새로 저장하는 활동에서 선택한 항목만 ' +
    (scope?.active
      ? '<strong>' + esc(scope.className) + '</strong> 담당 선생님께'
      : '현재 학급 담당 선생님께') +
    privacyText().autoLead +
    '</p>' +
    '<p class="principle-note">이전 기록, 일기, 사진, AI 대화와 분석은 자동 공유하지 않아요. 선생님이 바뀌거나 학급을 옮기면 다시 선택해요.</p>' +
    '<p role="status" id="auto-status">' +
    (current
      ? '자동 공유 중 · ' +
        Object.keys(AUTO_SHARE_FIELDS)
          .filter(k => current[k])
          .map(k => AUTO_SHARE_FIELDS[k])
          .join(' · ')
      : consent.autoShare
        ? '이 학급에 유효한 자동 공유 동의가 없어요.'
        : '자동 공유 꺼짐') +
    '</p>' +
    (!consent.teacher
      ? '<p>위에서 선생님께 기록 공유하기를 켠 뒤 별도로 선택해 주세요.</p>'
      : !scope?.active
        ? '<p>활성 학급에 배정되어야 선택할 수 있어요.</p>'
        : '') +
    '<form id="auto-sharing-form" data-class="' +
    esc(scope?.classId || '') +
    '" data-epoch="' +
    esc(String(scope?.teacherEpoch ?? 0)) +
    '">' +
    Object.keys(AUTO_SHARE_FIELDS).map(option).join('') +
    '<p class="record-meta">범위를 바꾸거나 철회하면 이전 자동 공유 사본은 선생님이 볼 수 없어요. 개별 공유와 수행평가 제출은 별도로 관리해요.</p>' +
    '<div class="consent-actions"><button type="submit" class="button primary small" ' +
    (!enabled ? 'disabled' : '') +
    '>선택한 항목 자동 공유에 동의</button>' +
    (consent.autoShare
      ? '<button type="submit" class="button secondary small" value="withdraw" ' +
        (consent.busy ? 'disabled' : '') +
        '>자동 공유 철회</button>'
      : '') +
    '</div></form></section>'
  );
}
export function renderSavePrivacy(plan, draft) {
  if (!plan) return '';
  const privateOnly = !!draft.privateOnly;
  const note =
    plan.field && !privateOnly
      ? esc(plan.className) +
        ' 담당 선생님께 ' +
        AUTO_SHARE_FIELDS[plan.field] +
        (plan.field === 'color' ? '만' : ' 단어만') +
        ' 공유' +
        (plan.statistics ? ' · 변화 통계 포함' : ' · 통계 제외')
      : plan.existingAuto && !plan.field
        ? '이전에 자동 공유한 항목은 공유·제출 관리에서 취소할 수 있어요.'
        : '이번 저장에서 새로 공유되는 항목이 없어요.';
  return (
    '<div class="save-privacy"><p class="record-meta" aria-live="polite">' +
    note +
    '</p>' +
    (plan.manual
      ? '<p class="record-meta">개별 공유·제출 사본은 공유·제출 관리에서 취소해 주세요.</p>'
      : '') +
    (plan.field
      ? '<label class="check-option"><input type="checkbox" name="privateOnly" id="private-only" ' +
        (privateOnly ? 'checked ' : '') +
        '><span>' +
        (plan.manual ? '이 기록의 자동 공유만 취소' : privacyText().autoSkip) +
        '</span></label>'
      : '') +
    '</div>'
  );
}
