// Stage 9 "AI 도움 단계" (schemaVersion 2). Pure planning, validation and
// composition. The core service and every entry point (DEV memory store,
// Firebase, Netlify, api) call these same functions, so the teacher preview,
// the approved student copy, the PDF and the PPTX are all composed here.
import { createHash } from 'node:crypto';
import {
  convertEndings,
  analyzeRequirements,
  requirementIssues,
  requirementSummary,
  studentTextIssues,
  endingOnlyIssues,
  BLANK_ALTERNATIVE,
  isSafetyText,
} from './learning-assist-rules.mjs';

export const ASSIST_SCHEMA_VERSION = 2;
// The six-level classification is the project's own teacher editing standard.
// It is a local, versioned draft. It is not the approved research criteria
// teacher-criteria-20261208-v2 and it does not change those documents.
export const ASSIST_DESIGN_CRITERIA_VERSION = 'assist-design-20261219-v1';
export const ASSIST_OPERATIONS = Object.freeze([
  'ending',
  'tone',
  'visual',
  'slideLayout',
  'worksheetTemplate',
  'redesign',
]);
export const ASSIST_LEVELS = Object.freeze({
  1: { primary: 'ending', extras: [] },
  2: { primary: 'tone', extras: [] },
  3: { primary: 'visual', extras: ['ending', 'tone'] },
  4: { primary: 'slideLayout', extras: ['ending', 'tone', 'visual'] },
  5: { primary: 'worksheetTemplate', extras: ['ending', 'tone', 'visual'] },
  6: { primary: 'redesign', extras: ['visual'] },
});
export const OPERATION_BASIS = Object.freeze({
  ending: 'edit-rule',
  visual: 'edit-rule',
  slideLayout: 'edit-rule',
  tone: 'teacher-design',
  worksheetTemplate: 'teacher-design',
  redesign: 'teacher-design',
});
export const AI_OPERATIONS = Object.freeze(['tone', 'redesign']);
const TEXT_OPERATIONS = new Set(['ending', 'tone', 'redesign']);
const ITEM_OPERATIONS = new Set(['ending', 'tone', 'visual', 'worksheetTemplate']);
export const NO_HELP_SKILLS = Object.freeze([
  'table-making',
  'data-interpretation',
  'ordering',
  'reading',
  'calculation',
]);
export const WORKSHEET_TEMPLATES = Object.freeze([
  'compare-table',
  'activity-card',
  'mission',
  'observation-log',
  'case-analysis',
]);
export const ASSIST_AUDIENCES = Object.freeze(['individual', 'group', 'class']);
export const VISUAL_KINDS = Object.freeze(['auto', 'diagram', 'table', 'both']);
// Teacher design criteria drafts: shown in full to the teacher, who must accept
// each one explicitly. Until accepted, the matching operation stays held.
export const ASSIST_DESIGN_CRITERIA = Object.freeze({
  tone: {
    id: 'ASSIST-TONE',
    scope: '지시문의 말투를 고등학생에게 자연스러운 존댓말로 바꾸고 긴 문장을 나눌 수 있습니다.',
    forbidden:
      '핵심 용어·행동·조건·답안 형식·요구 개수·문항 순서 변경, 감정 단정, 사생활 언급, 과제 면제, 힌트·예시 답·표·그림 추가는 하지 않습니다.',
    conditions:
      '교사가 대상 문항과 말투를 고르고 이 기준을 확인했을 때만 적용합니다. 공감 문장은 학생이 직접 표현한 선호와 연구를 참고한 교사용 기준이 함께 확인될 때만 한 문장 씁니다.',
    example:
      '두 의견을 비교해 볼까요? 비교한 내용과 자신의 생각을 글로 쓰고, 근거도 두 가지 적어 주세요.',
  },
  worksheetTemplate: {
    id: 'ASSIST-TEMPLATE',
    scope:
      '원본 문항의 순서와 활동을 유지한 채 자료 영역, 활동 지시, 작성 칸의 틀을 고른 유형으로 바꿉니다.',
    forbidden:
      '서술을 체크로 대체, 발표·실험·계산 과정 같은 수행 삭제, 학생이 도출할 비교 기준 제시, 필수 과제를 선택 활동으로 옮기기는 하지 않습니다.',
    conditions:
      '교사가 유형을 먼저 고르고 이 기준을 확인했을 때만 적용합니다. 맞지 않는 문항은 이유와 함께 원본을 유지합니다.',
    example: '자료 확인 칸 + 계산 과정 칸 + 차이 작성 칸으로 이뤄진 활동 카드',
  },
  redesign: {
    id: 'ASSIST-REDESIGN',
    scope:
      '수업 목표와 보호 자료를 지키면서 새 제목, 도입 상황, 활동 순서와 묶음, 작성 영역, 마무리를 다시 구성합니다.',
    forbidden:
      '문항 누락·중복, 배점 재분배, 필수 과제의 선택 활동화, 잠금 문구 변경, 실제 학생 경험 재현, 몰래 늘어난 과제는 허용하지 않습니다.',
    conditions:
      '교사가 구성안을 먼저 확인한 뒤에만 본문을 만듭니다. 문항별 대응표가 완전해야 하며 추가 연습은 선택·무배점이고 평가용에서는 제외합니다.',
    example: '학교 방송부에 보낼 소식 만들기처럼 친숙한 가상 상황',
  },
});
export const HOLD_CODES = Object.freeze([
  'GRAMMAR_PROTECTED',
  'ENDING_RULE_MISMATCH',
  'LOCKED_TEXT',
  'DESIGN_CRITERIA_REQUIRED',
  'ASSESSED_TABLE_SKILL',
  'ASSESSED_SKILL_DATA',
  'NO_SOURCE_VISUAL',
  'VISUAL_VALUE_UNVERIFIED',
  'TEMPLATE_NEEDS_COMPARISON',
  'TEMPLATE_NEEDS_OBSERVATION',
  'TEMPLATE_NEEDS_CASE',
  'TEMPLATE_INVALID',
  'REQUIREMENT_CHANGED',
  'UNSAFE_OUTPUT',
  'AI_HELD',
  'PROVIDER_REQUIRED',
  'MAPPING_INCOMPLETE',
  'BODY_INVALID',
]);
export const MODEL_REVIEW_CODES = Object.freeze([
  'MEANING_RISK',
  'ASSESSMENT_VALIDITY_REVIEW',
  'SUBJECT_SAFETY_REVIEW',
  'EVIDENCE_INSUFFICIENT',
]);

export class AssistError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    if (detail) this.detail = detail;
  }
}
const fail = (status, code, detail) => {
  throw new AssistError(status, code, detail);
};
const object = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const stable = v =>
  Array.isArray(v)
    ? v.map(stable)
    : object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, stable(v[k])]),
        )
      : v;
export const assistHash = value =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
function only(value, allowed, code = 'INVALID_ASSIST_CONFIG') {
  if (!object(value) || Object.keys(value).some(k => !allowed.includes(k))) fail(400, code);
}
function cleanText(value, max, code = 'INVALID_ASSIST_CONFIG', empty = true) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (!empty && !value.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/.test(value)
  )
    fail(400, code);
  return value.normalize('NFC').trim();
}
function idList(value, known, { min = 0 } = {}) {
  if (
    !Array.isArray(value) ||
    value.length < min ||
    value.length > known.length ||
    value.some(v => typeof v !== 'string' || !known.includes(v)) ||
    new Set(value).size !== value.length
  )
    fail(400, 'INVALID_ASSIST_CONFIG');
  return known.filter(v => value.includes(v));
}

/**
 * Validates a teacher's request. The result is only a request: the plan step
 * recomputes what is actually permitted from the saved worksheet, the level,
 * assessment protection, locks, criteria and support facts.
 */
