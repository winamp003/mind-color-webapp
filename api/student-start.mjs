import { createStudentStartHandler } from '../server/user-approval-core.mjs';
import { firebaseApprovalDependencies } from '../server/user-approval-firebase.mjs';
export default { fetch: createStudentStartHandler(firebaseApprovalDependencies()) };
