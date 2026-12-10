import {
  createResearchAdminHandler,
  researchAdminDependencies,
} from '../../server/research-admin.mjs';

export default createResearchAdminHandler(researchAdminDependencies());
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 20,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
