// 추가 기능 3 — 우수 작성자·우수 학급 선정 server (server/excellence-core.mjs) and its AI adapters.
// Synthetic people only. No network: the live adapter is checked with a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DATE_ONLY,
  FEATURE_FIELDS,
  TEXT_FIELDS,
  createExcellenceHandler,
  excellenceInput,
  handleExcellence,
} from '../server/excellence-core.mjs';
import {
  DEFAULT_MODEL,
  LIVE_TIMEOUT_MS,
  createLiveExcellenceProvider,
  createMockExcellenceProvider,
  outputTokenCap,
} from '../server/excellence-ai.mjs';
import { dailyCallLimit, excellenceProvider } from '../server/excellence-firebase.mjs';
import { ClassManagementError } from '../server/class-management-core.mjs';
import { SELECTION_LIMITS, aiBatchSize, recordFeatures } from '../src/excellence-rules.js';
import { createExcellenceController } from '../src/excellence.js';
import { decodeRecordContent } from '../src/domain.js';

const now = Date.UTC(2026, 11, 20, 3); // 2026-12-20 12:00 KST, 2026학년도 2학기
const teacher = { identity: { uid: 'temp-1' }, role: 'teacher' };
const admin = { identity: { uid: 'admin-1' }, role: 'admin' };
const period = { startsOn: '2026-12-18', endsOn: '2026-12-31' };
const consent = (aiEvaluation, schoolYear = 2026) => ({
  schoolYear,
  receivedOn: schoolYear + '-03-02',
  items: {
    homeroomRead: false,
    subjectEmotion: false,
    aiEvaluation,
    emotionWorksheet: false,
  },
});
const classes = [
  { id: 'c1', name: '가상 1학년 1반', grade: 10, section: '1', status: 'active' },
  { id: 'c2', name: '가상 2학년 1반', grade: 11, section: '1', status: 'active' },
  { id: 'c3', name: '가상 종료 학급', grade: 11, section: '2', status: 'inactive' },
];
const roster = {
  c1: [
    { uid: 's1', name: '김가상', label: '1학년 1반 1번' },
    { uid: 's2', name: '박예시', label: '1학년 1반 2번' },
    { uid: 's3', name: '이샘플', label: '1학년 1반 3번' },
  ],
  c2: [
    { uid: 's4', name: '최모의', label: '2학년 1반 1번' },
    // Listed in two active classes: counts once, in the first one.
    { uid: 's1', name: '김가상', label: '1학년 1반 1번' },
  ],
  c3: [{ uid: 's9', name: '정종료', label: '' }],
};
const stored = {
  s1: [
    {
      date: '2026-12-01',
      title: '친구를 도운 날',
      body: '박예시가 힘들어해서 먼저 다가가 도움을 주었다. 20315 김가상 010-1234-5678',
      color: '#A8BFCF',
      colorName: '하늘',
      emotions: ['속상해요', '내가 쓴 감정'],
    },
    {
      date: '2026-12-01',
      title: '두 번째',
      body: '꾸준히 노력했다',
      color: '#E0C57D',
      colorName: '노랑',
      emotions: ['기뻐요'],
    },
  ],
  s2: [
    {
      date: '2026-12-02',
      title: '비밀 제목',
      body: '비공개 본문인데 꾸준히 노력한 이야기',
      color: '#112233',
      colorName: '남색',
      emotions: ['편안해요'],
    },
  ],
  s3: [],
  s4: [
    {
      date: '2026-12-03',
      title: '',
      body: '친구에게 도움을 주고 꾸준히 연습했다',
      color: '#445566',
      colorName: '회색',
      emotions: ['설레요'],
    },
  ],
  s9: [{ date: '2026-12-04', title: '종료 학급', body: '읽히면 안 됨', color: '#000000' }],
};

