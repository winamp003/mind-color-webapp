import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getLearningCriteriaCorpus } from '../server/learning-criteria-documents.mjs';
import { LEARNING_RESEARCH_SOURCES } from '../server/learning-research-catalog.mjs';
import {
  createLearningVerificationRuntime,
  learningVerificationPlan,
} from '../scripts/verify-learning-live.mjs';
import { createLearningWorksheetController } from '../src/learning-worksheets.js';
import { renderLearningWorksheets } from '../src/views/learning-worksheets.js';
const corpus = getLearningCriteriaCorpus(),
  CID = 'synthetic-verification-class';
function fixture() {
  const receipt = {
    schemaVersion: 1,
    storeName: corpus.storeName,
    corpusVersion: corpus.version,
    vectorStoreId: 'vs_criteria_flow_fixture',
    sources: corpus.sources.map((s, i) => ({
      sourceId: s.id,
      edition: s.edition.id,
      sha256: s.documentHash,
      fileId: 'file-criteria_flow_' + i,
      sourceKey: s.id + ':' + s.documentHash,
      indexingStatus: 'completed',
      rights: {
        approved: true,
        basis: 'author-created',
        reviewedBy: 'synthetic-reviewer',
        reviewedAt: '2026-12-07T00:00:00.000Z',
        reference: 'SYNTHETIC_OWN_DOCUMENT_APPROVAL',
      },
    })),
  };
  const approval = {
    schemaVersion: 1,
    criteria: corpus.criteria.map(c => ({
      criterionId: c.id,
      sourceId: c.sourceId,
      version: c.version,
      approved: true,
      reviewedBy: 'synthetic-teacher',
      reviewedAt: '2026-12-07T00:00:00.000Z',
      allowedSubjects: ['전기전자', '신재생에너지'],
      allowedGrades: ['10', '11', '12'],
    })),
  };
  const env = {
    OPENAI_API_KEY: 'SYNTHETIC_FLOW_KEY',
    OPENAI_MODEL: 'gpt-6-luna',
    LEARNING_LIVE_VERIFICATION_APPROVED: 'true',
    LEARNING_WORKSHEETS_ENABLED: 'true',
    LEARNING_RESEARCH_API_ENABLED: 'true',
    LEARNING_GENERATION_ENABLED: 'true',
    VECTOR_STORE_ID: 'vs_existing_emotion',
    LEARNING_VECTOR_STORE_ID: receipt.vectorStoreId,
    LEARNING_RESEARCH_APPROVED_DOCUMENTS: JSON.stringify(receipt),
    LEARNING_APPROVED_CRITERIA: JSON.stringify(approval),
    LEARNING_CRITERIA_EXPIRES_AT: '2099-01-01T00:00:00.000Z',
    LEARNING_STORAGE_ZERO_COST_CONFIRMED: 'true',
  };
  return { receipt, approval, env };
}
const usage = {
  input_tokens: 120,
  output_tokens: 50,
  total_tokens: 170,
  input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
};
const response = v =>
  new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
