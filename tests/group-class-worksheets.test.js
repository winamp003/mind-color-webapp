// 추가 기능 2: group and class emotion worksheets. Synthetic people only (memory server, mock
// proposal, mock AI 도움 단계 text). No real model call, Firebase or student data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createLearningWorksheetService } from '../server/learning-worksheet-core.mjs';
import { createMemoryWorksheetDependencies } from '../server/learning-worksheet-memory.mjs';
import { createAssistMockGenerator } from '../server/learning-assist-mock.mjs';
import { createCohortMockProvider } from '../server/learning-cohort-mock.mjs';
import { createCohortLiveProvider, assertCohortPayload } from '../server/learning-cohort-live.mjs';
import { cohortDemoData, COHORT_DEMO_CLASSES } from '../server/learning-cohort-demo-data.mjs';
import {
  COHORT_CARD_LABELS,
  COHORT_OTHER,
  COHORT_PRESETS,
  cohortGroupName,
  periodRange,
} from '../server/learning-cohort.mjs';
import { ASSIST_CHECKS_ALL, solarBase } from './fixtures/assist-worksheets.mjs';

// Thursday 2026-12-17, 12:00 Korea time.
const NOW = Date.parse('2026-12-17T03:00:00Z');
const HOMEROOM = Object.freeze({ uid: 'demo-teacher', role: 'teacher' });
const SUBJECT = Object.freeze({ uid: 'subject-teacher', role: 'teacher' });
const OUTSIDER = Object.freeze({ uid: 'outside-teacher', role: 'teacher' });
const CLASS3_HOMEROOM = Object.freeze({ uid: 'class3-homeroom', role: 'teacher' });
const C1 = 'demo-class-1',
  C3 = 'demo-class-3';
const MOOD_WORDS = ['밝고 들뜬 편', '차분한 편', '조금 지친 편', '여러 마음이 섞인 편'];
const code = value => error => error?.code === value;