export function validateAssistConfig(input, base, { audience = 'individual' } = {}) {
  only(input, [
    'schemaVersion',
    'audience',
    'mode',
    'purpose',
    'purposeConfirmed',
    'assistLevel',
    'targetItemIds',
    'lockedTextItemIds',
    'extraOperations',
    'options',
    'designCriteriaAccepted',
    'itemReviews',
    'totalPointsConfirmed',
  ]);
  const known = base.items.map(item => item.id);
  if (input.schemaVersion !== ASSIST_SCHEMA_VERSION) fail(400, 'INVALID_ASSIST_CONFIG');
  // Group and class worksheets (추가 기능 2, ROADMAP D4) exist only as worksheets the server
  // made from a teacher-decided group or class run; the caller passes that sheet's audience.
  // An individual worksheet can never be switched to a group or class audience.
  if (!ASSIST_AUDIENCES.includes(audience)) fail(400, 'INVALID_ASSIST_CONFIG');
  if (input.audience !== undefined && !ASSIST_AUDIENCES.includes(input.audience))
    fail(400, 'INVALID_ASSIST_CONFIG');
  if (input.audience !== undefined && input.audience !== audience)
    fail(400, 'ASSIST_AUDIENCE_NOT_AVAILABLE');
  if (!['original', 'adapt'].includes(input.mode)) fail(400, 'INVALID_ASSIST_CONFIG');
  if (!['practice', 'assessment', 'unset'].includes(input.purpose ?? 'unset'))
    fail(400, 'INVALID_ASSIST_CONFIG');
  for (const key of ['purposeConfirmed', 'totalPointsConfirmed'])
    if (input[key] !== undefined && typeof input[key] !== 'boolean')
      fail(400, 'INVALID_ASSIST_CONFIG');
  const purpose = input.purpose ?? 'unset';
  const itemReviews = {};
  if (input.itemReviews !== undefined) {
    only(input.itemReviews, known);
    for (const [itemId, review] of Object.entries(input.itemReviews)) {
      only(review, ['noHelp', 'criteria']);
      const noHelp = review.noHelp ?? [];
      if (
        !Array.isArray(noHelp) ||
        noHelp.some(v => !NO_HELP_SKILLS.includes(v)) ||
        new Set(noHelp).size !== noHelp.length
      )
        fail(400, 'INVALID_ASSIST_CONFIG');
      itemReviews[itemId] = {
        noHelp: NO_HELP_SKILLS.filter(v => noHelp.includes(v)),
        criteria: cleanText(review.criteria ?? '', 200),
      };
    }
  }
  const common = {
    schemaVersion: ASSIST_SCHEMA_VERSION,
    audience,
    purpose: purpose === 'unset' ? 'unset' : purpose,
    purposeConfirmed: purpose !== 'unset' && input.purposeConfirmed === true,
    itemReviews,
    totalPointsConfirmed: input.totalPointsConfirmed === true,
    criteriaVersion: ASSIST_DESIGN_CRITERIA_VERSION,
  };
  if (input.mode === 'original') {
    // '원본 그대로' sits outside the six levels and never calls generation.
    if (input.assistLevel !== undefined && input.assistLevel !== null)
      fail(400, 'INVALID_ASSIST_LEVEL');
    for (const key of ['extraOperations', 'designCriteriaAccepted'])
      if (input[key] !== undefined && (!Array.isArray(input[key]) || input[key].length))
        fail(400, 'INVALID_ASSIST_CONFIG');
    if (
      input.options !== undefined &&
      (!object(input.options) || Object.keys(input.options).length)
    )
      fail(400, 'INVALID_ASSIST_CONFIG');
    return {
      ...common,
      mode: 'original',
      assistLevel: null,
      targetItemIds: [],
      lockedTextItemIds: idList(input.lockedTextItemIds ?? [], known),
      extraOperations: [],
      options: {},
      designCriteriaAccepted: [],
    };
  }
  const level = input.assistLevel;
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 6)
    fail(400, 'INVALID_ASSIST_LEVEL');
  const definition = ASSIST_LEVELS[level];
  const extras = input.extraOperations ?? [];
  if (
    !Array.isArray(extras) ||
    extras.some(v => !definition.extras.includes(v)) ||
    new Set(extras).size !== extras.length ||
    (extras.includes('ending') && extras.includes('tone'))
  )
    fail(400, 'INVALID_ASSIST_OPERATION');
  const kinds = [definition.primary, ...extras];
  const allowedOptions = new Set();
  if (kinds.includes('ending') || kinds.includes('tone')) allowedOptions.add('tone');
  if (kinds.includes('tone')) {
    allowedOptions.add('splitSentences');
    allowedOptions.add('empathyLine');
  }
  if (kinds.includes('visual')) allowedOptions.add('visualKind');
  if (level === 5) allowedOptions.add('template');
  if (level === 6)
    ['lessonMinutes', 'direction', 'includePractice'].forEach(k => allowedOptions.add(k));
  const raw = input.options ?? {};
  only(raw, [...allowedOptions], 'INVALID_ASSIST_OPTION');
  const options = {};
  if (allowedOptions.has('tone')) {
    if (raw.tone !== undefined && !['polite', 'friendly'].includes(raw.tone))
      fail(400, 'INVALID_ASSIST_OPTION');
    options.tone = raw.tone ?? 'polite';
  }
  for (const key of ['splitSentences', 'empathyLine', 'includePractice'])
    if (allowedOptions.has(key)) {
      if (raw[key] !== undefined && typeof raw[key] !== 'boolean')
        fail(400, 'INVALID_ASSIST_OPTION');
      options[key] = raw[key] === true;
    }
  if (allowedOptions.has('visualKind')) {
    if (raw.visualKind !== undefined && !VISUAL_KINDS.includes(raw.visualKind))
      fail(400, 'INVALID_ASSIST_OPTION');
    options.visualKind = raw.visualKind ?? 'auto';
  }
  if (level === 5) {
    if (!WORKSHEET_TEMPLATES.includes(raw.template)) fail(400, 'INVALID_ASSIST_OPTION');
    options.template = raw.template;
  }
  if (level === 6) {
    const minutes = raw.lessonMinutes ?? 45;
    if (!Number.isInteger(minutes) || minutes < 10 || minutes > 200)
      fail(400, 'INVALID_ASSIST_OPTION');
    options.lessonMinutes = minutes;
    options.direction = cleanText(raw.direction ?? '', 300, 'INVALID_ASSIST_OPTION');
  }
  const accepted = input.designCriteriaAccepted ?? [];
  if (
    !Array.isArray(accepted) ||
    accepted.some(v => !Object.hasOwn(ASSIST_DESIGN_CRITERIA, v)) ||
    new Set(accepted).size !== accepted.length
  )
    fail(400, 'INVALID_ASSIST_CONFIG');
  return {
    ...common,
    mode: 'adapt',
    assistLevel: level,
    targetItemIds: idList(input.targetItemIds ?? [], known, { min: 1 }),
    lockedTextItemIds: idList(input.lockedTextItemIds ?? [], known),
    extraOperations: definition.extras.filter(v => extras.includes(v)),
    options,
    designCriteriaAccepted: Object.keys(ASSIST_DESIGN_CRITERIA).filter(v => accepted.includes(v)),
  };
}

/** Before the teacher confirms the purpose, assessment protection applies. */
export function effectivePurpose(config) {
  return config?.purpose === 'practice' && config.purposeConfirmed === true
    ? 'practice'
    : 'assessment';
}

export function totalPointsCheck(base, config) {
  const sum = base.items.reduce((total, item) => total + item.points, 0);
  const declared = String(base.fixed.points ?? '').trim();
  const numeric = /^\d+(?:\.\d+)?\s*점?$/.test(declared) ? Number.parseFloat(declared) : null;
  if (numeric === null)
    return {
      sum,
      declared,
      status: config?.totalPointsConfirmed ? 'teacher-confirmed' : 'needs-teacher',
    };
  return { sum, declared: numeric, status: numeric === sum ? 'match' : 'mismatch' };
}

// --- Source values for level 3 / 5 ---------------------------------------

