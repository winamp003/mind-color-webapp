// Stage 9 live check of worksheet levels 2 and 6: fixed limits, per-call reservation, the
// request guard, offline answers and the code-only extraction of the server's checks.
// Nothing here calls a network, prints a prompt or keeps worksheet or model text.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  ASSIST_GENERATION_LIMITS,
  ASSIST_GENERATION_VERSION,
  createAssistGenerationProvider,
  prepareAssistRequest,
} from '../../server/learning-generation-live.mjs';
import { composeAssistContent, composedIssues } from '../../server/learning-assist-levels.mjs';
import { analyzeRequirements, requirementIssues } from '../../server/learning-assist-rules.mjs';
import { createAssistMockGenerator, mockToneText } from '../../server/learning-assist-mock.mjs';
import {
  WA_CANARIES,
  WA_CLASS_ID,
  WA_STUDENT,
  WA_TEACHER,
} from '../../tests/fixtures/worksheet-assist-live-scenarios.mjs';

export const WORKSHEET_ASSIST_LIMITS = Object.freeze({
  model: 'gpt-6-luna',
  worksheets: 2,
  toneCalls: 2,
  outlineCalls: 2,
  bodyCalls: 2,
  maxCalls: 6,
  maxUsd: 0.03,
  // Counted (free endpoint) input tokens above these caps refuse the call before it is sent.
  inputCap: Object.freeze({ tone: 6000, outline: 6000, body: 8000 }),
  // The server's own max_output_tokens per stage (ASSIST_GENERATION_LIMITS.outputTokens).
  outputCap: Object.freeze({ tone: 1500, outline: 2000, body: 3000 }),
  inputBytes: 60000,
  margin: 1.25,
  // Listed prices per 1M tokens (server/api-pricing.mjs, 2026-12-04). Every input token is
  // reserved at the highest listed input-side price (12-hour cache write), like stage 6.
  pricesAsOf: '2026-12-04',
  inputPerMillion: 0.1,
  cachedInputPerMillion: 0.01,
  maxInputPerMillion: 0.25,
  outputPerMillion: 0.5,
});
// The in-memory app quota the real core applies to the synthetic teacher: one generation
// reserves USD 0.016 and the daily default of USD 0.05 allows three, so the check uses its
// own USD 0.10 for this local process only (nothing is changed in any deployed setting).
export const APP_QUOTA = Object.freeze({
  dailyBudgetUsd: '0.10',
  reservedPerGenerationUsd: 0.016,
  minuteLimit: 2,
});
export const STAGES = Object.freeze(['tone', 'outline', 'body']);
const PICO = 1_000_000_000_000;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) =>
  record(value) &&
  Object.keys(value).length === expected.length &&
  expected.every(key => Object.hasOwn(value, key));
export function waFail(code) {
  throw Object.assign(new Error(code), { code });
}
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const canonical = value =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );

// --- Budget ----------------------------------------------------------------------------

