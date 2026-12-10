import {
  createResearchAdminHandler,
  researchAdminDependencies,
} from '../server/research-admin.mjs';

export default { fetch: createResearchAdminHandler(researchAdminDependencies()) };
