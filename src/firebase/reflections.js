// Stage 7: "마음 돌아보기" in Firestore, studentReflections/{uid}/periods/{week_…|month_…}.
// Owner-only (firestore.rules): no teacher, administrator, share, submission or automatic copy
// path reads this collection, and nothing here copies a note anywhere else.
import { doc, getDocFromServer, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { createReflectionStore } from '../reflection-store.js';
import { parseReflectionId } from '../student-history.js';

const millis = value => (typeof value?.toMillis === 'function' ? value.toMillis() : null);

export function createFirestoreReflections({ db, uid }) {
  if (!db || !uid) throw Error('인증된 학생 정보가 필요합니다.');
  const reference = id => doc(db, 'studentReflections', uid, 'periods', id);
  return createReflectionStore({
    async read(id) {
      const snapshot = await getDocFromServer(reference(id));
      const data = snapshot.exists() ? snapshot.data() : null;
      return data && data.authorUid === uid && typeof data.text === 'string'
        ? { text: data.text, updatedAt: millis(data.updatedAt) }
        : null;
    },
    async write(id, text) {
      const { period, key } = parseReflectionId(id);
      // The creation time stays the first one; the rules reject any other value on update.
      const previous = await getDocFromServer(reference(id));
      const now = serverTimestamp();
      await setDoc(reference(id), {
        authorUid: uid,
        period,
        periodKey: key,
        text,
        createdAt: previous.exists() ? previous.data().createdAt : now,
        updatedAt: now,
      });
      // The server time is not known yet: null shows as "just saved".
      return { text, updatedAt: null };
    },
    async erase(id) {
      await deleteDoc(reference(id));
    },
  });
}
