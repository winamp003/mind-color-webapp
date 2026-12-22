import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMindSummary,
  mindSummaryError,
  parseEmotionList,
  emptyMindSummaryFields,
} from '../src/mind-summary.js';
import {
  encodeRecordContent,
  decodeRecordContent,
  hasPersistentContent,
  validateDraft,
  newDraft,
} from '../src/domain.js';
import {
  validateActivity,
  activityHasContent,
  renderActivityLeaveDialog,
} from '../src/student-activities.js';
import { createChatController, readResearchReference } from '../src/chat.js';
import { renderMindSummary, renderSavedMindSummary } from '../src/views/mind-summary.js';
import { renderChat } from '../src/views/chat.js';

const summary = (patch = {}) => ({
  v: 1,
  origin: 'confirmed',
  mainEmotions: ['후련'],
  otherEmotions: [],
  situation: '시험이 끝났어요',
  wish: '',
  summary: '',
  ...patch,
});

test('the confirmed summary shape is strict, and editing keeps the student’s words', () => {
  assert.equal(mindSummaryError(summary()), '');
  assert.deepEqual(parseEmotionList(' 기쁨, 설렘 ,기쁨、\n 뿌듯 '), ['기쁨', '설렘', '뿌듯']);
  for (const bad of [
    summary({ origin: 'ai' }),
    summary({ v: 2 }),
    summary({ extra: 1 }),
    summary({ mainEmotions: ['a', 'b', 'c', 'd'] }),
    summary({ otherEmotions: ['가'.repeat(21)] }),
    summary({ situation: 'x'.repeat(201) }),
    summary({ summary: '\uE000mind-color:omitted' }),
    summary({ mainEmotions: [], situation: '' }),
  ])
    assert.notEqual(mindSummaryError(bad), '', JSON.stringify(bad));
  const built = buildMindSummary(
    { ...emptyMindSummaryFields(), mainEmotions: '편안함, 설렘', wish: '  푹   쉬고 싶어요 ' },
    'manual',
  );
  assert.deepEqual(built.summary, {
    v: 1,
    origin: 'manual',
    mainEmotions: ['편안함', '설렘'],
    otherEmotions: [],
    situation: '',
    wish: '푹 쉬고 싶어요',
    summary: '',
  });
  assert.match(buildMindSummary(emptyMindSummaryFields(), 'manual').error, /한 가지 이상/);
});

test('records carry a confirmed summary unchanged and drop a malformed one when read', () => {
  const draft = { ...newDraft(), mindSummary: summary() };
  assert.equal(hasPersistentContent(draft), true, 'a summary alone is a record');
  assert.equal(validateDraft(draft), '');
  const encoded = encodeRecordContent(draft);
  assert.deepEqual(encoded.mindSummary, summary());
  assert.equal('mindSummary' in encodeRecordContent({ ...newDraft(), title: '제목' }), false);
  assert.deepEqual(decodeRecordContent(encoded).mindSummary, summary());
  assert.equal('mindSummary' in decodeRecordContent({ ...encoded, mindSummary: { v: 9 } }), false);
  assert.notEqual(validateDraft({ ...draft, mindSummary: summary({ origin: 'ai' }) }), '');
  assert.equal(validateActivity(newDraft(), 'chat'), '이 활동은 기록으로 저장하지 않아요.');
  assert.equal(activityHasContent(draft, 'chat'), true);
  assert.equal(validateActivity(draft, 'chat'), '');
  // Leaving the conversation says plainly whether the confirmed summary will be saved.
  const confirmed = renderActivityLeaveDialog({ activity: 'chat', summaryConfirmed: true });
  assert.ok(confirmed.includes('마음 정리 저장하고 홈으로'));
  assert.ok(confirmed.includes('대화 원문은 저장하지 않아요.'));
  const talking = renderActivityLeaveDialog({ activity: 'chat' });
  assert.ok(talking.includes('대화 마치고 홈으로'));
  assert.ok(talking.includes('이 활동은 서버에 영구 저장하지 않아요.'));
});

function controller(reply) {
  const requests = [];
  const chat = createChatController({
    getToken: async () => 'token',
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      const result = typeof reply === 'function' ? reply(body, requests.length) : reply;
      return Response.json(result.json, { status: result.status || 200 });
    },
  });
  chat.setConsent(true);
  return { chat, requests };
}
const turnReply = (body, count) => ({
  json: {
    acceptedMessage: body.message,
    question: '그때 어떤 생각이 들었나요?',
    turns: count,
    remaining: 8 - count,
    continuation: 'turn-' + count,
    researchUsed: Boolean(body.research),
  },
});
const reference = { topic: 'expression', reference: 'r1.' + 'e'.repeat(20) + '.' + 'm'.repeat(43) };

test('an attached research reference goes with the first message only and then counts as used', async () => {
  assert.equal(readResearchReference({ ...reference, expiresAt: Date.now() - 1 }), null);
  const { chat, requests } = controller(turnReply);
  chat.setResearch({ ...reference, expiresAt: Date.now() + 60_000 });
  assert.equal(chat.state.research.topic, 'expression');
  chat.setDraft('오늘 이야기');
  await chat.send();
  assert.deepEqual(requests[0], {
    message: '오늘 이야기',
    consent: true,
    research: reference.reference,
  });
  assert.equal(chat.state.researchUsed, true);
  assert.equal(chat.state.research, null);
  chat.setResearch({ ...reference, expiresAt: Date.now() + 60_000 });
  assert.equal(chat.state.research, null, 'a reference cannot be added to a started conversation');
  chat.setDraft('이어서');
  await chat.send();
  assert.deepEqual(requests[1], { message: '이어서', consent: true, continuation: 'turn-1' });
  const expired = controller(turnReply);
  expired.chat.setResearch({ ...reference, expiresAt: Date.now() + 5 });
  await new Promise(resolve => setTimeout(resolve, 20));
  expired.chat.setDraft('시작');
  await expired.chat.send();
  assert.equal(expired.requests.length, 0);
  assert.match(expired.chat.state.error, /연구 참고 시간이 지났어요/);
  assert.equal(expired.chat.state.research, null);
});

