import test from 'node:test';
import assert from 'node:assert/strict';
import { createResearchSearchHandler, RESEARCH_SEARCH_TERMS } from '../server/research-search.mjs';
import { RESEARCH_SOURCES } from '../server/research-sources.mjs';
import { createResearchController } from '../src/research.js';
import { renderResearch } from '../src/views/research.js';
import { RESEARCH_TOPICS } from '../src/research-topics.js';
import { researchPaper, researchHit, fileSearchResponse } from './fixtures/research.js';

const env = {
  RESEARCH_API_ENABLED: 'true',
  OPENAI_API_KEY: 'synthetic-only',
  VECTOR_STORE_ID: 'vs_fixture',
  OPENAI_MODEL: 'gpt-6-luna',
};
const origin = 'https://local.example.test';
function request(body = { topic: 'expression', consent: true }, headers = {}) {
  return new Request(origin + '/.netlify/functions/research-search', {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer mock-student',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
function setup(options = {}) {
  const papers = Array.from({ length: 4 }, (_, index) => researchPaper(index + 1)),
    calls = [],
    quotas = [];
  let active = papers;
  const handler = createResearchSearchHandler({
    verifyToken: async token => ({
      uid: 'mock-student',
      role: token === 'mock-teacher' ? 'teacher' : 'student',
    }),
    approvePaper: () => true,
    consumeQuota: async uid => quotas.push(uid),
    catalog: { listActive: async () => structuredClone(active) },
    env,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return fileSearchResponse(papers.map(paper => researchHit(paper)));
    },
    ...options,
  });
  return {
    papers,
    calls,
    quotas,
    handler,
    setActive: value => {
      active = value;
    },
  };
}

test('official source metadata, approved volume revision, and the cited passage are required for each topic', async () => {
  for (const source of RESEARCH_SOURCES) {
    const paper = {
      ...source.paper,
      id: source.id,
      edition: source.edition,
      sourceVersion: 'fixture-v1',
      sha256: 'a'.repeat(64),
      version: 1,
      sourceKey: 'fixture-source',
      fileId: 'file-fixture',
    };
    const manifest = JSON.stringify({
      [source.id]: { edition: paper.edition, version: paper.sourceVersion, sha256: paper.sha256 },
    });
    const { handler, setActive, calls } = setup({
      approvePaper: undefined,
      env: { ...env, RESEARCH_APPROVED_DOCUMENTS: manifest },
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        return fileSearchResponse([researchHit(paper)]);
      },
    });
    const search = async () =>
      await (await handler(request({ topic: paper.topic, consent: true }))).json();
    setActive([paper]);
    const result = await search();
    assert.equal(result.status, 'ok');
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].doi, source.paper.doi);
    assert.deepEqual(result.sources[0].authors, source.paper.authors);
    assert.equal(result.sources[0].scopeNote, source.scopeNote);
    assert.equal(result.sources[0].sourceVersion, paper.sourceVersion);
    assert.equal(result.sources[0].licenceUrl, source.licenceUrl);
    assert.doesNotMatch(JSON.stringify(result), /fixture-source|file-fixture|aaaaaaaaaaaaaaaa/);
    for (const edit of [
      { title: 'Invented title' },
      { claim: 'Invented finding' },
      { sha256: 'b'.repeat(64) },
      { sourceVersion: 'revised-v2' },
      { edition: 'unapproved-pdf' },
      { doi: '10.1234/unrelated' },
    ]) {
      setActive([{ ...paper, ...edit }]);
      assert.equal((await search()).status, 'no-evidence');
    }
    assert.equal(calls.length, 1);
  }
});

test('File Search는 고정 주제, 승인 범위, 결과 세 건과 도구 한 번만 요청한다', async () => {
  const { handler, calls, quotas } = setup();
  const response = await handler(request()),
    data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
  assert.equal(data.status, 'ok');
  assert.equal(data.sources.length, 3);
  assert.equal(quotas.length, 1);
  const sent = calls[0];
  assert.equal(sent.url, 'https://api.openai.com/v1/responses');
  assert.equal(sent.body.input, RESEARCH_SEARCH_TERMS.expression);
  assert.equal(sent.body.max_output_tokens, 80);
  assert.equal(sent.body.store, false);
  assert.deepEqual(sent.body.include, ['file_search_call.results']);
  assert.equal(sent.body.max_tool_calls, 1);
  assert.deepEqual(sent.body.tools, [
    {
      type: 'file_search',
      vector_store_ids: ['vs_fixture'],
      max_num_results: 3,
      filters: {
        type: 'in',
        key: 'source_key',
        value: ['fixture-source-1', 'fixture-source-2', 'fixture-source-3', 'fixture-source-4'],
      },
    },
  ]);
  assert.doesNotMatch(JSON.stringify(data), /file-fixture|위조 논문|99페이지|vs_fixture/);
  assert.deepEqual(Object.keys(data.sources[0]).sort(), [
    'authors',
    'claim',
    'doi',
    'journal',
    'quote',
    'title',
    'url',
    'year',
  ]);
});