function setup({ proposal = null } = {}) {
  const demo = cohortDemoData(NOW);
  const payloads = [];
  const mock = createCohortMockProvider();
  const deps = createMemoryWorksheetDependencies({
    now: () => NOW,
    mockProviderAllowed: true,
    identities: {
      homeroom: { ...HOMEROOM },
      subject: { ...SUBJECT },
      outsider: { ...OUTSIDER },
      class3: { ...CLASS3_HOMEROOM },
      ...demo.identities,
    },
    classes: Object.fromEntries(
      Object.entries(COHORT_DEMO_CLASSES).map(([id, room]) => [
        id,
        { ...room, status: 'active', consentEpoch: 0 },
      ]),
    ),
    members: {
      [C1]: { [HOMEROOM.uid]: { role: 'teacher', status: 'active' }, ...demo.members[C1] },
      [C3]: { [CLASS3_HOMEROOM.uid]: { role: 'teacher', status: 'active' }, ...demo.members[C3] },
    },
    documents: demo.documents,
    assignments: { [SUBJECT.uid]: { subjects: [{ subject: '전기전자', classIds: [C3] }] } },
    provider: { generateAssist: createAssistMockGenerator().generateAssist },
    cohortProvider: {
      mode: 'mock',
      async propose(payload) {
        payloads.push(structuredClone(payload));
        return proposal ? { value: proposal(payload) } : mock.propose(payload);
      },
    },
  });
  const service = createLearningWorksheetService(deps);
  const call = (body, who = HOMEROOM, classId = C1) =>
    service.execute(
      { ...(classId === null ? {} : { classId }), requestId: randomUUID(), ...body },
      who,
    );
  return { deps, service, call, payloads, demo };
}
const studentOf = (demo, uid) => demo.identities['cohort-demo-student:' + uid];
async function importAsset(call, who, classId) {
  const { asset } = await call(
    { action: 'import', kind: 'text', name: 'synthetic.txt', text: 'SYNTHETIC_ORIGINAL' },
    who,
    classId,
  );
  return asset;
}
function decisionFrom(view) {
  return {
    groups: view.proposal.groups.map((group, index) => ({
      id: group.id,
      name: '그룹 ' + (index + 1),
      members: [...group.members],
      preset: group.preset,
    })),
    basic: [],
  };
}
// Saves the full AI 도움 단계 setting for the preset, generates, applies, approves.
async function finish(call, sheet, who, classId) {
  const mutate = async (action, extra = {}) => {
    const result = await call(
      { action, worksheetId: sheet.id, revision: sheet.revision, ...extra },
      who,
      classId,
    );
    if (result.worksheet) sheet = result.worksheet;
    return result;
  };
  const preset = COHORT_PRESETS[sheet.cohort.preset];
  if (preset.mode === 'adapt') {
    await mutate('assist-config', {
      assist: {
        ...configOf(sheet.assist),
        purpose: 'practice',
        purposeConfirmed: true,
        designCriteriaAccepted: ['tone', 'worksheetTemplate', 'redesign'],
      },
    });
    if (preset.assistLevel === 6) {
      await mutate('assist-generate', { stage: 'outline' });
      await mutate('assist-outline', { decision: 'confirm' });
      await mutate('assist-generate', { stage: 'body' });
    } else await mutate('assist-generate');
    for (const op of sheet.assistWork.operations)
      if (op.status === 'pending')
        await mutate('assist-review', { operationId: op.id, decision: 'apply' });
      else if (op.status === 'held')
        await mutate('assist-review', { operationId: op.id, decision: 'keep' });
  }
  const approved = await mutate('approve', { checks: ASSIST_CHECKS_ALL });
  return { sheet, approved, mutate };
}
const strip = config => {
  const { setBy, setAt, ...rest } = config;
  return rest;
};
// The editable part of a stored AI 도움 단계 setting, as the teacher's form sends it.
const configOf = stored =>
  Object.fromEntries(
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

test('rooms: own class for the homeroom teacher, assigned classes only for a subject teacher', async () => {
  const { call } = setup();
  const own = await call({ action: 'cohort-rooms' }, HOMEROOM, null);
  assert.deepEqual(
    own.rooms.map(room => [room.id, room.duties]),
    [[C1, ['homeroom']]],
  );
  const subject = await call({ action: 'cohort-rooms' }, SUBJECT, null);
  assert.deepEqual(
    subject.rooms.map(room => [room.id, room.duties, room.subjects]),
    [[C3, ['subject'], ['전기전자']]],
  );
  assert.deepEqual((await call({ action: 'cohort-rooms' }, OUTSIDER, null)).rooms, []);
});

test('duty gating: subject teacher reaches group and class worksheets only, in assigned classes', async () => {
  const { call, demo } = setup();
  // Assigned class: allowed.
  const started = await call(
    { action: 'cohort-start', kind: 'class', period: 'week' },
    SUBJECT,
    C3,
  );
  assert.equal(started.cohort.duty, 'subject');
  // Not assigned, not a member: refused, before anything is read.
  for (const [who, classId] of [
    [SUBJECT, C1],
    [OUTSIDER, C1],
    [OUTSIDER, C3],
    [HOMEROOM, C3],
  ])
    await assert.rejects(
      () => call({ action: 'cohort-start', kind: 'class', period: 'week' }, who, classId),
      code('CLASS_ACCESS_REQUIRED'),
    );
  // A student never starts one.
  const student = studentOf(demo, 'demo-cohort-c01');
  await assert.rejects(
    () => call({ action: 'cohort-start', kind: 'class', period: 'week' }, student, C3),
    code('TEACHER_REQUIRED'),
  );
  // The subject teacher cannot make or open individual worksheets in the class.
  const asset = await importAsset(call, SUBJECT, C3);
  await assert.rejects(
    () =>
      call(
        {
          action: 'create',
          studentId: 'demo-cohort-c01',
          base: solarBase(asset),
          support: { teacherNeeds: '', preferences: [], useEmotion: false },
        },
        SUBJECT,
        C3,
      ),
    code('CLASS_ACCESS_REQUIRED'),
  );
  const ownAsset = await importAsset(call, CLASS3_HOMEROOM, C3);
  const individual = await call(
    {
      action: 'create',
      studentId: 'demo-cohort-c01',
      base: solarBase(ownAsset),
      support: { teacherNeeds: '', preferences: [], useEmotion: false },
    },
    CLASS3_HOMEROOM,
    C3,
  );
  await assert.rejects(
    () => call({ action: 'detail', worksheetId: individual.worksheet.id }, SUBJECT, C3),
    code('CLASS_ACCESS_REQUIRED'),
  );
  const list = await call({ action: 'list' }, SUBJECT, C3);
  assert.equal(list.worksheets.length, 0);
  assert.equal(list.cohorts.length, 1);
  // Another teacher's run stays closed.
  await assert.rejects(
    () => call({ action: 'cohort-detail', runId: started.cohort.id }, CLASS3_HOMEROOM, C3),
    code('COHORT_NOT_FOUND'),
  );
});

test('paper consent: only students with 감정 학습지 활용 are counted; the access log has no content', async () => {
  const { call, deps, payloads } = setup();
  const { cohort } = await call({ action: 'cohort-start', kind: 'class', period: 'week' });
  // 11 synthetic students + nothing else: 9 returned the item, 8 of them chose a card this week.
  assert.deepEqual(cohort.counts, { total: 11, consented: 9, included: 8, basic: 3 });
  assert.equal(cohort.sparse, false);
  const total = Object.fromEntries(cohort.distribution.map(row => [row.emotion, row.count]));
  // demo-cohort-a09 (item off, chose 기뻐요) and a10 (no form, chose 속상해요) are not counted.
  assert.equal(total['기뻐요'], 3);
  assert.equal(total['속상해요'], 2);
  assert.deepEqual(deps.accessLogs, [
    {
      actorUid: HOMEROOM.uid,
      duty: 'homeroom',
      action: 'worksheet-cohort',
      classId: C1,
      targetUid: null,
      count: 12,
    },
  ]);
  // Class payload: aggregated counts only.
  assert.equal(payloads.length, 1);
  assert.deepEqual(Object.keys(payloads[0]).sort(), [
    'counts',
    'kind',
    'period',
    'students',
    'version',
  ]);
  assert.equal(payloads[0].students, 8);
  const sent = JSON.stringify(payloads[0]);
  for (const secret of ['demo-cohort', '가상 학생', '가상 기록', '#a8bfcf', '가상 색', '1학년'])
    assert.equal(sent.includes(secret), false, secret);
  // The stored run keeps counts and membership by uid, never per-student emotion lists.
  const stored = deps.data.get('learningCohorts/' + cohort.id);
  assert.equal(JSON.stringify(stored).includes('가상 학생'), false);
  assert.equal('records' in stored, false);
});

test('group payload: pseudonyms and card labels only, mapped back on the server', async () => {
  const { call, payloads, deps } = setup();
  const result = await call({ action: 'cohort-start', kind: 'group', period: 'week' });
  const payload = payloads[0];
  assert.equal(payload.kind, 'group');
  assert.equal(payload.students.length, 8);
  for (const row of payload.students) {
    assert.match(row.id, /^S\d{2}$/);
    assert.deepEqual(Object.keys(row).sort(), ['emotions', 'id']);
    for (const entry of row.emotions) {
      assert.deepEqual(Object.keys(entry).sort(), ['count', 'emotion']);
      assert.ok([...COHORT_CARD_LABELS, COHORT_OTHER].includes(entry.emotion), entry.emotion);
    }
  }
  const sent = JSON.stringify(payload);
  for (const secret of ['demo-cohort', '가상 학생', '가상 기록', '#a8bfcf', '학년'])
    assert.equal(sent.includes(secret), false, secret);
  const { cohort, roster } = result;
  assert.equal(cohort.proposal.origin, 'mock');
  const placed = cohort.proposal.groups.flatMap(group => group.members).sort();
  assert.deepEqual(placed, [...cohort.members.included].sort());
  // The three students who cannot be placed by emotion stay out of every group. Only their
  // basic-worksheet membership is answered and stored, never why (consent status stays unsaid).
  assert.deepEqual([...cohort.members.basic].sort(), [
    'demo-cohort-a09',
    'demo-cohort-a10',
    'demo-cohort-a11',
  ]);
  const stored = deps.data.get('learningCohorts/' + cohort.id);
  for (const value of [result, stored]) {
    const text = JSON.stringify(value);
    for (const word of ['reason', 'no-consent', 'no-record', 'consent"', 'record"'])
      assert.equal(text.includes(word), false, word);
  }
  assert.ok(stored.members.basic.every(uid => typeof uid === 'string'));
  // Names come back for the teacher's editor only, read fresh.
  assert.equal(roster.length, 11);
  assert.ok(roster.every(row => row.name.startsWith('가상 학생')));
});

test('sparse records: no AI call and the class mood is not described', async () => {
  const { call, deps, payloads } = setup();
  for (const uid of ['a01', 'a02', 'a03', 'a04', 'a05'])
    deps.data.delete('paperConsents/demo-cohort-' + uid);
  const { cohort } = await call({ action: 'cohort-start', kind: 'class', period: 'week' });
  assert.equal(cohort.sparse, true);
  assert.equal(cohort.proposalCode, 'TOO_FEW_RECORDS');
  assert.equal(cohort.proposal, null);
  assert.equal(payloads.length, 0);
});

test('teacher decides: edits are marked, the AI proposal is kept apart, nobody is placed without consent', async () => {
  const { call, deps } = setup();
  const started = await call({ action: 'cohort-start', kind: 'group', period: 'week' });
  const view = started.cohort;
  const asset = await importAsset(call, HOMEROOM, C1);
  const decision = decisionFrom(view);
  // A student without the paper consent item can never be put in a group.
  const sneak = structuredClone(decision);
  sneak.groups[0].members.push('demo-cohort-a09');
  await assert.rejects(
    () =>
      call({
        action: 'cohort-create',
        runId: view.id,
        revision: view.revision,
        decision: sneak,
        base: solarBase(asset),
      }),
    code('COHORT_MEMBER_NOT_ALLOWED'),
  );
  // Group names stay neutral: no emotion word, no student name.
  for (const name of ['기쁜 그룹', '속상해요 모둠', '가상 학생 1 팀'])
    assert.throws(
      () => cohortGroupName(name, 0, ['가상 학생 1']),
      code('COHORT_GROUP_NAME_INVALID'),
    );
  assert.equal(cohortGroupName('', 1), '그룹 2');
  // Move one student to another group, rename a group, change a preset, move one to basic.
  const edited = structuredClone(decision);
  const moved = edited.groups[0].members.pop();
  edited.groups[1].members.push(moved);
  edited.groups[1].name = '별빛';
  edited.groups[1].preset = 'mission';
  const toBasic = edited.groups[1].members.shift();
  edited.basic.push(toBasic);
  const created = await call({
    action: 'cohort-create',
    runId: view.id,
    revision: view.revision,
    decision: edited,
    base: solarBase(asset),
  });
  const run = deps.data.get('learningCohorts/' + view.id);
  assert.deepEqual(run.proposal, view.proposal, 'the AI proposal is stored as it was');
  assert.equal(run.decision.edits.source, 'ai-reviewed');
  assert.deepEqual(
    run.decision.edits.groups.map(g => [g.id, g.members, g.preset, g.name]),
    [
      ['g1', true, false, false],
      ['g2', true, true, true],
      ...edited.groups.slice(2).map(g => [g.id, false, false, false]),
    ],
  );
  assert.equal(run.decision.edits.movedToBasic, 1);
  // Basic worksheet: moved student + the three who could not be placed, kept as the original.
  const basic = created.cohort.worksheets.find(row => row.groupId === 'basic');
  assert.equal(basic.members, 4);
  assert.equal(basic.preset, 'original');
  assert.equal(created.cohort.worksheets.length, edited.groups.length + 1);
  // Once worksheets exist the groups stay as decided.
  await assert.rejects(
    () =>
      call({
        action: 'cohort-create',
        runId: view.id,
        revision: created.cohort.revision,
        decision: edited,
        base: solarBase(asset),
      }),
    code('COHORT_LOCKED'),
  );
  // The basic worksheet cannot be adapted.
  const basicSheet = deps.data.get('learningWorksheets/' + basic.id);
  await assert.rejects(
    () =>
      call({
        action: 'assist-config',
        worksheetId: basic.id,
        revision: basicSheet.revision,
        assist: {
          ...strip(COHORT_PRESETS.friendly),
          schemaVersion: 2,
          audience: 'group',
          purpose: 'practice',
          purposeConfirmed: true,
          targetItemIds: ['Q1', 'Q2'],
          lockedTextItemIds: [],
          extraOperations: [],
          designCriteriaAccepted: [],
        },
      }),
    code('COHORT_BASIC_ORIGINAL'),
  );
});

test('class decision: the teacher may change the mood memo and form or skip AI entirely', async () => {
  const { call, deps, payloads } = setup();
  const noAi = await call({ action: 'cohort-start', kind: 'class', period: 'week', useAi: false });
  assert.equal(noAi.cohort.proposalCode, 'TEACHER_ONLY');
  assert.equal(payloads.length, 0);
  const withAi = await call({ action: 'cohort-start', kind: 'class', period: 'week' });
  const ai = withAi.cohort.proposal.class;
  assert.ok(MOOD_WORDS.includes(ai.moodLabel));
  assert.doesNotMatch(ai.summary, /\d/);
  const asset = await importAsset(call, HOMEROOM, C1);
  await call({
    action: 'cohort-create',
    runId: withAi.cohort.id,
    revision: withAi.cohort.revision,
    decision: { moodLabel: '수업 전 차분함', preset: 'activity-card' },
    base: solarBase(asset),
  });
  const run = deps.data.get('learningCohorts/' + withAi.cohort.id);
  assert.deepEqual(run.decision.edits, { source: 'ai-reviewed', moodLabel: true, preset: true });
  assert.equal(run.proposal.class.moodLabel, ai.moodLabel);
});

test('fairness, delivery and student copies: same tasks and points, no emotion or group reason', async () => {
  const { call, deps, demo } = setup();
  const asset = await importAsset(call, HOMEROOM, C1);
  const original = solarBase(asset);
  const forbiddenWords = [
    ...COHORT_CARD_LABELS,
    COHORT_OTHER,
    ...MOOD_WORDS,
    '별빛',
    '그룹',
    '모둠',
    '기본 학습지',
    '학급 전체',
    'cohort',
    '감정',
    '분위기',
    '가상 학생',
  ];
  const group = await call({ action: 'cohort-start', kind: 'group', period: 'week' });
  const decision = decisionFrom(group.cohort);
  decision.groups[0].name = '별빛';
  // Cover several presets: tone (level 1), template (level 5) and redesign (level 6).
  const presets = ['friendly', 'activity-card', 'discussion', 'case-analysis', 'gentle', 'mission'];
  decision.groups.forEach((g, i) => (g.preset = presets[i % presets.length]));
  const created = await call({
    action: 'cohort-create',
    runId: group.cohort.id,
    revision: group.cohort.revision,
    decision,
    base: original,
  });
  const klass = await call({ action: 'cohort-start', kind: 'class', period: 'week' });
  const classCreated = await call({
    action: 'cohort-create',
    runId: klass.cohort.id,
    revision: klass.cohort.revision,
    decision: { moodLabel: '', preset: 'compare-table' },
    base: original,
  });
  const rows = [...created.cohort.worksheets, ...classCreated.cohort.worksheets];
  const delivered = new Map();
  for (const row of rows) {
    const sheet = deps.data.get('learningWorksheets/' + row.id);
    const { approved, mutate } = await finish(call, sheet, HOMEROOM, C1);
    const copy = approved.publicVersion ?? (await mutate('detail')).publicVersion;
    // Fairness: same item IDs, points, fixed content as the original. Difficulty is not lowered.
    assert.deepEqual(
      copy.items.map(item => [item.id, item.points]),
      original.items.map(item => [item.id, item.points]),
      row.name,
    );
    for (const [key, value] of Object.entries(original.fixed))
      if (key !== 'assessmentCriteria') assert.equal(copy.fixed[key], value, key);
    const published = await mutate('publish');
    delivered.set(row.groupId, published.delivered);
    // The student copy says nothing about emotions, groups or the reason for the group.
    const text = JSON.stringify(copy);
    for (const word of forbiddenWords)
      if (!JSON.stringify(original).includes(word))
        assert.equal(text.includes(word), false, row.name + ': ' + word);
  }
  // The class worksheet goes to every active student of the class, consent or not.
  assert.equal(delivered.get('class').count, 11);
  // Groups go to their members; the basic worksheet to everyone not placed by emotion.
  const groupTotal = created.cohort.worksheets
    .filter(row => row.groupId !== 'basic')
    .reduce((sum, row) => sum + delivered.get(row.groupId).count, 0);
  assert.equal(groupTotal, 8);
  assert.equal(delivered.get('basic').count, 3);
  // A student sees the delivered copy without any group or emotion information.
  const student = studentOf(demo, group.cohort.members.included[0]);
  const list = await call({ action: 'student-list' }, student, C1);
  assert.equal(list.deliveries.length >= 2, true);
  for (const item of list.deliveries) {
    const detail = await call({ action: 'student-detail', deliveryId: item.id }, student, C1);
    const text = JSON.stringify(detail);
    for (const word of forbiddenWords)
      if (!JSON.stringify(original).includes(word))
        assert.equal(text.includes(word), false, 'student detail: ' + word);
  }
});

test('student PDF and PPTX text carry no emotion word or group name', async () => {
  const { call, deps, demo } = setup();
  const { renderWorksheetPdf } = await import('../server/worksheet-pdf.mjs');
  const { renderWorksheetPptx } = await import('../server/worksheet-pptx.mjs');
  const { inflateRawSync } = await import('node:zlib');
  const asset = await importAsset(call, HOMEROOM, C1);
  const group = await call({ action: 'cohort-start', kind: 'group', period: 'week' });
  const decision = decisionFrom(group.cohort);
  decision.groups[0].name = '별빛';
  decision.groups[0].preset = 'slides';
  const created = await call({
    action: 'cohort-create',
    runId: group.cohort.id,
    revision: group.cohort.revision,
    decision,
    base: solarBase(asset),
  });
  const row = created.cohort.worksheets.find(item => item.groupId === 'g1');
  const { approved, mutate } = await finish(
    call,
    deps.data.get('learningWorksheets/' + row.id),
    HOMEROOM,
    C1,
  );
  await mutate('publish');
  const banned = [...COHORT_CARD_LABELS, COHORT_OTHER, ...MOOD_WORDS, '별빛', '그룹'];
  // PPTX: every XML part of the slide file.
  const pptx = await renderWorksheetPptx(approved.publicVersion);
  const zip = Buffer.from(pptx.bytes);
  let xml = '';
  for (let at = 0; at < zip.length - 30;) {
    if (zip.readUInt32LE(at) !== 0x04034b50) break;
    const method = zip.readUInt16LE(at + 8),
      size = zip.readUInt32LE(at + 18),
      nameLength = zip.readUInt16LE(at + 26),
      extra = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength + extra;
    const data = zip.subarray(start, start + size);
    if (name.endsWith('.xml')) xml += (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    at = start + size;
  }
  assert.ok(xml.length > 1000, 'slide XML was read');
  for (const word of banned) assert.equal(xml.includes(word), false, 'pptx: ' + word);
  // PDF: the student's delivered copy, rendered from exactly what the student receives.
  const student = studentOf(demo, decision.groups[0].members[0]);
  const list = await call({ action: 'student-list' }, student, C1);
  const detail = await call(
    { action: 'student-pdf', deliveryId: list.deliveries[0].id },
    student,
    C1,
  );
  const pdf = await renderWorksheetPdf(detail.publicVersion);
  assert.ok(pdf.bytes.length > 1000);
  // The PDF embeds a subset font, so check the input text that was laid out.
  const laidOut = JSON.stringify(detail.publicVersion);
  for (const word of banned) assert.equal(laidOut.includes(word), false, 'pdf input: ' + word);
});

test('proposal providers: the mock is labelled, the live adapter is off unless enabled', async () => {
  const mock = createCohortMockProvider();
  assert.equal(mock.mode, 'mock');
  const sample = {
    version: 'cohort-v1',
    kind: 'class',
    period: 'week',
    students: 6,
    counts: [
      { emotion: '기뻐요', count: 4, students: 4 },
      { emotion: '편안해요', count: 2, students: 2 },
    ],
  };
  const proposed = await mock.propose(sample);
  assert.equal(proposed.value.reviewCode, 'NONE');
  const fetchCalls = [];
  const fetchImpl = async (url, init) => {
    fetchCalls.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  reviewCode: 'NONE',
                  moodLabel: '밝은 편',
                  summary: '기뻐요를 고른 학생이 많아요.',
                  preset: 'activity-card',
                }),
              },
            ],
          },
        ],
        usage: { input_tokens: 10, output_tokens: 10 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const off = createCohortLiveProvider({
    env: { OPENAI_API_KEY: 'test-only', OPENAI_MODEL: 'gpt-6-luna' },
    fetchImpl,
  });
  assert.equal(off.ready, false);
  const on = createCohortLiveProvider({
    env: {
      OPENAI_API_KEY: 'test-only',
      OPENAI_MODEL: 'gpt-6-luna',
      LEARNING_COHORT_AI_ENABLED: 'true',
    },
    fetchImpl,
  });
  assert.equal(on.ready, true);
  const out = await on.propose(sample);
  assert.equal(out.value.moodLabel, '밝은 편');
  assert.equal(fetchCalls.length, 1);
  const body = JSON.stringify(fetchCalls[0]);
  assert.equal(body.includes('test-only'), false);
  // Anything other than labels, counts and pseudonyms is refused before sending.
  assert.throws(
    () => assertCohortPayload({ ...sample, students: [{ id: 'S01', name: '가상 학생' }] }),
    code('LEARNING_PRIVATE_INPUT'),
  );
  // The memory server never treats a mock as live AI.
  const { call } = setup();
  const result = await call({ action: 'cohort-start', kind: 'class', period: 'today' });
  assert.equal(result.cohort.proposal?.origin ?? 'mock', 'mock');
});

