import { escapeHtml as esc, icon } from '../ui.js';
import { renderHelpContacts } from './help-contacts.js';
import { RESEARCH_TOPICS } from '../research-topics.js';
const contextLabels = {
  emotions: '내가 고른 감정 카드',
  ownEmotions: '내 말로 쓴 감정',
  colorName: '내가 고른 마음색',
  statement: '내가 쓴 글 일부',
  photoDescription: '내가 확인한 사진 설명',
};
function renderExpressionOptions(state, available, picker, connected) {
  if (state.ended) return '';
  if (state.continuation)
    return connected
      ? '<p class="record-meta">이 대화에서는 앞서 나눈 내용을 참고해요. 다른 표현을 고르려면 새 대화를 시작해 주세요.</p>'
      : '';
  if (!available && connected)
    return (
      '<button type="button" class="button secondary small" data-expression-open ' +
      (state.busy ? 'disabled' : '') +
      '>내 표현 고르기</button>'
    );
  const options = Object.entries(contextLabels).filter(([field]) =>
    Object.hasOwn(available || {}, field),
  );
  if (!options.length)
    return connected
      ? '<p class="record-meta">지금은 이야기만 보내도 괜찮아요. 사진은 설명을 확인한 뒤에 고를 수 있어요.</p>'
      : '';
  const lock = state.busy ? 'disabled' : '';
  return (
    '<fieldset class="chat-expression-options"><legend>대화에 참고할 내 표현 · 선택</legend>' +
    '<p class="muted">이 탭에서 작성 중인 내용이나 오늘의 최근 기록이에요. 체크한 내용만 첫 메시지와 함께 보내요. 사진 파일은 보내지 않아요.</p>' +
    options
      .map(([field, label]) => {
        const value = available[field];
        const checked = picker
          ? picker.selected[field]
          : JSON.stringify(state.expressionContext?.[field]) === JSON.stringify(value);
        return (
          '<label class="check-option">' +
          '<input id="chat-context-' +
          field +
          '" type="checkbox" data-expression-context="' +
          field +
          '" ' +
          (checked ? 'checked' : '') +
          ' ' +
          lock +
          '>' +
          '<span><strong>' +
          label +
          '</strong><small>' +
          esc(Array.isArray(value) ? value.join(', ') : value) +
          '</small></span></label>' +
          (field === 'statement' && picker ? renderExcerpt(picker, lock) : '')
        );
      })
      .join('') +
    '</fieldset>'
  );
}
function renderExcerpt(picker, lock) {
  return (
    '<button type="button" class="button secondary small" data-expression-excerpt aria-expanded="' +
    picker.excerptOpen +
    '" ' +
    lock +
    '>' +
    (picker.excerptOpen ? '원문 닫기' : '글에서 보낼 부분 고르기') +
    '</button>' +
    (picker.excerptOpen
      ? '<label class="field"><span>보낼 부분을 최대 280자까지 드래그하거나 길게 눌러 선택해 주세요.</span>' +
        '<textarea id="expression-source" readonly rows="5">' +
        esc(picker.source) +
        '</textarea></label>' +
        '<button type="button" class="button secondary small" data-expression-apply ' +
        lock +
        '>선택한 부분만 사용</button>' +
        '<p class="record-meta">선택을 바꾸면 체크가 풀려요. 보낼 내용을 확인하고 다시 체크해 주세요.</p>'
      : '')
  );
}
export function renderChat(
  state,
  {
    embedded = false,
    demo = false,
    activity = false,
    availableExpressionContext = null,
    expressionPicker = undefined,
    expressionSwitch = '',
    referencePanel = '',
    summaryPanel = '',
    summaryAvailable = false,
    // Stage 8: the 도움 요청하기 entry in the help area ('open' | 'closed').
    helpRequests,
  } = {},
) {
  // Stage 6 labels keep three kinds of text apart: the student's own words, the question the AI
  // suggests, and what research found (shown only in the research panel).
  const researchNote = state.research
    ? '<p class="access-note research-attached" role="status">연구 참고 연결됨 · ' +
      esc(RESEARCH_TOPICS[state.research.topic] || '') +
      '. 첫 메시지와 함께 연구 주제와 승인된 자료 번호만 보내요. AI는 연구를 내 감정을 판단하는 데 쓰지 않아요.</p>' +
      '<button type="button" class="button ghost small" data-action="research-detach">연구 참고 빼기</button>'
    : '';
  const header = embedded
    ? ''
    : `<div class="page-heading"><div><h1>나의 말로, 마음 이야기</h1>` +
      `<p class="muted">감정의 이름과 의미는 내가 정해요. AI는 생각을 돕는 질문을 하나씩 건네요.</p></div>` +
      `<span class="record-meta">이번 대화 ${state.turns}회 · 최대 8회</span></div>`;
  return (
    `${expressionSwitch}${header}${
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
          `<span>${message.role === 'user' ? '나의 표현' : 'AI가 제안하는 질문'}</span><p>` +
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
      state.researchUsed
        ? '<p class="record-meta research-used-note">AI가 제안하는 질문은 연구에서 확인한 일반적 경향을 참고했어요. 내 감정을 판단한 것이 아니에요.</p>'
        : ''
    }` +
    `${
      state.redacted
        ? '<p class="access-note">이메일·전화번호 등 감지된 일부 정보를 가린 텍스트로 전송했어요. 자동 가림이 모든 개인정보를 찾아내지는 못해요.</p>'
        : ''
    }` +
    `<p class="form-error" role="alert">${esc(state.error)}</p>` +
    // Consent and the optional context come first, then the message box and its send button (UI v4).
    (summaryPanel ||
      `<form id="chat-form" aria-busy="${state.busy}">` +
        `${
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
                  : '이번 학년도 동안 이 계정에 선택을 기억해요. 사진 파일은 대화에 첨부되지 않아요.'
              }` +
              `</small></span></label>`
        }${renderExpressionOptions(state, expressionPicker?.available || availableExpressionContext, expressionPicker, expressionPicker !== undefined)}${researchNote}` +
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
        `</form>`) +
    `<div class="chat-actions">` +
    `${
      summaryAvailable && state.turns > 0 && !state.busy && !state.summary && !state.ended
        ? '<button class="button primary small" data-action="summary-request">오늘의 마음 정리하기</button>'
        : ''
    }` +
    `${
      state.busy
        ? '<button class="button secondary small" data-action="chat-cancel">요청 취소</button>'
        : ''
    }` +
    `<button class="button secondary small" data-action="chat-reset">새 대화</button>` +
    `<button class="button ghost small" data-action="chat-end">대화 끝내고 지우기</button>` +
    `<a class="text-link" href="#/student/settings">AI 동의 설정</a></div></section>` +
    // Counselling lines lead the side column so they stay near the conversation on phones too.
    `<div class="chat-side">${renderHelpContacts({ compact: true, requests: helpRequests })}` +
    `${referencePanel}` +
    `<aside class="panel chat-about">` +
    `<span class="tiny-icon">${icon('heart')}</span><h2>선택은 언제나 나에게</h2>` +
    `<p>정해진 감정을 맞히는 대화가 아니에요. AI의 질문에 답하지 않거나, 내 말을 고치거나, 언제든 그만할 수 있어요.</p>` +
    `<h3>내 기록과 따로 나눠요</h3>` +
    `<p>대화는 이 탭에서만 이어지며 개인 기록이나 선생님 화면에 자동으로 저장·공유하지 않아요. 새로고침·로그아웃·종료 시 앱의 대화 상태를 지워요.</p>` +
    `<p class="principle-note">대화는 최대 8회, 30분 동안 이어져요. 도움이 필요하면 보호자, 믿을 수 있는 교사나 상담 선생님에게 이야기해요. 지금 안전이 걱정된다면 가까운 어른에게 바로 알려요.</p>` +
    `<p class="record-meta">서버에 AI 설정이 없어도 마음 기록 기능은 계속 사용할 수 있어요.</p></aside>` +
    `</div></div>` +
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
