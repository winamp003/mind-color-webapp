import { createClassRequestsHandler } from '../server/class-requests-core.mjs';
import { firebaseClassRequestDependencies } from '../server/class-requests-firebase.mjs';
export default { fetch: createClassRequestsHandler(firebaseClassRequestDependencies()) };