function maximumPico(stage, inputTokens, outputTokens = WORKSHEET_ASSIST_LIMITS.outputCap[stage]) {
  if (!STAGES.includes(stage)) waFail('WA_UNKNOWN_STAGE');
  if (!integer(inputTokens)) waFail('WA_INVALID_TOKEN_COUNT');
  if (inputTokens > WORKSHEET_ASSIST_LIMITS.inputCap[stage]) waFail('WA_INPUT_LIMIT');
  if (!integer(outputTokens) || outputTokens > WORKSHEET_ASSIST_LIMITS.outputCap[stage])
    waFail('WA_OUTPUT_LIMIT');
  const usd =
    (inputTokens * WORKSHEET_ASSIST_LIMITS.maxInputPerMillion +
      outputTokens * WORKSHEET_ASSIST_LIMITS.outputPerMillion) /
    1_000_000;
  return Math.ceil(usd * PICO * WORKSHEET_ASSIST_LIMITS.margin);
}
export function worstAssistCallUsd(stage, inputTokens, outputTokens) {
  return maximumPico(stage, inputTokens, outputTokens) / PICO;
}
/** Every planned call at its input and output caps, at the reservation price and margin. */
export function worstAssistRunUsd() {
  return (
    STAGES.reduce(
      (total, stage) =>
        total +
        maximumPico(stage, WORKSHEET_ASSIST_LIMITS.inputCap[stage]) *
          WORKSHEET_ASSIST_LIMITS[stage + 'Calls'],
      0,
    ) / PICO
  );
}
/** The same caps at the listed input and output prices, without the margin. */
export function listedAssistRunUsd() {
  const value = STAGES.reduce(
    (total, stage) =>
      total +
      ((WORKSHEET_ASSIST_LIMITS.inputCap[stage] * WORKSHEET_ASSIST_LIMITS.inputPerMillion +
        WORKSHEET_ASSIST_LIMITS.outputCap[stage] * WORKSHEET_ASSIST_LIMITS.outputPerMillion) /
        1_000_000) *
        WORKSHEET_ASSIST_LIMITS[stage + 'Calls'],
    0,
  );
  return Number(value.toFixed(12));
}
/** Reported usage at the reservation prices, without the margin. */
export function actualAssistBoundUsd(inputTokens, outputTokens) {
  if (!integer(inputTokens) || !integer(outputTokens)) return null;
  return (
    Math.ceil(
      ((inputTokens * WORKSHEET_ASSIST_LIMITS.maxInputPerMillion +
        outputTokens * WORKSHEET_ASSIST_LIMITS.outputPerMillion) *
        PICO) /
        1_000_000,
    ) / PICO
  );
}
export function createAssistBudget() {
  const ceiling = Math.floor(WORKSHEET_ASSIST_LIMITS.maxUsd * PICO);
  const calls = { tone: 0, outline: 0, body: 0 };
  let reservedPico = 0;
  const total = () => calls.tone + calls.outline + calls.body;
  return Object.freeze({
    get state() {
      return {
        toneReserved: calls.tone,
        outlineReserved: calls.outline,
        bodyReserved: calls.body,
        attemptsReserved: total(),
        reservedTotalUsd: reservedPico / PICO,
      };
    },
    reserve(stage, inputTokens) {
      const amount = maximumPico(stage, inputTokens);
      if (calls[stage] >= WORKSHEET_ASSIST_LIMITS[stage + 'Calls']) waFail('WA_CALL_LIMIT');
      if (total() >= WORKSHEET_ASSIST_LIMITS.maxCalls) waFail('WA_CALL_LIMIT');
      if (reservedPico + amount > ceiling) waFail('WA_BUDGET_LIMIT');
      calls[stage]++;
      reservedPico += amount;
      return {
        stage,
        callNumber: total(),
        reservedUsd: amount / PICO,
        reservedTotalUsd: reservedPico / PICO,
      };
    },
  });
}

// --- Source hashes ---------------------------------------------------------------------

export function snapshotSources(root, paths) {
  return Object.fromEntries(paths.map(path => [path, sha256(readFileSync(resolve(root, path)))]));
}
export function changedSources(snapshot, root) {
  return Object.keys(snapshot).filter(path => {
    try {
      return sha256(readFileSync(resolve(root, path))) !== snapshot[path];
    } catch {
      return true;
    }
  });
}
export function assertSourcesUnchanged(snapshot, root) {
  if (changedSources(snapshot, root).length) waFail('WA_SOURCE_CHANGED_BETWEEN_CALLS');
}

// --- Request guard ---------------------------------------------------------------------

