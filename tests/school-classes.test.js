import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPARTMENTS,
  allSchoolClasses,
  composeStudentNumber,
  departmentKey,
  hasSchoolClassTable,
  schoolClassByCode,
  schoolClassFor,
  schoolClassLabel,
  schoolClassesFor,
} from '../src/school-classes.js';
import { parseStudentNumber, schoolYearOf, studentProfile } from '../src/school-roster.js';

// 가입 개편 v2 (2026-12-23): the 2026 school class table, 1학년 14 classes, 2·3학년 13 each.
const now = Date.UTC(2026, 11, 23, 3);

test('the 2026 table has 40 classes in department order with codes counted across each grade', () => {
  assert.equal(schoolYearOf(now), 2026);
  assert.equal(hasSchoolClassTable(2026), true);
  assert.equal(schoolClassesFor(2026, 1).length, 14);
  assert.equal(schoolClassesFor(2026, 2).length, 13);
  assert.equal(schoolClassesFor(2026, 3).length, 13);
  const all = allSchoolClasses(2026);
  assert.equal(all.length, 40);
  assert.deepEqual(
    schoolClassesFor(2026, 1).map(entry => entry.codeText + ' ' + entry.label),
    [
      '01 스마트기계과 1반',
      '02 스마트용접설비과 1반',
      '03 미래자동차과 1반',
      '04 미래자동차과 2반',
      '05 스마트자동화과 1반',
      '06 친환경에너지전기과 1반',
      '07 전자과 1반',
      '08 신재생에너지과 1반',
      '09 토목건축과 1반',
      '10 토목건축과 2반',
      '11 바이오화공과 1반',
      '12 섬유패션디자인과 1반',
      '13 그래픽아트과 1반',
      '14 신소재세라믹과 1반',
    ],
  );
  assert.deepEqual(
    schoolClassesFor(2026, 2).map(entry => entry.codeText + ' ' + entry.label),
    [
      '01 스마트기계과 1반',
      '02 스마트용접설비과 1반',
      '03 미래자동차과 1반',
      '04 스마트자동화과 1반',
      '05 친환경에너지전기과 1반',
      '06 전자과 1반',
      '07 신재생에너지과 1반',
      '08 토목건축과 1반',
      '09 토목건축과 2반',
      '10 바이오화공과 1반',
      '11 섬유디자인과 1반',
      '12 그래픽아트과 1반',
      '13 신소재세라믹과 1반',
    ],
  );
  assert.deepEqual(
    schoolClassesFor(2026, 3).map(entry => entry.label),
    schoolClassesFor(2026, 2).map(entry => entry.label),
  );
  // Every grade follows the school's department order.
  for (const grade of [1, 2, 3]) {
    const order = schoolClassesFor(2026, grade).map(entry =>
      DEPARTMENTS.indexOf(entry.departmentKey),
    );
    assert.equal(
      order.every(index => index >= 0),
      true,
    );
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
  }
  // The table cannot be changed from outside.
  assert.equal(Object.isFrozen(all[0]), true);
  assert.throws(() => {
    'use strict';
    schoolClassesFor(2026, 1).push({});
  });
});

test('every class round-trips: 학년·학과·반 → code → student number → code → 학년·학과·반', () => {
  for (const entry of allSchoolClasses(2026)) {
    const found = schoolClassFor(2026, entry.grade, entry.department, entry.section);
    assert.equal(found, entry, entry.label);
    assert.equal(schoolClassByCode(2026, entry.grade, entry.code), entry);
    assert.equal(schoolClassByCode(2026, entry.grade, entry.codeText), entry);
    for (const number of [1, 5, 35]) {
      const studentNumber = composeStudentNumber(entry.grade, entry.code, number);
      const parsed = parseStudentNumber(studentNumber);
      assert.deepEqual(parsed, { grade: entry.grade, section: entry.code, number });
      assert.equal(schoolClassByCode(2026, parsed.grade, parsed.section), entry);
      const profile = studentProfile(
        { grade: entry.grade, section: entry.code, number, name: '가상 학생' },
        now,
      );
      assert.equal(profile.studentNumber, studentNumber);
      assert.equal(profile.entryYear, 2026 - entry.grade + 1);
    }
  }
});

test('신재생에너지과 1반 5번 is 10805, 20705 and 30705 by grade', () => {
  const pick = grade => schoolClassFor(2026, grade, '신재생에너지과', 1);
  assert.equal(composeStudentNumber(1, pick(1).code, 5), '10805');
  assert.equal(composeStudentNumber(2, pick(2).code, 5), '20705');
  assert.equal(composeStudentNumber(3, pick(3).code, 5), '30705');
  assert.equal(schoolClassLabel(pick(1)), '신재생에너지과 1반');
  for (const bad of [
    [4, 8, 5],
    [1, 0, 5],
    [1, 8, 0],
    [1, 100, 5],
    [1, 8, 100],
    ['1', 8, 5],
  ])
    assert.equal(composeStudentNumber(...bad), '', JSON.stringify(bad));
});

test('섬유디자인과 and 섬유패션디자인과 are one department; unknown classes and years are absent', () => {
  assert.equal(departmentKey('섬유패션디자인과'), '섬유디자인과');
  assert.equal(departmentKey(' 섬유 디자인과 '), '섬유디자인과');
  assert.equal(schoolClassFor(2026, 1, '섬유디자인과', 1).code, 12);
  assert.equal(schoolClassFor(2026, 2, '섬유패션디자인과', 1).code, 11);
  assert.equal(schoolClassFor(2026, 1, '미래자동차과', 3), null);
  assert.equal(schoolClassFor(2026, 2, '미래자동차과', 2), null);
  assert.equal(schoolClassByCode(2026, 1, 15), null);
  assert.equal(schoolClassByCode(2026, 2, 14), null);
  assert.equal(schoolClassByCode(2026, 4, 1), null);
  // A school year without a table has none: never an earlier year's table.
  assert.equal(hasSchoolClassTable(2027), false);
  assert.equal(schoolClassesFor(2027, 1), null);
  assert.equal(allSchoolClasses(2025), null);
  assert.equal(schoolClassByCode(2027, 1, 8), null);
  assert.equal(schoolClassFor(2027, 1, '신재생에너지과', 1), null);
});
