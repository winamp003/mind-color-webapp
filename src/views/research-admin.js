import { escapeHtml as esc } from '../ui.js';
import { RESEARCH_TOPICS } from '../research-topics.js';

const stateLabels = { active: '사용 중', indexing: '색인 확인 필요', withdrawn: '철회됨' };
const topicLabel = topic => RESEARCH_TOPICS[topic]?.label || RESEARCH_TOPICS[topic] || '';

function renderEditor({ selected, draft, busy }) {
  const paper = draft || selected || {};
  const authors = Array.isArray(paper.authors) ? paper.authors.join('\n') : paper.authors || '';
  return (
    `<form id="research-admin-form" class="approval-form">\n` +
    `  <h3>${selected ? '자료 교체' : '자료 등록'}</h3>\n` +
    `  ${
      selected
        ? `<p class="muted">교체 대상 <strong>${esc(selected.title)}` +
          `</strong> · 버전 ${esc(selected.version)}</p>`
        : ''
    }\n` +
    `  <fieldset class="field" ${busy ? 'disabled' : ''}>\n` +
    `   <legend>논문 정보</legend>\n` +
    `   <label class="field"><span>논문 제목</span>` +
    `<input name="title" maxlength="240" value="${esc(paper.title || '')}" required>` +
    `</label>\n` +
    `   <label class="field"><span>저자 (한 줄에 한 명)</span>` +
    `<textarea name="authors" rows="2" maxlength="2020" required>${esc(authors)}` +
    `</textarea></label>\n` +
    `   <label class="field"><span>출판 연도</span>` +
    `<input name="year" type="number" min="1000" max="${new Date().getFullYear() + 1}" step="1" value="${esc(paper.year || '')}" required>` +
    `</label>\n` +
    `   <label class="field"><span>학술지</span>` +
    `<input name="journal" maxlength="160" value="${esc(paper.journal || '')}" required>` +
    `</label>\n` +
    `   <p class="muted">DOI나 공식 논문 링크를 하나 이상 입력해 주세요.</p>\n` +
    `   <label class="field"><span>DOI</span>` +
    `<input name="doi" maxlength="180" value="${esc(paper.doi || '')}"></label>\n` +
    `   <label class="field"><span>공식 논문 링크 (HTTPS)</span>` +
    `<input name="url" type="url" maxlength="500" value="${esc(paper.url || '')}">` +
    `</label>\n` +
    `   <label class="field"><span>참고 주제</span><select name="topic" required>` +
    `<option value="">주제 선택</option>` +
    `${Object.keys(RESEARCH_TOPICS)
      .map(
        id =>
          `<option value="${esc(id)}" ${paper.topic === id ? 'selected' : ''}>` +
          `${esc(topicLabel(id))}</option>`,
      )
      .join('')}` +
    `</select></label>\n` +
    `   <label class="field"><span>원문이 뒷받침하는 주장</span>` +
    `<textarea name="claim" maxlength="300" rows="3" required>` +
    `${esc(paper.claim || '')}</textarea></label>\n` +
    `   <label class="field"><span>직접 확인한 원문 인용 (12자 이상)</span>` +
    `<textarea name="quote" maxlength="400" rows="3" required>` +
    `${esc(paper.quote || '')}</textarea></label>\n` +
    `   <label class="field"><span>사용을 승인한 논문 PDF (최대 2 MB)</span>` +
    `<input name="pdf" type="file" accept=".pdf,application/pdf" required>` +
    `</label>\n` +
    `   <label class="check-option">` +
    `<input name="rightsApproved" type="checkbox" required>` +
    `<span>이 PDF를 OpenAI에 업로드하고 검색 자료로 사용할 권한을 확인했습니다.</span></label>\n` +
    `   <button class="button primary" type="submit">` +
    `${selected ? '자료 교체' : '자료 등록'}</button>\n` +
    `  </fieldset>\n` +
    ` </form>`
  );
}

