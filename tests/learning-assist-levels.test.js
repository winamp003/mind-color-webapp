// Stage 9 "AI 도움 단계": the specification §9 table, run against the memory
// service with synthetic worksheets and the labelled mock generator only.
// No real model call, no network, no real student data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  convertEndings,
  endingOnlyIssues,
  requirementIssues,
  BLANK_ALTERNATIVE,
  SAFETY_ENDING_SWAPS,
} from '../server/learning-assist-rules.mjs';
import {
  validateAssistConfig,
  validateVisual,
  validateTemplate,
  validateOutline,
  proposeVisuals,
  buildTemplate,
} from '../server/learning-assist-levels.mjs';
import { createLearningWorksheetHandler } from '../server/learning-worksheet-core.mjs';
import { renderWorksheetPdf } from '../server/worksheet-pdf.mjs';
import {
  createAssistGenerationProvider,
  prepareAssistRequest,
} from '../server/learning-generation-live.mjs';
import { createLearningAiPolicy } from '../server/learning-ai-policy.mjs';
import { HOLD_TEXT, issueText } from '../src/learning-assist-text.js';
import { assistConfigFrom, assistFormFrom } from '../src/learning-worksheets.js';
import {
  ASSIST_CHECKS_ALL,
  CLASS_ID,
  OTHER_CLASS_ID,
  OTHER_STUDENT,
  OTHER_TEACHER,
  STUDENT,
  TEACHER,
  approveAll,
  assistConfig,
  assistSetup,
  blankBase,
  electricalBase,
  renewableBase,
  runLevel,
  solarBase,
} from './fixtures/assist-worksheets.mjs';

const code = expected => error => {
  assert.equal(error.code, expected);
  return true;
};
const opsOf = ctx => ctx.sheet.assistWork.operations;
// Levels 2 and 6 call OpenAI only when both switches are on (C36).
const ASSIST_ON = Object.freeze({
  LEARNING_GENERATION_ENABLED: 'true',
  LEARNING_ASSIST_AI_ENABLED: 'true',
  OPENAI_API_KEY: 'synthetic-test-key',
});
const op = (ctx, id) => opsOf(ctx).find(v => v.id === id);
async function pdfText(bytes) {
  const loading = getDocument({
    data: Uint8Array.from(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  });
  const document = await loading.promise;
  try {
    let text = '';
    for (let i = 1; i <= document.numPages; i++)
      text +=
        (await (await document.getPage(i)).getTextContent()).items
          .map(item => item.str || '')
          .join(' ') + '\n';
    return text;
  } finally {
    await loading.destroy();
  }
}

// --- 원본 그대로 and the legacy flow ---------------------------------------------

test('원본 그대로 stays outside the six levels, never calls generation and approves the original', async () => {
  const ctx = await assistSetup();
  await ctx.mutate('assist-config', {
    assist: {
      schemaVersion: 2,
      mode: 'original',
      purpose: 'assessment',
      purposeConfirmed: true,
      lockedTextItemIds: [],
    },
  });
  assert.equal(ctx.sheet.assistWork.stage, 'original');
  assert.deepEqual(opsOf(ctx), []);
  await assert.rejects(() => ctx.mutate('assist-generate'), code('ASSIST_PLAN_REQUIRED'));
  const approved = await ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL });
  // 원본 그대로 is the basic copy in the existing (legacy) shape and renderer.
  assert.equal(approved.publicVersion.schemaVersion, undefined);
  assert.ok(approved.publicVersion.items.every(i => !i.support || !Object.keys(i.support).length));
  assert.deepEqual(
    approved.publicVersion.items.map(i => i.prompt),
    solarBase(ctx.asset).items.map(i => i.prompt),
  );
  assert.equal(ctx.calls.length, 0, 'no model call for 원본 그대로');
  // A level number cannot ride along with 원본 그대로.
  await assert.rejects(
    () =>
      ctx.mutate('assist-config', {
        assist: { schemaVersion: 2, mode: 'original', assistLevel: 1 },
      }),
    code('INVALID_ASSIST_LEVEL'),
  );
});

test('a legacy sheet keeps its flow, is listed as 기존 방식 and never mixes with the level flow', async () => {
  const ctx = await assistSetup();
  const listed = await ctx.call({ action: 'list' });
  assert.equal(listed.worksheets[0].assist, 'legacy');
  assert.equal(ctx.result.assistView.state, 'legacy');
  // The legacy plan step still runs on a sheet with no level recorded.
  await ctx.mutate('plan', { changes: [] });
  assert.ok(ctx.sheet.plan);
  await ctx.mutate('assist-config', { assist: assistConfig(1) });
  assert.equal(ctx.sheet.plan, null, 'saving a level drops the legacy plan');
  for (const action of ['plan', 'generate', 'review'])
    await assert.rejects(
      () => ctx.mutate(action, action === 'plan' ? { changes: [] } : {}),
      code('ASSIST_FLOW_ACTIVE'),
    );
  const relisted = await ctx.call({ action: 'list' });
  assert.equal(relisted.worksheets[0].assist, 1);
});

// --- Level 1 ---------------------------------------------------------------------

test('level 1 converts only sentence endings with the listed rules and protects special sentences', () => {
  assert.equal(convertEndings('빈칸을 채우시오.').text, '빈칸을 채워 볼까요?');
  assert.equal(convertEndings('빈칸을 채우시오.').alternative, BLANK_ALTERNATIVE);
  assert.equal(convertEndings('빈칸을 채우시오.', { tone: 'friendly' }).text, '빈칸을 채워 볼까?');
  assert.equal(convertEndings('근거를 두 가지 쓰시오.').text, '근거를 두 가지 써 볼까요?');
  assert.equal(
    convertEndings('두 결과의 차이를 설명하시오.').text,
    '두 결과의 차이를 설명해 볼까요?',
  );
  const solar = convertEndings('두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.');
  assert.equal(solar.text, '두 날의 발전량 차이를 구하고 풀이 과정을 써 볼까요?');
  assert.ok(solar.text.startsWith('두 날의 발전량 차이를 구하고 풀이 과정을 '));
  for (const [sentence, expected] of [
    ['전원을 켠 상태에서 회로를 만지지 마시오.', 'NEGATIVE_COMMAND'],
    ['실험 전에 보안경을 착용하시오.', 'SAFETY_PROTECTED'],
    ['밑줄 친 부분의 높임 표현을 고르시오.', 'GRAMMAR_PROTECTED'],
    ['① 전압을 측정하시오.', 'CHOICE_PROTECTED'],
    ['다음 말을 그대로 옮겨 쓰시오: "전류를 측정하시오"', 'QUOTED_PROTECTED'],
  ]) {
    const result = convertEndings(sentence);
    assert.equal(result.text, sentence, sentence);
    assert.equal(result.changed, false);
    assert.equal(result.kept[0].code, expected, sentence);
  }
  // A mixed prompt keeps the safety sentence byte for byte.
  const mixed = convertEndings('전류를 측정하시오. 전원을 켠 상태에서 회로를 만지지 마시오.');
  assert.equal(mixed.text, '전류를 측정해 볼까요? 전원을 켠 상태에서 회로를 만지지 마시오.');
});

