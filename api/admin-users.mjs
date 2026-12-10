import { createApprovalHandler } from '../server/user-approval-core.mjs';
import { firebaseApprovalDependencies } from '../server/user-approval-firebase.mjs';
export default { fetch: createApprovalHandler(firebaseApprovalDependencies()) };