const UNIT = String.raw`(?:kWh|MWh|Wh|kW|MW|mW|W|mA|kV|mV|V|A|Ω|kΩ|Hz|%|℃|°C|kg|g|km\/h|km|m\/s|m|cm|mm|원|초|분|시간|개|명|회|장|대)`;
const LABEL_VALUE = new RegExp(
  String.raw`([가-힣A-Za-z][가-힣A-Za-z0-9]{0,11})(\s+|\s*[:：]\s*)(\d+(?:\.\d+)?)(\s*)(${UNIT})?(?![A-Za-z0-9/])`,
  'g',
);
const GENERIC_HEADER = new Set([
  '구분',
  '항목',
  '값',
  '요일',
  '월',
  '날짜',
  '순서',
  '단계',
  '내용',
  '구성',
  '요소',
  '내가',
  '기록할',
  '기록한',
  '관찰·측정',
  '관찰',
  '측정',
  '기록',
]);
function sourceSegments(item) {
  const segments = [{ itemId: item.id, block: 'prompt', text: item.prompt }];
  (item.blocks ?? []).forEach((block, index) => {
    if (block.type === 'paragraph' || block.type === 'formula')
      segments.push({ itemId: item.id, block: index, text: block.text });
  });
  return segments;
}
function segmentText(base, ref) {
  const item = base.items.find(v => v.id === ref?.itemId);
  if (!item) return null;
  if (ref.block === 'prompt') return item.prompt;
  const block = item.blocks?.[ref.block];
  return block && (block.type === 'paragraph' || block.type === 'formula') ? block.text : null;
}
function refText(base, ref) {
  const text = segmentText(base, ref);
  if (
    text === null ||
    !Number.isInteger(ref.start) ||
    !Number.isInteger(ref.end) ||
    ref.start < 0 ||
    ref.end > text.length ||
    ref.end <= ref.start
  )
    return null;
  return text.slice(ref.start, ref.end);
}
export function labelledValues(item) {
  const found = [];
  for (const segment of sourceSegments(item)) {
    if (segment.block === 'prompt') continue;
    for (const m of segment.text.matchAll(LABEL_VALUE)) {
      // "풍속은 4 m/s": the label is "풍속". A topic particle is dropped; 이/가 only
      // from longer words so 높이·길이 stay whole. The reference stays exact.
      const word = m[1];
      const particle =
        /(?:은|는)$/.test(word) && word.length >= 2
          ? 1
          : /(?:이|가)$/.test(word) && word.length >= 3
            ? 1
            : 0;
      const labelStart = m.index,
        labelEnd = labelStart + word.length - particle,
        valueStart = labelStart + word.length + m[2].length,
        valueEnd = valueStart + m[3].length;
      const quantity = segment.text
        .slice(0, labelStart)
        .match(/([가-힣A-Za-z]{1,10})(?:은|는|이|가)\s*$/)?.[1];
      found.push({
        label: word.slice(0, word.length - particle),
        value: m[3],
        unit: m[5] ?? '',
        quantity: quantity ?? null,
        labelRef: { itemId: item.id, block: segment.block, start: labelStart, end: labelEnd },
        valueRef: { itemId: item.id, block: segment.block, start: valueStart, end: valueEnd },
        valueUnitRef: {
          itemId: item.id,
          block: segment.block,
          start: valueStart,
          end: valueEnd + (m[5] ? m[4].length + m[5].length : 0),
        },
        valueUnitText: segment.text.slice(
          valueStart,
          valueEnd + (m[5] ? m[4].length + m[5].length : 0),
        ),
      });
    }
  }
  return found;
}
function categoryFor(labels) {
  if (labels.every(v => /요일$/.test(v))) return '요일';
  if (labels.every(v => /^\d{1,2}월$/.test(v))) return '월';
  return '구분';
}
function flowNodes(item) {
  for (const segment of sourceSegments(item)) {
    if (segment.block === 'prompt') continue;
    if (segment.text.includes('→')) {
      const nodes = [];
      let cursor = 0;
      const parts = segment.text.split('→');
      for (const [index, part] of parts.entries()) {
        // Keep only the step names: drop a leading topic ("실험은 ") and a trailing
        // sentence end ("순서로 진행한다.", "로 바뀐다."). Nodes stay exact source substrings.
        let trimmed = part.trim().replace(/[.。]$/, '');
        if (index === 0) {
          const head = trimmed.replace(/^[^,]*?[가-힣](?:은|는)\s+/, '');
          if (head.length >= 2) trimmed = head;
        }
        if (index === parts.length - 1) {
          const tail = trimmed
            .replace(/\s*(?:의\s*)?(?:순서로|순으로|차례로)\s.*$/, '')
            .replace(/(?<=[가-힣])(?:으로|로)\s+(?:이어진다|바뀐다|변환된다|전달된다|변한다)$/, '');
          if (tail.length >= 2) trimmed = tail;
        }
        const start = segment.text.indexOf(trimmed, cursor);
        if (!trimmed || trimmed.length > 40 || start < 0) return null;
        nodes.push({
          text: trimmed,
          ref: { itemId: item.id, block: segment.block, start, end: start + trimmed.length },
        });
        cursor = start + trimmed.length;
      }
      if (nodes.length >= 2 && nodes.length <= 8) return nodes;
    }
  }
  return null;
}
function structureParts(item) {
  for (const segment of sourceSegments(item)) {
    if (segment.block === 'prompt') continue;
    // The whole subject phrase from the sentence start (up to four words) is the root.
    const m = segment.text.match(
      /(?:^|[.。]\s*)((?:[가-힣A-Za-z0-9]+\s){0,3}[가-힣A-Za-z0-9]{2,20})(?:은|는)\s+([^.。]{3,120}?)(?:으로|로)\s*(?:구성|이루어)/,
    );
    if (!m) continue;
    const rootStart = m.index + m[0].indexOf(m[1]),
      listStart =
        rootStart + m[1].length + m[0].slice(m[0].indexOf(m[1]) + m[1].length).indexOf(m[2]);
    const children = [];
    let cursor = listStart;
    for (const part of m[2].split(/\s*,\s*|\s+(?:및)\s+|(?<=[가-힣])(?:와|과)\s+/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const start = segment.text.indexOf(trimmed, cursor);
      if (start < 0 || trimmed.length > 30) return null;
      children.push({
        text: trimmed,
        ref: { itemId: item.id, block: segment.block, start, end: start + trimmed.length },
      });
      cursor = start + trimmed.length;
    }
    if (children.length >= 2 && children.length <= 6)
      return {
        root: {
          text: m[1],
          ref: {
            itemId: item.id,
            block: segment.block,
            start: rootStart,
            end: rootStart + m[1].length,
          },
        },
        children,
      };
  }
  return null;
}
function valueTable(item) {
  const values = labelledValues(item);
  if (values.length < 2 || values.length > 12) return null;
  const units = new Set(values.map(v => v.unit));
  const quantity = values.find(v => v.quantity)?.quantity ?? '값';
  const unit = units.size === 1 ? [...units][0] : '';
  return {
    kind: 'table',
    headers: [categoryFor(values.map(v => v.label)), quantity + (unit ? '(' + unit + ')' : '')],
    rows: values.map(v => [
      { text: v.label, ref: v.labelRef },
      units.size === 1
        ? { text: v.value, ref: v.valueRef }
        : { text: v.valueUnitText, ref: v.valueUnitRef },
    ]),
  };
}
function altFor(visual) {
  if (visual.kind === 'table' || visual.kind === 'blank-table')
    return (
      visual.headers.join(' / ') +
      ' 표: ' +
      visual.rows.map(row => row.map(cell => cell.text || '빈칸').join(' ')).join(', ')
    );
  if (visual.kind === 'flow') return '순서 흐름도: ' + visual.nodes.map(n => n.text).join(' → ');
  return '구성 그림: ' + visual.root.text + ' — ' + visual.children.map(n => n.text).join(', ');
}
/** Local rule engine for level 3. Returns allowed structures only; the app draws them. */
export function proposeVisuals(
  item,
  visualKind = 'auto',
  analysis = analyzeRequirements(item.prompt),
) {
  const table = valueTable(item),
    flow = flowNodes(item),
    structure = structureParts(item);
  const out = [];
  const wantTable = ['auto', 'table', 'both'].includes(visualKind),
    wantDiagram = ['auto', 'diagram', 'both'].includes(visualKind);
  if (wantTable && table) out.push(table);
  if (wantDiagram && flow && !(visualKind === 'auto' && out.length))
    out.push({ kind: 'flow', nodes: flow });
  if (wantDiagram && structure && !(visualKind === 'auto' && out.length))
    out.push({ kind: 'structure', ...structure });
  if (
    wantTable &&
    table &&
    analysis.verbs.some(v => ['정리', '관찰', '측정'].includes(v)) &&
    visualKind !== 'auto'
  )
    out.push({
      kind: 'blank-table',
      headers: [table.headers[0], '내가 기록할 내용'],
      rows: table.rows.map(row => [row[0], { text: '', ref: null }]),
    });
  return out.map(v => ({ ...v, alt: altFor(v) }));
}
const visualCell = (base, cell, allowEmpty) => {
  only(cell, ['text', 'ref'], 'VISUAL_INVALID');
  if (typeof cell.text !== 'string' || cell.text.length > 60) fail(409, 'VISUAL_INVALID');
  if (!cell.text) {
    if (!allowEmpty || cell.ref !== null) fail(409, 'VISUAL_VALUE_UNVERIFIED');
    return { text: '', ref: null };
  }
  only(cell.ref, ['itemId', 'block', 'start', 'end'], 'VISUAL_INVALID');
  if (refText(base, cell.ref) !== cell.text) fail(409, 'VISUAL_VALUE_UNVERIFIED');
  return { text: cell.text, ref: { ...cell.ref } };
};
/**
 * Validates a visual structure against the original. Every value must point to
 * the exact source text, row pairs must be adjacent in the source (no swapped
 * values) and nothing computed (differences, answers) can appear.
 */
export function validateVisual(input, base, item) {
  if (!object(input) || !['table', 'blank-table', 'flow', 'structure'].includes(input.kind))
    fail(409, 'VISUAL_INVALID');
  const sourceText = sourceSegments(item)
    .map(s => s.text)
    .join(' ');
  if (input.kind === 'table' || input.kind === 'blank-table') {
    only(input, ['kind', 'headers', 'rows', 'alt'], 'VISUAL_INVALID');
    if (
      !Array.isArray(input.headers) ||
      input.headers.length < 2 ||
      input.headers.length > 6 ||
      !Array.isArray(input.rows) ||
      input.rows.length < 1 ||
      input.rows.length > 12
    )
      fail(409, 'VISUAL_INVALID');
    const headers = input.headers.map(h => {
      if (typeof h !== 'string' || !h.trim() || h.length > 40) fail(409, 'VISUAL_INVALID');
      for (const token of h.split(/[\s()·/]+/).filter(Boolean))
        if (!GENERIC_HEADER.has(token) && !sourceText.includes(token))
          fail(409, 'VISUAL_VALUE_UNVERIFIED');
      return h;
    });
    const rows = input.rows.map(row => {
      if (!Array.isArray(row) || row.length !== headers.length) fail(409, 'VISUAL_INVALID');
      const cells = row.map((cell, index) =>
        visualCell(base, cell, input.kind === 'blank-table' && index > 0),
      );
      for (let i = 1; i < cells.length; i++) {
        const a = cells[i - 1].ref,
          b = cells[i].ref;
        if (!a || !b) continue;
        const text = segmentText(base, a);
        if (
          a.itemId !== b.itemId ||
          a.block !== b.block ||
          b.start < a.end ||
          !/^(?:은|는|이|가)?\s*[:：]?\s*$/.test(text.slice(a.end, b.start))
        )
          fail(409, 'VISUAL_VALUE_UNVERIFIED');
      }
      return cells;
    });
    if (input.kind === 'blank-table' && rows.some(row => row.slice(1).some(c => c.text)))
      fail(409, 'VISUAL_VALUE_UNVERIFIED');
    const visual = { kind: input.kind, headers, rows };
    return { ...visual, alt: altFor(visual) };
  }
  if (input.kind === 'flow') {
    only(input, ['kind', 'nodes', 'alt'], 'VISUAL_INVALID');
    if (!Array.isArray(input.nodes) || input.nodes.length < 2 || input.nodes.length > 8)
      fail(409, 'VISUAL_INVALID');
    const nodes = input.nodes.map(n => visualCell(base, n, false));
    for (let i = 1; i < nodes.length; i++)
      if (
        nodes[i].ref.block !== nodes[i - 1].ref.block ||
        nodes[i].ref.start <= nodes[i - 1].ref.start
      )
        fail(409, 'VISUAL_ORDER_CHANGED');
    const visual = { kind: 'flow', nodes };
    return { ...visual, alt: altFor(visual) };
  }
  only(input, ['kind', 'root', 'children', 'alt'], 'VISUAL_INVALID');
  if (!Array.isArray(input.children) || input.children.length < 2 || input.children.length > 6)
    fail(409, 'VISUAL_INVALID');
  const visual = {
    kind: 'structure',
    root: visualCell(base, input.root, false),
    children: input.children.map(n => visualCell(base, n, false)),
  };
  return { ...visual, alt: altFor(visual) };
}

// --- Level 5 templates ----------------------------------------------------

function materialItem(base, index) {
  for (let i = index; i >= 0; i--) {
    const item = base.items[i];
    if ((item.blocks ?? []).some(b => b.type !== 'image' || b.alt)) return item;
  }
  return null;
}
function fieldsFor(prompt) {
  const r = analyzeRequirements(prompt);
  const fields = [];
  const add = label => {
    if (!fields.includes(label)) fields.push(label);
  };
  if (r.outputs.includes('풀이 과정')) add('풀이 과정');
  else if (r.outputs.includes('과정')) add('과정');
  if (r.verbs.includes('비교') && !r.outputs.includes('차이')) add('비교 결과');
  if (r.outputs.includes('차이')) add('차이');
  if (r.verbs.includes('판단')) add('판단');
  if (r.verbs.includes('예측') && !r.verbs.includes('판단')) add('예측');
  for (const count of r.counts)
    if (['근거', '이유', '장점', '단점', '예'].includes(count.context))
      add(count.context + ' (' + count.count + ' ' + count.unit + ')');
  if (r.outputs.includes('근거') && !fields.some(f => f.startsWith('근거'))) add('근거');
  if (r.outputs.includes('이유') && !fields.some(f => f.startsWith('이유'))) add('이유');
  if (r.verbs.includes('설명') && !fields.length) add('설명');
  if (r.verbs.includes('그리기') || r.outputs.includes('그래프')) add('그림·그래프');
  if (r.verbs.some(v => ['실험', '관찰', '측정'].includes(v))) add('실험·관찰 기록');
  if (r.verbs.includes('발표')) add('발표 준비 메모');
  if (!fields.length) add('나의 답');
  return fields.slice(0, 5);
}
function splitLines(total, count) {
  const lines = Math.max(total, count * 2);
  const each = Math.floor(lines / count);
  return Array.from({ length: count }, (_, i) =>
    i === count - 1 ? lines - each * (count - 1) : each,
  );
}
export function templateCompatibility(template, item, base, review) {
  const index = base.items.indexOf(item);
  const material = materialItem(base, index);
  const r = analyzeRequirements(item.prompt);
  const values = material ? labelledValues(material) : [];
  if (
    (template === 'compare-table' || template === 'observation-log') &&
    review?.noHelp?.includes('table-making')
  )
    return 'ASSESSED_TABLE_SKILL';
  if (template === 'compare-table' && values.length < 2 && !r.verbs.includes('비교'))
    return 'TEMPLATE_NEEDS_COMPARISON';
  if (
    template === 'observation-log' &&
    values.length < 1 &&
    !r.verbs.some(v => ['관찰', '측정', '실험'].includes(v))
  )
    return 'TEMPLATE_NEEDS_OBSERVATION';
  if (template === 'case-analysis' && !material?.blocks?.some(b => b.type === 'paragraph'))
    return 'TEMPLATE_NEEDS_CASE';
  return null;
}
/** Builds the activity frame. The task wording is the displayed prompt; never new criteria. */
export function buildTemplate(template, item, base, { purpose = 'assessment' } = {}) {
  const index = base.items.indexOf(item);
  const material = materialItem(base, index);
  const labels = fieldsFor(item.prompt);
  const lines = splitLines(item.answerLines, labels.length);
  const fields = labels.map((label, i) => ({ label, lines: lines[i], mode: 'write' }));
  const values = material ? labelledValues(material) : [];
  const recordColumns = [...new Set(values.map(v => v.label))].slice(0, 5);
  const result = {
    kind: template,
    materialFrom: material ? material.id : null,
    fields,
    recordTable: null,
    selfCheck: [],
  };
  if (template === 'compare-table' && recordColumns.length >= 2)
    result.recordTable = {
      headers: ['구분', ...recordColumns],
      rows: [['내가 기록한 내용', ...recordColumns.map(() => '')]],
    };
  if (template === 'observation-log' && recordColumns.length)
    result.recordTable = {
      headers: ['관찰·측정 항목', '기록'],
      rows: recordColumns.map(label => [label, '']),
    };
  // A self-check list only repeats the required outputs. It never replaces writing
  // and is left out of assessment worksheets so it cannot act as an extra cue.
  if (template === 'mission' && purpose === 'practice')
    result.selfCheck = labels.map(l => l + ' 작성');
  return result;
}
export function validateTemplate(result, item) {
  only(
    result,
    ['kind', 'materialFrom', 'fields', 'recordTable', 'selfCheck', 'optional'],
    'TEMPLATE_INVALID',
  );
  if (!WORKSHEET_TEMPLATES.includes(result.kind)) fail(409, 'TEMPLATE_INVALID');
  if (result.optional === true) fail(409, 'REQUIRED_TASK_OPTIONAL');
  if (!Array.isArray(result.fields) || !result.fields.length || result.fields.length > 6)
    fail(409, 'TEMPLATE_INVALID');
  const r = analyzeRequirements(item.prompt);
  const writes = r.verbs.some(v =>
    ['서술', '설명', '쓰기', '적기', '구하기', '판단', '비교'].includes(v),
  );
  let total = 0;
  for (const field of result.fields) {
    only(field, ['label', 'lines', 'mode'], 'TEMPLATE_INVALID');
    if (typeof field.label !== 'string' || !field.label || field.label.length > 40)
      fail(409, 'TEMPLATE_INVALID');
    if (!Number.isInteger(field.lines) || field.lines < 0 || field.lines > 30)
      fail(409, 'TEMPLATE_INVALID');
    if (!['write', 'check'].includes(field.mode)) fail(409, 'TEMPLATE_INVALID');
    if (field.mode === 'write') total += field.lines;
  }
  if (
    writes &&
    (total < Math.max(1, item.answerLines) || result.fields.every(f => f.mode === 'check'))
  )
    fail(409, 'WRITING_REPLACED');
  if (r.verbs.includes('발표') && !result.fields.some(f => /발표/.test(f.label)))
    fail(409, 'PERFORMANCE_REMOVED');
  if (
    r.verbs.includes('실험') &&
    !result.fields.some(f => /실험|관찰|측정|기록/.test(f.label)) &&
    result.kind !== 'observation-log'
  )
    fail(409, 'PERFORMANCE_REMOVED');
  return result;
}

// --- Planning -------------------------------------------------------------

function itemReviewFor(config, itemId) {
  return config.itemReviews?.[itemId] ?? { noHelp: [], criteria: '' };
}
/**
 * Builds the change plan. Every operation records the specification's check order:
 * 1 privacy/consent/safety, 2 original and assessment protection, 3 level and
 * teacher permission, 4 support and criteria. A failing check holds only that
 * operation and keeps the original; the result step records the reason.
 */
export function buildAssistPlan({ base, config, support = {}, supportFacts = {} }) {
  if (config.mode !== 'adapt') return { operations: [], purpose: effectivePurpose(config) };
  const purpose = effectivePurpose(config);
  const definition = ASSIST_LEVELS[config.assistLevel];
  const kinds = [definition.primary, ...config.extraOperations];
  const operations = [];
  for (const kind of kinds) {
    const targets = ITEM_OPERATIONS.has(kind)
      ? base.items.filter(item => config.targetItemIds.includes(item.id))
      : [null];
    for (const item of targets) {
      const op = {
        id: 'op-' + kind + '-' + (item ? base.items.indexOf(item) + 1 : 'all'),
        kind,
        itemIds: item ? [item.id] : base.items.map(v => v.id),
        primary: kind === definition.primary,
        basis: [OPERATION_BASIS[kind]],
        origin: AI_OPERATIONS.includes(kind) ? 'pending-generation' : 'rule',
        checks: [],
        notes: [],
        status: 'ready',
        code: null,
        preview: null,
      };
      const hold = (step, code) => {
        op.checks.push({ step, result: 'hold', code });
        op.status = 'held';
        op.code = code;
      };
      const pass = (step, note) => {
        op.checks.push({ step, result: 'pass', code: null });
        if (note) op.notes.push(note);
      };
      // 1. privacy, consent and subject safety (request-level failures stop earlier)
      pass(
        1,
        item && TEXT_OPERATIONS.has(kind) && isSafetyText(item.prompt)
          ? 'SAFETY_SENTENCES_KEPT'
          : null,
      );
      // 2. original and assessment protection
      const review = item ? itemReviewFor(config, item.id) : null;
      let step2 = null;
      if (kind === 'ending') {
        const result = convertEndings(item.prompt, { tone: config.options.tone });
        if (!result.changed) step2 = result.code;
        else
          op.preview = {
            text: result.text,
            changes: result.changes,
            kept: result.kept,
            alternative: purpose === 'practice' ? result.alternative : null,
          };
      } else if (kind === 'visual') {
        if (review.noHelp.includes('table-making')) step2 = 'ASSESSED_TABLE_SKILL';
        else if (purpose === 'assessment' && review.noHelp.includes('data-interpretation'))
          step2 = 'ASSESSED_SKILL_DATA';
        else {
          let visuals = proposeVisuals(item, config.options.visualKind);
          if (review.noHelp.includes('ordering')) visuals = visuals.filter(v => v.kind !== 'flow');
          if (!visuals.length) step2 = 'NO_SOURCE_VISUAL';
          else op.preview = { visuals };
        }
      } else if (kind === 'worksheetTemplate') {
        step2 = templateCompatibility(config.options.template, item, base, review);
        if (!step2)
          op.preview = {
            template: buildTemplate(config.options.template, item, base, { purpose }),
          };
      } else if (kind === 'tone' && purpose === 'assessment' && config.options.empathyLine)
        op.notes.push('EMPATHY_OFF_FOR_ASSESSMENT');
      else if (kind === 'redesign' && purpose === 'assessment' && config.options.includePractice)
        op.notes.push('PRACTICE_OFF_FOR_ASSESSMENT');
      if (step2) {
        hold(2, step2);
      } else pass(2);
      if (op.status !== 'held') {
        // 3. level permission and the teacher's choice for this item
        if (item && TEXT_OPERATIONS.has(kind) && config.lockedTextItemIds.includes(item.id))
          hold(3, 'LOCKED_TEXT');
        else pass(3);
      }
      if (op.status !== 'held') {
        // 4. support requirement and criteria. Edit rules need no external search but
        // the teacher still confirms them. Teacher design criteria need explicit acceptance.
        if (
          OPERATION_BASIS[kind] === 'teacher-design' &&
          !config.designCriteriaAccepted.includes(kind)
        )
          hold(4, 'DESIGN_CRITERIA_REQUIRED');
        else {
          if (kind === 'tone') {
            if (config.options.splitSentences && !supportFacts.confirmedNeed)
              op.notes.push('SPLIT_NEEDS_CONFIRMED_NEED');
            if (config.options.empathyLine && purpose === 'practice') {
              if (!supportFacts.studentPreference)
                op.notes.push('EMPATHY_NEEDS_STUDENT_PREFERENCE');
              else if (!supportFacts.researchCriterion)
                op.notes.push('EMPATHY_NEEDS_RESEARCH_CRITERIA');
              else op.basis.push('research-teacher');
            }
          }
          pass(4);
        }
      }
      if (op.status === 'held') op.preview = null;
      operations.push(op);
    }
  }
  return { operations, purpose };
}

export function toneOptions(config, op, supportFacts, purpose) {
  return {
    tone: config.options.tone ?? 'polite',
    splitSentences: config.options.splitSentences === true && supportFacts.confirmedNeed === true,
    empathyLine:
      config.options.empathyLine === true &&
      purpose === 'practice' &&
      op.basis.includes('research-teacher'),
  };
}

// --- Generated output validation -----------------------------------------

/** Validates one level 2 rewrite. Returns a hold code or null. */
export function toneIssues(item, text, options, { forbidden = [] } = {}) {
  const issues = [
    ...requirementIssues(item.prompt, text),
    ...studentTextIssues(item.prompt, text, { forbidden }),
  ];
  const before = item.prompt.split(/[.?!]\s*/).filter(s => s.trim()).length;
  const after = String(text)
    .split(/[.?!]\s*/)
    .filter(s => s.trim()).length;
  const allowedSentences =
    before * (options.splitSentences ? 2 : 1) +
    (options.splitSentences ? 0 : 1) +
    (options.empathyLine ? 1 : 0);
  if (after > Math.max(allowedSentences, before + 1)) issues.push({ code: 'TOO_MANY_SENTENCES' });
  if (String(text).length > item.prompt.length * 2 + 120) issues.push({ code: 'TOO_LONG' });
  return issues;
}

const OUTLINE_KEYS = ['title', 'situation', 'activities', 'mapping', 'closing', 'practice'];
/**
 * Validates a level 6 outline. Every original item must appear exactly once,
 * with its original points, a task that keeps every requirement, and a position.
 */
export function validateOutline(outline, base, config, { forbidden = [] } = {}) {
  const issues = [];
  if (!object(outline) || Object.keys(outline).some(k => !OUTLINE_KEYS.includes(k)))
    return { complete: false, issues: [{ code: 'OUTLINE_INVALID' }] };
  const textOk = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
  if (
    !textOk(outline.title, 80) ||
    !textOk(outline.situation, 400) ||
    !textOk(outline.closing ?? '-', 300)
  )
    issues.push({ code: 'OUTLINE_INVALID' });
  for (const value of [outline.title, outline.situation, outline.closing ?? ''])
    for (const issue of studentTextIssues('', value, { forbidden })) issues.push(issue);
  const activities = Array.isArray(outline.activities) ? outline.activities : [];
  if (!activities.length || activities.length > 8) issues.push({ code: 'OUTLINE_INVALID' });
  const activityIds = new Set();
  for (const a of activities) {
    if (
      !object(a) ||
      Object.keys(a).some(k => !['id', 'title'].includes(k)) ||
      !/^a[1-8]$/.test(a.id) ||
      activityIds.has(a.id) ||
      !textOk(a.title, 60)
    )
      issues.push({ code: 'OUTLINE_INVALID' });
    else activityIds.add(a.id);
  }
  const mapping = Array.isArray(outline.mapping) ? outline.mapping : [];
  const seen = new Map();
  for (const row of mapping) {
    if (
      !object(row) ||
      Object.keys(row).some(
        k =>
          !['itemId', 'activity', 'position', 'task', 'output', 'points', 'optional'].includes(k),
      )
    ) {
      issues.push({ code: 'OUTLINE_INVALID' });
      continue;
    }
    if (!base.items.some(item => item.id === row.itemId)) {
      issues.push({ code: 'MAPPING_UNKNOWN_ITEM', itemId: String(row.itemId).slice(0, 40) });
      continue;
    }
    seen.set(row.itemId, (seen.get(row.itemId) ?? 0) + 1);
  }
  for (const item of base.items) {
    const count = seen.get(item.id) ?? 0;
    if (count === 0) issues.push({ code: 'MAPPING_MISSING', itemId: item.id });
    if (count > 1) issues.push({ code: 'MAPPING_DUPLICATE', itemId: item.id });
  }
  const positions = new Set();
  for (const row of mapping) {
    const item = base.items.find(v => v.id === row.itemId);
    if (!item) continue;
    if (row.optional === true) issues.push({ code: 'REQUIRED_TASK_OPTIONAL', itemId: item.id });
    if (row.points !== item.points)
      issues.push({
        code: 'MAPPING_POINTS_CHANGED',
        itemId: item.id,
        expected: item.points,
        found: row.points,
      });
    if (!activityIds.has(row.activity))
      issues.push({ code: 'MAPPING_ACTIVITY_UNKNOWN', itemId: item.id });
    if (
      !Number.isInteger(row.position) ||
      row.position < 1 ||
      row.position > base.items.length ||
      positions.has(row.position)
    )
      issues.push({ code: 'MAPPING_POSITION_INVALID', itemId: item.id });
    else positions.add(row.position);
    if (!textOk(row.output, 80)) issues.push({ code: 'MAPPING_OUTPUT_MISSING', itemId: item.id });
    const locked =
      config.lockedTextItemIds.includes(item.id) || !config.targetItemIds.includes(item.id);
    if (locked) {
      if (row.task !== item.prompt) issues.push({ code: 'LOCKED_TEXT_CHANGED', itemId: item.id });
    } else if (!textOk(row.task, 600))
      issues.push({ code: 'MAPPING_TASK_MISSING', itemId: item.id });
    else
      for (const issue of [
        ...requirementIssues(item.prompt, row.task),
        ...studentTextIssues(item.prompt, row.task, { forbidden }),
      ])
        issues.push({ ...issue, itemId: item.id });
  }
  // Order that is itself assessed, or a question that depends on the one before, stays.
  const order = [...mapping]
    .filter(r => base.items.some(i => i.id === r.itemId))
    .sort((a, b) => a.position - b.position)
    .map(r => r.itemId);
  if (!issues.length && order.join('|') !== base.items.map(i => i.id).join('|')) {
    for (const item of base.items)
      if (itemReviewFor(config, item.id).noHelp.includes('ordering'))
        issues.push({ code: 'ORDER_PROTECTED', itemId: item.id });
  }
  const practice = outline.practice ?? null;
  if (practice !== null) {
    if (
      !object(practice) ||
      Object.keys(practice).some(k => !['title', 'graded'].includes(k)) ||
      !textOk(practice.title, 60)
    )
      issues.push({ code: 'OUTLINE_INVALID' });
    else if (practice.graded !== false) issues.push({ code: 'PRACTICE_MUST_BE_UNGRADED' });
    else if (!config.options.includePractice || effectivePurpose(config) === 'assessment')
      issues.push({ code: 'PRACTICE_NOT_ALLOWED' });
  }
  return { complete: issues.length === 0, issues: issues.slice(0, 40) };
}

const BODY_KEYS = ['intro', 'activities', 'closing', 'practice'];
export function validateRedesignBody(body, outline, base, config, { forbidden = [] } = {}) {
  const issues = [];
  if (!object(body) || Object.keys(body).some(k => !BODY_KEYS.includes(k)))
    return [{ code: 'BODY_INVALID' }];
  const textOk = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
  if (!textOk(body.intro, 600)) issues.push({ code: 'BODY_INVALID' });
  if (body.closing !== null && body.closing !== undefined && !textOk(body.closing, 400))
    issues.push({ code: 'BODY_INVALID' });
  const sourceNumbers = new Set(
    base.items
      .flatMap(i => [
        i.prompt,
        ...(i.blocks ?? []).map(b => b.text ?? (b.rows ? b.rows.flat().join(' ') : '')),
      ])
      .join(' ')
      .match(/\d+(?:[.,]\d+)?/g) ?? [],
  );
  const numbersOk = value =>
    (String(value).match(/\d+(?:[.,]\d+)?/g) ?? []).every(n => sourceNumbers.has(n));
  for (const value of [body.intro, body.closing ?? '']) {
    for (const issue of studentTextIssues('', value, { forbidden })) issues.push(issue);
    if (!numbersOk(value)) issues.push({ code: 'NUMBER_ADDED' });
  }
  const activities = Array.isArray(body.activities) ? body.activities : [];
  if (activities.map(a => a?.id).join('|') !== outline.activities.map(a => a.id).join('|'))
    issues.push({ code: 'BODY_ACTIVITIES_CHANGED' });
  const placed = new Map();
  for (const activity of activities) {
    if (
      !object(activity) ||
      Object.keys(activity).some(k => !['id', 'title', 'text', 'steps'].includes(k)) ||
      !textOk(activity.title, 60) ||
      !textOk(activity.text, 600) ||
      !Array.isArray(activity.steps)
    ) {
      issues.push({ code: 'BODY_INVALID' });
      continue;
    }
    for (const issue of studentTextIssues('', activity.text, { forbidden })) issues.push(issue);
    if (!numbersOk(activity.text)) issues.push({ code: 'NUMBER_ADDED' });
    for (const step of activity.steps) {
      if (
        !object(step) ||
        Object.keys(step).some(k => !['itemId', 'text', 'useOriginal', 'optional'].includes(k))
      ) {
        issues.push({ code: 'BODY_INVALID' });
        continue;
      }
      const item = base.items.find(v => v.id === step.itemId);
      if (!item) {
        issues.push({ code: 'MAPPING_UNKNOWN_ITEM' });
        continue;
      }
      placed.set(item.id, [...(placed.get(item.id) ?? []), activity.id]);
      if (step.optional === true) issues.push({ code: 'REQUIRED_TASK_OPTIONAL', itemId: item.id });
      const mapped = outline.mapping.find(r => r.itemId === item.id);
      if (mapped && mapped.activity !== activity.id)
        issues.push({ code: 'BODY_MAPPING_CHANGED', itemId: item.id });
      const locked =
        config.lockedTextItemIds.includes(item.id) || !config.targetItemIds.includes(item.id);
      if (step.useOriginal === true) {
        if (step.text !== null && step.text !== undefined)
          issues.push({ code: 'BODY_INVALID', itemId: item.id });
        continue;
      }
      if (locked) {
        issues.push({ code: 'LOCKED_TEXT_CHANGED', itemId: item.id });
        continue;
      }
      if (!textOk(step.text, 600)) {
        issues.push({ code: 'BODY_INVALID', itemId: item.id });
        continue;
      }
      for (const issue of [
        ...requirementIssues(item.prompt, step.text),
        ...studentTextIssues(item.prompt, step.text, { forbidden }),
      ])
        issues.push({ ...issue, itemId: item.id });
    }
  }
  for (const item of base.items) {
    const count = placed.get(item.id)?.length ?? 0;
    if (count === 0) issues.push({ code: 'MAPPING_MISSING', itemId: item.id });
    if (count > 1) issues.push({ code: 'MAPPING_DUPLICATE', itemId: item.id });
  }
  if (body.practice !== null && body.practice !== undefined) {
    if (
      !object(body.practice) ||
      Object.keys(body.practice).some(k => !['title', 'text'].includes(k)) ||
      !textOk(body.practice.title, 60) ||
      !textOk(body.practice.text, 400)
    )
      issues.push({ code: 'BODY_INVALID' });
    else if (!outline.practice) issues.push({ code: 'PRACTICE_NOT_ALLOWED' });
    else {
      for (const issue of studentTextIssues('', body.practice.text, { forbidden }))
        issues.push(issue);
      if (!numbersOk(body.practice.text)) issues.push({ code: 'NUMBER_ADDED' });
    }
  }
  return issues.slice(0, 40);
}

/** Teacher direct edits pass the same requirement checks as generated text. */
export function editIssues(kind, original, edited, { forbidden = [] } = {}) {
  if (kind === 'ending')
    return [
      ...endingOnlyIssues(original, edited),
      ...studentTextIssues(original, edited, { forbidden }),
    ];
  return [
    ...requirementIssues(original, edited),
    ...studentTextIssues(original, edited, { forbidden }),
  ];
}

// --- Composition shared by teacher preview, student copy, PDF and PPTX ----

const PUBLIC_FIXED = [
  'topic',
  'learningObjectives',
  'achievementStandards',
  'coreContent',
  'requiredTasks',
  'points',
  'achievementLevel',
];
export function composeAssistContent(sheet, { proposed = false } = {}) {
  const base = sheet.base,
    work = sheet.assistWork;
  const fixed = Object.fromEntries(PUBLIC_FIXED.map(k => [k, base.fixed[k]]));
  const accepted = op => op.status === 'approved' || (proposed && op.status === 'pending');
  const ops = (work?.operations ?? []).filter(accepted);
  const itemOp = (kind, id) =>
    ops.find(op => op.kind === kind && op.itemIds.length === 1 && op.itemIds[0] === id);
  let items = base.items.map(item => {
    const textOp = itemOp('ending', item.id) ?? itemOp('tone', item.id);
    const visualOp = itemOp('visual', item.id);
    const templateOp = itemOp('worksheetTemplate', item.id);
    return {
      id: item.id,
      prompt: textOp ? textOp.result.text : item.prompt,
      points: item.points,
      answerLines: item.answerLines,
      blocks: structuredClone(item.blocks ?? []),
      visuals: visualOp ? structuredClone(visualOp.result.visuals) : [],
      template: templateOp ? structuredClone(templateOp.result.template) : null,
      activity: null,
    };
  });
  let intro = null,
    activities = [],
    closing = null,
    practice = null,
    layout = items.some(i => i.template) ? 'template' : 'worksheet';
  const redesign = ops.find(op => op.kind === 'redesign');
  if (redesign) {
    const { outline, body } = redesign.result;
    const order = new Map(outline.mapping.map(r => [r.itemId, r.position]));
    items = items
      .map(item => {
        const activity = body.activities.find(a => a.steps.some(s => s.itemId === item.id));
        const step = activity.steps.find(s => s.itemId === item.id);
        const part = redesign.result.parts?.[item.id];
        const text =
          part?.decision === 'keep' || step.useOriginal
            ? base.items.find(v => v.id === item.id).prompt
            : (part?.text ?? step.text);
        return { ...item, prompt: text, activity: activity.id };
      })
      .sort((a, b) => order.get(a.id) - order.get(b.id));
    intro = { title: outline.title, text: body.intro };
    activities = body.activities.map(a => ({ id: a.id, title: a.title, text: a.text }));
    closing = body.closing ?? null;
    practice = body.practice
      ? { title: body.practice.title, text: body.practice.text, graded: false }
      : null;
    layout = 'redesign';
  }
  const content = {
    schemaVersion: ASSIST_SCHEMA_VERSION,
    title: base.title,
    subject: base.subject,
    unit: base.unit,
    fixed,
    studentAssessment: base.studentAssessment,
    layout,
    intro,
    activities,
    items,
    closing,
    practice,
    slides: null,
  };
  if (ops.some(op => op.kind === 'slideLayout')) content.slides = buildSlideDeck(content, base);
  return content;
}

/** Cross-checks the composed copy: each original item exactly once, original points, answer space. */
export function composedIssues(content, base) {
  const issues = [];
  const ids = content.items.map(i => i.id);
  for (const item of base.items) {
    const count = ids.filter(v => v === item.id).length;
    if (count !== 1)
      issues.push({ code: count ? 'MAPPING_DUPLICATE' : 'MAPPING_MISSING', itemId: item.id });
  }
  for (const item of content.items) {
    const original = base.items.find(v => v.id === item.id);
    if (!original) {
      issues.push({ code: 'MAPPING_UNKNOWN_ITEM' });
      continue;
    }
    if (item.points !== original.points)
      issues.push({ code: 'MAPPING_POINTS_CHANGED', itemId: item.id });
    const space = item.template
      ? item.template.fields.filter(f => f.mode === 'write').reduce((t, f) => t + f.lines, 0)
      : item.answerLines;
    if (space < original.answerLines)
      issues.push({ code: 'ANSWER_SPACE_REDUCED', itemId: item.id });
    if (item.activity && !content.activities.some(a => a.id === item.activity))
      issues.push({ code: 'BODY_MAPPING_CHANGED', itemId: item.id });
  }
  const total = content.items.reduce((t, i) => t + i.points, 0),
    original = base.items.reduce((t, i) => t + i.points, 0);
  if (total !== original) issues.push({ code: 'TOTAL_POINTS_CHANGED' });
  if (content.slides) {
    const deck = content.slides.slides;
    const scored = deck.filter(s => s.kind === 'question' && s.points !== null);
    const scoredIds = scored.map(s => s.itemId);
    if (scoredIds.length !== base.items.length || new Set(scoredIds).size !== base.items.length)
      issues.push({ code: 'SLIDE_POINTS_MISMATCH' });
    for (const item of base.items)
      if (!deck.some(s => s.kind === 'question' && s.itemId === item.id && s.answer))
        issues.push({ code: 'SLIDE_ANSWER_MISSING', itemId: item.id });
  }
  return issues;
}

// --- Level 4 slide deck ---------------------------------------------------

export const SLIDE_STYLE = Object.freeze({
  widthEmu: 12192000,
  heightEmu: 6858000,
  titlePt: 36,
  bodyPt: 26,
  materialPt: 24,
  tablePt: 20,
});
const em = ch =>
  /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch)
    ? 1
    : ch === ' '
      ? 0.32
      : 0.58;
