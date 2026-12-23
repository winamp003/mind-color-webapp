// Synthetic people for the group and class emotion worksheets (추가 기능 2), used only by the
// DEV worksheet server (memory) and unit tests. No real student, name or record. Emotions are
// the students' own card choices this week; nothing is inferred from colour or photo.
import { kstDateKey, schoolYearOf, studentNumberLabel } from '../src/school-roster.js';
import { periodRange } from './learning-cohort.mjs';

const DAY = 86400000;
// [card choices this week (none: no record), paper consent: 'yes' | 'item-off' | 'none']
const HOMEROOM = [
  [['기뻐요', '설레요'], 'yes'],
  [['설레요', '기뻐요'], 'yes'],
  [['기뻐요'], 'yes'],
  [['속상해요', '복잡해요'], 'yes'],
  [['복잡해요'], 'yes'],
  [['속상해요'], 'yes'],
  [['편안해요'], 'yes'],
  [['편안해요', '잘 모르겠어요'], 'yes'],
  [['기뻐요'], 'item-off'],
  [['속상해요'], 'none'],
  [[], 'yes'],
];
const SUBJECT = [
  [['편안해요'], 'yes'],
  [['기뻐요'], 'yes'],
  [['편안해요', '설레요'], 'yes'],
  [['복잡해요'], 'yes'],
  [['편안해요'], 'yes'],
  [['잘 모르겠어요'], 'none'],
];
export const COHORT_DEMO_CLASSES = Object.freeze({
  'demo-class-1': { name: '가상 1학년 2반', grade: 10, section: '2' },
  'demo-class-2': { name: '가상 2학년 3반', grade: 11, section: '3' },
  'demo-class-3': { name: '가상 3학년 1반', grade: 12, section: '1' },
});

/**
 * Students, paper consents and records for demo-class-1 (the demo teacher's own class) and
 * demo-class-3 (a class the demo teacher only teaches, 전기전자), plus the subject assignment.
 */
export function cohortDemoData(now = Date.now()) {
  const identities = {},
    members = { 'demo-class-1': {}, 'demo-class-3': {} },
    documents = {};
  const year = schoolYearOf(now),
    week = periodRange('week', now);
  const days = [];
  for (let t = now; kstDateKey(t) >= week.from; t -= DAY) days.push(kstDateKey(t));
  const add = (classId, prefix, rows) =>
    rows.forEach(([emotions, consent], index) => {
      const uid = prefix + String(index + 1).padStart(2, '0'),
        room = COHORT_DEMO_CLASSES[classId],
        number = index + 1;
      identities['cohort-demo-student:' + uid] = { uid, role: 'student' };
      members[classId][uid] = { role: 'student', status: 'active' };
      documents['schoolRoster/' + uid] = {
        name: '가상 학생 ' + (index + 1) + (classId === 'demo-class-1' ? '' : '-3'),
        label: studentNumberLabel({ grade: room.grade - 9, section: Number(room.section), number }),
      };
      if (consent !== 'none')
        documents['paperConsents/' + uid] = {
          schoolYear: year,
          receivedOn: year + '-03-02',
          items: {
            homeroomRead: true,
            subjectEmotion: true,
            aiEvaluation: false,
            emotionWorksheet: consent === 'yes',
          },
        };
      // The first choice today, the second earlier this week (today when the week just began).
      emotions.forEach((word, step) => {
        const date = days[Math.min(step * 2, days.length - 1)];
        documents['privateRecords/' + uid + '/records/' + uid + '-r' + step] = {
          date,
          emotions: [word],
          title: '가상 기록 · 학습지로 보내지 않음',
          body: '가상 학생의 글이에요. 학습지 기능은 이 글을 읽지 않아요.',
          color: '#a8bfcf',
          colorName: '가상 색',
        };
      });
    });
  add('demo-class-1', 'demo-cohort-a', HOMEROOM);
  add('demo-class-3', 'demo-cohort-c', SUBJECT);
  return {
    identities,
    members,
    documents,
    assignments: {
      'demo-teacher': {
        subjects: [{ subject: '전기전자', classIds: ['demo-class-2', 'demo-class-3'] }],
      },
    },
  };
}
