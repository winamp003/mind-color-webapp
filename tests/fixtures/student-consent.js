// Explicit synthetic choices for loopback-only tests. Never imported by the app.
import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { consentTerm, consentUpdate, emptyConsent } from '../../src/consent-policy.js';
export function studentConsentFixture(choices = {}, nowMs = Date.now()) {
  return {
    ...consentUpdate(null, { ...emptyConsent(), service: true, ...choices }, randomUUID(), nowMs),
    updatedAt: Timestamp.fromMillis(nowMs),
    expiresAt: Timestamp.fromMillis(consentTerm(nowMs).ends),
  };
}
