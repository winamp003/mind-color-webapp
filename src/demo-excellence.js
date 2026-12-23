// DEV-only experience of 우수작 선정 (docs/EXCELLENCE_SELECTION_20261220.md) for ?demo=teacher.
// The real controller and view run against an in-memory fake of the excellence server (one class
// or a few students per request, like the real one) and of the staff-access temp-admin-student
// answer, over 3 synthetic classes and 30 synthetic students.
// The AI step uses the deterministic mock recommender (no network, no OpenAI). Nothing is stored.
import {
  createExcellenceController,
  excellenceNav,
  EXCELLENCE_PAGE,
  focusExcellenceResult,
} from './excellence.js';
import { renderExcellence } from './views/excellence.js';
import { EMOTIONS } from './data.js';
import { kstDateKey, monthRange, studentNumberLabel } from './school-roster.js';
import {
  AI_LIMITS,
  SELECTION_LIMITS,
  aiBatchSize,
  mockRecommend,
  normalizeCriteria,
  normalizeNote,
  pseudonymize,
  recordFeatures,
  selectionId,
  semesterOf,
  semesterRange,
  studentStats,
  studentTexts,
  validateAiResult,
} from './excellence-rules.js';

const day = 86400000;
const reply = (data, status = 200) => Response.json(data, { status });
const SYLLABLES = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차'];
// Synthetic sentences only: no real student wrote any of this.
const SENTENCES = [
  '오늘 수업에서 내 생각을 솔직하게 말해 보았다.',
  '친구가 힘들어해서 먼저 다가가 도움을 주었다.',
  '어려운 과제였지만 포기하지 않고 꾸준히 노력했다.',
  '동아리에서 새로운 경험을 하고 느낀 점을 자세히 적었다.',
  '가족에게 고마운 마음을 표현하는 방법을 생각했다.',
  '쉬는 시간에 산책을 하며 하루를 돌아보았다.',
  '발표 준비를 친구들과 함께 하며 역할을 나누었다.',
  '실수한 일을 다시 생각해 보고 다음에는 이렇게 하겠다고 정했다.',
];
const STICKERS = ['read', 'best', 'cheer', 'thanks', 'idea'];

function seed(now) {
  const semester = semesterOf(now);
  const range = semesterRange(semester);
  const span = Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / day) + 1);
  const classes = [
    { id: 'demo-class-1', name: '가상 1학년 2반', grade: 10, section: '2', status: 'active' },
    { id: 'demo-class-2', name: '가상 2학년 3반', grade: 11, section: '3', status: 'active' },
    { id: 'demo-class-3', name: '가상 3학년 1반', grade: 12, section: '1', status: 'active' },
  ];
  const sizes = [10, 12, 8];
  const students = [];
  const records = {};
  const reflections = {};
  const words = EMOTIONS.map(item => item.label);
  classes.forEach((room, roomIndex) => {
    for (let index = 0; index < sizes[roomIndex]; index++) {
      const uid = room.id + '-x' + (index + 1);
      const number = index + 1;
      students.push({
        uid,
        classId: room.id,
        name:
          '가상 학생 ' + SYLLABLES[index % 10] + (roomIndex + 1) + (index >= 10 ? '-' + index : ''),
        label: studentNumberLabel({ grade: room.grade - 9, section: Number(room.section), number }),
        // About two in three returned the paper form with AI 평가 활용 (synthetic).
        ai: (index + roomIndex) % 3 !== 0,
      });
      // Activity varies on purpose; one student per class has not saved anything yet.
      const count = index === sizes[roomIndex] - 1 ? 0 : ((index * 7 + roomIndex * 5) % 17) + 2;
      records[uid] = Array.from({ length: count }, (_, step) => {
        const offset = Math.min(span - 1, (step * 5 + index * 2 + roomIndex) % span);
        const date = kstDateKey(Date.parse(range.to + 'T03:00:00Z') - offset * day);
        const kind = (step + index) % 5;
        return {
          id: uid + '-r' + step,
          date,
          title: kind === 4 ? '' : '체험용 가상 기록 ' + (step + 1),
          body:
            kind === 4
              ? ''
              : SENTENCES[(step + index + roomIndex) % SENTENCES.length] +
                (kind % 2 ? ' ' + SENTENCES[(step * 3 + index) % SENTENCES.length] : ''),
          color: kind === 3 ? '' : ['#a8bfcf', '#eacf88', '#d9b2ae', '#a9b996'][(step + index) % 4],
          colorName: kind === 3 ? '' : '고른 색 ' + (step + 1),
          emotions: kind === 2 ? ['뿌듯함'] : [words[(step + index + roomIndex) % words.length]],
          ...(step % 4 === 0 && index % 2 === 0
            ? {
                mindSummary: {
                  v: 1,
                  origin: 'confirmed',
                  mainEmotions: [words[(index + 1) % words.length]],
                  otherEmotions: [],
                  situation: '가상 상황: 모둠 활동을 마쳤어요.',
                  wish: '다음에도 친구들과 잘 해내고 싶어요.',
                  summary: '가상 요약: 함께해서 힘이 났어요.',
                },
              }
            : {}),
          comments:
            step === 0 && index % 3 === 0
              ? [
                  {
                    id: uid + '-c0',
                    text: '가상 담임 코멘트: 생각을 자세히 적어 줘서 잘 읽었어요.',
                    sticker: STICKERS[index % STICKERS.length],
                    at: now - (offset + 1) * day,
                    mine: false,
                  },
                ]
              : [],
        };
      }).sort((a, b) => b.date.localeCompare(a.date));
      reflections[uid] =
        index % 2 === 1
          ? [
              {
                id: 'month_' + range.to.slice(0, 7),
                period: 'month',
                periodKey: range.to.slice(0, 7),
                text: '가상 돌아보기: 이번 달에는 친구를 돕는 일이 많았고 꾸준히 기록했다.',
              },
            ]
          : [];
    }
  });
  return { classes, students, records, reflections, picks: new Map() };
}

