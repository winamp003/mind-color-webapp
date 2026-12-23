import { createStaffAdminHandler } from '../server/staff-core.mjs';
import { firebaseStaffAdminDependencies } from '../server/staff-firebase.mjs';
export default { fetch: createStaffAdminHandler(firebaseStaffAdminDependencies()) };