test('인증·학생 역할·선택 동의와 정확한 요청 필드를 강제한다', async () => {
  const { handler, calls, quotas } = setup();
  assert.equal((await handler(request(undefined, { Authorization: '' }))).status, 401);
  assert.equal(
    (await handler(request(undefined, { Authorization: 'Bearer mock-teacher' }))).status,
    403,
  );
  assert.equal(
    (await handler(request(undefined, { Origin: 'https://other.example.test' }))).status,
    403,
  );
  for (const body of [
    { topic: '학생 기록 전문', consent: true },
    { topic: 'expression' },
    { topic: 'expression', consent: false },
    { topic: 'expression', consent: true, photo: 'synthetic' },
    { topic: 'expression', consent: true, uid: 'student-a' },
    { topic: 'expression', consent: true, question: '이 AI가 학생 우울증을 치료하나요?' },
  ]) {
    assert.equal((await handler(request(body))).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal(quotas.length, 0);
});

test('빈 목록, 다른 주제와 비활성 플래그는 외부 요청 없이 처리한다', async () => {
  const { handler, calls, quotas, setActive } = setup();
  setActive([researchPaper(1, { topic: 'self-understanding' })]);
  const empty = await (await handler(request())).json();
  const { observation, ...studentResult } = empty;
  assert.deepEqual(studentResult, {
    status: 'no-evidence',
    sources: [],
    message: '관련 연구 근거를 확인하지 못했어요.',
  });
  assert.ok(observation && typeof observation === 'object');
  assert.equal(calls.length, 0);
  assert.equal(quotas.length, 0);
  const disabled = setup({ env: { ...env, RESEARCH_API_ENABLED: 'false' } });
  assert.equal((await disabled.handler(request())).status, 503);
  assert.equal(disabled.calls.length, 0);
});

test('미승인 파일, 허위 인용, 인용과 불일치하는 구절을 근거로 사용하지 않는다', async () => {
  const valid = researchPaper();
  const { handler, setActive } = setup({
    fetchImpl: async () =>
      fileSearchResponse([
        researchHit(researchPaper(99)),
        researchHit(valid, { text: '승인 논문과 관련 없는 문장' }),
        { file_id: valid.fileId, filename: 'made-up.pdf' },
      ]),
  });
  setActive([valid]);
  const data = await (await handler(request())).json();
  assert.deepEqual(data.sources, []);
  assert.equal(data.status, 'no-evidence');
  const verifiable = setup({
    fetchImpl: async () => fileSearchResponse([researchHit(valid), researchHit(valid)]),
  });
  const verified = await (await verifiable.handler(request())).json();
  assert.equal(verified.sources.length, 1);
  assert.equal(verified.sources[0].quote, valid.quote);
  assert.equal(verified.sources[0].claim, valid.claim);
});

test('검색 도중 철회하거나 교체한 버전의 결과를 버린다', async () => {
  for (const next of [
    [],
    [researchPaper(1, { version: 2, fileId: 'file-replacement', sourceKey: 'replacement' })],
  ]) {
    const old = researchPaper();
    const { handler, setActive } = setup({
      fetchImpl: async () => {
        setActive(next);
        return fileSearchResponse([researchHit(old)]);
      },
    });
    setActive([old]);
    const data = await (await handler(request())).json();
    assert.equal(data.status, 'no-evidence');
    assert.deepEqual(data.sources, []);
  }
});

test('검색 서비스 오류 원문이나 모델의 가짜 답변을 전달하지 않는다', async () => {
  let attempts = 0;
  const { handler } = setup({
    fetchImpl: async () => {
      attempts++;
      return Response.json({ error: 'mock provider sensitive body' }, { status: 502 });
    },
  });
  const response = await handler(request());
  assert.equal(response.status, 502);
  const data = await response.json();
  assert.equal(data.error.code, 'RESEARCH_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(data), /mock provider sensitive body/);
  assert.equal(attempts, 1);
});

test('학생 검색은 명시 요청만 전송하고 닫은 패널의 응답은 버린다', async () => {
  let resolveFetch, started;
  const requested = new Promise(resolve => {
    started = resolve;
  });
  const requests = [];
  const controller = createResearchController({
    getToken: async () => 'mock-token',
    fetchImpl: async (url, init) => {
      requests.push({ url, ...init });
      started();
      return new Promise(resolve => {
        resolveFetch = resolve;
      });
    },
  });
  controller.toggle();
  controller.setTopic('expression');
  await controller.search();
  assert.equal(requests.length, 0);
  controller.setConsent(true);
  const pending = controller.search();
  await requested;
  assert.equal(requests[0].url, '/.netlify/functions/research-search');
  assert.deepEqual(JSON.parse(requests[0].body), { topic: 'expression', consent: true });
  controller.toggle();
  resolveFetch(Response.json({ status: 'ok', sources: [researchPaper()] }));
  await pending;
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(controller.state.open, false);
  assert.deepEqual(controller.state.sources, []);
});

function approvedCase(id, reply, options = {}) {
  const source = RESEARCH_SOURCES.find(item => item.id === id);
  const paper = {
    ...source.paper,
    id,
    edition: source.edition,
    sourceVersion: 'fixture-v1',
    sha256: 'a'.repeat(64),
    version: 1,
    sourceKey: 'approved-source',
    fileId: 'file-approved',
  };
  const manifest = JSON.stringify({
    [id]: { edition: paper.edition, version: paper.sourceVersion, sha256: paper.sha256 },
  });
  const app = setup({
    ...options,
    approvePaper: undefined,
    env: { ...env, RESEARCH_APPROVED_DOCUMENTS: manifest },
    fetchImpl: async (url, init) => {
      app.calls.push({ url: String(url), body: JSON.parse(init.body) });
      return reply(paper);
    },
  });
  app.setActive([paper]);
  return {
    ...app,
    paper,
    source,
    search: async () =>
      await (await app.handler(request({ topic: paper.topic, consent: true }))).json(),
  };
}

test('color replay rejects bibliography and accepts the approved results-paragraph wording', async () => {
  let abstractFound = false;
  const app = approvedCase('colour-emotion', paper =>
    fileSearchResponse(
      abstractFound
        ? [
            researchHit(paper, {
              text: 'Most correspondences were many-to-many, meaning that one colour category corresponded to several emotions.',
            }),
          ]
        : [
            'References\nUnrelated cited study.',
            'Colour and experience in everyday life across the adult life span.',
            'Journal of Personality and Social Psychology, 79(4).',
          ].map(text => researchHit(paper, { text })),
    ),
  );
  const bibliography = await app.search();
  assert.equal(bibliography.status, 'no-evidence');
  assert.equal(bibliography.verification, 'review-needed');
  assert.deepEqual(bibliography.sources, []);
  abstractFound = true;
  const result = await app.search();
  assert.equal(result.status, 'ok');
  assert.equal(result.sources[0].doi, app.paper.doi);
  assert.equal(result.sources[0].quote, app.source.alternateQuotes[0]);
  assert.equal(result.sources[0].claim, app.paper.claim);
  assert.match(result.sources[0].scopeNote, /성인.*학생.*판정/);
  const sent = app.calls.at(-1).body;
  assert.match(sent.input, /colour\u2013emotion correspondences.*many-to-many/);
  assert.match(sent.instructions, /abstract and results; exclude reference lists/);
  assert.equal(sent.max_output_tokens, 80);
  assert.equal(sent.tools[0].max_num_results, 3);
  assert.deepEqual(sent.tools[0].filters.value, [app.paper.sourceKey]);
});

test('a model citation never substitutes for one continuous approved excerpt from its actual file', async () => {
  for (const variant of ['other-file', 'changed-meaning', 'split-excerpt', 'references']) {
    const app = approvedCase('emotion-naming', paper => {
      const cases = {
        'other-file': [researchHit(paper, { file_id: 'file-unapproved' })],
        'changed-meaning': [
          researchHit(paper, { text: paper.quote.replace('impeded', 'facilitated') }),
        ],
        'split-excerpt': [
          researchHit(paper, { text: paper.quote.slice(0, 28) }),
          researchHit(paper, { text: paper.quote.slice(28) }),
        ],
        references: [researchHit(paper, { text: 'References\n' + paper.quote })],
      };
      return Response.json({
        status: 'completed',
        output: [
          { type: 'file_search_call', status: 'completed', results: cases[variant] },
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: paper.quote + ' AI cures depression in Korean high school students.',
                annotations: [{ type: 'file_citation', file_id: paper.fileId }],
              },
            ],
          },
        ],
      });
    });
    const result = await app.search();
    assert.equal(result.status, 'no-evidence', variant);
    assert.deepEqual(result.sources, [], variant);
    assert.doesNotMatch(JSON.stringify(result), /cures depression|file-approved/);
    if (variant !== 'other-file') assert.equal(result.verification, 'review-needed', variant);
  }
});