export function renderResearchAdmin(state) {
  const {
    papers = [],
    loaded,
    loading,
    writesEnabled,
    editing,
    selectedId,
    draft,
    error,
    notice,
  } = state;
  const busy = loading || state.busy;
  const selected = papers.find(paper => paper.id === selectedId);
  const actions = paper => {
    if (!writesEnabled || (paper.state === 'withdrawn' && !paper.cleanupPending)) return '';
    return (
      `<div>\n` +
      `    ${
        paper.state === 'active'
          ? `<button type="button" class="button secondary small" data-action="research-admin-choose" data-id="${esc(paper.id)}" ${busy ? 'disabled' : ''}>교체 자료 입력</button>`
          : ''
      }\n` +
      `    ${
        paper.state === 'indexing' || paper.cleanupPending
          ? `<button type="button" class="button secondary small" data-action="research-admin-refresh" data-id="${esc(paper.id)}" data-version="${esc(paper.version)}" ${busy ? 'disabled' : ''}>` +
            `${paper.cleanupPending ? '이전 파일 삭제 다시 확인' : '색인 상태 확인'}</button>`
          : ''
      }\n` +
      `    ${
        paper.state !== 'withdrawn'
          ? `<details><summary>자료 철회</summary>` +
            `<p class="record-meta">철회하면 이 논문이 학생용 참고 자료에서 제외됩니다.</p>` +
            `<button type="button" class="button secondary small" data-action="research-admin-withdraw" data-id="${esc(paper.id)}" data-version="${esc(paper.version)}" ${busy ? 'disabled' : ''}>이 자료를 철회</button>` +
            `</details>`
          : ''
      }\n` +
      `   </div>`
    );
  };
  return (
    `<section class="panel" aria-labelledby="research-admin-title">\n` +
    `  <div class="panel-heading">\n` +
    `   <div><h2 id="research-admin-title">연구 자료 관리</h2>` +
    `<p class="muted">수업에 참고할 논문과 근거를 검토하고 자료 목록을 관리합니다.</p></div>\n` +
    `   <button type="button" class="button secondary small" data-action="research-admin-load" ${busy ? 'disabled' : ''}>` +
    `${loaded ? '목록 새로고침' : '자료 목록 확인'}</button>\n` +
    `  </div>\n` +
    `  ${busy ? '<p role="status" class="muted">연구 자료 처리 중입니다.</p>' : ''}\n` +
    `  ${error ? `<p role="alert" class="access-note access-error">${esc(error)}</p>` : ''}\n` +
    `  ${notice ? `<p role="status" class="access-note">${esc(notice)}</p>` : ''}\n` +
    `  ${
      loaded && !writesEnabled
        ? '<p class="principle-note">현재 연구 자료는 읽기 전용입니다.</p>'
        : ''
    }\n` +
    `  ${loaded && !papers.length ? '<p class="muted">등록된 연구 자료가 없습니다.</p>' : ''}\n` +
    `  ${
      papers.length
        ? `<div class="approval-list">` +
          `${papers
            .map(
              paper =>
                `<article class="approval-user">\n` +
                `   <div><strong>${esc(paper.title)}</strong><p class="record-meta">` +
                `${esc((paper.authors || []).join(', '))} · ${esc(paper.year)} · ${esc(paper.journal)}` +
                `</p>\n` +
                `    <p class="record-meta">` +
                `${esc(stateLabels[paper.state])} · ${esc(topicLabel(paper.topic))} · 버전 ${esc(paper.version)}` +
                `</p>\n` +
                `    ${
                  paper.cleanupPending
                    ? '<p class="record-meta">이전 파일의 삭제 확인이 남아 있습니다.</p>'
                    : ''
                }\n` +
                `    <details><summary>검토 근거 보기</summary><p>${esc(paper.claim)}</p><blockquote>` +
                `${esc(paper.quote)}</blockquote>` +
                `${
                  paper.doi || paper.url
                    ? `<p class="record-meta">${esc(paper.doi || paper.url)}</p>`
                    : ''
                }` +
                `</details>\n` +
                `   </div>${actions(paper)}\n` +
                `  </article>`,
            )
            .join('')}` +
          `</div>`
        : ''
    }\n` +
    `  ${
      writesEnabled
        ? `<button type="button" class="button secondary" data-action="research-admin-new" ${busy ? 'disabled' : ''}>새 연구 자료 등록</button>`
        : ''
    }\n` +
    `  ${writesEnabled && editing ? renderEditor({ selected, draft, busy }) : ''}\n` +
    ` </section>`
  );
}