function fixture({
  tempAdmin = period,
  consents = { s1: consent(true), s2: consent(false), s4: consent(true) },
  ai = 'mock',
  aiAnswer,
} = {}) {
  const calls = {
    logs: [],
    reads: [],
    rosters: [],
    ai: [],
    order: [],
    saved: [],
    reserved: 0,
    classes: 0,
  };
  const mock = createMockExcellenceProvider();
  const deps = {
    now: () => now,
    assignment: async () => ({ subjects: [], counselor: false, tempAdmin }),
    classes: async () => {
      calls.classes++;
      return classes;
    },
    classStudents: async id => {
      calls.rosters.push(id);
      return roster[id] || [];
    },
    schoolNames: async () => ['김가상', '박예시', '이샘플', '최모의', '정종료', '가상 선생님'],
    paperConsents: async uids =>
      new Map(uids.filter(uid => consents[uid]).map(uid => [uid, consents[uid]])),
    records: async (uid, range, fields, limit) => {
      calls.reads.push({ uid, range, fields, limit });
      return (stored[uid] || [])
        .filter(record => record.date >= range.from && record.date <= range.to)
        .slice(0, limit)
        .map(record =>
          Object.fromEntries(fields.filter(key => key in record).map(key => [key, record[key]])),
        );
    },
    reflectionCount: async uid => (uid === 's1' ? 2 : 0),
    reflectionTexts: async uid =>
      uid === 's4' ? [{ text: '한 달 동안 최모의는 꾸준히 연습했다' }] : [],
    log: async entry => {
      calls.order.push('log');
      calls.logs.push(entry);
    },
    reserveCall: async () => {
      calls.order.push('reserve');
      calls.reserved++;
    },
    randomInt: () => 0,
    ai:
      ai === null
        ? null
        : {
            kind: ai,
            async recommend(payload) {
              calls.order.push('ai');
              calls.ai.push(JSON.parse(JSON.stringify(payload)));
              if (aiAnswer) return aiAnswer(payload);
              const answer = await mock.recommend(payload);
              return ai === 'live'
                ? { ...answer, usage: { inputTokens: 100, cachedTokens: 0, outputTokens: 20 } }
                : answer;
            },
          },
    selections: async () =>
      calls.saved
        .filter(item => item.selected)
        .map(({ key, actorUid, limits, selected, ...item }) => ({
          ...item,
          selectedBy: actorUid,
          selectedAt: null,
        })),
    saveSelection: async (key, entry) => {
      calls.saved.push({ key, ...entry });
    },
    rosterNames: async () => uid =>
      ({ s1: '김가상', s4: '최모의', 'temp-1': '가상 선생님' })[uid] || '',
  };
  return { deps, calls };
}
const failsWith = async (promise, status, code) => {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof ClassManagementError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    return true;
  });
};
const recommendBody = (criteria = ['친구 도움', '꾸준 노력'], extra = {}) => ({
  action: 'recommend',
  criteria,
  classId: 'c1',
  uids: ['s1', 's2', 's3'],
  ...extra,
});

test('requests are checked strictly before any account read', () => {
  const ok = body => assert.equal(excellenceInput(body), body);
  const bad = body => assert.throws(() => excellenceInput(body), { code: 'INVALID_REQUEST' });
  ok({ action: 'overview' });
  ok({ action: 'overview-class', classId: 'c1' });
  ok({ action: 'selections' });
  ok(recommendBody());
  ok({ action: 'select', kind: 'student', classId: 'c1', uid: 's1', selected: true, note: '메모' });
  ok({ action: 'select', kind: 'class', classId: 'c1', selected: false });
  bad(null);
  bad([]);
  bad({ action: 'comments' });
  bad({ action: 'overview', extra: 1 });
  bad({ action: 'overview-class' });
  bad({ action: 'overview-class', classId: '../c1' });
  bad(recommendBody('기준'));
  bad(recommendBody(Array(11).fill('기준')));
  bad(recommendBody(undefined, { uids: [] }));
  bad(recommendBody(undefined, { uids: ['s1', 's1'] }));
  bad(recommendBody(undefined, { uids: Array.from({ length: 11 }, (_, i) => 'u' + i) }));
  bad(recommendBody(undefined, { uids: 's1' }));
  bad(recommendBody(undefined, { classId: undefined }));
  bad(recommendBody(undefined, { grade: 1 }));
  bad({ action: 'select', kind: 'school', classId: 'c1', selected: true });
  bad({ action: 'select', kind: 'student', classId: 'c1', selected: true });
  bad({ action: 'select', kind: 'class', classId: 'c1', uid: 's1', selected: true });
  bad({ action: 'select', kind: 'class', classId: '../c1', selected: true });
  bad({ action: 'select', kind: 'class', classId: 'c1', selected: 'yes' });
  bad({ action: 'select', kind: 'class', classId: 'c1', selected: true, note: '가'.repeat(101) });
});