export function createExcellenceDemo({ onChange = () => {}, now = Date.now, period }) {
  let data = seed(now());
  const room = id => data.classes.find(item => item.id === id);
  const activePeriod = () => period();
  // Like the server: the class list, then one class per request.
  function overview() {
    const semester = semesterOf(now());
    return {
      period: activePeriod(),
      semester,
      range: semesterRange(semester),
      seesAll: true,
      ai: 'mock',
      classes: data.classes.map(({ id, name, grade, section }) => ({ id, name, grade, section })),
    };
  }
  function overviewClass(body) {
    if (!room(body.classId)) return reply({ code: 'CLASS_NOT_FOUND' }, 404);
    const range = semesterRange(semesterOf(now()));
    return {
      classId: body.classId,
      rows: data.students
        .filter(row => row.classId === body.classId)
        .map(row => ({
          uid: row.uid,
          name: row.name,
          label: row.label,
          named: true,
          ai: row.ai,
          stats: studentStats(
            data.records[row.uid]
              .filter(record => record.date >= range.from && record.date <= range.to)
              .map(record => ({ date: record.date, features: recordFeatures(record) })),
            data.reflections[row.uid].length,
          ),
        })),
    };
  }
  // One request: a few students of one class, read by the deterministic mock recommender.
  function recommend(body) {
    const { criteria, error } = normalizeCriteria(body.criteria);
    if (error) return reply({ code: error }, 400);
    if (!room(body.classId)) return reply({ code: 'CLASS_NOT_FOUND' }, 404);
    if (!Array.isArray(body.uids) || body.uids.length > aiBatchSize(criteria.length))
      return reply({ code: 'INVALID_REQUEST' }, 400);
    const range = semesterRange(semesterOf(now()));
    const names = data.students.map(row => row.name);
    const scope = body.uids
      .map(uid => data.students.find(row => row.uid === uid && row.classId === body.classId))
      .filter(row => row?.ai);
    const readable = scope
      .map(row => ({
        uid: row.uid,
        texts: studentTexts(
          {
            records: data.records[row.uid]
              .filter(record => record.date >= range.from && record.date <= range.to)
              .slice(0, AI_LIMITS.recordsPerStudent),
            reflections: data.reflections[row.uid],
          },
          names,
        ),
      }))
      .filter(row => row.texts.length);
    const { items, map } = pseudonymize(readable, bound => Math.floor(Math.random() * bound));
    const valid = validateAiResult(mockRecommend({ criteria, items }), { items, criteria, names });
    const fits = items
      .filter(item => valid?.get(item.id))
      .map(item => ({ uid: map.get(item.id), fits: valid.get(item.id) }));
    return {
      fits,
      skipped: body.uids.length - scope.length,
      noText: scope.length - readable.length,
      failed: items.length - fits.length,
      provider: 'mock',
      usage: null,
    };
  }
  function selections() {
    const semester = semesterOf(now());
    const items = [...data.picks.values()].map(item => {
      const student = data.students.find(row => row.uid === item.uid);
      return {
        ...item,
        className: room(item.classId)?.name || '운영이 끝난 학급',
        name: student?.name || '',
        selectedByName: '가상 선생님 (나)',
      };
    });
    items.sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === 'class' ? -1 : 1) ||
        a.className.localeCompare(b.className, 'ko') ||
        a.name.localeCompare(b.name, 'ko'),
    );
    return { period: activePeriod(), semester, items };
  }
  function select(body) {
    if (!room(body.classId)) return reply({ code: 'CLASS_NOT_FOUND' }, 404);
    if (
      body.kind === 'student' &&
      !data.students.some(row => row.uid === body.uid && row.classId === body.classId)
    )
      return reply({ code: 'STUDENT_NOT_FOUND' }, 404);
    const note = normalizeNote(body.note);
    if (note === null) return reply({ code: 'INVALID_REQUEST' }, 400);
    const id = selectionId(body.kind, body.classId, body.uid);
    if (!body.selected) data.picks.delete(id);
    else {
      const others = [...data.picks.values()].filter(item => item.id !== id);
      const full =
        body.kind === 'class'
          ? others.filter(item => item.kind === 'class').length >= SELECTION_LIMITS.classes
          : others.filter(item => item.kind === 'student' && item.classId === body.classId)
              .length >= SELECTION_LIMITS.studentsPerClass;
      if (full) return reply({ code: 'SELECTION_LIMIT' }, 409);
      const current = data.picks.get(id);
      data.picks.set(id, {
        id,
        kind: body.kind,
        classId: body.classId,
        uid: body.kind === 'student' ? body.uid : '',
        note,
        selectedAt: current?.selectedAt || now(),
      });
    }
    return selections();
  }
  function student(body) {
    const row = data.students.find(item => item.uid === body.uid && item.classId === body.classId);
    if (!row) return reply({ code: 'STUDENT_NOT_FOUND' }, 404);
    const { from, to } = monthRange(body.month);
    return {
      period: activePeriod(),
      student: { uid: row.uid, name: row.name, label: row.label },
      month: body.month,
      records: data.records[row.uid].filter(record => record.date >= from && record.date <= to),
      reflections: data.reflections[row.uid].filter(item => item.periodKey === body.month),
    };
  }
  async function server(url, options) {
    const body = JSON.parse(options.body);
    if (!activePeriod()) return reply({ code: 'PERIOD_CLOSED' }, 403);
    if (String(url).endsWith('staff-access')) {
      const result = body.action === 'temp-admin-student' ? student(body) : null;
      return result instanceof Response
        ? result
        : reply(result || { code: 'INVALID_REQUEST' }, result ? 200 : 400);
    }
    const result =
      body.action === 'overview'
        ? overview()
        : body.action === 'overview-class'
          ? overviewClass(body)
          : body.action === 'recommend'
            ? recommend(body)
            : body.action === 'selections'
              ? selections()
              : body.action === 'select'
                ? select(body)
                : reply({ code: 'INVALID_REQUEST' }, 400);
    return result instanceof Response ? result : reply(result);
  }
  const controller = createExcellenceController({
    getToken: async () => 'demo',
    send: server,
    now,
    onChange: hint => {
      onChange();
      focusExcellenceResult(hint);
    },
  });
  return {
    page: EXCELLENCE_PAGE,
    nav: excellenceNav,
    // duty: the staff-access controller state of the demo teacher.
    render(duty) {
      if (duty?.duties?.tempAdmin?.active) controller.ensure();
      return renderExcellence(controller.state, { duty });
    },
    click(target) {
      const button = target.closest('[data-excellence-action]');
      if (!button) return false;
      controller.click(button);
      return true;
    },
    input: event => controller.input(event),
    change: event => controller.change(event.target),
    reset() {
      data = seed(now());
      controller.reset();
    },
  };
}
