import {
  doc,
  onSnapshot,
  collection,
  query,
  orderBy,
  limit,
  getDocFromServer,
  getDocsFromServer,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { signalAutomaticChange } from './auto-sharing.js';
import { consentUpdate, consentTerm, currentConsent } from '../consent-policy.js';

// Firestore rules bind this pair to the authenticated student, server time and next revision.
export function studentConsentAccount(db, uid) {
  const current = doc(db, 'studentConsents', uid);
  const events = collection(current, 'events');
  return {
    watch(receive, unavailable) {
      return onSnapshot(
        current,
        { includeMetadataChanges: true },
        snapshot => {
          if (snapshot.metadata.hasPendingWrites) return;
          if (snapshot.metadata.fromCache) {
            unavailable(false);
            return;
          }
          receive(snapshot.data() ?? null);
        },
        () => unavailable(true),
      );
    },
    async save(choices, revision, automatic) {
      const eventId = crypto.randomUUID();
      await runTransaction(
        db,
        async tx => {
          const previous = (await tx.get(current)).data();
          if ((previous?.revision ?? 0) !== revision) throw Error('CONSENT_CHANGED');
          const ms = Date.now();
          const next = {
            ...consentUpdate(previous, choices, eventId, ms),
            updatedAt: serverTimestamp(),
            expiresAt: Timestamp.fromMillis(consentTerm(ms).ends),
          };
          const old = previous?.autoShare;
          if (next.choices.teacher) {
            if (automatic) next.autoShare = { ...automatic, grant: eventId };
            else if (automatic === undefined && old && currentConsent(previous, ms))
              next.autoShare = old;
          }
          if (old?.grant !== next.autoShare?.grant) {
            for (const id of new Set([old?.classId, next.autoShare?.classId].filter(Boolean)))
              signalAutomaticChange(tx, db, id);
          }
          tx.set(current, next);
          tx.set(doc(events, eventId), next);
        },
        { maxAttempts: 1 },
      );
      return eventId;
    },
    async read() {
      return (await getDocFromServer(current)).data() ?? null;
    },
    async history() {
      const result = await getDocsFromServer(query(events, orderBy('revision', 'desc'), limit(10)));
      return result.docs.map(snapshot => snapshot.data());
    },
  };
}
