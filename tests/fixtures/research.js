// Synthetic references for tests only. The application starts without a paper catalog.
export function researchPaper(index = 1, overrides = {}) {
  return {
    id: 'fixture-' + index,
    version: 1,
    fileId: 'file-fixture-' + index,
    sourceKey: 'fixture-source-' + index,
    topic: 'expression',
    title: '모의 논문 ' + index,
    authors: ['가상 저자'],
    year: 2024,
    journal: '테스트 학술지',
    doi: '',
    url: 'https://example.test/research/fixture-' + index,
    claim: '가상 자료에서는 감정을 말로 표현하는 연습을 살펴봤어요.',
    quote: '이 가상 문장은 논문 구절 일치 여부만 검증하기 위한 것입니다.',
    ...overrides,
  };
}
export const researchHit = (paper, overrides = {}) => ({
  file_id: paper.fileId,
  text: paper.quote,
  ...overrides,
});
export function fileSearchResponse(hits) {
  return Response.json({
    status: 'completed',
    output: [
      { type: 'file_search_call', status: 'completed', results: hits },
      {
        type: 'message',
        content: [
          {
            type: 'output_text',
            text: '위조 논문과 99페이지를 인용했습니다.',
            annotations: [{ type: 'file_citation', file_id: 'file-fake' }],
          },
        ],
      },
    ],
  });
}