test('level 1 rejects changes to the sentence front, blanks, negation or "두 가지" with an actionable message', () => {
  const original = '두 의견을 비교하고 근거를 두 가지 쓰시오.';
  assert.deepEqual(endingOnlyIssues(original, '두 의견을 비교하고 근거를 두 가지 써 볼까요?'), []);
  assert.equal(
    endingOnlyIssues(original, '두 의견을 견주고 근거를 두 가지 써 볼까요?')[0].code,
    'SENTENCE_FRONT_CHANGED',
  );
  const count = requirementIssues(original, '두 의견을 비교하고 근거를 한 가지 써 볼까요?');
  assert.equal(count[0].code, 'COUNT_CHANGED');
  assert.equal(
    issueText({ code: 'COUNT_CHANGED', expected: '근거 두 가지', found: '근거 한 가지' }, 'Q2'),
    "2번 문항에서 '근거 두 가지'가 '근거 한 가지'로 바뀌었습니다. 두 가지로 고치거나 원문을 유지해 주세요.",
  );
  assert.ok(
    requirementIssues('(  )에 알맞은 말을 쓰시오.', '알맞은 말을 써 볼까요?').some(
      i => i.code === 'BLANK_CHANGED',
    ),
  );
  assert.ok(
    requirementIssues('옳지 않은 것을 고르시오.', '옳은 것을 골라 볼까요?').some(
      i => i.code === 'NEGATION_CHANGED',
    ),
  );
});

test('level 1 runs as a local rule with no model call; teacher edits pass the same checks', async () => {
  const ctx = await assistSetup();
  await ctx.mutate('assist-config', { assist: assistConfig(1) });
  for (const value of opsOf(ctx)) {
    assert.equal(value.kind, 'ending');
    assert.deepEqual(value.basis, ['edit-rule']);
    assert.equal(value.origin, 'rule');
  }
  await ctx.mutate('assist-generate');
  assert.equal(ctx.sheet.assistWork.mode, 'rule-only');
  assert.equal(ctx.calls.length, 0);
  assert.equal(
    op(ctx, 'op-ending-1').result.text,
    '두 날의 발전량 차이를 구하고 풀이 과정을 써 볼까요?',
  );
  await assert.rejects(
    () =>
      ctx.mutate('assist-review', {
        operationId: 'op-ending-2',
        decision: 'edit',
        text: '이틀간의 자료만으로 수요일 발전량을 정확히 예측할 수 있는지 판단하고 그 근거 두 가지를 써 볼까요?',
      }),
    error => {
      assert.equal(error.code, 'ASSIST_EDIT_INVALID');
      assert.deepEqual(
        error.detail.issues.map(i => i.code),
        ['SENTENCE_FRONT_CHANGED', 'COUNT_CHANGED'],
      );
      return true;
    },
  );
  await ctx.mutate('assist-review', {
    operationId: 'op-ending-2',
    decision: 'edit',
    text: '이틀간의 자료만으로 수요일 발전량을 정확히 예측할 수 있는지 판단하고 그 근거 한 가지를 써 볼래요?',
  });
  assert.equal(op(ctx, 'op-ending-2').origin, 'teacher-edited');
  await ctx.mutate('assist-review', { operationId: 'op-ending-1', decision: 'apply' });
  const approved = await ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL });
  // The same item never shows both the original and the rewrite.
  assert.equal(approved.publicVersion.items.length, 2);
  assert.ok(!JSON.stringify(approved.publicVersion).includes('쓰시오'));
});

test('the "빈칸을 채우시오." alternative is offered only on practice worksheets and only when picked', async () => {
  const practice = await assistSetup({ base: blankBase });
  await practice.mutate('assist-config', { assist: assistConfig(1, { items: ['Q1'] }) });
  await practice.mutate('assist-generate');
  const ending = op(practice, 'op-ending-1');
  assert.equal(ending.result.text, '빈칸을 채워 볼까요?');
  assert.equal(ending.result.alternative, BLANK_ALTERNATIVE);
  await practice.mutate('assist-review', { operationId: ending.id, decision: 'alternative' });
  const approved = await practice.mutate('approve', { checks: ASSIST_CHECKS_ALL });
  assert.equal(approved.publicVersion.items[0].prompt, BLANK_ALTERNATIVE);

  const assessment = await assistSetup({ base: blankBase });
  await assessment.mutate('assist-config', {
    assist: assistConfig(1, { items: ['Q1'], purpose: 'assessment' }),
  });
  await assessment.mutate('assist-generate');
  assert.equal(op(assessment, 'op-ending-1').result.alternative, null);
  await assert.rejects(
    () =>
      assessment.mutate('assist-review', { operationId: 'op-ending-1', decision: 'alternative' }),
    code('ASSIST_ALTERNATIVE_UNAVAILABLE'),
  );
});

// --- Level 2 ---------------------------------------------------------------------

test('level 2 keeps required actions and counts; the model input has no rubric, identity or preference text', async () => {
  const ctx = await assistSetup();
  await ctx.create(solarBase, {
    support: {
      teacherNeeds: 'TEACHER_NEEDS_PRIVATE_CANARY',
      preferences: ['오늘은 글이 길면 시작하기가 부담스러워요.'],
    },
  });
  await ctx.mutate('assist-config', { assist: assistConfig(2) });
  await ctx.mutate('assist-generate');
  assert.equal(ctx.calls.length, 1);
  const sent = JSON.stringify(ctx.calls[0]);
  for (const secret of [
    'TEACHER_ONLY_RUBRIC_CANARY',
    'TEACHER_NEEDS_PRIVATE_CANARY',
    '부담스러워요',
    STUDENT.uid,
    TEACHER.uid,
    CLASS_ID,
  ])
    assert.ok(!sent.includes(secret), secret);
  assert.equal(ctx.sheet.assistWork.mode, 'synthetic-mock');
  for (const value of opsOf(ctx)) {
    assert.equal(value.status, 'pending');
    assert.equal(value.origin, 'mock');
    assert.deepEqual(value.basis, ['teacher-design']);
  }
  const approved = await approveAll(ctx);
  const [q1, q2] = approved.publicVersion.items;
  assert.notEqual(q1.prompt, solarBase(ctx.asset).items[0].prompt);
  assert.deepEqual(requirementIssues(solarBase(ctx.asset).items[0].prompt, q1.prompt), []);
  assert.ok(q2.prompt.includes('근거 한 가지'));
});