test('without a running temporary administrator period nothing is read or logged', async () => {
  for (const [tempAdmin, code] of [
    [null, 'NOT_TEMP_ADMIN'],
    [{ startsOn: '2026-12-01', endsOn: '2026-12-19' }, 'PERIOD_CLOSED'],
    [{ startsOn: '2026-12-21', endsOn: '2026-12-31' }, 'PERIOD_CLOSED'],
  ])
    for (const body of [
      { action: 'overview' },
      { action: 'overview-class', classId: 'c1' },
      recommendBody(),
      { action: 'selections' },
      { action: 'select', kind: 'class', classId: 'c1', selected: true },
    ]) {
      const { deps, calls } = fixture({ tempAdmin });
      await failsWith(handleExcellence(deps, teacher, body), 403, code);
      assert.equal(calls.classes, 0);
      assert.deepEqual(
        [calls.reads, calls.logs, calls.ai, calls.saved, calls.rosters],
        [[], [], [], [], []],
      );
    }
  // The first and the last day of the period count (Korea time).
  for (const tempAdmin of [
    { startsOn: '2026-12-20', endsOn: '2026-12-31' },
    { startsOn: '2026-12-01', endsOn: '2026-12-20' },
  ]) {
    const { deps } = fixture({ tempAdmin });
    const part = await handleExcellence(deps, teacher, { action: 'overview-class', classId: 'c1' });
    assert.equal(part.rows.length, 3);
  }
});

test('an administrator only reads the saved result', async () => {
  const { deps, calls } = fixture({ tempAdmin: null });
  for (const body of [
    { action: 'overview' },
    { action: 'overview-class', classId: 'c1' },
    recommendBody(),
    { action: 'select', kind: 'class', classId: 'c1', selected: true },
  ])
    await failsWith(handleExcellence(deps, admin, body), 403, 'NOT_TEMP_ADMIN');
  assert.deepEqual([calls.reads, calls.logs, calls.ai, calls.saved], [[], [], [], []]);
  const result = await handleExcellence(deps, admin, { action: 'selections' });
  assert.equal(result.semester.key, '2026-2');
  assert.deepEqual(result.items, []);
});

test('the class list reads no student data', async () => {
  const { deps, calls } = fixture();
  const result = await handleExcellence(deps, teacher, { action: 'overview' });
  assert.deepEqual(result, {
    period,
    semester: {
      key: '2026-2',
      label: '2026학년도 2학기',
      from: '2026-09-01',
      to: '2027-02-28',
      today: '2026-12-20',
    },
    range: { from: '2026-09-01', to: '2026-12-20' },
    seesAll: true,
    ai: 'mock',
    classes: [
      { id: 'c1', name: '가상 1학년 1반', grade: 10, section: '1' },
      { id: 'c2', name: '가상 2학년 1반', grade: 11, section: '1' },
    ],
  });
  assert.deepEqual([calls.rosters, calls.reads, calls.logs], [[], [], []]);
});

test('numbers for one class: every active student is named (D5), with features only', async () => {
  const { deps, calls } = fixture({ consents: { s2: consent(true) } });
  const result = await handleExcellence(deps, teacher, { action: 'overview-class', classId: 'c1' });
  assert.equal(result.classId, 'c1');
  // Students without any paper consent are still named and counted.
  assert.deepEqual(
    result.rows.map(row => [row.uid, row.name, row.named, row.ai, row.stats.records]),
    [
      ['s1', '김가상', true, false, 2],
      ['s2', '박예시', true, true, 1],
      ['s3', '이샘플', true, false, 0],
    ],
  );
  assert.deepEqual(result.rows[0].stats, {
    records: 2,
    activeDays: 1,
    features: {
      color: 2,
      emotionCard: 2,
      emotionWord: 1,
      writing: 2,
      mindSummary: 0,
      reflection: 2,
    },
    kinds: 5,
    uses: 9,
  });
  // One class per request: its roster only, the feature fields only.
  assert.deepEqual(calls.rosters, ['c1']);
  assert.deepEqual(
    calls.reads.map(read => read.uid),
    ['s1', 's2', 's3'],
  );
  assert.ok(calls.reads.every(read => read.fields === FEATURE_FIELDS && read.limit === 400));
  // No written text, colour or emotion word leaves the server in the numbers.
  const text = JSON.stringify(result);
  for (const leak of [
    '비밀 제목',
    '비공개 본문',
    '#112233',
    '하늘',
    '속상해요',
    '기뻐요',
    '편안해요',
  ])
    assert.equal(text.includes(leak), false, leak);
  assert.deepEqual(calls.logs, [
    {
      actorUid: 'temp-1',
      duty: 'temp-admin',
      action: 'excellence-overview',
      classId: 'c1',
      targetUid: null,
      count: 3,
    },
  ]);
  // An ended class is refused before anything is read.
  const closed = fixture();
  await failsWith(
    handleExcellence(closed.deps, teacher, { action: 'overview-class', classId: 'c3' }),
    404,
    'CLASS_NOT_FOUND',
  );
  assert.deepEqual([closed.calls.rosters, closed.calls.reads, closed.calls.logs], [[], [], []]);
});

