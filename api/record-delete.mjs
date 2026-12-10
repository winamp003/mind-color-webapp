import {
  createRecordDeleteHandler,
  firebaseRecordDeleteDependencies,
} from '../server/record-delete.mjs';
export default { fetch: createRecordDeleteHandler(firebaseRecordDeleteDependencies()) };
