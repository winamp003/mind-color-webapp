// 한꺼번에 승인 of several students of the same class (docs/ROLES_AND_FIRST_LOGIN_20261220.md §3).
// Approving one student assigns them to the class, which moves the class version that every review
// binds. The browser controller is wired to the real request server here, so the test sees the
// same review hashes and version checks. Synthetic people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIST_TABS,
  handleRequest,
  listAccount,
  proposedRequest,
  requestInput,
} from '../server/class-requests-core.mjs';
import { ClassManagementError, classFail, classHash } from '../server/class-management-core.mjs';
import { ApprovalError } from '../server/user-approval-core.mjs';
import { createClassRequestsController } from '../src/class-requests.js';
import { schoolYearOf } from '../src/school-roster.js';

// A fixed day of the 2026 school year, the year the class table covers (src/school-classes.js).
const ms = Date.parse('2026-12-23T03:00:00Z');
const year = schoolYearOf(ms);
const ids = n => 'abcabcab-1234-4444-abcd-00000000000' + n;
function person(uid, claims = {}) {
  return {
    uid,
    email: uid + '@example.test',
    metadata: { creationTime: '2026-12-20T00:00:00Z' },
    customClaims: claims,
  };
}
const admin = {
  role: 'admin',
  identity: { uid: 'virtual-admin', role: 'admin' },
  user: person('virtual-admin', { role: 'admin' }),
};

// Students who all belong in 2학년 3반 by their number, and the real request server around them.
function school(count = 3) {
  const room = {
    id: 'c23',
    name: '가상 2-3',
    year,
    grade: 11,
    section: '3',
    status: 'active',
    version: 4,
  };
  const people = new Map([[admin.identity.uid, admin.user]]);
  const rows = [];
  for (let n = 1; n <= count; n++) {
    const applicant = person('applicant-' + n);
    people.set(applicant.uid, applicant);
    const profile = {
      entryYear: year - 1,
      studentNumber: '2031' + n,
      name: ['가상 하나', '가상 두리', '가상 세리'][n - 1],
    };
    rows.push({
      ...proposedRequest(
        applicant,
        requestInput({ action: 'submit', kind: 'student-role', profile }, ms),
        { assigned: [], classes: [] },
        ms,
      ),
      id: ids(n),
      status: 'pending',
      createdAt: n,
    });
  }
  const calls = { assigned: [], approve: [], preview: [] };
  const jobs = new Map(),
    runs = new Map();
  let ops = 0;
  const pad = n => String(n).padStart(11, '0');
  const patchJob = (id, { steps, stepIds, ...rest }) => {
    const job = jobs.get(id);
    Object.assign(job, rest, {
      steps: { ...job.steps, ...steps },
      stepIds: { ...job.stepIds, ...stepIds },
    });
  };
  const hooks = { afterAssign: () => {}, previewDown: false };
  const deps = {
    now: () => ms,
    rows: async () => rows.map(row => ({ ...row })),
    // The paged administrator list (가입·승인 개편 v2 3A) reads one tab and the accounts.
    tabRows: async tab =>
      rows.filter(row => LIST_TABS[tab].includes(row.status)).map(row => ({ ...row })),
    allAccounts: async () => [...people.values()].map(listAccount),
    find: async (actor, id) => {
      const row = rows.find(item => item.id === id);
      if (!row) classFail(404, 'REQUEST_NOT_FOUND');
      return { ...row };
    },
    context: async () => ({ assigned: [], classes: [] }),
    classList: async () => [{ ...room }],
    paperStatus: async () => new Map(),
    // Each approval's job (3B) is kept with its request, as the Firestore transaction does.
    transition: async (actor, item, status, reason, operationId, options = {}) => {
      const row = rows.find(each => each.id === item.id);
      row.status = status;
      const id = status === 'processing' ? 'abcabcab-1234-4444-abcd-9' + pad(++ops) : operationId;
      if (options.job) jobs.set(id, { ...options.job, id });
      if (options.jobPatch && jobs.has(id)) patchJob(id, options.jobPatch);
      const state = options.job?.state ?? options.jobPatch?.state;
      if (state) row.jobState = state;
      row.operationId = status === 'pending' ? null : id;
      return id;
    },
    recordJob: async (id, patch) => patchJob(id, patch),
    saveJob: async (item, id, patch) => {
      patchJob(id, patch);
      rows.find(row => row.id === item.id).jobState = patch.state;
    },
    // The administrator's current run (3B): the controller starts one and reads it back after.
    startRun: async (uid, run) => {
      runs.set(uid, { ...run });
    },
    readRun: async uid => runs.get(uid) ?? null,
    closeRun: async uid => {
      if (runs.has(uid)) runs.get(uid).closed = true;
    },
    runJobs: async runId => [...jobs.values()].filter(job => job.runId === runId),
    requestsByIds: async wanted =>
      new Map(rows.filter(row => wanted.includes(row.id)).map(row => [row.id, { ...row }])),
    approval: {
      getUser: async uid => people.get(uid),
      readApproval: async () => null,
      reserveApproval: async () => {},
      updateApproval: async () => {},
      setClaims: async (uid, claims) => {
        people.get(uid).customClaims = claims;
      },
    },
    // Like the class server: a change made for an older version is refused; a change moves it on.
    classes: {
      preview: async input => ({ review: classHash(input) }),
      apply: async input => {
        if (input.change.version !== room.version) classFail(409, 'CLASS_CHANGED');
        room.version++;
        calls.assigned.push({ uid: input.change.uids[0], version: input.change.version });
        hooks.afterAssign(room);
        return { operation: { status: 'completed', id: input.requestId } };
      },
    },
    saveRoster: async () => {},
    addSubjects: async () => {},
  };
  const serve = body => handleRequest(deps, admin, requestInput(body, ms), 'token');
  // The HTTP shape the browser controller expects (server/class-requests-core.mjs handler).
  const send = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action === 'approve') calls.approve.push(body.id);
    if (body.action === 'bulk-preview') calls.preview.push(body.items.map(item => item.id));
    if (body.action === 'bulk-preview' && hooks.previewDown)
      return Response.json({ code: 'REQUESTS_UNAVAILABLE' }, { status: 503 });
    try {
      return Response.json(await serve(body));
    } catch (error) {
      if (error instanceof ClassManagementError || error instanceof ApprovalError)
        return Response.json({ code: error.code }, { status: error.status });
      return Response.json({ code: 'REQUESTS_UNAVAILABLE' }, { status: 503 });
    }
  };
  const controller = createClassRequestsController({
    now: () => ms,
    getToken: async () => 'synthetic',
    send,
    onChange() {},
    onApplied() {},
    onDenied() {
      throw Error('unexpected denial');
    },
  });
  return { room, rows, calls, hooks, deps, serve, controller, jobs, runs };
}
async function previewAll(c) {
  c.reset('admin');
  await c.act('refresh');
  await c.act('select-all');
  await c.act('bulk-preview');
  return c.state.bulk;
}

