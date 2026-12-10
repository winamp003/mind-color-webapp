import { createResearchController } from './research.js';
import { DEMO_RESEARCH_CATALOG } from './demo-research-catalog.js';
export function createDemoActivityResearchController({ onChange = () => {} } = {}) {
  let count = 0;
  const controller = createResearchController({
    getToken: async () => 'local-preview-only',
    onChange,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      if (
        options.method !== 'POST' ||
        Object.keys(body).sort().join(',') !== 'consent,topic' ||
        body.consent !== true
      )
        return Response.json({ error: { code: 'INVALID_PREVIEW' } }, { status: 400 });
      count++;
      const sources = DEMO_RESEARCH_CATALOG.filter(source => source.topic === body.topic).map(
        source => structuredClone(source),
      );
      return Response.json({
        status: sources.length ? 'ok' : 'no-evidence',
        sources,
        previewOnly: true,
      });
    },
  });
  Object.defineProperty(controller, 'mockSearchCount', { get: () => count });
  return controller;
}
