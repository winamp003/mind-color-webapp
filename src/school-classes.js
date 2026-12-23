// The school's class table by school year (가입·승인 개편 v2, 1단계). Shared by the browser and
// the server. A class code is the two digits in the middle of a student number and counts across
// the whole grade (1학년 신재생에너지과 1반 = 08); the 반 in "신재생에너지과 1반" counts inside the
// department. Both are kept apart. High school 1·2·3학년 stay class grades 10·11·12 on the server
// (src/school-roster.js toClassGrade). A school year without a table has no classes: never fall
// back to an earlier table.

// Department order of the school (기계 → 용접 → 자동차 → 자동화 → 전기 → 전자 → 신재생 → 토목 →
// 바이오 → 섬유 → 그래픽 → 세라믹). 섬유디자인과 and 섬유패션디자인과 are the same department.
export const DEPARTMENTS = Object.freeze([
  '스마트기계과',
  '스마트용접설비과',
  '미래자동차과',
  '스마트자동화과',
  '친환경에너지전기과',
  '전자과',
  '신재생에너지과',
  '토목건축과',
  '바이오화공과',
  '섬유디자인과',
  '그래픽아트과',
  '신소재세라믹과',
]);
const SAME_DEPARTMENT = Object.freeze({ 섬유패션디자인과: '섬유디자인과' });
export const departmentKey = name => {
  const text = String(name ?? '')
    .normalize('NFC')
    .replace(/\s+/g, '');
  return SAME_DEPARTMENT[text] || text;
};

const UPPER = [
  ['스마트기계과', 1],
  ['스마트용접설비과', 1],
  ['미래자동차과', 1],
  ['스마트자동화과', 1],
  ['친환경에너지전기과', 1],
  ['전자과', 1],
  ['신재생에너지과', 1],
  ['토목건축과', 1],
  ['토목건축과', 2],
  ['바이오화공과', 1],
  ['섬유디자인과', 1],
  ['그래픽아트과', 1],
  ['신소재세라믹과', 1],
];
// [department, 반 within the department] in class-code order (01, 02, …).
const RAW = {
  2026: {
    1: [
      ['스마트기계과', 1],
      ['스마트용접설비과', 1],
      ['미래자동차과', 1],
      ['미래자동차과', 2],
      ['스마트자동화과', 1],
      ['친환경에너지전기과', 1],
      ['전자과', 1],
      ['신재생에너지과', 1],
      ['토목건축과', 1],
      ['토목건축과', 2],
      ['바이오화공과', 1],
      ['섬유패션디자인과', 1],
      ['그래픽아트과', 1],
      ['신소재세라믹과', 1],
    ],
    2: UPPER,
    3: UPPER,
  },
};

const pad = value => String(value).padStart(2, '0');
export const schoolClassLabel = entry =>
  entry ? entry.department + ' ' + entry.section + '반' : '';
function build(year, grade, rows) {
  return Object.freeze(
    rows.map(([department, section], index) =>
      Object.freeze({
        year,
        grade,
        code: index + 1,
        codeText: pad(index + 1),
        department,
        departmentKey: departmentKey(department),
        section,
        label: department + ' ' + section + '반',
      }),
    ),
  );
}
const TABLES = Object.freeze(
  Object.fromEntries(
    Object.entries(RAW).map(([year, grades]) => [
      year,
      Object.freeze(
        Object.fromEntries(
          Object.entries(grades).map(([grade, rows]) => [
            grade,
            build(Number(year), Number(grade), rows),
          ]),
        ),
      ),
    ]),
  ),
);

export const SCHOOL_CLASS_YEARS = Object.freeze(Object.keys(TABLES).map(Number));
export const hasSchoolClassTable = year => Object.hasOwn(TABLES, String(year));
// Classes of one grade in table order, or null when that school year has no table.
export function schoolClassesFor(year, grade) {
  return (hasSchoolClassTable(year) && TABLES[String(year)][String(grade)]) || null;
}
// Every class of the school year (1학년 → 3학년, table order), or null without a table.
export function allSchoolClasses(year) {
  if (!hasSchoolClassTable(year)) return null;
  return Object.freeze([1, 2, 3].flatMap(grade => schoolClassesFor(year, grade) || []));
}
export function schoolClassByCode(year, grade, code) {
  const number = typeof code === 'string' && /^\d{1,2}$/.test(code) ? Number(code) : code;
  if (!Number.isInteger(number)) return null;
  return schoolClassesFor(year, grade)?.find(entry => entry.code === number) || null;
}
// 학년 + 학과 + 반 → the table entry (섬유디자인과 = 섬유패션디자인과).
export function schoolClassFor(year, grade, department, section) {
  const key = departmentKey(department);
  return (
    schoolClassesFor(year, grade)?.find(
      entry => entry.departmentKey === key && entry.section === Number(section),
    ) || null
  );
}
// 학년 1자리 + 학급 코드 2자리 + 출석번호 2자리. 1학년 08 5번 → 10805.
export function composeStudentNumber(grade, code, number) {
  if (![1, 2, 3].includes(grade)) return '';
  if (!Number.isInteger(code) || code < 1 || code > 99) return '';
  if (!Number.isInteger(number) || number < 1 || number > 99) return '';
  return String(grade) + pad(code) + pad(number);
}
