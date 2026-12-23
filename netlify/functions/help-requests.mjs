import { createHelpRequestsHandler } from '../../server/help-requests-core.mjs';
import { firebaseHelpRequestsDependencies } from '../../server/help-requests-firebase.mjs';
export default createHelpRequestsHandler(firebaseHelpRequestsDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 30,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
