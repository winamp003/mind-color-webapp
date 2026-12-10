import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newDraft,
  validateDraft,
  canTeacherRead,
  hasPersistentContent,
  hasRecordContent,
  encodeRecordContent,
  decodeRecordContent,
  compareRecordsNewestFirst,
} from '../src/domain.js';
const valid = () => ({
  ...newDraft(),
  color: '#A8BFCF',
  colorName: '내가 고른 색',
  emotions: ['복잡해요'],
  title: '나의 하루',
  body: '내 말로 남겨요.',
});
test('새 기록은 공유/제출 동의 없이 시작한다', () => {
  const draft = newDraft();
  assert.equal(draft.shared, false);
  assert.equal(draft.submitted, false);
  assert.equal(canTeacherRead(draft), false);
  assert.equal(canTeacherRead(null), false);
});
test('각 초안의 감정 배열은 독립적이다', () => {
  const a = newDraft(),
    b = newDraft();
  a.emotions.push('설렘');
  assert.deepEqual(b.emotions, []);
});
test('선택 입력의 형식만 검증하고 비어 있는 기록은 저장하지 않는다', () => {
  assert.ok(validateDraft(newDraft()));
  for (const patch of [
    { color: '#badhex' },
    { emotions: [' '] },
    { title: '가'.repeat(81) },
    { body: '가'.repeat(2001) },
  ])
    assert.ok(validateDraft({ ...valid(), ...patch }));
  for (const patch of [
    { color: '#E9ECE7', colorName: '고른 색' },
    { emotions: ['편안해요'] },
    { body: '내가 쓴 글' },
    { title: '내가 쓴 제목' },
  ]) {
    const draft = { ...newDraft(), ...patch };
    assert.equal(validateDraft(draft), '');
    const decoded = decodeRecordContent(encodeRecordContent(draft));
    for (const field of ['title', 'body', 'color', 'colorName', 'emotions', 'date'])
      assert.deepEqual(decoded[field], draft[field]);
  }
  const photoOnly = { ...newDraft(), photo: 'synthetic' };
  assert.equal(hasRecordContent(photoOnly), true);
  assert.equal(hasPersistentContent(photoOnly), false);
  assert.throws(() => encodeRecordContent(photoOnly));
  assert.ok(
    validateDraft({
      ...newDraft(),
      emotions: encodeRecordContent({ ...newDraft(), body: '가상 글' }).emotions,
    }),
  );
});
test('공유와 제출 동의를 각각 읽기 조건으로 표현한다', () => {
  assert.equal(canTeacherRead({ ...valid(), shared: true }), true);
  assert.equal(canTeacherRead({ ...valid(), submitted: true }), true);
  assert.equal(canTeacherRead({ ...valid(), shared: false, submitted: false }), false);
});
test('같은 날 기록은 가장 최근에 저장한 기록이 먼저 온다', () => {
  const at = millis => ({ toMillis: () => millis });
  const records = [
    { id: 'older-day', date: '2026-12-04', updatedAt: at(9000) },
    { id: 'morning', date: '2026-12-05', createdAt: at(1000), updatedAt: at(1000) },
    { id: 'no-time', date: '2026-12-05' },
    { id: 'edited', date: '2026-12-05', createdAt: at(500), updatedAt: at(3000) },
    { id: 'afternoon', date: '2026-12-05', createdAt: at(2000), updatedAt: at(2000) },
  ];
  assert.deepEqual(
    [...records].sort(compareRecordsNewestFirst).map(record => record.id),
    ['edited', 'afternoon', 'morning', 'no-time', 'older-day'],
  );
  // Firestore reports a pending server time as null; this tab keeps a placeholder object right after saving.
  const pending = { id: 'pending', date: '2026-12-05', createdAt: at(4000), updatedAt: null };
  const placeholder = { id: 'placeholder', date: '2026-12-05', createdAt: {}, updatedAt: {} };
  assert.equal([...records, pending].sort(compareRecordsNewestFirst)[0].id, 'pending');
  assert.equal([...records, placeholder].sort(compareRecordsNewestFirst)[0].id, 'placeholder');
  // Dates and ISO strings from the memory-only demo order the same way.
  assert.deepEqual(
    [
      { id: 'a', date: '2026-12-05', updatedAt: new Date(1000) },
      { id: 'b', date: '2026-12-05', updatedAt: '2026-12-05T03:00:00Z' },
    ]
      .sort(compareRecordsNewestFirst)
      .map(record => record.id),
    ['b', 'a'],
  );
});
