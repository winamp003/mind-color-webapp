import { createChatHandler } from '../server/chat-core.mjs';
import { verifyFirebaseToken, consumeFirestoreQuota } from '../server/firebase-admin.mjs';
const handle = createChatHandler({
  verifyToken: verifyFirebaseToken,
  consumeQuota: consumeFirestoreQuota,
});
export default { fetch: handle };
