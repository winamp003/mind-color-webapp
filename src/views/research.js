import { escapeHtml as esc } from '../ui.js';
import { RESEARCH_TOPICS } from '../research-topics.js';

function renderSource(source, { demo = false } = {}) {
  const authors = source.authors.join(', ');
  const textOnlyExtract = source.sourceVersion && source.edition === 'text-only-extract';
  const evidence = [source, ...(source.additionalEvidence || [])];
  return (
    `<li class="research-source">\n` +
    `   <h3>${esc(source.title)}</h3>\n` +
    `   <p class="record-meta">` +
    `${esc(authors)} · ${source.year} · ${esc(source.journal)}</p>\n` +
    `   ${
      textOnlyExtract
        ? `<p class="record-meta research-excerpt-note">` +
          `${
            demo
              ? '개인정보 보호를 위해 일부 내용을 제외한 논문 발췌본을 참고하는 로컬 시연입니다.'
              : '개인정보 보호를 위해 일부 내용을 제외한 논문 발췌본을 검색했습니다.'
          }` +
          `</p>`
        : ''
    }\n` +
    `   ${evidence
      .map(
        ({ claim, quote }) =>
          `<div class="research-evidence"><p><strong>쉬운 한국어 요약</strong> ${esc(claim)}</p>` +
          `<blockquote>${esc(quote)}</blockquote></div>`,
      )
      .join('')}\n` +
    `   ${source.scopeNote ? `<p class="record-meta">${esc(source.scopeNote)}</p>` : ''}\n` +
    `   ${
      source.sourceVersion
        ? `<p class="record-meta">자료 버전 ${esc(source.sourceVersion)}</p>`
        : ''
    }\n` +
    `   ${
      source.licenceUrl
        ? `<p class="record-meta">` +
          `<a href="${esc(source.licenceUrl)}" target="_blank" rel="noopener noreferrer">CC BY 4.0</a> · 요약은 한국어로 작성했어요.</p>`
        : ''
    }\n` +
    `   ${source.doi ? `<p class="record-meta">DOI ${esc(source.doi)}</p>` : ''}\n` +
    `   ${
      source.url
        ? `<a class="text-link" href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">원문 보기<span class="sr-only"> (새 창)</span>` +
          `</a>`
        : ''
    }\n` +
    ` </li>`
  );
}

export function renderResearch(state, context = null) {
  if (context) return renderActivityResearch(state, context);
  const options = Object.entries(RESEARCH_TOPICS)
    .map(
      ([topic, label]) =>
        `<option value="${esc(topic)}" ${state.topic === topic ? 'selected' : ''}>` +
        `${esc(label)}</option>`,
    )
    .join('');
  const status = state.busy
    ? '참고 자료를 찾고 있어요…'
    : state.status === 'no-evidence'
      ? '관련 연구 근거를 확인하지 못했어요.'
      : state.status === 'ok'
        ? `참고 자료 ${state.sources.length}개를 찾았어요.`
        : '';
  return (
    `<section class="panel research-panel" aria-labelledby="research-title">\n` +
    `  <h2 id="research-title">연구 근거 보기</h2>\n` +
    `  <p class="muted">궁금한 주제를 골라 승인된 연구 자료를 살펴볼 수 있어요.</p>\n` +
    `  <button type="button" id="research-toggle" class="button secondary small" data-action="research-toggle" aria-expanded="${state.open}" aria-controls="research-panel">` +
    `${state.open ? '연구 근거 닫기' : '연구 근거 보기'}</button>\n` +
    `  <div id="research-panel" ${state.open ? '' : 'hidden'}>\n` +
    `   ${
      state.open
        ? `<form id="research-search-form" aria-busy="${state.busy}">` +
          `<label class="field" for="research-topic"><span>찾을 주제</span>\n` +
          `    <select id="research-topic" name="topic" required ${state.busy ? 'disabled' : ''}>` +
          `<option value="">주제를 골라 주세요</option>${options}</select>\n` +
          `   </label><label class="check-option">` +
          `<input type="checkbox" id="research-consent" ${state.consent ? 'checked' : ''}>\n` +
          `    <span><strong>선택한 주제를 OpenAI로 보내는 데 동의해요.</strong>` +
          `<small>검색에는 내가 고른 주제만 사용해요. 이번 학년도 동안 이 계정에 선택을 기억해요.</small></span>\n` +
          `   </label>` +
          `<button id="research-search" type="submit" class="button primary small" ${
            state.busy || !state.consent || !state.topic ? 'disabled' : ''
          }>자료 찾기</button>` +
          `${
            state.busy
              ? '<button id="research-cancel" type="button" class="button secondary small" data-action="research-cancel">검색 취소</button>'
              : ''
          }` +
          `</form>\n` +
          `   <p id="research-status" class="record-meta" role="status">${status}</p>\n` +
          `   ${
            state.error
              ? `<p id="research-error" class="form-error" role="alert">${esc(state.error)}</p>`
              : ''
          }\n` +
          `   ${
            state.sources.length
              ? `<ul id="research-results" class="research-results">` +
                `${state.sources.map(source => renderSource(source)).join('')}</ul>` +
                `<p class="record-meta">자료의 연구 대상과 상황에 따라 결과를 해석해요.</p>`
              : ''
          }`
        : ''
    }\n` +
    `  </div>\n` +
    ` </section>`
  );
}

// Stage 6: in the real conversation, verified cards can inform the AI's first question. Only the
// research server's account-bound reference is sent; the student's words never go to search.
function renderAttach(state, attach) {
  if (!attach || state.status !== 'ok' || !state.sources.length) return '';
  const note = text => `<p class="record-meta research-attach-note" role="status">${text}</p>`;
  if (attach.used) return note('이번 대화의 AI 질문은 이 연구의 일반적 경향을 참고하고 있어요.');
  if (attach.locked)
    return note('대화를 시작한 뒤에는 연구 참고를 바꿀 수 없어요. 새 대화에서 연결할 수 있어요.');
  if (attach.attached)
    return (
      note('AI 질문에 이 연구를 참고하도록 연결했어요. 첫 메시지를 보내면 적용돼요.') +
      '<button type="button" class="button ghost small" data-action="research-detach">연구 참고 빼기</button>'
    );
  if (!state.reference)
    return note('이 근거는 지금 AI 대화에 연결할 수 없어요. 근거를 다시 확인해 주세요.');
  return (
    '<div class="research-attach">' +
    '<button type="button" class="button primary small" data-action="research-attach">이 연구를 참고해 AI 질문 받기</button>' +
    '<small>연구 주제와 승인된 자료 번호만 대화 서버로 보내요. 연구는 내 감정을 판단하는 데 쓰지 않아요.</small></div>'
  );
}
function renderActivityResearch(state, context) {
  const available = context.available === true;
  const open = available && state.open;
  const status = state.busy
    ? '연구 근거를 확인하고 있어요…'
    : state.status === 'no-evidence'
      ? '승인 범위에서 관련 근거를 확인하지 못했어요.'
      : state.status === 'ok'
        ? `참고 자료 ${state.sources.length}개를 확인했어요.`
        : '';
  const help =
    context.activity === 'photo'
      ? '사진을 선택하고 장면 설명을 직접 확인하면 참고 연구를 볼 수 있어요.'
      : '색을 선택하면 참고 연구를 볼 수 있어요.';
  return (
    `<section class="panel research-panel activity-research" aria-labelledby="research-title">` +
    `<h2 id="research-title">${esc(context.title)}</h2><p class="muted">` +
    `${esc(context.intro)}</p>` +
    `${
      context.demo
        ? '<p class="record-meta demo-reference-notice">로컬 참고자료 시연 · 실제 RAG 검색이나 API 호출이 아닙니다.</p>'
        : ''
    }${
      available && context.localText
        ? `<p class="research-local-context"><strong>${esc(context.localLabel)}</strong>` +
          `<span>${esc(context.localText)}</span></p>`
        : ''
    }` +
    `<button id="research-toggle" type="button" class="button secondary small" data-action="research-toggle" aria-expanded="${open}" aria-controls="research-panel" ${available ? '' : 'disabled'}>` +
    `${open ? '연구 근거 닫기' : '연구 근거 보기 · 선택'}</button>` +
    `${!available ? `<p class="record-meta">${help}</p>` : ''}` +
    `<div id="research-panel" ${open ? '' : 'hidden'}>` +
    `${
      open
        ? `<form id="research-search-form" aria-busy="${state.busy}">` +
          `<p class="record-meta">연결된 연구 주제: ${esc(RESEARCH_TOPICS[context.topic] || '')}</p>` +
          `<label class="check-option">` +
          `<input type="checkbox" id="research-consent" ${state.consent ? 'checked' : ''} ${state.busy ? 'disabled' : ''}>` +
          `<span><strong>` +
          `${
            context.demo
              ? '고정된 연구 주제로 로컬 참고자료 시연을 확인해요.'
              : '정해진 연구 주제만 OpenAI로 보내는 데 동의해요.'
          }` +
          `</strong><small>선택한 색, 사진, 사진 설명, 감정과 글은 검색에 전송하지 않아요.${
            context.demo ? '' : ' 이번 학년도 동안 이 계정에 선택을 기억해요.'
          }</small></span></label>` +
          `<button id="research-search" class="button primary small" type="submit" ${state.busy || !state.consent ? 'disabled' : ''}>` +
          `${context.demo ? '참고자료 시연 확인' : '연구 근거 확인'}</button>` +
          `${
            state.busy
              ? '<button id="research-cancel" class="button secondary small" type="button" data-action="research-cancel">검색 취소</button>'
              : ''
          }` +
          `</form><p id="research-status" class="record-meta" role="status">${status}</p>` +
          `${
            state.error
              ? `<p id="research-error" class="form-error" role="alert">${esc(state.error)}</p>`
              : ''
          }${
            state.status === 'ok' && state.sources.length
              ? `<h3 class="research-results-heading">연구에서 확인한 내용</h3>` +
                `<ul id="research-results" class="research-results">` +
                `${state.sources
                  .map(source => renderSource(source, { demo: context.demo }))
                  .join('')}` +
                `</ul><aside class="research-expression-question"><h3>내 표현을 돌아보는 질문</h3><p>` +
                `${esc(context.question)}</p>` +
                `<small>앱에서 마련한 자기표현 안내예요. 논문의 인용문이나 심리 진단이 아닙니다.</small></aside>` +
                renderAttach(state, context.attach)
              : ''
          }`
        : ''
    }` +
    `</div></section>`
  );
}