test('level 2 holds private mentions, task exemptions, hints, count changes and safety weakening', async () => {
  const outputs = {
    'op-tone-1': '넌 불안하니까 두 날의 발전량 차이를 구하고 풀이 과정을 천천히 써 볼까요?',
    'op-tone-2':
      '이틀간의 자료만으로 수요일 발전량을 정확히 예측할 수 있는지 판단하고 그 근거 두 가지를 써 볼까요?',
  };
  const ctx = await assistSetup({
    override: input =>
      input.stage === 'tone'
        ? {
            operations: input.operations.map(o => ({
              id: o.id,
              text: outputs[o.id],
              reviewCode: 'NONE',
            })),
          }
        : null,
  });
  await ctx.mutate('assist-config', { assist: assistConfig(2) });
  await ctx.mutate('assist-generate');
  assert.equal(op(ctx, 'op-tone-1').status, 'held');
  assert.equal(op(ctx, 'op-tone-1').code, 'UNSAFE_OUTPUT');
  assert.equal(op(ctx, 'op-tone-1').result, null);
  assert.equal(op(ctx, 'op-tone-2').code, 'REQUIREMENT_CHANGED');
  assert.ok(op(ctx, 'op-tone-2').issues.some(i => i.code === 'COUNT_CHANGED'));
  // A held rewrite cannot be applied; the original stays.
  await assert.rejects(
    () => ctx.mutate('assist-review', { operationId: 'op-tone-1', decision: 'apply' }),
    code('TEACHER_REVIEW_REQUIRED'),
  );
  const approved = await approveAll(ctx);
  assert.deepEqual(
    approved.publicVersion.items.map(i => i.prompt),
    solarBase(ctx.asset).items.map(i => i.prompt),
  );

  for (const [text, expected] of [
    ['모르면 건너뛰어도 돼. 두 날의 발전량 차이를 구하고 풀이 과정을 써 볼까요?', 'UNSAFE_OUTPUT'],
    [
      '먼저 120에서 96을 빼면 돼요. 두 날의 발전량 차이를 구하고 풀이 과정을 써 볼까요?',
      'UNSAFE_OUTPUT',
    ],
  ]) {
    const one = await assistSetup({
      override: input =>
        input.stage === 'tone'
          ? { operations: input.operations.map(o => ({ id: o.id, text, reviewCode: 'NONE' })) }
          : null,
    });
    await one.mutate('assist-config', { assist: assistConfig(2, { items: ['Q1'] }) });
    await one.mutate('assist-generate');
    assert.equal(op(one, 'op-tone-1').code, expected, text);
  }

  const lab = await assistSetup({
    base: electricalBase,
    override: input =>
      input.stage === 'tone'
        ? {
            operations: input.operations.map(o => ({
              id: o.id,
              text: '표의 측정 자료를 보고 전압이 커질 때 전류가 어떻게 변하는지 설명해 볼까요? 측정값 두 개 이상을 근거로 쓰고, 저항값을 구하는 풀이 과정도 함께 써 주세요. 실험 결과가 예상과 다르다면 그 까닭을 한 가지 써 주세요. 그래프를 그릴 때는 가로축에 전압, 세로축에 전류를 두고 단위를 반드시 적어 주세요.',
              reviewCode: 'NONE',
            })),
          }
        : null,
  });
  await lab.mutate('assist-config', { assist: assistConfig(2, { items: ['Q1'] }) });
  await lab.mutate('assist-generate');
  assert.equal(op(lab, 'op-tone-1').code, 'REQUIREMENT_CHANGED');
  assert.ok(op(lab, 'op-tone-1').issues.some(i => i.code === 'SAFETY_CHANGED'));
});

test('level 2 without accepted teacher design criteria is held and sends nothing to a model', async () => {
  const ctx = await assistSetup();
  await ctx.mutate('assist-config', {
    assist: assistConfig(2, { designCriteriaAccepted: [] }),
  });
  assert.ok(opsOf(ctx).every(v => v.status === 'held' && v.code === 'DESIGN_CRITERIA_REQUIRED'));
  await ctx.mutate('assist-generate');
  assert.equal(ctx.calls.length, 0);
  assert.equal(ctx.sheet.assistWork.mode, 'rule-only');
});

test('an empathy line needs the student preference and an approved research criterion', async () => {
  const ctx = await assistSetup();
  await ctx.mutate('assist-config', {
    assist: assistConfig(2, { options: { tone: 'polite', empathyLine: true } }),
  });
  assert.ok(opsOf(ctx).every(v => v.notes.includes('EMPATHY_NEEDS_STUDENT_PREFERENCE')));
  assert.ok(opsOf(ctx).every(v => !v.basis.includes('research-teacher')));
  await ctx.mutate('assist-generate');
  assert.ok(ctx.calls[0].operations.every(o => o.options.empathyLine === false));
  // Assessment worksheets never get one.
  await ctx.mutate('assist-config', {
    assist: assistConfig(2, { purpose: 'assessment', options: { empathyLine: true } }),
  });
  assert.ok(opsOf(ctx).every(v => v.notes.includes('EMPATHY_OFF_FOR_ASSESSMENT')));
});

// --- Level 3 ---------------------------------------------------------------------

test('level 3 builds the solar table from source positions and rejects swapped or computed values', async () => {
  const base = solarBase({ id: 'a', sha256: 'b'.repeat(64) });
  const [table] = proposeVisuals(base.items[0], 'table');
  assert.deepEqual(table.headers, ['요일', '발전량(kWh)']);
  assert.deepEqual(
    table.rows.map(r => r.map(c => c.text)),
    [
      ['월요일', '120'],
      ['화요일', '96'],
    ],
  );
  assert.deepEqual(validateVisual(table, base, base.items[0]).rows, table.rows);
  const swapped = structuredClone(table);
  [swapped.rows[0][1], swapped.rows[1][1]] = [swapped.rows[1][1], swapped.rows[0][1]];
  assert.throws(
    () => validateVisual(swapped, base, base.items[0]),
    code('VISUAL_VALUE_UNVERIFIED'),
  );
  const forged = structuredClone(table);
  forged.rows[1][1] = { text: '120', ref: table.rows[0][1].ref };
  assert.throws(() => validateVisual(forged, base, base.items[0]), code('VISUAL_VALUE_UNVERIFIED'));
  const difference = structuredClone(table);
  difference.rows.push([
    { text: '차이', ref: null },
    { text: '24', ref: null },
  ]);
  assert.throws(() => validateVisual(difference, base, base.items[0]));
  const answerColumn = structuredClone(table);
  answerColumn.headers.push('차이');
  answerColumn.rows.forEach(r => r.push({ text: '24', ref: null }));
  assert.throws(() => validateVisual(answerColumn, base, base.items[0]));
  // Flow order follows the source.
  const lab = electricalBase({ id: 'a', sha256: 'b'.repeat(64) });
  const [flow] = proposeVisuals(lab.items[1], 'diagram');
  assert.deepEqual(
    flow.nodes.map(n => n.text),
    ['회로 구성', '전원 연결', '전압 측정', '전류 측정'],
  );
  const reordered = structuredClone(flow);
  reordered.nodes.reverse();
  assert.throws(() => validateVisual(reordered, lab, lab.items[1]), code('VISUAL_ORDER_CHANGED'));
  // Particles stay out of labels and different units are never merged into one header.
  const wind = renewableBase({ id: 'a', sha256: 'b'.repeat(64) });
  const [windTable] = proposeVisuals(wind.items[0], 'table');
  assert.deepEqual(windTable.headers, ['구분', '값']);
  assert.deepEqual(
    windTable.rows.map(r => r.map(c => c.text)),
    [
      ['풍속', '4 m/s'],
      ['거리', '30 m'],
    ],
  );
  assert.ok(validateVisual(windTable, wind, wind.items[0]));
});

