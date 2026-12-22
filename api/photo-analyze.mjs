import { createPhotoAnalysisHandler } from '../server/photo-analysis.mjs';
import { studentAiAccess } from '../server/firebase-admin.mjs';

export default {
  fetch: createPhotoAnalysisHandler({
    ...studentAiAccess('photo'),
  }),
};