test('three students of the same class are all approved and assigned in one bulk approval', async () => {
  const s = school(3);
  const bulk = await previewAll(s.controller);
  assert.equal(bulk.items.length, 3);
  assert.ok(bulk.items.every(item => item.review && item.plan?.classroom?.id === 'c23'));
  await s.controller.act('bulk-approve');
  const result = s.controller.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    [ids(1), ids(2), ids(3)],
  );
  assert.deepEqual(
    [result.skipped, result.verify, result.notRun, result.roleOnly],
    [[], [], [], []],
  );
  assert.equal(result.stop, '');
  assert.deepEqual(
    s.rows.map(row => row.status),
    ['approved', 'approved', 'approved'],
  );
  // Each student went into the class at the version that followed the previous student.
  assert.deepEqual(
    s.calls.assigned.map(item => [item.uid, item.version]),
    [
      ['applicant-1', 4],
      ['applicant-2', 5],
      ['applicant-3', 6],
    ],
  );
  assert.equal(s.room.version, 7);
  // One preview of all, then a fresh review for each student right before their approval.
  assert.deepEqual(s.calls.preview, [[ids(1), ids(2), ids(3)], [ids(1)], [ids(2)], [ids(3)]]);
  // The run (3B) holds the three students, each with one complete job of that run.
  const status = await s.serve({ action: 'run-status' });
  assert.equal(status.run.total, 3);
  assert.equal(status.run.counts.complete, 3);
  assert.deepEqual(
    [...s.jobs.values()].map(job => [job.requestId, job.state, job.runId]),
    [ids(1), ids(2), ids(3)].map(id => [id, 'complete', status.run.id]),
  );
});

test('a single approval still refuses a review taken before the class changed', async () => {
  const s = school(2);
  // Every reviewed request carries the profile the administrator saw (가입·승인 개편 v2 1단계).
  const reviewed = row => ({
    grade: row.profile.grade,
    section: row.profile.section,
    number: row.profile.number,
    name: row.profile.name,
  });
  const items = s.rows.map(row => ({ id: row.id, classId: 'c23', profile: reviewed(row) }));
  const first = await s.serve({ action: 'bulk-preview', items });
  const reason = '학번과 이름을 확인했어요';
  const approve = (n, review) =>
    s.serve({
      action: 'approve',
      id: ids(n),
      review,
      reason,
      classId: 'c23',
      profile: reviewed(s.rows[n - 1]),
    });
  assert.equal((await approve(1, first.items[0].review)).ok, true);
  // The second review bound class version 4; the class is at version 5 now.
  await assert.rejects(approve(2, first.items[1].review), { code: 'STALE_REQUEST' });
  assert.equal(s.rows[1].status, 'pending');
  const again = await s.serve({ action: 'bulk-preview', items: [items[1]] });
  assert.notEqual(again.items[0].review, first.items[1].review);
  assert.deepEqual(again.items[0].plan, first.items[1].plan);
  assert.equal((await approve(2, again.items[0].review)).ok, true);
});

