import { createHelpRequestsHandler } from '../server/help-requests-core.mjs';
import { firebaseHelpRequestsDependencies } from '../server/help-requests-firebase.mjs';
export default { fetch: createHelpRequestsHandler(firebaseHelpRequestsDependencies()) };
