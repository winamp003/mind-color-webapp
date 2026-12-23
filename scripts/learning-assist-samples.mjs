// Stage 9 "AI 도움 단계" sample files. Synthetic worksheets only, the labelled
// mock generator for levels 2 and 6, no network, no Firebase, no OpenAI call.
//   node scripts/learning-assist-samples.mjs
// Writes to test-results/stage9-samples/ (git-ignored). The HTML files link the
// app's own CSS by relative path so they can be opened from the file system.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderWorksheetPdf } from '../server/worksheet-pdf.mjs';
import { renderWorksheetPptx } from '../server/worksheet-pptx.mjs';
import { createLearningWorksheetController, assistFormFrom } from '../src/learning-worksheets.js';
import { renderLearningWorksheets } from '../src/views/learning-worksheets.js';
import {
  ASSIST_CHECKS_ALL,
  CLASS_ID,
  STUDENT,
  assistConfig,
  assistSetup,
  electricalBase,
  renewableBase,
  solarBase,
} from '../tests/fixtures/assist-worksheets.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-results', 'stage9-samples');
const esc = value => String(value).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);

function page(title, body) {
  return (
    '<!DOCTYPE html>\n<html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${esc(title)}</title>` +
    '<link rel="stylesheet" href="../../src/style.css">' +
    '<link rel="stylesheet" href="../../src/ui-preview.css">' +
    '<link rel="stylesheet" href="../../src/theme.css"></head><body>' +
    '<div class="ui-preview"><div class="app-layout ui-layout"><div class="workspace">' +
    '<main id="main-content" tabindex="-1">' +
    '<p class="access-note">로컬 예시 파일 · 가상 학습지 · 규칙 적용 또는 모의 생성 결과 · 실제 AI 호출 없음</p>' +
    body +
    '</main></div></div></div></body></html>\n'
  );
}
const freshState = () => ({
  ...createLearningWorksheetController({ getToken: async () => null }).state,
});
function teacherPage(ctx, extra = {}) {
  const sheet = ctx.sheet;
  return renderLearningWorksheets({
    ...freshState(),
    role: 'teacher',
    classId: CLASS_ID,
    students: [{ id: STUDENT.uid, name: '가상 학생' }],
    worksheets: [
      {
        id: sheet.id,
        title: sheet.base.title,
        status: sheet.status,
        revision: sheet.revision,
        assist: sheet.assist,
      },
    ],
    worksheet: sheet,
    assistView: ctx.result.assistView ?? null,
    assistForm: assistFormFrom(sheet),
    publicVersion: ctx.result.publicVersion ?? null,
    ...extra,
  });
}
function studentPage(version, extra = {}) {
  return renderLearningWorksheets({
    ...freshState(),
    role: 'student',
    classId: CLASS_ID,
    deliveries: [{ id: 'sample', title: version.title, version: version.version }],
    selectedDelivery: 'sample',
    publicVersion: version,
    ...extra,
  });
}

/** Every pending proposal is applied and every hold kept, as a teacher would after reading. */
async function decideAll(ctx) {
  for (const op of ctx.sheet.assistWork.operations)
    if (op.status === 'pending')
      await ctx.mutate('assist-review', { operationId: op.id, decision: 'apply' });
    else if (op.status === 'held')
      await ctx.mutate('assist-review', { operationId: op.id, decision: 'keep' });
}

const cases = [
  { name: 'solar-L0-original', base: solarBase, level: 'original' },
  { name: 'solar-L1-ending', base: solarBase, level: 1 },
  { name: 'solar-L2-tone-mock', base: solarBase, level: 2 },
  {
    name: 'solar-L3-table',
    base: solarBase,
    level: 3,
    extra: { options: { visualKind: 'table' } },
  },
  {
    name: 'solar-L4-slides',
    base: solarBase,
    level: 4,
    extra: { extraOperations: ['visual'], options: { visualKind: 'table' } },
  },
  {
    name: 'solar-L5-activity-card',
    base: solarBase,
    level: 5,
    extra: { options: { template: 'activity-card' } },
  },
  {
    name: 'solar-L5-compare-table',
    base: solarBase,
    level: 5,
    extra: { options: { template: 'compare-table' } },
  },
  {
    name: 'solar-L5-mission',
    base: solarBase,
    level: 5,
    extra: { options: { template: 'mission' } },
  },
  { name: 'solar-L6-redesign-mock', base: solarBase, level: 6 },
  {
    name: 'electrical-L3-diagram',
    base: electricalBase,
    level: 3,
    extra: { items: ['Q1', 'Q2', 'Q3'], options: { visualKind: 'diagram' } },
  },
  {
    name: 'electrical-L4-slides-continued',
    base: electricalBase,
    level: 4,
    extra: {
      items: ['Q1', 'Q2', 'Q3'],
      extraOperations: ['visual'],
      options: { visualKind: 'diagram' },
    },
  },
  {
    // No labelled values or observing verb: every item is held and stays original.
    name: 'electrical-L5-observation-log-held',
    base: electricalBase,
    level: 5,
    extra: { items: ['Q1', 'Q2', 'Q3'], options: { template: 'observation-log' } },
  },
  {
    name: 'renewable-L4-slides-image',
    base: asset => renewableBase(asset, { image: true }),
    level: 4,
  },
  {
    name: 'renewable-L5-observation-log',
    base: renewableBase,
    level: 5,
    extra: { options: { template: 'observation-log' } },
  },
  {
    name: 'renewable-L5-case-analysis',
    base: renewableBase,
    level: 5,
    extra: { options: { template: 'case-analysis' } },
  },
];

