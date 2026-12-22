import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { studentConsentFixture } from './fixtures/student-consent.js';
import { firebaseRecordDeleteDependencies } from '../server/record-delete.mjs';
import { firebaseClassManagementDependencies } from '../server/class-management-firebase.mjs';

const uid = 'synthetic-student',
  recordId = 'same-record',
  classId = 'class-a';
const room = 'classes/' + classId;
const original = 'privateRecords/' + uid + '/records/' + recordId;
const copyPath = room + '/autoRecords/' + recordId;
const feedPath = room + '/autoFeed/status';
const policyPath = 'studentConsents/' + uid;
const memberPath = room + '/members/' + uid;
const mirrorPath = 'users/' + uid + '/enrollments/' + classId;
const student = { uid, role: 'student' };
const baseClass = { status: 'active', name: '가상 학급', consentEpoch: 1, version: 2 };

function fixture() {
  const stamp = Timestamp.now(),
    grant = randomUUID();
  const policy = {
    ...studentConsentFixture({ teacher: true }),
    autoShare: {
      classId,
      teacherEpoch: 1,
      memberSince: stamp,
      grant,
      color: true,
      emotions: false,
      statistics: false,
    },
  };
  const copy = { authorUid: uid, recordId, grant, teacherEpoch: 1 };
  const docs = new Map([
    [room, { ...baseClass }],
    ['classes/class-b', { ...baseClass, name: '가상 전입 학급' }],
    [original, { authorUid: uid }],
    [copyPath, copy],
    [policyPath, policy],
    [memberPath, { role: 'student', status: 'active', updatedAt: stamp }],
    [mirrorPath, { role: 'student', status: 'active', classId }],
  ]);
  const doc = path => ({
    path,
    collection: id => collection(path + '/' + id),
    get: async () => snap(path),
  });
  const snap = path => ({
    id: path.split('/').at(-1),
    exists: docs.has(path),
    data: () => docs.get(path),
    ref: { path, parent: { parent: { id: path.split('/').at(-3) } } },
  });
  function collection(key, group = false) {
    const filters = [];
    let n = Infinity;
    return {
      doc: id => doc(key + '/' + id),
      where(field, op, value) {
        assert.equal(op, '==');
        filters.push([field, value]);
        return this;
      },
      select() {
        return this;
      },
      limit(size) {
        n = size;
        return this;
      },
      async get() {
        const rows = [...docs.keys()]
          .filter(
            path =>
              (group ? path.split('/').at(-2) : path.split('/').slice(0, -1).join('/')) === key &&
              filters.every(([field, value]) => docs.get(path)[field] === value),
          )
          .slice(0, n)
          .map(snap);
        return { docs: rows, size: rows.length, empty: !rows.length };
      },
    };
  }
  const db = {
    doc,
    collection,
    collectionGroup: key => collection(key, true),
    getAll: async (...refs) => refs.filter(r => r.path).map(r => snap(r.path)),
    runTransaction: async fn => {
      const writes = [];
      const result = await fn({
        get: ref => {
          assert.equal(writes.length, 0);
          return ref.get();
        },
        getAll: db.getAll,
        set: (ref, value) => writes.push(() => docs.set(ref.path, value)),
        delete: ref => writes.push(() => docs.delete(ref.path)),
      });
      writes.forEach(write => write());
      return result;
    },
  };
  const servicesFactory = () => ({
    db,
    auth: { getUser: async id => ({ uid: id, customClaims: { role: 'student' } }) },
  });
  const deletion = firebaseRecordDeleteDependencies({ servicesFactory });
  const admin = firebaseClassManagementDependencies({
    servicesFactory,
    env: { CLASS_MANAGEMENT_ENABLED: 'true' },
  });
  const preview = mode =>
    admin.preview(
      {
        change: {
          kind: 'membership',
          mode,
          role: 'student',
          uids: [uid],
          version: 2,
          classId: mode === 'move' ? 'class-b' : classId,
          ...(mode === 'move' ? { fromClassId: classId } : {}),
        },
        reason: 'student-transfer',
      },
      { uid: 'synthetic-admin' },
    );
  return {
    docs,
    policy,
    copy,
    preview,
    remove: () => deletion.deleteRecord({ uid, recordId }, student),
  };
}

test('current automatic copy prevents deletion of its original, even across a recheck', async () => {
  const { docs, remove } = fixture();
  await assert.rejects(remove(), { code: 'WITHDRAW_REQUIRED' });
  assert.ok(docs.has(original) && docs.has(copyPath));
  assert.equal(docs.has(feedPath), false);
});
test('stale automatic copies are removed with the original without touching unrelated records', async () => {
  for (const revoke of [
    f => delete f.policy.autoShare,
    f => (f.policy.autoShare.grant = randomUUID()),
    f => (f.policy.choices.teacher = false),
    f => f.policy.schoolYear--,
    f => f.docs.get(room).consentEpoch++,
    f => (f.docs.get(memberPath).updatedAt = Timestamp.fromMillis(1)),
    f => (f.docs.get(mirrorPath).status = 'inactive'),
  ]) {
    const f = fixture();
    revoke(f);
    const other = 'classes/class-b/autoRecords/' + recordId;
    const foreignPath = 'other/id/autoRecords/' + recordId;
    f.docs.set(other, { ...f.copy, authorUid: 'other' });
    f.docs.set(foreignPath, f.copy);
    assert.deepEqual(await f.remove(), { alreadyDeleted: false });
    assert.equal(f.docs.has(original), false);
    assert.equal(f.docs.has(copyPath), false);
    assert.ok(f.docs.has(other) && f.docs.has(foreignPath));
    assert.deepEqual(Object.keys(f.docs.get(feedPath)), ['updatedAt']);
    assert.equal(f.docs.has('classes/class-b/autoFeed/status'), false);
    assert.deepEqual(await f.remove(), { alreadyDeleted: true });
  }
});
test('manual sharing and active submissions still block cleanup of an obsolete automatic copy', async () => {
  for (const collection of ['sharedRecords', 'activities/a/submissions']) {
    const f = fixture();
    delete f.policy.autoShare;
    f.docs.set(room + '/' + collection + '/' + recordId, {
      authorUid: uid,
      recordId,
      active: true,
    });
    await assert.rejects(f.remove(), { code: 'WITHDRAW_REQUIRED' });
    assert.ok(f.docs.has(copyPath) && f.docs.has(original));
  }
});
test('student transfer and removal require withdrawal of an active automatic grant before the first copy', async () => {
  for (const mode of ['move', 'remove']) {
    const { docs, preview, policy } = fixture();
    docs.delete(copyPath);
    await assert.rejects(preview(mode), { code: 'CONSENT_WITHDRAWAL_REQUIRED' });
    delete policy.autoShare;
    assert.match((await preview(mode)).review, /^[a-f0-9]{64}$/);
  }
});
test('old teacher, expired, or superseded membership grants do not block transfer', async () => {
  for (const expire of [
    f => f.docs.get(room).consentEpoch++,
    f => f.policy.schoolYear--,
    f => (f.docs.get(memberPath).updatedAt = Timestamp.fromMillis(1)),
  ]) {
    const f = fixture();
    expire(f);
    assert.match((await f.preview('move')).review, /^[a-f0-9]{64}$/);
  }
});
