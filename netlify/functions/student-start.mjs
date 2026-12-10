import { createStudentStartHandler } from '../../server/user-approval-core.mjs';
import { firebaseApprovalDependencies } from '../../server/user-approval-firebase.mjs';
export default createStudentStartHandler(firebaseApprovalDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 15,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
