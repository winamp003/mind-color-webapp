import { createHmac } from 'node:crypto';
import { worksheetFail } from './learning-worksheet-core.mjs';
export function createLearningAiPolicy(env = process.env) {
  return {
    keyFor(uid) {
      if (
        typeof env.CHAT_SESSION_SECRET !== 'string' ||
        Buffer.byteLength(env.CHAT_SESSION_SECRET) < 32
      )
        worksheetFail(503, 'LEARNING_PROVIDER_NOT_CONFIGURED');
      return createHmac('sha256', env.CHAT_SESSION_SECRET)
        .update('learning-ai:v1:')
        .update(uid)
        .digest('hex');
    },
    dailyBudgetMicros: Math.round(Number(env.LEARNING_DAILY_BUDGET_USD ?? 0.05) * 1000000),
    minuteLimit: 2,
    dayLimit: 20,
  };
}
export async function reserveLearningAi(store, { policy, uid, action, now }) {
  if (
    !policy ||
    !Number.isSafeInteger(policy.dailyBudgetMicros) ||
    policy.dailyBudgetMicros < 16000 ||
    policy.dailyBudgetMicros > 1000000
  )
    worksheetFail(503, 'LEARNING_PROVIDER_NOT_CONFIGURED');
  const path = 'learningAiUsage/' + policy.keyFor(uid),
    previous = await store.get(path),
    minute = Math.floor(now / 60000),
    day = Math.floor(now / 86400000),
    count = previous?.day === day ? previous.dayCount : 0,
    minuteCount = previous?.minute === minute ? previous.minuteCount : 0,
    reserved = previous?.day === day ? previous.reservedMicros : 0,
    cost = action === 'search' ? 8000 : 16000;
  if (
    !Number.isSafeInteger(count) ||
    !Number.isSafeInteger(minuteCount) ||
    !Number.isSafeInteger(reserved)
  )
    worksheetFail(503, 'LEARNING_PROVIDER_NOT_CONFIGURED');
  if (
    count >= policy.dayLimit ||
    minuteCount >= policy.minuteLimit ||
    reserved + cost > policy.dailyBudgetMicros
  )
    worksheetFail(429, 'LEARNING_QUOTA_EXCEEDED');
  store.set(path, {
    day,
    minute,
    dayCount: count + 1,
    minuteCount: minuteCount + 1,
    reservedMicros: reserved + cost,
  });
}
