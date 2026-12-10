import {
  createRecordDeleteHandler,
  firebaseRecordDeleteDependencies,
} from '../../server/record-delete.mjs';
export default createRecordDeleteHandler(firebaseRecordDeleteDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 12,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
