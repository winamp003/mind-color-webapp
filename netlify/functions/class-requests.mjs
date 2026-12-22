import { createClassRequestsHandler } from '../../server/class-requests-core.mjs';
import { firebaseClassRequestDependencies } from '../../server/class-requests-firebase.mjs';
export default createClassRequestsHandler(firebaseClassRequestDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
