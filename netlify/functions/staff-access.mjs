import { createStaffAccessHandler } from '../../server/staff-access-core.mjs';
import { firebaseStaffAccessDependencies } from '../../server/staff-access-firebase.mjs';
export default createStaffAccessHandler(firebaseStaffAccessDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