test('AI request: only this year’s AI 평가 활용 students of the class, pseudonymous and scrubbed', async () => {
  const { deps, calls } = fixture({
    consents: { s1: consent(true), s2: consent(false), s3: consent(true), s4: consent(true) },
  });
  // s4 is not in c1 and s9 does not exist: both skipped, never read or sent.
  const result = await handleExcellence(
    deps,
    teacher,
    recommendBody(undefined, { uids: ['s1', 's2', 's3', 's4', 's9'] }),
  );
  // s2 has no AI consent, s3 wrote nothing.
  assert.deepEqual([result.skipped, result.noText, result.failed], [3, 1, 0]);
  assert.deepEqual(
    result.fits.map(row => row.uid),
    ['s1'],
  );
  assert.deepEqual(
    result.fits[0].fits.map(fit => fit.level),
    ['strong', 'strong'],
  );
  assert.deepEqual(
    calls.reads.map(read => read.uid),
    ['s1', 's3'],
  );
  assert.equal(calls.ai.length, 1);
  const payload = JSON.stringify(calls.ai[0]);
  assert.deepEqual(Object.keys(calls.ai[0]).sort(), ['criteria', 'items']);
  assert.deepEqual(
    calls.ai[0].items.map(item => item.id),
    ['S001'],
  );
  for (const leak of [
    's1',
    'temp-1',
    '김가상',
    '박예시',
    '최모의',
    '가상 1학년 1반',
    '1학년 1반 1번',
    'c1',
    '20315',
    '010-1234-5678',
    '#A8BFCF',
    '속상해요',
    '비공개 본문',
  ])
    assert.equal(payload.includes(leak), false, leak);
  assert.match(payload, /○○가 힘들어해서/);
  // Text fields only, at most 30 records per student.
  assert.ok(calls.reads.every(read => read.fields === TEXT_FIELDS && read.limit === 30));
  // Logged before any text is sent, with the class and the count only.
  assert.deepEqual(calls.order, ['log', 'ai']);
  assert.deepEqual(calls.logs, [
    {
      actorUid: 'temp-1',
      duty: 'temp-admin',
      action: 'excellence-recommend',
      classId: 'c1',
      targetUid: null,
      count: 1,
    },
  ]);
  assert.equal(result.provider, 'mock');
  assert.equal(result.usage, null);
  assert.equal(calls.reserved, 0);
});

test('AI request: a name from another class is scrubbed too', async () => {
  const { deps, calls } = fixture();
  const result = await handleExcellence(
    deps,
    teacher,
    recommendBody(undefined, { classId: 'c2', uids: ['s4'] }),
  );
  assert.deepEqual(
    result.fits.map(row => row.uid),
    ['s4'],
  );
  // The reflection note names 최모의 (this class) and the record names nobody else here, but
  // every registered name of the school is scrubbed, not only this class.
  const payload = JSON.stringify(calls.ai[0]);
  for (const name of ['최모의', '박예시']) assert.equal(payload.includes(name), false, name);
});

test('AI request size: fewer students when there are more criteria, so it ends in time', async () => {
  const uids = Array.from({ length: 10 }, (_, index) => 'u' + index);
  assert.deepEqual(
    [1, 3, 5, 10].map(count => aiBatchSize(count)),
    [10, 4, 2, 1],
  );
  const { deps, calls } = fixture();
  await failsWith(
    handleExcellence(deps, teacher, {
      action: 'recommend',
      criteria: ['기준 하나', '기준 둘', '기준 셋'],
      classId: 'c1',
      uids: uids.slice(0, 7),
    }),
    400,
    'INVALID_REQUEST',
  );
  assert.deepEqual([calls.rosters, calls.reads], [[], []]);
  // The live answer cap follows the same budget.
  assert.equal(outputTokenCap(4, 3), 200 + 4 * 3 * 45);
  for (const count of [1, 3, 5, 10]) assert.ok(outputTokenCap(aiBatchSize(count), count) <= 800);
  assert.ok(LIVE_TIMEOUT_MS <= 7000);
});

