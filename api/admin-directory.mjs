import { createAdminDirectoryHandler } from '../server/admin-directory-core.mjs';
import { firebaseDirectoryDependencies } from '../server/admin-directory-firebase.mjs';
export default { fetch: createAdminDirectoryHandler(firebaseDirectoryDependencies()) };
