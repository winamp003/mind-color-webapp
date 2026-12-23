import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consentEntries,
  createStaffAdminHandler,
  dutyChange,
  handleStaffAdmin,
  planDuty,
  staffAdminInput,
  tempAdminMax,
} from '../server/staff-core.mjs';
import { classFail, classHash } from '../server/class-management-core.mjs';

const now = Date.UTC(2026, 11, 20, 3);
const requestId = 'abcabcab-1234-4444-abcd-000000000001';
const admin = { uid: 'virtual-admin', role: 'admin' };
const rooms = [
  { id: 'c1', name: '가상 2-1', grade: 11, section: '1', year: 2026, status: 'active', version: 3 },
  { id: 'c2', name: '가상 2-2', grade: 11, section: '2', year: 2026, status: 'active', version: 5 },
  {
    id: 'old',
    name: '지난 반',
    grade: 11,
    section: '9',
    year: 2025,
    status: 'inactive',
    version: 1,
  },
];
const invalid = { status: 400, code: 'INVALID_REQUEST' };
const items = value => ({
  homeroomRead: value,
  subjectEmotion: value,
  aiEvaluation: value,
  emotionWorksheet: value,
});

test('staff administration accepts only fixed actions and fields, never roles or record content', () => {
  for (const body of [
    null,
    [],
    { action: 'grant' },
    { action: 'teachers', role: 'admin' },
    { action: 'teachers', query: 'x'.repeat(41) },
    { action: 'duty-preview', uid: '../x', change: { kind: 'counselor', value: true } },
    { action: 'duty-preview', uid: 't', change: { kind: 'role', value: 'admin' } },
    { action: 'duty-preview', uid: 't', change: { kind: 'counselor', value: 'yes' } },
    { action: 'duty-preview', uid: 't', change: { kind: 'counselor', value: true, extra: 1 } },
    { action: 'duty-preview', uid: 't', change: { kind: 'homeroom', classId: '' } },
    {
      action: 'duty-preview',
      uid: 't',
      change: { kind: 'temp-admin', period: { startsOn: '2026-12-40', endsOn: '2026-12-31' } },
    },
    {
      action: 'duty-preview',
      uid: 't',
      change: { kind: 'subjects', subjects: [{ subject: '수학', classIds: ['c1', 'c1'] }] },
    },
    {
      action: 'duty-preview',
      uid: 't',
      change: {
        kind: 'subjects',
        subjects: [
          { subject: '수학', classIds: ['c1'] },
          { subject: '수학', classIds: ['c2'] },
        ],
      },
    },
    { action: 'duty-apply', uid: 't', change: { kind: 'counselor', value: true }, review: 'x' },
    { action: 'consent-save', entries: [] },
    { action: 'consent-save', entries: [{ uid: 's', receivedOn: '2026-03-02', items: {} }] },
    { action: 'consent-list', classId: '' },
    { action: 'history', type: 'records' },
  ])
    assert.throws(() => staffAdminInput(body), invalid, JSON.stringify(body));
  assert.deepEqual(
    dutyChange({
      kind: 'subjects',
      subjects: [
        { subject: ' 수학 ', classIds: ['c2', 'c1'] },
        { subject: '과학', classIds: ['c1'] },
      ],
    }),
    {
      kind: 'subjects',
      subjects: [
        { subject: '과학', classIds: ['c1'] },
        { subject: '수학', classIds: ['c1', 'c2'] },
      ],
    },
  );
  assert.equal(tempAdminMax({}), 6);
  assert.equal(tempAdminMax({ TEMP_ADMIN_MAX: '4' }), 4);
  assert.equal(tempAdminMax({ TEMP_ADMIN_MAX: '99' }), 6);
});

test('paper consent entries need every item, a receipt date in this school year and unique students', () => {
  const ok = consentEntries([{ uid: 's1', receivedOn: '2026-03-02', items: items(true) }], now);
  assert.equal(ok.length, 1);
  // A form drawn before decision D5 may still send 우수작 심사 열람: it is dropped, never saved.
  const legacy = consentEntries(
    [{ uid: 's1', receivedOn: '2026-03-02', items: { ...items(true), excellenceReview: true } }],
    now,
  );
  assert.deepEqual(legacy[0].items, items(true));
  for (const entries of [
    [{ uid: 's1', receivedOn: '2026-12-21', items: items(true) }],
    [{ uid: 's1', receivedOn: '2026-02-28', items: items(true) }],
    [{ uid: 's1', receivedOn: '2026-03-02', items: { homeroomRead: true } }],
    [
      { uid: 's1', receivedOn: '2026-03-02', items: items(true) },
      { uid: 's1', receivedOn: '2026-03-03', items: items(false) },
    ],
    Array.from({ length: 41 }, (_, i) => ({
      uid: 's' + i,
      receivedOn: '2026-03-02',
      items: items(true),
    })),
  ])
    assert.throws(() => consentEntries(entries, now), invalid);
});

