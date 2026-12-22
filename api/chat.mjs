import { createChatHandler } from '../server/chat-core.mjs';
import { studentAiAccess } from '../server/firebase-admin.mjs';
const handle = createChatHandler({
  ...studentAiAccess('text'),
});
export default { fetch: handle };
