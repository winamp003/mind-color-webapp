import { createApprovalHandler } from '../../server/user-approval-core.mjs';
import { firebaseApprovalDependencies } from '../../server/user-approval-firebase.mjs';
export default createApprovalHandler(firebaseApprovalDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
