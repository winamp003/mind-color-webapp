// Stage 7: 마음 달력 (student history), "마음 돌아보기" and their DEV demo samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HISTORY_HASH,
  REFLECTION_AUDIENCE,
  REFLECTION_VISIBILITY,
  addDays,
  addMonths,
  weekStart,
  monthCells,
  weekDays,
  shiftAnchor,
  periodRange,
  normalizeHistory,
  dayAfterMove,
  savedOwnRecords,
  dayColors,
  colorCounts,
  emotionCounts,
  comparePeriods,
  reflectionId,
  parseReflectionId,
  reflectionError,
  rangeTitle,
  rangeName,
} from '../src/student-history.js';
import { createReflectionStore } from '../src/reflection-store.js';
import { createStudentHistoryController } from '../src/student-history-controller.js';
import { renderStudentHistory } from '../src/views/student-history.js';
import { renderStudent } from '../src/views/student.js';
import { renderStudentHome } from '../src/views/student-home.js';
import { resolveRoute, activeNavPage } from '../src/app/routes.js';
import { demoHistorySamples } from '../src/demo-history-samples.js';
import { validateDraft, compareRecordsNewestFirst } from '../src/domain.js';
import { mindSummaryError } from '../src/mind-summary.js';

const today = '2026-12-19'; // a Saturday
const me = 'history-synthetic-student';
const record = patch => ({
  id: 'r-' + Math.random().toString(36).slice(2),
  studentId: me,
  date: today,
  title: '',
  body: '',
  color: '',
  colorName: '',
  emotions: [],
  photo: '',
  shared: false,
  submitted: false,
  feedback: '',
  ...patch,
});
const textOf = html => html.replace(/<[^>]+>/g, ' ');

test('calendar arithmetic stays on Seoul calendar days, Monday first', () => {
  assert.equal(weekStart(today), '2026-12-14');
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(shiftAnchor('month', '2026-03-31', -1), '2026-02-28');
  assert.equal(shiftAnchor('week', today, -1), '2026-12-12');
  assert.equal(shiftAnchor('day', '2026-03-01', -1), '2026-02-28');
  const cells = monthCells('2026-12');
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.indexOf('2026-12-01'), 1); // 2026-12-01 is a Tuesday
  assert.equal(cells.filter(Boolean).length, 31);
  assert.deepEqual(weekDays(today), [
    '2026-12-14',
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
    '2026-12-20',
  ]);
  assert.deepEqual(periodRange('month', today), {
    period: 'month',
    start: '2026-12-01',
    end: '2026-12-31',
    key: '2026-12',
  });
});

test('the view state never shows a day after today and keeps the selected day inside the range', () => {
  assert.deepEqual(normalizeHistory({ period: 'month', anchor: '2027-02-01' }, today), {
    period: 'month',
    anchor: today,
    day: '',
  });
  assert.deepEqual(normalizeHistory({ period: 'week', anchor: today, day: '2026-12-01' }, today), {
    period: 'week',
    anchor: today,
    day: '',
  });
  assert.equal(normalizeHistory({ period: 'unknown' }, today).period, 'month');
  assert.equal(
    normalizeHistory({ period: 'day', anchor: today, day: '2026-12-03' }, today).anchor,
    '2026-12-03',
  );
  assert.equal(dayAfterMove('month', '2026-11-19', today), '');
  assert.equal(dayAfterMove('month', today, today), today);
});

test('only the student own saved records count: no other student, tab-only photo or bad date', () => {
  const mine = record({ id: 'mine', color: '#A8BFCF' });
  const kept = savedOwnRecords(
    [
      mine,
      record({ id: 'other', studentId: 'another-student', color: '#123456' }),
      record({ id: 'tab-photo', temporary: true, photo: 'data:image/png;base64,x' }),
      record({ id: 'pending', persisted: false, color: '#654321' }),
      record({ id: 'bad', date: '2026-13-40' }),
      record({ id: '' }),
      null,
    ],
    me,
  );
  assert.deepEqual(
    kept.map(item => item.id),
    ['mine'],
  );
  assert.deepEqual(savedOwnRecords([mine], ''), []);
});

