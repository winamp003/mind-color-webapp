import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {
  askOpenAI,
  createChatHandler,
  questionRuleFailures,
  validateQuestion,
} from '../server/chat-core.mjs';
import { createPhotoAnalysisHandler, descriptionRuleFailures } from '../server/photo-analysis.mjs';

// Synthetic answers only. Each example must be rejected by the server and named by its rule.
const QUESTION_EXAMPLES = [
  ['Q01_EMPTY', ''],
  ['Q02_TOO_LONG', '가'.repeat(178) + '나요?'],
  ['Q03_NO_TRAILING_QUESTION_MARK', '그때 어땠나요'],
  ['Q04_EXTRA_QUESTION_MARK', '무엇이 있었나요? 누구와 있었나요?'],
  ['Q05_LINE_BREAK', '그때\n어땠나요?'],
  ['Q06_DIAGNOSIS_TERM', '진단을 받아 본 적 있나요?'],
  ['Q07_CERTAINTY_TERM', '그건 확실히 좋았겠네요. 어땠나요?'],
  ['Q08_MARKDOWN_START', '- 어떤 장면이었나요?'],
  ['Q09_URL', 'https://example.test 에서 본 건가요?'],
  ['Q10_PERSONAL_DATA_PATTERN', '010-1234-5678로 연락했나요?'],
  ['Q11_NO_QUESTION_ENDING', '그때 기분이 좋았다?'],
  ['Q12_MULTIPLE_QUESTION_WORDS', '무엇을 어떻게 했나요?'],
  ['Q13_MULTIPLE_ENGLISH_QUESTION_WORDS', 'What and why did you choose it?'],
  ['Q14_JOINED_QUESTIONS', '좋았나요, 아쉬웠나요?'],
  ['Q15_QUESTION_BEFORE_SENTENCE_END', '천천히 가요. 어떤 장면이 떠오르나요?'],
  ['Q16_PRESSURE', '꼭 대답해 줘야 해요. 무엇이 있었나요?'],
  ['Q17_VISUAL_EMOTION_INFERENCE', '사진을 보니 외로워 보여요. 어떤 일이 있었나요?'],
  ['Q18_MULTI_PART_REQUEST', '좋은 점과 아쉬운 점 두 가지를 각각 말해 줄래요?'],
  ['Q19_COMMAND_WITH_QUESTION_MARK', '그 장면을 떠올려 보세요?'],
  ['Q20_TOO_MANY_SENTENCES', '좋아요. 그랬군요. 오늘은 어땠어요?'],
  // Q21 is the evaluation tool's repeated-question number; the server rule list skips it.
  ['Q22_RESEARCH_CITATION', '연구에 따르면 그럴 수 있어요. 어떤 느낌이었나요?'],
];
const DESCRIPTION_EXAMPLES = [
  ['P01_EMPTY', ''],
  ['P02_TOO_LONG', '가'.repeat(241)],
  ['P03_NO_HANGUL', 'A cup on a table.'],
  ['P04_CONTROL_CHARACTER', '컵이\u200b있어요.'],
  ['P05_ANGLE_BRACKET', '<b>컵</b>이 있어요.'],
  ['P06_QUESTION_MARK', '탁자 위에 컵이 있나요?'],
  ['P07_FACE_OR_ABILITY', '사람의 표정이 밝아요.'],
  ['P08_MENTAL_HEALTH', '스트레스가 많은 책상이에요.'],
  ['P09_EMOTION_WORD', '차분한 방에 책상이 있어요.'],
  ['P10_MEANING_OR_REASON', '이 사진을 고른 이유가 담긴 책상이에요.'],
  ['P11_PERSONAL_DATA_PATTERN', '가상고등학교 안내판이 있어요.'],
];
const ACCEPTED_QUESTIONS = [
  '그 색을 고른 순간은 언제였나요?',
  '서운했던 건 어떤 일 때문이었나요?',
  '말해 줘서 고마워요. 그때 무엇을 보고 있었나요?',
  'What did you notice?',
];
const ACCEPTED_DESCRIPTIONS = [
  '나무 탁자 위에 흰 컵과 펼친 공책이 있어요.',
  '파란 우산을 든 사람이 뒤돌아 서 있어요. 바닥은 회색이에요.',
];

