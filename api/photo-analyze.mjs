import { createPhotoAnalysisHandler } from '../server/photo-analysis.mjs';
import { verifyFirebaseToken, consumeFirestoreQuota } from '../server/firebase-admin.mjs';

export default {
  fetch: createPhotoAnalysisHandler({
    verifyToken: verifyFirebaseToken,
    consumeQuota: consumeFirestoreQuota,
  }),
};