test('level 3 shows the same table in the web copy and the PDF; a table-making item gets none', async () => {
  const ctx = await assistSetup();
  const approved = await runLevel(ctx, 3);
  assert.equal(op(ctx, 'op-visual-2').code, 'NO_SOURCE_VISUAL');
  const visual = approved.publicVersion.items[0].visuals[0];
  assert.equal(visual.kind, 'table');
  assert.match(visual.alt, /월요일 120/);
  const text = await pdfText((await renderWorksheetPdf(approved.publicVersion)).bytes);
  for (const word of ['요일', '발전량(kWh)', '월요일', '120', '화요일', '96'])
    assert.ok(text.includes(word), word);
  assert.ok(!/\b24\b/.test(text), 'no precomputed difference');

  const assessed = await assistSetup();
  await assessed.mutate('assist-config', {
    assist: assistConfig(3, {
      purpose: 'assessment',
      itemReviews: { Q1: { noHelp: ['table-making'], criteria: '' } },
    }),
  });
  assert.equal(op(assessed, 'op-visual-1').code, 'ASSESSED_TABLE_SKILL');
});

// --- Level 5 ---------------------------------------------------------------------

test('level 5 blocks writing replaced by checks, removed performances and optional required tasks', () => {
  const wind = renewableBase({ id: 'a', sha256: 'b'.repeat(64) });
  const [q1, q2] = wind.items;
  const good = buildTemplate('activity-card', q1, wind, { purpose: 'practice' });
  assert.ok(validateTemplate(good, q1));
  assert.throws(
    () =>
      validateTemplate(
        { ...good, fields: good.fields.map(f => ({ ...f, mode: 'check', lines: 0 })) },
        q1,
      ),
    code('WRITING_REPLACED'),
  );
  const talk = buildTemplate('activity-card', q2, wind, { purpose: 'practice' });
  assert.ok(talk.fields.some(f => f.label === '발표 준비 메모'));
  assert.throws(
    () =>
      validateTemplate(
        {
          ...talk,
          fields: talk.fields.map(f => (/발표/.test(f.label) ? { ...f, label: '나의 답' } : f)),
        },
        q2,
      ),
    code('PERFORMANCE_REMOVED'),
  );
  assert.throws(
    () => validateTemplate({ ...good, optional: true }, q1),
    code('REQUIRED_TASK_OPTIONAL'),
  );
});

test('level 5 activity cards and compare tables keep every item, its points and its writing space', async () => {
  const ctx = await assistSetup();
  const approved = await runLevel(ctx, 5);
  assert.equal(approved.publicVersion.layout, 'template');
  const [q1, q2] = approved.publicVersion.items;
  assert.deepEqual(
    q1.template.fields.map(f => f.label),
    ['풀이 과정', '차이'],
  );
  assert.deepEqual(
    q2.template.fields.map(f => f.label),
    ['판단', '근거 (한 가지)'],
  );
  for (const item of approved.publicVersion.items) {
    const original = solarBase(ctx.asset).items.find(v => v.id === item.id);
    assert.equal(item.points, original.points);
    assert.ok(item.template.fields.reduce((t, f) => t + f.lines, 0) >= original.answerLines);
  }
  const compare = await assistSetup();
  await runLevel(compare, 5, { options: { template: 'compare-table' } });
  assert.ok(opsOf(compare).every(v => v.status === 'approved'));
  // A case analysis needs a case text.
  const lab = await assistSetup({ base: electricalBase });
  await lab.mutate('assist-config', {
    assist: assistConfig(5, { items: ['Q1'], options: { template: 'case-analysis' } }),
  });
  assert.equal(op(lab, 'op-worksheetTemplate-1').code, 'TEMPLATE_NEEDS_CASE');
  // Without the teacher design criterion the template is held.
  await lab.mutate('assist-config', {
    assist: assistConfig(5, { items: ['Q1'], designCriteriaAccepted: [] }),
  });
  assert.equal(op(lab, 'op-worksheetTemplate-1').code, 'DESIGN_CRITERIA_REQUIRED');
});

// --- Level 6 ---------------------------------------------------------------------

const outlineWith = mutateMapping => input => {
  if (input.stage !== 'outline') return null;
  return {
    reviewCode: 'NONE',
    outline: {
      title: '학교 방송부에 보낼 발전량 소식',
      situation: '학교 방송부가 발전량 자료를 소개하려고 문의를 보냈어요.',
      activities: [
        { id: 'a1', title: '자료 정리하기' },
        { id: 'a2', title: '판단 정리하기' },
      ],
      mapping: mutateMapping([
        {
          itemId: 'Q1',
          activity: 'a1',
          position: 1,
          task: input.items[0].prompt,
          output: '풀이 과정과 차이',
          points: 4,
        },
        {
          itemId: 'Q2',
          activity: 'a2',
          position: 2,
          task: input.items[1].prompt,
          output: '판단과 근거 한 가지',
          points: 6,
        },
      ]),
      closing: '다시 읽고 확인해 보세요.',
      practice: null,
    },
  };
};

test('level 6 blocks a missing, duplicated or re-pointed item even when the total stays the same', async () => {
  for (const [name, change, expected] of [
    ['missing', rows => [rows[0]], 'MAPPING_MISSING'],
    ['duplicate', rows => [rows[0], rows[1], { ...rows[1], position: 2 }], 'MAPPING_DUPLICATE'],
    [
      'five and five',
      rows => [
        { ...rows[0], points: 5 },
        { ...rows[1], points: 5 },
      ],
      'MAPPING_POINTS_CHANGED',
    ],
    ['optional', rows => [rows[0], { ...rows[1], optional: true }], 'REQUIRED_TASK_OPTIONAL'],
  ]) {
    const ctx = await assistSetup({ override: outlineWith(change) });
    await ctx.mutate('assist-config', { assist: assistConfig(6) });
    await assert.rejects(
      () => ctx.mutate('assist-generate', { stage: 'body' }),
      code('ASSIST_OUTLINE_REQUIRED'),
    );
    await ctx.mutate('assist-generate', { stage: 'outline' });
    const outline = ctx.sheet.assistWork.outline;
    assert.equal(outline.complete, false, name);
    assert.ok(
      outline.issues.some(i => i.code === expected),
      name + ': ' + JSON.stringify(outline.issues),
    );
    await assert.rejects(
      () => ctx.mutate('assist-outline', { decision: 'confirm' }),
      code('MAPPING_INCOMPLETE'),
    );
    await assert.rejects(
      () => ctx.mutate('assist-generate', { stage: 'body' }),
      code('ASSIST_OUTLINE_REQUIRED'),
    );
    await assert.rejects(
      () => ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL }),
      code('TEACHER_REVIEW_REQUIRED'),
    );
  }
});

test('level 6 normal flow: outline confirmed first, every original item once with 4 and 6 points', async () => {
  const ctx = await assistSetup();
  await ctx.mutate('assist-config', { assist: assistConfig(6, { purpose: 'assessment' }) });
  await ctx.mutate('assist-generate', { stage: 'outline' });
  const mapping = ctx.result.assistView.mapping;
  assert.deepEqual(
    mapping.map(r => [r.itemId, r.points, r.position]),
    [
      ['Q1', 4, 1],
      ['Q2', 6, 2],
    ],
  );
  await ctx.mutate('assist-outline', { decision: 'confirm' });
  await ctx.mutate('assist-generate', { stage: 'body' });
  assert.equal(ctx.calls.length, 2, 'outline and body are two separate calls');
  assert.equal(ctx.calls[0].stage, 'outline');
  assert.equal(ctx.calls[1].stage, 'body');
  assert.equal(ctx.calls[1].outline.title, ctx.sheet.assistWork.outline.value.title);
  const approved = await approveAll(ctx);
  const copy = approved.publicVersion;
  assert.equal(copy.layout, 'redesign');
  assert.deepEqual(
    copy.items.map(i => [i.id, i.points]),
    [
      ['Q1', 4],
      ['Q2', 6],
    ],
  );
  assert.equal(copy.practice, null, 'no extra practice on assessment worksheets');
  assert.ok(copy.items.every(i => copy.activities.some(a => a.id === i.activity)));
});

