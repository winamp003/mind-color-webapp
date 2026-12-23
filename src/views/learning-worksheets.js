import { escapeHtml as esc } from '../ui.js';
import { worksheetFields, fixedWorksheetFields } from '../learning-worksheets.js';
import {
  renderAssistPanel,
  assistSheet,
  assistSlides,
  assistListLabel,
} from './learning-assist.js';
import {
  renderAudienceChoice,
  renderCohortSteps,
  cohortListLabel,
  cohortTarget,
} from './learning-cohorts.js';
const statuses = {
  draft: '검토 중',
  approved: '최종 승인',
  pending: '교사 확인 필요',
  rejected: '반려',
  ready: '계획 확인',
  held: '근거 부족 · 원본 유지',
};
const reviewLabels = {
  CRITERIA_CONFLICT: '기준 충돌 · 교사 검토 필요',
  SUPPORT_REQUIREMENT_UNCONFIRMED: '지원 요구 미확인 · 원본 유지',
  ASSESSMENT_VALIDITY_REVIEW: '정답 노출·평가 타당성 · 교사 검토 필요',
  SUBJECT_SAFETY_REVIEW: '교과 안전수칙 · 교사 검토 필요',
};
const changeStatus = c =>
  c.status === 'held' && reviewLabels[c.code]
    ? reviewLabels[c.code]
    : statuses[c.status] || c.status;
function changeReferences(w, change) {
  return (change.evidenceIds || [])
    .map(id => {
      const e = w.evidence?.find(v => v.id === id),
        criterion = w.criteria?.find(v => v.id === e?.criterionId);
      if (!e || !criterion) return '<li>적용 기준·참고 연구 확인 불가 · 원본 유지</li>';
      const r = criterion.researchReference;
      return (
        `<li><p>적용 기준 ID: ${esc(criterion.page || criterion.id)} · ${esc(criterion.id)}` +
        `</p><p>` +
        `${esc(criterion.title)} · ${esc(criterion.edition)} · ${esc(criterion.scope || '교사 검토 필요')}` +
        `</p>` +
        `${
          r
            ? `<p>참고 연구: ${esc(r.title)} · ${esc(r.authors.join('; '))} · 사용 판본 연도 ${esc(r.year)} · DOI ${esc(r.doi)}` +
              `</p>` +
              `<p>사용 판본: ${esc(r.edition)} · 로컬 대조 위치: ${esc(r.pageReference)}${
                r.publicationYear
                  ? ` · 정식 출판 ${esc(r.publicationYear)} · DOI ${esc(r.publicationDoi)}`
                  : ''
              }` +
              `</p><p>교사 작성 적용 기준 검색 결과이며 논문 원문 검색 결과가 아닙니다.</p>`
            : `<p>참고 DOI: ${esc(criterion.doi || '확인 필요')} · 위치 ${esc(criterion.page)}</p>`
        }` +
        `</li>`
      );
    })
    .join('');
}
const button = (label, action, attrs = '', disabled = false) =>
  `<button type="button" class="button secondary" data-action="worksheet-${action}" ${attrs} ${disabled ? 'disabled' : ''}>` +
  `${label}</button>`;
const field = (label, name, value, options = '') =>
  `<label class="field"><span>${label}</span>` +
  `<input data-ws-field="${name}" value="${esc(value || '')}" ${options}></label>`;
const area = (label, name, value, options = '') =>
  `<label class="field"><span>${label}</span>` +
  `<textarea data-ws-field="${name}" rows="3" ${options}>${esc(value || '')}` +
  `</textarea></label>`;
