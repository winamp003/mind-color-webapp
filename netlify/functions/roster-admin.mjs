import { createRosterAdminHandler } from '../../server/roster-admin-core.mjs';
import { firebaseRosterAdminDependencies } from '../../server/roster-admin-firebase.mjs';
export default createRosterAdminHandler(firebaseRosterAdminDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 20,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
