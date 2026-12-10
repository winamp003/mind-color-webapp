import { createLearningWorksheetHandler } from '../server/learning-worksheet-core.mjs';
import { firebaseLearningWorksheetDependencies } from '../server/learning-worksheet-firebase.mjs';
export default { fetch: createLearningWorksheetHandler(firebaseLearningWorksheetDependencies()) };