function publicSheet(value) {
  if (!value) return '<p class="muted">목록에서 학습지를 선택해 주세요.</p>';
  return (
    `<article class="worksheet-print-preview"><h2>${esc(value.title)}</h2><p>` +
    `${esc(value.subject)} · ${esc(value.unit)} · 판본 ${value.version}</p>` +
    `<p class="worksheet-name-line">학년 ____ 반 ____ 번호 ____ 이름 ______________</p>` +
    `<h3>학습목표</h3><p>${esc(value.fixed?.learningObjectives)}</p>` +
    `${value.studentAssessment ? `<p>${esc(value.studentAssessment)}</p>` : ''}${value.items
      .map(
        item =>
          `<section class="worksheet-student-item"><h3>` +
          `${esc(item.id)}. ${esc(item.prompt)} <small>(${item.points}점)</small></h3>` +
          `${(item.blocks || [])
            .map(block =>
              block.type === 'table'
                ? `<div class="table-wrap"><table class="data-table"><thead><tr>` +
                  `${block.headers.map(v => `<th>${esc(v)}</th>`).join('')}</tr></thead><tbody>` +
                  `${block.rows
                    .map(row => `<tr>${row.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`)
                    .join('')}` +
                  `</tbody></table></div>`
                : block.type === 'image'
                  ? `<img class="worksheet-original-image" src="data:${esc(block.mediaType)};base64,${esc(block.dataBase64)}" alt="${esc(block.alt)}">`
                  : `<p class="record-body">${esc(block.text)}</p>`,
            )
            .join('')}${Object.entries(item.support || {})
            .map(
              ([key, text]) =>
                `<p class="worksheet-learning-support"><strong>` +
                `${esc(worksheetFields[key] || '안내')}</strong> ${esc(text)}</p>`,
            )
            .join('')}` +
          `<div class="worksheet-answer-space" style="min-height:${Math.min(30, item.answerLines) * 22}px" aria-label="답안 작성 공간">` +
          `</div></section>`,
      )
      .join('')}` +
    `</article>`
  );
}
function registration(s) {
  const f = s.form;
  // 추가 기능 2: the original of a group or class run has no single student and no support text.
  const cohortBase = s.role === 'teacher' && s.audience !== 'individual' && !s.worksheet;
  return (
    `<section class="panel worksheet-registration" id="worksheet-registration" tabindex="-1"><div class="panel-heading">` +
    `<h2>${cohortBase ? '바탕이 될 원본 등록' : '기본 학습지 등록'}</h2>${button('가상 샘플 채우기', 'sample')}</div>` +
    `<p class="muted">원본을 먼저 보존하고, 문항과 고정 항목을 대조해 확인해 주세요. 학생 이름·감정·상담 내용은 원본에 넣지 마세요.</p>` +
    `<label class="field" for="worksheet-upload">` +
    `<span>PDF·DOCX 원본 선택 · 256KB 이하</span>` +
    `<input id="worksheet-upload" type="file" accept=".pdf,.docx"></label>` +
    `<p class="record-meta">텍스트 중심의 제한 추출입니다. 복잡한 수식·표·그림이나 스캔 자료를 자동 복원하지 않아요. 추출 실패 자료는 원본과 비교해 직접 작성해 주세요.</p>` +
    `<form id="worksheet-original-form">` +
    `${area('직접 작성 원본', 'originalText', f.originalText, 'required maxlength="50000"')}` +
    `<button class="button secondary" type="submit">직접 작성 원본 보존</button></form>` +
    `${
      s.asset
        ? `<section class="worksheet-source-review"><h3>보존된 원본 대조</h3><p>` +
          `${esc(s.asset.name || '원본')} · ${esc(s.asset.status)}</p><code>` +
          `${esc(s.asset.sha256)}</code>` +
          `${
            s.asset.issues?.length
              ? `<p role="status">추출 확인 항목: ${s.asset.issues.map(esc).join(', ')}</p>`
              : ''
          }` +
          `<pre>${esc(s.asset.text)}</pre><label class="check-option">` +
          `<input type="checkbox" data-ws-field="originalConfirmed" ${f.originalConfirmed ? 'checked' : ''}>` +
          `<span>원본의 문항·표·수식·그림과 아래 고정 항목을 직접 대조했습니다. 누락을 AI로 복원하지 않습니다.</span></label>` +
          `</section>`
        : ''
    }` +
    `<form id="worksheet-create-form"><div class="worksheet-fields-grid">` +
    `${field('학습지 제목', 'title', f.title, 'required maxlength="100"')}${field(
      '교과',
      'subject',
      f.subject,
      'required maxlength="80"',
    )}${field('단원', 'unit', f.unit, 'required maxlength="100"')}` +
    `${
      cohortBase
        ? ''
        : `<label class="field"><span>대상 학생</span>` +
          `<select data-ws-field="studentId" required><option value="">학생 선택</option>` +
          `${s.students
            .map(
              student =>
                `<option value="${esc(student.id)}" ${f.studentId === student.id ? 'selected' : ''}>` +
                `${esc(student.name)}</option>`,
            )
            .join('')}` +
          `</select></label>`
    }` +
    `</div><h3>서버에서 고정하는 내용</h3>` +
    `<div class="worksheet-fields-grid">` +
    `${Object.entries(fixedWorksheetFields)
      .map(
        ([key, label]) =>
          `<label class="field"><span>${esc(label)}</span>` +
          `<textarea data-ws-fixed="${key}" rows="2" required maxlength="5000">` +
          `${esc(f.fixed[key])}</textarea></label>`,
      )
      .join('')}` +
    `</div>` +
    `${area(
      '학생에게 공개할 평가 안내·배점(교사용 정답 제외)',
      'studentAssessment',
      f.studentAssessment,
      'maxlength="2000"',
    )}` +
    `<h3>필수 문항과 답안 공간</h3>` +
    `${f.items
      .map(
        (item, index) =>
          `<section class="worksheet-item-editor"><strong>문항 ID ${esc(item.id)}</strong>` +
          `<label class="field"><span>문항 내용</span>` +
          `<textarea data-ws-item="${index}" data-key="prompt" required rows="3" maxlength="5000">` +
          `${esc(item.prompt)}</textarea></label><div class="worksheet-fields-grid">` +
          `<label class="field"><span>배점</span>` +
          `<input type="number" min="0" max="1000" data-ws-item="${index}" data-key="points" value="${item.points}" required>` +
          `</label><label class="field"><span>답안 작성 줄 수</span>` +
          `<input type="number" min="0" max="30" data-ws-item="${index}" data-key="answerLines" value="${item.answerLines}" required>` +
          `</label></div>` +
          `${
            item.blocks?.length
              ? `<p class="record-meta">보존하는 표·수식·그림 ${item.blocks.length}개. 고정 원본과 함께 유지합니다.</p>`
              : ''
          }` +
          `</section>`,
      )
      .join('')}${button('문항 추가', 'add-item')}` +
    `<label class="field"><span>교사가 변경을 허용한 부분 · 여러 항목 선택 가능</span>` +
    `<select id="ws-editable" multiple size="5">` +
    `${Object.entries(worksheetFields)
      .map(
        ([key, label]) =>
          `<option value="${key}" ${f.editable.includes(key) ? 'selected' : ''}>` +
          `${esc(label)}</option>`,
      )
      .join('')}` +
    `</select></label>` +
    (cohortBase ? cohortSubmit() : supportSection(s, f)) +
    `</form></section>`
  );
}
// The submit of a group or class original: one worksheet per group (or the class) is made.
function cohortSubmit() {
  return (
    `<p class="principle-note">문항, 배점, 학습목표는 모든 그룹에서 같아요. 말투와 형태만 그룹마다 달라져요.</p>` +
    `<button class="button primary" type="submit">원본을 확인했어요. 학습지 만들기</button>`
  );
}
function supportSection(s, f) {
  return (
    `<h3>학습 지원 요구 · 감정 제공은 선택</h3>` +
    `${area('교사가 확인한 지원 요구', 'teacherNeeds', f.teacherNeeds, 'maxlength="2000"')}${area(
      '교사가 별도로 확인한 학습 수준 · 감정에서 추정하지 않음',
      'learningLevel',
      f.learningLevel,
      'maxlength="500"',
    )}${field(
      '학생이 선택한 학습 방식 선호 · 쉼표로 구분',
      'preferences',
      f.preferences,
      'maxlength="400"',
    )}` +
    `<label class="check-option">` +
    `<input id="ws-use-emotion" type="checkbox" ${f.useEmotion ? 'checked' : ''}>` +
    `<span>학생이 별도로 학습지 활용에 동의한 공유 감정을 선택해 참고합니다. 감정과 능력을 동일시하지 않습니다.</span></label>` +
    `${
      f.useEmotion
        ? `<label class="field"><span>동의한 공유 사본</span>` +
          `<select data-ws-field="emotionSourceId"><option value="">공유 사본 선택</option>` +
          `${s.sources
            .filter(record => record.studentId === f.studentId)
            .map(
              record =>
                `<option value="${esc(record.sourceId || record.id)}" ${
                  f.emotionSourceId === (record.sourceId || record.id) ? 'selected' : ''
                }>` + `${esc(record.date)} · ${esc((record.emotions || []).join(', '))}</option>`,
            )
            .join('')}` +
          `</select></label>`
        : ''
    }` +
    `<p class="principle-note">감정 정보가 없어도 기본 학습지를 사용할 수 있어요. 교사 지원 요구를 감정이나 개인 이야기로부터 자동 추정하지 않습니다.</p>` +
    `<button class="button primary" type="submit">` +
    `${s.worksheet ? '수정 저장 · 기존 승인 해제' : '원본·고정 항목 확인하고 등록'}</button>`
  );
}
function evidence(s) {
  const w = s.worksheet;
  return (
    `<section class="panel"><div class="panel-heading"><h2>논문·교사용 적용 기준</h2>` +
    `${button('선택한 지원 요구로 근거 확인', 'search')}</div>` +
    `<p>실제 승인 근거와 가상 절차 검증 문서를 구분합니다. 인용 위치 일치가 교육적 타당성을 보장하지 않으며 교사가 적용 범위를 검토해야 합니다.</p>` +
    `${
      s.researchMode
        ? `<p class="access-note">` +
          `${
            s.researchMode === 'synthetic-mock'
              ? '로컬 모의 검색 · 가상 근거는 실제 논문이 아닙니다.'
              : s.researchMode === 'openai-teacher-criteria-search'
                ? '실제 교사 작성 적용 기준 검색 · 논문 원문을 검색하지 않았습니다. 원문 참고 위치는 로컬 검토 기록입니다.'
                : s.researchMode === 'openai-file-search'
                  ? '실제 논문 검색 경로 · 승인된 파일·판본·쪽수·구절이 일치한 근거만 표시합니다.'
                  : '로컬 원문 검토 · 외부 검색은 호출하지 않았습니다.'
          }` +
          `</p>`
        : ''
    }${
      w.heldSources?.length
        ? `<details><summary>외부 등록 보류 논문 ${w.heldSources.length}편</summary><ul>` +
          `${w.heldSources
            .map(
              source =>
                `<li>${esc(source.id || source)} · ${esc(source.code || '권리·등록 확인 필요')}</li>`,
            )
            .join('')}` +
          `</ul></details>`
        : ''
    }${(w.pendingCriteria || [])
      .map(
        c =>
          `<details class="worksheet-pending-criterion"><summary>` +
          `${esc(c.id)} · 초안 / 등록 보류</summary><p>` +
          `${esc(c.paperTitle || c.title || c.sourceId)}</p><p>${esc(c.method)}</p><p>` +
          `${esc(c.limits)}</p><p>교사 승인 및 이용허락 확인 전에는 생성에 사용하지 않습니다.</p></details>`,
      )
      .join('')}${
      w.criteria
        ?.map(
          c =>
            `<article class="worksheet-evidence-card"><h3>${esc(c.title || c.id)}</h3>` +
            `<span class="tag">` +
            `${
              c.mock
                ? '가상 문서 · 실제 논문 아님'
                : c.documentKind === 'teacher-authored-criteria'
                  ? '교사 작성 적용 기준 · 원문 검색 아님'
                  : '논문 근거'
            }` +
            `</span><p>` +
            `${
              c.documentKind === 'teacher-authored-criteria' ? '기준 문서 판본' : '판본'
            } ${esc(c.edition)} · ${
              c.documentKind === 'teacher-authored-criteria' ? '문서 내 기준 ' : ''
            }${esc(c.page)}` +
            `</p>` +
            `${
              c.documentKind === 'teacher-authored-criteria' && c.researchReference
                ? `<p>참고 연구: ${esc(c.researchReference.title)} · ${esc(c.researchReference.authors.join('; '))} · ${esc(c.researchReference.year)}${
                    c.researchReference.publicationYear
                      ? ` · 정식 출판 ${esc(c.researchReference.publicationYear)} · DOI ${esc(c.researchReference.publicationDoi)}`
                      : ''
                  }` +
                  `</p>` +
                  `<p>로컬 대조한 원문 판본: ${esc(c.researchReference.edition)} · ${esc(c.researchReference.pageReference)}. 아래 문장은 교사가 작성한 기준이며 원문 인용문이 아닙니다.</p>`
                : ''
            }${
              c.doi
                ? `<p>DOI <a href="https://doi.org/${encodeURIComponent(c.doi)}" target="_blank" rel="noopener noreferrer">` +
                  `${esc(c.doi)}</a></p>`
                : ``
            }` +
            `<p>` +
            `${
              c.documentKind === 'teacher-authored-criteria'
                ? '교사 작성 기준 문장'
                : '원문 근거 구절'
            }` +
            `</p><blockquote>${esc(c.quote)}</blockquote><p>${esc(c.method)}</p>` +
            `<p>범위: ${esc(c.scope || '교사 검토 필요')} · ${esc(c.limits || '교육적 적용 타당성은 교사 확인 필요')}` +
            `</p><p>문서 해시 <code>${esc(c.documentHash)}</code></p>` +
            `<p>기준 상태: ${esc(statuses[c.status] || c.status)}</p>` +
            `${button(
              '이 적용 기준 승인',
              'criterion',
              `data-id="${esc(c.id)}" data-decision="approved"`,
            )}${button(
              '이 기준 반려',
              'criterion',
              `data-id="${esc(c.id)}" data-decision="rejected"`,
            )}` +
            `</article>`,
        )
        .join('') ||
      '<p class="empty-note">아직 승인할 수 있는 검색 근거가 없습니다. 원본을 유지할 수 있습니다.</p>'
    }` +
    `</section>`
  );
}
function plan(s) {
  const w = s.worksheet;
  return (
    `<section class="panel"><h2>초안 생성 전 변경 계획</h2>` +
    `<p>변경별 근거를 선택합니다. 근거가 없는 변경은 보류하고 원본을 유지합니다. 같은 지원 요구의 검토한 방법을 참고하되 대상 학생·동의·판본을 다시 확인합니다.</p>` +
    `<form id="worksheet-plan-form">` +
    `${w.base.items
      .map(
        item =>
          `<section class="worksheet-plan-row" data-plan-item="${esc(item.id)}">` +
          `<label class="check-option"><input type="checkbox" name="include"><span>` +
          `${esc(item.id)} · ${esc(item.prompt)}</span></label><label class="field">` +
          `<span>허용 변경</span><select name="field">` +
          `${w.base.editable
            .map(key => `<option value="${key}">${esc(worksheetFields[key])}</option>`)
            .join('')}` +
          `</select></label><label class="field"><span>변경 예정 안내</span>` +
          `<textarea name="proposed" rows="2" maxlength="4000">원래 과제를 수행하기 전에 생각을 짧게 정리해 보세요.</textarea>` +
          `</label><label class="field"><span>교사가 검토할 변경 이유</span>` +
          `<textarea name="reason" rows="2">기존 학습목표와 필수 과제는 유지하며 접근 방법을 안내합니다.</textarea>` +
          `</label><label class="field"><span>적용 방법</span>` +
          `<input name="method" value="교사 검토가 필요한 준비 안내"></label><label class="field">` +
          `<span>승인 적용 기준의 근거 ID</span><select name="evidence" multiple size="2">` +
          `${
            w.evidence
              ?.filter(e => w.criteria.some(c => c.id === e.criterionId && c.status === 'approved'))
              .map(
                e =>
                  `<option value="${esc(e.id)}">${esc(e.id)} · ${e.mock ? '가상 절차 검증' : '근거'}` +
                  `</option>`,
              )
              .join('') || '<option value="">승인된 근거 없음 · 선택 변경 보류</option>'
          }` +
          `</select></label></section>`,
      )
      .join('')}` +
    `<button class="button secondary" type="submit">변경 계획 저장</button></form>` +
    `${
      w.plan
        ? `<ul>` +
          `${
            w.plan.changes
              .map(
                c =>
                  `<li>` +
                  `${esc(c.itemId)} · ${esc(worksheetFields[c.field])} · ${esc(changeStatus(c))} · ${c.evidenceIds.map(esc).join(', ') || '근거 없음'}` +
                  `</li>`,
              )
              .join('') || '<li>변경 없음 · 원본 유지</li>'
          }` +
          `</ul>${button('계획에 따라 초안 생성', 'generate')}`
        : ''
    }` +
    `</section>`
  );
}
function generationNotice(w) {
  if (w.draft.mock)
    return '<p class="access-note">모의 생성 결과입니다. 실제 모델이나 논문의 효과 검증 결과가 아닙니다.</p>';
  if (w.draft.mode !== 'openai')
    return '<p class="access-note">생성 변경 없이 원본을 유지한 판본입니다.</p>';
  const active = w.draft.changes.filter(c => c.status !== 'rejected');
  if (!active.length || active.every(c => c.status === 'held'))
    return '<p class="access-note">OpenAI가 변경을 보류했습니다. AI 작성 지원 문구 없이 원본을 유지합니다.</p>';
  if (active.every(c => c.origin === 'teacher-edited'))
    return '<p class="access-note">교사가 직접 작성·수정한 지원 안내입니다. AI가 작성한 문구로 표시하지 않습니다. 참고 기준과 원본을 대조한 뒤 최종 승인해 주세요.</p>';
  return w.criteria.some(c => c.documentKind === 'teacher-authored-criteria')
    ? '<p class="access-note">교사 작성 적용 기준을 참고한 OpenAI 생성 초안입니다. 논문 원문 검색 결과가 아니며 내용의 타당성은 교사가 직접 검토하고 승인해 주세요.</p>'
    : '<p class="access-note">OpenAI 생성 초안입니다. 논문 적용과 내용의 타당성은 교사가 직접 검토하고 승인해 주세요.</p>';
}
function review(s) {
  const w = s.worksheet;
  if (!w.draft) return '';
  return (
    `<section class="panel"><h2>원본·근거·초안 대조</h2>` +
    `<p>고정 문항과 배점은 그대로 두고 승인된 보조 안내만 반영합니다. 정답·계산·단위·그림의 타당성은 교사가 직접 확인해야 합니다.</p>` +
    `${generationNotice(w)}${
      w.draft.changes
        .map(c => {
          const item = w.base.items.find(i => i.id === c.itemId);
          return (
            `<article class="worksheet-comparison"><section><h3>원본 ${esc(item.id)}</h3><p>` +
            `${esc(item.prompt)}</p><p>${item.points}점 · 원본문항 유지</p></section><section>` +
            `<h3>추가 안내 · ${esc(worksheetFields[c.field])}</h3>` +
            `${
              c.origin === 'teacher-edited' ? '<p class="record-meta">교사 직접 작성·수정</p>' : ''
            }` +
            `<textarea data-change-text="${esc(c.id)}" rows="4">${esc(c.text)}</textarea>` +
            `<mark>${esc(c.text)}</mark>` +
            `${
              c.status === 'held'
                ? `<p role="status">` +
                  `${esc(changeStatus(c))}. 보류 변경은 적용하지 않습니다. 반려하거나 직접 수정한 뒤 다시 승인해 주세요.</p>`
                : ''
            }` +
            `<p>수정 이유: ${esc(c.reason)}</p><p>적용 방법: ${esc(c.method)}</p>` +
            `<p>근거 ID: ${c.evidenceIds.map(esc).join(', ')}</p><ul>` +
            `${changeReferences(w, c)}</ul><p>상태: ${esc(changeStatus(c))}</p>` +
            `<div class="worksheet-actions">` +
            `${button(
              '개별 변경 승인',
              'review',
              `data-id="${esc(c.id)}" data-decision="approved"`,
              c.status === 'held',
            )}${button(
              '반려 · 원본 유지',
              'review',
              `data-id="${esc(c.id)}" data-decision="rejected"`,
            )}${button(
              '직접 수정 저장 · 재승인 필요',
              'review',
              `data-id="${esc(c.id)}" data-decision="edit"`,
            )}` +
            `</div></section></article>`
          );
        })
        .join('') || '<p>근거가 없는 변경을 보류하고 원본을 유지했습니다.</p>'
    }` +
    `<form id="worksheet-approve-form"><h3>교사의 최종 검토 · 자동 승인하지 않음</h3>` +
    `${[
      ['curriculum', '주제·목표·성취기준·평가기준·배점과 필수 문항이 원본과 일치합니다.'],
      ['correctness', '정답·계산·개념과 문항 누락·중복을 직접 확인했습니다.'],
      ['units', '수치와 단위의 정확성을 직접 확인했습니다.'],
      ['figures', '표·그림·수식과 설명의 일치 및 잘림을 확인했습니다.'],
      ['noAnswerLeak', '도움말·그림에 정답과 민감한 개인 정보가 노출되지 않습니다.'],
    ]
      .map(
        ([key, label]) =>
          `<label class="check-option"><input type="checkbox" name="${key}" required>` +
          `<span>${label}</span></label>`,
      )
      .join('')}` +
    `<button class="button primary" type="submit">최종 승인</button></form>` +
    `<div class="worksheet-actions">` +
    `${button('재생성 · 기존 승인 해제', 'generate')}${button('기본·지원 요구 직접 수정', 'edit')}${button(
      '기본 학습지 PDF',
      'pdf',
      'data-basic="true"',
      w.status !== 'approved',
    )}${button(
      '맞춤 학습지 PDF로 내려받기',
      'pdf',
      'data-basic="false"',
      w.status !== 'approved',
    )}${button('승인된 이 판본 학생별 배포', 'publish', '', w.status !== 'approved')}` +
    `</div>` +
    `<p class="record-meta">PDF 다운로드는 온라인 배포와 별개입니다. 재생성·수정하면 승인이 해제되며 다시 검토해야 합니다.</p>` +
    `</section>`
  );
}
// Students only ever see the approved copy they were given: no level, reasons or basis.
function studentSheet(s) {
  const value = s.publicVersion;
  if (value?.schemaVersion !== 2) return publicSheet(value);
  const slides = Boolean(value.slides?.slides?.length);
  return (
    `${
      slides
        ? `<div class="worksheet-actions assist-view-switch">` +
          `${button(s.slideView ? '학습지로 보기' : '슬라이드로 보기', 'slide-view', `data-on="${!s.slideView}" aria-pressed="${Boolean(s.slideView)}"`)}</div>`
        : ''
    }` +
    `${slides && s.slideView ? `<h2>${esc(value.title)}</h2>${assistSlides(value)}` : assistSheet(value)}`
  );
}
function legacyDivider(s) {
  return s.worksheet.assist
    ? ''
    : `<p class="assist-legacy-divider" role="note"><strong>기존 방식 · 근거 기반 보조 안내 추가</strong>` +
        `AI 도움 단계를 저장하면 이 방식 대신 단계별 변경 계획을 씁니다.</p>`;
}
function renderWorksheetContent(s, { demo = false } = {}) {
  const notice = demo
    ? '<p class="access-note">개발용 가상 학습지 체험 · 이 탭의 로컬 서버 메모리(최대 30분) · 모의 검색/생성 · 실제 Firebase/AI 연결 없음. 사전 승인 예시는 가상 교사·학생의 절차 검증 자료입니다.</p>'
    : '';
  const alerts = `${
    s.error ? `<p class="access-note access-error" role="alert">${esc(s.error)}</p>` : ''
  }${
    s.notice ? `<p class="access-note" role="status">${esc(s.notice)}</p>` : ''
  }${s.busy ? '<p role="status">현재 권한과 판본을 확인하고 있어요.</p>' : ''}`;
  if (!s.classId && s.role === 'student')
    return (
      `${notice}<section class="panel"><h1>내 학습지</h1>` +
      `<p>현재 승인된 학급 배정을 확인해 주세요. 다른 학급 자료에는 접근할 수 없습니다.</p></section>`
    );
  if (s.role === 'student')
    return (
      `<div class="worksheet-workspace">${notice}<div class="page-heading">` +
      `<h1>내 학습지</h1>${button('목록 새로 확인', 'refresh')}</div>${alerts}` +
      `<section class="panel"><h2>나에게 배포된 학습지</h2>` +
      `${
        s.deliveries.length
          ? s.deliveries
              .map(
                d =>
                  `<div class="worksheet-list-row"><strong>${esc(d.title)}</strong>` +
                  `<span>승인 판본 ${d.version}</span>` +
                  `${button('맞춤 학습지 보기', 'student-open', `data-id="${esc(d.id)}"`)}${button(
                    '기본 학습지 보기',
                    'student-open',
                    `data-id="${esc(d.id)}" data-basic="true"`,
                  )}` +
                  `</div>`,
              )
              .join('')
          : '<p class="empty-note">현재 학급에서 나에게 배포된 학습지가 없습니다. 종이 학습지를 이용해도 괜찮아요.</p>'
      }` +
      `</section>` +
      `${
        s.publicVersion
          ? `<section class="panel">` +
            `${studentSheet(s)}${button('승인된 PDF로 내려받아 인쇄', 'student-pdf')}` +
            `<p class="record-meta">다운로드한 실제 PDF를 열어 인쇄할 수 있어요.</p></section>`
          : ''
      }` +
      `<p>` +
      `<a class="text-link" href="#/student/settings">학습지 활용 동의 설정</a>은 개인정보 설정에서 별도로 선택할 수 있어요.</p>` +
      `</div>`
    );
  return (
    `<div class="worksheet-workspace" aria-busy="${s.busy}">${notice}` +
    `<div class="page-heading"><div><h1>맞춤 학습지 제작과 검토</h1>` +
    `<p>원본과 학습목표를 유지하며 교사가 허용한 지원만 검토합니다.</p></div><div class="worksheet-actions">` +
    `${button('목록 새로 확인', 'refresh')}${
      s.audience === 'individual' && s.classId ? button('새 학습지 등록', 'new') : ''
    }</div></div>` +
    `${alerts}${renderAudienceChoice(s)}` +
    `${teacherBody(s)}</div>`
  );
}
// 추가 기능 2: an individual worksheet needs the homeroom class; group and class worksheets
// start from the classes this teacher may use (homeroom and subject classes).
function teacherBody(s) {
  if (s.audience === 'individual' && !s.classId)
    return (
      `<section class="panel"><p>개인 학습지는 담임 학급에서 만들 수 있어요. ` +
      `수업 학급이라면 그룹이나 학급을 골라 주세요.</p></section>`
    );
  const cohort = s.audience !== 'individual';
  if (cohort && !s.cohort.classId) return renderCohortSteps(s);
  // The original of a group or class run is registered right under step 3.
  const original = cohort && s.editing && !s.worksheet ? registration(s) : '';
  return (
    `${cohort ? renderCohortSteps(s, original) : ''}` +
    `<section class="panel"><h2>${cohort ? '이 학급에서 만든 학습지' : '내가 관리하는 학습지'}</h2>` +
    `${
      s.worksheets
        .map(
          w =>
            `<div class="worksheet-list-row"><strong>${esc(w.title)}</strong><span>` +
            `${w.cohort ? esc(cohortListLabel(w)) + ' · ' : ''}` +
            `${esc(statuses[w.status])} · 판본 ${w.revision} · ${esc(assistListLabel(w.assist))}</span>` +
            `${button('열기', 'open', `data-id="${esc(w.id)}"`)}</div>`,
        )
        .join('') || '<p class="empty-note">등록한 학습지가 없습니다. 원본부터 등록해 주세요.</p>'
    }` +
    `</section>` +
    `${
      s.worksheet
        ? `<section class="panel" id="worksheet-detail" tabindex="-1"><div class="panel-heading"><h2>` +
          `${esc(s.worksheet.base.title)}</h2><span class="tag">` +
          `${esc(statuses[s.worksheet.status])} · 판본 ${s.worksheet.revision}</span></div>` +
          `<p>대상: ${esc(
            s.worksheet.cohort
              ? cohortTarget(s.worksheet)
              : s.students.find(v => v.id === s.worksheet.studentId)?.name ||
                  '현재 학급의 대상 학생',
          )}` +
          `</p><p class="record-meta">고정 항목 해시 <code>${esc(s.worksheet.fixedHash)}</code>` +
          `</p>${
            s.worksheet.cohort
              ? '<p class="record-meta">그룹 이름과 나눈 까닭은 학생에게 보이지 않아요. 원본을 바꾸려면 새로 시작해 주세요.</p>'
              : button('원본·지원 요구 수정', 'edit')
          }</section>` +
          `${renderAssistPanel(s)}${legacyDivider(s)}${evidence(s)}` +
          `${s.worksheet.assist ? '' : plan(s) + review(s)}`
        : ''
    }${!cohort && (!s.worksheet || s.editing) ? registration(s) : ''}${
      s.receipt
        ? `<p class="access-note">다운로드 판본 ${s.receipt.version} · <code>` +
          `${esc(s.receipt.hash)}</code>. 배포 여부는 별도로 확인합니다.</p>`
        : ''
    }`
  );
}

export function renderLearningConsent(s, allowed = true) {
  return s.role === 'student'
    ? `<section class="panel"><h2>학습지 활용 동의 · 선택</h2>` +
        `${s.error ? `<p role="alert">${esc(s.error)}</p>` : ''}${s.notice ? `<p role="status">${esc(s.notice)}</p>` : ''}` +
        `<p>개인 기록 전체를 공개하지 않습니다. 현재 교사에게 공유한 특정 감정 사본의 학습지 활용 여부만 따로 선택합니다. 동의하지 않아도 기본 학습지는 사용할 수 있어요.</p>` +
        `<label class="field" for="worksheet-consent-source"><span>이미 공유한 기록</span>` +
        `<select id="worksheet-consent-source"><option value="">공유 사본 선택</option>` +
        `${s.sources
          .map(
            record =>
              `<option value="${esc(record.sourceId || record.id)}">` +
              `${esc(record.date)} · ${esc((record.emotions || []).join(', '))}</option>`,
          )
          .join('')}` +
        `</select></label><label class="field" for="worksheet-preferences">` +
        `<span>내가 선택한 학습 방식 선호 · 선택</span>` +
        `<input id="worksheet-preferences" maxlength="400" placeholder="예: 짧은 준비, 단계별 설명">` +
        `</label><div class="worksheet-actions">` +
        `${button(
          '선택한 감정의 학습지 활용에 동의',
          'consent',
          'data-enabled="true"' + (allowed ? '' : ' disabled'),
        )}${button('학습지 활용 동의 철회', 'consent', 'data-enabled="false"')}` +
        `</div></section>`
    : '';
}

export function renderLearningWorksheets(s, options) {
  return (
    '<fieldset class="worksheet-controls" ' +
    (s.busy ? 'disabled' : '') +
    '>' +
    renderWorksheetContent(s, options) +
    '</fieldset>'
  );
}