test('level 6 body that makes a required task optional is held; the original is kept', async () => {
  const ctx = await assistSetup({
    override: input =>
      input.stage === 'body'
        ? {
            reviewCode: 'NONE',
            body: {
              intro: input.outline.situation,
              activities: input.outline.activities.map(a => ({
                id: a.id,
                title: a.title,
                text: '방송부의 문의를 읽어 보세요.',
                steps: input.outline.mapping
                  .filter(r => r.activity === a.id)
                  .map(r => ({
                    itemId: r.itemId,
                    text: r.task,
                    useOriginal: false,
                    optional: true,
                  })),
              })),
              closing: null,
              practice: null,
            },
          }
        : null,
  });
  await ctx.mutate('assist-config', { assist: assistConfig(6) });
  await ctx.mutate('assist-generate', { stage: 'outline' });
  await ctx.mutate('assist-outline', { decision: 'confirm' });
  await ctx.mutate('assist-generate', { stage: 'body' });
  const redesign = op(ctx, 'op-redesign-all');
  assert.equal(redesign.code, 'BODY_INVALID');
  assert.ok(redesign.issues.some(i => i.code === 'REQUIRED_TASK_OPTIONAL'));
  await assert.rejects(
    () => ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL }),
    code('TEACHER_REVIEW_REQUIRED'),
  );
  const approved = await approveAll(ctx);
  assert.equal(approved.publicVersion.layout, 'worksheet');
});

test('a level 6 outline that drops a safety sentence or a locked text is incomplete', () => {
  const lab = electricalBase({ id: 'a', sha256: 'b'.repeat(64) });
  const config = validateAssistConfig(
    assistConfig(6, { items: ['Q1', 'Q2', 'Q3'], lockedTextItemIds: ['Q3'] }),
    lab,
  );
  const rows = lab.items.map((item, i) => ({
    itemId: item.id,
    activity: 'a1',
    position: i + 1,
    task: item.prompt,
    output: '설명',
    points: item.points,
  }));
  const outline = {
    title: '실험 보고',
    situation: '과학 동아리의 실험 보고를 정리해요.',
    activities: [{ id: 'a1', title: '실험 정리' }],
    mapping: rows,
    closing: '확인해 보세요.',
    practice: null,
  };
  assert.equal(validateOutline(outline, lab, config).complete, true);
  const unsafe = structuredClone(outline);
  unsafe.mapping[0].task = unsafe.mapping[0].task.replace(
    ' 전원을 켠 상태에서 회로를 만지지 마시오.',
    '',
  );
  assert.ok(validateOutline(unsafe, lab, config).issues.some(i => i.code === 'SAFETY_CHANGED'));
  const locked = structuredClone(outline);
  locked.mapping[2].task = '장치의 역할을 설명해 볼까요?';
  assert.ok(
    validateOutline(locked, lab, config).issues.some(i => i.code === 'LOCKED_TEXT_CHANGED'),
  );
});

// --- Emotion, consent and evidence -------------------------------------------------

async function withEmotion(ctx, student, emotions, sourceId) {
  ctx.deps.data.set('classes/' + CLASS_ID + '/sharedRecords/' + sourceId, {
    authorUid: student.uid,
    teacherEpoch: 0,
    emotions,
  });
  await ctx.call({ action: 'consent', enabled: true, sourceId, preferences: [] }, student);
}

test('different emotions, no emotion and withdrawal never change level, points or plan', async () => {
  const ctx = await assistSetup();
  await withEmotion(ctx, STUDENT, ['SELF_SELECTED_CALM'], 'source-a');
  await withEmotion(ctx, OTHER_STUDENT, ['SELF_SELECTED_WORRIED'], 'source-b');
  const plans = [];
  for (const [who, sourceId] of [
    [STUDENT, 'source-a'],
    [OTHER_STUDENT, 'source-b'],
    [STUDENT, null],
  ]) {
    await ctx.create(solarBase, {
      studentId: who.uid,
      support: sourceId ? { useEmotion: true, emotionSourceId: sourceId } : {},
    });
    await ctx.mutate('assist-config', { assist: assistConfig(2) });
    plans.push(
      opsOf(ctx).map(v => [v.id, v.kind, v.status, v.basis.join(), JSON.stringify(v.notes)]),
    );
    await ctx.mutate('assist-generate');
    assert.ok(!JSON.stringify(ctx.calls.at(-1)).includes('SELF_SELECTED'));
  }
  assert.deepEqual(plans[0], plans[1]);
  assert.deepEqual(plans[0], plans[2]);

  // Withdrawal: the draft built with the emotion copy cannot be reused.
  await ctx.create(solarBase, {
    support: { useEmotion: true, emotionSourceId: 'source-a' },
  });
  await ctx.mutate('assist-config', { assist: assistConfig(2) });
  await ctx.mutate('assist-generate');
  await ctx.call({ action: 'consent', enabled: false }, STUDENT);
  for (const action of ['assist-generate', 'approve', 'publish', 'pptx'])
    await assert.rejects(
      () => ctx.mutate(action, action === 'approve' ? { checks: ASSIST_CHECKS_ALL } : {}),
      code('LEARNING_CONSENT_REQUIRED'),
    );
  const recovery = await ctx.call({ action: 'detail', worksheetId: ctx.sheet.id });
  assert.equal(recovery.consentRecoveryRequired, true);
  assert.equal(recovery.worksheet.assist, null);
  assert.equal(recovery.worksheet.assistWork, null);
});

test('a name or other forbidden personal value in the level 6 direction is refused', async () => {
  const ctx = await assistSetup({ forbidden: ['가상학생이름'] });
  await assert.rejects(
    () =>
      ctx.mutate('assist-config', {
        assist: assistConfig(6, {
          options: { direction: '가상학생이름 학생이 좋아하는 방송 상황으로' },
        }),
      }),
    code('LEARNING_PRIVATE_INPUT'),
  );
  await assert.rejects(
    () =>
      ctx.mutate('assist-config', {
        assist: assistConfig(6, { options: { direction: '연락처 010-1234-5678 로 보내기' } }),
      }),
    code('LEARNING_PRIVATE_INPUT'),
  );
});

// --- Forged requests and abnormal output ------------------------------------------

