import test, { before, beforeEach, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
  setLogLevel,
} from 'firebase/firestore';
setLogLevel('silent');
let env;
const CID = 'class-demo',
  AID = 'color-day';
const privatePath = (uid, rid = 'private-a') => `privateRecords/${uid}/records/${rid}`;
const sharePath = (rid = 'private-a', cid = CID) => `classes/${cid}/sharedRecords/${rid}`;
const submissionPath = (rid = 'private-a', cid = CID) =>
  `classes/${cid}/activities/${AID}/submissions/${rid}`;
const feedbackPath = (fid = 'shared_private-a', cid = CID) => `classes/${cid}/feedback/${fid}`;
const consentPath = uid => 'studentConsents/' + uid;
const historyPath = (uid, row) => consentPath(uid) + '/events/' + row.eventId;
function schoolConsent(revision = 1, choices = {}, fields = {}) {
  const now = new Date(Date.now() + 9 * 3600000);
  const schoolYear = now.getUTCFullYear() - (now.getUTCMonth() < 2 ? 1 : 0);
  const eventId = randomUUID();
  return {
    version: 1,
    schoolYear,
    revision,
    eventId,
    expiresAt: Timestamp.fromMillis(Date.UTC(schoolYear + 1, 2, 1) - 9 * 3600000),
    updatedAt: serverTimestamp(),
    choices: {
      service: true,
      text: false,
      photo: false,
      research: false,
      teacher: false,
      learning: false,
      ...choices,
    },
    learningGrant: choices.learning ? eventId : '',
    ...fields,
  };
}
function consentBatch(db, uid, current, history = current) {
  const batch = writeBatch(db);
  batch.set(doc(db, consentPath(uid)), current);
  batch.set(doc(db, historyPath(uid, current)), history);
  return batch;
}
function content(uid = 'student-a', overrides = {}) {
  return {
    authorUid: uid,
    title: '오늘의 장면',
    body: '내가 정한 의미를 기록해요.',
    color: '#A8BFCF',
    colorName: '내가 고른 색',
    emotions: ['편안해요'],
    date: '2026-11-28',
    createdAt: Timestamp.fromMillis(1),
    updatedAt: Timestamp.fromMillis(1),
    ...overrides,
  };
}
const fresh = (overrides = {}) =>
  content('student-a', {
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  });
const dbFor = (uid, role) => env.authenticatedContext(uid, role ? { role } : {}).firestore();
const a = () => dbFor('student-a', 'student'),
  b = () => dbFor('student-b', 'student'),
  teacher = () => dbFor('teacher-approved', 'teacher');
before(async () => {
  const hostValue = process.env.FIRESTORE_EMULATOR_HOST;
  if (!hostValue || !/^(127\.0\.0\.1|localhost):\d+$/.test(hostValue))
    throw Error('Explicit local Firestore emulator required.');
  const [host, port] = hostValue.split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-mind-color',
    firestore: {
      host,
      port: Number(port),
      rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'),
    },
  });
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore(),
      batch = writeBatch(db);
    for (const uid of [
      'student-a',
      'student-b',
      'teacher-approved',
      'teacher-unapproved',
      'teacher-other',
      'admin',
    ])
      batch.set(doc(db, `users/${uid}`), {
        displayName: uid,
        createdAt: Timestamp.fromMillis(1),
        updatedAt: Timestamp.fromMillis(1),
      });
    batch.set(doc(db, `classes/${CID}`), { name: '가상 학급' });
    batch.set(doc(db, 'classes/class-other'), { name: '다른 학급' });
    for (const [uid, role, status] of [
      ['student-a', 'student', 'active'],
      ['student-b', 'student', 'active'],
      ['teacher-approved', 'teacher', 'active'],
      ['teacher-unapproved', 'teacher', 'pending'],
    ])
      batch.set(doc(db, `classes/${CID}/members/${uid}`), { role, status, displayName: uid });
    batch.set(doc(db, 'classes/class-other/members/teacher-other'), {
      role: 'teacher',
      status: 'active',
      displayName: '다른 교사',
    });
    batch.set(doc(db, `users/student-a/enrollments/${CID}`), {
      classId: CID,
      className: '가상 학급',
      role: 'student',
      status: 'active',
    });
    batch.set(doc(db, `classes/${CID}/activities/${AID}`), {
      title: '색으로 전하는 하루',
      description: '자신의 말로 표현해요.',
      dueDate: '2026-12-05',
    });
    // Existing record tests exercise students who have explicitly opted into saving and sharing.
    for (const uid of ['student-a', 'student-b', 'unassigned-student']) {
      const consent = schoolConsent(1, { teacher: true });
      batch.set(doc(db, consentPath(uid)), consent);
      batch.set(doc(db, historyPath(uid, consent)), consent);
    }
    batch.set(doc(db, privatePath('student-a')), content());
    batch.set(
      doc(db, privatePath('student-a', 'private-only')),
      content('student-a', { title: '나만의 비공개' }),
    );
    batch.set(doc(db, privatePath('student-b', 'private-b')), content('student-b'));
    batch.set(doc(db, sharePath()), { ...content(), recordId: 'private-a' });
    batch.set(doc(db, submissionPath()), { ...content(), recordId: 'private-a', active: true });
    await batch.commit();
  });
});
after(async () => {
  await env?.cleanup();
});

test('managed classes hide historical consent from newly assigned teachers and require epoch-filtered queries', async () => {
  await env.withSecurityRulesDisabled(async ctx =>
    updateDoc(doc(ctx.firestore(), `classes/${CID}`), { consentEpoch: 2, status: 'active' }),
  );
  await assertFails(getDoc(doc(teacher(), sharePath())));
  await assertFails(getDocs(collection(teacher(), `classes/${CID}/sharedRecords`)));
  const hidden = await assertSucceeds(
    getDocs(
      query(collection(teacher(), `classes/${CID}/sharedRecords`), where('teacherEpoch', '==', 2)),
    ),
  );
  assert.equal(hidden.size, 0);
  await assertSucceeds(getDoc(doc(a(), sharePath())));
  await assertFails(updateDoc(doc(a(), sharePath()), { updatedAt: serverTimestamp() }));
  await assertSucceeds(
    updateDoc(doc(a(), sharePath()), { teacherEpoch: 2, updatedAt: serverTimestamp() }),
  );
  await assertSucceeds(getDoc(doc(teacher(), sharePath())));
});

test('worksheet deliveries are readable only by the assigned active student and never browser-writable', async () => {
  const path = 'learningDeliveries/student-a/items/approved-worksheet';
  await env.withSecurityRulesDisabled(async context =>
    setDoc(doc(context.firestore(), path), {
      studentUid: 'student-a',
      classId: CID,
      active: true,
      publicVersion: { title: 'SYNTHETIC_PUBLIC_WORKSHEET' },
      basicVersion: { title: 'SYNTHETIC_BASE_WORKSHEET' },
    }),
  );
  await assertSucceeds(getDoc(doc(a(), path)));
  await assertSucceeds(
    getDocs(
      query(
        collection(a(), 'learningDeliveries/student-a/items'),
        where('studentUid', '==', 'student-a'),
        where('classId', '==', CID),
        where('active', '==', true),
      ),
    ),
  );
  for (const db of [
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ])
    await assertFails(getDoc(doc(db, path)));
  for (const db of [a(), b(), teacher(), dbFor('admin', 'admin')]) {
    await assertFails(
      setDoc(doc(db, 'learningDeliveries/student-a/items/forged'), {
        studentUid: 'student-a',
        classId: CID,
        active: true,
      }),
    );
    await assertFails(updateDoc(doc(db, path), { active: false }));
    await assertFails(deleteDoc(doc(db, path)));
  }
  await env.withSecurityRulesDisabled(async context =>
    updateDoc(doc(context.firestore(), path), { active: false }),
  );
  await assertFails(getDoc(doc(a(), path)));
});

