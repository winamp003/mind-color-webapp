import { createStaffAccessHandler } from '../server/staff-access-core.mjs';
import { firebaseStaffAccessDependencies } from '../server/staff-access-firebase.mjs';
export default { fetch: createStaffAccessHandler(firebaseStaffAccessDependencies()) };