const PAYLOAD_KEYS = [
  'model',
  'reasoning',
  'instructions',
  'input',
  'store',
  'max_output_tokens',
  'text',
  'service_tier',
];
const PUBLIC_FIXED = [
  'topic',
  'learningObjectives',
  'achievementStandards',
  'coreContent',
  'requiredTasks',
  'points',
  'achievementLevel',
];
const STAGE_MARKERS = Object.freeze({
  tone: 'Level 2: rewrite only the tone',
  outline: 'Level 6 outline request',
  body: 'Level 6 body request',
});
// Values that never belong anywhere in an outgoing worksheet request.
const FORBIDDEN_ANYWHERE = [
  ...WA_CANARIES,
  WA_TEACHER.uid,
  WA_STUDENT.uid,
  WA_CLASS_ID,
  'learningWorksheets/',
];
// Keys and server identifiers that never belong in the worksheet data message (the fixed
// instructions themselves mention "preferences" as a rule, so these are checked on the data).
const FORBIDDEN_IN_DATA = [
  'assessmentCriteria',
  'teacherNeeds',
  'preferences',
  'learningLevel',
  'studentId',
  'ownerUid',
  'op-tone-',
  'op-redesign-',
  '"Q1"',
  '"Q2"',
];
const MEDIA_OR_URL = /https?:\/\/|(?:data|blob)\s*:/i;
// The fixed instructions of each stage, read once from the real provider adapter with a
// capturing fetch and a minimal invented input (nothing leaves this process). The server keeps
// the instruction builder private; this is how the guard pins the exact text without a copy.
const minimalItem = {
  id: 'x1',
  prompt: '자료를 읽고 설명하시오.',
  points: 1,
  target: true,
  blocks: [],
};
const MINIMAL_INPUT = Object.freeze({
  tone: { operations: [{ id: 'op-x', kind: 'tone', itemId: 'x1', options: {} }] },
  outline: {},
  body: {
    outline: {
      title: '제목',
      situation: '상황',
      activities: [{ id: 'a1', title: '활동' }],
      mapping: [
        { itemId: 'x1', activity: 'a1', position: 1, task: '과제', output: '결과', points: 1 },
      ],
      closing: '',
      practice: null,
    },
  },
});
async function captureInstructions(stage) {
  let instructions = null;
  await createAssistGenerationProvider({
    env: {
      LEARNING_GENERATION_ENABLED: 'true',
      LEARNING_ASSIST_AI_ENABLED: 'true',
      OPENAI_API_KEY: 'offline-placeholder-never-sent',
      OPENAI_MODEL: WORKSHEET_ASSIST_LIMITS.model,
    },
    fetchImpl: async (_url, request) => {
      instructions = JSON.parse(request.body).instructions;
      waFail('WA_CAPTURE_ONLY');
    },
  })
    .generateAssist({
      version: ASSIST_GENERATION_VERSION,
      stage,
      items: [minimalItem],
      ...structuredClone(MINIMAL_INPUT[stage]),
    })
    .catch(() => {});
  if (typeof instructions !== 'string') waFail('WA_INSTRUCTIONS_UNAVAILABLE');
  return instructions;
}
export const SERVER_INSTRUCTIONS = Object.freeze(
  Object.fromEntries(
    await Promise.all(STAGES.map(async stage => [stage, await captureInstructions(stage)])),
  ),
);

