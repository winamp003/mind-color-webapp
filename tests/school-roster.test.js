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
  studentNumberLabel,
  studentProfile,
  suggestPlacement,
  teacherProfile,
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
  const student = studentProfile(
    { entryYear: 2025, studentNumber: '20312', name: '  가상  학생 ' },
    now,
  );
  assert.deepEqual(student, {
    entryYear: 2025,
    studentNumber: '20312',
    grade: 2,
    section: 3,
    number: 12,
    name: '가상 학생',
  });
  assert.equal(entryYearMismatch(student, now), false);
  assert.equal(entryYearMismatch({ ...student, entryYear: 2026 }, now), true);
  for (const bad of [
    { entryYear: 2025, studentNumber: '20312' },
    { entryYear: 2025, studentNumber: '20312', name: '<img>' },
    { entryYear: 2025, studentNumber: '20312', name: 'x'.repeat(21) },
    { entryYear: 2015, studentNumber: '20312', name: '가상' },
    { entryYear: 2027, studentNumber: '20312', name: '가상' },
    { entryYear: '2025', studentNumber: '20312', name: '가상' },
    { entryYear: 2025, studentNumber: '20312', name: '가상', email: 'a@example.test' },
    { entryYear: 2025, studentNumber: '20312', name: '가상', uid: 'other' },
  ])
    assert.equal(studentProfile(bad, now), null);
  const teacher = teacherProfile({
    name: '가상 교사',
    homeroom: { grade: 2, section: 1 },
    subject: {
      name: '수학',
      classes: [
        { grade: 2, section: 3 },
        { grade: 2, section: 1 },
      ],
    },
  });
  assert.deepEqual(teacher.subject.classes, [
    { grade: 2, section: 1 },
    { grade: 2, section: 3 },
  ]);
  assert.deepEqual(teacherProfile({ name: '상담 교사' }), {
    name: '상담 교사',
    homeroom: null,
    subject: null,
  });
  for (const bad of [
    { name: '' },
    { name: '교사', role: 'admin' },
    { name: '교사', homeroom: { grade: 4, section: 1 } },
    { name: '교사', homeroom: { grade: 2, section: 0 } },
    { name: '교사', subject: { name: '수학', classes: [] } },
    {
      name: '교사',
      subject: {
        name: '수학',
        classes: [
          { grade: 2, section: 1 },
          { grade: 2, section: 1 },
        ],
      },
    },
    { name: '교사', subject: { name: '<script>', classes: [{ grade: 1, section: 1 }] } },
  ])
    assert.equal(teacherProfile(bad), null);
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
  ];
  assert.equal(sectionKey(' 03 반'), '3');
  assert.deepEqual(findClass(classes, { grade: 2, section: 3 }, now), {
    classId: 'a',
    status: 'matched',
  });
  assert.equal(findClass(classes, { grade: 2, section: 4 }, now).status, 'missing');
  assert.equal(findClass(classes, { grade: 1, section: 12 }, now).status, 'ambiguous');
  const profile = studentProfile({ entryYear: 2026, studentNumber: '20312', name: '가상' }, now);
  assert.deepEqual(suggestPlacement('student-role', profile, classes, now), {
    classId: 'a',
    status: 'matched',
    warning: 'entry-year',
  });
  const teacher = teacherProfile({
    name: '교사',
    homeroom: { grade: 2, section: 3 },
    subject: {
      name: '수학',
      classes: [
        { grade: 2, section: 3 },
        { grade: 2, section: 9 },
      ],
    },
  });
  assert.deepEqual(suggestPlacement('teacher-role', teacher, classes, now), {
    classId: 'a',
    status: 'matched',
    subjectClassIds: ['a'],
    subjectMissing: 1,
  });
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