test('colours and emotions are only the student choices, counted descriptively', () => {
  const records = [
    record({
      id: 'a',
      color: '#a8bfcf',
      colorName: '안개 파랑',
      emotions: ['기뻐요', '편안해요'],
      updatedAt: 1,
    }),
    record({ id: 'b', color: '#A8BFCF', colorName: '내 하늘', emotions: ['기뻐요'], updatedAt: 2 }),
    record({
      id: 'c',
      color: 'red;position:fixed',
      emotions: [' ', '기뻐요', '기뻐요'],
      updatedAt: 3,
    }),
    record({ id: 'd', color: '#B5C5A2', colorName: '', emotions: [], updatedAt: 4 }),
  ];
  assert.deepEqual(colorCounts(records), [
    { color: '#A8BFCF', colorName: '내 하늘', count: 2 },
    { color: '#B5C5A2', colorName: '', count: 1 },
  ]);
  assert.deepEqual(emotionCounts(records), [
    { label: '기뻐요', count: 3 },
    { label: '편안해요', count: 1 },
  ]);
  assert.deepEqual(
    dayColors(records).map(item => item.color),
    ['#A8BFCF', '#B5C5A2'],
  );
});

test('comparison puts the previous period beside the current one without judging change', () => {
  const records = [
    record({ date: '2026-12-02', emotions: ['기뻐요'], color: '#A8BFCF' }),
    record({ date: '2026-11-20', emotions: ['기뻐요', '복잡해요'] }),
    record({ date: '2026-10-20', emotions: ['속상해요'] }),
  ];
  const comparison = comparePeriods(records, 'month', today);
  assert.equal(comparison.current.records.length, 1);
  assert.equal(comparison.previous.records.length, 1);
  assert.deepEqual(comparison.together, ['기뻐요']);
  assert.equal(comparison.previous.range.key, '2026-11');
});

test('a reflection belongs to one week (its Monday) or one month', () => {
  assert.equal(reflectionId('week', today), 'week_2026-12-14');
  assert.equal(reflectionId('month', today), 'month_2026-12');
  assert.equal(reflectionId('day', today), '');
  assert.deepEqual(parseReflectionId('week_2026-12-14'), { period: 'week', key: '2026-12-14' });
  assert.deepEqual(parseReflectionId('month_2026-12'), { period: 'month', key: '2026-12' });
  for (const bad of [
    'week_2026-12-15',
    'month_2026-13',
    'day_2026-12-14',
    'month_2026-12/x',
    '',
    null,
  ])
    assert.equal(parseReflectionId(bad), null);
  assert.equal(reflectionError('  '), '돌아보기를 한 글자 이상 적어 주세요.');
  assert.equal(reflectionError('x'.repeat(1001)), '돌아보기는 1,000자 이내로 적어 주세요.');
  assert.equal(reflectionError(' 한 줄 '), '');
});

test('range names are neutral words for the shown period', () => {
  assert.equal(rangeTitle(periodRange('month', today)), '2026년 12월');
  assert.equal(rangeTitle(periodRange('week', today)), '12월 14일 ~ 12월 20일');
  assert.match(rangeTitle(periodRange('day', today)), /2026년 12월 19일 토요일/);
  assert.equal(rangeName(periodRange('month', today), today), '이번 달');
  assert.equal(rangeName(periodRange('month', '2026-11-03'), today), '지난달');
  assert.equal(rangeName(periodRange('month', '2026-09-03'), today), '9월');
  assert.equal(rangeName(periodRange('month', '2025-09-03'), today), '2025년 9월');
  assert.equal(rangeName(periodRange('week', '2026-12-08'), today), '지난주');
  assert.equal(rangeName(periodRange('day', '2026-12-18'), today), '어제');
});

const state = (patch = {}) => {
  const view = normalizeHistory({ period: 'month', anchor: today, day: today, ...patch }, today);
  return {
    ...view,
    today,
    range: periodRange(view.period, view.anchor),
    reflection: null,
    ...patch,
  };
};

