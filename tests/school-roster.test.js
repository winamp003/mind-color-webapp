import test from 'node:test';
import assert from 'node:assert/strict';
import {
  entryYearMismatch,
  findClass,
  monthRange,
  paperConsentActive,
  paperItems,
  parseStudentNumber,
  requestProfile,
  schoolYearOf,
  sectionKey,
  studentClassLabel,
  studentNumberLabel,
  studentProfile,
  suggestPlacement,
  teacherProfile,
  teacherSubjects,
  tempAdminActive,
  tempAdminCounts,
  validTempPeriod,
  PAPER_KEYS,
  TEMP_ADMIN_SEES_ALL_STUDENTS,
} from '../src/school-roster.js';

// 2026-12-20 12:00 KST: school year 2026.
const now = Date.UTC(2026, 11, 20, 3);
const year = schoolYearOf(now);
const allItems = value => ({
  homeroomRead: value,
  subjectEmotion: value,
  aiEvaluation: value,
  emotionWorksheet: value,
});

test('a 5-digit student number is grade, class and number and is shown back in words', () => {
  assert.equal(year, 2026);
  assert.deepEqual(parseStudentNumber('20312'), { grade: 2, section: 3, number: 12 });
  assert.deepEqual(parseStudentNumber('11213'), { grade: 1, section: 12, number: 13 });
  assert.equal(studentNumberLabel(parseStudentNumber('20312')), '2학년 3반 12번');
  assert.equal(studentNumberLabel(parseStudentNumber('11213')), '1학년 12반 13번');
  for (const bad of [
    '',
    '2031',
    '203121',
    '40312',
    '00312',
    '20012',
    '20300',
    'abcde',
    '2 312',
    null,
  ])
    assert.equal(parseStudentNumber(bad), null, String(bad));
});

test('student and teacher self-reports accept only the minimum and normalize names', () => {
  // 가입 개편 v2 (2026-12-23): 학년, 학급 코드(학급표에서 고른 반), 출석번호, 이름. The server derives
  // the student number and the entry year (학년도 − 학년 + 1).
  const student = studentProfile({ grade: 2, section: 3, number: 12, name: '  가상  학생 ' }, now);
  assert.deepEqual(student, {
    schoolYear: 2026,
    entryYear: 2025,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '가상 학생',
  });
  assert.equal(entryYearMismatch(student, now), false);
  assert.equal(entryYearMismatch({ ...student, entryYear: 2026 }, now), true);
  // An older tab still sends the 5-digit number; its own entry year is ignored.
  assert.deepEqual(
    studentProfile({ entryYear: 2026, studentNumber: '20312', name: '가상 학생' }, now),
    student,
  );
  // Only an administrator sets another entry year (repeaters, transfers), within the valid range.
  assert.deepEqual(
    studentProfile({ grade: 2, section: 3, number: 12, name: '가상 학생', entryYear: 2024 }, now, {
      admin: true,
    }),
    { ...student, entryYear: 2024, entryYearEdited: true },
  );
  assert.equal(
    studentProfile({ grade: 2, section: 3, number: 12, name: '가상', entryYear: 2024 }, now),
    null,
  );
  // Foreign names: 60 characters, commas and brackets allowed; digits and markup are not.
  const long = 'KIM ALEKSEI, (김가상) ' + 'A'.repeat(60 - 'KIM ALEKSEI, (김가상) '.length);
  assert.equal(long.length, 60);
  assert.equal(studentProfile({ grade: 1, section: 8, number: 5, name: long }, now).name, long);
  for (const bad of [
    { grade: 2, section: 3, number: 12 },
    { grade: 2, section: 3, number: 12, name: '<img>' },
    { grade: 2, section: 3, number: 12, name: 'x'.repeat(61) },
    { grade: 2, section: 3, number: 12, name: '가상1' },
    { grade: 2, section: 3, number: 12, name: '(가상)' },
    { grade: 4, section: 3, number: 12, name: '가상' },
    { grade: 2, section: 0, number: 12, name: '가상' },
    { grade: 2, section: 3, number: 0, name: '가상' },
    { grade: 2, section: 3, number: 100, name: '가상' },
    { grade: '2', section: 3, number: 12, name: '가상' },
    // 2학년 has 13 classes, 1학년 14: a code the table does not have is refused.
    { grade: 2, section: 14, number: 1, name: '가상' },
    { grade: 1, section: 15, number: 1, name: '가상' },
    { entryYear: 2025, studentNumber: '21401', name: '가상' },
    { grade: 2, section: 3, number: 12, name: '가상', email: 'a@example.test' },
    { grade: 2, section: 3, number: 12, name: '가상', uid: 'other' },
    { grade: 2, section: 3, number: 12, name: '가상', studentNumber: '20312' },
  ])
    assert.equal(studentProfile(bad, now), null, JSON.stringify(bad));
  // A school year without a class table has no classes to choose (never last year's table).
  const march2027 = Date.UTC(2027, 2, 2, 3);
  assert.equal(studentProfile({ grade: 2, section: 3, number: 12, name: '가상' }, march2027), null);

  // Teachers: one homeroom or none, and up to five subjects each with their own classes.
  const teacher = teacherProfile(
    {
      name: '가상 교사',
      homeroom: { grade: 2, section: 1 },
      subjects: [
        {
          name: '수학',
          classes: [
            { grade: 2, section: 3 },
            { grade: 2, section: 1 },
          ],
        },
        { name: '정보', classes: [{ grade: 1, section: 14 }] },
      ],
    },
    now,
  );
  assert.deepEqual(teacher.subjects, [
    {
      name: '수학',
      classes: [
        { grade: 2, section: 1 },
        { grade: 2, section: 3 },
      ],
    },
    { name: '정보', classes: [{ grade: 1, section: 14 }] },
  ]);
  assert.deepEqual(teacherSubjects(teacher), teacher.subjects);
  // 비담임, 수업 학급 없음: no homeroom and no subject at all (never an empty subject).
  const counselor = { schoolYear: 2026, name: '상담 교사', homeroom: null, subjects: [] };
  assert.deepEqual(teacherProfile({ name: '상담 교사' }, now), counselor);
  assert.deepEqual(
    teacherProfile({ name: '상담 교사', homeroom: null, subjects: [] }, now),
    counselor,
  );
  // An older tab's single subject reads as a list of one; a stored old profile reads the same.
  const legacy = teacherProfile(
    {
      name: '가상 교사',
      homeroom: null,
      subject: { name: '수학', classes: [{ grade: 2, section: 3 }] },
    },
    now,
  );
  assert.deepEqual(legacy.subjects, [{ name: '수학', classes: [{ grade: 2, section: 3 }] }]);
  assert.deepEqual(teacherSubjects({ subject: { name: '수학', classes: [] } }), [
    { name: '수학', classes: [] },
  ]);
  assert.deepEqual(teacherSubjects({ subject: null }), []);
  const six = ['국어', '수학', '영어', '과학', '정보', '체육'].map(name => ({
    name,
    classes: [{ grade: 1, section: 1 }],
  }));
  for (const bad of [
    { name: '' },
    { name: '교사', role: 'admin' },
    { name: '교사', homeroom: { grade: 4, section: 1 } },
    { name: '교사', homeroom: { grade: 2, section: 0 } },
    { name: '교사', homeroom: { grade: 2, section: 14 } },
    { name: '교사', subjects: [{ name: '수학', classes: [] }] },
    { name: '교사', subjects: six },
    {
      name: '교사',
      subjects: [
        { name: '수학', classes: [{ grade: 2, section: 1 }] },
        { name: ' 수학 ', classes: [{ grade: 2, section: 2 }] },
      ],
    },
    {
      name: '교사',
      subjects: [
        {
          name: '수학',
          classes: [
            { grade: 2, section: 1 },
            { grade: 2, section: 1 },
          ],
        },
      ],
    },
    { name: '교사', subjects: [{ name: '<script>', classes: [{ grade: 1, section: 1 }] }] },
    { name: '교사', subject: { name: '수학', classes: [] } },
    { name: '교사', subject: null, subjects: [] },
  ])
    assert.equal(teacherProfile(bad, now), null, JSON.stringify(bad));
  assert.equal(requestProfile('student-assign', { name: '가상' }), null);
});

