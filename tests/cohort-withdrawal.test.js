// C34 (2026-12-22): a student whose paper consent 감정 학습지 활용 ends is taken out of every
// emotion group. A copy already received stays; a student without one receives the original
// worksheet; the stored run keeps no link between the student and a group or its mood memo.
// Synthetic people only (memory server, mock proposal, mock AI 도움 단계 text, fake Firestore).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createLearningWorksheetService } from '../server/learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from '../server/learning-worksheet-memory.mjs';
import { createAssistMockGenerator } from '../server/learning-assist-mock.mjs';
import { createCohortMockProvider } from '../server/learning-cohort-mock.mjs';
import { cohortDemoData, COHORT_DEMO_CLASSES } from '../server/learning-cohort-demo-data.mjs';
import {
  COHORT_CARD_LABELS,
  COHORT_PRESETS,
  cohortLateDeliveryId,
  withdrawFromRun,
  withdrawFromSheet,
} from '../server/learning-cohort.mjs';
import { cohortWithdrawals } from '../server/staff-firebase.mjs';
import { ASSIST_CHECKS_ALL, solarBase } from './fixtures/assist-worksheets.mjs';

// Thursday 2026-12-17, 12:00 Korea time.
const NOW = Date.parse('2026-12-17T03:00:00Z');
const HOMEROOM = Object.freeze({ uid: 'demo-teacher', role: 'teacher' });
const C1 = 'demo-class-1';

// Where a uid may still appear after a withdrawal: the basic side and the late list only.
function groupLinks(run, uid) {
  const links = [];
  if (run.memberUids?.includes(uid)) links.push('memberUids');
  if (run.members?.included?.includes(uid)) links.push('members.included');
  for (const group of run.proposal?.groups ?? [])
    if (group.members.includes(uid)) links.push('proposal ' + group.id);
  for (const group of run.decision?.groups ?? [])
    if (group.members.includes(uid)) links.push('decision ' + group.id);
  return links;
}
const groupRun = (extra = {}) => ({
  id: 'cohort-1',
  kind: 'group',
  counts: { total: 6, consented: 5, included: 4, basic: 2 },
  memberUids: ['a', 'b', 'c', 'd'],
  members: { included: ['a', 'b', 'c', 'd'], basic: ['e', 'f'] },
  proposal: {
    origin: 'mock',
    groups: [
      {
        id: 'g1',
        members: ['a', 'b'],
        preset: 'gentle',
        moodLabel: '조금 지친 편',
        common: ['피곤함'],
      },
      {
        id: 'g2',
        members: ['c', 'd'],
        preset: 'friendly',
        moodLabel: '차분한 편',
        common: ['평온함'],
      },
    ],
  },
  decision: null,
  worksheets: [],
  ...extra,
});
const decided = () =>
  groupRun({
    decision: {
      groups: [
        { id: 'g1', name: '그룹 1', members: ['a', 'b'], preset: 'gentle' },
        { id: 'g2', name: '그룹 2', members: ['c', 'd'], preset: 'friendly' },
      ],
      basic: ['e', 'f'],
      edits: { source: 'ai-reviewed' },
    },
    worksheets: [
      { id: 'sheet-g1', groupId: 'g1', name: '그룹 1', preset: 'gentle', members: 2 },
      { id: 'sheet-g2', groupId: 'g2', name: '그룹 2', preset: 'friendly', members: 2 },
      { id: 'sheet-basic', groupId: 'basic', name: '기본 학습지', preset: 'original', members: 2 },
    ],
  });

test('before the teacher decides: the student moves to the basic side and the counts follow', () => {
  const next = withdrawFromRun(groupRun(), 'a');
  assert.deepEqual(groupLinks(next, 'a'), []);
  assert.deepEqual(next.members.basic, ['e', 'f', 'a']);
  assert.deepEqual(next.counts, { total: 6, consented: 4, included: 3, basic: 3 });
  assert.equal(next.late, undefined);
  // The mood memo and common cards stay with the group, now without the student.
  assert.deepEqual(next.proposal.groups[0], {
    id: 'g1',
    members: ['b'],
    preset: 'gentle',
    moodLabel: '조금 지친 편',
    common: ['피곤함'],
  });
  // Nothing else changes, and a second call finds nothing to do.
  assert.equal(withdrawFromRun(next, 'a'), null);
  assert.equal(withdrawFromRun(groupRun(), 'e'), null);
  assert.equal(withdrawFromRun({ ...groupRun(), kind: 'class' }, 'a'), null);
});

