import { createResearchSearchHandler } from '../../server/research-search.mjs';
import { firebaseResearchCatalog } from '../../server/research-catalog.mjs';
import { verifyFirebaseToken, consumeFirestoreQuota } from '../../server/firebase-admin.mjs';

const handler = createResearchSearchHandler({
  verifyToken: verifyFirebaseToken,
  consumeQuota: consumeFirestoreQuota,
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
