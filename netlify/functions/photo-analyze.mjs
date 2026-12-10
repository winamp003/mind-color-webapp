import { createPhotoAnalysisHandler } from '../../server/photo-analysis.mjs';
import { verifyFirebaseToken, consumeFirestoreQuota } from '../../server/firebase-admin.mjs';

export default createPhotoAnalysisHandler({
  verifyToken: verifyFirebaseToken,
  consumeQuota: consumeFirestoreQuota,
});
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
