import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  canTeacherRead,
  createRepository,
  newDraft,
  validateDraft,
} from '../src/store.js';
import { CURRENT_STUDENT, createSeed } from '../src/data.js';
function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}
function validDraft(overrides = {}) {
  return {
    ...newDraft(),
    title: '잠깐 쉬어 간 하루',
    body: '창밖을 보며 내 마음을 천천히 생각했어요.',
    color: '#A8BFCF',
    colorName: '내가 선택한 색',
    emotions: ['차분해요'],
    ...overrides,
  };
}
test('새 초안은 비공개이며 감정 배열은 독립적이다', () => {
  const a = newDraft(),
    b = newDraft();
  assert.equal(a.shared, false);
  assert.equal(a.submitted, false);
  assert.equal(canTeacherRead(a), false);
  assert.equal(canTeacherRead(null), false);
  a.emotions.push('감정');
  assert.deepEqual(b.emotions, []);
});
test('개인 기록 저장은 교사에게 자동 공개되지 않는다', () => {
  const repo = createRepository(memoryStorage());
  const { record, persisted } = repo.save(validDraft());
  assert.equal(persisted, true);
  assert.equal(record.studentId, CURRENT_STUDENT);
  assert.ok(record.id);
  assert.equal(canTeacherRead(record), false);
  assert.ok(repo.records.some(r => r.id === record.id));
});
test('일반 공유 없이 명시적으로 제출한 기록은 교사가 읽을 수 있다', () => {
  const repo = createRepository(memoryStorage());
  const { record } = repo.save(validDraft({ submitted: true }));
  assert.equal(record.shared, false);
  assert.equal(canTeacherRead(record), true);
  assert.equal(repo.feedback(record.id, '표현 과정을 설명했어요.'), true);
});
test('공유와 제출 동의를 모두 철회하면 교사 접근이 차단된다', () => {
  const repo = createRepository(memoryStorage());
  const { record } = repo.save(validDraft({ shared: true, submitted: true }));
  repo.feedback(record.id, '읽었어요.');
  const { record: updated } = repo.save({ ...record, shared: false, submitted: false });
  assert.equal(canTeacherRead(updated), false);
  assert.equal(canTeacherRead(repo.records.find(r => r.id === record.id)), false);
  assert.throws(() => repo.feedback(record.id, '추가 피드백'));
});
test('다른 학생이나 존재하지 않는 기록은 수정할 수 없다', () => {
  const repo = createRepository(memoryStorage());
  const other = repo.records.find(r => r.studentId !== CURRENT_STUDENT);
  const before = repo.records;
  assert.throws(() => repo.save({ ...other, title: '무단 수정' }));
  assert.throws(() => repo.save(validDraft({ id: 'unknown' })));
  assert.deepEqual(repo.records, before);
});
test('조회와 반환값 변경은 저장소에 영향을 주지 않는다', () => {
  const repo = createRepository(memoryStorage());
  const { record } = repo.save(validDraft());
  const records = repo.records;
  const copy = records.find(r => r.id === record.id);
  copy.title = '변경';
  copy.emotions.push('변경');
  records.length = 0;
  record.body = '반환값 변경';
  const actual = repo.records.find(r => r.id === record.id);
  assert.equal(actual.title, '잠깐 쉬어 간 하루');
  assert.equal(actual.body, '창밖을 보며 내 마음을 천천히 생각했어요.');
  assert.deepEqual(actual.emotions, ['차분해요']);
});
test('재접속 시 기록과 피드백을 복원하고 초기화할 수 있다', () => {
  const storage = memoryStorage();
  const repo = createRepository(storage);
  const { record } = repo.save(validDraft({ shared: true }));
  repo.feedback(record.id, '  내 경험을 구체적으로 표현했어요.  ');
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).version, 1);
  const next = createRepository(storage);
  assert.equal(
    next.records.find(r => r.id === record.id).feedback,
    '내 경험을 구체적으로 표현했어요.',
  );
  assert.equal(next.reset(), true);
  assert.deepEqual(createRepository(storage).records, createSeed());
});
test('필수 입력 오류는 저장을 막는다', () => {
  const repo = createRepository(memoryStorage());
  const before = repo.records;
  assert.equal(validateDraft(validDraft()), '');
  for (const values of [
    { color: '' },
    { color: '#xyzxyz' },
    { emotions: [] },
    { emotions: ['   '] },
    { title: '   ' },
    { body: '   ' },
  ]) {
    const draft = validDraft(values);
    assert.ok(validateDraft(draft));
    assert.throws(() => repo.save(draft));
  }
  assert.deepEqual(repo.records, before);
});
test('저장소 사용 불가와 용량 초과 시 메모리 저장을 유지하고 실패를 알린다', () => {
  const full = {
    getItem() {
      return null;
    },
    setItem() {
      throw Error('Quota exceeded');
    },
  };
  const unavailable = {
    getItem() {
      throw Error('unavailable');
    },
    setItem() {
      throw Error('unavailable');
    },
  };
  for (const storage of [undefined, full, unavailable]) {
    const repo = createRepository(storage);
    const { record, persisted } = repo.save(validDraft({ shared: true }));
    assert.equal(persisted, false);
    assert.equal(repo.storageFailed, true);
    assert.ok(repo.records.some(r => r.id === record.id));
    assert.equal(repo.feedback(record.id, '메모리 피드백'), false);
    assert.equal(repo.records.find(r => r.id === record.id).feedback, '메모리 피드백');
    assert.equal(repo.reset(), false);
    assert.deepEqual(repo.records, createSeed());
  }
});
test('피드백은 공개된 기록에만 허용하고 빈 내용은 거부한다', () => {
  const repo = createRepository(memoryStorage());
  const privateRecord = repo.save(validDraft()).record;
  const sharedRecord = repo.save(validDraft({ shared: true })).record;
  assert.throws(() => repo.feedback(privateRecord.id, '비공개 접근'));
  assert.throws(() => repo.feedback('unknown', '대상 없음'));
  assert.throws(() => repo.feedback(sharedRecord.id, '   '));
  assert.equal(repo.feedback(sharedRecord.id, '  표현을 살펴보았어요.  '), true);
  assert.equal(repo.records.find(r => r.id === sharedRecord.id).feedback, '표현을 살펴보았어요.');
});
test('잘못된 저장 형식을 안전하게 복구한다', () => {
  const corrupt = { getItem: () => '{broken', setItem() {} };
  assert.deepEqual(createRepository(corrupt).records, createSeed());
  const invalid = {
    getItem: () =>
      JSON.stringify({ version: 1, records: [null, { id: 'x', studentId: 'unknown' }] }),
    setItem() {},
  };
  assert.deepEqual(createRepository(invalid).records, []);
});