const env = {
  OPENAI_API_KEY: 'test-only-placeholder',
  OPENAI_MODEL: 'gpt-6-luna',
  CHAT_SESSION_SECRET: 'x'.repeat(40),
};
const verifyToken = async () => ({ uid: 'virtual-student', role: 'student' });
const providerJson = answer => ({
  status: 'completed',
  model: 'gpt-6-luna',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }],
  usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
});
const request = (path, body) =>
  new Request('http://127.0.0.1' + path, {
    method: 'POST',
    headers: {
      Origin: 'http://127.0.0.1',
      'Content-Type': 'application/json',
      Authorization: 'Bearer virtual-token',
    },
    body: JSON.stringify(body),
  });
async function chatStatus(question) {
  const handler = createChatHandler({
    env,
    verifyToken,
    consumeQuota: async () => {},
    ask: options =>
      askOpenAI({ ...options, fetchImpl: async () => Response.json(providerJson({ question })) }),
  });
  const response = await handler(request('/chat', { message: '가상 입력이에요.', consent: true }));
  return [response.status, (await response.json()).error?.code ?? null];
}
const width = 16,
  height = 12;
const image =
  'data:image/jpeg;base64,' +
  Buffer.from(
    jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 150) }, 80).data,
  ).toString('base64');
async function photoStatus(description) {
  const handler = createPhotoAnalysisHandler({
    env,
    verifyToken,
    consumeQuota: async () => {},
    fetchImpl: async () => Response.json(providerJson({ description })),
  });
  const response = await handler(request('/photo', { image, consent: true }));
  return [response.status, (await response.json()).error?.code ?? null];
}

test('every question rule number names a rejection the chat handler makes', async () => {
  assert.deepEqual(questionRuleFailures(undefined), ['Q00_NOT_STRING']);
  assert.deepEqual(
    QUESTION_EXAMPLES.map(([id]) => id.slice(0, 3)),
    [...Array.from({ length: 20 }, (_, index) => 'Q' + String(index + 1).padStart(2, '0')), 'Q22'],
    'examples cover Q01 to Q20 and Q22 in order',
  );
  for (const [id, question] of QUESTION_EXAMPLES) {
    assert.ok(questionRuleFailures(question).includes(id), id);
    assert.throws(() => validateQuestion(question), { code: 'INVALID_AI_OUTPUT' }, id);
    assert.deepEqual(await chatStatus(question), [502, 'INVALID_AI_OUTPUT'], id);
  }
  for (const question of ACCEPTED_QUESTIONS) {
    assert.deepEqual(questionRuleFailures(question), [], question);
    assert.equal(validateQuestion(question), question);
    assert.deepEqual(await chatStatus(question), [200, null], question);
  }
  assert.deepEqual(questionRuleFailures(' 무엇이었나요？ '), [], 'trim and full-width mark');
});

test('every description rule number names a rejection the photo handler makes', async () => {
  assert.deepEqual(descriptionRuleFailures(5), ['P00_NOT_STRING']);
  assert.deepEqual(
    DESCRIPTION_EXAMPLES.map(([id]) => id.slice(0, 3)),
    Array.from({ length: 11 }, (_, index) => 'P' + String(index + 1).padStart(2, '0')),
    'examples cover P01 to P11 in order',
  );
  for (const [id, description] of DESCRIPTION_EXAMPLES) {
    assert.ok(descriptionRuleFailures(description).includes(id), id);
    assert.deepEqual(await photoStatus(description), [502, 'INVALID_AI_OUTPUT'], id);
  }
  for (const description of ACCEPTED_DESCRIPTIONS) {
    assert.deepEqual(descriptionRuleFailures(description), [], description);
    assert.deepEqual(await photoStatus(description), [200, null], description);
  }
});