function allowedPayload(stage, body, expected) {
  if (!STAGES.includes(stage) || !keys(body, PAYLOAD_KEYS)) return false;
  if (
    body.model !== WORKSHEET_ASSIST_LIMITS.model ||
    body.service_tier !== 'default' ||
    body.store !== false ||
    !isDeepStrictEqual(body.reasoning, { effort: 'none' }) ||
    body.max_output_tokens !== WORKSHEET_ASSIST_LIMITS.outputCap[stage] ||
    body.max_output_tokens !== ASSIST_GENERATION_LIMITS.outputTokens[stage]
  )
    return false;
  if (
    typeof body.instructions !== 'string' ||
    body.instructions !== SERVER_INSTRUCTIONS[stage] ||
    body.instructions.length > 6000 ||
    !body.instructions.startsWith('You draft parts of a Korean high-school worksheet') ||
    !body.instructions.includes(STAGE_MARKERS[stage]) ||
    STAGES.some(other => other !== stage && body.instructions.includes(STAGE_MARKERS[other]))
  )
    return false;
  const serialized = JSON.stringify(body);
  if (Buffer.byteLength(serialized, 'utf8') > WORKSHEET_ASSIST_LIMITS.inputBytes) return false;
  if (MEDIA_OR_URL.test(serialized)) return false;
  if (!Array.isArray(body.input) || body.input.length !== 1) return false;
  const [message] = body.input;
  if (!keys(message, ['role', 'content']) || message.role !== 'user') return false;
  if (!Array.isArray(message.content) || message.content.length !== 1) return false;
  const [part] = message.content;
  if (!keys(part, ['type', 'text']) || part.type !== 'input_text' || typeof part.text !== 'string')
    return false;
  const anywhere = [...FORBIDDEN_ANYWHERE, ...(expected.sheetId ? [expected.sheetId] : [])];
  if (anywhere.some(fragment => serialized.includes(fragment) || part.text.includes(fragment)))
    return false;
  if (FORBIDDEN_IN_DATA.some(fragment => part.text.includes(fragment))) return false;
  const data = JSON.parse(part.text);
  // Exactly what the server's own request builder makes from the server's own input.
  const prepared = prepareAssistRequest(structuredClone(expected.aiInput));
  if (!isDeepStrictEqual(data, prepared.data)) return false;
  if (
    !isDeepStrictEqual(body.text, {
      format: {
        type: 'json_schema',
        name: 'mind_color_assist_' + stage,
        strict: true,
        schema: prepared.schema,
      },
    })
  )
    return false;
  // And independently, exactly the fixed synthetic worksheet and configuration.
  const { base, config } = expected;
  if (data.version !== ASSIST_GENERATION_VERSION || data.stage !== stage) return false;
  if (data.purpose !== 'practice' || data.subject !== base.subject || data.unit !== base.unit)
    return false;
  if (!isDeepStrictEqual(data.fixed, Object.fromEntries(PUBLIC_FIXED.map(k => [k, base.fixed[k]]))))
    return false;
  if (!Array.isArray(data.items) || data.items.length !== base.items.length) return false;
  const itemsMatch = base.items.every((item, index) => {
    const sent = data.items[index];
    return (
      sent.id === 'q' + (index + 1) &&
      sent.prompt === item.prompt &&
      sent.points === item.points &&
      sent.locked === config.lockedTextItemIds.includes(item.id) &&
      sent.target === config.targetItemIds.includes(item.id) &&
      isDeepStrictEqual(
        sent.blocks,
        (item.blocks ?? []).filter(block => block.type !== 'image'),
      )
    );
  });
  if (!itemsMatch) return false;
  if (stage === 'tone') {
    const targets = base.items.filter(
      item => config.targetItemIds.includes(item.id) && !config.lockedTextItemIds.includes(item.id),
    );
    if (
      'options' in data ||
      'outline' in data ||
      !Array.isArray(data.operations) ||
      data.operations.length !== targets.length ||
      data.operations.some(
        (op, index) =>
          op.id !== 'o' + (index + 1) ||
          op.item !== 'q' + (base.items.indexOf(targets[index]) + 1) ||
          op.tone !== (config.options.tone ?? 'polite') ||
          op.splitSentences !== (config.options.splitSentences === true) ||
          op.empathyLine !== false,
      )
    )
      return false;
    return true;
  }
  if (
    'operations' in data ||
    !isDeepStrictEqual(data.options, {
      lessonMinutes: config.options.lessonMinutes ?? 45,
      direction: '',
      includePractice: false,
    })
  )
    return false;
  if (stage === 'outline') return !('outline' in data);
  return (
    record(data.outline) &&
    Array.isArray(data.outline.mapping) &&
    data.outline.mapping.length === base.items.length &&
    data.outline.practice === null
  );
}
/** Refuses anything but the exact request for this stage. Errors never quote the request. */
export function assertAssistPayload(stage, body, expected) {
  try {
    if (allowedPayload(stage, body, expected)) return true;
  } catch {}
  waFail('WA_INVALID_PAYLOAD');
}

