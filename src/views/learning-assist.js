// "AI 도움 단계" screens: teacher setup cards, change plan, comparison, outline
// mapping table, final approval and downloads, plus the student copy renderer.
// Everything a user typed is escaped; the server is the authority for all rules.
import { escapeHtml as esc } from '../ui.js';
import {
  ASSIST_INTRO,
  ASSIST_LEVEL_OPS,
  ASSIST_LEVEL_INFO,
  OPERATION_LABELS,
  BASIS_LABELS,
  ORIGIN_LABELS,
  OP_STATUS_LABELS,
  PURPOSE_LABELS,
  VISUAL_KIND_LABELS,
  NO_HELP_LABELS,
  TEMPLATE_INFO,
  HOLD_TEXT,
  NOTE_TEXT,
  ASSIST_CHECKS,
  issueText,
} from '../learning-assist-text.js';

const DESIGN_CRITERIA_OPS = ['tone', 'worksheetTemplate', 'redesign'];
// Display copy of the teacher design criteria (server: ASSIST_DESIGN_CRITERIA).
const DESIGN_CRITERIA_TEXT = {
  tone: {
    title: '말투 바꾸기 기준 (ASSIST-TONE)',
    scope: '지시문의 말투를 고등학생에게 자연스러운 존댓말로 바꾸고 긴 문장을 나눌 수 있습니다.',
    forbidden:
      '핵심 용어·행동·조건·답안 형식·요구 개수·문항 순서 변경, 감정 단정, 사생활 언급, 과제 면제, 힌트·예시 답·표·그림 추가는 하지 않습니다.',
  },
  worksheetTemplate: {
    title: '활동 틀 바꾸기 기준 (ASSIST-TEMPLATE)',
    scope:
      '원본 문항의 순서와 활동을 유지한 채 자료 영역, 활동 지시, 작성 칸의 틀을 고른 유형으로 바꿉니다.',
    forbidden:
      '서술을 체크로 대체, 발표·실험·계산 과정 같은 수행 삭제, 학생이 도출할 비교 기준 제시, 필수 과제를 선택 활동으로 옮기기는 하지 않습니다.',
  },
  redesign: {
    title: '전체 새로 구성 기준 (ASSIST-REDESIGN)',
    scope:
      '수업 목표와 보호 자료를 지키면서 새 제목, 도입 상황, 활동 순서와 묶음, 작성 영역, 마무리를 다시 구성합니다.',
    forbidden:
      '문항 누락·중복, 배점 재분배, 필수 과제의 선택 활동화, 잠금 문구 변경, 실제 학생 경험 재현, 몰래 늘어난 과제는 허용하지 않습니다.',
  },
};
const MODE_TEXT = {
  'rule-only': '규칙 적용 · AI 호출 없음',
  'synthetic-mock': '모의 생성 · 실제 모델 결과가 아닙니다',
  'openai': 'AI 생성 · 실제 모델 결과입니다. 교사가 직접 검토해 주세요',
};

const button = (label, action, attrs = '', disabled = false, kind = 'secondary') =>
  `<button type="button" class="button ${kind}" data-action="worksheet-${action}" ${attrs} ${disabled ? 'disabled' : ''}>` +
  `${label}</button>`;
const tag = (text, cls = '') => `<span class="tag ${cls}">${esc(text)}</span>`;
const checked = value => (value ? 'checked' : '');

function levelKey(form) {
  return form.level === 'original' ? 'original' : String(form.level);
}
function chosenOps(form) {
  if (form.level === 'original') return [];
  const def = ASSIST_LEVEL_OPS[form.level];
  return [def.primary, ...form.extras.filter(v => def.extras.includes(v))];
}

// --- shared student copy -------------------------------------------------------

