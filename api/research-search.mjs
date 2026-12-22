import { createResearchSearchHandler } from '../server/research-search.mjs';
import { firebaseResearchCatalog } from '../server/research-catalog.mjs';
import { studentAiAccess } from '../server/firebase-admin.mjs';

const handler = createResearchSearchHandler({
  ...studentAiAccess('research'),
  catalog: firebaseResearchCatalog(),
});
export default { fetch: handler };
