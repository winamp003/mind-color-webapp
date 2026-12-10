import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStudentHome } from '../src/views/student-home.js';
import { compareRecordsNewestFirst } from '../src/domain.js';

const day = '2026-12-05',
  studentId = 'synthetic-student';
const record = patch => ({
  id: 'record-1',
  studentId,
  date: day,
  title: '',
  body: '',
  color: '',
  colorName: '',
  emotions: [],
  photo: '',
  ...patch,
});
const render = records => renderStudentHome({ records, studentId, day });
// Visible text without tags: the heading wraps one word in a decorative underline.
const textOf = html => html.replace(/<[^>]+>/g, '');
function weekDay(html, label) {
  const value = html.match(
    new RegExp(
      `<li class="week-color[^"]*"><span class="week-color-dot"[^>]*><\\/span><span class="week-color-day">[^<]*<\\/span><span class="sr-only">${label}요일 [^<]*<\\/span><\\/li>`,
    ),
  );
  assert.ok(value, `missing ${label} day`);
  return value[0];
}
function card(html, activity) {
  const value = html.match(
    new RegExp(`<a\\b[^>]*data-activity="${activity}"[^>]*>[\\s\\S]*?<\\/a>`),
  );
  assert.ok(value, `missing ${activity} card`);
  return value[0];
}

test('empty home offers all five independent activities without a completion demand', () => {
  const html = render([]);
  assert.match(textOf(html), /오늘은 어떤 방식으로 마음을 표현하고 싶나요\?/);
  assert.match(html, /하고 싶은 활동만 선택해도 괜찮아요\./);
  assert.equal((html.match(/data-activity=/g) || []).length, 5);
  for (const activity of ['color', 'emotion', 'photo', 'write', 'chat'])
    assert.match(card(html, activity), new RegExp(`href="#/student/${activity}"`));
  assert.doesNotMatch(html, /is-complete|기록 완료|완료율|미완료|data-action="start"/);
});

test('other students and missing current identity cannot set activity completion', () => {
  const records = [
    record({
      studentId: 'another-synthetic-student',
      color: '#123456',
      colorName: 'DO_NOT_SHOW_OTHER_STUDENT',
      body: 'OTHER_PRIVATE_TEXT',
    }),
  ];
  const html = render(records);
  assert.doesNotMatch(html, /is-complete|DO_NOT_SHOW|OTHER_PRIVATE_TEXT/);
  assert.doesNotMatch(
    renderStudentHome({ records: [record({ studentId: undefined, color: '#123456' })], day }),
    /is-complete/,
  );
});

test('past and future records do not mark today complete', () => {
  const html = render([
    record({ date: '2026-12-04', color: '#123456', colorName: 'YESTERDAY' }),
    record({ date: '2026-12-06', body: 'TOMORROW' }),
  ]);
  assert.doesNotMatch(html, /is-complete|YESTERDAY|TOMORROW/);
});

