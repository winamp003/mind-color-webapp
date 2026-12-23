// Stage 7 add-on 1: teacher comments (text and stickers). Pure helpers and views only; the
// Firestore Rules for these documents are exercised in tests/rules/firestore.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FEEDBACK_STICKERS,
  FEEDBACK_TEXT_MAX,
  copyFeedbackThread,
  feedbackMillis,
  feedbackRecordKey,
  feedbackThread,
  formatFeedbackTime,
  hasRecentFeedback,
  isFeedbackSticker,
  mergeFeedbackThreads,
  normalizeFeedbackInput,
  stickerDraftKey,
} from '../src/feedback-notes.js';
import {
  renderFeedbackBadge,
  renderFeedbackThread,
  renderStickerPicker,
  renderTeacherComments,
  renderTeacherTalk,
} from '../src/views/feedback-notes.js';

// firestore.rules uses CRLF line endings.
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8').replace(
  /\r\n/g,
  '\n',
);
const at = (day, hour = 9) => Date.UTC(2026, 11, day, hour);
const timestamp = ms => ({ toMillis: () => ms });

test('the sticker set is small, fixed, Korean and matches the Rules allow-list', () => {
  assert.ok(FEEDBACK_STICKERS.length >= 8 && FEEDBACK_STICKERS.length <= 12);
  const ids = FEEDBACK_STICKERS.map(sticker => sticker.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const sticker of FEEDBACK_STICKERS) {
    assert.match(sticker.id, /^[a-z]+$/);
    assert.match(sticker.label, /[가-힣]/);
    assert.ok(sticker.emoji.length > 0);
    assert.ok(Object.isFrozen(sticker));
  }
  // No sticker judges the writing, scores it or names the student's feeling.
  assert.doesNotMatch(
    FEEDBACK_STICKERS.map(sticker => sticker.label).join(' '),
    /슬프|우울|화나|불안|외로|무서|짜증|틀렸|못했|별로|점수|위험|장난/,
  );
  const allowed = rules.match(/d\.sticker in \[([^\]]+)\]/);
  assert.ok(allowed, 'firestore.rules lists the allowed stickers');
  assert.deepEqual(
    allowed[1].split(',').map(value => value.trim().replace(/'/g, '')),
    ids,
  );
  assert.equal(isFeedbackSticker('best'), true);
  assert.equal(isFeedbackSticker('toString'), false);
  assert.equal(isFeedbackSticker(''), false);
});

test('a comment needs text or a sticker and keeps the existing 1,000-character limit', () => {
  assert.deepEqual(normalizeFeedbackInput({ text: '  잘 읽었어요 ', sticker: '' }), {
    text: '잘 읽었어요',
    sticker: '',
    error: '',
  });
  assert.deepEqual(normalizeFeedbackInput({ text: '', sticker: 'pat' }), {
    text: '',
    sticker: 'pat',
    error: '',
  });
  assert.equal(normalizeFeedbackInput({ text: '함께', sticker: 'together' }).sticker, 'together');
  assert.match(normalizeFeedbackInput({ text: '   ', sticker: '' }).error, /스티커/);
  assert.match(normalizeFeedbackInput({ text: '', sticker: 'not-a-sticker' }).error, /스티커/);
  assert.equal(normalizeFeedbackInput({ text: '글', sticker: 'not-a-sticker' }).sticker, '');
  assert.equal(normalizeFeedbackInput({ text: 'a'.repeat(FEEDBACK_TEXT_MAX) }).error, '');
  assert.match(normalizeFeedbackInput({ text: 'a'.repeat(FEEDBACK_TEXT_MAX + 1) }).error, /1,000/);
  assert.match(normalizeFeedbackInput({ text: 42 }).error, /스티커/);
  assert.equal(stickerDraftKey('shared:r1'), 'sticker\u0000shared:r1');
  assert.notEqual(stickerDraftKey('shared:r1'), 'shared:r1');
});

test('a thread starts with the first feedback document and lists notes oldest first', () => {
  const thread = feedbackThread({
    header: {
      authorUid: 'teacher-a',
      studentUid: 'student-a',
      text: '첫 이야기',
      createdAt: timestamp(at(1)),
    },
    notes: [
      { id: 'n3', authorUid: 'teacher-b', text: '', sticker: 'best', createdAt: null },
      { id: 'n2', authorUid: 'teacher-a', text: '두 번째', createdAt: timestamp(at(3)) },
      { id: 'n1', authorUid: 'teacher-b', text: '', sticker: 'cheer', createdAt: timestamp(at(2)) },
      { id: 'bad', authorUid: 'teacher-b', text: '', sticker: 'unknown', createdAt: at(4) },
      { id: 'empty', authorUid: 'teacher-b', text: '   ', createdAt: at(4) },
    ],
    uid: 'teacher-a',
  });
  assert.deepEqual(
    thread.map(item => [item.id, item.text, item.sticker, item.mine]),
    [
      ['first', '첫 이야기', '', true],
      ['n1', '', 'cheer', false],
      ['n2', '두 번째', '', true],
      ['n3', '', 'best', false],
    ],
  );
  assert.equal(thread[3].at, null);
  // Author and student identifiers and raw timestamps never reach a view.
  assert.doesNotMatch(JSON.stringify(thread), /teacher-|student-a|toMillis|createdAt/);
  assert.deepEqual(feedbackThread({}), []);
  assert.deepEqual(feedbackThread({ header: null, notes: 'x' }), []);
});

test('copies of one student record share one conversation keyed by class, student and record', () => {
  const key = feedbackRecordKey('class-a', 'student-a', 'record-1');
  assert.notEqual(key, feedbackRecordKey('class-b', 'student-a', 'record-1'));
  assert.notEqual(key, feedbackRecordKey('class-a', 'student-b', 'record-1'));
  assert.notEqual(key, feedbackRecordKey('class-a', 'student-a', 'record-2'));
  // A separator inside an identifier cannot make two different records collide.
  assert.notEqual(feedbackRecordKey('a', 'b|c', 'd'), feedbackRecordKey('a', 'b', 'c|d'));
  const merged = mergeFeedbackThreads([
    {
      source: 'shared',
      entries: [{ id: 'first', text: '공유 기록에', sticker: '', at: at(2), mine: true }],
    },
    {
      source: 'submission',
      entries: [{ id: 'first', text: '', sticker: 'read', at: at(1), mine: false }],
    },
    { source: 'other', entries: [{ id: 'x', text: '알 수 없는 출처', sticker: '', at: at(3) }] },
  ]);
  assert.deepEqual(
    merged.map(item => [item.id, item.source, item.mine]),
    [
      ['submission:first', 'submission', false],
      ['shared:first', 'shared', true],
      ['shared:x', 'shared', false],
    ],
  );
  assert.equal(new Set(merged.map(item => item.id)).size, merged.length);
});

test('copy threads re-check fixtures and turn a saved legacy text into one comment', () => {
  assert.deepEqual(copyFeedbackThread({}, '  예전 피드백 '), [
    { id: 'first', text: '예전 피드백', sticker: '', at: null, mine: false },
  ]);
  assert.deepEqual(copyFeedbackThread({}, ''), []);
  const thread = copyFeedbackThread({
    feedbackThread: [
      {
        id: 'b',
        text: '<b>나중</b>',
        sticker: 'idea',
        at: at(5),
        mine: true,
        source: 'submission',
      },
      { id: 'a', text: '먼저', sticker: 'nope', at: at(4), source: 'private-original' },
      { id: 'c', text: '', sticker: 'nope', at: at(6) },
    ],
  });
  assert.deepEqual(
    thread.map(item => [item.id, item.sticker, item.mine, item.source]),
    [
      ['a', '', false, undefined],
      ['b', 'idea', true, 'submission'],
    ],
  );
});

test('time helpers accept Firestore timestamps and mark only known recent comments', () => {
  assert.equal(feedbackMillis(timestamp(5)), 5);
  assert.equal(feedbackMillis({ seconds: 2, nanoseconds: 5e6 }), 2005);
  assert.equal(feedbackMillis(new Date(7)), 7);
  assert.equal(feedbackMillis(null), null);
  assert.equal(feedbackMillis(Number.NaN), null);
  assert.equal(feedbackMillis('2026-12-01'), null);
  assert.equal(formatFeedbackTime(null), '방금');
  assert.match(formatFeedbackTime(at(19, 6)), /12월 19일/);
  const now = at(19);
  assert.equal(hasRecentFeedback([{ at: now - 2 * 24 * 3600 * 1000 }], now), true);
  assert.equal(hasRecentFeedback([{ at: now - 4 * 24 * 3600 * 1000 }], now), false);
  assert.equal(hasRecentFeedback([{ at: null }], now), false);
  assert.equal(hasRecentFeedback(undefined, now), false);
});

test('the teacher form keeps the listened ids, offers every sticker and never edits a comment', () => {
  const html = renderTeacherComments({
    id: 'shared:r1:epoch:2',
    feedbackThread: [
      { id: 'first', text: '<img src=x onerror=BAD>', sticker: 'best', at: at(1), mine: true },
      {
        id: 'n1',
        text: '',
        sticker: 'cheer',
        at: at(2),
        mine: false,
        source: 'submission',
      },
    ],
    feedbackDraft: '쓰는 중인 <글>',
    feedbackStickerDraft: 'thanks',
  });
  assert.match(html, /id="feedback-form" data-id="shared:r1:epoch:2"/);
  assert.match(html, /id="teacher-feedback"/);
  assert.match(html, /학생에게 전할 피드백/);
  assert.match(html, /피드백 전하기/);
  assert.doesNotMatch(html, /수정하기|required/);
  assert.equal((html.match(/data-feedback-sticker/g) || []).length, FEEDBACK_STICKERS.length + 1);
  assert.match(html, /value="thanks" data-feedback-sticker checked/);
  assert.match(html, /쓰는 중인 &lt;글&gt;<\/textarea>/);
  assert.match(html, /&lt;img src=x onerror=BAD&gt;/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /내가 남김/);
  assert.match(html, /다른 선생님/);
  assert.match(html, /고치거나 지울 수 없/);
  const readonly = renderTeacherComments({ id: 'x', feedbackThread: [], feedbackEditable: false });
  assert.match(readonly, /id="teacher-feedback"[^>]*disabled/);
  assert.match(readonly, /<fieldset class="sticker-picker" disabled>/);
  assert.match(readonly, /아직 남긴 피드백이 없어요/);
  assert.match(
    renderStickerPicker({ selected: 'unknown' }),
    /value="" data-feedback-sticker checked/,
  );
});

test('the student sees "선생님과 소통" only after a comment, with times and no teacher identity', () => {
  assert.equal(renderTeacherTalk({ id: 'r', feedbackThread: [], feedback: '' }), '');
  const html = renderTeacherTalk({
    id: 'r',
    feedbackThread: [
      { id: 'shared:first', text: '<script>x</script>', sticker: '', at: at(1), source: 'shared' },
      { id: 'submission:n1', text: '', sticker: 'pat', at: at(2), source: 'submission' },
    ],
  });
  assert.match(html, /class="feedback-note teacher-talk"/);
  assert.match(html, /선생님과 소통/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(html, /토닥토닥/);
  assert.match(html, /공유한 기록에/);
  assert.match(html, /수행평가 제출물에/);
  assert.match(html, /<time datetime="2026-12-01T09:00:00.000Z">/);
  assert.doesNotMatch(html, /내가 남김|다른 선생님|<script>/);
  assert.match(html, /공유나 제출을 취소하면/);
  // A legacy single feedback text still appears in the same place.
  assert.match(renderTeacherTalk({ feedback: '예전 이야기' }), /예전 이야기/);
  // The DEV demo shows a labelled synthetic preview on its own records, never on a tab-only photo.
  assert.match(renderTeacherTalk({ id: 'd' }, { demo: true }), /체험 미리보기 · 가상 예시/);
  assert.equal(renderTeacherTalk({ id: 'd', temporary: true }, { demo: true }), '');
});

test('the record card badge says recent arrivals apart from older conversations', () => {
  const now = at(19);
  assert.equal(renderFeedbackBadge({ feedbackThread: [] }, now), '');
  assert.match(
    renderFeedbackBadge({ feedbackThread: [{ id: 'a', text: '글', at: now - 3600e3 }] }, now),
    /feedback-dot is-new">새 소통 도착/,
  );
  assert.match(
    renderFeedbackBadge(
      {
        feedbackThread: [
          { id: 'a', text: '글', at: at(1) },
          { id: 'b', sticker: 'best', text: '', at: at(2) },
        ],
      },
      now,
    ),
    /class="feedback-dot">선생님과 소통 2/,
  );
  assert.match(renderFeedbackBadge({ feedback: '예전 이야기' }, now), /선생님과 소통 1/);
  assert.equal(renderFeedbackThread([]), '<ol class="feedback-thread"></ol>');
});

test('Rules keep every comment immutable and read notes through the parent consent check', () => {
  const block = rules.slice(rules.indexOf('match /feedback/{fid}'));
  const feedback = block.slice(0, block.indexOf('match /notes/{nid}'));
  const notes = block.slice(block.indexOf('match /notes/{nid}'), block.indexOf('\n   }\n'));
  assert.match(feedback, /allow update, delete: if false;/);
  assert.doesNotMatch(feedback, /allow update: if tm/);
  assert.match(notes, /allow update, delete: if false;/);
  assert.match(notes, /allow get, list: if feedbackReadable\(cid, get\(/);
  assert.match(notes, /allow create: if tm\(cid\) && nid\.matches\(/);
  assert.match(notes, /feedbackNote\(request\.resource\.data\) && feedbackOpen\(cid, fid\)/);
  assert.match(
    rules,
    /d\.authorUid == request\.auth\.uid && feedbackContent\(d\) && d\.createdAt == request\.time/,
  );
});