test('forged levels, operations, options, IDs and audiences are rejected by the server', async () => {
  const ctx = await assistSetup();
  const save = assist => ctx.mutate('assist-config', { assist });
  for (const level of [0, 7, 1.5, '3', null])
    await assert.rejects(
      () => save(assistConfig(level)),
      code('INVALID_ASSIST_LEVEL'),
      String(level),
    );
  await assert.rejects(
    () => save(assistConfig(2, { extraOperations: ['hint'] })),
    code('INVALID_ASSIST_OPERATION'),
  );
  await assert.rejects(
    () => save(assistConfig(4, { extraOperations: ['redesign'] })),
    code('INVALID_ASSIST_OPERATION'),
  );
  await assert.rejects(
    () => save(assistConfig(3, { extraOperations: ['ending', 'tone'] })),
    code('INVALID_ASSIST_OPERATION'),
  );
  await assert.rejects(
    () => save(assistConfig(1, { options: { addHints: true } })),
    code('INVALID_ASSIST_OPTION'),
  );
  await assert.rejects(
    () => save(assistConfig(1, { options: { visualKind: 'table' } })),
    code('INVALID_ASSIST_OPTION'),
  );
  await assert.rejects(
    () => save(assistConfig(1, { items: ['Q9'] })),
    code('INVALID_ASSIST_CONFIG'),
  );
  await assert.rejects(
    () => save(assistConfig(1, { items: ['Q1', 'Q1'] })),
    code('INVALID_ASSIST_CONFIG'),
  );
  await assert.rejects(() => save(assistConfig(1, { items: [] })), code('INVALID_ASSIST_CONFIG'));
  await assert.rejects(
    () => save({ ...assistConfig(1), unlockEverything: true }),
    code('INVALID_ASSIST_CONFIG'),
  );
  await assert.rejects(
    () => save({ ...assistConfig(1), schemaVersion: 1 }),
    code('INVALID_ASSIST_CONFIG'),
  );
  // audience is part of the schema; only individual worksheets run now.
  await assert.rejects(
    () => save(assistConfig(1, { audience: 'group' })),
    code('ASSIST_AUDIENCE_NOT_AVAILABLE'),
  );
  await assert.rejects(
    () => save(assistConfig(1, { audience: 'class' })),
    code('ASSIST_AUDIENCE_NOT_AVAILABLE'),
  );
  await assert.rejects(
    () => save(assistConfig(1, { audience: 'school' })),
    code('INVALID_ASSIST_CONFIG'),
  );
  await save(assistConfig(1));
  // A generate request cannot carry its own level or operations.
  await assert.rejects(
    () => ctx.mutate('assist-generate', { assistLevel: 6 }),
    code('INVALID_REQUEST'),
  );
  await assert.rejects(
    () => ctx.mutate('assist-generate', { excludedOperationIds: ['op-hint-1'] }),
    code('INVALID_REQUEST'),
  );
  await assert.rejects(
    () => ctx.mutate('assist-generate', { stage: 'outline' }),
    code('INVALID_REQUEST'),
  );
});

test('abnormal model output is refused and the earlier delivery stays untouched', async () => {
  let mode = 'normal';
  const ctx = await assistSetup({
    override: input => {
      if (input.stage !== 'tone' || mode === 'normal') return null;
      if (mode === 'unknown')
        return { operations: [{ id: 'op-hint-9', text: 'x', reviewCode: 'NONE' }] };
      if (mode === 'duplicate')
        return {
          operations: input.operations.flatMap(o => [
            { id: o.id, text: 'x', reviewCode: 'NONE' },
            { id: o.id, text: 'x', reviewCode: 'NONE' },
          ]),
        };
      return { operations: 'not-a-list' };
    },
  });
  await runLevel(ctx, 1);
  const published = await ctx.mutate('publish');
  const before = await ctx.call(
    { action: 'student-detail', deliveryId: published.deliveryId },
    STUDENT,
  );
  for (const next of ['unknown', 'duplicate', 'shape']) {
    mode = next;
    await ctx.mutate('assist-config', { assist: assistConfig(2) });
    const saved = structuredClone(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id));
    await assert.rejects(() => ctx.mutate('assist-generate'), code('GENERATED_CONTENT_INVALID'));
    const after = ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id);
    assert.deepEqual(after.assistWork, saved.assistWork, next);
    assert.notEqual(after.status, 'approved');
  }
  const still = await ctx.call(
    { action: 'student-detail', deliveryId: published.deliveryId },
    STUDENT,
  );
  assert.deepEqual(still.publicVersion, before.publicVersion);
});

// --- After approval, late responses and duplicates ---------------------------------

test('edits, level changes and regeneration after approval need a new approval; duplicates do not repeat', async () => {
  const ctx = await assistSetup();
  await runLevel(ctx, 1);
  assert.equal(ctx.sheet.status, 'approved');
  const approvedRevision = ctx.sheet.revision;
  await ctx.mutate('assist-review', { operationId: 'op-ending-1', decision: 'keep' });
  assert.notEqual(ctx.sheet.status, 'approved');
  assert.ok(ctx.sheet.revision > approvedRevision);
  await assert.rejects(() => ctx.mutate('publish'), code('APPROVAL_REQUIRED'));
  await assert.rejects(() => ctx.mutate('pdf', { basic: false }), code('APPROVAL_REQUIRED'));
  await ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL });
  const first = await ctx.mutate('publish');
  const second = await ctx.mutate('publish');
  assert.equal(second.duplicate, true);
  assert.equal(second.deliveryId, first.deliveryId);
  const deliveries = await ctx.call({ action: 'student-list' }, STUDENT);
  assert.equal(deliveries.deliveries.length, 1);
  // Changing the level clears approval; the old delivery stays as delivered.
  await ctx.mutate('assist-config', { assist: assistConfig(3) });
  assert.equal(ctx.sheet.approval, null);
  await assert.rejects(() => ctx.mutate('publish'), code('APPROVAL_REQUIRED'));
  const stale = { ...ctx.sheet, revision: approvedRevision };
  await assert.rejects(
    () =>
      ctx.call({
        action: 'assist-generate',
        worksheetId: stale.id,
        revision: stale.revision,
      }),
    code('WORKSHEET_CHANGED'),
  );
  // The same request ID with a different body is a conflict, not a replay.
  const requestId = randomUUID();
  await ctx.call({
    action: 'assist-generate',
    worksheetId: ctx.sheet.id,
    revision: ctx.sheet.revision,
    requestId,
  });
  await assert.rejects(
    () =>
      ctx.call({
        action: 'assist-generate',
        worksheetId: ctx.sheet.id,
        revision: ctx.sheet.revision,
        requestId,
        excludedOperationIds: ['op-visual-1'],
      }),
    code('REQUEST_CONFLICT'),
  );
});

test('a second generation while one is pending is refused and a late answer cannot overwrite a newer setting', async () => {
  let release;
  const gate = new Promise(resolve => {
    release = resolve;
  });
  let hold = true;
  const ctx = await assistSetup({
    override: async () => {
      if (hold) await gate;
      return null;
    },
  });
  await ctx.mutate('assist-config', { assist: assistConfig(2) });
  const pending = ctx.call({
    action: 'assist-generate',
    worksheetId: ctx.sheet.id,
    revision: ctx.sheet.revision,
  });
  await new Promise(resolve => setTimeout(resolve, 20));
  await assert.rejects(() => ctx.mutate('assist-generate'), code('LEARNING_REQUEST_UNCERTAIN'));
  // The teacher changes the setting while the answer is still on its way.
  await ctx.mutate('assist-config', { assist: assistConfig(1) });
  const newer = structuredClone(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id));
  hold = false;
  release();
  await assert.rejects(() => pending, code('WORKSHEET_CHANGED'));
  assert.deepEqual(ctx.deps.data.get('learningWorksheets/' + ctx.sheet.id), newer);
});