test('the calendar shows chosen colours, quiet empty days and no future buttons', () => {
  const html = renderStudentHistory({
    records: [
      record({ id: 'x1', date: '2026-12-03', color: '#A8BFCF', title: '산책' }),
      record({ id: 'x2', date: '2026-12-03', color: '#DCA786', emotions: ['뿌듯해요'] }),
      record({ id: 'x3', date: '2026-12-05', emotions: ['복잡해요'] }),
      record({
        id: 'other',
        studentId: 'someone-else',
        date: '2026-12-04',
        color: '#123456',
        title: 'OTHER_PRIVATE',
      }),
      record({ id: 'tmp', date: '2026-12-06', temporary: true, title: 'TAB_ONLY' }),
    ],
    studentId: me,
    history: state({ day: '2026-12-03' }),
  });
  assert.match(html, /id="history-day-2026-12-03"[^>]*aria-pressed="true"/);
  assert.match(html, /id="history-day-2026-12-19"[^>]*aria-current="date"/);
  assert.match(html, /background:#A8BFCF/);
  assert.match(html, /background:#DCA786/);
  assert.match(html, /history-dot is-plain/); // a record with no colour still shows a quiet mark
  assert.doesNotMatch(html, /id="history-day-2026-12-2[0-9]"|id="history-day-2026-12-3[01]"/);
  assert.match(html, /12월 25일[^<]*, 아직 오지 않은 날/);
  assert.doesNotMatch(html, /#123456|OTHER_PRIVATE|TAB_ONLY/);
  assert.equal((html.match(/class="record-card/g) || []).length, 0);
  assert.match(html, /href="#\/student\/record\/x1"/);
  assert.match(html, /id="history-next"[^>]*aria-disabled="true"/);
  assert.match(html, /aria-current="page"[^>]*>.*마음 달력/);
  for (const word of [
    /점수/,
    /위험/,
    /순위/,
    /\d+위/,
    /미참여/,
    /미완료/,
    /좋아졌|나빠졌|늘었|줄었/,
  ])
    assert.doesNotMatch(textOf(html), word);
});

test('every student-written value is escaped and invalid colours are never injected', () => {
  const unsafe = '<img src=x onerror=alert(1)>';
  const html = renderStudentHistory({
    records: [
      record({
        id: 'u"1',
        date: '2026-12-10',
        title: unsafe,
        body: unsafe,
        colorName: unsafe,
        color: '#A8BFCF',
        emotions: [unsafe],
        mindSummary: {
          v: 1,
          origin: 'manual',
          mainEmotions: [unsafe.slice(0, 20)],
          otherEmotions: [],
          situation: '',
          wish: '',
          summary: unsafe,
        },
      }),
      record({ id: 'bad-color', date: '2026-12-10', color: 'red;position:fixed' }),
    ],
    studentId: me,
    history: state({
      day: '2026-12-10',
      reflection: {
        id: 'month_2026-12',
        status: 'ready',
        saved: { text: unsafe, updatedAt: null },
        draft: '',
        editing: false,
        confirming: false,
        busy: false,
        error: '',
        canWrite: true,
      },
    }),
  });
  assert.doesNotMatch(html, /<img|position:fixed/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /href="#\/student\/record\/u&quot;1"/);
});

test('the day view lists that day and has no reflection; week and month carry a private reflection', () => {
  const day = renderStudentHistory({
    records: [record({ id: 'd1', date: '2026-12-18', body: '어제의 이야기' })],
    studentId: me,
    history: state({ period: 'day', anchor: '2026-12-18', day: '2026-12-18' }),
  });
  assert.match(day, /어제의 이야기/);
  assert.doesNotMatch(day, /history-reflection/);
  assert.match(day, /12월 17일과 어제 나란히 보기/);
  const todayView = renderStudentHistory({
    records: [],
    studentId: me,
    history: state({ period: 'day', anchor: today, day: today }),
  });
  assert.match(todayView, /어제와 오늘 나란히 보기/);
  assert.match(todayView, /오늘은 아직 남긴 기록이 없어요/);
  const empty = renderStudentHistory({
    records: [],
    studentId: me,
    history: state({
      reflection: {
        id: 'month_2026-12',
        status: 'ready',
        saved: null,
        draft: '쓰던 글',
        editing: true,
        confirming: false,
        busy: false,
        error: '',
        canWrite: true,
      },
    }),
  });
  assert.match(empty, /이번 달 마음 돌아보기/);
  assert.ok(empty.includes(`${REFLECTION_VISIBILITY} 공유나 제출에는 들어가지 않아요.`));
  assert.ok(empty.includes(`${REFLECTION_AUDIENCE}만 보게 저장</button>`));
  assert.match(empty, /<form id="history-reflection-form"[^>]*data-period-id="month_2026-12"/);
  assert.match(empty, /<textarea id="history-reflection-text"[^>]*>쓰던 글<\/textarea>/);
  assert.match(empty, /지난달과 이번 달 나란히 보기/);
  assert.match(empty, /비어 있는 날도 괜찮아요/);
  const blocked = renderStudentHistory({
    records: [],
    studentId: me,
    history: state({
      reflection: {
        id: 'month_2026-12',
        status: 'ready',
        saved: null,
        draft: '',
        editing: true,
        confirming: false,
        busy: false,
        error: '',
        canWrite: false,
      },
    }),
  });
  assert.match(blocked, /기본 기록 저장에 동의하면 쓸 수 있어요/);
  assert.match(blocked, /<textarea[^>]*disabled/);
});

test('confirmed mind summaries of the period are listed with a link to their record', () => {
  const html = renderStudentHistory({
    records: [
      record({
        id: 's1',
        date: '2026-12-08',
        mindSummary: {
          v: 1,
          origin: 'confirmed',
          mainEmotions: ['기뻐요'],
          otherEmotions: [],
          situation: '',
          wish: '',
          summary: '발표를 끝내서 홀가분했어요',
        },
      }),
      record({ id: 's2', date: '2026-11-08', mindSummary: { v: 1 } }),
    ],
    studentId: me,
    history: state({ day: '' }),
  });
  assert.match(html, /이번 달 내가 확인한 마음 정리/);
  assert.match(html, /발표를 끝내서 홀가분했어요/);
  assert.match(html, /history-summary[\s\S]*href="#\/student\/record\/s1"/);
  assert.match(html, /날짜를 골라 보세요/);
});

test('the records page keeps its list and gains only the view switch; home links to the calendar', () => {
  const records = [record({ id: 'keep', title: '목록 기록', color: '#A8BFCF' })];
  const html = renderStudent({
    page: 'records',
    records,
    draft: {},
    studentId: me,
    assignment: { id: '' },
  });
  assert.equal((html.match(/class="record-card"/g) || []).length, 1);
  assert.match(html, /href="#\/student\/history"/);
  assert.match(html, /id="record-search"/);
  assert.match(html, /id="record-filter"/);
  const missing = renderStudent({
    page: 'history',
    records,
    draft: {},
    studentId: me,
    assignment: { id: '' },
  });
  assert.doesNotMatch(missing, /history-calendar/);
  assert.match(
    renderStudentHome({ records: [], studentId: me, day: today }),
    /href="#\/student\/history"/,
  );
});

test('the history route opens for students only and lights up the records menu', () => {
  assert.equal(resolveRoute('#/student/history', 'student', { classes: false }).page, 'history');
  assert.equal(resolveRoute('#/teacher/history', 'teacher', { classes: false }).page, 'overview');
  assert.equal(activeNavPage('student', 'history'), 'records');
});

function memoryStore(options = {}) {
  const notes = new Map(options.notes || []);
  const calls = [];
  let gate = null;
  const store = createReflectionStore({
    read: async id => {
      calls.push(['read', id]);
      if (gate) await gate;
      if (options.failRead) throw Object.assign(Error('x'), { code: 'unavailable' });
      return notes.get(id) || null;
    },
    write: async (id, text) => {
      calls.push(['write', id, text]);
      if (options.failWrite) throw Object.assign(Error('x'), { code: options.failWrite });
      notes.set(id, { text, updatedAt: null });
      return notes.get(id);
    },
    erase: async id => {
      calls.push(['erase', id]);
      notes.delete(id);
    },
  });
  return {
    store,
    notes,
    calls,
    hold() {
      let release;
      gate = new Promise(resolve => (release = resolve));
      return () => {
        gate = null;
        release();
      };
    },
  };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const formFor = (id, value) => ({
  id: 'history-reflection-form',
  dataset: { periodId: id },
  elements: { text: { value } },
});

test('who can read a reflection is said by one constant in the line, the button and the notice', () => {
  // User decision D1 (docs/ROADMAP_7_10_20261219.md 결정 기록): the homeroom teacher may read it.
  assert.equal(REFLECTION_AUDIENCE, '나와 담임 선생님');
  assert.equal(REFLECTION_VISIBILITY, '나와 담임 선생님만 볼 수 있어요.');
  const saved = renderStudentHistory({
    records: [],
    studentId: me,
    history: state({
      reflection: {
        id: 'month_2026-12',
        status: 'ready',
        saved: { text: '저장한 돌아보기', updatedAt: null },
        draft: '',
        editing: false,
        confirming: false,
        busy: false,
        error: '',
        canWrite: true,
      },
    }),
  });
  assert.ok(saved.includes(REFLECTION_VISIBILITY));
  // No place keeps its own copy of the old "only me" wording.
  for (const file of ['src/views/student-history.js', 'src/student-history-controller.js']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /나만 볼|나만 보기|나와 담임 선생님/, file);
  }
  assert.doesNotMatch(saved, /나만 볼|나만 보기/);
});

test('the reflection store forgets everything on stop and rejects late or invalid use', async () => {
  const memory = memoryStore({ notes: [['month_2026-12', { text: '저장된 글', updatedAt: 5 }]] });
  const { store } = memory;
  assert.equal(store.peek('month_2026-12'), undefined);
  assert.deepEqual(await store.load('month_2026-12'), { text: '저장된 글', updatedAt: 5 });
  store.setDraft('month_2026-12', '쓰던 글');
  await assert.rejects(store.load('week_2026-12-15'), /INVALID_REFLECTION/);
  await assert.rejects(store.save('month_2026-12', '   '), /한 글자 이상/);
  const release = memory.hold();
  const late = store.load('month_2026-11');
  store.stop();
  release();
  await assert.rejects(late, /REFLECTIONS_STOPPED/);
  assert.equal(store.peek('month_2026-12'), undefined);
  assert.equal(store.draft('month_2026-12'), undefined);
  await assert.rejects(store.save('month_2026-12', '다시'), /REFLECTIONS_STOPPED/);
  assert.deepEqual(store.unsaved(), []);
});

test('only typed text that differs from the saved note counts as unsaved', async () => {
  const { store } = memoryStore({
    notes: [['month_2026-12', { text: '저장된 글', updatedAt: 5 }]],
  });
  await store.load('month_2026-12');
  await store.load('month_2026-11');
  store.setDraft('month_2026-12', ' 저장된 글 '); // 고치기 opened, nothing changed
  store.setDraft('month_2026-11', '   '); // an empty new note
  assert.deepEqual(store.unsaved(), []);
  store.setDraft('month_2026-12', '고쳐 쓴 글');
  store.setDraft('week_2026-12-14', '이번 주 글');
  assert.deepEqual(store.unsaved(), ['month_2026-12', 'week_2026-12-14']);
  store.discardDrafts();
  assert.deepEqual(store.unsaved(), []);
  assert.equal(store.peek('month_2026-12').text, '저장된 글');
});

test('the controller moves between periods and days and never past today', async () => {
  const memory = memoryStore();
  let renders = 0;
  const controller = createStudentHistoryController({
    getStore: () => memory.store,
    today: () => today,
    onChange: () => renders++,
    focus: () => {},
  });
  assert.equal(controller.state.period, 'month');
  assert.equal(controller.state.day, today);
  assert.equal(await controller.click('history-next'), true);
  assert.equal(controller.state.anchor, today); // the next month has not come yet
  await controller.click('history-prev');
  assert.equal(controller.state.range.key, '2026-11');
  assert.equal(controller.state.day, '');
  await controller.click('history-day', { dataset: { day: '2026-11-03' } });
  assert.equal(controller.state.day, '2026-11-03');
  await controller.click('history-day', { dataset: { day: '2027-01-01' } });
  assert.equal(controller.state.day, '');
  await controller.click('history-day', { dataset: { day: '2026-11-03' } });
  await controller.click('history-period', { dataset: { period: 'day' } });
  assert.equal(controller.state.anchor, '2026-11-03');
  assert.equal(controller.state.reflection, null);
  await controller.click('history-period', { dataset: { period: 'week' } });
  assert.equal(controller.state.range.start, '2026-11-02');
  await controller.click('history-today');
  assert.equal(controller.state.anchor, today);
  assert.equal(await controller.click('activity-home'), false);
  assert.ok(renders > 0);
});

test('a reflection is loaded once, saved after consent and validation, edited and removed', async () => {
  const memory = memoryStore();
  const notices = [];
  let consent = false;
  const controller = createStudentHistoryController({
    getStore: () => memory.store,
    today: () => today,
    canWrite: () => consent,
    notify: message => notices.push(message),
    focus: () => {},
  });
  controller.ensureLoaded();
  controller.ensureLoaded();
  assert.equal(controller.state.reflection.status, 'loading');
  await settle();
  assert.deepEqual(memory.calls, [['read', 'month_2026-12']]);
  assert.equal(controller.state.reflection.status, 'ready');
  assert.equal(controller.state.reflection.editing, true);
  const prevented = [];
  const submit = value =>
    controller.submit({
      target: formFor('month_2026-12', value),
      preventDefault: () => prevented.push(1),
    });
  // Another form is answered synchronously (not a promise), so the caller can still call
  // preventDefault before any await.
  assert.equal(controller.submit({ target: { id: 'journal-save-form' } }), false);
  await submit('동의 전 글');
  assert.match(controller.state.reflection.error, /기본 기록 저장에 동의/);
  assert.equal(controller.state.reflection.draft, '동의 전 글');
  consent = true;
  await submit('   ');
  assert.match(controller.state.reflection.error, /한 글자 이상/);
  await submit(' 이번 달 나의 돌아보기 ');
  assert.equal(memory.notes.get('month_2026-12').text, '이번 달 나의 돌아보기');
  assert.equal(controller.state.reflection.editing, false);
  assert.equal(controller.state.reflection.saved.text, '이번 달 나의 돌아보기');
  assert.equal(notices.at(-1), `마음 돌아보기를 저장했어요. ${REFLECTION_VISIBILITY}`);
  assert.equal(prevented.length, 3);
  await controller.click('history-reflection-edit');
  assert.equal(controller.state.reflection.editing, true);
  assert.equal(controller.state.reflection.draft, '이번 달 나의 돌아보기');
  await controller.click('history-reflection-cancel');
  assert.equal(controller.state.reflection.editing, false);
  await controller.click('history-reflection-delete-confirm'); // no confirmation asked yet
  assert.ok(memory.notes.has('month_2026-12'));
  await controller.click('history-reflection-delete');
  assert.equal(controller.state.reflection.confirming, true);
  await controller.click('history-reflection-delete-confirm');
  assert.equal(memory.notes.has('month_2026-12'), false);
  assert.equal(controller.state.reflection.saved, null);
  assert.equal(controller.state.reflection.editing, true);
});

test('typing keeps the draft without a redraw and marks Korean composition', () => {
  const memory = memoryStore();
  let renders = 0;
  const controller = createStudentHistoryController({
    getStore: () => memory.store,
    today: () => today,
    onChange: () => renders++,
  });
  const target = {
    id: 'history-reflection-text',
    value: '한',
    dataset: {},
    form: { dataset: { periodId: 'month_2026-12' } },
  };
  assert.equal(controller.input({ type: 'input', isComposing: true, target }), true);
  assert.equal(target.dataset.composing, 'true');
  controller.input({ type: 'compositionend', target });
  assert.equal(target.dataset.composing, undefined);
  assert.equal(memory.store.draft('month_2026-12'), '한');
  assert.equal(renders, 0);
  assert.equal(controller.input({ type: 'input', target: { id: 'journal-body' } }), false);
  // A draft for another period than the shown one is ignored.
  controller.input({
    type: 'input',
    target: { ...target, form: { dataset: { periodId: 'month_2026-01' } } },
  });
  assert.equal(memory.store.draft('month_2026-01'), undefined);
});

test('a new session starts afresh and a late answer of the previous one is dropped', async () => {
  const first = memoryStore({
    notes: [['month_2026-12', { text: 'FIRST_ACCOUNT_NOTE', updatedAt: 1 }]],
  });
  const second = memoryStore();
  let current = first.store;
  const controller = createStudentHistoryController({
    getStore: () => current,
    today: () => today,
    focus: () => {},
  });
  await controller.click('history-prev');
  const release = first.hold();
  controller.ensureLoaded();
  first.store.stop();
  current = second.store;
  release();
  await settle();
  assert.equal(controller.state.range.key, '2026-12'); // back to this month
  controller.ensureLoaded();
  await settle();
  assert.equal(controller.state.reflection.saved, null);
  assert.doesNotMatch(JSON.stringify(controller.state), /FIRST_ACCOUNT_NOTE/);
  current = null;
  assert.equal(controller.state.reflection.status, 'unavailable');
  const inactive = createStudentHistoryController({
    getStore: () => second.store,
    isActive: () => false,
  });
  assert.equal(await inactive.click('history-prev'), true);
  assert.equal(inactive.state.anchor, inactive.state.today);
});

test('a failed load offers a retry and a failed save keeps the draft with a safe message', async () => {
  const failing = memoryStore({ failRead: true });
  const controller = createStudentHistoryController({
    getStore: () => failing.store,
    today: () => today,
    focus: () => {},
  });
  controller.ensureLoaded();
  await settle();
  assert.equal(controller.state.reflection.status, 'error');
  controller.ensureLoaded();
  await settle();
  assert.equal(failing.calls.length, 1); // no automatic retry
  const denied = memoryStore({ failWrite: 'permission-denied' });
  const saver = createStudentHistoryController({
    getStore: () => denied.store,
    today: () => today,
    focus: () => {},
  });
  saver.ensureLoaded();
  await settle();
  await saver.submit({ target: formFor('month_2026-12', '남기고 싶은 글'), preventDefault() {} });
  assert.match(saver.state.reflection.error, /기본 기록 저장을 확인해 주세요/);
  assert.equal(saver.state.reflection.draft, '남기고 싶은 글');
  assert.doesNotMatch(saver.state.reflection.error, /permission|denied|Error/);
});

test('demo samples are synthetic, valid, in the past and never dated today', () => {
  const { records, reflections } = demoHistorySamples('demo-student', today);
  assert.ok(records.length >= 10);
  for (const item of records) {
    assert.ok(item.date < today);
    assert.equal(validateDraft(item), '');
    if (item.mindSummary) assert.equal(mindSummaryError(item.mindSummary), '');
    assert.equal(item.shared || item.submitted, false);
  }
  const sameDay = records
    .filter(item => item.date === addDays(today, -9))
    .sort(compareRecordsNewestFirst);
  assert.equal(sameDay[0].title, '저녁');
  assert.ok(reflections.every(([id]) => parseReflectionId(id)));
});

const typeNote = (controller, id, value) =>
  controller.input({
    type: 'input',
    target: {
      id: 'history-reflection-text',
      value,
      dataset: {},
      form: { dataset: { periodId: id } },
    },
  });
const linkTo = (href, record) => ({
  getAttribute: name => (name === 'href' ? href : null),
  dataset: record ? { historyRecord: record } : {},
});

test('leaving the calendar with an unsaved note asks to stay or to leave without saving', async () => {
  const memory = memoryStore({ notes: [['month_2026-12', { text: '저장한 글', updatedAt: 1 }]] });
  const focused = [],
    went = [];
  let renders = 0,
    active = true;
  const controller = createStudentHistoryController({
    getStore: () => memory.store,
    isActive: () => active,
    today: () => today,
    onChange: () => renders++,
    focus: selector => focused.push(selector),
    navigate: target => went.push(target),
  });
  controller.ensureLoaded();
  await settle();
  // Nothing typed, or 고치기 opened without a change: links work as before.
  assert.equal(controller.followLink(linkTo('#/student/home')), false);
  await controller.click('history-reflection-edit');
  assert.equal(controller.hasUnsaved(), false);
  assert.equal(controller.followLink('#/student/home'), false);
  typeNote(controller, 'month_2026-12', '고쳐 쓰는 중');
  assert.equal(controller.hasUnsaved(), true);
  // Moving inside the calendar keeps the draft and asks nothing.
  assert.equal(controller.followLink(linkTo(HISTORY_HASH)), false);
  await controller.click('history-period', { dataset: { period: 'day' } });
  assert.equal(controller.state.leaving, false);
  // A menu link is held and the same leave question as the activity editor is drawn.
  const before = renders;
  assert.equal(controller.followLink(linkTo('#/student/home')), true);
  assert.ok(renders > before);
  assert.equal(controller.state.leaving, true);
  assert.deepEqual(went, []);
  const html = renderStudentHistory({ records: [], studentId: me, history: controller.state });
  assert.match(
    html,
    /<dialog id="history-leave-dialog" aria-labelledby="history-leave-title">[\s\S]*<div class="dialog-actions"><button type="button" class="button primary" data-action="history-leave-stay">계속 쓰기<\/button><button type="button" class="button secondary" data-action="history-leave-discard">저장하지 않고 나가기<\/button><\/div><\/dialog>$/,
  );
  // 계속 쓰기 brings back the month whose note is not saved, with the cursor in it.
  await controller.click('history-leave-stay');
  assert.equal(controller.state.leaving, false);
  assert.equal(controller.state.period, 'month');
  assert.equal(controller.state.reflection.draft, '고쳐 쓰는 중');
  assert.equal(focused.at(-1), '#history-reflection-text');
  assert.doesNotMatch(
    renderStudentHistory({ records: [], studentId: me, history: controller.state }),
    /history-leave-dialog/,
  );
  // Escape on the question is the same as 계속 쓰기.
  assert.equal(controller.holdHash('#/student/records'), HISTORY_HASH);
  assert.equal(controller.state.leaving, true);
  const escape = { target: { id: 'history-leave-dialog' }, prevented: 0 };
  escape.preventDefault = () => escape.prevented++;
  assert.equal(controller.dismiss(escape), true);
  assert.equal(escape.prevented, 1);
  assert.equal(controller.state.leaving, false);
  assert.equal(controller.dismiss({ target: { id: 'activity-leave-dialog' } }), false);
  assert.equal(controller.holdHash(HISTORY_HASH), '');
  // 저장하지 않고 나가기 forgets every unsaved draft and goes where the student chose.
  typeNote(controller, 'month_2026-12', '고쳐 쓰는 중');
  assert.equal(controller.followLink('#/student/settings'), true);
  await controller.click('history-leave-discard');
  assert.deepEqual(went, ['#/student/settings']);
  assert.equal(controller.hasUnsaved(), false);
  assert.equal(controller.state.leaving, false);
  assert.equal(memory.store.peek('month_2026-12').text, '저장한 글');
  assert.deepEqual(
    memory.calls.filter(([kind]) => kind !== 'read'),
    [],
  );
  assert.equal(controller.followLink('#/student/settings'), false);
  // Another role or a signed-out tab is never held.
  typeNote(controller, 'month_2026-12', '다시 쓰는 중');
  active = false;
  assert.equal(controller.followLink('#/student/home'), false);
  assert.equal(controller.holdHash('#/student/home'), '');
  assert.equal(controller.hasUnsaved(), false);
});

test('a record opened from the calendar goes back to the calendar at the same period and day', async () => {
  const memory = memoryStore();
  let current = memory.store;
  const went = [];
  const controller = createStudentHistoryController({
    getStore: () => current,
    today: () => today,
    focus: () => {},
    navigate: target => went.push(target),
  });
  await controller.click('history-period', { dataset: { period: 'week' } });
  await controller.click('history-prev');
  await controller.click('history-day', { dataset: { day: '2026-12-09' } });
  const links = renderStudentHistory({
    records: [record({ id: 'r"1', date: '2026-12-09', body: '그날 기록' })],
    studentId: me,
    history: controller.state,
  });
  assert.match(
    links,
    /class="history-record" href="#\/student\/record\/r&quot;1" data-history-record="r&quot;1"/,
  );
  assert.equal(controller.followLink(linkTo('#/student/record/r1', 'r1')), false);
  controller.visit('record', 'r1');
  assert.equal(controller.cameFromCalendar('r1'), true);
  assert.equal(controller.cameFromCalendar('r2'), false);
  const detail = fromHistory =>
    renderStudent({
      page: 'record',
      records: [record({ id: 'r1', title: '달력에서 연 기록' })],
      draft: {},
      recordId: 'r1',
      studentId: me,
      assignment: { id: '' },
      fromHistory,
    });
  assert.match(
    detail(true),
    /<a class="text-link back-link" href="#\/student\/history">[\s\S]*?마음 달력<\/a>/,
  );
  assert.match(
    detail(false),
    /<a class="text-link back-link" href="#\/student\/records">[\s\S]*?나의 기록<\/a>/,
  );
  // The record's own 공유·제출 관리 and the calendar keep the way back; the calendar view is unchanged.
  controller.visit('sharing', 'r1');
  controller.visit('history');
  assert.equal(controller.cameFromCalendar('r1'), true);
  assert.equal(controller.state.period, 'week');
  assert.equal(controller.state.range.start, '2026-12-07');
  assert.equal(controller.state.day, '2026-12-09');
  // Any other page forgets it: a record opened from the list goes back to the list.
  controller.visit('records');
  assert.equal(controller.cameFromCalendar('r1'), false);
  controller.followLink(linkTo('#/student/record/r1', 'r1'));
  controller.visit('record', 'r2');
  assert.equal(controller.cameFromCalendar('r1'), false);
  // A record link held by the leave question still remembers the calendar after leaving.
  controller.input({
    type: 'input',
    target: {
      id: 'history-reflection-text',
      value: '이번 주 글',
      dataset: {},
      form: { dataset: { periodId: 'week_2026-12-07' } },
    },
  });
  assert.equal(controller.followLink(linkTo('#/student/record/r3', 'r3')), true);
  await controller.click('history-leave-discard');
  assert.deepEqual(went, ['#/student/record/r3']);
  controller.visit('record', 'r3');
  assert.equal(controller.cameFromCalendar('r3'), true);
  // A new session never inherits the way back.
  current = memoryStore().store;
  assert.equal(controller.cameFromCalendar('r3'), false);
});

// The app submit listener must not await anything before a form's preventDefault: a form sent
// by requestSubmit() from a script (the chat Enter key, tests) navigates away otherwise. In the
// 2026-12-22 integration run an awaited history check broke the login, chat and approval forms.
test('the app submit listener checks other controllers synchronously before awaiting', () => {
  const source = readFileSync(new URL('../src/app/events.js', import.meta.url), 'utf8');
  const start = source.indexOf("app.addEventListener('submit'");
  assert.ok(start > 0);
  const listener = source.slice(start, source.indexOf("form.id === 'login-form'", start));
  assert.doesNotMatch(listener, /if \(await [\w.]+\(event\)\)/);
  assert.match(listener, /const historySubmit = studentHistory\.submit\(event\);/);
  // And the native submission is stopped first of all, before any check or await.
  const code = listener.replace(/^\s*\/\/.*$/gm, '');
  const firstAwait = code.indexOf('await ');
  const guard = code.indexOf("if (form.method !== 'dialog') event.preventDefault();");
  assert.ok(guard > 0 && (firstAwait < 0 || guard < firstAwait));
});
