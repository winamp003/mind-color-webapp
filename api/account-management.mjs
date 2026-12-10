import { createAccountManagementHandler } from '../server/account-management-core.mjs';
import { firebaseAccountManagementDependencies } from '../server/account-management-firebase.mjs';

export default { fetch: createAccountManagementHandler(firebaseAccountManagementDependencies()) };