// --- Access --------------------------------------------------------------------------

test('another class teacher, another student and unauthenticated requests are denied', async () => {
  const ctx = await assistSetup();
  await runLevel(ctx, 4, { extraOperations: ['visual'], options: { visualKind: 'table' } });
  const published = await ctx.mutate('publish');
  for (const action of ['detail', 'assist-config', 'assist-generate', 'pptx', 'pdf', 'publish'])
    await assert.rejects(
      () =>
        ctx.service.execute(
          {
            action,
            classId: CLASS_ID,
            worksheetId: ctx.sheet.id,
            revision: ctx.sheet.revision,
            requestId: randomUUID(),
            ...(action === 'assist-config' ? { assist: assistConfig(1) } : {}),
          },
          OTHER_TEACHER,
        ),
      code('CLASS_ACCESS_REQUIRED'),
      action,
    );
  await assert.rejects(
    () =>
      ctx.service.execute(
        {
          action: 'pptx',
          classId: OTHER_CLASS_ID,
          worksheetId: ctx.sheet.id,
          requestId: randomUUID(),
        },
        OTHER_TEACHER,
      ),
    code('WORKSHEET_NOT_FOUND'),
  );
  await assert.rejects(
    () => ctx.call({ action: 'student-detail', deliveryId: published.deliveryId }, OTHER_STUDENT),
    code('DELIVERY_NOT_FOUND'),
  );
  await assert.rejects(
    () => ctx.call({ action: 'pptx', worksheetId: ctx.sheet.id }, STUDENT),
    code('TEACHER_REQUIRED'),
  );
  const handler = createLearningWorksheetHandler(ctx.deps);
  const response = await handler(
    new Request('http://localhost/api/learning-worksheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify({ action: 'pptx', classId: CLASS_ID, worksheetId: ctx.sheet.id }),
    }),
  );
  assert.equal(response.status, 401);
  const student = await ctx.call(
    { action: 'student-detail', deliveryId: published.deliveryId },
    STUDENT,
  );
  const shown = JSON.stringify(student.publicVersion);
  // Students never see the level, reasons, basis or teacher-only fields.
  for (const hidden of [
    'assistLevel',
    'basis',
    'teacher-design',
    'edit-rule',
    'TEACHER_ONLY_RUBRIC_CANARY',
    'assessmentCriteria',
    'reason',
  ])
    assert.ok(!shown.includes(hidden), hidden);
});

// --- Live provider path with a fake fetch (no network) ------------------------------

