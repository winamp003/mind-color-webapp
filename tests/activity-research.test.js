import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActivityResearchContext,
  toggleActivityResearch,
  searchActivityResearch,
} from '../src/activity-research.js';
import { createResearchController } from '../src/research.js';
import { createDemoActivityResearchController } from '../src/demo-research.js';
import { DEMO_RESEARCH_CATALOG } from '../src/demo-research-catalog.js';
import { RESEARCH_SOURCES } from '../server/research-sources.mjs';
import { renderResearch } from '../src/views/research.js';
import { renderChat } from '../src/views/chat.js';
import { createPhotoAnalysisController } from '../src/photo-analysis.js';

test('activity reference topics are fixed and unrelated screens have no research context', () => {
  const expected = {
    color: 'self-understanding',
    photo: 'communication',
    emotion: 'expression',
    write: 'expression',
    chat: 'expression',
    assist: 'expression',
  };
  for (const [page, topic] of Object.entries(expected))
    assert.equal(getActivityResearchContext({ page }).topic, topic);
  for (const page of ['home', 'records', 'sharing', 'admin'])
    assert.equal(getActivityResearchContext({ page }), null);
});
test('color must be selected and photo descriptions must be explicitly confirmed', () => {
  assert.equal(getActivityResearchContext({ page: 'color' }).available, false);
  assert.equal(
    getActivityResearchContext({
      page: 'color',
      draft: { color: '#A8BFCF', colorName: '내가 정한 의미' },
    }).available,
    true,
  );
  for (const phase of ['idle', 'loading', 'review', 'error'])
    assert.equal(
      getActivityResearchContext({
        page: 'photo',
        photoAnalysis: { phase, description: '검토 전 장면' },
      }).available,
      false,
    );
  assert.equal(
    getActivityResearchContext({
      page: 'photo',
      photoAnalysis: { phase: 'confirmed', description: ' ' },
    }).available,
    false,
  );
  assert.equal(
    getActivityResearchContext({
      page: 'photo',
      photoAnalysis: { phase: 'confirmed', description: '내가 확인한 장면' },
    }).available,
    false,
  );
  assert.equal(
    getActivityResearchContext({
      page: 'photo',
      draft: { photo: 'data:image/jpeg;base64,LOCAL_ONLY' },
      photoAnalysis: { phase: 'confirmed', description: '내가 확인한 장면' },
    }).available,
    true,
  );
});
test('opening a reference panel and granting consent never starts a lookup', () => {
  const controller = createDemoActivityResearchController();
  const context = getActivityResearchContext({
    page: 'color',
    draft: { color: '#112233' },
    demo: true,
  });
  toggleActivityResearch(controller, context);
  assert.equal(controller.state.topic, 'self-understanding');
  assert.equal(controller.mockSearchCount, 0);
  controller.setConsent(true);
  assert.equal(controller.mockSearchCount, 0);
  toggleActivityResearch(controller, context);
  assert.equal(controller.state.open, false);
  assert.equal(controller.mockSearchCount, 0);
});
test('lookup requires an available activity, open panel and explicit consent', async () => {
  const controller = createDemoActivityResearchController(),
    context = getActivityResearchContext({ page: 'emotion', demo: true });
  await searchActivityResearch(controller, context);
  assert.equal(controller.mockSearchCount, 0);
  toggleActivityResearch(controller, context);
  await searchActivityResearch(controller, context);
  assert.equal(controller.mockSearchCount, 0);
  controller.setConsent(true);
  await searchActivityResearch(controller, { ...context, available: false });
  assert.equal(controller.mockSearchCount, 0);
  await searchActivityResearch(controller, { ...context, topic: 'communication' });
  assert.equal(controller.mockSearchCount, 0);
  await searchActivityResearch(controller, context);
  assert.equal(controller.mockSearchCount, 1);
  assert.equal(controller.state.sources.length, 1);
});
test('actual client requests contain only the fixed topic and consent, never the student expression', async () => {
  const requests = [];
  const source = DEMO_RESEARCH_CATALOG.find(item => item.topic === 'communication');
  const controller = createResearchController({
    getToken: async () => 'local-fake-token',
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return Response.json({ status: 'ok', sources: [source] });
    },
  });
  const context = getActivityResearchContext({
    page: 'photo',
    draft: {
      photo: 'data:image/jpeg;base64,PRIVATE_IMAGE',
      body: 'PRIVATE_STUDENT_WRITING',
      uid: 'PRIVATE_UID',
    },
    photoAnalysis: { phase: 'confirmed', description: 'PRIVATE_CONFIRMED_DESCRIPTION' },
  });
  toggleActivityResearch(controller, context);
  controller.setConsent(true);
  await searchActivityResearch(controller, context);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, { topic: 'communication', consent: true });
  for (const forbidden of [
    'PRIVATE_IMAGE',
    'PRIVATE_STUDENT_WRITING',
    'PRIVATE_UID',
    'PRIVATE_CONFIRMED_DESCRIPTION',
  ])
    assert.equal(JSON.stringify(requests).includes(forbidden), false);
});
test('the local reference catalog exactly preserves the reviewed claims, quotes and limitations', () => {
  assert.equal(DEMO_RESEARCH_CATALOG.length, 3);
  for (const source of RESEARCH_SOURCES) {
    const local = DEMO_RESEARCH_CATALOG.find(item => item.doi === source.paper.doi);
    for (const [key, value] of Object.entries(source.paper))
      assert.deepEqual(local[key], value, key);
    assert.equal(local.scopeNote, source.scopeNote);
    assert.deepEqual(local.additionalEvidence, source.additionalEvidence);
    assert.equal(local.sourceVersion, 'local-reference-preview');
    assert.equal(local.fileId, undefined);
  }
});
test('local reference demonstration needs no global network transport and resets on exit', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = () => {
    throw Error('NETWORK_MUST_NOT_BE_USED');
  };
  try {
    const controller = createDemoActivityResearchController(),
      context = getActivityResearchContext({ page: 'write', demo: true });
    toggleActivityResearch(controller, context);
    controller.setConsent(true);
    await searchActivityResearch(controller, context);
    assert.equal(controller.state.status, 'ok');
    controller.reset();
    assert.equal(controller.state.sources.length, 0);
    assert.equal(controller.state.consent, false);
  } finally {
    globalThis.fetch = previous;
  }
});
test('activity evidence presents exact quotes and boundaries and labels the local demonstration', async () => {
  const controller = createDemoActivityResearchController(),
    context = getActivityResearchContext({
      page: 'color',
      draft: { color: '#112233', colorName: '내 표현' },
      demo: true,
    });
  toggleActivityResearch(controller, context);
  controller.setConsent(true);
  await searchActivityResearch(controller, context);
  const html = renderResearch(controller.state, context),
    source = DEMO_RESEARCH_CATALOG[0];
  assert.ok(html.includes(source.quote));
  assert.ok(html.includes(source.scopeNote));
  assert.ok(html.includes(source.doi));
  assert.ok(html.includes('실제 RAG 검색이나 API 호출이 아닙니다'));
  assert.ok(html.includes('앱에서 마련한 자기표현 안내'));
  assert.equal(html.includes('id="research-topic"'), false);
});
test('unconfirmed replacement photos cannot display an old open result', async () => {
  const controller = createDemoActivityResearchController(),
    confirmed = getActivityResearchContext({
      page: 'photo',
      draft: { photo: 'data:image/jpeg;base64,LOCAL_ONLY' },
      photoAnalysis: { phase: 'confirmed', description: '이전 설명' },
      demo: true,
    });
  toggleActivityResearch(controller, confirmed);
  controller.setConsent(true);
  await searchActivityResearch(controller, confirmed);
  const replaced = getActivityResearchContext({
    page: 'photo',
    photoAnalysis: { phase: 'review', description: '아직 확인하지 않은 설명' },
    demo: true,
  });
  const html = renderResearch(controller.state, replaced);
  assert.equal(html.includes('id="research-results"'), false);
  assert.equal(html.includes('아직 확인하지 않은 설명'), false);
});
test('local expression context is escaped and never invents color diagnosis claims', () => {
  const state = {
    open: true,
    topic: 'self-understanding',
    consent: false,
    busy: false,
    status: 'idle',
    sources: [],
    error: '',
  };
  const html = renderResearch(
    state,
    getActivityResearchContext({
      page: 'color',
      draft: { color: '#112233', colorName: '<img src=x onerror=bad>' },
    }),
  );
  assert.ok(html.includes('&lt;img'));
  assert.equal(html.includes('<img src=x'), false);
  assert.equal(html.includes('research-results'), false);
});
test('students can write and confirm a photo description without AI consent or any request', () => {
  let calls = 0;
  const controller = createPhotoAnalysisController({
    getToken: async () => {
      calls++;
      return 'unused';
    },
    onChange: () => {},
    fetchImpl: async () => {
      calls++;
      throw Error('MUST_NOT_SEND');
    },
  });
  controller.writeDescription();
  controller.setDescription('내가 직접 확인한 사진 설명');
  controller.confirm();
  assert.equal(controller.state.phase, 'confirmed');
  assert.equal(controller.confirmedDescription, '내가 직접 확인한 사진 설명');
  assert.equal(controller.state.consent, false);
  assert.equal(calls, 0);
  controller.clear();
  assert.equal(controller.confirmedDescription, '');
});
test('a late analysis response cannot replace a manually confirmed photo description', async () => {
  let release, started;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    waiting = new Promise(resolve => {
      started = resolve;
    });
  const controller = createPhotoAnalysisController({
    getToken: async () => 'fake-only',
    onChange: () => {},
    fetchImpl: async () => {
      started();
      await gate;
      return Response.json({ description: '늦게 도착한 설명' });
    },
  });
  controller.setConsent(true);
  const pending = controller.analyze('data:image/jpeg;base64,AA==');
  await waiting;
  controller.writeDescription();
  controller.setDescription('내가 선택한 직접 설명');
  controller.confirm();
  release();
  await pending;
  assert.equal(controller.confirmedDescription, '내가 선택한 직접 설명');
});
test('chat activity has a separate temporary finish action and explicit local consent in demo', () => {
  const html = renderChat(
    {
      messages: [],
      draft: '',
      busy: false,
      ended: false,
      turns: 0,
      remaining: 8,
      consent: false,
      error: '',
    },
    { activity: true, demo: true },
  );
  assert.ok(html.includes('data-action="activity-chat-finish"'));
  assert.ok(html.includes('홈으로 돌아가기'));
  assert.ok(html.includes('이 탭에서 가상 대화를 체험'));
  assert.ok(html.includes('대화는 영구 저장하지 않아요'));
  assert.equal(html.includes('ONE QUESTION AT A TIME'), false);
});
