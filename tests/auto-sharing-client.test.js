import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeAutoShare,
  automaticField,
  projectExpression,
  FUTURE_SUMMARY,
} from '../src/auto-sharing.js';
import { createTeacherAutoFeed } from '../src/firebase/auto-sharing.js';
import { activityFingerprint } from '../src/student-activities.js';

const scope = {
  active: true,
  classId: 'alpha',
  teacherEpoch: 2,
  memberSince: { seconds: 30, nanoseconds: 9 },
};
const grant = {
  classId: 'alpha',
  teacherEpoch: 2,
  memberSince: scope.memberSince,
  grant: crypto.randomUUID(),
  color: true,
  emotions: false,
  statistics: false,
};
const consent = { service: true, teacher: true, autoShare: grant };
test('ordinary consent, invalid flags, changes to the assigned class, teacher or membership do not authorize automatic sharing', () => {
  assert.equal(activeAutoShare(consent, scope), grant);
  for (const policy of [
    { teacher: true, service: true },
    { ...consent, service: false },
    { ...consent, teacher: false },
    { ...consent, autoShare: { ...grant, color: 'true' } },
    { ...consent, autoShare: { ...grant, statistics: 1 } },
  ])
    assert.equal(activeAutoShare(policy, scope), null);
  for (const delta of [
    { active: false },
    { teacherEpoch: 3 },
    { classId: 'beta' },
    { memberSince: null },
    { memberSince: { seconds: 30, nanoseconds: 10 } },
  ])
    assert.equal(activeAutoShare(consent, { ...scope, ...delta }), null);
});
test('editing a private record, revoked grant or different activity never adds fields', () => {
  const draft = { color: '#123456', emotions: ['평온'], body: 'local', colorName: 'local' };
  assert.equal(automaticField('color', draft, null, grant), 'color');
  assert.equal(automaticField('emotion', draft, null, grant), '');
  const edit = { ...draft, id: 'saved' };
  for (const copy of [
    null,
    { grant: 'old', color: draft.color },
    { grant: grant.grant, emotions: draft.emotions },
  ])
    assert.equal(automaticField('color', edit, copy, grant), '');
  assert.equal(
    automaticField('color', edit, { grant: grant.grant, color: draft.color }, grant),
    'color',
  );
  assert.deepEqual(projectExpression(draft, 'color'), { color: '#123456' });
  assert.deepEqual(projectExpression(draft, 'emotions'), { emotions: ['평온'] });
  for (const key of ['body', 'photo', 'chat', 'summary', 'confirmedSummary'])
    assert.equal(projectExpression(draft, key), null);
  assert.equal(FUTURE_SUMMARY.shareable, false);
  assert.notEqual(
    activityFingerprint(edit, 'color'),
    activityFingerprint({ ...edit, privateOnly: true }, 'color'),
  );
});

test('a delayed teacher response cannot redisplay copies after withdrawal or a roster change', async () => {
  const delayed = Promise.withResolvers(),
    started = Promise.withResolvers();
  const visible = {
    ok: true,
    json: async () => ({ records: [{ color: '#123456' }], expiresAt: Date.now() + 60000 }),
  };
  let n = 0;
  const feed = createTeacherAutoFeed({
    onChange: () => {},
    getToken: async () => 'synthetic',
    fetchImpl: async () => {
      if (++n === 2) {
        started.resolve();
        return delayed.promise;
      }
      return visible;
    },
  });
  try {
    await feed.refresh('alpha');
    assert.equal(feed.records.length, 1);
    const pending = feed.refresh('alpha');
    await started.promise;
    assert.deepEqual(feed.records, []);
    await feed.refresh(null);
    delayed.resolve(visible);
    await pending;
    assert.deepEqual(feed.records, []);
    assert.equal(feed.failed, false);
  } finally {
    feed.clear();
  }
});
test('the teacher feed clears records on denial or expiry', async () => {
  let response;
  const feed = createTeacherAutoFeed({
    onChange: () => {},
    getToken: async () => 'synthetic',
    fetchImpl: async () => response,
  });
  try {
    for (response of [
      { ok: false },
      { ok: true, json: async () => ({ records: [{}], expiresAt: Date.now() - 1 }) },
    ]) {
      await feed.refresh('alpha');
      assert.deepEqual(feed.records, []);
      assert.equal(feed.failed, true);
    }
  } finally {
    feed.clear();
  }
});
