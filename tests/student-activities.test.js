import test from 'node:test';
import assert from 'node:assert/strict';
import { newDraft } from '../src/domain.js';
import {
  ACTIVITY_PAGES,
  activityDraft,
  activityFingerprint,
  activityHasContent,
  validateActivity,
  renderActivityLeaveDialog,
} from '../src/student-activities.js';
import { renderStudent } from '../src/views/student.js';
const user = 'activity-synthetic-student';
const mixed = {
  ...newDraft(),
  id: 'saved-own',
  studentId: user,
  date: '2026-12-05',
  color: '#123456',
  colorName: '내 의미',
  emotions: ['차분해요'],
  title: '이전 제목',
  body: 'SYNTHETIC_SAVED_BODY',
  shared: true,
  submitted: false,
};

test('independent activity names contain no review or required sequential step', () => {
  assert.deepEqual(ACTIVITY_PAGES, ['color', 'emotion', 'photo', 'write', 'chat']);
});
test('a new activity never adopts another activity record identifier', () => {
  const fresh = activityDraft({
    activity: 'emotion',
    records: [mixed],
    studentId: user,
    day: '2026-12-06',
  });
  assert.equal(fresh.id, '');
  assert.equal(fresh.date, '2026-12-06');
  assert.equal(fresh.color, '');
  assert.deepEqual(fresh.emotions, []);
});
test('reopening an owned mixed record preserves unrelated content and consent flags', () => {
  const reopened = activityDraft({
    activity: 'color',
    records: [mixed],
    studentId: user,
    recordId: mixed.id,
  });
  reopened.color = '#654321';
  reopened.emotions.push('기대돼요');
  assert.equal(reopened.body, mixed.body);
  assert.equal(reopened.shared, true);
  assert.equal(reopened.title, mixed.title);
  assert.deepEqual(mixed.emotions, ['차분해요']);
  assert.equal(mixed.color, '#123456');
});
test('another student record cannot seed an activity even with its identifier', () => {
  const own = activityDraft({
    activity: 'write',
    records: [mixed],
    studentId: 'different-student',
    recordId: mixed.id,
  });
  assert.equal(own.id, '');
  assert.equal(own.body, '');
  assert.deepEqual(own.emotions, []);
});
test('new independent records validate their own expression only', () => {
  const fresh = newDraft();
  assert.notEqual(validateActivity({ ...fresh, color: '#123456' }, 'emotion'), '');
  assert.equal(validateActivity({ ...fresh, color: '#123456', colorName: '나의 색' }, 'color'), '');
  assert.equal(validateActivity({ ...fresh, emotions: ['여러 마음'] }, 'emotion'), '');
  assert.equal(validateActivity({ ...fresh, body: '한 줄' }, 'write'), '');
  assert.equal(
    validateActivity({ ...fresh, photo: 'data:image/jpeg;base64,synthetic' }, 'photo'),
    '',
  );
});
test('clearing one field can preserve the remaining original expressions', () => {
  assert.equal(validateActivity({ ...mixed, color: '', colorName: '' }, 'color'), '');
  assert.notEqual(validateActivity({ ...newDraft(), id: 'saved-empty' }, 'write'), '');
});
test('dirty signatures are activity-local and do not mutate the record', () => {
  const before = JSON.stringify(mixed),
    signature = activityFingerprint(mixed, 'color');
  assert.equal(activityFingerprint({ ...mixed, body: 'unrelated' }, 'color'), signature);
  assert.notEqual(activityFingerprint({ ...mixed, colorName: '다른 내 의미' }, 'color'), signature);
  assert.notEqual(
    activityFingerprint({ ...mixed, emotions: ['다른 감정'] }, 'emotion'),
    activityFingerprint(mixed, 'emotion'),
  );
  assert.equal(JSON.stringify(mixed), before);
});
test('photo confirmation text participates in the local dirty signature', () => {
  const draft = { ...newDraft(), photo: 'synthetic-photo' };
  assert.notEqual(
    activityFingerprint(draft, 'photo', '확인 전'),
    activityFingerprint(draft, 'photo', '내가 확인한 설명'),
  );
  assert.equal(activityHasContent(draft, 'photo'), true);
});
test('leaving dialog offers save, discard and continue without another activity destination', () => {
  const html = renderActivityLeaveDialog({ activity: 'color' });
  for (const action of ['activity-leave-save', 'activity-leave-discard', 'activity-leave-cancel'])
    assert.match(html, new RegExp('data-action="' + action + '"'));
  const buttons = [...html.matchAll(/<button\b[^>]*>([^<]+)<\/button>/g)].map(match => match[1]);
  assert.deepEqual(buttons, ['저장하고 홈으로', '저장하지 않고 나가기', '계속 작성하기']);
  assert.doesNotMatch(html, /<a\b|href=|data-action="next-/);
  assert.match(renderActivityLeaveDialog({ activity: 'photo' }), /이 탭에 보관하고 홈으로/);
});
test('activity views expose one save form and no sequential progress controls', () => {
  for (const page of ['color', 'emotion', 'photo', 'write']) {
    const html = renderStudent({
      page,
      records: [],
      draft: newDraft(),
      studentId: user,
      assignment: { id: '' },
      demo: true,
    });
    assert.match(html, /id="journal-save-form"/);
    assert.match(html, /data-action="activity-home"/);
    assert.doesNotMatch(
      html,
      /class="stepper"|aria-current="step"|data-action="next-|>이전<|>다음</,
    );
    assert.match(html, page === 'photo' ? /이 탭에 보관하고 홈으로/ : /저장하고 홈으로/);
  }
});
test('activity research markup stays outside the record form', () => {
  const html = renderStudent({
    page: 'color',
    records: [],
    draft: newDraft(),
    studentId: user,
    assignment: { id: '' },
    researchContent: '<form id="synthetic-research-form"></form>',
  });
  assert.ok(html.indexOf('</form>') < html.indexOf('id="synthetic-research-form"'));
});
test('record-specific activity editing controls keep the original private record identifier escaped', () => {
  const record = { ...mixed, id: 'record"unsafe' };
  const html = renderStudent({
    page: 'record',
    records: [record],
    draft: newDraft(),
    recordId: record.id,
    studentId: user,
    assignment: { id: '' },
  });
  assert.match(html, /data-page="color"/);
  assert.match(html, /data-page="emotion"/);
  assert.match(html, /data-page="write"/);
  assert.match(html, /data-id="record&quot;unsafe"/);
  assert.match(html, /SYNTHETIC_SAVED_BODY/);
});
// 2026-12-19 regression: a saved record whose last saveable expression was cleared while only a
// tab-only photo remained passed validation, and the save path then returned without a message.
test('a saved record cannot be emptied down to a tab-only photo and says why', () => {
  const photoOnly = {
    ...mixed,
    color: '',
    colorName: '',
    emotions: [],
    title: '',
    body: '',
    photo: 'data:image/jpeg;base64,synthetic',
  };
  for (const activity of ['color', 'emotion', 'write']) {
    const message = validateActivity(photoOnly, activity);
    assert.match(message, /저장한 기록에는 색, 감정, 글 중 하나를 남겨 주세요/);
    assert.match(message, /사진은 이 탭에만 보관돼요/);
  }
  // The same check without a photo gives the same clear reason instead of asking for a photo.
  assert.match(
    validateActivity({ ...photoOnly, photo: '' }, 'write'),
    /저장한 기록에는 색, 감정, 글 중 하나를 남겨 주세요/,
  );
  // A tab-only photo record and the photo activity itself never touch Firestore and are unchanged.
  assert.equal(validateActivity({ ...photoOnly, temporary: true }, 'photo'), '');
  assert.equal(validateActivity(photoOnly, 'photo'), '');
  // Keeping one saved expression still saves as before.
  assert.equal(validateActivity({ ...photoOnly, emotions: ['차분해요'] }, 'write'), '');
  assert.equal(validateActivity({ ...photoOnly, body: '남긴 한 줄' }, 'color'), '');
});
