// The teacher and student screens driven end to end in Node: the real browser
// controller talks to the DEV memory handler (same server core as Firebase),
// and the real views render each step. Synthetic data and mock generation only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorksheetDemoHandler } from '../server/learning-worksheet-demo.mjs';
import { createLearningWorksheetController } from '../src/learning-worksheets.js';
import { renderLearningWorksheets } from '../src/views/learning-worksheets.js';
import { solarBase } from './fixtures/assist-worksheets.mjs';

const CLASS = 'demo-class-1';
const STUDENTS = [{ id: 'demo-student-a', name: '가상 학생 A' }];

async function setup() {
  const handler = await createWorksheetDemoHandler();
  const send = (url, init) =>
    handler(
      new Request('http://localhost/api/learning-worksheets', {
        ...init,
        headers: { ...init.headers, Origin: 'http://localhost' },
      }),
    );
  const direct = async (token, body) =>
    (
      await send('', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ classId: CLASS, requestId: crypto.randomUUID(), ...body }),
      })
    ).json();
  const controller = (token, role) => {
    const c = createLearningWorksheetController({ getToken: async () => token, fetchImpl: send });
    c.context({ role, classId: CLASS, students: role === 'teacher' ? STUDENTS : [] });
    c.setActive(true, 'worksheets');
    return c;
  };
  // The original is registered through the same API (the form itself is covered elsewhere).
  const { asset } = await direct('worksheetDemoTeacher', {
    action: 'import',
    kind: 'text',
    name: 'synthetic-solar.txt',
    text: 'SYNTHETIC_ORIGINAL_ONLY',
  });
  const created = await direct('worksheetDemoTeacher', {
    action: 'create',
    studentId: 'demo-student-a',
    base: solarBase(asset),
    support: { teacherNeeds: '', preferences: [], useEmotion: false },
  });
  return { controller, sheetId: created.worksheet.id };
}
const radio = (field, value) => ({
  target: { dataset: { assistField: field }, type: 'radio', value: String(value) },
});
const checkbox = (dataset, checked = true, value = 'on') => ({
  target: { dataset, type: 'checkbox', checked, value },
});
const html = c => renderLearningWorksheets(c.state);
const ALL_CHECKS = ['curriculum', 'correctness', 'units', 'figures', 'noAnswerLeak', 'equivalence'];