test('AI request stops early: off, bad criteria, daily limit, unusable answers', async () => {
  {
    const { deps, calls } = fixture({ ai: null });
    await failsWith(
      handleExcellence(deps, teacher, recommendBody()),
      503,
      'EXCELLENCE_AI_UNAVAILABLE',
    );
    assert.deepEqual([calls.reads, calls.logs], [[], []]);
  }
  for (const [criteria, code] of [
    [['긍정적인 감정이 많은 글'], 'CRITERION_NOT_ALLOWED'],
    [['', ''], 'CRITERIA_REQUIRED'],
    [['가'], 'CRITERION_TOO_SHORT'],
  ]) {
    const { deps, calls } = fixture();
    await failsWith(handleExcellence(deps, teacher, recommendBody(criteria)), 400, code);
    assert.deepEqual([calls.reads, calls.logs, calls.ai], [[], [], []]);
  }
  {
    // The live adapter reserves one request of the school's daily limit before sending.
    const { deps, calls } = fixture({ ai: 'live' });
    const result = await handleExcellence(deps, teacher, recommendBody());
    assert.equal(calls.reserved, 1);
    assert.deepEqual(calls.order, ['reserve', 'log', 'ai']);
    assert.equal(result.provider, 'live');
    assert.deepEqual(result.usage, { inputTokens: 100, cachedTokens: 0, outputTokens: 20 });
  }
  {
    const { deps, calls } = fixture({ ai: 'live' });
    deps.reserveCall = async () => {
      throw new ClassManagementError(429, 'EXCELLENCE_AI_DAILY_LIMIT');
    };
    await failsWith(
      handleExcellence(deps, teacher, recommendBody()),
      429,
      'EXCELLENCE_AI_DAILY_LIMIT',
    );
    assert.deepEqual([calls.logs, calls.ai], [[], []]);
  }
  {
    // Nobody to send: no reservation, no log, no AI call.
    const { deps, calls } = fixture({ ai: 'live' });
    const result = await handleExcellence(
      deps,
      teacher,
      recommendBody(undefined, { uids: ['s2'] }),
    );
    assert.deepEqual([result.skipped, result.fits.length], [1, 0]);
    assert.deepEqual([calls.reserved, calls.logs, calls.ai], [0, [], []]);
  }
  {
    // An answer that is not JSON counts every student of the request as failed.
    const { deps } = fixture({ aiAnswer: async () => ({ output: 'not json', usage: null }) });
    const result = await handleExcellence(deps, teacher, recommendBody());
    assert.deepEqual([result.fits.length, result.failed], [0, 1]);
  }
  {
    const { deps } = fixture({
      aiAnswer: async () => {
        throw new Error('upstream said something');
      },
    });
    await failsWith(handleExcellence(deps, teacher, recommendBody()), 502, 'AI_UNAVAILABLE');
  }
  {
    // An answer about unknown IDs counts those students as failed, never as someone else.
    const { deps } = fixture({
      consents: { s1: consent(true), s2: consent(true) },
      aiAnswer: async ({ items }) => ({
        output: JSON.stringify({
          students: [
            { id: 'S999', fits: [{ criterion: 1, level: 'strong', reason: '' }] },
            { id: items[0].id, fits: [{ criterion: 1, level: 'strong', reason: '' }] },
          ],
        }),
        usage: null,
      }),
    });
    const result = await handleExcellence(deps, teacher, recommendBody());
    assert.equal(result.fits.length, 1);
    assert.equal(result.failed, 1);
  }
});

// A synthetic school: 25 active classes of 30 students (750), one ended class, and one student
// listed in two active classes. Records, features and 마음 돌아보기 vary by a fixed rule.
function bigSchool() {
  const rooms = Array.from({ length: 25 }, (_, index) => ({
    id: 'k' + String(index + 1).padStart(2, '0'),
    name: '가상 ' + (Math.floor(index / 8) + 1) + '학년 ' + ((index % 8) + 1) + '반',
    grade: 10 + Math.floor(index / 8),
    section: String((index % 8) + 1),
    status: 'active',
  }));
  rooms.push({ id: 'k-ended', name: '가상 종료', grade: 12, section: '9', status: 'inactive' });
  const lists = {};
  const records = {};
  const reflections = {};
  const consents = {};
  const cards = ['편안해요', '기뻐요', '설레요', '복잡해요', '속상해요'];
  rooms.forEach((room, roomIndex) => {
    lists[room.id] = Array.from({ length: 30 }, (_, index) => {
      const uid = room.id + '-s' + String(index + 1).padStart(2, '0');
      const count = (index * 7 + roomIndex * 3) % 12;
      records[uid] = Array.from({ length: count }, (_, step) => ({
        date:
          '2026-' +
          (step % 2 ? '11' : '12') +
          '-' +
          String(((index + step) % 18) + 1).padStart(2, '0'),
        title: step % 3 ? '가상 제목 ' + step : '',
        body: step % 4 === 1 ? '' : '친구를 도운 가상 이야기 ' + step,
        color: step % 5 ? '#A8BFCF' : '#E9ECE7',
        colorName: step % 5 ? '하늘' : '\uE000mind-color:no-color',
        emotions: step % 2 ? [cards[(index + step) % 5]] : ['직접 쓴 감정 ' + step],
        ...(step % 6 === 0
          ? {
              mindSummary: {
                v: 1,
                origin: 'confirmed',
                mainEmotions: ['기뻐요'],
                otherEmotions: [],
                situation: '가상 상황이에요',
                wish: '',
                summary: '',
              },
            }
          : {}),
      }));
      reflections[uid] = (index + roomIndex) % 4;
      if ((index + roomIndex) % 3) consents[uid] = consent(true);
      return { uid, name: '가상 학생 ' + uid, label: '' };
    });
  });
  // The same student also in the second class: counted once, in the first class.
  lists.k02.push({ ...lists.k01[0] });
  return { rooms, lists, records, reflections, consents };
}

