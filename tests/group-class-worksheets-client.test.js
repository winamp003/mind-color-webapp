// 추가 기능 2: the teacher's group and class worksheet steps driven in Node. The real browser
// controller talks to the DEV memory handler (synthetic students, mock proposal, mock text) and
// the real views render each step. No Firebase, no model call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorksheetDemoHandler } from '../server/learning-worksheet-demo.mjs';
import { assistConfigFrom, createLearningWorksheetController } from '../src/learning-worksheets.js';
import { renderLearningWorksheets } from '../src/views/learning-worksheets.js';
import { renderSubjectMood } from '../src/views/staff-duties.js';
import { COHORT_PRESET_TEXT, decisionFromDraft, moveMember } from '../src/learning-cohorts.js';

const ALL_CHECKS = ['curriculum', 'correctness', 'units', 'figures', 'noAnswerLeak', 'equivalence'];
const html = c => renderLearningWorksheets(c.state);

async function setup() {
  const handler = await createWorksheetDemoHandler();
  const send = (url, init) =>
    handler(
      new Request('http://localhost/api/learning-worksheets', {
        ...init,
        headers: { ...init.headers, Origin: 'http://localhost' },
      }),
    );
  const hashes = [];
  const controller = (classId = 'demo-class-1') => {
    const c = createLearningWorksheetController({
      getToken: async () => 'worksheetDemoTeacher',
      fetchImpl: send,
      navigate: hash => hashes.push(hash),
    });
    c.context({ role: 'teacher', classId, students: [] });
    c.setActive(true, 'worksheets');
    return c;
  };
  return { controller, hashes, send };
}
// Lets the page load what it needs (classes, then the list), as each render would.
async function settle(c) {
  for (let i = 0; i < 6; i++) {
    c.ensureLoaded();
    while (c.state.busy) await new Promise(resolve => setTimeout(resolve, 2));
  }
}
const pick = (c, id, value) => c.change({ target: { id, value, dataset: {} } });

test('group worksheet: choose, start, move a student, name a group, make, approve and publish', async () => {
  const { controller } = await setup();
  const teacher = controller();
  await settle(teacher);
  let page = html(teacher);
  assert.match(page, /누구에게 줄 학습지인가요\?/);
  for (const id of ['individual', 'group', 'class'])
    assert.match(page, new RegExp('id="worksheet-audience-' + id + '"'));
  assert.match(page, /aria-pressed="true"[^>]*>\s*<strong>개인/);

  await teacher.click('worksheet-audience', { dataset: { audience: 'group' } });
  await settle(teacher);
  assert.deepEqual(
    teacher.state.cohort.rooms.map(room => room.id),
    ['demo-class-1', 'demo-class-2', 'demo-class-3'],
  );
  page = html(teacher);
  assert.match(page, /1\. 학급과 기간 고르기/);
  assert.match(page, /id="cohort-class"/);
  assert.doesNotMatch(page, /새 학습지 등록/, 'individual registration is not offered here');

  await pick(teacher, 'cohort-class', 'demo-class-1');
  await settle(teacher);
  await teacher.click('worksheet-cohort-start', { dataset: {} });
  assert.equal(teacher.state.error, '');
  const run = teacher.state.cohort.run;
  assert.equal(run.kind, 'group');
  assert.equal(run.proposal.origin, 'mock');
  page = html(teacher);
  assert.match(page, /모의 제안 · 실제 AI 아님/);
  assert.match(page, /2\. 그룹 나누기/);
  assert.match(page, /가상 학생 1/);
  // Students who cannot be placed by emotion are listed under the basic worksheet, without a
  // reason per student and without a move select.
  assert.match(page, /기본 학습지 · 원본 그대로/);
  assert.doesNotMatch(page, /동의서 없음|기록 없음/);
  for (const uid of run.members.basic)
    assert.doesNotMatch(page, new RegExp('id="cohort-move-' + uid + '"'));
  assert.ok(run.members.basic.every(uid => typeof uid === 'string'));
  assert.match(page, new RegExp(run.members.basic.length + '명은 기본 학습지를 받아요'));
  // Every member can be moved with a labelled select (keyboard reachable).
  for (const uid of run.members.included)
    assert.match(
      page,
      new RegExp('<span class="sr-only">[^<]+ 옮기기</span><select id="cohort-move-' + uid),
    );

  // Move one student to the basic worksheet and back to another group.
  const draft = teacher.state.cohort.draft;
  const moved = draft.groups[0].members[0];
  await teacher.change({ target: { dataset: { cohortMove: moved }, value: 'basic' } });
  assert.ok(teacher.state.cohort.draft.basic.includes(moved));
  await teacher.change({
    target: { dataset: { cohortMove: moved }, value: draft.groups.at(-1).id },
  });
  assert.ok(teacher.state.cohort.draft.groups.at(-1).members.includes(moved));
  // Group name: typed without a redraw (Korean input), sent as typed.
  assert.equal(teacher.input({ target: { dataset: { cohortName: 'g1' }, value: '별빛' } }), true);
  await teacher.change({ target: { dataset: { cohortPreset: 'g1' }, value: 'friendly' } });
  const sent = decisionFromDraft(run, teacher.state.cohort.draft);
  assert.equal(sent.groups[0].name, '별빛');
  assert.equal(sent.groups[0].preset, 'friendly');

  // Base: the pre-approved synthetic worksheet of this class.
  page = html(teacher);
  assert.match(page, /3\. 바탕 학습지 고르기/);
  const source = teacher.state.worksheets.find(w => !w.cohort);
  await pick(teacher, 'cohort-source', source.id);
  await teacher.click('worksheet-cohort-create', { dataset: {} });
  assert.equal(teacher.state.error, '');
  assert.match(teacher.state.notice, /학습지 \d개를 만들었어요/);
  page = html(teacher);
  assert.match(page, /3\. 만든 학습지/);
  assert.match(page, /<strong>별빛<\/strong> · 친근한 말투/);
  assert.match(page, /기본 학습지 · 원본 그대로/);
  // The class list now shows the new group worksheets (teacher-only labels).
  await settle(teacher);
  assert.ok(teacher.state.worksheets.some(w => w.cohort?.name === '별빛'));
  assert.match(html(teacher), /그룹 학습지 · 별빛/);
  // The list read that follows does not wipe out how many worksheets were made.
  assert.equal(teacher.state.error, '');
  assert.match(teacher.state.notice, /학습지 \d개를 만들었어요/);
  assert.match(html(teacher), /role="status">학습지 \d개를 만들었어요\./);

  const row = teacher.state.cohort.run.worksheets.find(item => item.groupId === 'g1');
  await teacher.click('worksheet-cohort-open', { dataset: { id: row.id } });
  page = html(teacher);
  assert.match(page, /대상: 별빛 · 학생 \d+명 · 친근한 말투/);
  assert.doesNotMatch(page, /원본·지원 요구 수정/);
  // The AI 도움 단계 form sends the group audience.
  await teacher.change({
    target: { dataset: { assistField: 'purpose' }, type: 'radio', value: 'practice' },
  });
  await teacher.change({
    target: { dataset: { assistField: 'purposeConfirmed' }, type: 'checkbox', checked: true },
  });
  await teacher.submit({ id: 'worksheet-assist-form' });
  assert.equal(teacher.state.error, '');
  assert.equal(teacher.state.worksheet.assist.audience, 'group');
  await teacher.click('worksheet-assist-generate', { dataset: {} });
  for (const op of teacher.state.worksheet.assistWork.operations.filter(
    o => o.status === 'pending',
  ))
    await teacher.click('worksheet-assist-review', { dataset: { op: op.id, decision: 'apply' } });
  await teacher.submit({
    id: 'worksheet-assist-approve-form',
    elements: Object.fromEntries(ALL_CHECKS.map(key => [key, { checked: true }])),
  });
  assert.equal(teacher.state.worksheet.status, 'approved');
  await teacher.click('worksheet-publish', { dataset: {} });
  assert.match(teacher.state.notice, /학생 \d+명에게 배포했어요/);
});

