// Stage 8 help request server (docs/HELP_REQUESTS_20261220.md): the switch, input shape, roles,
// server-derived student and class, who receives what, duplicate and daily limits, status steps,
// what the student sees, and logs without content. Synthetic people and an in-memory store only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHelpRequestsHandler,
  handleHelpRequests,
  helpRequestsInput,
} from '../server/help-requests-core.mjs';
import { helpRequestsEnabled } from '../server/help-requests-firebase.mjs';
import { HELP_CREATES_PER_DAY, HELP_NOTES_PER_REQUEST } from '../src/help-request-policy.js';

const T0 = Date.parse('2026-12-21T01:00:00Z');
const SECRET = '가상 비밀 문장 7f3a';
// Store layout mirrors the Firestore one: requests by id, the per-student index by uid.
function memory({
  placement = { 'student-a': 'class-1', 'student-b': 'class-1', 'student-c': 'class-2' },
  homeroom = {
    'teacher-home': ['class-1'],
    'teacher-other': ['class-2'],
    'teacher-both': ['class-1'],
  },
  counselors = ['teacher-counsel', 'teacher-both'],
  homeroomTeachers = { 'class-1': true, 'class-2': true },
  enabled = true,
} = {}) {
  let clock = T0;
  let seq = 0;
  const requests = new Map();
  const indexes = new Map();
  const logs = [];
  const calls = { authorize: 0, writes: 0 };
  const clone = value => structuredClone(value);
  const deps = {
    enabled: () => enabled,
    authorize: async token => {
      calls.authorize++;
      const [role, uid] = token.split('.');
      return { identity: { uid, role }, user: { uid } };
    },
    now: () => clock,
    newId: () => '00000000-0000-4000-8000-' + String(++seq).padStart(12, '0'),
    studentPlacement: async uid => ({ classId: placement[uid] || null }),
    recipients: async classId => ({
      homeroom: Boolean(classId && homeroomTeachers[classId]),
      counselor: counselors.length > 0,
    }),
    create: async (uid, plan) => {
      const result = plan(clone(indexes.get(uid) || null), clock);
      requests.set(result.request.id, clone(result.request));
      indexes.set(uid, clone(result.index));
      calls.writes++;
      return result.request;
    },
    mine: async uid =>
      (indexes.get(uid)?.recent || []).map(id => clone(requests.get(id))).filter(Boolean),
    mutate: async (id, apply) => {
      const current = requests.has(id) ? clone(requests.get(id)) : null;
      const index = current ? clone(indexes.get(current.studentUid) || null) : null;
      const result = apply(current, index, clock);
      requests.set(id, clone(result.request));
      if (result.index) indexes.set(current.studentUid, clone(result.index));
      calls.writes++;
      return result.request;
    },
    staffAccess: async uid => ({
      homeroomClassIds: homeroom[uid] || [],
      counselor: counselors.includes(uid),
    }),
    inbox: async (access, view) =>
      [...requests.values()]
        .filter(row => (view === 'open' ? row.stateKey === 'open' : row.stateKey !== 'open'))
        .filter(
          row =>
            (row.homeroom && access.homeroomClassIds.includes(row.classId)) ||
            (row.counselor && access.counselor),
        )
        .map(clone),
    people: async () => uid => ({ name: '가상 ' + uid, label: '' }),
    rooms: async () => id => ({ id, name: '가상 ' + id, grade: 10 }),
    log: async entry => {
      logs.push(clone(entry));
    },
  };
  return {
    deps,
    requests,
    indexes,
    logs,
    calls,
    tick: ms => {
      clock += ms;
    },
  };
}
const actor = (role, uid) => ({ identity: { uid, role }, user: { uid } });
const run = (m, role, uid, body) => handleHelpRequests(m.deps, actor(role, uid), body);
const codeOf = async promise => {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  return 'NO_ERROR';
};
const send = (m, role, uid, type, extra = {}) =>
  run(m, role, uid, { action: 'create', type, message: '', presets: [], ...extra });