test('duty plans keep one homeroom, active classes only and the temporary administrator limit', () => {
  const state = {
    uid: 't1',
    assignment: { subjects: [], counselor: false, tempAdmin: null, version: 0 },
    homeroom: [],
  };
  const context = { classes: rooms, tempAdmins: {}, max: 2, now };
  assert.deepEqual(planDuty(state, { kind: 'homeroom', classId: 'c1' }, context), {
    membership: { mode: 'assign', classId: 'c1' },
  });
  assert.deepEqual(
    planDuty({ ...state, homeroom: ['c1'] }, { kind: 'homeroom', classId: 'c2' }, context),
    { membership: { mode: 'move', classId: 'c2', fromClassId: 'c1' } },
  );
  assert.deepEqual(
    planDuty({ ...state, homeroom: ['c1'] }, { kind: 'homeroom', classId: null }, context),
    { membership: { mode: 'remove', classId: 'c1' } },
  );
  assert.throws(
    () =>
      planDuty({ ...state, homeroom: ['c1', 'c2'] }, { kind: 'homeroom', classId: 'c1' }, context),
    { code: 'HOMEROOM_MULTIPLE' },
  );
  assert.throws(() => planDuty(state, { kind: 'homeroom', classId: 'old' }, context), {
    code: 'CLASS_NOT_FOUND',
  });
  assert.throws(
    () =>
      planDuty(
        state,
        { kind: 'subjects', subjects: [{ subject: '수학', classIds: ['c1', 'old'] }] },
        context,
      ),
    { code: 'CLASS_NOT_FOUND' },
  );
  assert.throws(() => planDuty(state, { kind: 'counselor', value: false }, context), {
    code: 'NO_CHANGE',
  });
  const period = { startsOn: '2026-12-21', endsOn: '2027-01-31' };
  const full = {
    ...context,
    tempAdmins: {
      a: { startsOn: '2026-12-01', endsOn: '2026-12-31' },
      b: { startsOn: '2027-01-02', endsOn: '2027-01-09' },
      ended: { startsOn: '2026-11-01', endsOn: '2026-11-30' },
    },
  };
  assert.throws(() => planDuty(state, { kind: 'temp-admin', period }, full), {
    code: 'TEMP_ADMIN_LIMIT',
  });
  // Changing the period of someone already counted does not count them twice.
  assert.deepEqual(planDuty({ ...state, uid: 'a' }, { kind: 'temp-admin', period }, full), {
    tempAdmin: period,
  });
  assert.throws(
    () =>
      planDuty(
        state,
        { kind: 'temp-admin', period: { startsOn: '2026-11-01', endsOn: '2026-11-30' } },
        context,
      ),
    { code: 'INVALID_PERIOD' },
  );
});

function fixture() {
  const calls = { classApply: [], saveDuty: [], logs: [], consents: [] };
  let state = {
    uid: 't1',
    assignment: { subjects: [], counselor: false, tempAdmin: null, version: 0 },
    homeroom: [],
  };
  const changes = new Map();
  const deps = {
    authorize: async () => admin,
    tempAdminMax: 6,
    now: () => now,
    classes: async () => rooms,
    tempAdmins: async () => ({}),
    teachers: async () => [{ uid: 't1', name: '가상 교사' }],
    dutyState: async uid => {
      if (uid !== 't1') classFail(409, 'INVALID_MEMBER');
      return structuredClone(state);
    },
    classPreview: async input => ({ review: classHash(input) }),
    classApply: async input => {
      calls.classApply.push(input);
      state.homeroom = [input.change.classId];
      return { operation: { status: 'completed', id: input.requestId } };
    },
    findChange: async id => changes.get(id) || null,
    logChange: async entry => {
      calls.logs.push(entry);
      changes.set(entry.id, entry);
    },
    saveDuty: async (uid, after, meta) => {
      calls.saveDuty.push({ uid, after, meta });
      state.assignment = { ...state.assignment, ...after, version: state.assignment.version + 1 };
      changes.set(meta.requestId, { actorUid: meta.identity.uid, targetUid: uid });
    },
    consentRoster: async () => ({
      classroom: rooms[0],
      rows: [
        { uid: 's1', name: '가상 학생', number: 1 },
        { uid: 's2', name: '다른 학생', number: 2 },
      ],
    }),
    paperConsents: async () =>
      new Map([
        ['s1', { schoolYear: 2026, receivedOn: '2026-03-02', items: items(true) }],
        ['s2', { schoolYear: 2025, receivedOn: '2025-03-02', items: items(true) }],
      ]),
    saveConsents: async entries => {
      calls.consents.push(entries);
      return entries.length;
    },
    history: async type => [{ id: 'h1', type }],
  };
  const send = body => handleStaffAdmin(deps, admin, staffAdminInput(body), 'token');
  return {
    deps,
    calls,
    send,
    get state() {
      return state;
    },
  };
}

