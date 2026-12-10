import { escapeHtml as esc, icon } from '../ui.js';
import { renderHelpContacts } from './help-contacts.js';
const contextLabels = {
  emotions: '내가 고른 감정',
  colorName: '내가 고른 마음색',
  statement: '내가 쓴 글 일부',
  photoDescription: '내가 확인한 사진 설명',
};
function renderExpressionOptions(state, available) {
  if (!available || state.continuation || state.ended) return '';
  const options = Object.entries(contextLabels).filter(([field]) =>
    Object.hasOwn(available, field),
  );
  if (!options.length) return '';
  return (
    `<fieldset class="chat-expression-options"><legend>대화에 참고할 내 표현 · 선택</legend>` +
    `<p class="muted">고른 표현은 이 대화가 이어지는 동안 참고해요.</p>` +
    `${options
      .map(([field, label]) => {
        const value = available[field],
          checked = JSON.stringify(state.expressionContext?.[field]) === JSON.stringify(value);
        return (
          `<label class="check-option">` +
          `<input id="chat-context-${field}" type="checkbox" data-expression-context="${field}" ${checked ? 'checked' : ''} ${state.busy ? 'disabled' : ''}>` +
          `<span><strong>${label}</strong><small>` +
          `${esc(Array.isArray(value) ? value.join(', ') : value)}</small></span></label>`
        );
      })
      .join('')}` +
    `</fieldset>`
  );
}
export function renderAiConsentSettings(state) {
  return (
    `<section class="panel ai-consent-settings" aria-labelledby="ai-consent-title">` +
    `<h1 id="ai-consent-title">개인정보와 AI 이용</h1>` +
    `<p class="muted">마음 기록은 기본 비공개예요. 공유·제출은 내가 저장한 기록에서 따로 선택해요. AI를 사용하지 않아도 기록할 수 있어요.</p>` +
    `<label class="check-option">` +
    `<input id="ai-consent-text" type="checkbox" data-ai-consent="text" ${state.text ? 'checked' : ''}>` +
    `<span><strong>AI 텍스트 대화에 동의해요</strong>` +
    `<small>내가 보내는 메시지와 선택한 참고 표현을 OpenAI로 보내요. 이름·주소·연락처는 보내지 마세요.</small></span>` +
    `</label><label class="check-option">` +
    `<input id="ai-consent-photo" type="checkbox" data-ai-consent="photo" ${state.photo ? 'checked' : ''}>` +
    `<span><strong>AI 사진 설명에 동의해요</strong>` +
    `<small>분석을 요청할 때만 선택한 사진을 OpenAI로 보내요. 얼굴이나 이름이 보이는 사진은 보내지 마세요.</small>` +
    `</span></label>` +
    `<p class="principle-note">동의는 이 브라우저에서 계정별로 기억해요. 끄면 다음 전송부터 적용돼요. 이미 전송된 내용에 소급해서 적용되지는 않아요.</p>` +
    `<p class="muted">이 앱은 사진과 대화를 자동 저장하거나 교사에게 공유하지 않아요.</p>` +
    `<a class="button secondary" href="#/student/home">학생 홈으로</a></section>`
  );
}
export function renderChat(
  state,
  {
    embedded = false,
    demo = false,
    activity = false,
    availableExpressionContext = null,
    referencePanel = '',
  } = {},
) {
  if (demo && !activity)
    return (
      '<section class="panel"><h2>AI 대화는 선택사항이에요</h2>' +
      '<p>개발용 체험에서는 AI와 서버를 연결하지 않아요. 색·감정·글쓰기와 확인·저장은 모두 시험할 수 있어요.</p>' +
      '<p class="principle-note">실제 서비스에서는 별도로 입력한 대화에 동의한 경우에만 AI를 사용할 수 있어요.</p>' +
      '</section>'
    );

  const header = embedded
    ? ''
    : `<div class="page-heading"><div><h1>나의 말로, 마음 이야기</h1>` +
      `<p class="muted">감정의 이름과 의미는 내가 정해요. AI는 생각을 돕는 질문을 하나씩 건네요.</p></div>` +
      `<span class="record-meta">이번 대화 ${state.turns}회 · 최대 8회</span></div>`;
  return (
    `${header}${
      demo
        ? `<p class="access-note demo-chat-notice" role="status">가상 AI 대화 체험 · 입력은 외부로 전송되지 않아요.</p>`
        : ``
    }` +
    `<div class="chat-layout">` +
    `<section class="panel chat-panel" aria-label="마음 표현 대화">` +
    `<div class="chat-intro">${icon('leaf')}<p>` +
    `${
      state.ended
        ? '대화를 마쳤어요. 새 대화는 언제든 시작할 수 있어요.'
        : '오늘 이야기하고 싶은 순간이나 마음을 적어 보세요. 잘 모르겠다고 말하거나 표현을 고쳐도 괜찮아요.'
    }` +
    `</p></div>` +
    `<div id="chat-messages" class="chat-messages" role="log" aria-label="대화 내용" aria-live="polite" aria-relevant="additions">` +
    `${state.messages
      .map(
        message =>
          `<article class="chat-message ${
            message.role === 'user' ? 'student-message' : 'guide-message'
          }">` +
          `<span>${message.role === 'user' ? '나의 표현' : 'AI의 질문'}</span><p>` +
          `${esc(message.content)}</p></article>`,
      )
      .join('')}${
      state.busy
        ? `<article class="chat-message student-message pending-message">` +
          `<span>나의 표현</span><p>${esc(state.draft.trim())}</p></article>` +
          `<p id="chat-request-status" class="chat-status chat-typing" role="status">답변 작성 중...</p>`
        : ''
    }` +
    `</div>` +
    `${
      state.redacted
        ? '<p class="access-note">이메일·전화번호 등 감지된 일부 정보를 가린 텍스트로 전송했어요. 자동 가림이 모든 개인정보를 찾아내지는 못해요.</p>'
        : ''
    }` +
    `<p class="form-error" role="alert">${esc(state.error)}</p>` +
    `<form id="chat-form" aria-busy="${state.busy}">` +
    `<label class="field" for="chat-input"><span>지금 나누고 싶은 이야기</span>` +
    `<textarea id="chat-input" maxlength="600" rows="2" aria-describedby="chat-keyboard-help" placeholder="예: 오늘 발표를 마치고 여러 마음이 들었어요." ${state.busy ? 'readonly' : ''} ${state.ended || state.remaining === 0 ? 'disabled' : ''}>` +
    `${esc(state.busy ? '' : state.draft)}</textarea></label>` +
    `<div class="chat-compose-footer">` +
    `<small id="chat-keyboard-help" class="record-meta">Enter로 보내기 · Shift+Enter로 줄바꿈</small>` +
    `<span class="record-meta"><span id="chat-count">${state.draft.length}` +
    `</span> / 600자</span>` +
    `<button class="button primary" type="submit" ${
      state.busy || state.ended || state.remaining === 0 ? 'disabled' : ''
    }>` +
    `${icon('chat')}이야기 보내기</button></div>` +
    `${renderExpressionOptions(state, availableExpressionContext)}${
      state.consent
        ? ''
        : `<label class="check-option chat-consent">` +
          `<input id="chat-consent" type="checkbox" ${state.consent ? 'checked' : ''} ${state.busy ? 'disabled' : ''}>` +
          `<span><strong>` +
          `${
            demo
              ? '이 탭에서 가상 대화를 체험하는 데 동의해요.'
              : '입력한 대화와 선택한 참고 표현을 OpenAI로 보내는 데 동의해요.'
          }` +
          `</strong><small>` +
          `${
            demo
              ? '실제 AI나 서버로 전송하지 않아요.'
              : '이 브라우저에서 선택을 기억해요. 사진 파일은 대화에 첨부되지 않아요.'
          }` +
          `</small></span></label>`
    }` +
    `</form><div class="chat-actions">` +
    `${
      state.busy
        ? '<button class="button secondary small" data-action="chat-cancel">요청 취소</button>'
        : ''
    }` +
    `<button class="button secondary small" data-action="chat-reset">새 대화</button>` +
    `<button class="button ghost small" data-action="chat-end">대화 끝내고 지우기</button>` +
    `<a class="text-link" href="#/student/settings">AI 동의 설정</a></div></section>` +
    `<div class="chat-side">${referencePanel}<aside class="panel chat-about">` +
    `<span class="tiny-icon">${icon('heart')}</span><h2>선택은 언제나 나에게</h2>` +
    `<p>정해진 감정을 맞히는 대화가 아니에요. AI의 질문에 답하지 않거나, 내 말을 고치거나, 언제든 그만할 수 있어요.</p>` +
    `<h3>내 기록과 따로 나눠요</h3>` +
    `<p>대화는 이 탭에서만 이어지며 개인 기록이나 선생님 화면에 자동으로 저장·공유하지 않아요. 새로고침·로그아웃·종료 시 앱의 대화 상태를 지워요.</p>` +
    `<p class="principle-note">대화는 최대 8회, 30분 동안 이어져요. 도움이 필요하면 보호자, 믿을 수 있는 교사나 상담 선생님에게 이야기해요. 지금 안전이 걱정된다면 가까운 어른에게 바로 알려요.</p>` +
    `<p class="record-meta">서버에 AI 설정이 없어도 마음 기록 기능은 계속 사용할 수 있어요.</p></aside>` +
    `${renderHelpContacts({ compact: true })}</div></div>` +
    `${
      activity
        ? `<div class="flow-actions activity-actions">` +
          `<button type="button" class="button secondary" data-action="activity-home">홈으로 돌아가기</button>` +
          `<button type="button" class="button primary" data-action="activity-chat-finish">대화 마치고 홈으로</button>` +
          `</div><p class="save-note">대화는 영구 저장하지 않아요. 마친 활동 표시는 이 탭에서만 유지돼요.</p>`
        : ``
    }`
  );
}