test('the switch is off by default and an off switch reads and stores nothing', async () => {
  assert.equal(helpRequestsEnabled({}), false);
  assert.equal(helpRequestsEnabled({ HELP_REQUESTS_ENABLED: 'false' }), false);
  assert.equal(helpRequestsEnabled({ HELP_REQUESTS_ENABLED: 'true' }), true);
  // The demo emulator test run turns it on; a hosted build with the same flags does not.
  const emulator = {
    NODE_ENV: 'test',
    CHAT_ALLOW_EMULATORS: 'true',
    FIREBASE_PROJECT_ID: 'demo-mind-color',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  };
  assert.equal(helpRequestsEnabled(emulator), true);
  assert.equal(helpRequestsEnabled({ ...emulator, NETLIFY: 'true' }), false);
  assert.equal(helpRequestsEnabled({ ...emulator, FIREBASE_PROJECT_ID: 'mind-color' }), false);

  const m = memory({ enabled: false });
  const handler = createHelpRequestsHandler(m.deps);
  const response = await handler(
    new Request('https://app.example.test/.netlify/functions/help-requests', {
      method: 'POST',
      headers: {
        origin: 'https://app.example.test',
        authorization: 'Bearer student.student-a',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'create', type: 'urgent', message: SECRET }),
    }),
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'HELP_REQUESTS_UNAVAILABLE' });
  assert.equal(m.calls.authorize, 0);
  assert.equal(m.calls.writes, 0);
  assert.equal(m.requests.size, 0);
});