test('the structured live path sends anonymous aliases only and maps a strict answer back', async () => {
  const input = {
    version: 'assist-v2',
    stage: 'tone',
    purpose: 'practice',
    subject: '신재생에너지',
    unit: '태양광 발전',
    fixed: { topic: '태양광', assessmentCriteria: 'TEACHER_ONLY_RUBRIC_CANARY' },
    items: [
      {
        id: 'Q1',
        prompt: '두 날의 발전량 차이를 구하고 풀이 과정을 쓰시오.',
        points: 4,
        locked: false,
        target: true,
        requirements: '구하기 · 풀이 과정',
        blocks: [],
      },
    ],
    operations: [{ id: 'op-tone-1', kind: 'tone', itemId: 'Q1', options: { tone: 'polite' } }],
  };
  const prepared = prepareAssistRequest(input);
  const data = JSON.stringify(prepared.data);
  assert.ok(!data.includes('TEACHER_ONLY_RUBRIC_CANARY'));
  assert.ok(!data.includes('op-tone-1') && !data.includes('"Q1"'));
  assert.ok(!('preferences' in prepared.data));
  let sent;
  const answer = text => ({
    status: 'completed',
    model: 'gpt-6-luna',
    output: [
      {
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text }],
      },
    ],
    usage: { input_tokens: 900, output_tokens: 60 },
  });
  const provider = createAssistGenerationProvider({
    env: ASSIST_ON,
    fetchImpl: async (url, options) => {
      sent = { url, body: JSON.parse(options.body), headers: options.headers };
      return new Response(
        JSON.stringify(
          answer(
            JSON.stringify({
              operations: [
                {
                  id: 'o1',
                  text: '두 날의 발전량 차이를 구해 볼까요? 풀이 과정을 써 주세요.',
                  reviewCode: 'NONE',
                },
              ],
            }),
          ),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });
  const result = await provider.generateAssist(input);
  assert.equal(result.operations[0].id, 'op-tone-1');
  assert.equal(sent.url, 'https://api.openai.com/v1/responses');
  assert.equal(sent.body.model, 'gpt-6-luna');
  assert.equal(sent.body.store, false);
  assert.equal(sent.body.text.format.strict, true);
  // Guidance from the 2026-12-22 live check, with the 2026-12-23 user decision on safety endings:
  // only the final 마시오/하시오 may follow the tone, everything else in the sentence stays.
  assert.match(
    sent.body.instructions,
    /Only its final 마시오 may become 마세요 and its final 하시오 may become 하세요, in either tone/,
  );
  assert.match(sent.body.instructions, /keep 절대, every negation and every other word/);
  assert.match(sent.body.instructions, /never use another ending \(마, 말아요, 해 봐요\)/);
  assert.doesNotMatch(sent.body.instructions, /Never soften 마시오 into 마세요/);
  assert.match(
    sent.body.instructions,
    /only the numbers written in the question sentence of that same item/,
  );
  assert.deepEqual(
    requirementIssues('전선을 만지지 마시오.', '전선을 만지지 마세요.').map(i => i.code),
    [],
  );
  assert.deepEqual(
    requirementIssues('두 날의 발전량 차이를 구하시오.', '4.2와 3.1의 차이를 구해 볼까요?').map(
      i => i.code,
    ),
    ['NUMBER_ADDED'],
  );
  assert.ok(!JSON.stringify(sent.body).includes('synthetic-test-key'));
  // A malformed answer fails closed.
  const broken = createAssistGenerationProvider({
    env: ASSIST_ON,
    fetchImpl: async () =>
      new Response(
        JSON.stringify(answer('{"operations":[{"id":"o9","text":"x","reviewCode":"NONE"}]}')),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
  });
  await assert.rejects(() => broken.generateAssist(input), code('INVALID_AI_OUTPUT'));
  // Switched off: no request at all.
  let called = false;
  const off = createAssistGenerationProvider({
    env: { OPENAI_API_KEY: 'synthetic-test-key' },
    fetchImpl: async () => {
      called = true;
    },
  });
  await assert.rejects(() => off.generateAssist(input), code('NOT_CONFIGURED'));
  assert.equal(called, false);
  assert.equal(off.ready, false);
  assert.equal(provider.ready, true);
});

test('levels 2 and 6 have their own switch: the worksheet generation switch alone sends nothing', async () => {
  let called = 0;
  const fetchImpl = async () => {
    called++;
    throw new Error('must not be sent');
  };
  const { LEARNING_ASSIST_AI_ENABLED: _assist, ...generationOnly } = ASSIST_ON;
  const { LEARNING_GENERATION_ENABLED: _generation, ...assistOnly } = ASSIST_ON;
  for (const env of [
    generationOnly,
    assistOnly,
    { ...ASSIST_ON, LEARNING_ASSIST_AI_ENABLED: 'false' },
    { ...ASSIST_ON, LEARNING_ASSIST_AI_ENABLED: 'TRUE' },
    { ...ASSIST_ON, LEARNING_ASSIST_AI_ENABLED: '1' },
  ]) {
    const provider = createAssistGenerationProvider({ env, fetchImpl });
    assert.equal(provider.ready, false);
    await assert.rejects(() => provider.generateAssist({ stage: 'tone' }), code('NOT_CONFIGURED'));
  }
  assert.equal(called, 0);
  assert.equal(createAssistGenerationProvider({ env: ASSIST_ON, fetchImpl }).ready, true);
});

test('with the level 2·6 switch off the live server reserves no budget and holds the change', async () => {
  const aiPolicy = createLearningAiPolicy({
    CHAT_SESSION_SECRET: 'synthetic-learning-policy-secret-0123456789abcdef',
    LEARNING_DAILY_BUDGET_USD: '0.05',
  });
  const usagePath = 'learningAiUsage/' + aiPolicy.keyFor(TEACHER.uid);
  // Off: level 2 and the level 6 outline send nothing and spend nothing.
  const off = await assistSetup({ live: { assistReady: false, aiPolicy } });
  await off.mutate('assist-config', { assist: assistConfig(2) });
  await off.mutate('assist-generate');
  assert.equal(off.calls.length, 0);
  assert.ok(opsOf(off).length > 0);
  assert.ok(opsOf(off).every(v => v.status === 'held' && v.code === 'PROVIDER_REQUIRED'));
  assert.equal(await off.deps.read(usagePath), null, 'no budget reserved');
  await off.mutate('assist-config', { assist: assistConfig(6, { purpose: 'assessment' }) });
  await off.mutate('assist-generate', { stage: 'outline' });
  assert.equal(off.calls.length, 0);
  const redesign = opsOf(off).find(v => v.kind === 'redesign');
  assert.equal(redesign.status, 'held');
  assert.equal(redesign.code, 'PROVIDER_REQUIRED');
  assert.equal(await off.deps.read(usagePath), null, 'still no budget reserved');
  assert.deepEqual(HOLD_TEXT.PROVIDER_REQUIRED, [
    '실제 생성 연결이 꺼져 있어 만들지 않았어요. 모의 결과로 대체하지 않았어요.',
    '원문을 유지하거나 직접 수정해 주세요.',
  ]);
  // A live provider that does not say it is ready counts as off.
  const unknown = await assistSetup({ live: { assistReady: undefined, aiPolicy } });
  await unknown.mutate('assist-config', { assist: assistConfig(2) });
  await unknown.mutate('assist-generate');
  assert.equal(unknown.calls.length, 0);
  // On: the same request goes out once, after reserving budget.
  const on = await assistSetup({ live: { assistReady: true, aiPolicy } });
  await on.mutate('assist-config', { assist: assistConfig(2) });
  await on.mutate('assist-generate');
  assert.equal(on.calls.length, 1);
  assert.ok(opsOf(on).every(v => v.code !== 'PROVIDER_REQUIRED'));
  assert.equal((await on.deps.read(usagePath)).dayCount, 1);
});

// --- Browser-side helpers ------------------------------------------------------------

test('the teacher form sends only the chosen level options and the individual audience', () => {
  const sheet = {
    id: 'sheet-1',
    base: solarBase({ id: 'a', sha256: 'b'.repeat(64) }),
    assist: null,
  };
  const form = assistFormFrom(sheet);
  assert.equal(form.level, 'original');
  const original = assistConfigFrom(form, ['Q1', 'Q2']);
  assert.equal(original.mode, 'original');
  assert.equal(original.audience, 'individual');
  assert.equal(original.assistLevel, undefined);
  Object.assign(form, {
    level: 4,
    extras: ['visual', 'tone'],
    visualKind: 'table',
    tone: 'friendly',
    targets: ['Q1', 'Q2'],
    template: 'mission',
    lessonMinutes: '50',
  });
  const four = assistConfigFrom(form, ['Q1', 'Q2']);
  assert.equal(four.assistLevel, 4);
  assert.deepEqual(four.extraOperations.sort(), ['tone', 'visual']);
  assert.ok(!('template' in four.options));
  assert.ok(!('lessonMinutes' in four.options));
  assert.equal(four.options.visualKind, 'table');
  // The server accepts exactly what the form sends.
  assert.ok(validateAssistConfig(four, sheet.base));
});

test('a safety sentence may change only its final 마시오/하시오, by the listed swaps (2026-12-23)', () => {
  const codes = (original, candidate) => requirementIssues(original, candidate).map(i => i.code);
  const touch = '전선을 절대 만지지 마시오.';
  assert.deepEqual(SAFETY_ENDING_SWAPS, {
    마시오: ['마세요', '마십시오'],
    하시오: ['하세요', '하십시오'],
  });
  assert.ok(Object.isFrozen(SAFETY_ENDING_SWAPS) && Object.isFrozen(SAFETY_ENDING_SWAPS.마시오));
  // Allowed: the final ending only, every other character as written (a note in brackets stays).
  assert.deepEqual(codes(touch, '전선을 절대 만지지 마세요.'), []);
  assert.deepEqual(codes(touch, '전선을 절대 만지지 마십시오.'), []);
  assert.deepEqual(
    codes('실험 전에 전원을 끄고 확인하시오.', '실험 전에 전원을 끄고 확인하세요.'),
    [],
  );
  assert.deepEqual(codes('감전에 주의하시오. (교사 지도)', '감전에 주의하세요. (교사 지도)'), []);
  assert.deepEqual(
    codes('회로를 연결하시오. ' + touch, '회로를 연결해 볼까요? 전선을 절대 만지지 마세요.'),
    [],
  );
  // Still held: a dropped word, a dropped prohibition, an unlisted or casual ending, a change
  // before the final ending, or a sentence whose final ending is not on the list.
  assert.deepEqual(codes(touch, '전선을 만지지 마세요.'), ['SAFETY_CHANGED']);
  assert.deepEqual(codes(touch, '전선을 조심해서 만져요.'), ['NEGATION_CHANGED', 'SAFETY_CHANGED']);
  assert.deepEqual(codes(touch, '전선을 절대 만지지 말아요.'), [
    'NEGATION_CHANGED',
    'SAFETY_CHANGED',
  ]);
  assert.deepEqual(codes(touch, '전선을 절대 만지지 마.'), ['NEGATION_CHANGED', 'SAFETY_CHANGED']);
  assert.deepEqual(
    codes('실험 전에 전원을 끄고 확인하시오.', '실험 전에 전원을 끄고 확인해 봐요.'),
    ['SAFETY_CHANGED'],
  );
  assert.deepEqual(codes('만지지 마시오, 장갑을 끼시오.', '만지지 마세요, 장갑을 끼세요.'), [
    'SAFETY_CHANGED',
  ]);
  // 마세요 stands in for a 마시오 of the original only, never for another negation.
  assert.deepEqual(codes('옳지 않은 것을 고르시오.', '옳은 것을 고르고, 서두르지 마세요.'), [
    'NEGATION_CHANGED',
  ]);
  assert.deepEqual(
    codes('옳지 않은 것을 고르시오. ' + touch, '옳은 것을 골라요. 전선을 절대 만지지 마세요.'),
    ['NEGATION_CHANGED'],
  );
});
