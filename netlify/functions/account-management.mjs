import { createAccountManagementHandler } from '../../server/account-management-core.mjs';
import { firebaseAccountManagementDependencies } from '../../server/account-management-firebase.mjs';

export default createAccountManagementHandler(firebaseAccountManagementDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 30,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