test('worksheet originals, plans, research reviews and operations remain server-only for every role', async () => {
  const paths = [
    'learningWorksheets/private-review',
    'learningWorksheetAssets/private-original',
    'learningWorksheetOperations/private-operation',
  ];
  await env.withSecurityRulesDisabled(async context => {
    for (const path of paths)
      await setDoc(doc(context.firestore(), path), {
        privateMarker: 'SYNTHETIC_TEACHER_REVIEW_ONLY',
      });
  });
  for (const db of [
    a(),
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ])
    for (const path of paths) {
      await assertFails(getDoc(doc(db, path)));
      await assertFails(setDoc(doc(db, path + '-forged'), { privateMarker: 'forged' }));
    }
});

test('worksheet access closes on class membership revocation while student originals remain protected', async () => {
  const path = 'learningDeliveries/student-a/items/approved-worksheet';
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, path), {
      studentUid: 'student-a',
      classId: CID,
      active: true,
      publicVersion: { title: 'SYNTHETIC_PUBLIC_WORKSHEET' },
    });
    await updateDoc(doc(db, `classes/${CID}/members/student-a`), { status: 'inactive' });
  });
  await assertFails(getDoc(doc(a(), path)));
  await assertSucceeds(getDoc(doc(a(), privatePath('student-a'))));
  await assertFails(getDoc(doc(teacher(), privatePath('student-a'))));
  await assertFails(getDoc(doc(dbFor('admin', 'admin'), privatePath('student-a'))));
});

