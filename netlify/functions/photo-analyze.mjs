import { createPhotoAnalysisHandler } from '../../server/photo-analysis.mjs';
import { studentAiAccess } from '../../server/firebase-admin.mjs';

export default createPhotoAnalysisHandler({
  ...studentAiAccess('photo'),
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
