import { createClassManagementHandler } from '../server/class-management-core.mjs';
import { firebaseClassManagementDependencies } from '../server/class-management-firebase.mjs';
export default { fetch: createClassManagementHandler(firebaseClassManagementDependencies()) };
