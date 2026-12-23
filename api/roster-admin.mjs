import { createRosterAdminHandler } from '../server/roster-admin-core.mjs';
import { firebaseRosterAdminDependencies } from '../server/roster-admin-firebase.mjs';
export default { fetch: createRosterAdminHandler(firebaseRosterAdminDependencies()) };