// A changed plan skips that student only (가입·승인 개편 v2 3A): the renamed class changes the plan of
// both later students, so neither is approved and both are reported as skipped.
test('a class that changed what the administrator saw skips the students it changed', async () => {
  const s = school(3);
  await previewAll(s.controller);
  // The class is renamed while the first student is being assigned.
  s.hooks.afterAssign = room => {
    room.name = '가상 2-3 새 이름';
    s.hooks.afterAssign = () => {};
  };
  await s.controller.act('bulk-approve');
  const result = s.controller.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    [ids(1)],
  );
  assert.deepEqual(
    result.skipped.map(item => [item.id, item.code]),
    [
      [ids(2), 'PLAN_CHANGED'],
      [ids(3), 'PLAN_CHANGED'],
    ],
  );
  assert.deepEqual([result.verify, result.notRun, result.stop], [[], [], '']);
  assert.deepEqual(s.calls.approve, [ids(1)]);
  assert.deepEqual(
    s.rows.map(row => row.status),
    ['approved', 'pending', 'pending'],
  );
});

test('a student whose request closed meanwhile is skipped and the others are still approved', async () => {
  const s = school(3);
  await previewAll(s.controller);
  s.rows[1].status = 'cancelled';
  await s.controller.act('bulk-approve');
  const result = s.controller.state.bulk.result;
  assert.deepEqual(
    result.complete.map(item => item.id),
    [ids(1), ids(3)],
  );
  assert.deepEqual(
    result.skipped.map(item => item.id),
    [ids(2)],
  );
  assert.deepEqual([result.verify, result.notRun, result.stop], [[], [], '']);
  assert.deepEqual(s.calls.approve, [ids(1), ids(3)]);
  assert.deepEqual(
    s.calls.assigned.map(item => item.uid),
    ['applicant-1', 'applicant-3'],
  );
});

test('an unknown answer to the fresh review stops the rest without approving', async () => {
  const s = school(2);
  await previewAll(s.controller);
  s.hooks.previewDown = true;
  await s.controller.act('bulk-approve');
  assert.deepEqual(s.calls.approve, []);
  const result = s.controller.state.bulk.result;
  assert.deepEqual([result.complete, result.roleOnly, result.verify], [[], [], []]);
  // The first student's review got no answer and the second was never tried: both not run.
  assert.deepEqual(
    result.notRun.map(item => item.id),
    [ids(1), ids(2)],
  );
  assert.equal(result.stop, 'PREVIEW');
  assert.deepEqual(
    s.rows.map(row => row.status),
    ['pending', 'pending'],
  );
});

// tests/firebase-e2e/first-login-approval.spec.js "corrects a name and approves two students at
// once": the corrected name is part of what the administrator saw, so it goes with the bulk preview,
// with each fresh review and with each approval, and the fresh plan still matches (no stop).
test('a name corrected before the bulk preview goes with every fresh review and approval', async () => {
  const s = school(2);
  const saved = [];
  s.deps.saveRoster = async (uid, role, profile) => {
    saved.push([uid, role, profile.name, profile.studentNumber]);
  };
  const c = s.controller;
  c.reset('admin');
  await c.act('refresh');
  await c.act('edit', ids(2));
  assert.equal(c.state.choices[ids(2)].editing, true);
  const field = { dataset: { requestField: 'edit-name', id: ids(2) }, value: '가상 고친 이름' };
  assert.equal(c.input({ target: field, type: 'input', isComposing: false }), true);
  for (const id of [ids(1), ids(2)])
    c.change({ target: { dataset: { requestField: 'select', id }, checked: true } });
  await c.act('bulk-preview');
  const corrected = c.state.bulk.items.find(item => item.id === ids(2));
  assert.equal(corrected.plan.profile.name, '가상 고친 이름');
  assert.equal(corrected.extras.profile.name, '가상 고친 이름');
  await c.act('bulk-approve');
  assert.deepEqual(
    c.state.bulk.result.complete.map(item => item.id),
    [ids(1), ids(2)],
  );
  assert.equal(c.state.bulk.result.stop, '');
  assert.deepEqual(s.calls.approve, [ids(1), ids(2)]);
  assert.deepEqual(s.calls.preview, [[ids(1), ids(2)], [ids(1)], [ids(2)]]);
  assert.deepEqual(saved, [
    ['applicant-1', 'student', '가상 하나', '20311'],
    ['applicant-2', 'student', '가상 고친 이름', '20312'],
  ]);
  assert.deepEqual(
    s.rows.map(row => row.status),
    ['approved', 'approved'],
  );
});