test('class suggestions match only the current year’s high school grade and an exact section', () => {
  const classes = [
    { id: 'a', grade: 11, section: '3', year: 2026, status: 'active' },
    { id: 'b', grade: 11, section: '03반', year: 2025, status: 'active' },
    { id: 'c', grade: 2, section: '3', year: 2026, status: 'active' },
    { id: 'd', grade: 11, section: '4', year: 2026, status: 'inactive' },
    { id: 'e', grade: 10, section: '12', year: 2026, status: 'active' },
    { id: 'f', grade: 10, section: '12반', year: 2026, status: 'active' },
    { id: 'g', grade: 12, section: '08', status: 'active' },
  ];
  assert.equal(sectionKey(' 03 반'), '3');
  assert.deepEqual(findClass(classes, { grade: 2, section: 3 }, now), {
    classId: 'a',
    status: 'matched',
  });
  assert.equal(findClass(classes, { grade: 2, section: 4 }, now).status, 'missing');
  assert.equal(findClass(classes, { grade: 1, section: 12 }, now).status, 'ambiguous');
  // A class without a year is never suggested by itself: the administrator confirms it.
  assert.deepEqual(findClass(classes, { grade: 3, section: 8 }, now), {
    classId: '',
    status: 'confirm',
    candidates: ['g'],
  });
  // A code outside the table, and a school year without a table, suggest nothing.
  assert.equal(findClass(classes, { grade: 2, section: 14 }, now).status, 'missing');
  assert.equal(
    findClass(classes, { grade: 2, section: 3 }, Date.UTC(2027, 2, 2, 3)).status,
    'no-table',
  );
  const profile = studentProfile({ grade: 2, section: 3, number: 12, name: '가상' }, now);
  assert.deepEqual(suggestPlacement('student-role', profile, classes, now), {
    classId: 'a',
    status: 'matched',
    warning: '',
  });
  assert.equal(
    suggestPlacement('student-role', { ...profile, entryYear: 2026 }, classes, now).warning,
    'entry-year',
  );
  // A request from an earlier school year names last year's grade: the administrator re-checks.
  assert.equal(
    suggestPlacement('student-role', { ...profile, schoolYear: 2025 }, classes, now).warning,
    'school-year',
  );
  // Stored requests from before 2026-12-23 have no school year and keep working.
  const { schoolYear, ...older } = profile;
  assert.equal(schoolYear, 2026);
  assert.equal(suggestPlacement('student-role', older, classes, now).classId, 'a');
  const teacher = teacherProfile(
    {
      name: '교사',
      homeroom: { grade: 2, section: 3 },
      subjects: [
        {
          name: '수학',
          classes: [
            { grade: 2, section: 3 },
            { grade: 2, section: 9 },
          ],
        },
        { name: '정보', classes: [{ grade: 2, section: 3 }] },
      ],
    },
    now,
  );
  assert.deepEqual(suggestPlacement('teacher-role', teacher, classes, now), {
    classId: 'a',
    status: 'matched',
    subjects: [
      { name: '수학', classIds: ['a'], missing: 1 },
      { name: '정보', classIds: ['a'], missing: 0 },
    ],
    subjectClassIds: ['a'],
    subjectMissing: 1,
    warning: '',
  });
  // Labels name the department and its 반 from the table; the plain number label stays as before.
  // 2학년 class code 03 is 미래자동차과 1반.
  assert.equal(studentClassLabel(profile, now), '2학년 미래자동차과 1반 12번');
  assert.equal(
    studentClassLabel({ grade: 1, section: 8, number: 5 }, now),
    '1학년 신재생에너지과 1반 5번',
  );
  assert.equal(studentClassLabel({ grade: 2, section: 14, number: 5 }, now), '2학년 14반 5번');
});