test('numbers for 750 students: class by class, merged exactly like one pass', async () => {
  const school = bigSchool();
  const touched = [];
  const base = {
    now: () => now,
    assignment: async () => ({ subjects: [], counselor: false, tempAdmin: period }),
    classes: async () => school.rooms,
    paperConsents: async uids =>
      new Map(uids.filter(uid => school.consents[uid]).map(uid => [uid, school.consents[uid]])),
    reflectionCount: async uid => school.reflections[uid] || 0,
    reflectionTexts: async () => [],
    schoolNames: async () => Object.values(school.lists).flatMap(list => list.map(row => row.name)),
    log: async () => {},
    ai: createMockExcellenceProvider(),
    randomInt: () => 0,
    selections: async () => [],
    rosterNames: async () => () => '',
  };
  // Every request gets its own view of the data, to see what it touched.
  const requestDeps = seen => ({
    ...base,
    classStudents: async id => {
      seen.rosters.push(id);
      return school.lists[id] || [];
    },
    records: async (uid, range, fields, limit) => {
      seen.records.add(uid);
      return school.records[uid]
        .filter(record => record.date >= range.from && record.date <= range.to)
        .slice(0, limit)
        .map(record =>
          Object.fromEntries(fields.filter(key => key in record).map(key => [key, record[key]])),
        );
    },
  });
  const controller = createExcellenceController({
    getToken: async () => 'token',
    now: () => now,
    onChange() {},
    send: async (url, options) => {
      const body = excellenceInput(JSON.parse(options.body));
      const seen = { action: body.action, classId: body.classId, rosters: [], records: new Set() };
      touched.push(seen);
      try {
        return Response.json(await handleExcellence(requestDeps(seen), teacher, body));
      } catch (error) {
        return Response.json({ code: error.code }, { status: error.status || 500 });
      }
    },
  });
  controller.ensure();
  for (let step = 0; step < 200 && !controller.state.loaded; step++)
    await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(controller.state.error, '');
  assert.equal(controller.state.loaded, true);
  const merged = controller.state.overview;

  // One pass over the whole school, counted directly.
  const range = { from: '2026-09-01', to: '2026-12-20' };
  const active = school.rooms.filter(room => room.status === 'active');
  const seenUids = new Set();
  const expectedStudents = [];
  const expectedClasses = active.map(room => {
    const members = [];
    for (const row of school.lists[room.id]) {
      if (seenUids.has(row.uid)) continue;
      seenUids.add(row.uid);
      const saved = school.records[row.uid].filter(
        record => record.date >= range.from && record.date <= range.to,
      );
      const features = { color: 0, emotionCard: 0, emotionWord: 0, writing: 0, mindSummary: 0 };
      for (const record of saved)
        for (const key of recordFeatures(decodeRecordContent(record))) features[key]++;
      features.reflection = school.reflections[row.uid];
      const stats = {
        records: saved.length,
        activeDays: new Set(saved.map(record => record.date)).size,
        features,
        kinds: Object.values(features).filter(value => value > 0).length,
        uses: Object.values(features).reduce((sum, value) => sum + value, 0),
      };
      members.push(stats);
      expectedStudents.push({
        uid: row.uid,
        classId: room.id,
        name: row.name,
        label: '',
        ai: Boolean(school.consents[row.uid]),
        ...stats,
      });
    }
    const sum = pick => members.reduce((total, stats) => total + pick(stats), 0);
    const round = value => Math.round(value * 10) / 10;
    const featureSums = {};
    for (const key of [
      'color',
      'emotionCard',
      'emotionWord',
      'writing',
      'mindSummary',
      'reflection',
    ])
      featureSums[key] = sum(stats => stats.features[key]);
    return {
      id: room.id,
      name: room.name,
      grade: room.grade,
      section: room.section,
      ai: expectedStudents.filter(row => row.classId === room.id && row.ai).length,
      students: members.length,
      writers: members.filter(stats => stats.records > 0).length,
      records: sum(stats => stats.records),
      activeDays: sum(stats => stats.activeDays),
      perStudent: {
        records: round(sum(stats => stats.records) / members.length),
        activeDays: round(sum(stats => stats.activeDays) / members.length),
      },
      named: members.length,
      features: featureSums,
      kindsAverage: round(sum(stats => stats.kinds) / members.length),
      usesPerStudent: round(sum(stats => stats.uses) / members.length),
    };
  });
  assert.equal(expectedStudents.length, 750);
  assert.deepEqual(merged.totals, {
    classes: 25,
    students: 750,
    named: 750,
    ai: expectedStudents.filter(row => row.ai).length,
  });
  assert.deepEqual(merged.classes, expectedClasses);
  assert.deepEqual(merged.students, expectedStudents);

  // Each request touched at most one class: the list reads no student, each class request reads
  // that class's roster once and only its own students' records.
  const classRequests = touched.filter(seen => seen.action === 'overview-class');
  assert.equal(classRequests.length, 25);
  assert.deepEqual(touched.find(seen => seen.action === 'overview').rosters, []);
  for (const seen of classRequests) {
    assert.deepEqual(seen.rosters, [seen.classId]);
    const own = new Set(school.lists[seen.classId].map(row => row.uid));
    assert.ok(seen.records.size <= own.size && seen.records.size <= 31);
    for (const uid of seen.records) assert.ok(own.has(uid));
  }

  // The AI run over the same school: requests of one class and a few students each.
  controller.state.ai.criteria = ['친구 도움', '가상 이야기', '꾸준한 기록'];
  controller.click({ dataset: { excellenceAction: 'recommend' } });
  for (let step = 0; step < 400 && !controller.state.ai.result; step++)
    await new Promise(resolve => setTimeout(resolve, 0));
  const result = controller.state.ai.result;
  assert.ok(result, controller.state.ai.error);
  const aiRequests = touched.filter(seen => seen.action === 'recommend');
  assert.ok(aiRequests.length >= Math.ceil(100 / aiBatchSize(3)));
  for (const seen of aiRequests) {
    assert.deepEqual(seen.rosters, [seen.classId]);
    assert.ok(seen.records.size <= aiBatchSize(3));
  }
  assert.equal(result.read, 100);
  assert.equal(result.trimmed, result.eligible - result.noText - 100);
  assert.equal(result.provider, 'mock');
});

