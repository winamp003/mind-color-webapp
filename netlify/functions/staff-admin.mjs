import { createStaffAdminHandler } from '../../server/staff-core.mjs';
import { firebaseStaffAdminDependencies } from '../../server/staff-firebase.mjs';
export default createStaffAdminHandler(firebaseStaffAdminDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