test('paper consent counts only for its item, the current school year and a past receipt date', () => {
  assert.deepEqual(paperItems(allItems(true)), allItems(true));
  assert.equal(paperItems({ ...allItems(true), extra: true }), null);
  // Decision D5 removed 우수작 심사 열람: an old stored or resent key is accepted and dropped.
  assert.equal(PAPER_KEYS.includes('excellenceReview'), false);
  assert.deepEqual(paperItems({ ...allItems(true), excellenceReview: true }), allItems(true));
  assert.equal(
    paperConsentActive(
      { schoolYear: 2026, receivedOn: '2026-03-04', items: { excellenceReview: true } },
      'excellenceReview',
      now,
    ),
    false,
  );
  assert.equal(TEMP_ADMIN_SEES_ALL_STUDENTS, true);
  assert.equal(paperItems({ ...allItems(true), homeroomRead: 'yes' }), null);
  const entry = { schoolYear: 2026, receivedOn: '2026-03-04', items: allItems(false) };
  entry.items.homeroomRead = true;
  assert.equal(paperConsentActive(entry, 'homeroomRead', now), true);
  assert.equal(paperConsentActive(entry, 'subjectEmotion', now), false);
  assert.equal(paperConsentActive({ ...entry, schoolYear: 2025 }, 'homeroomRead', now), false);
  assert.equal(
    paperConsentActive({ ...entry, receivedOn: '2026-12-21' }, 'homeroomRead', now),
    false,
  );
  assert.equal(
    paperConsentActive({ ...entry, receivedOn: '2026-02-30' }, 'homeroomRead', now),
    false,
  );
  assert.equal(paperConsentActive(null, 'homeroomRead', now), false);
  assert.equal(paperConsentActive(entry, 'unknown', now), false);
});

test('temporary administrator periods are inclusive Korean dates and cannot start in the past only', () => {
  const period = { startsOn: '2026-12-20', endsOn: '2026-12-31' };
  assert.equal(validTempPeriod(period, now), true);
  assert.equal(validTempPeriod({ startsOn: '2026-12-01', endsOn: '2026-12-19' }, now), false);
  assert.equal(validTempPeriod({ startsOn: '2026-12-31', endsOn: '2026-12-20' }, now), false);
  assert.equal(validTempPeriod({ startsOn: '2026-12-20', endsOn: '2028-01-01' }, now), false);
  assert.equal(validTempPeriod({ ...period, extra: 1 }, now), false);
  assert.equal(tempAdminActive(period, now), true);
  assert.equal(tempAdminActive({ startsOn: '2026-12-21', endsOn: '2026-12-31' }, now), false);
  // 23:30 KST on the last day is still inside; 00:10 KST the next day is outside.
  assert.equal(tempAdminActive(period, Date.UTC(2026, 11, 31, 14, 30)), true);
  assert.equal(tempAdminActive(period, Date.UTC(2026, 11, 31, 15, 10)), false);
  assert.equal(tempAdminCounts({ startsOn: '2027-01-02', endsOn: '2027-01-09' }, now), true);
  assert.equal(tempAdminCounts({ startsOn: '2026-12-01', endsOn: '2026-12-19' }, now), false);
  assert.deepEqual(monthRange('2026-02'), { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(monthRange('2026-13'), null);
});