test('selection: only active classes and students in them, with server limits', async () => {
  const { deps, calls } = fixture();
  await failsWith(
    handleExcellence(deps, teacher, {
      action: 'select',
      kind: 'student',
      classId: 'c1',
      uid: 's4',
      selected: true,
    }),
    404,
    'STUDENT_NOT_FOUND',
  );
  await failsWith(
    handleExcellence(deps, teacher, {
      action: 'select',
      kind: 'class',
      classId: 'c3',
      selected: true,
    }),
    404,
    'CLASS_NOT_FOUND',
  );
  assert.deepEqual(calls.saved, []);
  // A student without any paper consent may be selected (D5).
  const result = await handleExcellence(deps, teacher, {
    action: 'select',
    kind: 'student',
    classId: 'c2',
    uid: 's4',
    selected: true,
    note: '  꾸준히   썼어요 ',
  });
  assert.deepEqual(calls.saved[0], {
    key: '2026-2',
    id: 'student_s4',
    kind: 'student',
    classId: 'c2',
    uid: 's4',
    note: '꾸준히 썼어요',
    selected: true,
    actorUid: 'temp-1',
    limits: SELECTION_LIMITS,
  });
  assert.deepEqual(result.period, period);
  assert.deepEqual(
    result.items.map(item => [item.kind, item.name, item.className, item.selectedByName]),
    [['student', '최모의', '가상 2학년 1반', '가상 선생님']],
  );
  await handleExcellence(deps, teacher, {
    action: 'select',
    kind: 'class',
    classId: 'c1',
    selected: true,
  });
  assert.equal(calls.saved[1].uid, null);
  assert.equal(calls.saved[1].id, 'class_c1');
});

