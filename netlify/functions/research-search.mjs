import { createResearchSearchHandler } from '../../server/research-search.mjs';
import { firebaseResearchCatalog } from '../../server/research-catalog.mjs';
import { studentAiAccess } from '../../server/firebase-admin.mjs';

const handler = createResearchSearchHandler({
  ...studentAiAccess('research'),
  catalog: firebaseResearchCatalog(),
});
export default handler;
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
