import test from 'node:test';
import assert from 'node:assert/strict';
import {
  todayExpression,
  expressionChoices,
  selectedExpressionContext,
  chooseExcerpt,
} from '../src/expression-choices.js';
import { renderExpressionSwitch } from '../src/views/expression-switch.js';

const day = '2026-12-18';
const row = (extra = {}) => ({
  id: 'synthetic-' + Math.random().toString(36).slice(2),
  studentId: 'student-a',
  date: day,
  persisted: true,
  ...extra,
});

test('a single expression of any kind is a complete set of choices', () => {
  assert.deepEqual(expressionChoices({ color: { color: '#A8BFCF', colorName: '' } }).available, {
    colorName: '#A8BFCF',
  });
  assert.deepEqual(
    expressionChoices({ color: { color: '#a8bfcf', colorName: ' 잠시 쉬어 가는 색 ' } }).available,
    { colorName: '#a8bfcf · 잠시 쉬어 가는 색' },
  );
  assert.deepEqual(expressionChoices({ emotion: { emotions: ['편안해요'] } }).available, {
    emotions: ['편안해요'],
  });
  assert.deepEqual(expressionChoices({ emotion: { emotions: ['조용히 기대돼요'] } }).available, {
    ownEmotions: ['조용히 기대돼요'],
  });
  assert.deepEqual(expressionChoices({ write: { title: '', body: '짧은 한 줄' } }).available, {
    statement: '짧은 한 줄',
  });
  assert.deepEqual(expressionChoices({ description: ' 탁자 위에 컵이 있어요. ' }).available, {
    photoDescription: '탁자 위에 컵이 있어요.',
  });
  assert.deepEqual(expressionChoices({}).available, {});
});

test('cards and own words stay separate, a missing or invalid colour is never offered', () => {
  const picker = expressionChoices({
    color: { color: 'not-a-colour', colorName: '의미만 있음' },
    emotion: { emotions: ['편안해요', '조용히 기대돼요', '속상해요'] },
  });
  assert.deepEqual(picker.available, {
    emotions: ['편안해요', '속상해요'],
    ownEmotions: ['조용히 기대돼요'],
  });
  assert.deepEqual(picker.selected, {});
  assert.equal(picker.excerptOpen, false);
});

test('the default passage uses the body, falls back to the title and never splits a character', () => {
  assert.equal(
    expressionChoices({ write: { title: '제목만', body: '  ' } }).available.statement,
    '제목만',
  );
  const long = '가'.repeat(279) + '😀' + '나'.repeat(50);
  const picker = expressionChoices({ write: { title: '', body: long } });
  assert.equal(picker.available.statement, '가'.repeat(279));
  assert.equal(picker.source, long);
  assert.equal(
    expressionChoices({ write: { body: '첫 줄\r\n둘째 줄' } }).available.statement,
    '첫 줄\n둘째 줄',
  );
});

test('only checked choices are sent, card and own emotions merge into one list', () => {
  const picker = expressionChoices({
    color: { color: '#A8BFCF', colorName: '쉼' },
    emotion: { emotions: ['편안해요', '조용히 기대돼요'] },
    write: { body: '발표를 마쳤어요.' },
    description: '책상에 연필이 있어요.',
  });
  assert.equal(selectedExpressionContext(picker), null);
  assert.equal(selectedExpressionContext(null), null);
  picker.selected.ownEmotions = true;
  assert.deepEqual(selectedExpressionContext(picker), { emotions: ['조용히 기대돼요'] });
  picker.selected.emotions = true;
  picker.selected.photoDescription = true;
  assert.deepEqual(selectedExpressionContext(picker), {
    emotions: ['편안해요', '조용히 기대돼요'],
    photoDescription: '책상에 연필이 있어요.',
  });
  delete picker.selected.emotions;
  delete picker.selected.ownEmotions;
  delete picker.selected.photoDescription;
  picker.selected.colorName = true;
  picker.selected.statement = true;
  assert.deepEqual(selectedExpressionContext(picker), {
    colorName: '#A8BFCF · 쉼',
    statement: '발표를 마쳤어요.',
  });
});

test('an excerpt must be a 1-280 character whole selection and resets its earlier consent', () => {
  const source = '혼자 보는 부분. 작은 컵을 내가 만들었어. 😀 끝.';
  const picker = expressionChoices({ write: { body: source } });
  picker.selected.statement = true;
  const start = source.indexOf('작은'),
    end = source.indexOf('어.') + 2;
  assert.equal(chooseExcerpt(picker, start, end), true);
  assert.equal(picker.available.statement, '작은 컵을 내가 만들었어.');
  assert.equal(Object.hasOwn(picker.selected, 'statement'), false);
  const emoji = source.indexOf('😀');
  assert.equal(chooseExcerpt(picker, emoji, emoji + 1), false, 'half of a surrogate pair');
  assert.equal(chooseExcerpt(picker, emoji, emoji + 2), true, 'a whole emoji');
  assert.equal(chooseExcerpt(picker, 3, 3), false, 'empty selection');
  assert.equal(source.slice(2, 3), ' ');
  assert.equal(chooseExcerpt(picker, 2, 3), false, 'whitespace only');
  const long = expressionChoices({ write: { body: '가'.repeat(400) } });
  assert.equal(chooseExcerpt(long, 0, 281), false);
  assert.equal(chooseExcerpt(long, 0, 280), true);
});

test("today's expression is the student's own saved record of that kind and day", () => {
  const records = [
    row({ studentId: 'student-b', color: '#111111' }),
    row({ date: '2026-12-17', color: '#222222' }),
    row({ persisted: false, color: '#333333' }),
    row({ temporary: true, color: '#444444' }),
    row({ emotions: ['편안해요'] }),
    row({ color: '#555555' }),
    row({ temporary: true, photo: 'data:image/jpeg;base64,AAAA' }),
  ];
  assert.equal(todayExpression(records, 'student-a', 'color', day).color, '#555555');
  assert.deepEqual(todayExpression(records, 'student-a', 'emotion', day).emotions, ['편안해요']);
  assert.equal(todayExpression(records, 'student-a', 'write', day), undefined);
  assert.ok(todayExpression(records, 'student-a', 'photo', day), 'photos live in this tab only');
  assert.equal(todayExpression(records, 'student-b', 'emotion', day), undefined);
});

test('the activity switch marks the current step and unsaved drafts without saving anything', () => {
  assert.equal(renderExpressionSwitch('home'), '');
  assert.equal(renderExpressionSwitch('settings', {}), '');
  const html = renderExpressionSwitch('emotion', {
    write: { dirty: true },
    color: { dirty: false },
  });
  assert.match(html, /<span aria-current="step">감정<\/span>/);
  for (const kind of ['color', 'photo', 'write', 'chat'])
    assert.match(html, new RegExp('<button type="button" data-expression-go="' + kind + '">'));
  assert.doesNotMatch(html, /data-expression-go="emotion"/);
  assert.equal(html.match(/aria-label="작성 중"/g).length, 1);
  assert.match(html, /data-expression-go="write">글쓰기 <span class="expression-pending"/);
  assert.match(html, /aria-label="오늘의 표현 바꾸기"/);
});