function blockHtml(block) {
  if (block.type === 'table')
    return (
      `<div class="table-wrap"><table class="data-table"><thead><tr>` +
      `${block.headers.map(v => `<th scope="col">${esc(v)}</th>`).join('')}</tr></thead><tbody>` +
      `${block.rows.map(row => `<tr>${row.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}` +
      `</tbody></table></div>`
    );
  if (block.type === 'image')
    return (
      `<img class="worksheet-original-image" src="data:${esc(block.mediaType)};base64,${esc(block.dataBase64)}"` +
      ` alt="${esc(block.alt)}">`
    );
  return `<p class="record-body">${esc(block.text)}</p>`;
}
function tableHtml(headers, rows, caption = '') {
  return (
    `<div class="table-wrap"><table class="data-table assist-table">` +
    `${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>` +
    `${headers.map(v => `<th scope="col">${esc(v)}</th>`).join('')}</tr></thead><tbody>` +
    `${rows
      .map(
        row =>
          `<tr>` +
          row
            .map((v, i) =>
              i === 0
                ? `<th scope="row">${esc(v)}</th>`
                : `<td>${v ? esc(v) : '<span class="sr-only">빈칸</span>'}</td>`,
            )
            .join('') +
          `</tr>`,
      )
      .join('')}` +
    `</tbody></table></div>`
  );
}
function diagramHtml(kind, root, nodes, alt) {
  if (kind === 'flow')
    return (
      `<figure class="assist-diagram"><ol class="assist-flow" aria-label="${esc(alt)}">` +
      `${nodes.map(n => `<li>${esc(n)}</li>`).join('')}</ol>` +
      `<figcaption class="record-meta">${esc(alt)}</figcaption></figure>`
    );
  return (
    `<figure class="assist-diagram"><div class="assist-structure" role="img" aria-label="${esc(alt)}">` +
    `<div class="assist-structure-root">${esc(root)}</div><ul>` +
    `${nodes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>` +
    `<figcaption class="record-meta">${esc(alt)}</figcaption></figure>`
  );
}
function visualHtml(visual) {
  if (visual.kind === 'table' || visual.kind === 'blank-table')
    return tableHtml(
      visual.headers,
      visual.rows.map(row => row.map(c => c.text)),
      visual.kind === 'table' ? '원본 자료를 옮긴 표' : '내가 기록할 표',
    );
  if (visual.kind === 'flow')
    return diagramHtml(
      'flow',
      '',
      visual.nodes.map(n => n.text),
      visual.alt,
    );
  return diagramHtml(
    'structure',
    visual.root.text,
    visual.children.map(n => n.text),
    visual.alt,
  );
}
const space = lines =>
  `<div class="worksheet-answer-space" style="min-height:${Math.max(2, Math.min(30, lines)) * 22}px" aria-hidden="true"></div>`;
function templateHtml(template) {
  const info = TEMPLATE_INFO[template.kind];
  return (
    `<div class="assist-template" data-template="${esc(template.kind)}">` +
    `${tag(info?.title || '활동 틀', 'assist-template-tag')}` +
    `${template.materialFrom ? `<p class="record-meta">자료: ${esc(template.materialFrom)}의 자료를 보고 작성해요.</p>` : ''}` +
    `${template.recordTable ? tableHtml(template.recordTable.headers, template.recordTable.rows, '기록 칸') : ''}` +
    `${template.fields
      .map(field =>
        field.mode === 'write'
          ? `<div class="assist-field"><span class="assist-field-label">${esc(field.label)}</span>` +
            `${space(field.lines)}</div>`
          : `<p class="assist-check-field">□ ${esc(field.label)}</p>`,
      )
      .join('')}` +
    `${
      template.selfCheck.length
        ? `<div class="assist-selfcheck"><strong>스스로 확인</strong><ul>` +
          `${template.selfCheck.map(v => `<li>□ ${esc(v)}</li>`).join('')}</ul></div>`
        : ''
    }` +
    `</div>`
  );
}
/** The approved schemaVersion 2 copy. Used for the teacher preview and the student view. */
export function assistSheet(value, { showMeta = true } = {}) {
  if (!value) return '';
  const items = value.items
    .map((item, index) => {
      const activity = item.activity ? value.activities.find(a => a.id === item.activity) : null;
      const heading =
        activity && value.items.findIndex(i => i.activity === activity.id) === index
          ? `<section class="assist-activity"><h3>${esc(activity.title)}</h3>` +
            `${activity.text ? `<p>${esc(activity.text)}</p>` : ''}</section>`
          : '';
      return (
        heading +
        `<section class="worksheet-student-item assist-item${item.template ? ' assist-card' : ''}"` +
        ` data-item="${esc(item.id)}">` +
        `<h3>${esc(item.id)}. ${esc(item.prompt)} <small>(${item.points}점)</small></h3>` +
        `${item.blocks.map(blockHtml).join('')}${item.visuals.map(visualHtml).join('')}` +
        `${item.template ? templateHtml(item.template) : space(item.answerLines)}` +
        `</section>`
      );
    })
    .join('');
  return (
    `<article class="worksheet-print-preview assist-sheet" data-layout="${esc(value.layout)}">` +
    `<h2>${esc(value.intro?.title || value.title)}</h2>` +
    `${showMeta ? `<p>${esc(value.subject)} · ${esc(value.unit)} · 판본 ${value.version ?? ''}</p>` : ''}` +
    `<p class="worksheet-name-line">학년 ____ 반 ____ 번호 ____ 이름 ______________</p>` +
    `<h3>학습목표</h3><p>${esc(value.fixed?.learningObjectives)}</p>` +
    `${value.studentAssessment ? `<p>${esc(value.studentAssessment)}</p>` : ''}` +
    `${value.intro ? `<section class="assist-intro-box"><p>${esc(value.intro.text)}</p></section>` : ''}` +
    items +
    `${value.closing ? `<section class="assist-closing"><h3>마무리</h3><p>${esc(value.closing)}</p></section>` : ''}` +
    `${
      value.practice
        ? `<section class="assist-practice"><h3>${esc(value.practice.title)} ` +
          `<small>(선택 연습 · 배점 없음)</small></h3><p>${esc(value.practice.text)}</p></section>`
        : ''
    }` +
    `</article>`
  );
}

function slideMaterial(material, content) {
  if (!material) return '';
  const source = content.items.find(i => i.id === material.fromItemId);
  return (
    `<div class="assist-slide-material">${material.label ? `<strong>${esc(material.label)}</strong>` : ''}` +
    `${material.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}` +
    `${(material.images || [])
      .map(image => {
        const block = source?.blocks[image.block];
        return block?.type === 'image'
          ? `<img src="data:${esc(block.mediaType)};base64,${esc(block.dataBase64)}" alt="${esc(image.alt)}">` +
              `<p class="assist-slide-caption">그림 설명: ${esc(image.alt)}</p>`
          : '';
      })
      .join('')}` +
    `${
      material.diagram
        ? diagramHtml(
            material.diagram.kind,
            material.diagram.root,
            material.diagram.nodes,
            material.alt || '',
          )
        : ''
    }` +
    `${material.table ? tableHtml(material.table.headers, material.table.rows) : ''}` +
    `</div>`
  );
}
/** 16:9 slide preview from the same public copy the PPTX is built from. */
export function assistSlides(content) {
  if (!content?.slides) return '';
  const slides = content.slides.slides;
  return (
    `<ol class="assist-slides" aria-label="슬라이드 미리보기 ${slides.length}장">` +
    slides
      .map((slide, index) => {
        const title =
          slide.heading +
          (slide.points !== null && slide.points !== undefined ? ` (${slide.points}점)` : '');
        if (slide.kind === 'material')
          return (
            `<li class="assist-slide" aria-label="${index + 1}번째 슬라이드"><div class="assist-slide-inner">` +
            `<h3>${esc(title)}</h3>${slideMaterial({ ...slide.material, label: '' }, content)}</div></li>`
          );
        if (slide.kind !== 'question')
          return (
            `<li class="assist-slide" aria-label="${index + 1}번째 슬라이드"><div class="assist-slide-inner">` +
            `<h3>${esc(title)}</h3>${slide.lines.map(l => `<p>${esc(l)}</p>`).join('')}</div></li>`
          );
        return (
          `<li class="assist-slide" aria-label="${index + 1}번째 슬라이드"><div class="assist-slide-inner">` +
          `<h3>${esc(title)}</h3><div class="assist-slide-body${slide.material ? ' has-material' : ''}">` +
          `<div class="assist-slide-main">${slide.text ? `<p>${esc(slide.text)}</p>` : ''}` +
          `${slide.template?.recordTable ? tableHtml(slide.template.recordTable.headers, slide.template.recordTable.rows) : ''}` +
          `${
            slide.answer
              ? slide.answer.fields
                  .map(
                    f =>
                      `<div class="assist-slide-answer"><span>${esc(f.label)} (${f.lines}줄 분량)</span></div>`,
                  )
                  .join('')
              : ''
          }` +
          `</div>${slideMaterial(slide.material, content)}</div></div></li>`
        );
      })
      .join('') +
    `</ol>`
  );
}

// --- teacher: setup --------------------------------------------------------------

function levelCard(form, key) {
  const info = ASSIST_LEVEL_INFO[key];
  const selected = levelKey(form) === key;
  return (
    `<label class="assist-level-card${selected ? ' is-selected' : ''}">` +
    `<input type="radio" id="assist-level-${key}" name="assistLevel" value="${key}" data-assist-field="level" ${checked(selected)}>` +
    `<span class="assist-level-name">${key === 'original' ? '' : `<b>${key}단계</b> `}${esc(info.title)}</span>` +
    `<span class="assist-level-short">${esc(info.short)}</span></label>`
  );
}
function levelDetail(form) {
  const info = ASSIST_LEVEL_INFO[levelKey(form)];
  return (
    `<div class="assist-level-detail" aria-live="polite"><h4>${esc(info.title)} · 미리 보기</h4>` +
    `<dl class="assist-facts"><dt>예시</dt><dd><span class="assist-before">${esc(info.before)}</span>` +
    ` → <span class="assist-after">${esc(info.after)}</span></dd>` +
    `<dt>바뀌는 부분</dt><dd>${esc(info.changes)}</dd>` +
    `<dt>유지되는 부분</dt><dd>${esc(info.keeps)}</dd>` +
    `<dt>결과 파일</dt><dd>${esc(info.files)}</dd>` +
    `<dt>AI 사용</dt><dd>${esc(info.cost)}</dd></dl>` +
    `<p class="record-meta">고르기만 해서는 검색이나 생성을 하지 않아요. 다른 학생의 설정은 가져오지 않아요.</p></div>`
  );
}
const radio = (name, field, value, label, current) =>
  `<label class="check-option"><input type="radio" id="assist-${field}-${value}" name="${name}" value="${value}" data-assist-field="${field}" ${checked(current === value)}>` +
  `<span>${esc(label)}</span></label>`;
const box = (field, label, value, extra = '') =>
  `<label class="check-option"><input type="checkbox" id="assist-${field}" data-assist-field="${field}" ${checked(value)} ${extra}>` +
  `<span>${label}</span></label>`;
function levelOptions(form) {
  if (form.level === 'original') return '';
  const level = Number(form.level);
  const def = ASSIST_LEVEL_OPS[level];
  const ops = chosenOps(form);
  const parts = [];
  if (def.extras.length)
    parts.push(
      `<fieldset class="assist-options"><legend>함께 쓸 작업 · 선택</legend>` +
        def.extras
          .map(
            op =>
              `<label class="check-option"><input type="checkbox" id="assist-extra-${op}" data-assist-extra="${op}" ${checked(form.extras.includes(op))}>` +
              `<span>${esc(OPERATION_LABELS[op])}</span></label>`,
          )
          .join('') +
        `<p class="record-meta">문장 끝 다듬기와 말투 부드럽게는 함께 고를 수 없어요.${
          level === 4 ? ' 고르지 않으면 문구는 한 글자도 바꾸지 않고 슬라이드로만 만듭니다.' : ''
        }</p></fieldset>`,
    );
  if (ops.includes('ending') || ops.includes('tone'))
    parts.push(
      `<fieldset class="assist-options"><legend>말투</legend>` +
        radio('assistTone', 'tone', 'polite', '부드러운 존댓말 (기본)', form.tone) +
        radio('assistTone', 'tone', 'friendly', '친근한 말투 (예: 채워 볼까?)', form.tone) +
        `</fieldset>`,
    );
  if (ops.includes('tone'))
    parts.push(
      `<fieldset class="assist-options"><legend>말투 옵션</legend>` +
        box(
          'splitSentences',
          '긴 문장을 짧게 나누기 (교사가 확인한 지원 요구가 있을 때만)',
          form.splitSentences,
        ) +
        box(
          'empathyLine',
          '짧은 공감 문장 한 개 (수업용 · 학생이 직접 표현한 선호와 연구 기준이 있을 때만)',
          form.empathyLine,
        ) +
        `</fieldset>`,
    );
  if (ops.includes('visual'))
    parts.push(
      `<fieldset class="assist-options"><legend>그림·표 종류</legend>` +
        Object.entries(VISUAL_KIND_LABELS)
          .map(([value, label]) =>
            radio('assistVisual', 'visualKind', value, label, form.visualKind),
          )
          .join('') +
        `</fieldset>`,
    );
  if (level === 5)
    parts.push(
      `<fieldset class="assist-options"><legend>학습지 유형 · 먼저 골라 주세요</legend>` +
        `<div class="assist-template-grid">` +
        Object.entries(TEMPLATE_INFO)
          .map(
            ([value, info]) =>
              `<label class="assist-template-card${form.template === value ? ' is-selected' : ''}">` +
              `<input type="radio" id="assist-template-${value}" name="assistTemplate" value="${value}" data-assist-field="template" ${checked(form.template === value)}>` +
              `<strong>${esc(info.title)}</strong><span>${esc(info.preview)}</span>` +
              `<span class="record-meta">맞는 과제: ${esc(info.fits)}</span></label>`,
          )
          .join('') +
        `</div></fieldset>`,
    );
  if (level === 6)
    parts.push(
      `<fieldset class="assist-options"><legend>구성 조건</legend>` +
        `<label class="field"><span>수업 시간(분)</span>` +
        `<input type="number" id="assist-lessonMinutes" min="10" max="200" data-assist-field="lessonMinutes" value="${esc(form.lessonMinutes)}"></label>` +
        `<label class="field"><span>원하는 방향 · 300자 이내 · 학생 정보는 쓰지 마세요</span>` +
        `<textarea id="assist-direction" rows="2" maxlength="300" data-assist-field="direction">${esc(form.direction)}</textarea></label>` +
        box(
          'includePractice',
          '선택·무배점 추가 연습 넣기 (평가용에서는 넣지 않아요)',
          form.includePractice,
        ) +
        `</fieldset>`,
    );
  const criteria = ops.filter(op => DESIGN_CRITERIA_OPS.includes(op));
  if (criteria.length)
    parts.push(
      `<fieldset class="assist-options"><legend>교사 설계 기준 확인</legend>` +
        criteria
          .map(op => {
            const c = DESIGN_CRITERIA_TEXT[op];
            return (
              `<details class="assist-criteria"><summary>${esc(c.title)}</summary>` +
              `<p><strong>허용 범위</strong> ${esc(c.scope)}</p><p><strong>금지</strong> ${esc(c.forbidden)}</p></details>` +
              `<label class="check-option"><input type="checkbox" id="assist-criteria-${op}" data-assist-criteria="${op}" ${checked(form.accepted.includes(op))}>` +
              `<span>위 기준을 읽었고 이 학습지에 적용합니다.</span></label>`
            );
          })
          .join('') +
        `<p class="record-meta">교사 설계 기준은 이번 프로젝트의 편집 기준이며 연구로 효과가 검증된 기준이 아닙니다. 확인하지 않으면 해당 작업은 보류되고 원문을 유지합니다.</p>` +
        `</fieldset>`,
    );
  return parts.join('');
}
function itemSettings(s, form) {
  const w = s.worksheet;
  const view = s.assistView;
  return (
    `<fieldset class="assist-options"><legend>문항별 설정</legend>` +
    `<p class="record-meta">자동으로 찾은 필수 요소를 확인하고, 빠진 조건은 보완해 주세요.</p>` +
    w.base.items
      .map((item, index) => {
        const review = form.reviews[item.id] || { noHelp: [], criteria: '' };
        return (
          `<div class="assist-item-setting"><div class="assist-item-head"><strong>${esc(item.id)}</strong>` +
          `<span>${esc(item.prompt)}</span><span class="tag">${item.points}점</span></div>` +
          `<p class="record-meta">필수 요소: ${esc(view?.requirements?.[item.id] || '')}</p>` +
          `<div class="assist-item-checks">` +
          `${
            form.level === 'original'
              ? ''
              : `<label class="check-option"><input type="checkbox" id="assist-item-${index}-target" data-assist-item="${esc(item.id)}" data-assist-key="target" ${checked(form.targets.includes(item.id))}>` +
                `<span>이 문항 바꾸기</span></label>`
          }` +
          `<label class="check-option"><input type="checkbox" id="assist-item-${index}-lock" data-assist-item="${esc(item.id)}" data-assist-key="lock" ${checked(form.locks.includes(item.id))}>` +
          `<span>원문 그대로 잠그기</span></label></div>` +
          `<details class="assist-item-more"><summary>필수 조건 보완 · 도움을 주면 안 되는 부분</summary>` +
          `<label class="field"><span>필수 조건 보완 (200자 이내)</span>` +
          `<input id="assist-item-${index}-criteria" maxlength="200" data-assist-item="${esc(item.id)}" data-assist-key="criteria" value="${esc(review.criteria)}"></label>` +
          `<div class="assist-nohelp">` +
          Object.entries(NO_HELP_LABELS)
            .map(
              ([key, label]) =>
                `<label class="check-option"><input type="checkbox" id="assist-item-${index}-nohelp-${key}" data-assist-item="${esc(item.id)}" data-assist-key="noHelp" value="${key}" ${checked(review.noHelp.includes(key))}>` +
                `<span>${esc(label)}</span></label>`,
            )
            .join('') +
          `</div></details></div>`
        );
      })
      .join('') +
    `</fieldset>`
  );
}
function totalPointsBlock(s, form) {
  const t = s.assistView?.totalPoints;
  if (!t) return '';
  const sum = s.worksheet.base.items.reduce((a, i) => a + i.points, 0);
  const message =
    t.status === 'match'
      ? `문항별 배점 합계 ${sum}점이 전체 배점과 같아요. (자동 확인)`
      : t.status === 'mismatch'
        ? `문항별 배점 합계 ${sum}점이 전체 배점 '${s.worksheet.base.fixed.points}'와 달라요. 원본을 확인해 주세요.`
        : `전체 배점 '${s.worksheet.base.fixed.points}'를 숫자로 확정하지 못했어요. 문항별 합계는 ${sum}점이에요.`;
  return (
    `<div class="assist-points"><p>${esc(message)}</p>` +
    `${t.status === 'match' ? '' : box('totalPointsConfirmed', '총점을 직접 확인했습니다.', form.totalPointsConfirmed)}` +
    `</div>`
  );
}
function setupForm(s) {
  const form = s.assistForm;
  if (!form) return '';
  return (
    `<form id="worksheet-assist-form" class="assist-setup">` +
    `<fieldset class="assist-step"><legend><span class="assist-step-no">1</span> 수업용인가요, 평가용인가요?</legend>` +
    radio('assistPurpose', 'purpose', 'practice', '수업용', form.purpose) +
    radio('assistPurpose', 'purpose', 'assessment', '평가용', form.purpose) +
    box('purposeConfirmed', '목적을 확인했습니다.', form.purposeConfirmed) +
    `<p class="record-meta">목적을 확인하기 전에는 평가용 보호 기준(정답 단서·추가 연습·공감 문장 제외)을 적용해요.</p></fieldset>` +
    `<fieldset class="assist-step"><legend><span class="assist-step-no">2</span> AI가 학습지를 어디까지 바꿀까요?</legend>` +
    `<div class="assist-level-grid">${['original', '1', '2', '3', '4', '5', '6'].map(k => levelCard(form, k)).join('')}</div>` +
    `${levelDetail(form)}</fieldset>` +
    `${
      form.level === 'original'
        ? ''
        : `<div class="assist-step"><h4><span class="assist-step-no">3</span> 이 단계의 옵션</h4>${levelOptions(form)}</div>`
    }` +
    `<div class="assist-step"><h4><span class="assist-step-no">${form.level === 'original' ? 3 : 4}</span> 문항 확인</h4>` +
    `${itemSettings(s, form)}${totalPointsBlock(s, form)}</div>` +
    `<div class="assist-submit"><button class="button primary" type="submit">` +
    `${form.level === 'original' ? '원본 그대로 쓰기로 저장' : '이 설정으로 변경 계획 만들기'}</button>` +
    `${s.assistEditing ? button('설정 바꾸지 않고 닫기', 'assist-cancel') : ''}` +
    `<p class="record-meta">저장만으로는 AI를 부르지 않아요. 저장하면 기존 승인이 해제되고 새 판본으로 검토해요.</p></div>` +
    `</form>`
  );
}

// --- teacher: plan, comparison, review ------------------------------------------

function opItems(op) {
  return op.itemIds.length > 1 ? '학습지 전체' : op.itemIds[0];
}
function summaryState(work, level) {
  const ops = work.operations;
  const applied = ops.filter(op => op.status === 'approved');
  if (!applied.length) return { label: '원본 유지', missing: [] };
  const primary = ASSIST_LEVEL_OPS[level].primary;
  const primaryOps = ops.filter(op => op.kind === primary);
  const missing = primaryOps.filter(op => op.status !== 'approved');
  if (missing.length && missing.length === primaryOps.length)
    return { label: '일부 적용', missing: [OPERATION_LABELS[primary]] };
  return { label: missing.length ? '일부 적용' : '적용', missing: missing.map(opItems) };
}
function holdHtml(op) {
  if (!op.code || !['held'].includes(op.status)) return '';
  const [reason, fix] = HOLD_TEXT[op.code] || ['이 변경은 보류했어요.', '원문을 유지해 주세요.'];
  return (
    `<div class="assist-hold" role="note"><p><strong>보류 이유</strong> ${esc(reason)}</p>` +
    `<p><strong>할 수 있는 일</strong> ${esc(fix)}</p>` +
    `${(op.issues || []).map(i => `<p>${esc(issueText(i, op.itemIds[0]))}</p>`).join('')}</div>`
  );
}
function opPreview(op, w) {
  const item = op.itemIds.length === 1 ? w.base.items.find(i => i.id === op.itemIds[0]) : null;
  const result = op.result || op.preview;
  if (!result) return '';
  if (op.kind === 'ending' || op.kind === 'tone')
    return result.text
      ? `<div class="assist-diff"><p><span class="assist-diff-label">원본</span> ${esc(item?.prompt)}</p>` +
          `<p><span class="assist-diff-label">바뀐 문장</span> <mark>${esc(result.text)}</mark></p>` +
          `${
            result.alternative
              ? `<p class="record-meta">짧은 대체 표현(선택): ${esc(result.alternative)}</p>`
              : ''
          }` +
          `${(result.kept || []).length ? `<p class="record-meta">그대로 둔 문장 ${result.kept.length}개</p>` : ''}</div>`
      : '';
  if (op.kind === 'visual')
    return `<div class="assist-diff">${(result.visuals || []).map(visualHtml).join('')}</div>`;
  if (op.kind === 'worksheetTemplate' && result.template)
    return `<div class="assist-diff">${templateHtml(result.template)}</div>`;
  if (op.kind === 'slideLayout')
    return '<p class="record-meta">16:9 큰 글씨 슬라이드로 배치합니다. 아래 슬라이드 미리보기에서 확인해 주세요.</p>';
  return '';
}
function opCard(op, s, stage) {
  const w = s.worksheet;
  const reviewable = stage === 'drafted' && op.kind !== 'redesign';
  const textOp = ['ending', 'tone'].includes(op.kind) && op.itemIds.length === 1;
  const id = esc(op.id);
  return (
    `<article class="assist-op" data-op="${id}" data-status="${esc(op.status)}">` +
    `<div class="assist-op-head"><strong>${esc(OPERATION_LABELS[op.kind])} · ${esc(opItems(op))}</strong>` +
    `${tag(OP_STATUS_LABELS[op.status] || op.status, 'assist-status')}</div>` +
    `<div class="assist-tags">${op.basis.map(b => tag(BASIS_LABELS[b] || b, 'assist-basis')).join('')}` +
    `${tag(ORIGIN_LABELS[op.origin] || op.origin, 'assist-origin')}</div>` +
    `${(op.notes || []).map(n => `<p class="record-meta">${esc(NOTE_TEXT[n] || n)}</p>`).join('')}` +
    `${holdHtml(op)}${opPreview(op, w)}` +
    `${
      stage === 'planned' && op.planStatus === 'ready'
        ? `<label class="check-option"><input type="checkbox" id="assist-exclude-${id}" data-assist-exclude="${id}" ${checked(s.assistExcluded.includes(op.id))}>` +
          `<span>이 항목은 빼고 원문 유지</span></label>`
        : ''
    }` +
    `${
      reviewable
        ? `${
            textOp && op.planStatus !== 'held'
              ? `<label class="field"><span>직접 수정</span>` +
                `<textarea id="assist-edit-${id}" rows="2" maxlength="1200" data-assist-edit="${id}">${esc(s.assistEdits?.[op.id] ?? (op.result?.text || ''))}</textarea></label>`
              : ''
          }` +
          `<div class="worksheet-actions">` +
          `${button('적용', 'assist-review', `data-op="${id}" data-decision="apply"`, !op.result || op.status === 'held')}` +
          `${textOp && op.planStatus !== 'held' ? button('직접 수정 저장', 'assist-review', `data-op="${id}" data-decision="edit"`) : ''}` +
          `${button('원문 유지', 'assist-review', `data-op="${id}" data-decision="keep"`)}` +
          `${
            op.kind === 'ending' && op.result?.alternative && s.assistView?.purpose === 'practice'
              ? button(
                  '짧은 대체 표현 쓰기',
                  'assist-review',
                  `data-op="${id}" data-decision="alternative"`,
                )
              : ''
          }` +
          `</div>`
        : ''
    }` +
    `</article>`
  );
}
function mappingTable(rows) {
  if (!rows?.length) return '';
  return (
    `<div class="table-wrap"><table class="data-table assist-mapping"><caption>원본 문항 대응표</caption><thead><tr>` +
    `<th scope="col">원본 문항</th><th scope="col">변환본의 위치</th><th scope="col">활동</th>` +
    `<th scope="col">학생이 실제로 할 일</th><th scope="col">제출할 결과물</th>` +
    `<th scope="col">대응 평가기준</th><th scope="col">배점</th></tr></thead><tbody>` +
    rows
      .map(
        r =>
          `<tr><th scope="row">${esc(r.itemId)}</th><td>${r.position === null || r.position === undefined ? '<strong>빠짐</strong>' : esc(r.position)}</td>` +
          `<td>${esc(r.activity || '확인 필요')}</td><td>${esc(r.task || '확인 필요')}</td>` +
          `<td>${esc(r.output || '확인 필요')}</td><td>${esc(r.criteria)}</td>` +
          `<td>${r.points}점${
            r.mappedPoints !== null && r.mappedPoints !== r.points
              ? ` <strong class="assist-warn">(구성안 ${esc(r.mappedPoints)}점)</strong>`
              : ''
          }</td></tr>`,
      )
      .join('') +
    `</tbody></table></div>`
  );
}
function outlineBlock(s) {
  const w = s.worksheet;
  const work = w.assistWork;
  const op = work.operations.find(v => v.kind === 'redesign');
  if (!op) return '';
  const outline = work.outline?.value || op.result?.outline;
  const parts = [];
  if (work.outlineStatus === 'proposed' && outline) {
    parts.push(
      `<section class="assist-outline"><h3>구성안 · ${esc(ORIGIN_LABELS[work.outline.origin] || '')}</h3>` +
        `<p><strong>${esc(outline.title)}</strong></p><p>${esc(outline.situation)}</p><ol>` +
        outline.activities.map(a => `<li>${esc(a.title)}</li>`).join('') +
        `</ol>${mappingTable(s.assistView?.mapping)}` +
        `${
          work.outline.complete
            ? '<p class="record-meta">자동 확인: 원본 문항이 각각 한 번씩, 원래 배점으로 들어 있어요.</p>'
            : `<div class="assist-hold" role="note"><p><strong>대응표가 완전하지 않아 본문으로 넘어갈 수 없어요.</strong></p>` +
              `${(work.outline.issues || []).map(i => `<p>${esc(issueText(i))}</p>`).join('')}</div>`
        }` +
        `<div class="worksheet-actions">` +
        `${button('구성안 확인', 'assist-outline', 'data-decision="confirm"', !work.outline.complete, 'primary')}` +
        `${button('구성안 다시 받기', 'assist-outline', 'data-decision="reject"')}</div></section>`,
    );
  } else if (work.outlineStatus === 'confirmed' && work.stage !== 'drafted') {
    parts.push(
      `<section class="assist-outline"><h3>구성안 확인 완료</h3>${mappingTable(s.assistView?.mapping)}` +
        `${button('본문 만들기', 'assist-generate', 'data-stage="body"', false, 'primary')}` +
        `<p class="record-meta">본문 만들기는 AI 생성 1회입니다.</p></section>`,
    );
  }
  if (work.stage === 'drafted' && op.result) {
    parts.push(
      `<section class="assist-outline"><h3>새 구성 본문 · 문항별 검토</h3>${mappingTable(s.assistView?.mapping)}` +
        w.base.items
          .map((item, index) => {
            const part = op.result.parts?.[item.id];
            const step = op.result.body.activities
              .flatMap(a => a.steps)
              .find(st => st.itemId === item.id);
            const shown =
              part?.decision === 'keep' || step?.useOriginal
                ? item.prompt
                : part?.text || step?.text || item.prompt;
            return (
              `<article class="assist-op" data-part="${esc(item.id)}"><div class="assist-op-head">` +
              `<strong>${esc(item.id)}</strong>${tag(
                part?.decision === 'keep'
                  ? '원문 유지'
                  : part?.decision === 'edit'
                    ? '교사 직접 수정'
                    : part?.decision === 'apply'
                      ? '적용'
                      : '교사 확인 필요',
                'assist-status',
              )}</div>` +
              `<div class="assist-diff"><p><span class="assist-diff-label">원본</span> ${esc(item.prompt)}</p>` +
              `<p><span class="assist-diff-label">새 구성</span> <mark>${esc(shown)}</mark></p></div>` +
              `<label class="field"><span>직접 수정</span><textarea id="assist-part-edit-${index}" rows="2" maxlength="600" data-assist-part-edit="${esc(item.id)}">` +
              `${esc(s.assistEdits?.['part:' + item.id] ?? (part?.text || step?.text || ''))}</textarea></label><div class="worksheet-actions">` +
              `${button('적용', 'assist-review', `data-op="${esc(op.id)}" data-part="${esc(item.id)}" data-decision="apply"`)}` +
              `${button('직접 수정 저장', 'assist-review', `data-op="${esc(op.id)}" data-part="${esc(item.id)}" data-decision="edit"`)}` +
              `${button('원문 유지', 'assist-review', `data-op="${esc(op.id)}" data-part="${esc(item.id)}" data-decision="keep"`)}` +
              `</div></article>`
            );
          })
          .join('') +
        `<div class="worksheet-actions">` +
        `${button('새 구성 전체 적용', 'assist-review', `data-op="${esc(op.id)}" data-decision="apply"`, false, 'primary')}` +
        `${button('새 구성 쓰지 않고 원본 유지', 'assist-review', `data-op="${esc(op.id)}" data-decision="keep"`)}</div>` +
        `</section>`,
    );
  }
  return parts.join('');
}
function compareBlock(s) {
  const w = s.worksheet;
  const view = s.assistView;
  if (!view?.preview) return '';
  const hasSlides = Boolean(view.preview.slides);
  const tab = s.assistTab === 'slides' && !hasSlides ? 'student' : s.assistTab;
  const tabs = [
    ['original', '원본'],
    ['student', '학생 화면'],
    ...(hasSlides ? [['slides', '슬라이드']] : []),
  ];
  const original = {
    ...view.preview,
    layout: 'worksheet',
    intro: null,
    activities: [],
    closing: null,
    practice: null,
    slides: null,
    items: w.base.items.map(item => ({
      id: item.id,
      prompt: item.prompt,
      points: item.points,
      answerLines: item.answerLines,
      blocks: item.blocks || [],
      visuals: [],
      template: null,
      activity: null,
    })),
  };
  return (
    `<section class="assist-compare" data-tab="${esc(tab)}"><h3>원본과 학생 화면 비교</h3>` +
    `<div class="assist-tabs" role="tablist" aria-label="비교 화면 선택">` +
    tabs
      .map(
        ([key, label]) =>
          `<button type="button" role="tab" class="assist-tab" id="assist-tab-${key}" aria-controls="assist-pane-${key}"` +
          ` aria-selected="${tab === key}" data-action="worksheet-assist-tab" data-tab="${key}">` +
          `${label}</button>`,
      )
      .join('') +
    `</div><div class="assist-panes">` +
    `<section class="assist-pane" id="assist-pane-original" data-pane="original" role="tabpanel" aria-labelledby="assist-tab-original">` +
    `<h4 class="assist-pane-title">원본</h4>${assistSheet({ ...original, version: w.revision }, { showMeta: false })}</section>` +
    `<section class="assist-pane" id="assist-pane-student" data-pane="student" role="tabpanel" aria-labelledby="assist-tab-student">` +
    `<h4 class="assist-pane-title">학생에게 보일 화면</h4>${assistSheet({ ...view.preview, version: w.revision }, { showMeta: false })}</section>` +
    `${
      hasSlides
        ? `<section class="assist-pane assist-pane-slides" id="assist-pane-slides" data-pane="slides" role="tabpanel" aria-labelledby="assist-tab-slides">` +
          `<h4 class="assist-pane-title">슬라이드 미리보기</h4>${assistSlides(view.preview)}</section>`
        : ''
    }` +
    `</div>` +
    `${
      view.issues?.length
        ? `<div class="assist-hold" role="note"><p><strong>자동 확인에서 어긋난 부분</strong></p>` +
          view.issues.map(i => `<p>${esc(issueText(i))}</p>`).join('') +
          `</div>`
        : '<p class="record-meta">자동 확인: 문항 수, 배점, 답안 공간, 자료 참조가 원본과 맞아요.</p>'
    }` +
    `</section>`
  );
}
function approveBlock(s) {
  const w = s.worksheet;
  const work = w.assistWork;
  const view = s.assistView;
  const ready =
    work.stage === 'original' ||
    (work.stage === 'drafted' &&
      work.operations.every(op => ['approved', 'kept', 'excluded'].includes(op.status)));
  const level = w.assist.mode === 'adapt' ? w.assist.assistLevel : null;
  const slideOnly =
    level === 4 &&
    !work.operations.some(op => ['ending', 'tone'].includes(op.kind) && op.status === 'approved');
  const adapt = w.assist.mode === 'adapt';
  return (
    `<section class="assist-approve"><h3>최종 승인 · 자동 승인하지 않음</h3>` +
    `${slideOnly && view?.preview?.slides ? '<p class="access-note">이 학습지에는 슬라이드 배치만 적용했습니다. 문구는 그대로입니다.</p>' : ''}` +
    `<div class="assist-check-split"><div><h4>자동 확인</h4><ul>` +
    `<li>고정 항목 해시와 원본 문항 보존</li><li>문항 수·배점 합계·답안 공간</li>` +
    `<li>표·그림 값의 원본 위치 대조</li><li>학생 개인 정보·과제 면제·힌트 문구 검사</li></ul></div>` +
    `<div><h4>교사 확인 필요</h4><ul><li>문장 의미와 난도, 사고 수준</li><li>평가 공정성과 원본과의 동등성</li>` +
    `<li>정답·단위·자료의 정확성</li></ul><p class="record-meta">AI나 자동 검사가 공정성을 판정하지 않아요.</p></div></div>` +
    `${
      ready
        ? `<form id="worksheet-assist-approve-form">` +
          ASSIST_CHECKS.map(
            ([key, label]) =>
              `<label class="check-option"><input type="checkbox" name="${key}" required><span>${esc(label)}</span></label>`,
          ).join('') +
          `<button class="button primary" type="submit">이 판본 최종 승인</button></form>`
        : '<p class="record-meta">모든 항목을 적용하거나 원문 유지로 정하면 최종 승인할 수 있어요.</p>'
    }` +
    `<div class="worksheet-actions">` +
    `${button('기본 학습지 PDF', 'pdf', 'data-basic="true"', w.status !== 'approved')}` +
    `${adapt ? button('학습지 PDF 내려받기', 'pdf', 'data-basic="false"', w.status !== 'approved') : ''}` +
    `${view?.preview?.slides ? button('PPTX 내려받기', 'pptx', '', w.status !== 'approved') : ''}` +
    `${button('승인된 판본을 학생에게 배포', 'publish', '', w.status !== 'approved')}</div>` +
    `<p class="record-meta">승인, 내려받기, 학생 배포는 따로 합니다. 설정을 바꾸거나 다시 만들면 승인이 해제돼요.</p></section>`
  );
}
function workBlock(s) {
  const w = s.worksheet;
  const work = w.assistWork;
  if (!work || !w.assist) return '';
  if (w.assist.mode === 'original')
    return (
      `<section class="assist-work"><h3>원본 그대로</h3><p>바꾸지 않은 원본을 씁니다. AI를 호출하지 않아요.</p>` +
      `${approveBlock(s)}</section>`
    );
  const level = w.assist.assistLevel;
  const stage = work.stage;
  const aiReady = work.operations.some(
    op => ['tone', 'redesign'].includes(op.kind) && op.planStatus === 'ready',
  );
  const summary = stage === 'drafted' ? summaryState(work, level) : null;
  const generate =
    stage === 'planned'
      ? level === 6
        ? `${button('구성안 받기', 'assist-generate', 'data-stage="outline"', false, 'primary')}` +
          `<p class="record-meta">구성안 받기는 AI 생성 1회입니다. 본문은 구성안을 확인한 뒤 따로 만듭니다.</p>`
        : `${button('초안 만들기', 'assist-generate', '', false, 'primary')}` +
          `<p class="record-meta">${
            aiReady
              ? '초안 만들기는 AI 생성 1회입니다. 규칙으로 처리하는 항목은 AI를 부르지 않아요.'
              : '모든 항목을 규칙으로 처리해요. AI를 호출하지 않아요.'
          }</p>`
      : '';
  return (
    `<section class="assist-work"><div class="assist-work-head"><h3>${level}단계 · ${esc(ASSIST_LEVEL_INFO[level].title)}</h3>` +
    `${tag(PURPOSE_LABELS[s.assistView?.purpose] || '', 'assist-purpose')}` +
    `${work.mode ? tag(MODE_TEXT[work.mode] || work.mode, 'assist-mode') : ''}</div>` +
    `${
      summary
        ? `<p class="assist-summary"><strong>${esc(summary.label)}</strong>` +
          `${summary.missing.length ? ` · 적용하지 못한 작업: ${esc(summary.missing.join(', '))}` : ''}</p>`
        : ''
    }` +
    `<h4>변경 계획</h4><div class="assist-ops">` +
    work.operations
      .filter(op => op.kind !== 'redesign' || stage !== 'drafted')
      .map(op => opCard(op, s, stage))
      .join('') +
    `</div>${generate}${outlineBlock(s)}${stage === 'drafted' ? compareBlock(s) : ''}` +
    `${stage === 'drafted' || stage === 'original' ? approveBlock(s) : ''}</section>`
  );
}

export function renderAssistPanel(s) {
  const w = s.worksheet;
  if (!w || s.role !== 'teacher') return '';
  const view = s.assistView;
  const current =
    view?.state === 'level'
      ? `${view.level}단계 · ${ASSIST_LEVEL_INFO[view.level].title}`
      : view?.state === 'original'
        ? '원본 그대로'
        : '아직 고르지 않음 · 기존 방식';
  // A fresh sheet opens the level choice; a legacy sheet that already has a plan
  // or draft keeps it closed so the existing flow stays where it was.
  const fresh = !w.assist && !w.plan && !w.draft && w.status !== 'approved';
  const open = s.assistEditing || fresh;
  return (
    `<section class="panel assist-panel" aria-labelledby="assist-title"><div class="panel-heading">` +
    `<h2 id="assist-title">AI 도움 단계</h2>${tag(current)}</div>` +
    `<p class="assist-intro">${esc(ASSIST_INTRO)}</p>` +
    `${
      open
        ? setupForm(s)
        : `${button(w.assist ? '단계 설정 바꾸기' : '도움 단계 고르기', 'assist-setup')}`
    }` +
    `${w.assist ? workBlock(s) : '<p class="record-meta">단계를 저장하기 전에는 아래의 기존 방식(근거 기반 보조 안내 추가)도 그대로 쓸 수 있어요.</p>'}` +
    `</section>`
  );
}

export function assistListLabel(value) {
  if (value === 'original') return '원본 그대로';
  if (Number.isInteger(value)) return `AI 도움 ${value}단계`;
  return '기존 방식';
}