// --- Offline answers (preflight, rule rehearsal and tests only) --------------------------

const mock = createAssistMockGenerator();
/** A deterministic answer in the model's aliased schema, made by the labelled server mock. */
export async function offlineAnswer(stage, data) {
  if (stage === 'tone')
    return {
      operations: data.operations.map(op => ({
        id: op.id,
        text: mockToneText(data.items.find(item => item.id === op.item).prompt, {
          tone: op.tone,
          empathyLine: op.empathyLine,
        }),
        reviewCode: 'NONE',
      })),
    };
  if (stage === 'outline') {
    const { outline } = await mock.generateAssist({
      stage: 'outline',
      unit: data.unit,
      purpose: data.purpose,
      options: data.options,
      items: data.items,
    });
    return {
      reviewCode: 'NONE',
      outline: {
        ...outline,
        mapping: outline.mapping.map(row => ({
          item: row.itemId,
          activity: row.activity,
          position: row.position,
          task: row.task,
          output: row.output,
          points: row.points,
        })),
      },
    };
  }
  const { body } = await mock.generateAssist({
    stage: 'body',
    items: data.items,
    outline: {
      ...data.outline,
      mapping: data.outline.mapping.map(row => ({ ...row, itemId: row.item })),
    },
  });
  return {
    reviewCode: 'NONE',
    body: {
      ...body,
      activities: body.activities.map(activity => ({
        ...activity,
        steps: activity.steps.map(step => ({
          item: step.itemId,
          text: step.text,
          useOriginal: step.useOriginal,
        })),
      })),
    },
  };
}
export function offlineEnvelope(answer, { inputTokens = 0, outputTokens = 0 } = {}) {
  return {
    status: 'completed',
    model: WORKSHEET_ASSIST_LIMITS.model,
    service_tier: 'default',
    output: [
      {
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: JSON.stringify(answer) }],
      },
    ],
    usage: {
      input_tokens: inputTokens,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: outputTokens,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: inputTokens + outputTokens,
    },
  };
}
/** The aliased data of a captured request (offline use only; never stored). */
export function requestData(body) {
  return JSON.parse(body.input[0].content[0].text);
}

// --- What is recorded: codes, counts and booleans only ---------------------------------

const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ITEM = /^Q[0-9]{1,2}$/;
export const safeCode = value => (typeof value === 'string' && CODE.test(value) ? value : null);
const issueCodes = issues =>
  (Array.isArray(issues) ? issues : []).map(issue => ({
    code: safeCode(issue?.code) ?? 'UNRECOGNISED_CODE',
    itemId: typeof issue?.itemId === 'string' && ITEM.test(issue.itemId) ? issue.itemId : null,
  }));
const operationResult = op => ({
  itemIds: op.itemIds.filter(id => ITEM.test(id)),
  status: safeCode(op.status?.toUpperCase().replace(/-/g, '_')) ?? 'UNRECOGNISED_STATUS',
  holdCode: op.status === 'held' ? safeCode(op.code) : null,
  modelReviewCode: safeCode(op.modelCode ?? null),
  origin: ['ai', 'mock', 'rule'].includes(op.origin) ? op.origin : null,
  issueCodes: issueCodes(op.issues),
});
/** The server's verdict on one generation, read from the stored worksheet. */
export function serverChecks(stage, sheet) {
  const work = sheet.assistWork;
  const result = {
    workMode: ['openai', 'synthetic-mock', 'rule-only'].includes(work.mode) ? work.mode : null,
    consistencyCodes: issueCodes(work.consistency),
  };
  if (stage === 'tone') {
    const ops = work.operations.filter(op => op.kind === 'tone');
    return {
      ...result,
      operations: ops.map(operationResult),
      accepted: ops.filter(op => op.status === 'pending').length,
      held: ops.filter(op => op.status === 'held').length,
    };
  }
  const op = work.operations.find(item => item.kind === 'redesign');
  if (stage === 'outline')
    return {
      ...result,
      operation: operationResult(op),
      outlineStatus: safeCode(work.outlineStatus?.toUpperCase() ?? null),
      outlineComplete: work.outline ? work.outline.complete === true : null,
      outlineIssueCodes: issueCodes(work.outline?.issues),
      mappingRows: Array.isArray(work.outline?.value?.mapping)
        ? work.outline.value.mapping.length
        : null,
      activities: Array.isArray(work.outline?.value?.activities)
        ? work.outline.value.activities.length
        : null,
      practiceIncluded: work.outline ? Boolean(work.outline.value?.practice) : null,
    };
  return { ...result, operation: operationResult(op), accepted: op.status === 'pending' };
}
/**
 * Fixed-field preservation of what a teacher would see as the proposal (pending results
 * applied, holds keeping the original), using the server's own composition and checks.
 */