test('class worksheet: counts, mood memo, and the sparse message', async () => {
  const { controller } = await setup();
  const teacher = controller();
  await teacher.click('worksheet-audience', { dataset: { audience: 'class' } });
  await settle(teacher);
  await pick(teacher, 'cohort-class', 'demo-class-1');
  await settle(teacher);
  await teacher.click('worksheet-cohort-period', { dataset: { period: 'week' } });
  await teacher.click('worksheet-cohort-start', { dataset: {} });
  let page = html(teacher);
  assert.match(page, /2\. 우리 반이 고른 감정/);
  assert.match(page, /class="cohort-bars"/);
  assert.match(page, /id="cohort-mood"/);
  assert.equal(teacher.input({ target: { dataset: { cohortMood: '' }, value: '차분함' } }), true);
  assert.equal(teacher.state.cohort.draft.moodLabel, '차분함');
  for (const [, [label]] of Object.entries(COHORT_PRESET_TEXT))
    assert.match(page, new RegExp(label));

  // demo-class-3 (taught only): five students with the item chose a card today.
  await pick(teacher, 'cohort-class', 'demo-class-3');
  await settle(teacher);
  await teacher.click('worksheet-cohort-period', { dataset: { period: 'today' } });
  await teacher.click('worksheet-cohort-start', { dataset: {} });
  assert.equal(teacher.state.cohort.run.duty, 'subject');
  assert.match(html(teacher), /모의 제안 · 실제 AI 아님/);
  // Too few records: the steps say so and show no proposal (the server rule is tested apart).
  teacher.state.cohort.run = {
    ...teacher.state.cohort.run,
    sparse: true,
    proposal: null,
    proposalCode: 'TOO_FEW_RECORDS',
  };
  page = html(teacher);
  assert.match(page, /기록이 적어서 학급 분위기를 말하기 어려워요/);
  assert.doesNotMatch(page, /모의 제안/);
  // The class only taught here: its list holds group and class worksheets only.
  assert.ok(teacher.state.worksheets.every(w => w.cohort));
});