// PowerPoint and browsers wrap Korean on word (어절) boundaries, so the estimate
// does too; a word longer than a line breaks by character. A 3% margin covers
// small font metric differences.
function wrapCount(text, size, widthPt) {
  const limit = widthPt * 0.97;
  const measure = word => [...word].reduce((t, ch) => t + em(ch) * size, 0);
  const space = em(' ') * size;
  let lines = 0;
  for (const paragraph of String(text).split('\n')) {
    let width = 0,
      count = 1;
    for (const word of paragraph.split(' ').filter(Boolean)) {
      const w = measure(word);
      if (width && width + space + w <= limit) {
        width += space + w;
        continue;
      }
      if (width) count++;
      width = 0;
      if (w <= limit) {
        width = w;
        continue;
      }
      for (const ch of word) {
        if (width + em(ch) * size > limit) {
          count++;
          width = 0;
        }
        width += em(ch) * size;
      }
    }
    lines += count;
  }
  return lines;
}
function chunkText(text, size, widthPt, maxLines) {
  const sentences = String(text).match(/[^.?!]+[.?!]?\s*/g) ?? [String(text)];
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    const candidate = current + sentence;
    if (current && wrapCount(candidate.trim(), size, widthPt) > maxLines) {
      chunks.push(current.trim());
      current = sentence;
    } else current = candidate;
    while (wrapCount(current.trim(), size, widthPt) > maxLines) {
      // A single very long sentence is split on word boundaries.
      const words = current.trim().split(' ');
      let head = '';
      while (words.length && wrapCount((head + ' ' + words[0]).trim(), size, widthPt) <= maxLines)
        head = (head + ' ' + words.shift()).trim();
      if (!head) head = words.shift();
      chunks.push(head);
      current = words.join(' ');
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.length ? chunks : [''];
}
const PT = 72,
  BODY_TOP_IN = 1.45,
  BODY_BOTTOM_IN = 7.05,
  BODY_HEIGHT_PT = (BODY_BOTTOM_IN - BODY_TOP_IN) * PT,
  FULL_WIDTH_PT = 12.2 * PT,
  HALF_WIDTH_PT = 6.0 * PT;
/**
 * Shared box-and-arrow layout (inches, origin 0,0) for flow and structure
 * diagrams. The PPTX writer and the slide estimate use the same numbers so
 * box text never spills: box height follows the wrapped text.
 */
export function diagramLayout(diagram, widthIn = 5.93, sizePt = SLIDE_STYLE.tablePt) {
  const lineIn = (sizePt * 1.3) / 72,
    pad = 0.22,
    gap = 0.32;
  const boxHeight = (text, w) => wrapCount(text, sizePt, (w - 0.2) * 72) * lineIn + pad;
  const boxes = [],
    arrows = [];
  if (diagram.kind === 'flow') {
    const nodes = diagram.nodes;
    const columns = nodes.length > 5 ? 2 : 1;
    const perColumn = Math.ceil(nodes.length / columns);
    const w = columns === 1 ? Math.min(widthIn, 4.6) : (widthIn - 0.6) / 2;
    let height = 0;
    for (let c = 0; c < columns; c++) {
      let y = 0;
      const x = c * (w + 0.6);
      nodes.slice(c * perColumn, (c + 1) * perColumn).forEach((text, i, list) => {
        const h = boxHeight(text, w);
        boxes.push({ x, y, w, h, text });
        if (i < list.length - 1)
          arrows.push({ x1: x + w / 2, y1: y + h, x2: x + w / 2, y2: y + h + gap });
        y += h + gap;
      });
      height = Math.max(height, y - gap);
    }
    if (columns === 2) {
      const last = boxes[perColumn - 1],
        first = boxes[perColumn];
      arrows.push({
        x1: last.x + last.w,
        y1: last.y + last.h / 2,
        x2: first.x,
        y2: first.y + first.h / 2,
      });
    }
    return { boxes, arrows, height };
  }
  if (diagram.nodes.length <= 3) {
    const rootW = Math.min(widthIn, 3.2),
      rootH = boxHeight(diagram.root, rootW);
    boxes.push({ x: (widthIn - rootW) / 2, y: 0, w: rootW, h: rootH, text: diagram.root });
    const n = diagram.nodes.length;
    const childW = (widthIn - 0.2 * (n - 1)) / n;
    const y = rootH + 0.5;
    const h = Math.max(...diagram.nodes.map(text => boxHeight(text, childW)));
    diagram.nodes.forEach((text, i) => {
      const x = i * (childW + 0.2);
      boxes.push({ x, y, w: childW, h, text });
      arrows.push({ x1: widthIn / 2, y1: rootH, x2: x + childW / 2, y2: y });
    });
    return { boxes, arrows, height: y + h };
  }
  // Four or more parts: root on the left, parts stacked on the right (no crossing lines).
  const rootW = Math.min(1.9, widthIn * 0.34),
    childX = rootW + 0.6,
    childW = widthIn - childX;
  let y = 0;
  const children = diagram.nodes.map(text => {
    const h = boxHeight(text, childW);
    const box = { x: childX, y, w: childW, h, text };
    y += h + 0.18;
    return box;
  });
  const height = y - 0.18,
    rootH = boxHeight(diagram.root, rootW);
  const root = {
    x: 0,
    y: Math.max(0, (height - rootH) / 2),
    w: rootW,
    h: rootH,
    text: diagram.root,
  };
  boxes.push(root, ...children);
  for (const child of children)
    arrows.push({ x1: rootW, y1: root.y + rootH / 2, x2: childX, y2: child.y + child.h / 2 });
  return { boxes, arrows, height: Math.max(height, rootH) };
}
function materialFor(content, index) {
  for (let i = index; i >= 0; i--) {
    const item = content.items[i];
    const blocks = (item.blocks ?? []).filter(b => b.type !== 'image');
    const images = (item.blocks ?? [])
      .map((b, block) => ({ block, type: b.type, alt: b.alt }))
      .filter(b => b.type === 'image')
      .map(({ block, alt }) => ({ block, alt }));
    const table = item.visuals.find(v => v.kind === 'table' || v.kind === 'blank-table');
    const diagram = item.visuals.find(v => v.kind === 'flow' || v.kind === 'structure');
    if (blocks.length || images.length || table || diagram)
      return {
        label: i === index ? '자료' : '자료 다시 보기',
        fromItemId: item.id,
        paragraphs: blocks.filter(b => b.type !== 'table').map(b => b.text),
        images,
        table: table
          ? { headers: table.headers, rows: table.rows.map(r => r.map(c => c.text)) }
          : (() => {
              const t = blocks.find(b => b.type === 'table');
              return t ? { headers: t.headers, rows: t.rows } : null;
            })(),
        diagram: diagram
          ? diagram.kind === 'flow'
            ? { kind: 'flow', nodes: diagram.nodes.map(n => n.text) }
            : {
                kind: 'structure',
                root: diagram.root.text,
                nodes: diagram.children.map(n => n.text),
              }
          : null,
        alt: table?.alt ?? diagram?.alt ?? null,
      };
  }
  return null;
}
function materialChunks(material) {
  if (!material) return [null];
  const chunks = [];
  const textLines = material.paragraphs.reduce(
    (t, p) => t + wrapCount(p, SLIDE_STYLE.materialPt, HALF_WIDTH_PT),
    0,
  );
  const lineH = SLIDE_STYLE.materialPt * 1.3,
    rowH = SLIDE_STYLE.tablePt * 1.9;
  const capacityPt = BODY_HEIGHT_PT - 30;
  let used = textLines * lineH;
  const base = {
    label: material.label,
    fromItemId: material.fromItemId,
    paragraphs: material.paragraphs,
    images: material.images,
    table: null,
    diagram: material.diagram,
    alt: material.alt,
  };
  if (material.diagram) used += (diagramLayout(material.diagram).height + 0.15) * PT;
  used += material.images.length * 2.3 * PT;
  if (!material.table) return [base];
  const rows = material.table.rows;
  let first = true,
    index = 0;
  while (index < rows.length || first) {
    const available = Math.max(rowH * 2, capacityPt - (first ? used : 0));
    const fit = Math.max(1, Math.floor(available / rowH) - 1);
    chunks.push({
      ...(first
        ? base
        : {
            label: material.label + ' (계속)',
            fromItemId: material.fromItemId,
            paragraphs: [],
            images: [],
            diagram: null,
            alt: material.alt,
          }),
      table: { headers: material.table.headers, rows: rows.slice(index, index + fit) },
    });
    index += fit;
    first = false;
    if (!rows.length) break;
  }
  return chunks;
}
/** Splits long items across 16:9 slides instead of shrinking text. Points are shown once. */
export function buildSlideDeck(content) {
  const slides = [];
  const body = SLIDE_STYLE.bodyPt,
    lineH = body * 1.3;
  slides.push({
    kind: 'title',
    heading: content.intro?.title ?? content.title,
    lines: [
      content.subject + ' · ' + content.unit,
      '학습 목표: ' + content.fixed.learningObjectives,
    ],
  });
  if (content.intro)
    slides.push({ kind: 'intro', heading: content.intro.title, lines: [content.intro.text] });
  // The material of the first question is shown large first (자료 제시), then
  // again beside each question that uses it.
  const opening = materialFor(content, 0);
  if (opening)
    materialChunks(opening).forEach((chunk, i) =>
      slides.push({
        kind: 'material',
        heading: i ? '자료 (계속)' : '자료',
        material: { ...chunk, label: i ? '자료 (계속)' : '자료' },
      }),
    );
  content.items.forEach((item, index) => {
    const activity = item.activity ? content.activities.find(a => a.id === item.activity) : null;
    if (activity && content.items.findIndex(i => i.activity === activity.id) === index)
      slides.push({ kind: 'intro', heading: activity.title, lines: [activity.text] });
    const material = materialFor(content, index);
    const width = material ? HALF_WIDTH_PT : FULL_WIDTH_PT;
    const fields = item.template
      ? item.template.fields
          .filter(f => f.mode === 'write')
          .map(f => ({ label: f.label, lines: f.lines }))
      : [{ label: '답안 작성 공간', lines: item.answerLines }];
    const answerPt = Math.min(BODY_HEIGHT_PT * 0.55, fields.length * 1.15 * PT);
    const capacityLines = Math.max(3, Math.floor((BODY_HEIGHT_PT - 10) / lineH));
    const chunks = chunkText(item.prompt, body, width, capacityLines);
    const lastLines = wrapCount(chunks.at(-1), body, width);
    const answerFits = lastLines * lineH + answerPt <= BODY_HEIGHT_PT;
    const materials = materialChunks(material);
    const count = Math.max(chunks.length + (answerFits ? 0 : 1), materials.length);
    for (let i = 0; i < count; i++) {
      const isAnswerSlide = !answerFits && i === chunks.length;
      const answerHere = answerFits ? i === chunks.length - 1 : isAnswerSlide;
      slides.push({
        kind: 'question',
        itemId: item.id,
        heading: item.id + (i ? ' (계속)' : ''),
        points: i === 0 ? item.points : null,
        continued: i > 0,
        text: i < chunks.length ? chunks[i] : '',
        material: materials[i] ?? materials.at(-1) ?? null,
        answer: answerHere ? { fields } : null,
        template:
          i === 0 && item.template
            ? {
                kind: item.template.kind,
                recordTable: item.template.recordTable,
                selfCheck: item.template.selfCheck,
              }
            : null,
      });
    }
  });
  if (content.closing)
    slides.push({ kind: 'closing', heading: '마무리', lines: [content.closing] });
  if (content.practice)
    slides.push({
      kind: 'closing',
      heading: content.practice.title + ' (선택 · 배점 없음)',
      lines: [content.practice.text],
    });
  return { style: { ...SLIDE_STYLE }, slides };
}

export const slideTextLines = wrapCount;
export function requirementSummaryFor(item, config) {
  const teacher = config?.itemReviews?.[item.id]?.criteria;
  return teacher || requirementSummary(item.prompt);
}
export { BLANK_ALTERNATIVE, requirementSummary };