test('the summary is requested once per conversation state and the student decides', async () => {
  const fields = {
    ...emptyMindSummaryFields(),
    mainEmotions: ['후련'],
    situation: '시험이 끝났어요',
  };
  const { chat, requests } = controller((body, count) =>
    body.mode === 'summary'
      ? {
          json: {
            summary: fields,
            missing: ['otherEmotions', 'wish', 'summary'],
            dropped: 0,
            turns: 1,
          },
        }
      : turnReply(body, count),
  );
  await chat.requestSummary();
  assert.equal(requests.length, 0, 'no summary before the first turn');
  chat.setDraft('시험이 끝났어요. 후련해요');
  await chat.send();
  await chat.requestSummary();
  assert.deepEqual(requests[1], { mode: 'summary', consent: true, continuation: 'turn-1' });
  assert.equal(chat.state.summary.phase, 'review');
  chat.setDraft('보내면 안 돼요');
  await chat.send();
  assert.equal(requests.length, 2, 'the composer is closed while the summary is open');
  chat.continueTalking();
  await chat.requestSummary();
  assert.equal(requests.length, 2, 'the same conversation reuses its summary');
  assert.deepEqual(chat.confirmSummary(), { v: 1, origin: 'confirmed', ...fields });
  chat.editSummary();
  chat.setSummaryField('wish', '푹 쉬고 싶어요');
  assert.equal(chat.confirmSummary().origin, 'edited');
  chat.discardSummary();
  assert.equal(chat.state.summary, null);
});

test('a summary failure opens a manual summary, and a malformed answer is not trusted', async () => {
  const failing = controller((body, count) =>
    body.mode === 'summary'
      ? {
          status: 429,
          json: { error: { code: 'QUOTA_EXCEEDED', message: '이용 횟수에 도달했어요.' } },
        }
      : turnReply(body, count),
  );
  failing.chat.setDraft('오늘 이야기');
  await failing.chat.send();
  await failing.chat.requestSummary();
  assert.equal(failing.chat.state.summary.phase, 'edit');
  assert.equal(failing.chat.state.summary.source, 'manual');
  assert.match(failing.chat.state.summary.error, /이용 횟수에 도달했어요\. 직접 적어서/);
  failing.chat.setSummaryField('summary', '내가 쓴 정리');
  assert.equal(failing.chat.confirmSummary().origin, 'manual');
  const malformed = controller((body, count) =>
    body.mode === 'summary'
      ? { json: { summary: { mainEmotions: ['가'.repeat(30)] }, missing: [], turns: 1 } }
      : turnReply(body, count),
  );
  malformed.chat.setDraft('오늘 이야기');
  await malformed.chat.send();
  await malformed.chat.requestSummary();
  assert.equal(malformed.chat.state.summary.source, 'manual');
});

test('summary and chat views label the student, the AI draft and research separately', () => {
  const review = renderMindSummary(
    {
      phase: 'review',
      source: 'ai',
      fields: { ...emptyMindSummaryFields(), mainEmotions: ['후련'] },
      missing: ['wish'],
      error: '',
    },
    { target: { color: '#A8BFCF', colorName: '<b>하늘</b>' } },
  );
  for (const label of [
    '내 마음과 맞아요',
    '조금 수정할래요',
    '더 이야기할래요',
    '저장하지 않을래요',
    'AI가 정리한 초안',
  ])
    assert.ok(review.includes(label), label);
  assert.ok(review.includes('&lt;b&gt;하늘&lt;/b&gt;'));
  assert.ok(!review.includes('journal-save-form'), 'nothing can be saved before confirming');
  const confirmed = renderMindSummary(
    { phase: 'confirmed', source: 'ai', saved: summary(), error: '' },
    { target: { id: 'r1' } },
  );
  assert.ok(confirmed.includes('id="journal-save-form" data-activity="chat"'));
  assert.ok(confirmed.includes('오늘 가장 최근 기록에'));
  assert.equal(renderSavedMindSummary({ color: '', colorName: '' }), '');
  const teacher = renderSavedMindSummary(
    { color: '#A8BFCF', colorName: '하늘', mindSummary: summary({ origin: 'edited' }) },
    { audience: 'teacher' },
  );
  assert.ok(teacher.includes('학생이 확인한 마음 정리'));
  assert.ok(teacher.includes('AI 초안을 학생이 고쳐 확인한 정리예요.'));
  const chatHtml = renderChat(
    {
      messages: [
        { role: 'user', content: '나의 말' },
        { role: 'assistant', content: '질문?' },
      ],
      draft: '',
      consent: true,
      turns: 1,
      remaining: 7,
      busy: false,
      error: '',
      ended: false,
      continuation: 'turn-1',
      research: null,
      researchUsed: true,
      summary: null,
    },
    { summaryAvailable: true, summaryPanel: '' },
  );
  assert.ok(chatHtml.includes('<span>AI가 제안하는 질문</span>'));
  assert.ok(chatHtml.includes('research-used-note'));
  assert.ok(chatHtml.includes('data-action="summary-request"'));
});