test('teacher screen: level 4 with a table, step by step, then PPTX, publish and the student slide view', async () => {
  const { controller, sheetId } = await setup();
  const teacher = controller('worksheetDemoTeacher', 'teacher');
  await teacher.load();
  assert.equal(teacher.state.error, '');
  assert.ok(teacher.state.worksheets.some(w => w.id === sheetId));
  // The list labels each sheet with its level (legacy sheets say so).
  assert.match(html(teacher), /worksheet-list-row/);

  await teacher.click('worksheet-open', { dataset: { id: sheetId } });
  let page = html(teacher);
  // A fresh sheet opens the level choice directly; only the cards are shown.
  assert.match(page, /id="worksheet-assist-form"/);
  for (const level of [1, 2, 3, 4, 5, 6])
    assert.match(page, new RegExp('id="assist-level-' + level));
  assert.doesNotMatch(page, /id="assist-template-/, 'template cards stay closed until level 5');

  await teacher.change(radio('purpose', 'practice'));
  await teacher.change(checkbox({ assistField: 'purposeConfirmed' }));
  await teacher.change(radio('level', 4));
  page = html(teacher);
  assert.match(page, /큰 글씨 슬라이드로 배치합니다/);
  assert.match(page, /id="assist-extra-visual"/);
  await teacher.change(checkbox({ assistExtra: 'visual' }));
  await teacher.change(radio('visualKind', 'table'));
  await teacher.submit({ id: 'worksheet-assist-form' });
  assert.equal(teacher.state.error, '', teacher.state.error);
  assert.match(teacher.state.notice, /아직 AI를 부르지 않았어요/);
  assert.equal(teacher.state.worksheet.assist.assistLevel, 4);
  assert.deepEqual(teacher.state.worksheet.assist.extraOperations, ['visual']);

  await teacher.click('worksheet-assist-generate', { dataset: {} });
  assert.equal(teacher.state.error, '', teacher.state.error);
  page = html(teacher);
  // Basis and author labels are visible to the teacher.
  assert.match(page, /편집 규칙/);
  assert.match(page, /규칙 적용/);
  assert.doesNotMatch(page, /AI 생성/, 'no AI call at level 4 without tone');

  for (const op of teacher.state.worksheet.assistWork.operations) {
    const decision = op.status === 'pending' ? 'apply' : op.status === 'held' ? 'keep' : null;
    if (decision)
      await teacher.click('worksheet-assist-review', { dataset: { op: op.id, decision } });
    assert.equal(teacher.state.error, '', teacher.state.error);
  }
  page = html(teacher);
  assert.match(page, /id="worksheet-assist-approve-form"/);
  // Side-by-side compare with the slide tab.
  assert.match(page, /id="assist-pane-original"/);
  assert.match(page, /id="assist-pane-student"/);
  assert.match(page, /id="assist-pane-slides"/);
  await teacher.click('worksheet-assist-tab', { dataset: { tab: 'slides' } });
  assert.equal(teacher.state.assistTab, 'slides');
  assert.match(html(teacher), /class="assist-slide/);

  // Approval without every check is refused by the server.
  await teacher.submit({
    id: 'worksheet-assist-approve-form',
    elements: Object.fromEntries(ALL_CHECKS.map(k => [k, { checked: k !== 'equivalence' }])),
  });
  assert.ok(teacher.state.error, 'missing equivalence check is refused');
  assert.notEqual(teacher.state.worksheet.status, 'approved');
  await teacher.submit({
    id: 'worksheet-assist-approve-form',
    elements: Object.fromEntries(ALL_CHECKS.map(k => [k, { checked: true }])),
  });
  assert.equal(teacher.state.error, '', teacher.state.error);
  assert.equal(teacher.state.worksheet.status, 'approved');
  page = html(teacher);
  assert.match(page, /data-action="worksheet-pptx"/);
  // Once approved the setup folds into a button.
  assert.doesNotMatch(page, /id="worksheet-assist-form"/);
  assert.match(page, /단계 설정 바꾸기/);

  // PPTX download: the browser-only link click is stubbed; bytes and hash are checked.
  const previous = globalThis.document,
    timeout = globalThis.setTimeout;
  const clicked = [];
  // The one-minute link cleanup timer must not hold the test process open.
  globalThis.setTimeout = (fn, ms) => timeout(fn, ms).unref();
  globalThis.document = {
    createElement: () => ({
      click() {},
      remove() {},
      set download(v) {
        clicked.push(v);
      },
    }),
    body: { append() {} },
  };
  try {
    await teacher.click('worksheet-pptx', { dataset: {} });
  } finally {
    globalThis.document = previous;
    globalThis.setTimeout = timeout;
  }
  assert.equal(teacher.state.error, '', teacher.state.error);
  assert.equal(teacher.state.receipt.hash, teacher.state.worksheet.approval.hash);
  assert.equal(
    clicked[0],
    '태양광_발전량_자료_해석_슬라이드_v' + teacher.state.receipt.version + '.pptx',
  );

  await teacher.click('worksheet-publish', { dataset: {} });
  assert.equal(teacher.state.error, '', teacher.state.error);
  const deliveryId = teacher.state.worksheet.deliveryId;
  assert.ok(deliveryId);

  // Student: only the approved, distributed copy; no level, labels or teacher notes.
  const student = controller('worksheetDemoStudent', 'student');
  await student.load();
  assert.ok(student.state.deliveries.some(d => d.id === deliveryId));
  await student.click('worksheet-student-open', { dataset: { id: deliveryId } });
  assert.equal(student.state.error, '', student.state.error);
  assert.equal(student.state.publicVersion.schemaVersion, 2);
  let view = html(student);
  assert.match(view, /발전량\(kWh\)/);
  assert.match(view, /4점/);
  assert.match(view, /슬라이드로 보기/);
  await student.click('worksheet-slide-view', { dataset: { on: 'true' } });
  view = html(student);
  assert.match(view, /class="assist-slide/);
  assert.match(view, /학습지로 보기/);
  for (const hidden of [
    '도움 단계',
    '편집 규칙',
    '규칙 적용',
    '모의 생성',
    '교사 설계 기준',
    'TEACHER_ONLY_RUBRIC_CANARY',
    'assistLevel',
    'demo-student-a',
  ])
    assert.ok(!view.includes(hidden), hidden);
});

test('teacher screen: level 5 asks for a template first and level 6 shows the mapping table before the body', async () => {
  const { controller, sheetId } = await setup();
  const teacher = controller('worksheetDemoTeacher', 'teacher');
  await teacher.load();
  await teacher.click('worksheet-open', { dataset: { id: sheetId } });
  await teacher.change(radio('purpose', 'practice'));
  await teacher.change(checkbox({ assistField: 'purposeConfirmed' }));
  await teacher.change(radio('level', 5));
  assert.match(html(teacher), /id="assist-template-/);
  await teacher.submit({ id: 'worksheet-assist-form' });
  assert.equal(teacher.state.error, '학습지 유형을 먼저 골라 주세요.');

  await teacher.change(radio('level', 6));
  const page = html(teacher);
  assert.match(page, /id="assist-lessonMinutes"/);
  assert.match(page, /id="assist-direction"/);
  await teacher.input({
    target: { dataset: { assistField: 'lessonMinutes' }, type: 'text', value: '5' },
  });
  await teacher.submit({ id: 'worksheet-assist-form' });
  assert.equal(teacher.state.error, '수업 시간은 10분에서 200분 사이로 적어 주세요.');
  await teacher.input({
    target: { dataset: { assistField: 'lessonMinutes' }, type: 'text', value: '45' },
  });
  await teacher.change(checkbox({ assistCriteria: 'redesign' }));
  await teacher.submit({ id: 'worksheet-assist-form' });
  assert.equal(teacher.state.error, '', teacher.state.error);
  await teacher.click('worksheet-assist-generate', { dataset: { stage: 'outline' } });
  assert.equal(teacher.state.error, '', teacher.state.error);
  assert.match(teacher.state.notice, /문항 대응표/);
  const outline = html(teacher);
  assert.match(outline, /class="assist-outline/);
  assert.match(outline, /원본 문항 대응표/);
  assert.match(outline, /class="data-table assist-mapping"/);
  assert.match(outline, /모의 생성/, 'mock output is labelled');
  assert.match(outline, /Q1/);
  assert.match(outline, /Q2/);
  // The body cannot be requested before the outline is confirmed.
  assert.doesNotMatch(outline, /data-stage="body"/);
  await teacher.click('worksheet-assist-outline', { dataset: { decision: 'confirm' } });
  assert.equal(teacher.state.error, '', teacher.state.error);
  assert.match(html(teacher), /data-stage="body"/);
  await teacher.click('worksheet-assist-generate', { dataset: { stage: 'body' } });
  assert.equal(teacher.state.error, '', teacher.state.error);
  // The body arrives as proposals to apply or keep; approval opens after every decision.
  assert.match(html(teacher), /data-action="worksheet-assist-review"/);
  assert.doesNotMatch(html(teacher), /id="worksheet-assist-approve-form"/);
  for (const op of teacher.state.worksheet.assistWork.operations) {
    const decision = op.status === 'pending' ? 'apply' : op.status === 'held' ? 'keep' : null;
    if (decision)
      await teacher.click('worksheet-assist-review', { dataset: { op: op.id, decision } });
    assert.equal(teacher.state.error, '', teacher.state.error);
  }
  const ready = html(teacher);
  assert.match(ready, /id="worksheet-assist-approve-form"/);
  assert.match(ready, /모의 생성/);
});

test('a teacher edit typed into a proposal is sent from state, without reading the page', async () => {
  const { controller, sheetId } = await setup();
  const teacher = controller('worksheetDemoTeacher', 'teacher');
  await teacher.load();
  await teacher.click('worksheet-open', { dataset: { id: sheetId } });
  await teacher.change(radio('purpose', 'practice'));
  await teacher.change(checkbox({ assistField: 'purposeConfirmed' }));
  await teacher.change(radio('level', 1));
  await teacher.submit({ id: 'worksheet-assist-form' });
  await teacher.click('worksheet-assist-generate', { dataset: {} });
  const op = teacher.state.worksheet.assistWork.operations.find(
    o => o.kind === 'ending' && o.itemIds[0] === 'Q1' && o.status === 'pending',
  );
  assert.ok(op, 'a level 1 proposal for Q1');
  const original = solarBase({ id: 'x', sha256: 'y' }).items[0].prompt;
  const edited = original.replace('쓰시오.', '써 보세요.');
  assert.ok(teacher.input({ target: { dataset: { assistEdit: op.id }, value: edited } }));
  assert.match(html(teacher), new RegExp('id="assist-edit-'));
  await teacher.click('worksheet-assist-review', { dataset: { op: op.id, decision: 'edit' } });
  assert.equal(teacher.state.error, '', teacher.state.error);
  const saved = teacher.state.worksheet.assistWork.operations.find(o => o.id === op.id);
  assert.equal(saved.status, 'approved');
  assert.equal(saved.origin, 'teacher-edited');
  assert.equal(saved.result.text, edited);
  assert.match(html(teacher), /교사 직접 수정/);
});