test('after the decision: without a copy the student joins basic and late; with one, keeps it', () => {
  const waiting = withdrawFromRun(decided(), 'c');
  assert.deepEqual(groupLinks(waiting, 'c'), []);
  assert.deepEqual(waiting.decision.basic, ['e', 'f', 'c']);
  assert.deepEqual(waiting.late, ['c']);
  assert.deepEqual(
    waiting.worksheets.map(row => row.members),
    [2, 1, 2],
  );
  const served = withdrawFromRun(decided(), 'c', { delivered: true });
  assert.deepEqual(groupLinks(served, 'c'), []);
  assert.deepEqual(served.decision.basic, ['e', 'f']);
  assert.equal(served.late, undefined);
  // The input is never changed in place.
  assert.deepEqual(decided().decision.groups[1].members, ['c', 'd']);
});

test('a group worksheet loses the student; the basic and class worksheets have no group link', () => {
  const sheet = { id: 'sheet-g1', cohort: { kind: 'group', groupId: 'g1', members: ['a', 'b'] } };
  assert.deepEqual(withdrawFromSheet(sheet, 'a').cohort.members, ['b']);
  assert.deepEqual(sheet.cohort.members, ['a', 'b']);
  assert.equal(withdrawFromSheet(sheet, 'z'), null);
  assert.equal(withdrawFromSheet({ cohort: { kind: 'class' } }, 'a'), null);
  assert.match(cohortLateDeliveryId('cohort-1'), /^delivery-late-[0-9a-f]{32}$/);
  assert.notEqual(cohortLateDeliveryId('cohort-1'), cohortLateDeliveryId('cohort-2'));
});

// The memory server, as in tests/group-class-worksheets.test.js.
function setup() {
  const demo = cohortDemoData(NOW);
  const deps = createMemoryWorksheetDependencies({
    now: () => NOW,
    mockProviderAllowed: true,
    identities: { homeroom: { ...HOMEROOM }, ...demo.identities },
    classes: Object.fromEntries(
      Object.entries(COHORT_DEMO_CLASSES).map(([id, room]) => [
        id,
        { ...room, status: 'active', consentEpoch: 0 },
      ]),
    ),
    members: {
      [C1]: { [HOMEROOM.uid]: { role: 'teacher', status: 'active' }, ...demo.members[C1] },
    },
    documents: demo.documents,
    assignments: {},
    provider: { generateAssist: createAssistMockGenerator().generateAssist },
    cohortProvider: { mode: 'mock', propose: createCohortMockProvider().propose },
  });
  const service = createLearningWorksheetService(deps);
  const call = (body, who = HOMEROOM) =>
    service.execute({ classId: C1, requestId: randomUUID(), ...body }, who);
  const studentOf = uid => demo.identities['cohort-demo-student:' + uid];
  return { deps, call, studentOf };
}
async function finishAndPublish(call, deps, id) {
  let sheet = deps.data.get('learningWorksheets/' + id);
  const mutate = async (action, extra = {}) => {
    const result = await call({
      action,
      worksheetId: sheet.id,
      revision: sheet.revision,
      ...extra,
    });
    if (result.worksheet) sheet = result.worksheet;
    return result;
  };
  const preset = COHORT_PRESETS[sheet.cohort.preset];
  if (preset.mode === 'adapt') {
    const stored = sheet.assist;
    const assist = Object.fromEntries(
      [
        'schemaVersion',
        'audience',
        'mode',
        'assistLevel',
        'targetItemIds',
        'lockedTextItemIds',
        'extraOperations',
        'options',
      ].map(key => [key, structuredClone(stored[key])]),
    );
    await mutate('assist-config', {
      assist: {
        ...assist,
        purpose: 'practice',
        purposeConfirmed: true,
        designCriteriaAccepted: ['tone', 'worksheetTemplate', 'redesign'],
      },
    });
    await mutate('assist-generate');
    for (const op of sheet.assistWork.operations)
      if (op.status === 'pending')
        await mutate('assist-review', { operationId: op.id, decision: 'apply' });
      else if (op.status === 'held')
        await mutate('assist-review', { operationId: op.id, decision: 'keep' });
  }
  await mutate('approve', { checks: ASSIST_CHECKS_ALL });
  return mutate('publish');
}
const withdraw = (deps, uid) => {
  const path = 'paperConsents/' + uid;
  const form = structuredClone(deps.data.get(path));
  form.items.emotionWorksheet = false;
  deps.data.set(path, form);
};