test('a saved color alone completes only color and links to its existing record', () => {
  const html = render([record({ color: '#123aBC', colorName: '내가 고른 색' })]);
  assert.match(card(html, 'color'), /is-complete/);
  assert.match(card(html, 'color'), /href="#\/student\/color\/record-1"/);
  assert.match(card(html, 'color'), /background:#123aBC/);
  assert.match(card(html, 'color'), /내가 고른 색 · 기록 완료/);
  for (const activity of ['emotion', 'photo', 'write', 'chat'])
    assert.doesNotMatch(card(html, activity), /is-complete/);
});

test('a saved emotion alone completes only emotion', () => {
  const html = render([record({ emotions: ['편안해요'] })]);
  assert.match(card(html, 'emotion'), /is-complete/);
  assert.match(card(html, 'emotion'), /편안해요 · 기록 완료/);
  for (const activity of ['color', 'photo', 'write', 'chat'])
    assert.doesNotMatch(card(html, activity), /is-complete/);
});

test('saved writing completes writing without publishing the private text on home', () => {
  const html = render([record({ body: 'SYNTHETIC_PRIVATE_STORY' })]);
  assert.match(card(html, 'write'), /is-complete/);
  assert.doesNotMatch(html, /SYNTHETIC_PRIVATE_STORY/);
  for (const activity of ['color', 'emotion', 'photo', 'chat'])
    assert.doesNotMatch(card(html, activity), /is-complete/);
});

test('draft values and unconfirmed saves never claim completion', () => {
  const draft = record({ color: '#123456', body: 'UNSAVED_DRAFT' });
  const html = renderStudentHome({ records: [], studentId, day, draft });
  assert.doesNotMatch(html, /is-complete|UNSAVED_DRAFT/);
  assert.doesNotMatch(render([record({ color: '#123456', persisted: false })]), /is-complete/);
  assert.doesNotMatch(render([record({ color: '#123456', temporary: true })]), /is-complete/);
});

test('a stored tab photo is temporary and its bytes and filename are absent from home', () => {
  const html = render([
    record({
      photo: 'SYNTHETIC_IMAGE_BYTES',
      photoName: 'SYNTHETIC_PRIVATE_FILENAME',
      temporary: true,
    }),
  ]);
  const photo = card(html, 'photo');
  assert.match(photo, /is-temporary/);
  assert.match(photo, /이 탭에 임시 보관/);
  assert.match(photo, /is-complete/);
  assert.match(photo, /activity-check/);
  assert.doesNotMatch(photo, /기록 완료/);
  assert.doesNotMatch(html, /SYNTHETIC_IMAGE_BYTES|SYNTHETIC_PRIVATE_FILENAME|<img/);
});

test('invalid field metadata and a record without a saved identifier remain incomplete', () => {
  const html = render([
    record({
      color: 'red;position:fixed',
      colorName: 'NOT_A_COLOR',
      emotions: ['   ', null],
      title: '  ',
      body: ' ',
    }),
    record({ id: '', color: '#123456' }),
  ]);
  assert.doesNotMatch(html, /is-complete|NOT_A_COLOR|position:fixed/);
});

test('student expression text is escaped and record identifiers cannot inject an attribute', () => {
  const html = render([
    record({
      id: 'record/"<unsafe>',
      color: '#123456',
      colorName: '<img src=x onerror="bad">',
      emotions: ['<script>bad()</script>'],
    }),
  ]);
  assert.match(html, /&lt;img src=x onerror=&quot;bad&quot;&gt;/);
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.match(html, /#\/student\/color\/record%2F%22%3Cunsafe%3E/);
  assert.doesNotMatch(html, /<img|<script|href="[^\"]*<unsafe/);
});

test('AI remains optional and never receives a saved-record completion badge', () => {
  const html = render([
    record({
      color: '#123456',
      body: 'SYNTHETIC_STORY',
      aiConversation: 'NOT_A_COMPLETION_SIGNAL',
      ended: true,
    }),
  ]);
  const chat = card(html, 'chat');
  assert.match(chat, /activity-card--chat/);
  assert.match(chat, /href="#\/student\/chat"/);
  assert.doesNotMatch(chat, /is-complete|activity-check|기록 완료/);
  assert.doesNotMatch(html, /NOT_A_COMPLETION_SIGNAL/);
});

test('an explicitly finished real conversation can show a tab-only completion indicator', () => {
  const html = renderStudentHome({ records: [], studentId, day, chatCompleted: true });
  const chat = card(html, 'chat');
  assert.match(chat, /is-complete/);
  assert.match(chat, /is-temporary/);
  assert.match(chat, /대화 마침 · 이 탭에서만/);
  assert.match(chat, /activity-check/);
  assert.doesNotMatch(chat, /기록 완료/);
});

test('completion disappears when a saved field or record is removed without mutating inputs', () => {
  const records = [record({ color: '#123456', colorName: '내 색' })],
    before = JSON.stringify(records);
  assert.match(card(render(records), 'color'), /is-complete/);
  assert.equal(JSON.stringify(records), before);
  assert.doesNotMatch(card(render([record({ color: '' })]), 'color'), /is-complete/);
  assert.doesNotMatch(card(render([]), 'color'), /is-complete/);
});

test("the weekly strip shows only the student's own saved colors on the matching Seoul weekday", () => {
  // 2026-12-05 is a Saturday, so the week runs from Monday 11-30 to Sunday 12-06.
  const html = render([
    record({ id: 'mon', date: '2026-11-30', color: '#A8BFCF', colorName: 'WEEK_NAME_NOT_SHOWN' }),
    record({ id: 'wed', date: '2026-12-02', body: 'NO_COLOR_TEXT' }),
    record({ id: 'thu', date: '2026-12-03', color: '#B9AED0', persisted: false }),
    record({ id: 'fri', date: '2026-12-04', color: '#DCA786', temporary: true }),
    record({
      id: 'other',
      studentId: 'another-synthetic-student',
      date: '2026-12-01',
      color: '#123456',
    }),
    record({ id: 'last-week', date: '2026-11-29', color: '#654321' }),
    record({ id: 'future', date: '2026-12-06', color: '#EACF88' }),
  ]);
  assert.equal((html.match(/class="week-color /g) || []).length, 7);
  assert.match(weekDay(html, '월'), /is-filled[\s\S]*background:#A8BFCF/);
  for (const label of ['화', '수', '목', '금']) assert.match(weekDay(html, label), /is-empty/);
  assert.match(weekDay(html, '토'), /is-today/);
  assert.match(weekDay(html, '토'), />오늘</);
  assert.match(weekDay(html, '일'), /is-future/);
  assert.doesNotMatch(weekDay(html, '일'), /background:/);
  const week = html.match(/<section class="week-colors"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(week, /#B9AED0|#DCA786|#EACF88/);
  assert.doesNotMatch(html, /#123456|#654321|WEEK_NAME_NOT_SHOWN|NO_COLOR_TEXT|is-complete/);
});

test('the weekly strip never injects invalid color values and survives an invalid day', () => {
  const html = render([
    record({ color: 'red;position:fixed' }),
    record({ id: 'record-2', color: '#12345G' }),
  ]);
  assert.match(weekDay(html, '토'), /is-empty/);
  assert.doesNotMatch(html, /position:fixed|#12345G/);
  const invalid = renderStudentHome({ records: [], studentId, day: 'not-a-day' });
  assert.equal((invalid.match(/class="week-color /g) || []).length, 0);
  assert.equal((invalid.match(/data-activity=/g) || []).length, 5);
});

test('home shows fixed counselling lines without dialling or sending anything', () => {
  const html = render([]);
  assert.match(html, /href="tel:1388"/);
  assert.match(html, /href="tel:109"/);
  assert.match(textOf(html), /담임·상담 선생님/);
  assert.doesNotMatch(html, /data-action="(?:call|dial)|<form/);
});

test('two emotion records on one day: the card shows and opens the one saved last', () => {
  const at = millis => ({ toMillis: () => millis });
  // Firestore delivers same-day records in document-ID order; the repository sorts them newest first.
  const records = [
    record({
      id: 'aaa-earlier',
      emotions: ['조용한 용기'],
      createdAt: at(1000),
      updatedAt: at(1000),
    }),
    record({ id: 'zzz-latest', emotions: ['편안해요'], createdAt: at(2000), updatedAt: at(2000) }),
  ].sort(compareRecordsNewestFirst);
  const emotion = card(render(records), 'emotion');
  assert.match(emotion, /href="#\/student\/emotion\/zzz-latest"/);
  assert.match(emotion, /편안해요 · 기록 완료/);
  assert.doesNotMatch(emotion, /조용한 용기/);
});