test('the adult reappraisal and mindfulness claims each require their own retrieved quote', async () => {
  const secondary = RESEARCH_SOURCES.find(source => source.id === 'emotion-naming')
    .additionalEvidence[0];
  for (const [primary, acceptance] of [
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const app = approvedCase('emotion-naming', paper =>
      fileSearchResponse([
        ...(primary
          ? [
              researchHit(paper, {
                text: paper.quote
                  .replace('naming impeded', 'naming\u00ad\r\n\timpeded')
                  .replace('via reappraisal', 'via\u00a0reap\u200bpraisal'),
              }),
            ]
          : []),
        ...(acceptance ? [researchHit(paper, { text: secondary.quote })] : []),
      ]),
    );
    const result = await app.search();
    assert.equal(result.status, 'ok');
    const [card] = result.sources;
    const evidence = [{ quote: card.quote, claim: card.claim }, ...(card.additionalEvidence ?? [])];
    assert.deepEqual(evidence, [
      ...(primary ? [{ quote: app.paper.quote, claim: app.paper.claim }] : []),
      ...(acceptance ? [secondary] : []),
    ]);
    assert.match(card.scopeNote, /성인.*청소년.*판단할 수 없어요/);
    assert.equal(result.verification, primary && acceptance ? undefined : 'review-needed');
    assert.doesNotMatch(JSON.stringify(result), /위조 논문|99페이지|file-approved/);
  }
});

test('verified cards are reused only within five minutes of the same live approval and after authorization', async () => {
  let now = 1000;
  const app = approvedCase('colour-emotion', paper => fileSearchResponse([researchHit(paper)]), {
    now: () => now,
  });
  await app.search();
  assert.equal(app.calls.length, 1);
  assert.equal(app.quotas.length, 1);
  assert.equal(
    (
      await app.handler(
        request(
          { topic: app.paper.topic, consent: true },
          { Authorization: 'Bearer mock-teacher' },
        ),
      )
    ).status,
    403,
  );
  assert.equal(
    (await app.handler(request({ topic: app.paper.topic, consent: false }))).status,
    400,
  );
  assert.equal((await app.search()).status, 'ok');
  assert.equal(app.calls.length, 1);
  assert.equal(app.quotas.length, 1);
  now += 5 * 60_000;
  assert.equal((await app.search()).status, 'ok');
  assert.equal(app.calls.length, 2);
  // A new catalog revision invalidates the entry even inside the TTL.
  app.setActive([{ ...app.paper, version: 2 }]);
  assert.equal((await app.search()).status, 'ok');
  assert.equal(app.calls.length, 3);
  app.setActive([]);
  assert.equal((await app.search()).status, 'no-evidence');
  assert.equal(app.calls.length, 3);
});

test('the verified photo extract card displays the privacy edition notice', async () => {
  const app = approvedCase('photo-elicitation', paper => fileSearchResponse([researchHit(paper)]));
  const result = await app.search();
  const text = '개인정보 보호를 위해 일부 내용을 제외한 논문 발췌본을 검색했습니다.';
  for (const verifiedEdition of [true, false]) {
    const sources = verifiedEdition
      ? result.sources
      : result.sources.map(({ edition, ...source }) => source);
    const controller = createResearchController({
      getToken: async () => 'mock-token',
      fetchImpl: async () => Response.json({ ...result, sources }),
    });
    controller.toggle();
    controller.setTopic('communication');
    controller.setConsent(true);
    await controller.search();
    const html = renderResearch(controller.state);
    assert.equal(html.includes(text), verifiedEdition);
    assert.match(html, /청소년 15명과 부모 17명/);
  }
});

test('표시 주제 세 개는 기존 논문과 검색 ID를 유지한다', () => {
  const expected = [
    ['self-understanding', '색상과 감정의 관계', 'colour-emotion'],
    ['communication', '사진을 활용한 청소년 자기표현', 'photo-elicitation'],
    ['expression', '감정에 이름 붙이기와 정서조절', 'emotion-naming'],
  ];
  assert.deepEqual(
    Object.entries(RESEARCH_TOPICS),
    expected.map(([id, label]) => [id, label]),
  );
  for (const [id, , sourceId] of expected) {
    assert.equal(RESEARCH_SOURCES.find(source => source.paper.topic === id)?.id, sourceId);
    assert.equal(typeof RESEARCH_SEARCH_TERMS[id], 'string');
  }
});
test('연구 동의는 재열기 때 유지하고 계정 초기화 때 지운다', async () => {
  let calls = 0;
  const controller = createResearchController({
    getToken: async () => 'mock-token',
    fetchImpl: async () => {
      calls++;
      return Response.json({ status: 'ok', sources: [researchPaper()] });
    },
  });
  controller.toggle();
  controller.setTopic('expression');
  controller.setConsent(true);
  await controller.search();
  assert.equal(calls, 1);
  controller.toggle();
  controller.toggle();
  assert.equal(controller.state.consent, true);
  assert.equal(controller.state.topic, '');
  assert.deepEqual(controller.state.sources, []);
  assert.equal(calls, 1);
  controller.setTopic('communication');
  assert.equal(calls, 1);
  controller.setConsent(false);
  await controller.search();
  assert.equal(calls, 1);
  controller.setConsent(true);
  controller.reset();
  controller.toggle();
  assert.equal(controller.state.consent, false);
});
test('연속 검색은 한 번만 전송하고 취소된 요청의 늦은 응답을 버린다', async () => {
  let resolveFetch;
  const requests = [];
  const controller = createResearchController({
    getToken: async () => 'mock-token',
    fetchImpl: async (url, init) => {
      requests.push(init);
      return new Promise(resolve => {
        resolveFetch = resolve;
      });
    },
  });
  controller.toggle();
  controller.setTopic('expression');
  controller.setConsent(true);
  const pending = controller.search();
  await new Promise(resolve => setImmediate(resolve));
  await controller.search();
  assert.equal(requests.length, 1);
  assert.match(renderResearch(controller.state), /검색 취소/);
  controller.cancel();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(controller.state.open, true);
  assert.equal(controller.state.busy, false);
  assert.equal(controller.state.consent, true);
  assert.equal(controller.state.topic, 'expression');
  resolveFetch(Response.json({ status: 'ok', sources: [researchPaper()] }));
  await pending;
  assert.deepEqual(controller.state.sources, []);
  assert.equal(controller.state.error, '');
});
test('주제 변경과 동의 철회 후 이전 카드가 섞이지 않는다', async () => {
  const requests = [];
  const controller = createResearchController({
    getToken: async () => 'mock-token',
    fetchImpl: async (url, init) => new Promise(resolve => requests.push({ resolve, init })),
  });
  controller.toggle();
  controller.setTopic('expression');
  controller.setConsent(true);
  const first = controller.search();
  await new Promise(resolve => setImmediate(resolve));
  controller.setTopic('communication');
  const second = controller.search();
  await new Promise(resolve => setImmediate(resolve));
  requests[1].resolve(
    Response.json({ status: 'ok', sources: [researchPaper(2, { title: 'Current topic source' })] }),
  );
  await second;
  requests[0].resolve(
    Response.json({ status: 'ok', sources: [researchPaper(1, { title: 'Old topic source' })] }),
  );
  await first;
  assert.equal(requests[0].init.signal.aborted, true);
  assert.deepEqual(
    controller.state.sources.map(source => source.title),
    ['Current topic source'],
  );
  const third = controller.search();
  await new Promise(resolve => setImmediate(resolve));
  controller.setConsent(false);
  requests[2].resolve(Response.json({ status: 'ok', sources: [researchPaper()] }));
  await third;
  assert.equal(requests[2].init.signal.aborted, true);
  assert.equal(controller.state.consent, false);
  assert.deepEqual(controller.state.sources, []);
});