test('publishing after the consent ended: the original goes to the student, the run forgets the group', async () => {
  const { deps, call, studentOf } = setup();
  const { asset } = await call({
    action: 'import',
    kind: 'text',
    name: 'synthetic.txt',
    text: 'SYNTHETIC_ORIGINAL',
  });
  const original = solarBase(asset);
  const started = await call({ action: 'cohort-start', kind: 'group', period: 'week' });
  const run = started.cohort;
  assert.deepEqual(deps.data.get('learningCohorts/' + run.id).memberUids, run.members.included);
  // Plain presets so the test stays about who receives what.
  const decision = {
    groups: run.proposal.groups.map((group, index) => ({
      id: group.id,
      name: '그룹 ' + (index + 1),
      members: [...group.members],
      preset: index ? 'gentle' : 'original',
    })),
    basic: [],
  };
  const created = await call({
    action: 'cohort-create',
    runId: run.id,
    revision: run.revision,
    decision,
    base: original,
  });
  const [first, second] = created.cohort.worksheets.filter(row => row.groupId !== 'basic');
  const leaving = decision.groups[0].members[0];
  withdraw(deps, leaving);

  const published = await finishAndPublish(call, deps, first.id);
  assert.equal(published.delivered.count, decision.groups[0].members.length - 1);
  assert.equal(published.delivered.original, 1);
  assert.equal(published.delivered.skipped, 0);
  assert.equal(published.duplicate, false);
  // The student received the original under an id of the run, not of the group worksheet.
  const lateId = cohortLateDeliveryId(run.id);
  const copy = deps.data.get('learningDeliveries/' + leaving + '/items/' + lateId);
  assert.equal(copy.active, true);
  assert.equal(copy.publicVersion.id, lateId.replace(/^delivery-/, ''));
  // (The synthetic demo student uids contain "cohort", so only the worksheet itself is checked.)
  for (const id of [first.id, run.id, 'cohort'])
    assert.equal(JSON.stringify(copy.publicVersion).includes(id), false, id);
  assert.deepEqual(
    copy.publicVersion.items.map(item => [item.id, item.points]),
    original.items.map(item => [item.id, item.points]),
  );
  assert.equal(
    deps.data.get('learningDeliveries/' + leaving + '/items/' + published.deliveryId),
    undefined,
  );
  // The run and the worksheet no longer link the student to the group.
  const stored = deps.data.get('learningCohorts/' + run.id);
  assert.deepEqual(groupLinks(stored, leaving), []);
  assert.equal(stored.decision.basic.includes(leaving), true);
  assert.deepEqual(stored.late, []);
  assert.equal(
    deps.data.get('learningWorksheets/' + first.id).cohort.members.includes(leaving),
    false,
  );
  // The student sees one plain worksheet with nothing about groups or emotions.
  const student = studentOf(leaving);
  const list = await call({ action: 'student-list' }, student);
  assert.deepEqual(
    list.deliveries.map(item => item.id),
    [lateId],
  );
  const detail = JSON.stringify(
    await call({ action: 'student-detail', deliveryId: lateId }, student),
  );
  for (const word of [...COHORT_CARD_LABELS, '그룹', '모둠', '감정', '분위기'])
    if (!JSON.stringify(original).includes(word)) assert.equal(detail.includes(word), false, word);

  // Another group's publish gives the student nothing more.
  const next = await finishAndPublish(call, deps, second.id);
  assert.equal(next.delivered.original, undefined);
  assert.equal(next.delivered.count, decision.groups[1].members.length);

  // A student who already holds a group copy and then withdraws keeps it, with no second copy.
  const keeping = decision.groups[1].members[0];
  withdraw(deps, keeping);
  const again = await call({
    action: 'publish',
    worksheetId: second.id,
    revision: deps.data.get('learningWorksheets/' + second.id).revision,
  });
  assert.equal(again.delivered.original, undefined);
  assert.equal(deps.data.get('learningDeliveries/' + keeping + '/items/' + lateId), undefined);
  assert.equal(
    deps.data.get('learningDeliveries/' + keeping + '/items/' + next.deliveryId).active,
    true,
  );
  const after = deps.data.get('learningCohorts/' + run.id);
  assert.deepEqual(groupLinks(after, keeping), []);
  assert.equal(after.decision.basic.includes(keeping), false);
});

