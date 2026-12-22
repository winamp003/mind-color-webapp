import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { studentConsentFixture } from './fixtures/student-consent.js';
import { consentTerm } from '../src/consent-policy.js';
import { createAutoSharingHandler } from '../server/auto-sharing.mjs';
import netlify from '../netlify/functions/auto-sharing.mjs';
import vercel from '../api/auto-sharing.mjs';

const origin = 'https://example.test',
  classId = 'class-a',
  teacherId = 'teacher-a',
  uid = 'student-a';
const permissionPath = 'studentConsents/' + uid;
const recordPath = 'classes/' + classId + '/autoRecords/r1';
const room = 'classes/' + classId;
const member = id => room + '/members/' + id;
const enrollment = id => 'users/' + id + '/enrollments/' + classId;
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
const request = (body = { classId }, headers = {}, method = 'POST') =>
  new Request(origin + '/.netlify/functions/auto-sharing', {
    method,
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      Authorization: 'Bearer synthetic',
      ...headers,
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });

function fixture() {
  const createdAt = Timestamp.now();
  const grant = randomUUID();
  const policy = {
    ...studentConsentFixture({ teacher: true }),
    autoShare: {
      classId,
      teacherEpoch: 2,
      memberSince: createdAt,
      grant,
      color: true,
      emotions: true,
      statistics: false,
    },
  };
  const copy = {
    authorUid: uid,
    recordId: 'r1',
    teacherEpoch: 2,
    grant,
    date: today,
    statistics: false,
    color: '#332211',
    emotions: ['차분함'],
    createdAt,
    updatedAt: createdAt,
  };
  const docs = new Map([
    [room, { status: 'active', consentEpoch: 2 }],
    [permissionPath, policy],
    [recordPath, copy],
  ]);
  const users = new Map();
  for (const [id, role] of [
    [teacherId, 'teacher'],
    [uid, 'student'],
  ]) {
    users.set(id, { uid: id, disabled: false, customClaims: { role } });
    docs.set(member(id), { role, status: 'active', updatedAt: createdAt });
    docs.set(enrollment(id), { role, status: 'active', classId });
  }
  const identity = { uid: teacherId, role: 'teacher', auth_time: Math.floor(Date.now() / 1000) };
  const reads = [];
  const snapshot = path => ({
    id: path.split('/').at(-1),
    exists: docs.has(path),
    data: () => docs.get(path),
  });
  const doc = path => ({
    path,
    collection: name => collection(path + '/' + name),
    get: async () => {
      assert.equal(path, 'accountAccess/' + teacherId);
      return snapshot(path);
    },
  });
  const collection = path => ({
    doc: name => doc(path + '/' + name),
    where: (field, op, value) => ({ path, field, op, value }),
  });
  const read = async ref => {
    reads.push(ref.path);
    if (!ref.field) return snapshot(ref.path);
    assert.equal(ref.op, '==');
    return {
      docs: [...docs.entries()]
        .filter(([path, data]) => path.startsWith(ref.path + '/') && data[ref.field] === ref.value)
        .map(([path]) => snapshot(path)),
    };
  };
  const db = {
    doc,
    collection,
    runTransaction: callback =>
      callback({ get: read, getAll: (...refs) => Promise.all(refs.map(read)) }),
  };
  const auth = {
    verifyIdToken: async (_, checkRevoked) => {
      assert.equal(checkRevoked, true);
      return identity;
    },
    getUser: async id => users.get(id),
    getUsers: async group => ({ users: group.map(({ uid }) => users.get(uid)).filter(Boolean) }),
  };
  const run = createAutoSharingHandler({ servicesFactory: () => ({ auth, db }) });
  return { run, identity, users, docs, copy, policy, reads, auth };
}

