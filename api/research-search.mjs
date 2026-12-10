import { createResearchSearchHandler } from '../server/research-search.mjs';
import { firebaseResearchCatalog } from '../server/research-catalog.mjs';
import { verifyFirebaseToken, consumeFirestoreQuota } from '../server/firebase-admin.mjs';

const handler = createResearchSearchHandler({
  verifyToken: verifyFirebaseToken,
  consumeQuota: consumeFirestoreQuota,
  catalog: firebaseResearchCatalog(),
});
export default { fetch: handler };
