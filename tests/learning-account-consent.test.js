import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { consentTerm, consentUpdate, emptyConsent } from '../src/consent-policy.js';
import { firebaseLearningWorksheetDependencies } from '../server/learning-worksheet-firebase.mjs';
import {
  createLearningWorksheetService,
  WORKSHEET_FIXED_FIELDS,
} from '../server/learning-worksheet-core.mjs';

const student = { uid: 'test-learner', role: 'student' };
const teacher = { uid: 'test-instructor', role: 'teacher' };
const classId = 'test-class';
const policyPath = 'studentConsents/' + student.uid;
const consentPath = 'learningConsents/' + student.uid + '/classes/' + classId;
const sourcePath = 'classes/' + classId + '/sharedRecords/sample';
const blocked = { code: 'LEARNING_CONSENT_REQUIRED' };

function annualChoice(now = Date.now()) {
  return {
    ...consentUpdate(null, { ...emptyConsent(), service: true, learning: true }, randomUUID(), now),
    updatedAt: Timestamp.fromMillis(now),
    expiresAt: Timestamp.fromMillis(consentTerm(now).ends),
  };
}

// Use the real Firebase adapter with an in-process transaction. A standalone
// consent read outside the transaction is an error, as is any model request.
function fixture() {
  const docs = new Map([
    ['classes/' + classId, { consentEpoch: 1 }],
    [
      sourcePath,
      {
        createdAt: new Timestamp(1700000000, 0),
        authorUid: student.uid,
        teacherEpoch: 1,
        emotions: ['기대'],
      },
    ],
    [
      'learningWorksheetAssets/test-source',
      { ownerUid: teacher.uid, classId, sha256: 'a'.repeat(64) },
    ],
  ]);
  for (const { uid, role } of [student, teacher]) {
    const member = { role, status: 'active' };
    docs.set('classes/' + classId + '/members/' + uid, member);
    docs.set('users/' + uid + '/enrollments/' + classId, member);
  }
  const snapshot = path => ({ exists: docs.has(path), data: () => docs.get(path) });
  const doc = path => ({
    path,
    collection: name => collection(path + '/' + name),
    get: async () => {
      assert.notEqual(path, policyPath);
      return snapshot(path);
    },
  });
  const collection = path => ({ doc: id => doc(path + '/' + id) });
  const reads = [];
  const db = {
    doc,
    collection,
    runTransaction: callback =>
      callback({
        get: async ref => {
          reads.push(ref.path);
          return snapshot(ref.path);
        },
        getAll: async (...refs) => refs.map(ref => snapshot(ref.path)),
        set: (ref, data) => docs.set(ref.path, data),
      }),
  };
  const auth = {
    getUser: async uid => ({ customClaims: { role: uid === student.uid ? 'student' : 'teacher' } }),
  };
  const deps = firebaseLearningWorksheetDependencies({
    env: { LEARNING_WORKSHEETS_ENABLED: 'true' },
    servicesFactory: () => ({ auth, db }),
    fetchImpl: () => assert.fail('No network request expected'),
  });
  const service = createLearningWorksheetService(deps);
  const consent = (enabled = true, requestId = randomUUID()) =>
    service.execute(
      { classId, action: 'consent', enabled, sourceId: 'sample', requestId },
      student,
    );
  const create = (useEmotion = true) =>
    service.execute(
      {
        classId,
        action: 'create',
        requestId: randomUUID(),
        studentId: student.uid,
        base: {
          title: '가상 학습지',
          subject: '과학',
          unit: '에너지',
          fixed: Object.fromEntries(WORKSHEET_FIXED_FIELDS.map(key => [key, '가상 기준'])),
          items: [{ id: 'q1', prompt: '발전 원리를 설명하세요.', points: 5, answerLines: 2 }],
          editable: ['instruction'],
          source: { assetId: 'test-source', sha256: 'a'.repeat(64), extractionConfirmed: true },
        },
        support: useEmotion ? { useEmotion, emotionSourceId: 'sample' } : { useEmotion },
      },
      teacher,
    );
  return { consent, create, docs, reads, service };
}

test('worksheet consent requires current annual consent but withdrawal and basic use do not', async () => {
  const { docs, consent, create, reads } = fixture();
  assert.equal((await create(false)).worksheet.support.useEmotion, false);
  assert.ok(!reads.includes(policyPath));
  await assert.rejects(consent(), blocked);
  docs.set(policyPath, annualChoice(consentTerm().starts - 1));
  await assert.rejects(consent(), blocked);
  assert.equal(docs.has(consentPath), false);
  docs.set(policyPath, annualChoice());
  const accepted = await consent();
  assert.equal(accepted.consent.enabled, true);
  assert.equal(docs.get(consentPath).learningGrant, docs.get(policyPath).learningGrant);
  assert.ok(reads.includes(policyPath));
  docs.delete(policyPath);
  await assert.rejects(create(), blocked);
  reads.length = 0;
  assert.equal((await consent(false)).consent.enabled, false);
  assert.ok(!reads.includes(policyPath));
});

test('renewal cannot reactivate prior worksheet grants, approved revisions or stale request replies', async () => {
  const { docs, consent, create, service } = fixture();
  docs.set(policyPath, annualChoice());
  const requestId = randomUUID();
  const accepted = await consent(true, requestId);
  assert.deepEqual(await consent(true, requestId), accepted);
  const { worksheet } = await create();
  const detail = () =>
    service.execute({ classId, action: 'detail', worksheetId: worksheet.id }, teacher);
  assert.equal((await detail()).worksheet.support.useEmotion, true);
  docs.set(policyPath, annualChoice());
  await assert.rejects(consent(true, requestId), blocked);
  await assert.rejects(create(), blocked);
  assert.equal((await detail()).consentRecoveryRequired, true);
  await consent();
  await assert.rejects(consent(true, requestId), { code: 'REQUEST_CONFLICT' });
  assert.equal((await detail()).consentRecoveryRequired, true);
  assert.equal((await create()).worksheet.support.useEmotion, true);
  delete docs.get(consentPath).learningGrant;
  await assert.rejects(create(), blocked);
});

test('renewing a source share for a new class teacher still requires fresh worksheet consent', async () => {
  const { docs, consent, create } = fixture();
  docs.set(policyPath, annualChoice());
  await consent();
  docs.get('classes/' + classId).consentEpoch++;
  docs.get(sourcePath).teacherEpoch++;
  await assert.rejects(create(), blocked);
  await consent();
  assert.equal((await create()).worksheet.support.useEmotion, true);
});

test('sharing a record again or changing emotions requires a new individual grant', async () => {
  const { docs, consent, create } = fixture();
  docs.set(policyPath, annualChoice());
  const allowed = await consent();
  assert.equal(Object.hasOwn(allowed.consent, 'sourceHash'), false);
  const previous = docs.get(sourcePath);
  docs.delete(sourcePath);
  await assert.rejects(create(), { code: 'SHARING_CONSENT_REQUIRED' });
  docs.set(sourcePath, { ...previous, createdAt: new Timestamp(1700000000, 1000) });
  await assert.rejects(create(), blocked);
  await consent();
  assert.equal((await create()).worksheet.support.useEmotion, true);
  docs.get(sourcePath).emotions = ['차분함'];
  await assert.rejects(create(), blocked);
  await consent();
  assert.equal((await create()).worksheet.support.useEmotion, true);
  delete docs.get(sourcePath).createdAt;
  await assert.rejects(consent(), { code: 'SHARING_CONSENT_REQUIRED' });
});