test('the handler keeps the same-origin JSON shell and answers only safe codes', async () => {
  const m = memory();
  const handler = createHelpRequestsHandler(m.deps);
  const request = (body, headers = {}) =>
    handler(
      new Request('https://app.example.test/.netlify/functions/help-requests', {
        method: 'POST',
        headers: {
          origin: 'https://app.example.test',
          authorization: 'Bearer student.student-a',
          'content-type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
  assert.equal((await request({ action: 'mine' }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await request({ action: 'mine' }, { authorization: '' })).status, 401);
  const created = await request({ action: 'create', type: 'homeroom', message: SECRET });
  assert.equal(created.status, 200);
  const body = await created.json();
  assert.equal(body.request.status, 'open');
  assert.equal(body.request.message, SECRET);
  assert.equal('studentUid' in body.request, false);
  const forbidden = await request({ action: 'inbox', view: 'open' });
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { code: 'NOT_ALLOWED' });
});

test('input is checked before any account read: shape, size, kinds and phrases', () => {
  const bad = [
    null,
    [],
    { action: 'unknown' },
    { action: 'create', type: 'homeroom', uid: 'student-b' },
    { action: 'create', type: 'homeroom', classId: 'class-9' },
    { action: 'create', type: 'homeroom', records: [] },
    { action: 'create', type: 'everyone' },
    { action: 'create', type: 'homeroom', message: 'a'.repeat(501) },
    { action: 'create', type: 'homeroom', message: 3 },
    { action: 'create', type: 'homeroom', presets: ['meet', 'meet'] },
    { action: 'create', type: 'homeroom', presets: ['diagnose'] },
    { action: 'note', id: 'not-a-uuid', text: 'hi' },
    { action: 'note', id: '00000000-0000-4000-8000-000000000001', text: ' ' },
    { action: 'note', id: '00000000-0000-4000-8000-000000000001', text: 'a'.repeat(201) },
    { action: 'inbox', view: 'all' },
    {
      action: 'update',
      id: '00000000-0000-4000-8000-000000000001',
      status: 'open',
      expected: 'open',
    },
    {
      action: 'update',
      id: '00000000-0000-4000-8000-000000000001',
      status: 'closed',
      expected: 'closed',
    },
    {
      action: 'update',
      id: '00000000-0000-4000-8000-000000000001',
      status: 'closed',
      expected: 'open',
      note: 'a'.repeat(301),
    },
  ];
  for (const body of bad)
    assert.throws(() => helpRequestsInput(body), { code: 'INVALID_REQUEST' }, JSON.stringify(body));
  assert.doesNotThrow(() =>
    helpRequestsInput({ action: 'create', type: 'urgent', message: '', presets: ['meet', 'when'] }),
  );
  assert.doesNotThrow(() => helpRequestsInput({ action: 'create', type: 'counselor' }));
});

test('only students create, from their own uid and the class the server finds', async () => {
  const m = memory();
  assert.equal(await codeOf(send(m, 'teacher', 'teacher-home', 'homeroom')), 'NOT_ALLOWED');
  assert.equal(
    await codeOf(run(m, 'teacher', 'teacher-home', { action: 'create', type: 'homeroom' })),
    'NOT_ALLOWED',
  );
  assert.equal(
    await codeOf(run(m, 'admin', 'admin-1', { action: 'create', type: 'homeroom' })),
    'NOT_ALLOWED',
  );
  assert.equal(
    await codeOf(run(m, 'admin', 'admin-1', { action: 'inbox', view: 'open' })),
    'NOT_ALLOWED',
  );
  assert.equal(
    await codeOf(run(m, 'student', 'student-a', { action: 'inbox', view: 'open' })),
    'NOT_ALLOWED',
  );
  const { request } = await send(m, 'student', 'student-a', 'urgent', {
    message: SECRET,
    presets: ['quiet', 'meet'],
  });
  const stored = m.requests.get(request.id);
  assert.equal(stored.studentUid, 'student-a');
  assert.equal(stored.classId, 'class-1');
  assert.equal(stored.homeroom, true);
  assert.equal(stored.counselor, true);
  assert.deepEqual(stored.presets, ['meet', 'quiet']);
  // Nothing beyond what the student chose or wrote is stored.
  assert.deepEqual(Object.keys(stored).sort(), [
    'classId',
    'counselor',
    'createdAt',
    'history',
    'homeroom',
    'id',
    'message',
    'notes',
    'presets',
    'reviewAfter',
    'staffNotes',
    'stateKey',
    'status',
    'studentUid',
    'type',
    'updatedAt',
    'version',
  ]);
});

test('a request nobody can receive is not stored and says why', async () => {
  const none = memory({ placement: {}, counselors: [] });
  assert.equal(await codeOf(send(none, 'student', 'student-a', 'homeroom')), 'NO_HOMEROOM');
  assert.equal(await codeOf(send(none, 'student', 'student-a', 'counselor')), 'NO_COUNSELOR');
  assert.equal(await codeOf(send(none, 'student', 'student-a', 'urgent')), 'NO_RECIPIENT');
  assert.equal(none.requests.size, 0);
  const noTeacher = memory({ homeroomTeachers: {} });
  assert.equal(await codeOf(send(noTeacher, 'student', 'student-a', 'homeroom')), 'NO_HOMEROOM');
  // Urgent still reaches the counselors when the class has no homeroom teacher yet.
  assert.equal((await send(noTeacher, 'student', 'student-a', 'urgent')).request.status, 'open');
});

test('an open request of the same kind is shown instead of a duplicate, and a day has a limit', async () => {
  const m = memory();
  const first = await send(m, 'student', 'student-a', 'homeroom');
  assert.equal(await codeOf(send(m, 'student', 'student-a', 'homeroom')), 'ALREADY_OPEN');
  // Another kind is a different request.
  await send(m, 'student', 'student-a', 'counselor');
  // Cancelling keeps the request (as cancelled) and frees the slot.
  const cancelled = await run(m, 'student', 'student-a', {
    action: 'cancel',
    id: first.request.id,
  });
  assert.equal(cancelled.request.status, 'cancelled');
  assert.equal(m.requests.get(first.request.id).status, 'cancelled');
  await send(m, 'student', 'student-a', 'homeroom');
  // Daily limit: creations within 24 hours, cancelled ones included.
  const n = memory();
  for (let i = 0; i < HELP_CREATES_PER_DAY; i++) {
    const { request } = await send(n, 'student', 'student-b', 'homeroom');
    await run(n, 'student', 'student-b', { action: 'cancel', id: request.id });
    n.tick(60000);
  }
  assert.equal(await codeOf(send(n, 'student', 'student-b', 'homeroom')), 'RATE_LIMITED');
  n.tick(24 * 3600000);
  assert.equal((await send(n, 'student', 'student-b', 'homeroom')).request.status, 'open');
});

test('follow-up notes belong to the owner, stop at a limit and only on open requests', async () => {
  const m = memory();
  const { request } = await send(m, 'student', 'student-a', 'homeroom');
  assert.equal(
    await codeOf(
      run(m, 'student', 'student-b', { action: 'note', id: request.id, text: '남의 요청' }),
    ),
    'REQUEST_NOT_FOUND',
  );
  assert.equal(
    await codeOf(run(m, 'student', 'student-b', { action: 'cancel', id: request.id })),
    'REQUEST_NOT_FOUND',
  );
  for (let i = 0; i < HELP_NOTES_PER_REQUEST; i++)
    await run(m, 'student', 'student-a', { action: 'note', id: request.id, text: '덧붙임 ' + i });
  assert.equal(
    await codeOf(
      run(m, 'student', 'student-a', { action: 'note', id: request.id, text: '하나 더' }),
    ),
    'NOTE_LIMIT',
  );
  await run(m, 'student', 'student-a', { action: 'cancel', id: request.id });
  assert.equal(
    await codeOf(run(m, 'student', 'student-a', { action: 'cancel', id: request.id })),
    'REQUEST_CLOSED',
  );
});

test('each duty sees only what it receives; subject and temporary administrator duties see nothing', async () => {
  const m = memory();
  const home = (await send(m, 'student', 'student-a', 'homeroom')).request.id;
  const counsel = (await send(m, 'student', 'student-b', 'counselor')).request.id;
  const urgent = (await send(m, 'student', 'student-c', 'urgent')).request.id;
  const ids = async uid =>
    (await run(m, 'teacher', uid, { action: 'inbox', view: 'open' })).requests
      .map(row => row.id)
      .sort();
  assert.deepEqual(await ids('teacher-home'), [home].sort());
  assert.deepEqual(await ids('teacher-other'), [urgent].sort());
  assert.deepEqual(await ids('teacher-counsel'), [counsel, urgent].sort());
  assert.deepEqual(await ids('teacher-both'), [home, counsel, urgent].sort());
  // A subject teacher or a temporary administrator holds neither duty.
  const none = await run(m, 'teacher', 'teacher-subject', { action: 'inbox', view: 'open' });
  assert.deepEqual(none.requests, []);
  assert.deepEqual(none.duties, { homeroom: [], counselor: false });
  assert.equal(
    await codeOf(
      run(m, 'teacher', 'teacher-subject', {
        action: 'update',
        id: home,
        status: 'acknowledged',
        expected: 'open',
      }),
    ),
    'REQUEST_NOT_FOUND',
  );
  assert.equal(
    await codeOf(
      run(m, 'teacher', 'teacher-counsel', {
        action: 'update',
        id: home,
        status: 'acknowledged',
        expected: 'open',
      }),
    ),
    'REQUEST_NOT_FOUND',
  );
  const via = (
    await run(m, 'teacher', 'teacher-both', { action: 'inbox', view: 'open' })
  ).requests.find(row => row.id === urgent);
  assert.deepEqual(via.via, ['counselor']);
});

test('status steps record who and when, need the current status, and closing needs a note', async () => {
  const m = memory();
  const id = (await send(m, 'student', 'student-a', 'homeroom', { message: SECRET })).request.id;
  const update = (uid, status, expected, note) =>
    run(m, 'teacher', uid, { action: 'update', id, status, expected, ...(note ? { note } : {}) });
  assert.equal(
    await codeOf(update('teacher-home', 'in_progress', 'acknowledged')),
    'STATUS_CHANGED',
  );
  m.tick(1000);
  const ack = await update('teacher-home', 'acknowledged', 'open');
  assert.equal(ack.request.status, 'acknowledged');
  assert.deepEqual(ack.request.history.at(-1), {
    from: 'open',
    to: 'acknowledged',
    at: T0 + 1000,
    by: '가상 teacher-home',
  });
  assert.equal(m.requests.get(id).history.at(-1).actorUid, 'teacher-home');
  // Counselors do not see a homeroom request until the homeroom refers it.
  assert.equal(
    (await run(m, 'teacher', 'teacher-counsel', { action: 'inbox', view: 'open' })).requests.length,
    0,
  );
  await update('teacher-home', 'referred', 'acknowledged', '상담 선생님과 함께 보기로 함');
  const counselorView = (
    await run(m, 'teacher', 'teacher-counsel', { action: 'inbox', view: 'open' })
  ).requests;
  assert.deepEqual(
    counselorView.map(row => row.id),
    [id],
  );
  // Referral is not offered again, and the counselor moves it on.
  assert.deepEqual(counselorView[0].next, ['in_progress', 'closed']);
  assert.equal(await codeOf(update('teacher-counsel', 'referred', 'referred')), 'INVALID_STATUS');
  assert.equal(await codeOf(update('teacher-counsel', 'closed', 'referred')), 'NOTE_REQUIRED');
  await update('teacher-counsel', 'closed', 'referred', '면담을 마쳤어요');
  assert.equal(await codeOf(update('teacher-counsel', 'in_progress', 'closed')), 'INVALID_STATUS');
  assert.equal(m.requests.get(id).status, 'closed');
  // A closed request frees the student's slot for a new one of the same kind.
  assert.equal((await send(m, 'student', 'student-a', 'homeroom')).request.status, 'open');
  // Referral needs someone to receive it.
  const lonely = memory({ counselors: [] });
  const solo = (await send(lonely, 'student', 'student-a', 'homeroom')).request.id;
  assert.equal(
    await codeOf(
      run(lonely, 'teacher', 'teacher-home', {
        action: 'update',
        id: solo,
        status: 'referred',
        expected: 'open',
      }),
    ),
    'NO_COUNSELOR',
  );
});

test('the student sees the status and their own words, never staff notes or staff identities', async () => {
  const m = memory();
  const id = (await send(m, 'student', 'student-a', 'homeroom', { message: SECRET })).request.id;
  await run(m, 'teacher', 'teacher-home', {
    action: 'update',
    id,
    status: 'closed',
    expected: 'open',
    note: '교사 전용 메모 91c',
  });
  const mine = await run(m, 'student', 'student-a', { action: 'mine' });
  assert.equal(mine.requests.length, 1);
  const view = mine.requests[0];
  assert.equal(view.status, 'closed');
  assert.equal(view.message, SECRET);
  const text = JSON.stringify(mine);
  assert.doesNotMatch(text, /교사 전용 메모|teacher-home|staffNotes|history|actorUid|studentUid/);
  assert.equal(view.canCancel, false);
  assert.equal(view.canNote, false);
  // Another student's list stays empty.
  assert.deepEqual((await run(m, 'student', 'student-b', { action: 'mine' })).requests, []);
});

test('staff reads and changes are logged without content or the student', async () => {
  const m = memory();
  const id = (await send(m, 'student', 'student-a', 'urgent', { message: SECRET })).request.id;
  await run(m, 'student', 'student-a', { action: 'note', id, text: SECRET + ' 덧붙임' });
  assert.equal(m.logs.length, 0);
  await run(m, 'teacher', 'teacher-home', { action: 'inbox', view: 'open' });
  await run(m, 'teacher', 'teacher-home', {
    action: 'update',
    id,
    status: 'closed',
    expected: 'open',
    note: '교사 메모 ' + SECRET,
  });
  assert.deepEqual(m.logs, [
    {
      actorUid: 'teacher-home',
      duty: 'help',
      action: 'help-inbox',
      classId: null,
      targetUid: null,
      count: 1,
    },
    {
      actorUid: 'teacher-home',
      duty: 'help',
      action: 'help-update',
      classId: null,
      targetUid: null,
      count: 1,
    },
  ]);
  assert.doesNotMatch(JSON.stringify(m.logs), /가상 비밀|student-a|교사 메모/);
});

test('the Firestore layer refuses before touching Firebase while the switch is off', async () => {
  const { firebaseHelpRequestsDependencies } = await import('../server/help-requests-firebase.mjs');
  let touched = 0;
  const deps = firebaseHelpRequestsDependencies({
    env: {},
    servicesFactory: () => {
      touched++;
      throw Error('must not be called');
    },
  });
  assert.equal(deps.enabled(), false);
  for (const call of [
    () => deps.authorize('token'),
    () => deps.studentPlacement('student-a'),
    () => deps.mine('student-a'),
  ])
    await assert.rejects(call(), { code: 'HELP_REQUESTS_UNAVAILABLE', status: 503 });
  assert.equal(touched, 0);
});