test('unapproved document content and missing zero-storage-cost confirmation cannot start paid verification', () => {
  const f = fixture();
  f.approval.criteria[0].approved = false;
  f.approval.criteria[1].approved = false;
  f.approval.criteria[2].approved = false;
  f.env.LEARNING_APPROVED_CRITERIA = JSON.stringify(f.approval);
  assert.equal(learningVerificationPlan(f).status, 'held');
  const other = fixture();
  delete other.env.LEARNING_STORAGE_ZERO_COST_CONFIRMED;
  assert.equal(learningVerificationPlan(other).status, 'held');
  assert.equal(learningVerificationPlan(other).actualApiAttempts, 0);
});
test('independent criteria search and generation preserve original, privacy, review, PDF and synthetic delivery boundaries', async () => {
  const f = fixture(),
    calls = [];
  const runtime = await createLearningVerificationRuntime({
    env: f.env,
    fetchImpl: async (url, opts) => {
      const p = JSON.parse(opts.body);
      calls.push({ url, p });
      if (p.tools)
        return response({
          status: 'completed',
          model: 'gpt-6-luna',
          usage,
          output: [
            {
              type: 'file_search_call',
              status: 'completed',
              results: corpus.sources.map((s, i) => ({
                file_id: f.receipt.sources[i].fileId,
                text: s.content,
              })),
            },
          ],
        });
      const data = JSON.parse(p.input[0].content[0].text);
      return response({
        status: 'completed',
        model: 'gpt-6-luna',
        usage,
        output: [
          {
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  changes: data.changes.map(c => ({
                    id: c.id,
                    reviewCode: 'NONE',
                    text:
                      c.field === 'preparation'
                        ? '바로 시작하거나 잠시 준비한 뒤 원래 문항으로 돌아가세요.'
                        : '주어진 값과 구할 양의 단위를 구분하고 필요한 식을 고른 뒤 풀이 순서를 설명하세요.',
                  })),
                }),
              },
            ],
          },
        ],
      });
    },
  });
  let sheet = runtime.deps.data.get('learningWorksheets/' + runtime.initialWorksheetId),
    original = structuredClone(sheet.base);
  const run = async (action, extra = {}, role = 'teacher') => {
    const body = {
      action,
      classId: CID,
      requestId: randomUUID(),
      ...(!['student-list', 'student-detail'].includes(action)
        ? { worksheetId: sheet.id, revision: sheet.revision }
        : {}),
      ...extra,
    };
    const res = await runtime.handler(
      new Request('http://127.0.0.1:49000/__learning/worksheets', {
        method: 'POST',
        headers: {
          origin: 'http://127.0.0.1:49000',
          Authorization: 'Bearer ' + role,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
    let data;
    if (res.headers.get('content-type')?.includes('application/json')) {
      data = await res.json();
      if (data.worksheet) sheet = data.worksheet;
    }
    return { res, data };
  };
  assert.equal(calls.length, 0);
  assert.equal((await run('search')).res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(sheet.criteria.length, 3);
  assert.equal((await run('detail')).res.status, 200);
  for (const c of sheet.criteria) {
    assert.equal(c.documentKind, 'teacher-authored-criteria');
    assert.equal(c.originalTextRetrieved, false);
    assert.equal(c.scope, 'extension');
    assert.equal(
      (await run('criterion-review', { criterionId: c.id, decision: 'approved' })).res.status,
      200,
    );
  }
  const changes = sheet.criteria.map((c, i) => ({
    id: 'change-' + i,
    itemId: 'Q1',
    field: c.allowedChanges[0],
    proposed: '기존 과제를 유지하며 시작할 순서를 짧게 안내한다.',
    reason: '필수 계산과 설명을 그대로 수행하도록 지원한다.',
    method: '교사가 검토한 시작 안내',
    evidenceIds: c.evidenceIds,
  }));
  assert.equal((await run('plan', { changes })).res.status, 200);
  assert.equal((await run('generate')).res.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(sheet.draft.mode, 'openai');
  assert.deepEqual(sheet.base, original);
  assert.equal(sheet.approval, null);
  const transmitted = JSON.stringify(calls[1].p),
    out = JSON.parse(calls[1].p.input[0].content[0].text);
  assert.equal(out.evidence.length, 3);
  for (const e of out.evidence) {
    assert.equal(e.kind, 'teacher-authored-criteria');
    assert.ok(e.section.endsWith('-01'));
    assert.ok(e.criterionText);
    assert.ok(!Object.hasOwn(e, 'quote'));
    assert.ok(!Object.hasOwn(e, 'page'));
  }
  for (const source of LEARNING_RESEARCH_SOURCES)
    assert.ok(!transmitted.includes(source.evidence[0].quote));
  assert.ok(!transmitted.includes(original.fixed.assessmentCriteria));
  assert.ok(!transmitted.includes('synthetic-verification-student'));
  const controller = createLearningWorksheetController({ getToken: async () => null });
  const html = renderLearningWorksheets({
    ...controller.state,
    role: 'teacher',
    classId: CID,
    worksheet: sheet,
    students: [],
    researchMode: 'openai-teacher-criteria-search',
  });
  assert.ok(html.includes('실제 교사 작성 적용 기준 검색'));
  assert.ok(html.includes('논문 원문을 검색하지 않았습니다'));
  assert.ok(html.includes('교사 작성 기준 문장'));
  assert.ok(html.includes('교사 작성 적용 기준을 참고한 OpenAI 생성 초안'));
  assert.equal((await run('pdf', { basic: true })).res.status, 409);
  assert.equal((await run('publish')).res.status, 409);
  for (const c of sheet.draft.changes)
    assert.equal((await run('review', { changeId: c.id, decision: 'approved' })).res.status, 200);
  assert.equal(
    (
      await run('approve', {
        checks: {
          curriculum: true,
          correctness: true,
          units: true,
          figures: true,
          noAnswerLeak: true,
        },
      })
    ).res.status,
    200,
  );
  const pdfHashes = {};
  for (const basic of [true, false]) {
    const pdf = await run('pdf', { basic });
    assert.equal(pdf.res.status, 200);
    const bytes = Buffer.from(await pdf.res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    pdfHashes[basic ? 'basic' : 'custom'] = pdf.res.headers.get('x-worksheet-hash');
  }
  assert.equal(pdfHashes.custom, sheet.approval.hash);
  assert.notEqual(pdfHashes.basic, pdfHashes.custom);
  const delivery = await run('publish');
  assert.equal(delivery.res.status, 200);
  const student = await run('student-detail', { deliveryId: delivery.data.deliveryId }, 'student');
  assert.equal(student.res.status, 200);
  assert.ok(!JSON.stringify(student.data).includes('assessmentCriteria'));
  assert.ok(!JSON.stringify(student.data).includes('교사용 정답'));
  assert.equal(student.data.publicVersion.hash, pdfHashes.custom);
  const basicView = await run(
    'student-detail',
    { deliveryId: delivery.data.deliveryId, basic: true },
    'student',
  );
  assert.equal(basicView.res.status, 200);
  assert.equal(basicView.data.publicVersion.hash, pdfHashes.basic);
  assert.ok(
    basicView.data.publicVersion.items.every(item => Object.keys(item.support).length === 0),
  );
  assert.equal(
    basicView.data.publicVersion.fixed.learningObjectives,
    original.fixed.learningObjectives,
  );
  assert.equal(basicView.data.publicVersion.studentAssessment, original.studentAssessment);
  assert.equal(calls.length, 2);
  assert.equal(runtime.summary().budget.reservedUsd, 0.024);
});