export function preservationChecks(sheet, base) {
  const content = composeAssistContent(sheet, { proposed: true });
  const stored = sheet.base;
  const composed = composedIssues(content, stored);
  const byId = new Map(content.items.map(item => [item.id, item]));
  const requirement = base.items.flatMap(item =>
    byId.has(item.id)
      ? requirementIssues(item.prompt, byId.get(item.id).prompt).map(issue => ({
          code: safeCode(issue.code) ?? 'UNRECOGNISED_CODE',
          itemId: item.id,
        }))
      : [],
  );
  const ids = content.items.map(item => item.id);
  return {
    scope: 'proposal-with-pending-results',
    proposedOperations: sheet.assistWork.operations.filter(op => op.status === 'pending').length,
    storedOriginalUnchanged:
      isDeepStrictEqual(stored.fixed, base.fixed) &&
      stored.items.length === base.items.length &&
      base.items.every((item, index) =>
        ['id', 'prompt', 'points', 'answerLines', 'blocks'].every(key =>
          isDeepStrictEqual(stored.items[index][key], item[key]),
        ),
      ),
    fixedFieldsUnchanged: PUBLIC_FIXED.every(key => content.fixed[key] === base.fixed[key]),
    goalsAndStandardsUnchanged:
      content.fixed.learningObjectives === base.fixed.learningObjectives &&
      content.fixed.achievementStandards === base.fixed.achievementStandards,
    itemsExactlyOnce:
      ids.length === base.items.length &&
      base.items.every(item => ids.filter(id => id === item.id).length === 1),
    pointsUnchanged: base.items.every(item => byId.get(item.id)?.points === item.points),
    totalPointsUnchanged:
      content.items.reduce((total, item) => total + item.points, 0) ===
      base.items.reduce((total, item) => total + item.points, 0),
    answerSpaceKept: !composed.some(issue => issue.code === 'ANSWER_SPACE_REDUCED'),
    safetySentencesKept: base.items.every(item =>
      analyzeRequirements(item.prompt).safety.every(sentence =>
        String(byId.get(item.id)?.prompt ?? '').includes(sentence),
      ),
    ),
    requirementIssueCodes: requirement,
    composedIssueCodes: issueCodes(composed),
  };
}
/** Structure of a provider answer, for a server rejection: booleans and counts only. */
export function responseStructure(json, stage) {
  if (!record(json)) return { available: false };
  const messages = Array.isArray(json.output)
    ? json.output.filter(item => item?.type === 'message')
    : [];
  let parsed = null;
  try {
    parsed = JSON.parse(messages[0]?.content?.[0]?.text);
  } catch {}
  const expectedKeys = stage === 'tone' ? ['operations'] : ['reviewCode', stage];
  return {
    available: true,
    completed: json.status === 'completed',
    messageItems: messages.length,
    otherItems: Array.isArray(json.output) ? json.output.length - messages.length : null,
    parsesAsJson: parsed !== null,
    topLevelKeysMatch: keys(parsed, expectedKeys),
  };
}
