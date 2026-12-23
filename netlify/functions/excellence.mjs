import { createExcellenceHandler } from '../../server/excellence-core.mjs';
import { firebaseExcellenceDependencies } from '../../server/excellence-firebase.mjs';
export default createExcellenceHandler(firebaseExcellenceDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