test('class worksheet from a new original: the count notice stays after the list is read again', async () => {
  const { controller } = await setup();
  const teacher = controller();
  await teacher.click('worksheet-audience', { dataset: { audience: 'class' } });
  await settle(teacher);
  await pick(teacher, 'cohort-class', 'demo-class-1');
  await settle(teacher);
  await teacher.click('worksheet-cohort-start', { dataset: {} });
  assert.equal(teacher.state.error, '');
  await teacher.click('worksheet-cohort-base', { dataset: { mode: 'new' } });
  await teacher.click('worksheet-sample', { dataset: {} });
  await teacher.submit({ id: 'worksheet-original-form' });
  assert.equal(teacher.state.error, '');
  assert.ok(teacher.state.asset);
  await teacher.change({
    target: { dataset: { wsField: 'originalConfirmed' }, type: 'checkbox', checked: true },
  });
  await teacher.submit({ id: 'worksheet-create-form' });
  assert.equal(teacher.state.error, '');
  assert.match(teacher.state.notice, /^학습지 1개를 만들었어요\./);
  // Each render reads the class list again (the new worksheet joins it); the notice stays.
  await settle(teacher);
  assert.ok(teacher.state.worksheets.some(w => w.id === teacher.state.cohort.run.worksheets[0].id));
  assert.match(teacher.state.notice, /^학습지 1개를 만들었어요\./);
  assert.match(html(teacher), /role="status">학습지 1개를 만들었어요\./);
  // It is told once: the next request starts without it, as every request does.
  const row = teacher.state.cohort.run.worksheets[0];
  await teacher.click('worksheet-cohort-open', { dataset: { id: row.id } });
  assert.equal(teacher.state.notice, '');
  await settle(teacher);
  assert.equal(teacher.state.notice, '');
});

test('from 수업 분위기: the class worksheet steps open for that class', async () => {
  const { controller, hashes } = await setup();
  const teacher = controller('');
  await teacher.click('worksheet-cohort-from-mood', { dataset: { classId: 'demo-class-3' } });
  assert.deepEqual(hashes, ['#/teacher/worksheets']);
  assert.equal(teacher.state.audience, 'class');
  assert.equal(teacher.state.cohort.classId, 'demo-class-3');
  await settle(teacher);
  assert.ok(teacher.state.cohort.rooms.some(room => room.id === 'demo-class-3'));
  assert.match(html(teacher), /1\. 학급과 기간 고르기/);
  // Without a homeroom class the individual choice explains itself.
  await teacher.click('worksheet-audience', { dataset: { audience: 'individual' } });
  assert.match(html(teacher), /개인 학습지는 담임 학급에서 만들 수 있어요/);
  // The mood page offers the button for the chosen class.
  const mood = renderSubjectMood({
    loaded: true,
    duties: {
      homeroom: [],
      subjects: [
        { subject: '전기전자', classes: [{ id: 'demo-class-3', name: '가상 3학년 1반' }] },
      ],
    },
    mood: { classId: 'demo-class-3', days: 7, loading: false, data: null, error: '' },
  });
  assert.match(mood, /data-action="worksheet-cohort-from-mood" data-class-id="demo-class-3"/);
});

test('client helpers: audience in the AI 도움 단계 request, member moves, escaping', () => {
  const form = {
    level: 1,
    purpose: 'practice',
    purposeConfirmed: true,
    reviews: {},
    totalPointsConfirmed: false,
    targets: ['Q1'],
    locks: [],
    extras: [],
    tone: 'friendly',
    accepted: [],
  };
  assert.equal(assistConfigFrom(form, ['Q1'], 'class').audience, 'class');
  assert.equal(assistConfigFrom(form, ['Q1']).audience, 'individual');
  const draft = {
    groups: [
      { id: 'g1', name: '그룹 1', members: ['a', 'b'], preset: 'original' },
      { id: 'g2', name: '그룹 2', members: ['c'], preset: 'original' },
    ],
    basic: [],
  };
  moveMember(draft, 'a', 'g2');
  moveMember(draft, 'b', 'basic');
  assert.deepEqual(draft.groups[0].members, []);
  assert.deepEqual(draft.groups[1].members, ['c', 'a']);
  assert.deepEqual(draft.basic, ['b']);
  // Empty groups are not sent.
  assert.deepEqual(
    decisionFromDraft({ kind: 'group' }, draft).groups.map(g => g.id),
    ['g2'],
  );
});

test('teacher-typed and server values are escaped in the steps', async () => {
  const { controller } = await setup();
  const teacher = controller();
  await teacher.click('worksheet-audience', { dataset: { audience: 'group' } });
  await settle(teacher);
  await pick(teacher, 'cohort-class', 'demo-class-1');
  await settle(teacher);
  await teacher.click('worksheet-cohort-start', { dataset: {} });
  teacher.input({
    target: { dataset: { cohortName: 'g1' }, value: '<img src=x onerror=alert(1)>' },
  });
  const page = html(teacher);
  assert.doesNotMatch(page, /<img src=x/);
  assert.match(page, /&lt;img src=x/);
});
