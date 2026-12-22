// Keep Firestore grades stable. Existing 1–9 values do not identify a school type.
export const HIGH_SCHOOL_GRADES = Object.freeze([10, 11, 12]);
export const OTHER_GRADES = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]);
export const isClassGrade = grade =>
  HIGH_SCHOOL_GRADES.includes(grade) || OTHER_GRADES.includes(grade);
export function classGradeLabel(grade) {
  if (HIGH_SCHOOL_GRADES.includes(grade)) return '고등학교 ' + (grade - 9) + '학년';
  if (OTHER_GRADES.includes(grade)) return grade + '학년 (학교급 미지정)';
  return '학년 미등록';
}