test('separate worksheet emotion consent can be read only by its owner and changed only through the trusted server', async () => {
  const path = `learningConsents/student-a/classes/${CID}`;
  await env.withSecurityRulesDisabled(async context =>
    setDoc(doc(context.firestore(), path), {
      uid: 'student-a',
      classId: CID,
      enabled: true,
      sourceId: 'private-a',
      preferences: [],
      version: 1,
    }),
  );
  await assertSucceeds(getDoc(doc(a(), path)));
  for (const db of [
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ])
    await assertFails(getDoc(doc(db, path)));
  for (const db of [a(), b(), teacher(), dbFor('admin', 'admin')]) {
    await assertFails(updateDoc(doc(db, path), { enabled: false }));
    await assertFails(
      setDoc(doc(db, `learningConsents/student-b/classes/${CID}`), { enabled: true }),
    );
  }
});
test('old submission snapshots remain immutable after a teacher change and can still be withdrawn', async () => {
  await env.withSecurityRulesDisabled(async ctx =>
    updateDoc(doc(ctx.firestore(), `classes/${CID}`), { consentEpoch: 1 }),
  );
  await assertFails(getDoc(doc(teacher(), submissionPath())));
  await assertSucceeds(
    updateDoc(doc(a(), submissionPath()), { active: false, updatedAt: serverTimestamp() }),
  );
  await assertFails(
    updateDoc(doc(a(), submissionPath()), { active: true, updatedAt: serverTimestamp() }),
  );
  await assertFails(
    updateDoc(doc(a(), submissionPath()), { teacherEpoch: 1, updatedAt: serverTimestamp() }),
  );
  await assertSucceeds(getDoc(doc(a(), submissionPath())));
});
test('inactive classes reject old-token teacher reads and new student sharing while preserving own records', async () => {
  await env.withSecurityRulesDisabled(async ctx =>
    updateDoc(doc(ctx.firestore(), `classes/${CID}`), { status: 'inactive' }),
  );
  await assertFails(getDoc(doc(teacher(), sharePath())));
  await assertFails(getDocs(collection(teacher(), `classes/${CID}/members`)));
  await assertFails(updateDoc(doc(a(), sharePath()), { updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(a(), privatePath('student-a'))));
  await assertSucceeds(deleteDoc(doc(a(), sharePath())));
});
test('class audit records remain server-only even for administrators', async () => {
  for (const db of [a(), teacher(), dbFor('admin', 'admin')]) {
    await assertFails(getDocs(collection(db, 'classOperations')));
    await assertFails(
      setDoc(doc(db, 'classOperations', 'forged'), { actorUid: 'admin', status: 'completed' }),
    );
  }
});
test('로그인하지 않은 사용자의 개인 기록·공유·제출 접근을 거부한다', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, privatePath('student-a'))));
  await assertFails(getDocs(collection(db, `classes/${CID}/sharedRecords`)));
  await assertFails(getDoc(doc(db, submissionPath())));
  await assertFails(setDoc(doc(db, privatePath('student-a', 'new')), fresh()));
});
test('학생 A가 학생 B의 개인 기록을 읽거나 수정할 수 없다', async () => {
  const db = a();
  await assertFails(getDoc(doc(db, privatePath('student-b', 'private-b'))));
  await assertFails(
    updateDoc(doc(db, privatePath('student-b', 'private-b')), {
      body: '가로챈 기록',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(getDocs(collection(db, 'privateRecords/student-b/records')));
});
test('학생은 자신의 개인 기록을 생성·조회·수정할 수 있다', async () => {
  const db = a(),
    ref = doc(db, privatePath('student-a', 'new-own'));
  await assertSucceeds(setDoc(ref, fresh()));
  await assertSucceeds(getDoc(ref));
  await assertSucceeds(
    updateDoc(ref, { body: '내가 고쳐 쓴 이야기', updatedAt: serverTimestamp() }),
  );
  const result = await assertSucceeds(getDoc(ref));
  assert.equal(result.data().body, '내가 고쳐 쓴 이야기');
  await assertSucceeds(getDocs(collection(db, 'privateRecords/student-a/records')));
});
test('학생도 서버의 전체 공유·제출 검사를 우회해 개인 원본을 직접 삭제할 수 없다', async () => {
  await assertFails(deleteDoc(doc(a(), privatePath('student-a', 'private-only'))));
});
test('작성자 UID와 생성 시각은 변경할 수 없다', async () => {
  const db = a(),
    ref = doc(db, privatePath('student-a'));
  await assertFails(updateDoc(ref, { authorUid: 'student-b', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertFails(
    setDoc(doc(db, privatePath('student-a', 'forged')), fresh({ authorUid: 'student-b' })),
  );
});
test('학생이 admin 역할·학급 배정·등록을 클라이언트에서 변경할 수 없다', async () => {
  const db = a();
  await assertFails(updateDoc(doc(db, 'users/student-a'), { role: 'admin' }));
  await assertFails(
    setDoc(doc(db, `classes/${CID}/members/student-a`), {
      role: 'teacher',
      status: 'active',
      displayName: '위조',
    }),
  );
  await assertFails(
    setDoc(doc(db, 'users/student-a/enrollments/class-other'), {
      classId: 'class-other',
      role: 'teacher',
      status: 'active',
    }),
  );
  await assertFails(setDoc(doc(db, 'classes/created-by-student'), { name: '위조 학급' }));
});
test('역할 claim이 없거나 문서 역할만 위조한 사용자는 기록에 접근할 수 없다', async () => {
  const db = dbFor('student-a');
  await assertFails(getDoc(doc(db, privatePath('student-a'))));
  await assertFails(getDocs(collection(db, `classes/${CID}/sharedRecords`)));
});
test('미승인 교사와 다른 학급 교사의 공유·제출 조회를 거부한다', async () => {
  for (const uid of ['teacher-unapproved', 'teacher-other']) {
    const db = dbFor(uid, 'teacher');
    await assertFails(getDoc(doc(db, sharePath())));
    await assertFails(
      getDocs(
        query(
          collection(db, `classes/${CID}/activities/${AID}/submissions`),
          where('active', '==', true),
        ),
      ),
    );
  }
});
test('승인 교사라도 학생 개인 기록을 읽을 수 없다', async () => {
  const db = teacher();
  await assertFails(getDoc(doc(db, privatePath('student-a'))));
  await assertFails(getDoc(doc(db, privatePath('student-a', 'private-only'))));
  await assertFails(getDocs(collection(db, 'privateRecords/student-a/records')));
});
test('비공개 원본은 교사의 공유 목록에 나타나지 않는다', async () => {
  const result = await assertSucceeds(
    getDocs(collection(teacher(), `classes/${CID}/sharedRecords`)),
  );
  assert.deepEqual(
    result.docs.map(d => d.id),
    ['private-a'],
  );
  assert.equal(
    result.docs.some(d => d.id === 'private-only'),
    false,
  );
});
test('다른 학생의 원본과 작성자 UID로 공유를 위조할 수 없다', async () => {
  const db = a();
  await assertFails(
    setDoc(doc(db, sharePath('private-b')), {
      ...fresh({ authorUid: 'student-b' }),
      recordId: 'private-b',
    }),
  );
  await assertFails(setDoc(doc(db, sharePath('not-owned')), { ...fresh(), recordId: 'not-owned' }));
  await assertFails(
    setDoc(doc(db, sharePath('mismatched')), { ...fresh(), recordId: 'private-a' }),
  );
});
test('자기 원본이라도 내용이 다른 공유 사본이나 사진 필드는 거부한다', async () => {
  const db = a();
  await assertFails(
    setDoc(doc(db, sharePath('private-only')), {
      ...fresh({ title: '위조된 다른 내용' }),
      recordId: 'private-only',
    }),
  );
  await assertFails(
    updateDoc(doc(db, privatePath('student-a')), {
      photo: 'data:image/jpeg;base64,forbidden',
      updatedAt: serverTimestamp(),
    }),
  );
});
test('개인 원본과 공유 사본을 같은 배치로 생성할 수 있다', async () => {
  const db = a(),
    batch = writeBatch(db),
    value = fresh({ title: '새로운 장면' });
  batch.set(doc(db, privatePath('student-a', 'batched')), value);
  batch.set(doc(db, sharePath('batched')), { ...value, recordId: 'batched' });
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(teacher(), sharePath('batched'))));
});
test('학생이 다른 학생의 공유 사본을 수정·삭제할 수 없다', async () => {
  const db = b();
  await assertFails(getDoc(doc(db, sharePath())));
  await assertFails(
    updateDoc(doc(db, sharePath()), { body: '무단 수정', updatedAt: serverTimestamp() }),
  );
  await assertFails(deleteDoc(doc(db, sharePath())));
});
test('공유 철회 후 교사는 삭제된 사본의 내용을 읽지 못한다', async () => {
  await assertSucceeds(deleteDoc(doc(a(), sharePath())));
  const snap = await assertSucceeds(getDoc(doc(teacher(), sharePath())));
  assert.equal(snap.exists(), false);
  const result = await assertSucceeds(
    getDocs(collection(teacher(), `classes/${CID}/sharedRecords`)),
  );
  assert.equal(result.size, 0);
});
test('제출 당시 사본의 내용과 원본 연결은 변경·삭제할 수 없다', async () => {
  const db = a(),
    ref = doc(db, submissionPath());
  await assertFails(updateDoc(ref, { body: '제출본 덮어쓰기', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { recordId: 'private-only', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(ref));
  await assertSucceeds(
    updateDoc(doc(db, privatePath('student-a')), {
      body: '원본만 고쳐 쓴 글',
      updatedAt: serverTimestamp(),
    }),
  );
  const submitted = await assertSucceeds(getDoc(ref));
  assert.equal(submitted.data().body, '내가 정한 의미를 기록해요.');
});
test('제출 철회 후 교사 접근을 차단하고 학생의 당시 사본은 보존한다', async () => {
  const ref = doc(a(), submissionPath());
  await assertSucceeds(updateDoc(ref, { active: false, updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(teacher(), submissionPath())));
  const result = await assertSucceeds(
    getDocs(
      query(
        collection(teacher(), `classes/${CID}/activities/${AID}/submissions`),
        where('active', '==', true),
      ),
    ),
  );
  assert.equal(result.size, 0);
  const own = await assertSucceeds(getDoc(ref));
  assert.equal(own.data().body, '내가 정한 의미를 기록해요.');
  await assertSucceeds(updateDoc(ref, { active: true, updatedAt: serverTimestamp() }));
});
test('교사 승인 철회는 남아 있는 등록 문서나 claim보다 우선한다', async () => {
  await env.withSecurityRulesDisabled(async ctx =>
    updateDoc(doc(ctx.firestore(), `classes/${CID}/members/teacher-approved`), {
      status: 'inactive',
    }),
  );
  const db = teacher();
  await assertFails(getDoc(doc(db, sharePath())));
  await assertFails(
    getDocs(
      query(
        collection(db, `classes/${CID}/activities/${AID}/submissions`),
        where('active', '==', true),
      ),
    ),
  );
});
test('승인 교사만 동의된 기록의 피드백을 작성하고 위조를 차단한다', async () => {
  const value = {
    authorUid: 'teacher-approved',
    studentUid: 'student-a',
    targetType: 'shared',
    recordId: 'private-a',
    activityId: '',
    text: '표현 과정을 나누어 주었네요.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await assertFails(setDoc(doc(a(), feedbackPath()), { ...value, authorUid: 'student-a' }));
  await assertFails(
    setDoc(doc(dbFor('teacher-unapproved', 'teacher'), feedbackPath()), {
      ...value,
      authorUid: 'teacher-unapproved',
    }),
  );
  await assertFails(setDoc(doc(teacher(), feedbackPath()), { ...value, studentUid: 'student-b' }));
  await assertFails(setDoc(doc(teacher(), feedbackPath('wrong-id')), value));
  await assertSucceeds(setDoc(doc(teacher(), feedbackPath()), value));
  await assertSucceeds(getDoc(doc(a(), feedbackPath())));
  await assertFails(getDoc(doc(b(), feedbackPath())));
  await assertFails(
    updateDoc(doc(a(), feedbackPath()), { text: '학생이 교사인 척', updatedAt: serverTimestamp() }),
  );
});
test('동의 철회 후 기존 피드백 조회와 새 피드백 작성을 모두 차단한다', async () => {
  const db = teacher(),
    value = {
      authorUid: 'teacher-approved',
      studentUid: 'student-a',
      targetType: 'shared',
      recordId: 'private-a',
      activityId: '',
      text: '관찰을 잘 적었어요.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  await assertSucceeds(setDoc(doc(db, feedbackPath()), value));
  await assertSucceeds(deleteDoc(doc(a(), sharePath())));
  await assertFails(getDoc(doc(db, feedbackPath())));
  await assertFails(
    updateDoc(doc(db, feedbackPath()), { text: '철회 후 수정', updatedAt: serverTimestamp() }),
  );
  await assertFails(
    setDoc(doc(db, feedbackPath('shared_private-only')), { ...value, recordId: 'private-only' }),
  );
});
test('운영자도 브라우저에서 역할을 부여하거나 개인 기록을 읽을 수 없다', async () => {
  const db = dbFor('admin', 'admin');
  await assertSucceeds(getDoc(doc(db, `classes/${CID}`)));
  await assertFails(getDoc(doc(db, privatePath('student-a'))));
  await assertFails(updateDoc(doc(db, 'users/student-a'), { role: 'teacher' }));
  await assertFails(updateDoc(doc(db, `classes/${CID}/members/student-a`), { role: 'teacher' }));
});
test('이전 학급 학생은 자신의 과거 동의를 철회할 수 있지만 새 공유나 재제출은 못 한다', async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore(),
      batch = writeBatch(db);
    batch.update(doc(db, `classes/${CID}/members/student-a`), { status: 'inactive' });
    batch.update(doc(db, `users/student-a/enrollments/${CID}`), { status: 'inactive' });
    await batch.commit();
  });
  const db = a();
  await assertSucceeds(getDoc(doc(db, `classes/${CID}`)));
  await assertSucceeds(getDocs(collection(db, `classes/${CID}/activities`)));
  await assertFails(getDocs(collection(db, `classes/${CID}/members`)));
  await assertSucceeds(
    updateDoc(doc(db, privatePath('student-a')), {
      body: '개인 원본만 수정',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(db, sharePath()), {
      body: '이전 학급에 다시 갱신',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(deleteDoc(doc(db, sharePath())));
  await assertSucceeds(
    updateDoc(doc(db, submissionPath()), { active: false, updatedAt: serverTimestamp() }),
  );
  await assertFails(
    updateDoc(doc(db, submissionPath()), { active: true, updatedAt: serverTimestamp() }),
  );
  await assertFails(
    setDoc(doc(db, sharePath()), { ...fresh({ body: '개인 원본만 수정' }), recordId: 'private-a' }),
  );
});
test('피드백 v2 ID는 밑줄과 구분자가 포함된 서로 다른 제출 대상을 구분한다', async () => {
  const cases = [
    ['a_b', 'c'],
    ['a', 'b_c'],
    ['a|%b', 'c|%d'],
  ];
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore(),
      batch = writeBatch(db);
    for (const [activity, id] of cases) {
      batch.set(doc(db, `classes/${CID}/activities/${activity}`), { title: '테스트 활동' });
      batch.set(doc(db, `classes/${CID}/activities/${activity}/submissions/${id}`), {
        ...content(),
        recordId: id,
        active: true,
      });
    }
    await batch.commit();
  });
  const escape = value => value.replace(/%/g, '%25').replace(/\|/g, '%7C');
  const ids = new Set();
  for (const [activity, recordId] of cases) {
    const id = `submission-v2_${escape(activity)}|${escape(recordId)}`;
    ids.add(id);
    await assertSucceeds(
      setDoc(doc(teacher(), feedbackPath(id)), {
        authorUid: 'teacher-approved',
        studentUid: 'student-a',
        targetType: 'submission',
        recordId,
        activityId: activity,
        text: '대상을 구분한 피드백',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  }
  assert.equal(ids.size, 3);
});
test('학생·교사·운영자 클라이언트는 AI 이용 제한 문서를 읽거나 변경하지 못한다', async () => {
  for (const db of [
    a(),
    teacher(),
    dbFor('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ]) {
    await assertFails(getDoc(doc(db, 'aiUsage/test-counter')));
    await assertFails(setDoc(doc(db, 'aiUsage/test-counter'), { dayCount: 0 }));
  }
});
test('all browser roles are denied access to approval reservations and audit data', async () => {
  await env.withSecurityRulesDisabled(async context =>
    setDoc(doc(context.firestore(), 'roleApprovals/synthetic'), {
      uid: 'student-a',
      role: 'student',
      state: 'approved',
    }),
  );
  for (const db of [
    a(),
    b(),
    teacher(),
    dbFor('teacher-unapproved', 'teacher'),
    dbFor('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ]) {
    const ref = doc(db, 'roleApprovals/synthetic');
    await assertFails(getDoc(ref));
    await assertFails(getDocs(collection(db, 'roleApprovals')));
    await assertFails(setDoc(doc(db, 'roleApprovals/forged'), { uid: 'student-a', role: 'admin' }));
    await assertFails(updateDoc(ref, { role: 'admin' }));
    await assertFails(deleteDoc(ref));
  }
});
test('a student without a class can save only private records and cannot self-enroll or share', async () => {
  const uid = 'unassigned-student',
    db = dbFor(uid, 'student'),
    value = fresh({ authorUid: uid });
  await assertSucceeds(setDoc(doc(db, privatePath(uid, 'own-new')), value));
  await assertSucceeds(getDoc(doc(db, privatePath(uid, 'own-new'))));
  await assertFails(getDoc(doc(db, privatePath('student-a'))));
  await assertFails(
    setDoc(doc(db, `classes/${CID}/sharedRecords/own-new`), { ...value, recordId: 'own-new' }),
  );
  await assertFails(
    setDoc(doc(db, `users/${uid}/enrollments/${CID}`), {
      classId: CID,
      role: 'student',
      status: 'active',
    }),
  );
  await assertFails(
    setDoc(doc(db, `classes/${CID}/members/${uid}`), {
      role: 'student',
      status: 'active',
      number: 1,
    }),
  );
});

test('research catalog is blocked for all Firestore browser roles', async () => {
  const path = 'researchCatalog/fixture-store/papers/fixture-paper';
  await env.withSecurityRulesDisabled(async context =>
    setDoc(doc(context.firestore(), path), { state: 'active' }),
  );
  for (const db of [
    a(),
    teacher(),
    dbFor('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ]) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(getDocs(collection(db, 'researchCatalog/fixture-store/papers')));
    await assertFails(setDoc(doc(db, path), { state: 'withdrawn' }));
  }
});

const managedDb = (uid, role, version = 'rules-access-v1', authTime = 101) =>
  env.authenticatedContext(uid, { role, accessVersion: version, auth_time: authTime }).firestore();
async function gate(uid, value) {
  await env.withSecurityRulesDisabled(context =>
    setDoc(doc(context.firestore(), 'accountAccess/' + uid), value),
  );
}
const openGate = (role, extra = {}) => ({
  blocked: false,
  version: 'rules-access-v1',
  role,
  minAuthTime: 100,
  ...extra,
});

test('managed student access requires the current version, role and a login after the cutoff', async () => {
  await gate('student-a', openGate('student'));
  const current = managedDb('student-a', 'student');
  await assertSucceeds(getDoc(doc(current, privatePath('student-a'))));
  await assertSucceeds(setDoc(doc(current, privatePath('student-a', 'managed-new')), fresh()));
  await assertSucceeds(
    updateDoc(doc(current, privatePath('student-a', 'managed-new')), {
      body: '새 로그인으로 수정한 가상 기록',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(getDocs(collection(current, 'privateRecords/student-a/records')));
  for (const db of [
    a(),
    managedDb('student-a', 'student', 'old-version'),
    managedDb('student-a', 'teacher'),
    managedDb('student-a', 'student', 'rules-access-v1', 100),
    managedDb('student-a', 'student', 'rules-access-v1', 99),
  ]) {
    await assertFails(getDoc(doc(db, privatePath('student-a'))));
    await assertFails(setDoc(doc(db, privatePath('student-a', 'stale-new')), fresh()));
  }
  await assertFails(getDoc(doc(current, privatePath('student-b', 'private-b'))));
});

test('a blocked account loses profile, enrollment, record and class access while retaining only its own gate observation', async () => {
  await gate('student-a', openGate('student', { blocked: true }));
  for (const db of [a(), managedDb('student-a', 'student')]) {
    for (const path of [
      'users/student-a',
      'users/student-a/enrollments/' + CID,
      privatePath('student-a'),
      sharePath(),
      submissionPath(),
      'classes/' + CID,
      'classes/' + CID + '/members/student-a',
    ])
      await assertFails(getDoc(doc(db, path)));
    await assertFails(getDocs(collection(db, 'privateRecords/student-a/records')));
    await assertFails(
      updateDoc(doc(db, privatePath('student-a')), {
        body: '차단 우회',
        updatedAt: serverTimestamp(),
      }),
    );
    const observed = await assertSucceeds(getDoc(doc(db, 'accountAccess/student-a')));
    assert.equal(observed.data().blocked, true);
  }
});

test('managed teacher and administrator gates also protect existing class and directory permissions', async () => {
  await gate('teacher-approved', openGate('teacher'));
  await gate('admin', openGate('admin'));
  const t = managedDb('teacher-approved', 'teacher'),
    owner = managedDb('admin', 'admin');
  await assertSucceeds(getDoc(doc(t, sharePath())));
  await assertSucceeds(
    getDocs(
      query(
        collection(t, `classes/${CID}/activities/${AID}/submissions`),
        where('active', '==', true),
      ),
    ),
  );
  await assertSucceeds(getDoc(doc(owner, 'users/student-a')));
  await assertSucceeds(getDocs(collection(owner, 'classes')));
  await assertFails(getDoc(doc(owner, privatePath('student-a'))));
  for (const uid of ['teacher-approved', 'admin'])
    await gate(uid, openGate(uid === 'admin' ? 'admin' : 'teacher', { blocked: true }));
  await assertFails(getDoc(doc(t, sharePath())));
  await assertFails(getDocs(collection(t, `classes/${CID}/sharedRecords`)));
  await assertFails(getDoc(doc(owner, 'users/student-a')));
  await assertFails(getDocs(collection(owner, 'classes')));
  await assertSucceeds(getDoc(doc(t, 'accountAccess/teacher-approved')));
  await assertSucceeds(getDoc(doc(owner, 'accountAccess/admin')));
});

test('missing or malformed managed gates fail closed while the explicit legacy case remains available', async () => {
  await assertSucceeds(getDoc(doc(a(), privatePath('student-a'))));
  await assertFails(getDoc(doc(managedDb('student-a', 'student'), privatePath('student-a'))));
  for (const value of [
    {},
    openGate('student', { blocked: 'false' }),
    openGate('student', { version: 1 }),
    openGate('student', { role: 'teacher' }),
    openGate(null),
    openGate('student', { minAuthTime: '100' }),
    { blocked: false, version: 'rules-access-v1', role: 'student' },
  ]) {
    await gate('student-a', value);
    await assertFails(getDoc(doc(managedDb('student-a', 'student'), privatePath('student-a'))));
    await assertFails(getDoc(doc(a(), privatePath('student-a'))));
  }
});

test('all browser roles can only get their own gate and cannot forge, remove or enumerate access decisions', async () => {
  await gate('student-a', openGate('student', { blocked: true }));
  await gate('student-b', openGate('student'));
  await gate('admin', openGate('admin'));
  const contexts = [
    a(),
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    managedDb('admin', 'admin'),
    env.authenticatedContext('student-a').firestore(),
    env.unauthenticatedContext().firestore(),
  ];
  for (const db of contexts) {
    await assertFails(getDocs(collection(db, 'accountAccess')));
    await assertFails(setDoc(doc(db, 'accountAccess/forged'), openGate('admin')));
    await assertFails(
      updateDoc(doc(db, 'accountAccess/student-a'), { blocked: false, role: 'admin' }),
    );
    await assertFails(deleteDoc(doc(db, 'accountAccess/student-a')));
  }
  await assertSucceeds(
    getDoc(doc(env.authenticatedContext('student-a').firestore(), 'accountAccess/student-a')),
  );
  for (const db of [
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    managedDb('admin', 'admin'),
    env.unauthenticatedContext().firestore(),
  ])
    await assertFails(getDoc(doc(db, 'accountAccess/student-a')));
});

test('account operations and the global administration lock remain server-only for every browser role', async () => {
  const paths = ['accountOperations/rules-operation', 'adminLocks/account-management'];
  await env.withSecurityRulesDisabled(async context => {
    for (const path of paths)
      await setDoc(doc(context.firestore(), path), { status: 'completed', uid: 'student-a' });
  });
  try {
    for (const db of [
      a(),
      teacher(),
      dbFor('admin', 'admin'),
      env.authenticatedContext('student-a').firestore(),
      env.unauthenticatedContext().firestore(),
    ]) {
      for (const path of paths) {
        await assertFails(getDoc(doc(db, path)));
        await assertFails(setDoc(doc(db, path), { status: 'forged' }));
        await assertFails(updateDoc(doc(db, path), { status: 'forged' }));
        await assertFails(deleteDoc(doc(db, path)));
      }
      await assertFails(getDocs(collection(db, 'accountOperations')));
      await assertFails(getDocs(collection(db, 'adminLocks')));
    }
  } finally {
    // These two synthetic fixtures share the emulator with the subsequent UI suite.
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore(),
        batch = writeBatch(db);
      for (const path of paths) batch.delete(doc(db, path));
      await batch.commit();
    });
  }
});

test('a first choice requires matching immutable history and may decline all optional uses', async () => {
  const uid = 'first-choice',
    db = dbFor(uid, 'student'),
    first = schoolConsent();
  const current = doc(db, consentPath(uid)),
    event = doc(db, historyPath(uid, first));
  await assertFails(setDoc(doc(db, privatePath(uid)), fresh({ authorUid: uid })));
  await assertFails(setDoc(current, first));
  await assertFails(setDoc(event, first));
  await assertFails(
    consentBatch(db, uid, first, { ...first, choices: { ...first.choices, text: true } }).commit(),
  );
  await assertSucceeds(consentBatch(db, uid, first).commit());
  const saved = await assertSucceeds(getDoc(current));
  assert.deepEqual(saved.data(), (await assertSucceeds(getDoc(event))).data());
  assert.deepEqual(saved.data().choices, first.choices);
  await assertSucceeds(setDoc(doc(db, privatePath(uid)), fresh({ authorUid: uid })));
  await assertFails(updateDoc(event, { 'choices.photo': true }));
  await assertFails(deleteDoc(event));
  await assertFails(deleteDoc(current));
  await assertFails(
    consentBatch(db, uid, schoolConsent(2, {}, { eventId: first.eventId })).commit(),
  );
  await assertSucceeds(consentBatch(db, uid, schoolConsent(2, { text: true })).commit());
  await assertFails(consentBatch(db, uid, schoolConsent(2, { photo: true })).commit());
  await assertFails(consentBatch(db, uid, schoolConsent(4)).commit());
  assert.equal((await getDocs(collection(db, consentPath(uid) + '/events'))).size, 2);
  assert.equal((await getDoc(event)).data().choices.text, false);
});

test('only the active student owner can read or write a decision or see its history', async () => {
  const uid = 'student-a',
    path = consentPath(uid),
    own = a();
  const first = (await assertSucceeds(getDoc(doc(own, path)))).data();
  const event = historyPath(uid, first);
  await assertSucceeds(getDoc(doc(own, event)));
  await assertFails(getDocs(collection(own, 'studentConsents')));
  for (const db of [
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    dbFor(uid, 'teacher'),
    dbFor(uid),
    env.unauthenticatedContext().firestore(),
  ]) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(getDoc(doc(db, event)));
    await assertFails(getDocs(collection(db, path + '/events')));
    await assertFails(consentBatch(db, uid, schoolConsent(2)).commit());
  }
  await gate(uid, openGate('student', { blocked: true }));
  const blocked = managedDb(uid, 'student');
  await assertFails(getDoc(doc(blocked, path)));
  await assertFails(getDoc(doc(blocked, event)));
  await assertFails(consentBatch(blocked, uid, schoolConsent(2)).commit());
});

test('consent rejects forged attestations, unsupported scopes, client dates and non-current school years', async () => {
  const db = a(),
    uid = 'student-a',
    base = schoolConsent(2);
  for (const patch of [
    { paperConfirmed: true },
    { guardianVerified: true },
    { version: 2 },
    { eventId: 'invalid' },
    { updatedAt: Timestamp.fromMillis(1) },
    { schoolYear: base.schoolYear + 1 },
    { expiresAt: Timestamp.fromMillis(base.expiresAt.toMillis() + 1) },
    { choices: { ...base.choices, help: true } },
    { choices: { ...base.choices, text: 1 } },
    { choices: { ...base.choices, service: false, teacher: true } },
    { choices: { service: true } },
    { learningGrant: base.eventId },
    { choices: { ...base.choices, learning: true }, learningGrant: randomUUID() },
  ])
    await assertFails(consentBatch(db, uid, { ...base, ...patch }).commit());
  await assertSucceeds(consentBatch(db, uid, base).commit());
});

test('withdrawal takes effect in the same batch, preserves the owner read and permits revocation', async () => {
  const db = a(),
    uid = 'student-a';
  const stopSharing = schoolConsent(2);
  const createShare = { ...fresh({ title: '나만의 비공개' }), recordId: 'private-only' };
  const forbidden = consentBatch(db, uid, stopSharing);
  forbidden.set(doc(db, sharePath('private-only')), createShare);
  await assertFails(forbidden.commit());
  await assertSucceeds(consentBatch(db, uid, stopSharing).commit());
  await assertSucceeds(setDoc(doc(db, privatePath(uid, 'still-private')), fresh()));
  await assertFails(setDoc(doc(db, sharePath('private-only')), createShare));
  await assertFails(updateDoc(doc(db, sharePath()), { updatedAt: serverTimestamp() }));
  await assertSucceeds(consentBatch(db, uid, schoolConsent(3, { service: false })).commit());
  await assertFails(setDoc(doc(db, privatePath(uid, 'denied')), fresh()));
  await assertFails(updateDoc(doc(db, privatePath(uid)), { updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(db, privatePath(uid))));
  await assertSucceeds(deleteDoc(doc(db, sharePath())));
  await assertSucceeds(
    updateDoc(doc(db, submissionPath()), { active: false, updatedAt: serverTimestamp() }),
  );
});

test('an expired school year blocks new records and sharing and cannot carry over a worksheet grant', async () => {
  const db = a(),
    uid = 'student-a',
    old = schoolConsent(2, { teacher: true, learning: true });
  old.schoolYear--;
  old.expiresAt = Timestamp.fromMillis(Date.UTC(old.schoolYear + 1, 2, 1) - 9 * 3600000);
  old.updatedAt = Timestamp.fromMillis(old.expiresAt.toMillis() - 1000);
  await env.withSecurityRulesDisabled(ctx => consentBatch(ctx.firestore(), uid, old).commit());
  await assertFails(setDoc(doc(db, privatePath(uid, 'expired')), fresh()));
  await assertFails(updateDoc(doc(db, sharePath()), { updatedAt: serverTimestamp() }));
  await assertFails(
    consentBatch(
      db,
      uid,
      schoolConsent(3, { learning: true }, { learningGrant: old.learningGrant }),
    ).commit(),
  );
  await assertSucceeds(consentBatch(db, uid, schoolConsent(3, { learning: true })).commit());
});

test('a worksheet grant survives unrelated changes but rotates on withdrawal and a fresh opt-in', async () => {
  const db = a(),
    uid = 'student-a',
    grant = schoolConsent(2, { learning: true });
  await assertSucceeds(consentBatch(db, uid, grant).commit());
  await assertFails(
    consentBatch(db, uid, schoolConsent(3, { learning: true, text: true })).commit(),
  );
  await assertSucceeds(
    consentBatch(
      db,
      uid,
      schoolConsent(3, { learning: true, text: true }, { learningGrant: grant.learningGrant }),
    ).commit(),
  );
  await assertSucceeds(consentBatch(db, uid, schoolConsent(4)).commit());
  await assertFails(
    consentBatch(
      db,
      uid,
      schoolConsent(5, { learning: true }, { learningGrant: grant.learningGrant }),
    ).commit(),
  );
  await assertSucceeds(consentBatch(db, uid, schoolConsent(5, { learning: true })).commit());
});

const autoUid = 'student-a';
const autoPath = (rid, cid = CID) => 'classes/' + cid + '/autoRecords/' + rid;
const feedPath = (cid = CID) => 'classes/' + cid + '/autoFeed/status';
function signal(db, batch, cid = CID) {
  return batch.set(doc(db, feedPath(cid)), { updatedAt: serverTimestamp() });
}
// feedChanged accepts the class signal when its updatedAt equals request.time. A request that
// writes no signal, sent right after one that did, can receive the same Emulator time, so the
// previous signal looks fresh and a write the Rules must deny is allowed (seen twice in full
// runs). Before each "no signal" case, wait until the clock has passed the stored signal, so
// the case always tests a stale signal. The Rules and the expected outcome are unchanged.
async function afterStoredSignal(cid = CID) {
  let stored = null;
  await env.withSecurityRulesDisabled(async context => {
    stored = (await getDoc(doc(context.firestore(), feedPath(cid)))).data()?.updatedAt ?? null;
  });
  assert.ok(stored instanceof Timestamp, 'a previous signal must exist for a stale-signal case');
  const until = stored.toMillis() + 5;
  while (Date.now() <= until)
    await new Promise(resolve => setTimeout(resolve, until - Date.now() + 1));
}
function automaticPolicy(fields = {}, revision = 2) {
  const consent = schoolConsent(revision, { teacher: true });
  consent.autoShare = {
    classId: CID,
    teacherEpoch: 0,
    memberSince: null,
    grant: consent.eventId,
    color: true,
    emotions: false,
    statistics: false,
    ...fields,
  };
  return consent;
}
function applyChoice(db, consent, cid = CID) {
  return signal(db, consentBatch(db, autoUid, consent), cid).commit();
}
function newAutomatic(db, policy, rid, options = {}) {
  const batch = writeBatch(db),
    cid = options.cid ?? CID;
  const original = fresh(options.original);
  batch.set(doc(db, privatePath(autoUid, rid)), original);
  batch.set(doc(db, autoPath(rid, cid)), {
    authorUid: autoUid,
    recordId: rid,
    date: original.date,
    teacherEpoch: policy.autoShare.teacherEpoch,
    grant: policy.autoShare.grant,
    statistics: policy.autoShare.statistics,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(policy.autoShare.color ? { color: original.color } : {}),
    ...(policy.autoShare.emotions ? { emotions: original.emotions } : {}),
    ...options.copy,
  });
  if (options.signal !== false) signal(db, batch, cid);
  return batch;
}

test('manual consent alone cannot authorize automatic projection and the new grant requires active membership', async () => {
  const db = a(),
    policy = automaticPolicy();
  await assertFails(newAutomatic(db, policy, 'legacy').commit());
  await assertFails(consentBatch(db, autoUid, policy).commit());
  await assertFails(applyChoice(db, { ...policy, choices: { ...policy.choices, teacher: false } }));
  for (const patch of [
    { color: false, statistics: true },
    { statistics: 'yes' },
    { teacherEpoch: 1 },
    { classId: 'class-other' },
    { memberSince: Timestamp.fromMillis(1) },
    { grant: randomUUID() },
    { summary: true },
    { body: true },
  ])
    await assertFails(applyChoice(db, automaticPolicy(patch)));
  await assertSucceeds(applyChoice(db, policy));
  const saved = (await getDoc(doc(db, historyPath(autoUid, policy)))).data();
  assert.deepEqual(saved.autoShare, policy.autoShare);
  const unchanged = schoolConsent(
    3,
    { teacher: true, text: true },
    { autoShare: policy.autoShare },
  );
  await assertSucceeds(consentBatch(db, autoUid, unchanged).commit());
  const changed = automaticPolicy({ statistics: true }, 4);
  await assertFails(
    applyChoice(db, { ...changed, autoShare: { ...changed.autoShare, grant: policy.eventId } }),
  );
  await afterStoredSignal();
  await assertFails(consentBatch(db, autoUid, changed).commit());
  await assertSucceeds(applyChoice(db, changed));
  await assertFails(newAutomatic(db, policy, 'old-grant').commit());
  await assertSucceeds(newAutomatic(db, changed, 'after-new-grant').commit());
});

test('automatic color copies are atomic, cannot disclose prose and are not directly readable by teachers', async () => {
  const db = a(),
    policy = automaticPolicy(),
    rid = 'new-color';
  await assertSucceeds(applyChoice(db, policy));
  await afterStoredSignal();
  await assertFails(newAutomatic(db, policy, rid, { signal: false }).commit());
  for (const copy of [
    { title: '제목' },
    { body: '본문' },
    { photo: '사진' },
    { photoName: '이름' },
    { chat: '대화' },
    { aiSummary: '분석' },
    { mindSummary: confirmedSummary() },
    { colorName: '내가 고른 색' },
    { emotions: ['편안해요'] },
    { color: '#FF1122' },
    { date: '2026-01-01' },
    { authorUid: 'student-b' },
    { recordId: 'private-a' },
    { teacherEpoch: 2 },
    { statistics: true },
    { grant: randomUUID() },
    { createdAt: Timestamp.fromMillis(1) },
    { updatedAt: Timestamp.fromMillis(1) },
  ])
    await assertFails(newAutomatic(db, policy, rid, { copy }).commit());
  await assertFails(
    newAutomatic(db, policy, rid, {
      original: { colorName: '\uE000mind-color:no-color' },
    }).commit(),
  );
  assert.equal((await getDoc(doc(db, privatePath(autoUid, rid)))).exists(), false);
  await assertSucceeds(newAutomatic(db, policy, rid).commit());
  const source = (await getDoc(doc(db, privatePath(autoUid, rid)))).data();
  const copy = (await assertSucceeds(getDoc(doc(db, autoPath(rid))))).data();
  assert.equal(copy.color, source.color);
  assert.equal(copy.statistics, false);
  assert.deepEqual(Object.keys(copy).sort(), [
    'authorUid',
    'color',
    'createdAt',
    'date',
    'grant',
    'recordId',
    'statistics',
    'teacherEpoch',
    'updatedAt',
  ]);
  const collectionPath = 'classes/' + CID + '/autoRecords';
  await assertSucceeds(
    getDocs(query(collection(db, collectionPath), where('authorUid', '==', autoUid))),
  );
  await assertFails(getDocs(collection(db, collectionPath)));
  for (const other of [
    b(),
    teacher(),
    dbFor('admin', 'admin'),
    dbFor('teacher-other', 'teacher'),
    env.unauthenticatedContext().firestore(),
  ]) {
    await assertFails(getDoc(doc(other, autoPath(rid))));
    await assertFails(
      getDocs(query(collection(other, collectionPath), where('authorUid', '==', autoUid))),
    );
    await assertFails(signal(other, writeBatch(other).delete(doc(other, autoPath(rid)))).commit());
  }
  await assertSucceeds(getDoc(doc(teacher(), feedPath())));
  await assertFails(getDoc(doc(dbFor('teacher-other', 'teacher'), feedPath())));
  await assertFails(getDoc(doc(db, feedPath())));
  await assertFails(
    setDoc(doc(db, feedPath()), { authorUid: autoUid, updatedAt: serverTimestamp() }),
  );
  await assertFails(setDoc(doc(db, feedPath('class-other')), { updatedAt: serverTimestamp() }));
});

test('an old private record or a withdrawn copy never becomes an automatic copy on edit', async () => {
  const db = a(),
    policy = automaticPolicy({ emotions: true, color: false, statistics: true });
  await assertSucceeds(applyChoice(db, policy));
  await assertFails(
    newAutomatic(db, policy, 'only-emotion', { copy: { color: '#A8BFCF' } }).commit(),
  );
  await assertFails(
    newAutomatic(db, policy, 'only-emotion', {
      original: { emotions: ['\uE000mind-color:omitted'] },
    }).commit(),
  );
  await assertFails(
    newAutomatic(db, policy, 'only-emotion', { copy: { emotions: ['다른 내용'] } }).commit(),
  );
  const original = doc(db, privatePath(autoUid, 'only-emotion')),
    copy = doc(db, autoPath('only-emotion'));
  await assertSucceeds(newAutomatic(db, policy, 'only-emotion').commit());
  const snapshot = (await getDoc(copy)).data();
  assert.deepEqual(snapshot.emotions, ['편안해요']);
  assert.equal(snapshot.statistics, true);
  assert.equal('color' in snapshot, false);
  const changes = { emotions: ['기대돼요'], updatedAt: serverTimestamp() };
  await assertFails(signal(db, writeBatch(db).update(copy, changes)).commit());
  await assertSucceeds(
    signal(db, writeBatch(db).update(original, changes).update(copy, changes)).commit(),
  );
  await afterStoredSignal();
  await assertFails(deleteDoc(copy));
  await assertSucceeds(signal(db, writeBatch(db).delete(copy)).commit());
  for (const rid of ['private-only', 'only-emotion']) {
    const batch = writeBatch(db);
    batch.update(doc(db, privatePath(autoUid, rid)), changes);
    batch.set(doc(db, autoPath(rid)), {
      ...snapshot,
      ...changes,
      recordId: rid,
      createdAt: serverTimestamp(),
    });
    await assertFails(signal(db, batch).commit());
  }
});

test('automatic withdrawal signals the former class and disables the old grant immediately', async () => {
  const db = a(),
    policy = automaticPolicy(),
    revoked = schoolConsent(3, { teacher: true });
  await assertSucceeds(applyChoice(db, policy));
  await assertSucceeds(newAutomatic(db, policy, 'former').commit());
  await afterStoredSignal();
  await assertFails(consentBatch(db, autoUid, revoked).commit());
  const raced = newAutomatic(db, policy, 'race');
  raced.set(doc(db, consentPath(autoUid)), revoked);
  raced.set(doc(db, historyPath(autoUid, revoked)), revoked);
  await assertFails(raced.commit());
  await assertSucceeds(applyChoice(db, revoked));
  await assertFails(newAutomatic(db, policy, 'forbidden').commit());
  await assertFails(applyChoice(db, automaticPolicy({ grant: policy.eventId }, 4)));
  const renewed = automaticPolicy({}, 4);
  await assertSucceeds(applyChoice(db, renewed));
  await assertSucceeds(newAutomatic(db, renewed, 'ok').commit());
  const update = writeBatch(db);
  update.update(doc(db, privatePath(autoUid, 'former')), { updatedAt: serverTimestamp() });
  update.update(doc(db, autoPath('former')), {
    grant: renewed.eventId,
    updatedAt: serverTimestamp(),
  });
  await assertFails(signal(db, update).commit());
  await assertSucceeds(applyChoice(db, schoolConsent(5, { service: false })));
});

test('teacher replacement and enrollment changes invalidate automatic writes but allow withdrawal', async () => {
  const db = a(),
    first = automaticPolicy();
  const member = 'classes/' + CID + '/members/' + autoUid,
    enrollment = 'users/' + autoUid + '/enrollments/' + CID;
  const asAdmin = (path, fields) =>
    env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), path), fields));
  await assertSucceeds(applyChoice(db, first));
  await assertSucceeds(newAutomatic(db, first, 'prior').commit());
  await asAdmin('classes/' + CID, { consentEpoch: 1 });
  await assertFails(newAutomatic(db, first, 'after-teacher').commit());
  await assertFails(applyChoice(db, automaticPolicy({}, 3)));
  const second = automaticPolicy({ teacherEpoch: 1 }, 3);
  await assertSucceeds(applyChoice(db, second));
  await assertSucceeds(newAutomatic(db, second, 'reconfirmed').commit());
  const joined = Timestamp.fromMillis(5);
  await asAdmin(member, { updatedAt: joined });
  await assertFails(newAutomatic(db, second, 'after-rejoining').commit());
  const third = automaticPolicy({ teacherEpoch: 1, memberSince: joined }, 4);
  await assertSucceeds(applyChoice(db, third));
  await assertSucceeds(newAutomatic(db, third, 'after-third').commit());
  await asAdmin(enrollment, { status: 'inactive' });
  await assertFails(newAutomatic(db, third, 'after-transfer').commit());
  await asAdmin(member, { status: 'inactive' });
  await assertFails(applyChoice(db, automaticPolicy({ teacherEpoch: 1, memberSince: joined }, 5)));
  await assertSucceeds(applyChoice(db, schoolConsent(5, { teacher: true })));
  await assertSucceeds(signal(db, writeBatch(db).delete(doc(db, autoPath('prior')))).commit());
});

test('application documents and reservations are server-only even for a browser with admin claims', async () => {
  for (const path of ['classRequests/request-a', 'classRequestLocks/student-a']) {
    await env.withSecurityRulesDisabled(async context =>
      setDoc(doc(context.firestore(), path), { uid: 'student-a', status: 'pending' }),
    );
    for (const db of [
      env.unauthenticatedContext().firestore(),
      dbFor('unapproved'),
      a(),
      b(),
      teacher(),
      dbFor('admin', 'admin'),
    ]) {
      await assertFails(getDoc(doc(db, path)));
      await assertFails(getDocs(collection(db, path.split('/')[0])));
      await assertFails(setDoc(doc(db, path), { uid: 'student-a', status: 'approved' }));
      await assertFails(deleteDoc(doc(db, path)));
    }
  }
});

// Stage 6: "오늘의 마음 정리" that the student confirmed.
function confirmedSummary(patch = {}) {
  return {
    v: 1,
    origin: 'edited',
    mainEmotions: ['후련해요'],
    otherEmotions: ['걱정돼요'],
    situation: '시험이 끝났어요',
    wish: '',
    summary: '시험이 끝나서 후련했어요',
    ...patch,
  };
}
test('a confirmed mind summary is validated, stays private by default and is copied only unchanged', async () => {
  const db = a(),
    rid = 'with-summary',
    value = fresh({ mindSummary: confirmedSummary() });
  await assertSucceeds(setDoc(doc(db, privatePath('student-a', rid)), value));
  for (const origin of ['confirmed', 'manual'])
    await assertSucceeds(
      setDoc(
        doc(db, privatePath('student-a', 'summary-' + origin)),
        fresh({ mindSummary: confirmedSummary({ origin }) }),
      ),
    );
  const { wish, ...withoutWish } = confirmedSummary();
  assert.equal(wish, '');
  for (const mindSummary of [
    confirmedSummary({ extra: true }),
    confirmedSummary({ v: 2 }),
    confirmedSummary({ origin: 'ai' }),
    confirmedSummary({ mainEmotions: ['가', '나', '다', '라'] }),
    confirmedSummary({ otherEmotions: ['가'.repeat(21)] }),
    confirmedSummary({ mainEmotions: [''] }),
    confirmedSummary({ mainEmotions: [3] }),
    confirmedSummary({ situation: 'x'.repeat(201) }),
    confirmedSummary({ wish: 'x'.repeat(201) }),
    confirmedSummary({ summary: 'x'.repeat(301) }),
    confirmedSummary({ wish: 3 }),
    confirmedSummary({ mainEmotions: [], otherEmotions: [], situation: '', summary: '' }),
    withoutWish,
    '정리',
  ])
    await assertFails(
      setDoc(doc(db, privatePath('student-a', 'bad-summary')), fresh({ mindSummary })),
    );
  await assertFails(getDoc(doc(teacher(), privatePath('student-a', rid))));
  // A share copy carries exactly the original's summary: never dropped, altered or added.
  const { mindSummary: _omitted, ...withoutSummary } = value;
  await assertFails(setDoc(doc(db, sharePath(rid)), { ...withoutSummary, recordId: rid }));
  await assertFails(
    setDoc(doc(db, sharePath(rid)), {
      ...value,
      mindSummary: confirmedSummary({ summary: '바꾼 요약' }),
      recordId: rid,
    }),
  );
  // A summary the original does not have cannot be added; the same copy without it is allowed.
  const privateOnly = { ...fresh({ title: '나만의 비공개' }), recordId: 'private-only' };
  await assertFails(
    setDoc(doc(db, sharePath('private-only')), {
      ...privateOnly,
      mindSummary: confirmedSummary(),
    }),
  );
  await assertSucceeds(setDoc(doc(db, sharePath('private-only')), privateOnly));
  await assertSucceeds(setDoc(doc(db, sharePath(rid)), { ...value, recordId: rid }));
  const shared = await assertSucceeds(getDoc(doc(teacher(), sharePath(rid))));
  assert.deepEqual(shared.data().mindSummary, confirmedSummary());
  await assertFails(
    setDoc(doc(db, submissionPath(rid)), {
      ...value,
      mindSummary: confirmedSummary({ origin: 'confirmed' }),
      recordId: rid,
      active: true,
    }),
  );
  await assertSucceeds(
    setDoc(doc(db, submissionPath(rid)), { ...value, recordId: rid, active: true }),
  );
  await assertFails(
    updateDoc(doc(db, submissionPath(rid)), {
      mindSummary: confirmedSummary({ summary: '제출본 덮어쓰기' }),
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(getDoc(doc(b(), sharePath(rid))));
});
