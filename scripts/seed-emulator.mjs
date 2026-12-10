/** Synthetic local fixtures only. Never accepts a production project ID. */
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
const projectId = 'demo-mind-color';
for (const key of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST']) {
  const value = process.env[key];
  if (!value || !/^(localhost|127\.0\.0\.1):\d+$/.test(value))
    throw Error('Both Auth and Firestore must use explicit loopback emulators.');
  const port = Number(value.split(':')[1]);
  if (port < 1 || port > 65535) throw Error('Invalid emulator port.');
}
for (const key of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT'])
  if (process.env[key] && process.env[key] !== projectId)
    throw Error('Only the demo-mind-color emulator project is allowed.');
const password = process.env.MIND_COLOR_TEST_PASSWORD;
if (!password || password.length < 12)
  throw Error(
    'Supply a temporary MIND_COLOR_TEST_PASSWORD of at least 12 characters. It will never be printed.',
  );
const app = initializeApp({ projectId }, 'mind-color-emulator-seed'),
  auth = getAuth(app),
  db = getFirestore(app),
  now = Timestamp.now();
const classId = 'class-demo',
  activityId = 'color-day';
const date = value =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
const accounts = [
  ['student-a', 'student', '김서윤', true],
  ['student-b', 'student', '이도윤', true],
  ['teacher-approved', 'teacher', '담당 교사', true],
  ['teacher-unapproved', 'teacher', '미승인 교사', false],
  ['admin', 'admin', '테스트 운영자', false],
];
try {
  for (const [uid, role, displayName] of accounts) {
    const account = {
      email: `${uid}@example.test`,
      password,
      displayName,
      emailVerified: true,
      disabled: false,
    };
    try {
      await auth.getUser(uid);
      await auth.updateUser(uid, account);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
      await auth.createUser({ uid, ...account });
    }
    await auth.setCustomUserClaims(uid, { role });
  }
  const batch = db.batch();
  batch.set(db.doc(`classes/${classId}`), {
    name: '햇살초등학교 5학년 2반',
    createdAt: now,
    updatedAt: now,
  });
  batch.set(db.doc(`classes/${classId}/activities/${activityId}`), {
    title: '색으로 전하는 나의 하루',
    description: '오늘의 한 장면을 자신의 색과 말로 표현해 보세요. 사진 없이 참여할 수 있어요.',
    dueDate: date(new Date(Date.now() + 7 * 86400000)),
    createdAt: now,
    updatedAt: now,
  });
  for (const [uid, role, displayName, assigned] of accounts) {
    batch.set(db.doc(`users/${uid}`), { displayName, createdAt: now, updatedAt: now });
    if (assigned) {
      batch.set(db.doc(`classes/${classId}/members/${uid}`), {
        role,
        status: 'active',
        displayName,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(db.doc(`users/${uid}/enrollments/${classId}`), {
        classId,
        className: '햇살초등학교 5학년 2반',
        role,
        status: 'active',
      });
    }
  }
  const record = (
    authorUid,
    title,
    body,
    color = '#A8BFCF',
    colorName = '안개 파랑',
    emotions = ['편안해요'],
  ) => ({
    authorUid,
    title,
    body,
    color,
    colorName,
    emotions,
    date: date(new Date()),
    createdAt: now,
    updatedAt: now,
  });
  const fixtures = [
    [
      'student-a',
      'a-private',
      record(
        'student-a',
        '나만 간직하는 하늘',
        '창밖을 보며 천천히 쉬었어요. 이 기록은 나만 볼 거예요.',
      ),
      false,
      false,
    ],
    [
      'student-a',
      'a-shared',
      record(
        'student-a',
        '같이여서 좋았던 순간',
        '친구가 이야기를 들어 줘서 고마웠어요.',
        '#EACF88',
        '햇살 노랑',
        ['기뻐요'],
      ),
      true,
      false,
    ],
    [
      'student-a',
      'a-submitted',
      record(
        'student-a',
        '내 말로 남긴 하루',
        '한 가지 감정으로 정하기 어려워요. 오늘의 표현 과정을 돌아보고 싶어요.',
        '#B9AED0',
        '라일락 보라',
        ['복잡해요'],
      ),
      false,
      true,
    ],
    [
      'student-b',
      'b-private',
      record(
        'student-b',
        '다른 학생의 개인 기록',
        '이 글은 다른 학생이나 교사에게 공개되지 않아요.',
      ),
      false,
      false,
    ],
    [
      'student-b',
      'b-shared',
      record(
        'student-b',
        '운동장을 걷다가',
        '바람을 느끼며 친구와 이야기를 나누었어요.',
        '#B5C5A2',
        '풀잎 초록',
        ['편안해요'],
      ),
      true,
      true,
    ],
  ];
  for (const [uid, id, data, shared, submitted] of fixtures) {
    batch.set(db.doc(`privateRecords/${uid}/records/${id}`), data);
    if (shared)
      batch.set(db.doc(`classes/${classId}/sharedRecords/${id}`), { ...data, recordId: id });
    if (submitted)
      batch.set(db.doc(`classes/${classId}/activities/${activityId}/submissions/${id}`), {
        ...data,
        recordId: id,
        active: true,
      });
  }
  await batch.commit();
  console.log(
    'Synthetic Auth accounts and Firestore fixtures seeded in local demo-mind-color emulators.',
  );
  console.log(
    JSON.stringify(
      {
        projectId,
        classId,
        activityId,
        accounts: accounts.map(([uid, role]) => ({ uid, role, email: `${uid}@example.test` })),
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(
    `Emulator seed failed (${error.code || 'setup-error'}). No credentials or passwords are logged.`,
  );
  process.exitCode = 1;
} finally {
  await deleteApp(app);
}
