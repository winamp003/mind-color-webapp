import { createChatHandler } from '../../server/chat-core.mjs';
import { studentAiAccess } from '../../server/firebase-admin.mjs';
export default createChatHandler({
  ...studentAiAccess('text'),
});
export const config = {
  method: 'POST',
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
    action: 'rate_limit',
  },
};