// A small stand-in for the Admin SDK transaction used by the paper consent save.
function fakeFirestore(documents) {
  const ref = path => ({ path, id: path.split('/').at(-1) });
  const snap = path => ({
    id: path.split('/').at(-1),
    ref: ref(path),
    exists: documents.has(path),
    data: () => structuredClone(documents.get(path)),
  });
  const store = {
    doc: path => ref(path),
    collection: name => ({
      doc: id => ref(name + '/' + id),
      where: (field, op, value) => ({
        limit: () => ({ name, field, op, value }),
      }),
    }),
  };
  const writes = [];
  const tx = {
    async get(query) {
      assert.equal(query.op, 'array-contains');
      const docs = [...documents.keys()]
        .filter(path => path.startsWith(query.name + '/') && path.split('/').length === 2)
        .filter(path => documents.get(path)[query.field]?.includes(query.value))
        .map(snap);
      return { docs };
    },
    async getAll(...refs) {
      return refs.map(item => snap(item.path));
    },
    set(item, data) {
      writes.push({ path: item.path, data });
    },
  };
  return { store, tx, writes };
}

test('saving a form without 감정 학습지 활용 cleans every run that still links the student', async () => {
  const documents = new Map([
    ['learningCohorts/cohort-1', decided()],
    ['learningCohorts/cohort-2', { ...groupRun({ id: 'cohort-2' }), memberUids: ['x'] }],
    [
      'learningWorksheets/sheet-g1',
      { id: 'sheet-g1', deliveryId: 'delivery-g1', cohort: { kind: 'group', members: ['a', 'b'] } },
    ],
    [
      'learningWorksheets/sheet-g2',
      { id: 'sheet-g2', cohort: { kind: 'group', members: ['c', 'd'] } },
    ],
    [
      'learningWorksheets/sheet-basic',
      { id: 'sheet-basic', cohort: { kind: 'group', members: ['e', 'f'] } },
    ],
    // a already received the published group 1 worksheet; c has nothing yet.
    ['learningDeliveries/a/items/delivery-g1', { active: true }],
  ]);
  const { store, tx, writes } = fakeFirestore(documents);
  for (const write of await cohortWithdrawals(store, tx, ['a', 'c'])) tx.set(write.ref, write.data);
  const byPath = new Map(writes.map(write => [write.path, write.data]));
  assert.deepEqual([...byPath.keys()].sort(), [
    'learningCohorts/cohort-1',
    'learningWorksheets/sheet-g1',
    'learningWorksheets/sheet-g2',
  ]);
  const run = byPath.get('learningCohorts/cohort-1');
  assert.deepEqual(groupLinks(run, 'a'), []);
  assert.deepEqual(groupLinks(run, 'c'), []);
  // a keeps the copy already received; c gets the original at the next publish of this run.
  assert.deepEqual(run.decision.basic, ['e', 'f', 'c']);
  assert.deepEqual(run.late, ['c']);
  assert.deepEqual(byPath.get('learningWorksheets/sheet-g1').cohort.members, ['b']);
  assert.deepEqual(byPath.get('learningWorksheets/sheet-g2').cohort.members, ['d']);
  // A student linked to no run causes no write.
  assert.deepEqual(await cohortWithdrawals(store, tx, ['nobody']), []);
});