test('a duty change applies only the reviewed plan, once, and homeroom goes through class management', async () => {
  const f = fixture();
  const change = { kind: 'homeroom', classId: 'c1' };
  const preview = await f.send({ action: 'duty-preview', uid: 't1', change });
  assert.deepEqual(preview.after, { membership: { mode: 'assign', classId: 'c1' } });
  await assert.rejects(
    f.send({ action: 'duty-apply', uid: 't1', change, review: '0'.repeat(64), requestId }),
    { code: 'STALE_REQUEST' },
  );
  await f.send({ action: 'duty-apply', uid: 't1', change, review: preview.review, requestId });
  assert.equal(f.calls.classApply.length, 1);
  assert.deepEqual(f.calls.classApply[0].change, {
    kind: 'membership',
    role: 'teacher',
    uids: ['t1'],
    classId: 'c1',
    version: 3,
    mode: 'assign',
  });
  assert.equal(f.calls.classApply[0].reason, 'staff-change');
  // The same request ID is reported, not applied a second time.
  assert.deepEqual(
    await f.send({ action: 'duty-apply', uid: 't1', change, review: preview.review, requestId }),
    { ok: true, replay: true },
  );
  assert.equal(f.calls.classApply.length, 1);
  assert.equal(f.calls.logs[0].type, 'duty');
});

test('counselor, subjects and temporary administrator duties are saved with the stored version', async () => {
  const f = fixture();
  const change = { kind: 'counselor', value: true };
  const { review } = await f.send({ action: 'duty-preview', uid: 't1', change });
  await f.send({ action: 'duty-apply', uid: 't1', change, review, requestId });
  assert.deepEqual(f.calls.saveDuty[0].after, { counselor: true });
  assert.equal(f.calls.saveDuty[0].meta.version, 0);
  // The administrator cannot assign duties to a student or to an unknown account.
  await assert.rejects(f.send({ action: 'duty-preview', uid: 'student', change }), {
    code: 'INVALID_MEMBER',
  });
  f.deps.dutyState = async () => ({ ...f.state, uid: admin.uid });
  await assert.rejects(f.send({ action: 'duty-preview', uid: admin.uid, change }), {
    code: 'SELF_CHANGE_FORBIDDEN',
  });
});

test('the consent registry lists the current school year and saves validated entries only', async () => {
  const f = fixture();
  // The class picker lists active classes only.
  assert.deepEqual(
    (await f.send({ action: 'classes' })).classes.map(item => item.id),
    ['c1', 'c2'],
  );
  const list = await f.send({ action: 'consent-list', classId: 'c1' });
  assert.equal(list.rows[0].consent.current, true);
  assert.equal(list.rows[1].consent.current, false);
  assert.equal(JSON.stringify(list).includes('body'), false);
  const result = await f.send({
    action: 'consent-save',
    entries: [{ uid: 's1', receivedOn: '2026-03-02', items: items(true) }],
  });
  assert.deepEqual(result, { ok: true, saved: 1 });
  assert.equal((await f.send({ action: 'history', type: 'consent' })).rows[0].type, 'consent');
});

test('the endpoint validates before reading accounts and hides internal errors', async () => {
  let calls = 0;
  const f = fixture();
  const handler = createStaffAdminHandler({
    ...f.deps,
    authorize: async () => {
      calls++;
      return admin;
    },
  });
  const origin = 'https://example.test';
  const send = (body, headers = {}, method = 'POST') =>
    handler(
      new Request(origin + '/api/staff-admin', {
        method,
        headers: {
          Origin: origin,
          Authorization: 'Bearer fixture',
          'Content-Type': 'application/json',
          ...headers,
        },
        body: method === 'POST' ? JSON.stringify(body) : undefined,
      }),
    );
  assert.equal((await send({ action: 'teachers' }, {}, 'GET')).status, 405);
  assert.equal((await send({ action: 'teachers' }, { Origin: 'https://other.test' })).status, 403);
  assert.equal((await send({ action: 'teachers' }, { Authorization: '' })).status, 401);
  assert.equal((await send({ action: 'teachers', role: 'admin' })).status, 400);
  assert.equal(calls, 0);
  const ok = await send({ action: 'teachers' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('cache-control'), /no-store/);
  assert.equal(calls, 2);
  const failing = createStaffAdminHandler({
    ...f.deps,
    teachers: async () => {
      throw new Error('internal detail');
    },
  });
  const failure = await failing(
    new Request(origin + '/api/staff-admin', {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer x', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'teachers' }),
    }),
  );
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { code: 'STAFF_ADMIN_UNAVAILABLE' });
});