await mkdir(out, { recursive: true });
const index = [];
for (const sample of cases) {
  const ctx = await assistSetup({ base: sample.base });
  const files = [];
  const save = async (suffix, data, label) => {
    const file = sample.name + suffix;
    await writeFile(path.join(out, file), data);
    files.push([file, label]);
  };
  if (sample.level === 'original') {
    await ctx.mutate('assist-config', {
      assist: {
        schemaVersion: 2,
        mode: 'original',
        purpose: 'practice',
        purposeConfirmed: true,
        lockedTextItemIds: [],
      },
    });
  } else {
    await ctx.mutate('assist-config', { assist: assistConfig(sample.level, sample.extra) });
    if (sample.level === 6) {
      await ctx.mutate('assist-generate', { stage: 'outline' });
      await save(
        '-teacher-outline.html',
        page('구성안과 문항 대응표', teacherPage(ctx)),
        '교사 화면 · 구성안과 원본 문항 대응표 (모의 생성)',
      );
      await ctx.mutate('assist-outline', { decision: 'confirm' });
      await ctx.mutate('assist-generate', { stage: 'body' });
    } else await ctx.mutate('assist-generate');
    await save(
      '-teacher-proposals.html',
      page('변경 제안 검토', teacherPage(ctx)),
      '교사 화면 · 항목별 제안과 보류 (결정 전)',
    );
    await decideAll(ctx);
    await save(
      '-teacher-compare.html',
      page('원본과 결과 비교', teacherPage(ctx)),
      '교사 화면 · 원본/학생용 비교와 최종 승인 양식',
    );
  }
  const approved = await ctx.mutate('approve', { checks: ASSIST_CHECKS_ALL });
  const version = approved.publicVersion;
  await save('-public.json', JSON.stringify(version, null, 2) + '\n', '승인된 학생 공개본 JSON');
  await save(
    '-student.html',
    page(version.title, studentPage(version)),
    '학생 화면 · 승인·배포된 판본',
  );
  if (version.slides) {
    await save(
      '-student-slides.html',
      page(version.title, studentPage(version, { slideView: true })),
      '학생 화면 · 슬라이드로 보기',
    );
    const pptx = await renderWorksheetPptx(version);
    await save('.pptx', pptx.bytes, `PPTX · ${pptx.slideCount}장 · 파일 이름 ${pptx.filename}`);
  }
  const pdf = await renderWorksheetPdf(version);
  await save('.pdf', pdf.bytes, 'A4 PDF (한글 글꼴 내장)');
  const ops = (ctx.sheet.assistWork?.operations ?? []).map(op => ({
    kind: op.kind,
    items: op.itemIds?.join(',') ?? '',
    status: op.status,
    origin: op.origin ?? null,
    code: op.code ?? op.planCode ?? null,
  }));
  index.push({
    sample,
    files,
    ops,
    mode: ctx.sheet.assistWork?.mode ?? null,
    calls: ctx.calls.length,
  });
}

const rows = index
  .map(
    ({ sample, files, ops, mode, calls }) =>
      `<section class="panel"><h2>${esc(sample.name)}</h2>` +
      `<p class="record-meta">단계 ${esc(sample.level)} · 처리 ${esc(mode ?? '원본 그대로')} · 모델 입력 ${calls}회 (모의)</p>` +
      `<ul>${files.map(([file, label]) => `<li><a href="${esc(file)}">${esc(file)}</a> — ${esc(label)}</li>`).join('')}</ul>` +
      (ops.length
        ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>작업</th><th>문항</th><th>상태</th><th>출처</th><th>코드</th></tr></thead><tbody>` +
          ops
            .map(
              op =>
                `<tr><td>${esc(op.kind)}</td><td>${esc(op.items)}</td><td>${esc(op.status)}</td>` +
                `<td>${esc(op.origin ?? '')}</td><td>${esc(op.code ?? '')}</td></tr>`,
            )
            .join('') +
          `</tbody></table></div>`
        : '') +
      `</section>`,
  )
  .join('');
await writeFile(
  path.join(out, 'index.html'),
  page('9단계 AI 도움 단계 예시 파일', `<h1>9단계 AI 도움 단계 예시 파일</h1>${rows}`),
);
const count = index.reduce((total, entry) => total + entry.files.length, 0) + 1;
console.log(`stage9 samples: ${count} files in test-results/stage9-samples`);
for (const { sample, files, calls, mode } of index)
  console.log(
    `${sample.name}: ${files.length} files, mode=${mode ?? 'original'}, model inputs=${calls}`,
  );
