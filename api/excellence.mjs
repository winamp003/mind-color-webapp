import { createExcellenceHandler } from '../server/excellence-core.mjs';
import { firebaseExcellenceDependencies } from '../server/excellence-firebase.mjs';
export default { fetch: createExcellenceHandler(firebaseExcellenceDependencies()) };
