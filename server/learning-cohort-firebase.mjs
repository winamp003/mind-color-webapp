// 추가 기능 2: what the group and class emotion worksheets read in Firestore. The worksheet
// transaction has already checked the teacher's duty (homeroom membership, or a subject
// assignment for this class). Reads reuse the staff access server's Admin SDK helpers and are
// off unless STAFF_DUTIES_ENABLED is set (staffServices), like every other duty read.
// Only active students with this school year's paper consent item 감정 학습지 활용
// (emotionWorksheet) are counted, and from their records only the date and the chosen emotion
// words are read (select('date', 'emotions')). Nothing here is written except one access log.
import { firebaseStaffAccessDependencies } from './staff-access-firebase.mjs';
import { paperConsentActive } from '../src/school-roster.js';
import { decodeRecordContent } from '../src/domain.js';
import { COHORT_MAX_STUDENTS } from './learning-cohort.mjs';

// A week has at most seven days; a student who saved several records a day still counts once a
// day per emotion (server/learning-cohort.mjs), so a small bound is enough.
const RECORDS_PER_STUDENT = 21;

export function firebaseCohortSource({ servicesFactory, env } = {}) {
  const staff = firebaseStaffAccessDependencies({ servicesFactory, env });
  return {
    // The classes this teacher may make group or class worksheets for.
    async rooms(uid) {
      const duties = await staff.duties(uid);
      const rooms = new Map();
      for (const room of duties.homeroom)
        rooms.set(room.id, { ...room, duties: ['homeroom'], subjects: [] });
      for (const item of duties.subjects)
        for (const room of item.classes) {
          const entry = rooms.get(room.id) ?? { ...room, duties: [], subjects: [] };
          if (!entry.duties.includes('subject')) entry.duties.push('subject');
          entry.subjects.push(item.subject);
          rooms.set(room.id, entry);
        }
      return [...rooms.values()];
    },
    // Names for the teacher's group editor only; the run never stores them.
    async students(classId) {
      return (await staff.classStudents(classId)).map(row => ({
        uid: row.uid,
        name: row.name,
        label: row.label,
      }));
    },
    async gather({ classId, range, now }) {
      const students = (await staff.classStudents(classId)).map(row => ({
        uid: row.uid,
        name: row.name,
        label: row.label,
      }));
      if (students.length > COHORT_MAX_STUDENTS)
        return { students, consented: new Set(), records: new Map() };
      const consents = await staff.paperConsents(students.map(row => row.uid));
      const consented = new Set(
        students
          .filter(row => paperConsentActive(consents.get(row.uid), 'emotionWorksheet', now))
          .map(row => row.uid),
      );
      const records = new Map();
      for (const uid of consented) {
        const rows = await staff.records(uid, range, {
          full: false,
          limit: RECORDS_PER_STUDENT,
          select: ['date', 'emotions'],
        });
        records.set(
          uid,
          rows.map(row => ({
            date: row.date,
            emotions: decodeRecordContent({ date: row.date, emotions: row.emotions }).emotions,
          })),
        );
      }
      return { students, consented, records };
    },
    log: entry => staff.log(entry),
  };
}
