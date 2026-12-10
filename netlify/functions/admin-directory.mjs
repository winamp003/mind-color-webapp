import { createAdminDirectoryHandler } from '../../server/admin-directory-core.mjs';
import { firebaseDirectoryDependencies } from '../../server/admin-directory-firebase.mjs';
export default createAdminDirectoryHandler(firebaseDirectoryDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