test('the HTTP shell: same origin, body checked before authorization, safe error codes', async () => {
  const { deps } = fixture();
  let authorized = 0;
  deps.authorize = async () => {
    authorized++;
    return teacher;
  };
  const handler = createExcellenceHandler(deps);
  const request = (body, headers = {}) =>
    new Request('https://app.example.test/.netlify/functions/excellence', {
      method: 'POST',
      headers: {
        origin: 'https://app.example.test',
        authorization: 'Bearer token-1',
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
  let response = await handler(
    request({ action: 'overview' }, { origin: 'https://other.example.test' }),
  );
  assert.equal(response.status, 403);
  response = await handler(request({ action: 'overview', uid: 's1' }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { code: 'INVALID_REQUEST' });
  assert.equal(authorized, 0);
  response = await handler(request({ action: 'overview' }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
  // Authorization is checked again before the answer.
  assert.equal(authorized, 2);
  deps.classes = async () => {
    throw new Error('firestore detail with secret path');
  };
  response = await handler(request({ action: 'overview' }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'EXCELLENCE_UNAVAILABLE' });
  response = await handler(request({ action: 'overview', pad: 'x'.repeat(9000) }));
  assert.equal(response.status, 413);
});

test('AI providers: live only with EXCELLENCE_AI_ENABLED and a key; mock only in the local emulator test', () => {
  assert.equal(createLiveExcellenceProvider({ env: {} }), null);
  assert.equal(createLiveExcellenceProvider({ env: { OPENAI_API_KEY: 'test-key' } }), null);
  assert.equal(
    createLiveExcellenceProvider({ env: { EXCELLENCE_AI_ENABLED: 'true', OPENAI_API_KEY: ' ' } }),
    null,
  );
  assert.equal(excellenceProvider({}), null);
  assert.equal(excellenceProvider({ NODE_ENV: 'production', OPENAI_API_KEY: 'test-key' }), null);
  const emulator = {
    NODE_ENV: 'test',
    CHAT_ALLOW_EMULATORS: 'true',
    FIREBASE_PROJECT_ID: 'demo-mind-color',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  };
  assert.equal(excellenceProvider(emulator).kind, 'mock');
  assert.equal(excellenceProvider({ ...emulator, NETLIFY: 'true' }), null);
  const live = excellenceProvider({ EXCELLENCE_AI_ENABLED: 'true', OPENAI_API_KEY: 'test-key' });
  assert.equal(live.kind, 'live');
  assert.equal(live.model, DEFAULT_MODEL);
  assert.equal(DEFAULT_MODEL, 'gpt-6-luna');
  assert.equal(dailyCallLimit({}), 300);
  assert.equal(dailyCallLimit({ EXCELLENCE_AI_DAILY_MAX: '5' }), 5);
  assert.equal(dailyCallLimit({ EXCELLENCE_AI_DAILY_MAX: '5000' }), 300);
});

test('the live adapter sends a strict JSON request without storing it (fake fetch, no network)', async () => {
  const sent = [];
  const answer = (status, data) => async (url, options) => {
    sent.push({ url, options });
    return Response.json(data, { status });
  };
  const env = { EXCELLENCE_AI_ENABLED: 'true', OPENAI_API_KEY: 'test-key' };
  const payload = { criteria: ['친구 도움'], items: [{ id: 'S001', texts: ['도움을 주었다'] }] };
  const output = JSON.stringify({ students: [] });
  const provider = createLiveExcellenceProvider({
    env,
    fetchImpl: answer(200, {
      output: [{ content: [{ type: 'output_text', text: output }] }],
      usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 10 }, output_tokens: 30 },
    }),
  });
  const result = await provider.recommend(payload);
  assert.deepEqual(result, {
    output,
    usage: { inputTokens: 120, cachedTokens: 10, outputTokens: 30 },
  });
  assert.equal(sent[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(sent[0].options.redirect, 'error');
  const body = JSON.parse(sent[0].options.body);
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.store, false);
  assert.deepEqual(body.reasoning, { effort: 'none' });
  assert.equal(body.text.format.type, 'json_schema');
  assert.equal(body.text.format.strict, true);
  assert.deepEqual(Object.keys(JSON.parse(body.input)).sort(), ['criteria', 'students']);
  const limited = createLiveExcellenceProvider({
    env,
    fetchImpl: answer(429, { error: { message: 'upstream detail' } }),
  });
  await assert.rejects(limited.recommend(payload), error => {
    assert.equal(error.code, 'AI_RATE_LIMIT');
    assert.equal(error.message.includes('upstream'), false);
    return true;
  });
  const empty = createLiveExcellenceProvider({ env, fetchImpl: answer(200, { output: [] }) });
  await assert.rejects(empty.recommend(payload), { code: 'INVALID_AI_OUTPUT' });
  const broken = createLiveExcellenceProvider({
    env,
    fetchImpl: async () => {
      throw new Error('network detail');
    },
  });
  await assert.rejects(broken.recommend(payload), { code: 'AI_UNAVAILABLE' });
});

test('the date-only reader stays available for students who may not be named', () => {
  // With TEMP_ADMIN_SEES_ALL_STUDENTS true nobody is read with dates only; the field list must
  // still never include written text in case the switch is turned off.
  assert.deepEqual(DATE_ONLY, ['date']);
  for (const field of ['title', 'body', 'mindSummary'])
    assert.equal(DATE_ONLY.includes(field), false);
});