test('both web adapters reject missing credentials, foreign origins and non-POST calls', async () => {
  for (const handle of [netlify, vercel.fetch]) {
    assert.equal((await handle(request({ classId }, { Authorization: '' }))).status, 401);
    assert.equal(
      (await handle(request({ classId }, { Origin: 'https://other.test' }))).status,
      403,
    );
    assert.equal(
      (await handle(request({ classId }, { 'Sec-Fetch-Site': 'cross-site' }))).status,
      403,
    );
    assert.equal((await handle(request({ classId }, {}, 'GET'))).status, 405);
  }
});
test('automatic sharing accepts only a single class id and never a chosen identity', async () => {
  const { run, reads } = fixture();
  for (const body of [
    { classId, uid },
    { classId, role: 'teacher' },
    { classId: 'a/b' },
    { classId: '..' },
    {},
    { classId: 'x'.repeat(4096) },
  ])
    assert.equal((await run(request(body))).status, 400);
  assert.equal((await run(request({ classId }, { 'Content-Type': 'text/plain' }))).status, 400);
  assert.deepEqual(reads, []);
});
test('only the current teacher sees the exact permitted fields and expiry', async () => {
  const { run, reads, copy, policy } = fixture();
  const response = await run(request());
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const expected = {
    authorUid: uid,
    recordId: 'r1',
    date: today,
    color: copy.color,
    emotions: copy.emotions,
    statistics: false,
  };
  assert.deepEqual(await response.json(), { records: [expected], expiresAt: consentTerm().ends });
  delete copy.color;
  policy.autoShare.color = false;
  policy.autoShare.statistics = copy.statistics = true;
  const second = await (await run(request())).json();
  delete expected.color;
  assert.deepEqual(second.records, [{ ...expected, statistics: true }]);
  assert.ok(reads.includes(permissionPath));
  assert.ok(
    reads.every(path => !path.includes('privateRecords') && !path.includes('sharedRecords')),
  );
});
test('different teachers, stale claims, revoked sessions and invalid memberships are denied', async () => {
  for (const [mutate, status] of [
    [
      f => {
        f.identity.role = 'student';
      },
      403,
    ],
    [
      f => {
        f.users.get(teacherId).disabled = true;
      },
      403,
    ],
    [
      f => {
        f.users.get(teacherId).customClaims.role = 'admin';
      },
      403,
    ],
    [
      f => {
        f.docs.get(room).status = 'inactive';
      },
      403,
    ],
    [
      f => {
        f.docs.get(member(teacherId)).status = 'inactive';
      },
      403,
    ],
    [
      f => {
        f.docs.get(enrollment(teacherId)).classId = 'another-class';
      },
      403,
    ],
    [
      f => {
        f.docs.delete(enrollment(teacherId));
      },
      403,
    ],
    [
      f => {
        f.docs.set('accountAccess/' + teacherId, { blocked: true });
      },
      401,
    ],
    [
      f => {
        f.docs.set('adminLocks/account-management', {});
      },
      409,
    ],
    [
      f => {
        f.auth.verifyIdToken = async () => {
          throw Error('private upstream reason');
        };
      },
      401,
    ],
  ]) {
    const f = fixture();
    mutate(f);
    const response = await f.run(request());
    assert.equal(response.status, status);
    assert.deepEqual(Object.keys(await response.json()), ['error']);
    assert.equal(f.reads.includes(room + '/autoRecords'), false);
  }
  const f = fixture();
  assert.equal((await f.run(request({ classId: 'other' }))).status, 403);
});
test('changed membership, account suspension, expired or withdrawn scope never revives an old copy', async () => {
  for (const mutate of [
    f => {
      f.docs.get(room).consentEpoch++;
    },
    f => {
      f.docs.get(member(uid)).status = 'inactive';
    },
    f => {
      f.docs.get(member(uid)).updatedAt = Timestamp.fromMillis(1);
    },
    f => {
      f.docs.get(enrollment(uid)).role = 'teacher';
    },
    f => {
      f.docs.get(enrollment(uid)).status = 'inactive';
    },
    f => {
      f.docs.set('accountAccess/' + uid, { blocked: true });
    },
    f => {
      f.users.get(uid).disabled = true;
    },
    f => {
      f.users.get(uid).customClaims.role = 'teacher';
    },
    f => {
      f.users.delete(uid);
    },
    f => {
      f.policy.choices.teacher = false;
    },
    f => {
      f.policy.schoolYear--;
    },
    f => {
      delete f.policy.autoShare;
    },
    f => {
      f.policy.autoShare.grant = randomUUID();
    },
    f => {
      f.policy.autoShare.classId = 'other';
    },
    f => {
      f.policy.autoShare.teacherEpoch++;
    },
    f => {
      f.policy.autoShare.color = false;
    },
    f => {
      f.policy.autoShare.emotions = false;
    },
    f => {
      f.copy.statistics = true;
    },
    f => {
      f.copy.recordId = 'other';
    },
    f => {
      f.copy.authorUid = 'other';
    },
    f => {
      f.copy.color = 'unconfirmed';
    },
    f => {
      f.copy.emotions = [''];
    },
    f => {
      f.copy.body = 'private';
    },
    f => {
      f.copy.colorName = 'free-form';
    },
    f => {
      f.copy.photo = 'file';
    },
    f => {
      f.copy.aiSummary = 'not approved';
    },
    f => {
      f.copy.date = '2026-02-31';
    },
    f => {
      f.docs.delete(recordPath);
    },
  ]) {
    const f = fixture();
    mutate(f);
    const response = await f.run(request());
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).records, []);
  }
});
test('unknown backend failure returns no record or upstream text', async () => {
  const f = fixture();
  f.auth.getUsers = async () => {
    throw Error('private upstream reason');
  };
  const response = await f.run(request());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: { code: 'SERVER_UNAVAILABLE' } });
});