test('a provider that is not a labelled mock is never called while live AI is off', async () => {
  const demo = cohortDemoData(NOW);
  let called = 0;
  const deps = createMemoryWorksheetDependencies({
    now: () => NOW,
    mockProviderAllowed: true,
    identities: { homeroom: { ...HOMEROOM }, ...demo.identities },
    classes: { [C1]: { ...COHORT_DEMO_CLASSES[C1], status: 'active', consentEpoch: 0 } },
    members: {
      [C1]: { [HOMEROOM.uid]: { role: 'teacher', status: 'active' }, ...demo.members[C1] },
    },
    documents: demo.documents,
    cohortProvider: {
      mode: 'live',
      trustedLive: true,
      ready: true,
      async propose() {
        called++;
        return { value: null };
      },
    },
  });
  const service = createLearningWorksheetService(deps);
  const { cohort } = await service.execute(
    { action: 'cohort-start', classId: C1, requestId: randomUUID(), kind: 'class', period: 'week' },
    HOMEROOM,
  );
  assert.equal(cohort.proposalCode, 'AI_NOT_CONFIGURED');
  assert.equal(called, 0);
});

test('period range: today and Monday to today in Korea time', () => {
  assert.deepEqual(periodRange('today', NOW), { from: '2026-12-17', to: '2026-12-17' });
  assert.deepEqual(periodRange('week', NOW), { from: '2026-12-14', to: '2026-12-17' });
});
